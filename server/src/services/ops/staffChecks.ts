import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '../../generated/platform/index.js';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { activeQueueReports } from '../attendance/syncStatus.js';

export const STAFF_PREFIX = 'staff-check:';
export const checks = ['lead', 'sync'] as const;
type Check = typeof checks[number];
const prefix = (key: Check) => STAFF_PREFIX + key + ':';
const store = (key: Check) => 'ops.staffChecks.' + key;
const config = z.object({
  minutes: z.number().int().min(10).max(10080),
  team: z.enum(['SALES', 'SUPPORT']),
  scope: z.enum(['all', 'unassigned', 'waiting', 'reports']),
}).strict();
type Rule = z.infer<typeof config>;
const defaults: Record<Check, Rule> = {
  lead: { minutes: 240, team: 'SALES', scope: 'all' },
  sync: { minutes: 60, team: 'SUPPORT', scope: 'reports' },
};
export const checkDraft = z.object({ key: z.enum(checks), rule: config, version: z.number().int().nonnegative() }).strict()
  .refine(({ key, rule }) => key === 'lead' ? ['all', 'unassigned'].includes(rule.scope)
    : rule.team === 'SUPPORT' && ['waiting', 'reports'].includes(rule.scope));
type Draft = z.infer<typeof checkDraft>;
const revision = config.extend({ version: z.number().int(), enabled: z.boolean(), at: z.string() });
const run = z.object({
  id: z.string(), at: z.string(), version: z.number().int(), failed: z.boolean(), retry: z.boolean(),
  opened: z.number().int(), kept: z.number().int(), closed: z.number().int(), skipped: z.record(z.string(), z.number().int()),
});
const saved = z.object({ current: revision, versions: z.array(revision), runs: z.array(run) });
type State = z.infer<typeof saved>;
export class CheckChanged extends Error {}

async function read(client: PlatformDb, key: Check): Promise<State> {
  const row = await client.platformSetting.findUnique({ where: { key: store(key) } });
  if (row) return saved.parse(row.value);
  return { current: { ...defaults[key], version: 0, enabled: false, at: '' }, versions: [], runs: [] };
}
export async function staffChecks() {
  return Promise.all(checks.map(async key => ({ key, ...await read(db, key) })));
}

// Home needs a signal even when a failed check produced no open alerts.
// Keep the scheduled result separate from any later one-off owner retry.
export async function homeStaffChecks() {
  const settings = await db.platformSetting.findMany({
    where: { key: { in: checks.map(store) } }, select: { key: true, value: true },
  });
  return checks.flatMap(key => {
    const setting = settings.find(s => s.key === store(key));
    if (!setting) return [];
    const { current, runs } = saved.parse(setting.value);
    if (!current.enabled) return [];
    const { version, team, at, enabled } = current;
    const recent = runs.filter(r => r.version === version);
    const scheduled = recent.find(r => !r.retry);
    return [{ key, current: { version, team, at, enabled }, runs: recent
      .filter((r, index) => index === 0 || r === scheduled)
      .map(({ at, version, failed, retry }) => ({ at, version, failed, retry })) }];
  });
}

type Match = {
  key: string; title: string; detail: string; accountId: string | null;
  link: { page: string; id: string; tab?: string };
};
type Selection = { matches: Match[]; skipped: Record<string, number> };
function skip(result: Selection, reason: string) {
  result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
}
type Lead = { id: string; company: string; createdAt: Date; booked: boolean; followUpAt: Date | null; assignedToUserId: string | null };
async function leadSelection(client: PlatformDb, rule: Rule, now: Date, lock: boolean): Promise<Selection> {
  const result: Selection = { matches: [], skipped: {} };
  // Scheduled demos and saved quotes are optional until the sales migrations
  // roll out. Check either field when present, including on an older API.
  const leads = await client.$queryRaw<Lead[]>`
    SELECT id, company, "createdAt", "followUpAt", "assignedToUserId",
      (to_jsonb(d)->>'demoAt' IS NOT NULL OR to_jsonb(d)->>'quoteId' IS NOT NULL) AS booked
    FROM "DemoRequest" d
    WHERE status='NEW' AND "accountId" IS NULL AND "provisioningAt" IS NULL
    ORDER BY "createdAt", id ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}
  `;
  for (const row of leads) {
    if (row.booked || (row.followUpAt && row.followUpAt > now)) { skip(result, 'Already scheduled or quoted'); continue; }
    if (rule.scope === 'unassigned' && row.assignedToUserId) { skip(result, 'Already assigned'); continue; }
    if (+now - +row.createdAt < rule.minutes * 60000) { skip(result, 'Still within the waiting time'); continue; }
    result.matches.push({
      key: prefix('lead') + row.id, title: (row.company || 'New enquiry') + ' · First contact due',
      detail: (row.assignedToUserId ? 'Check with the assigned staff member.' : 'Assign a staff member.') +
        ' Check the latest conversation before calling. Record contact or schedule the next step.',
      accountId: null, link: { page: 'demos', id: row.id },
    });
  }
  return result;
}

async function syncSelection(client: PlatformDb, rule: Rule, now: Date, existing: Set<string>): Promise<Selection> {
  const result: Selection = { matches: [], skipped: {} };
  const reports = await activeQueueReports();
  const companies = await client.org.findMany({ where: { id: { in: reports.map(a => a.orgId) }, archivedAt: null, account: { suspendedAt: null } },
    select: { id: true, name: true, accountId: true } });
  const orgs = new Map(companies.map(c => [c.id, c]));
  const cutoff = +now - rule.minutes * 60000;
  for (const row of reports) {
    const org = orgs.get(row.orgId);
    if (!org || org.accountId !== row.accountId) { skip(result, 'Inactive company or account'); continue; }
    const key = prefix('sync') + row.id;
    const { pendingLines: pending, queueReportedAt: report, oldestQueuedAt: oldest } = row;
    const known = pending != null && report && report <= now;
    const stale = !known || +report <= cutoff;
    const ageKnown = known && oldest && oldest <= report;
    const waiting = !stale && ageKnown && pending > 0 && +oldest <= cutoff;
    const lost = known && pending > 0 && stale && rule.scope === 'reports';
    // Missing evidence must not silently clear an open queue warning.
    const uncertain = existing.has(key) && (stale || (pending && !ageKnown));
    if (!waiting && !lost && !uncertain) {
      skip(result, !known ? 'Queue report unavailable' : stale ? 'Report out of date'
        : pending && !ageKnown ? 'Queue age unavailable' : pending ? 'Below the alert threshold' : 'No waiting records reported');
      continue;
    }
    const title = org.name + ' · ' + row.name + (stale || !waiting ? ' · Check the queue report' : ' · Attendance sync delayed');
    const detail = (known ? 'Last report at ' + report.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST showed ' + pending + ' waiting. ' : '')
      + (stale || !waiting ? 'Confirm the latest count with the office. ' : 'Missing punches can affect payroll. ')
      + 'Keep the connector running. Do not clear the queue or repeat an import.';
    result.matches.push({ key, title, detail, accountId: row.accountId, link: { page: 'customers', id: row.accountId, tab: 'connections' } });
  }
  return result;
}

const open = (client: PlatformDb, key: Check) =>
  client.opsAlert.findMany({ where: { key: { startsWith: prefix(key) }, resolvedAt: null } });
async function select(client: PlatformDb, key: Check, rule: Rule, now: Date, lock: boolean) {
  const alerts = await open(client, key);
  const previous = new Map(alerts.map(a => [a.key, a]));
  const selection = key === 'lead' ? await leadSelection(client, rule, now, lock) : await syncSelection(client, rule, now, new Set(previous.keys()));
  const matches = new Set(selection.matches.map(m => m.key));
  const close = alerts.filter(a => !matches.has(a.key)).map(a => a.id);
  const kept = selection.matches.filter(m => previous.has(m.key)).length;
  return { ...selection, previous, close, kept };
}
export async function previewCheck(draft: Draft, now = new Date()) {
  const { key, version, rule } = draft;
  if ((await read(db, key)).current.version !== version) throw new CheckChanged();
  const { matches, kept, close, skipped } = await select(db, key, rule, now, false);
  return { at: now, opened: matches.length - kept, kept, closed: close.length, skipped, sample: matches.slice(0, 5) };
}

async function locked<T>(key: Check, work: (tx: PlatformDb, state: State) => Promise<T>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${store(key)}))`;
    return work(tx, await read(tx, key));
  }, { timeout: 30000 });
}
async function write(tx: PlatformDb, key: Check, value: State, actor?: string) {
  const data = { value, updatedByUserId: actor };
  await tx.platformSetting.upsert({ where: { key: store(key) }, create: { key: store(key), ...data }, update: data });
}

export async function publishCheck(draft: Draft, enabled: boolean, actor: string) {
  const { key, version } = draft;
  return locked(key, async (tx, state) => {
    if (state.current.version !== version || (!enabled && !state.current.enabled)) throw new CheckChanged();
    const now = new Date();
    const current = { ...(enabled ? draft.rule : state.current), enabled, version: version + 1, at: now.toISOString() };
    const closed = enabled ? 0 : (await tx.opsAlert.updateMany({ where: { key: { startsWith: prefix(key) }, resolvedAt: null }, data: { resolvedAt: now } })).count;
    const next = { current, versions: [current, ...state.versions].slice(0, 10), runs: state.runs };
    await write(tx, key, next, actor);
    await tx.operatorAuditEvent.create({ data: { action: enabled ? 'STAFF_CHECK_PUBLISHED' : 'STAFF_CHECK_PAUSED',
      operatorUserId: actor, detail: { key, before: state.current, after: current, closed } } });
    return { key, ...next, closed };
  });
}

type Retry = { id: string; actor: string };
export async function runStaffCheck(key: Check, now = new Date(), retry?: Retry) {
  let expected: { version: number; last?: string } | undefined;
  const base = { id: randomUUID(), at: now.toISOString(), retry: Boolean(retry), opened: 0, kept: 0, closed: 0, skipped: {} };
  const persist = async (tx: PlatformDb, state: State, entry: z.infer<typeof run>) => {
    await write(tx, key, { ...state, runs: [entry, ...state.runs].slice(0, 24) });
    if (retry) await tx.operatorAuditEvent.create({ data: { action: 'STAFF_CHECK_RETRIED', operatorUserId: retry.actor,
      detail: { key, prior: retry.id, run: entry.id, failed: entry.failed } } });
    return entry;
  };
  try {
    return await locked(key, async (tx, state) => {
      const { current, runs } = state;
      if (retry && (!current.enabled || !runs[0]?.failed || runs[0].id !== retry.id || runs[0].version !== current.version)) throw new CheckChanged();
      if (!current.enabled) return null;
      expected = { version: current.version, last: runs[0]?.id };
      const { matches, previous, close, kept, skipped } = await select(tx, key, current, now, true);
      for (const m of matches) {
        const old = previous.get(m.key);
        const fields = { ...m, audience: current.team, kind: key, severity: 'warning', lastSeenAt: now };
        if (old) {
          await tx.opsAlert.update({ where: { id: old.id }, data: { ...fields, ...(old.audience === current.team ? {} : { acknowledgedAt: null, acknowledgedBy: null }) } });
        } else await tx.opsAlert.create({ data: { ...fields, firstSeenAt: now } });
      }
      if (close.length) await tx.opsAlert.updateMany({ where: { id: { in: close }, resolvedAt: null }, data: { resolvedAt: now } });
      return persist(tx, state, { ...base, version: current.version, failed: false, opened: matches.length - kept, kept, closed: close.length, skipped });
    });
  } catch (error) {
    if (error instanceof CheckChanged || !expected) throw error;
    // The transaction rolled back every change to this rule's alerts. Record
    // only a fixed failure state, without overwriting a newer check or pause.
    const prior = expected;
    return locked(key, async (tx, state) => {
      if (state.current.version !== prior.version || state.runs[0]?.id !== prior.last) throw new CheckChanged();
      return persist(tx, state, { ...base, version: prior.version, failed: true });
    });
  }
}
