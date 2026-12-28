import { workerIntervalMs } from '../jobRegistry.js';
import { activityDelayMs } from '../workspace/activityDelivery.js';
import { failedEmailReview } from './emailReview.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { QUEUE_MAX_AGE_MS, connectorQueue, connectionProblem, needsReview, queueFields, readerFields, readerStatuses, type ReaderStatus } from '../attendance/syncStatus.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { prisma } from '../../utils/prisma.js';

/**
 * System health for the operator console (Ops P0): are the background
 * workers running, and what failed in the last day. Counts and names only —
 * never a customer's business records. Callers run this inside outsideTenant.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A reader that has not called in for this long is offline. */
export const READER_OFFLINE_MS = 30 * 60_000;

type Run = { worker: string; startedAt: Date; finishedAt: Date | null; outcome: string; error: string | null };

/**
 * Use the schedule as a floor for the median gap between recent starts.
 * A conditional worker can have a longer natural gap. Unregistered one-off
 * runs with no history have no expected interval.
 */
export function workerLines(runs: Run[], now = Date.now()) {
  const by = new Map<string, Run[]>();
  for (const r of runs) {
    const list = by.get(r.worker) || [];
    list.push(r);
    by.set(r.worker, list);
  }
  const lines = [...by.entries()].map(([worker, list]) => {
    list.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const last = list[0];
    const gaps: number[] = [];
    for (let i = 0; i + 1 < Math.min(list.length, 8); i += 1) gaps.push(list[i].startedAt.getTime() - list[i + 1].startedAt.getTime());
    gaps.sort((a, b) => a - b);
    const medianMs = gaps[Math.floor(gaps.length / 2)] ?? 0;
    const usualGapMs = Math.max(workerIntervalMs(worker), medianMs) || null;
    const sinceMs = now - last.startedAt.getTime();
    const late = usualGapMs != null && sinceMs > Math.max(2 * usualGapMs, 30 * 60_000);
    const failedToday = list.filter((r) => r.outcome === 'FAILED' && now - r.startedAt.getTime() < DAY).length;
    const stuck = last.outcome === 'RUNNING' && sinceMs > Math.max(2 * (usualGapMs || HOUR), HOUR);
    const state = last.outcome === 'FAILED' || stuck ? 'failing' : late ? 'late' : 'ok';
    return {
      worker,
      state,
      lastStartedAt: last.startedAt,
      lastFinishedAt: last.finishedAt,
      lastOutcome: last.outcome,
      lastError: last.error ? last.error.slice(0, 300) : null,
      usualGapMinutes: usualGapMs == null ? null : Math.round(usualGapMs / 60_000),
      failedToday,
    };
  });
  const rank = { failing: 0, late: 1, ok: 2 } as Record<string, number>;
  return lines.sort((a, b) => rank[a.state] - rank[b.state] || a.worker.localeCompare(b.worker));
}

// Keep the 30-minute reader signal distinct from the day-long outage queue.
// Count and drill-down use the same active-account filter.
export async function offlineReaderWhere(now: number) {
  const suspended = await platformPrisma.account.findMany({ where: { suspendedAt: { not: null } }, select: { id: true } });
  return { isActive: true, vendor: { not: 'FILE' }, lastSeenAt: { lt: new Date(now - READER_OFFLINE_MS) }, accountId: { notIn: suspended.map((a) => a.id) } };
}

export async function offlineReaders(now = Date.now()) {
  const where = await offlineReaderWhere(now);
  const [total, rows] = await Promise.all([
    peoplePrisma.attendanceDevice.count({ where }),
    peoplePrisma.attendanceDevice.findMany({
      where, orderBy: [{ lastSeenAt: 'asc' }, { id: 'asc' }], take: BROKEN_SHOWN,
      select: { id: true, ...readerFields, name: true, lastSeenAt: true, lastError: true },
    }),
  ]);
  const accounts = await platformPrisma.account.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.accountId))] }, suspendedAt: null }, select: { id: true, name: true },
  });
  const receipts = await readerStatuses(rows, new Date(now));
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const items = rows.filter((r) => names.has(r.accountId)).map((r) => ({
    kind: 'Attendance reader', id: r.id, name: r.name, accountId: r.accountId, customer: names.get(r.accountId),
    state: 'offline', since: r.lastSeenAt, error: connectionProblem(r.lastError), reader: receipts.get(r.id),
  }));
  return { at: new Date(now), total, items, customers: new Set(items.map((r) => r.accountId)).size, kinds: {} };
}

// createdAt is when CLOR queued the original update. The final attempt may be later.
export const failedUpdateWhere = (now: number) => ({
  status: { in: ['FAILED', 'DEAD'] }, createdAt: { gt: new Date(now - DAY), lte: new Date(now) },
});

export async function failedUpdates(now = Date.now()) {
  const where = failedUpdateWhere(now);
  const [total, groups] = await Promise.all([
    peoplePrisma.webhookDelivery.count({ where }),
    peoplePrisma.webhookDelivery.groupBy({
      by: ['accountId'], where, _count: { _all: true }, _min: { createdAt: true },
      orderBy: [{ _min: { createdAt: 'asc' } }, { accountId: 'asc' }], take: BROKEN_SHOWN + 1,
    }),
  ]);
  const page = groups.slice(0, BROKEN_SHOWN);
  const accounts = await platformPrisma.account.findMany({
    where: { id: { in: page.map(g => g.accountId) }, suspendedAt: null }, select: { id: true, name: true },
  });
  const names = new Map(accounts.map(a => [a.id, a.name]));
  // Preserve the health count, but never send identifying details for unavailable accounts.
  let unavailable = 0;
  const items = page.flatMap(g => {
    const failed = g._count._all;
    if (!names.has(g.accountId)) {
      unavailable += failed;
      return [];
    }
    return [{ accountId: g.accountId, customer: names.get(g.accountId), failed, oldestAt: g._min.createdAt }];
  });
  return { view: 'webhooks-failed', at: new Date(now), total, items, unavailable, truncated: groups.length > page.length };
}

/** Everything the System health page shows. */
export async function systemHealth(now = Date.now()) {
  const since = new Date(now - DAY);
  const readerWhere = await offlineReaderWhere(now);
  const [runs, emailsFailed, emailsStuck, webhooksFailed, readersOffline, readerAlerts, einvoiceErrors, closuresStuck, hrErrors, ssoErrors, eventsParked, lateReports] = await Promise.all([
    platformPrisma.jobRun.findMany({ where: { startedAt: { gt: new Date(now - 7 * DAY) } }, orderBy: { startedAt: 'desc' }, take: 2000, select: { worker: true, startedAt: true, finishedAt: true, outcome: true, error: true } }),
    platformPrisma.emailOutbox.count({ where: { status: 'FAILED', createdAt: { gt: since } } }),
    platformPrisma.emailOutbox.count({ where: { status: 'QUEUED', createdAt: { lt: new Date(now - HOUR) } } }),
    peoplePrisma.webhookDelivery.count({ where: failedUpdateWhere(now) }),
    peoplePrisma.attendanceDevice.count({ where: readerWhere }),
    peoplePrisma.readerAlert.count({ where: { resolvedAt: null, accountId: readerWhere.accountId } }),
    prisma.eInvoiceSetting.count({ where: { lastError: { not: null } } }),
    platformPrisma.orgClosure.count({ where: { purgeError: { not: null }, deletedAt: null } }),
    peoplePrisma.hrConnection.count({ where: { enabled: true, lastError: { not: null } } }),
    platformPrisma.authProvider.count({ where: { enabled: true, lastError: { not: null } } }),
    platformPrisma.platformOutboxEvent.count({ where: { status: 'PARKED' } }),
    platformPrisma.activityDelivery.count({ where: { enabled: true, nextAt: { lte: new Date(now - activityDelayMs) } } }),
  ]);
  const workers = workerLines(runs, now);
  const signals = [
    { key: 'activity-delayed', label: 'Company activity checks at least 30 minutes late', count: lateReports, screen: null },
    { key: 'emails-failed', label: 'Emails that failed in the last day', count: emailsFailed, screen: 'emails' },
    { key: 'emails-stuck', label: 'Emails waiting more than an hour', count: emailsStuck, screen: 'emails' },
    { key: 'webhooks-failed', label: 'Failed app updates (webhooks) created in the last 24 hours', count: webhooksFailed, screen: 'connections' },
    { key: 'readers-offline', label: 'Attendance readers offline', count: readersOffline, screen: 'connections' },
    { key: 'reader-alerts', label: 'Open attendance alerts', count: readerAlerts, screen: 'connections' },
    { key: 'einvoice-errors', label: 'Companies whose e-invoice connection reports an error', count: einvoiceErrors, screen: 'connections' },
    { key: 'hr-errors', label: 'HR connections reporting an error', count: hrErrors, screen: 'connections' },
    { key: 'sso-errors', label: 'Single sign-on setups reporting an error', count: ssoErrors, screen: 'connections' },
    { key: 'events-parked', label: 'Platform events parked after every retry', count: eventsParked, screen: null },
    { key: 'closures-stuck', label: 'Company deletions that stopped part-way', count: closuresStuck, screen: null },
  ];
  const failing = workers.filter((w) => w.state === 'failing').length;
  const late = workers.filter((w) => w.state === 'late').length;
  const problems = signals.filter((s) => s.count > 0).length;
  const overall = failing ? 'down' : late || problems ? 'attention' : 'ok';
  return { at: new Date(now), overall, workers, signals };
}

/** A reader or agent silent for this long is listed as broken; a shorter gap is a shop shut for the night. */
export const BROKEN_AFTER_MS = DAY;
const BROKEN_SHOWN = 300;

// A reader can keep checking in even when no punches arrive. Never expose raw
// alert messages, connector errors, log entries or unrecognised vendor codes.
const alertKinds = new Set(['no-punches', 'connector', 'connector-error', 'never', 'delayed', 'offline', 'clock', 'full', 'commands', 'stuck']);
async function openAttendanceAlerts(accountId: string | { notIn: string[] }) {
  const where = { accountId, resolvedAt: null };
  const results = await peoplePrisma.readerAlert.findMany({
    where, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }], take: BROKEN_SHOWN + 1,
    select: { id: true, accountId: true, orgId: true, kind: true, openedAt: true, deviceId: true },
  });
  const rows = results.slice(0, BROKEN_SHOWN);
  const total = results.length > BROKEN_SHOWN ? Math.max(results.length, await peoplePrisma.readerAlert.count({ where })) : rows.length;
  const deviceIds = rows.flatMap(r => r.deviceId ? [r.deviceId] : []);
  const [companies, devices] = await Promise.all([
    rows.length ? platformPrisma.org.findMany({
      where: { id: { in: [...new Set(rows.map(r => r.orgId))] } },
      select: { id: true, accountId: true, name: true, account: { select: { name: true } } },
    }) : [],
    deviceIds.length ? peoplePrisma.attendanceDevice.findMany({
      where: { accountId, id: { in: deviceIds } }, select: { id: true, name: true, orgId: true, accountId: true },
    }) : [],
  ]);
  const orgById = new Map(companies.map(o => [o.id, o]));
  const deviceById = new Map(devices.map(d => [d.id, d]));
  const items = rows.map(r => {
    const org = orgById.get(r.orgId);
    const company = org?.accountId === r.accountId ? org : null;
    const device = r.deviceId ? deviceById.get(r.deviceId) : null;
    return {
      id: r.id, accountId: r.accountId, openedAt: r.openedAt, kind: alertKinds.has(r.kind) ? r.kind : 'reader',
      company: company?.name ?? null, customer: company?.account.name ?? null,
      reader: company && device?.accountId === r.accountId && device.orgId === r.orgId ? device.name : null,
    };
  });
  return { total, items };
}

export type BrokenConnection = { kind: string; id: string; name: string; accountId: string; customer: string | null; state: 'error' | 'offline' | 'waiting' | 'review' | 'unknown'; reader?: ReaderStatus; queue?: ReturnType<typeof connectorQueue>; since: Date | null; error: string | null };

/**
 * Every customer's connection that is not working, for the console's list: one in error (it tried and
 * failed), or a reader or site agent that has not called in for a day. Switched-off ones are the
 * customer's own choice and are left out. Names and errors only; never a customer's records. The same
 * rules as `accountConnections` below, read across accounts. Callers run this inside outsideTenant.
 */
export async function brokenConnections(now = Date.now()) {
  const silentBefore = new Date(now - BROKEN_AFTER_MS);
  const queueCutoff = new Date(now - QUEUE_MAX_AGE_MS);
  const suspended = await platformPrisma.account.findMany({ where: { suspendedAt: { not: null } }, select: { id: true } });
  const accountId = { notIn: suspended.map(a => a.id) };
  const failed = { lastError: { not: null } };
  const silent = { lastSeenAt: { lt: silentBefore } };
  // Keep rejected rows discoverable for a week, including after the reader reconnects.
  const rejected = await peoplePrisma.ingestRun.groupBy({
    by: ['deviceId'], where: { accountId, at: { gte: new Date(now - 7 * DAY) }, rejected: { gt: 0 } },
  });
  const review = { id: { in: rejected.flatMap(r => r.deviceId ? [r.deviceId] : []) } };
  const oldest = { lastSeenAt: { sort: 'asc', nulls: 'first' } } as const;
  const [readers, agents, hr, sso, einv, attendanceAlerts] = await Promise.all([
    peoplePrisma.attendanceDevice.findMany({
      where: { accountId, isActive: true, OR: [failed, { ...silent, vendor: { not: 'FILE' } }, review] },
      select: { id: true, ...readerFields, name: true, vendor: true, lastSeenAt: true, lastError: true }, orderBy: [oldest, { id: 'asc' }], take: BROKEN_SHOWN + 1,
    }),
    peoplePrisma.siteAgent.findMany({
      where: { accountId, isActive: true, OR: [
        failed, silent, { pendingLines: { not: 0 } },
        { queueReportedAt: { lte: queueCutoff } }, { queueReportedAt: { gt: new Date(now) } },
        { createdAt: { lte: queueCutoff }, OR: [{ pendingLines: null }, { queueReportedAt: null }] },
      ] },
      select: { id: true, accountId: true, ...queueFields, name: true, lastSeenAt: true, lastError: true }, orderBy: [oldest, { id: 'asc' }], take: BROKEN_SHOWN + 1,
    }),
    peoplePrisma.hrConnection.findMany({ where: { accountId, enabled: true, lastError: { not: null } }, select: { id: true, accountId: true, name: true, adapter: true, lastRunAt: true, lastError: true }, orderBy: [{ lastRunAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }], take: BROKEN_SHOWN + 1 }),
    platformPrisma.authProvider.findMany({ where: { accountId, enabled: true, lastError: { not: null } }, select: { id: true, accountId: true, name: true, kind: true, lastUsedAt: true, lastError: true }, orderBy: [{ lastUsedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }], take: BROKEN_SHOWN + 1 }),
    prisma.eInvoiceSetting.findMany({ where: { accountId, lastError: { not: null } }, select: { id: true, accountId: true, provider: true, mode: true, verifiedAt: true, lastError: true }, orderBy: [{ verifiedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }], take: BROKEN_SHOWN + 1 }),
    openAttendanceAlerts(accountId),
  ]);
  const receipts = await readerStatuses(readers, new Date(now));
  const rows: Omit<BrokenConnection, 'customer'>[] = [
    ...readers.map((r) => ({ kind: 'Attendance reader', id: r.id, name: r.name, accountId: r.accountId, reader: receipts.get(r.id), state: r.lastError ? 'error' as const : r.vendor !== 'FILE' && r.lastSeenAt && r.lastSeenAt < silentBefore ? 'offline' as const : 'review' as const, since: r.lastSeenAt, error: connectionProblem(r.lastError) })),
    ...agents.map((a): Omit<BrokenConnection, 'customer'> => {
      const queue = connectorQueue(a, now);
      const state = a.lastError ? 'error' : a.lastSeenAt && a.lastSeenAt < silentBefore ? 'offline'
        : queue.pending == null ? 'unknown' : 'waiting';
      return { kind: 'Site agent', id: a.id, name: a.name, accountId: a.accountId, queue, state, since: a.lastSeenAt, error: connectionProblem(a.lastError) };
    }),
    ...hr.map((h) => ({ kind: 'HR connection', id: h.id, name: `${h.name} (${h.adapter})`, accountId: h.accountId, state: 'error' as const, since: h.lastRunAt, error: connectionProblem(h.lastError) })),
    ...sso.map((s) => ({ kind: 'Single sign-on', id: s.id, name: `${s.name} (${s.kind})`, accountId: s.accountId, state: 'error' as const, since: s.lastUsedAt, error: connectionProblem(s.lastError) })),
    ...einv.map((e) => ({ kind: 'E-invoice', id: e.id, name: `${e.provider} ${e.mode.toLowerCase()}`, accountId: e.accountId, state: 'error' as const, since: e.verifiedAt, error: connectionProblem(e.lastError) })),
  ];
  const accounts = rows.length ? await platformPrisma.account.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.accountId))] } }, select: { id: true, name: true, suspendedAt: true } }) : [];
  const by = new Map(accounts.map((a) => [a.id, a]));
  /* A suspended customer's readers are silent because the customer is: not a fault to chase. Longest broken first. */
  const items: BrokenConnection[] = rows
    .filter((r) => by.has(r.accountId) && !by.get(r.accountId)!.suspendedAt)
    .map((r) => ({ ...r, customer: by.get(r.accountId)!.name }))
    .sort((a, b) => (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0) || a.kind.localeCompare(b.kind))
    .slice(0, BROKEN_SHOWN);
  const kinds: Record<string, number> = {};
  for (const i of items) kinds[i.kind] = (kinds[i.kind] || 0) + 1;
  return { at: new Date(now), attendanceAlerts, truncated: rows.length > BROKEN_SHOWN, items, kinds, customers: new Set(items.map((i) => i.accountId)).size };
}

/**
 * One customer's connections, for its Customer 360 page: what is set up and
 * whether it last worked. Names and errors only.
 */
export async function accountConnections(accountId: string, now = Date.now()) {
  const offlineBefore = now - READER_OFFLINE_MS;
  const [readers, agents, hr, sso, einv, creds, emailsFailed, webhooksFailed, alerts] = await Promise.all([
    peoplePrisma.attendanceDevice.findMany({ where: { accountId }, select: { id: true, ...readerFields, vendor: true, name: true, isActive: true, lastSeenAt: true, lastError: true }, orderBy: { name: 'asc' }, take: 100 }),
    peoplePrisma.siteAgent.findMany({ where: { accountId }, select: { id: true, ...queueFields, name: true, isActive: true, lastSeenAt: true, lastError: true }, orderBy: { name: 'asc' }, take: 50 }),
    peoplePrisma.hrConnection.findMany({ where: { accountId }, select: { id: true, name: true, adapter: true, enabled: true, lastRunAt: true, lastError: true }, take: 50 }),
    platformPrisma.authProvider.findMany({ where: { accountId }, select: { id: true, name: true, kind: true, enabled: true, lastUsedAt: true, lastError: true }, take: 20 }),
    prisma.eInvoiceSetting.findMany({ where: { accountId }, select: { id: true, orgId: true, mode: true, provider: true, verifiedAt: true, lastError: true }, take: 20 }),
    platformPrisma.credential.groupBy({ by: ['kind', 'status'], where: { accountId }, _count: true }),
    failedEmailReview(accountId, now),
    peoplePrisma.webhookDelivery.count({ where: { accountId, status: { in: ['FAILED', 'DEAD'] }, createdAt: { gt: new Date(now - 7 * DAY) } } }),
    openAttendanceAlerts(accountId),
  ]);
  const receipts = await readerStatuses(readers, new Date(now));
  const line = (kind: string, id: string, name: string, state: 'ok' | 'off' | 'error' | 'offline' | 'waiting' | 'review' | 'unknown' | 'import', lastAt: Date | null, error: string | null) => ({ kind, id, name, state, lastAt, error: connectionProblem(error) });
  const items = [
    ...readers.map(r => {
      const reader = receipts.get(r.id)!;
      const state = !r.isActive ? 'off' : r.lastError ? 'error' : needsReview(reader.batch) ? 'review' : r.vendor === 'FILE' ? 'import' : !r.lastSeenAt || r.lastSeenAt.getTime() < offlineBefore ? 'offline' : 'ok';
      return { ...line('Attendance reader', r.id, r.name, state, r.lastSeenAt, r.lastError), reader };
    }),
    ...agents.map(a => {
      const queue = connectorQueue(a, now);
      const state = !a.isActive ? 'off' : a.lastError ? 'error' : !a.lastSeenAt || a.lastSeenAt.getTime() < offlineBefore ? 'offline'
        : queue.pending == null ? 'unknown' : queue.pending ? 'waiting' : 'ok';
      return { ...line('Site agent', a.id, a.name, state, a.lastSeenAt, a.lastError), queue: a.isActive ? queue : undefined };
    }),
    ...hr.map((h) => line('HR connection', h.id, `${h.name} (${h.adapter})`, !h.enabled ? 'off' : h.lastError ? 'error' : 'ok', h.lastRunAt, h.lastError)),
    ...sso.map((s) => line('Single sign-on', s.id, `${s.name} (${s.kind})`, !s.enabled ? 'off' : s.lastError ? 'error' : 'ok', s.lastUsedAt, s.lastError)),
    ...einv.map((e) => line('E-invoice', e.id, `${e.provider} ${e.mode.toLowerCase()}`, e.lastError ? 'error' : e.verifiedAt ? 'ok' : 'off', e.verifiedAt, e.lastError)),
  ];
  return {
    items,
    credentials: creds.map((c) => ({ kind: c.kind, status: c.status, count: Number(c._count) || 0 })),
    emailsFailedThisWeek: emailsFailed.count,
    emailReview: emailsFailed.count ? emailsFailed.review : null,
    webhooksFailedThisWeek: webhooksFailed,
    openReaderAlerts: alerts.total,
    attendanceAlerts: alerts,
  };
}
