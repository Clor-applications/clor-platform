import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { dateWords } from '../../utils/istDate.js';

// The job can keep an alert open overnight, on holidays and before the next eligible check.
export const collectionWarning = (openedAt: Date) => `Missing attendance · alert opened ${dateWords(openedAt)} (India)`;

// A vendor's message may contain a URL, a key or an employee record. Only share fixed categories.
export function connectionProblem(error: string | null) {
  if (!error) return null;
  if (error === 'The reader reported more records than it sent.') return 'Some reader records are missing';
  if (/\b(?:401|403|forbidden|denied|unauthori[sz]ed|password|credentials?|digest refused|token expired)\b/i.test(error)) return 'Access refused';
  if (/offline|timeout|timed out|unreachable|connection refused|econn|enotfound/i.test(error)) return 'Could not connect';
  return 'The connection reported a problem';
}

// Two missed polls even at the longest supported 15 minute interval.
// Staff automation has its own configurable delay for raising an alert.
export const QUEUE_MAX_AGE_MS = 30 * 60_000;
export const queueFields = {
  pendingLines: true, queueReportedAt: true, oldestQueuedAt: true, previousLines: true, previousQueueAt: true,
} as const;

type QueueReport = {
  pendingLines: number | null; queueReportedAt: Date | null; oldestQueuedAt: Date | null;
  previousLines: number | null; previousQueueAt: Date | null;
};

export function connectorQueue(a: QueueReport, now: number) {
  const count = a.pendingLines;
  const at = a.queueReportedAt;
  const valid = count != null && count >= 0 && at && +at <= now;
  const fresh = valid && now - +at < QUEUE_MAX_AGE_MS;
  const priorAt = a.previousQueueAt;
  const previous = valid && priorAt && +priorAt < +at && a.previousLines != null && a.previousLines >= 0
    ? { pending: a.previousLines, reportedAt: priorAt } : null;
  return {
    pending: fresh ? count : null,
    reportedAt: valid ? at : null,
    oldestAt: fresh && count && a.oldestQueuedAt && a.oldestQueuedAt <= at ? a.oldestQueuedAt : null,
    staleCount: valid && !fresh ? count : null,
    previous,
  };
}

type Reader = { id: string; accountId: string; orgId: string; lastFetchedAt: Date | null; lastReadAttemptAt: Date | null };
export const readerFields = { accountId: true, orgId: true, lastFetchedAt: true, lastReadAttemptAt: true } as const;
type Batch = {
  at: Date; received: number; accepted: number; duplicates: number; rejected: number; invalidTimes: number | null; conflictingIds: number | null;
  replayed: boolean | null; sourceCount: number | null; setAside: number | null;
};
export type ReaderStatus = {
  attemptedAt: Date | null; fetchedAt: Date | null; lastAddedAt: Date | null;
  batch: Batch | null; previousRejection: Pick<Batch, 'at' | 'rejected' | 'invalidTimes' | 'conflictingIds'> | null;
};

export function needsReview(batch: Batch | null) {
  return !!batch && (batch.rejected > 0 || (batch.sourceCount != null && batch.sourceCount !== batch.received + (batch.setAside ?? 0)));
}

// Only aggregate receipts leave Attendance. Match the complete company and reader even for staff views.
export async function readerStatuses(readers: Reader[], now: Date) {
  const result = new Map<string, ReaderStatus>();
  if (!readers.length) return result;
  const scope = readers.map(({ accountId, orgId, id }) => ({ accountId, orgId, deviceId: id }));
  const latest = (filter: { accepted?: { gt: number }; rejected?: { gt: number }; at?: { gte: Date } }) =>
    peoplePrisma.ingestRun.groupBy({
      by: ['deviceId', 'accountId', 'orgId'], where: { OR: scope, ...filter }, _max: { at: true },
    });
  const [last, saved, failed] = await Promise.all([
    latest({}), latest({ accepted: { gt: 0 } }), latest({ rejected: { gt: 0 }, at: { gte: new Date(now.getTime() - 7 * 86_400_000) } }),
  ]);
  const times = [...last, ...failed].map(({ deviceId, accountId, orgId, _max }) => ({ deviceId, accountId, orgId, at: _max.at! }));
  const receipts = times.length ? await peoplePrisma.ingestRun.findMany({
    where: { OR: times }, orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { deviceId: true, at: true, received: true, accepted: true, duplicates: true, rejected: true, invalidTimes: true, conflictingIds: true, replayed: true, sourceCount: true, setAside: true },
  }) : [];
  const added = new Map(saved.map(r => [r.deviceId, r._max.at]));
  for (const reader of readers) {
    const batches = receipts.filter(r => r.deviceId === reader.id);
    const prior = batches.slice(1).find(r => r.rejected > 0);
    result.set(reader.id, {
      attemptedAt: reader.lastReadAttemptAt, fetchedAt: reader.lastFetchedAt, lastAddedAt: added.get(reader.id) ?? null,
      batch: batches[0] ?? null, previousRejection: prior ? { at: prior.at, rejected: prior.rejected, invalidTimes: prior.invalidTimes, conflictingIds: prior.conflictingIds } : null,
    });
  }
  return result;
}

// Staff automation reads only active connectors and queue receipts. A later
// configuration poll does not refresh the age of the queue report.
export function activeQueueReports() {
  return peoplePrisma.siteAgent.findMany({
    where: { isActive: true },
    select: { id: true, accountId: true, orgId: true, name: true, ...queueFields },
    orderBy: [{ oldestQueuedAt: 'asc' }, { id: 'asc' }],
  });
}
