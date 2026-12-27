import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { renewalCandidates } from '../../billing/renewalCandidates.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { DraftError, todayIST } from './support.js';
import { requireEnabled } from './opsDrafts.js';

const key = 'ops.ai.assignments';
const runKey = 'ops.ai.assignmentRun';
const agents = ['onboarding', 'trial', 'renewal'] as const;
type Agent = typeof agents[number];
const grants = z.object({ onboarding: z.boolean(), trial: z.boolean(), renewal: z.boolean() }).strict();
const revision = z.string().datetime().nullable();
export const assignmentCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delegate'), grants, revision }).strict(),
  z.object({ action: z.literal('run'), revision }).strict(),
  z.object({
    action: z.literal('dispatch'), revision, switchRevision: z.string().datetime(),
    agents: z.array(z.enum(agents)).min(1).max(agents.length).refine(list => new Set(list).size === list.length),
  }).strict(),
  z.object({ action: z.literal('review'), revision, id: z.string().min(1).max(100), updatedAt: z.string().datetime() }).strict(),
]);
type Command = z.infer<typeof assignmentCommand>;
type Candidate = { accountId: string; cycle: string; agent: Agent; reason: string; dueAt: Date; name: string };
const identity = (c: { accountId: string; cycle: string; agent: string; reason: string }) => JSON.stringify([c.accountId, c.cycle, c.agent, c.reason]);
const stale = () => new DraftError(409, 'Assignments changed. Refresh the list before continuing.');

async function permissions(client: PlatformDb) {
  const row = await client.platformSetting.findUnique({ where: { key } });
  return {
    grants: row ? grants.parse(row.value) : { onboarding: false, trial: false, renewal: false },
    revision: row?.updatedAt.toISOString() ?? null,
  };
}

// Work on the same cycles as Ops. Never claim an operator's follow-up or record
// a customer contact. Use sign-in metadata only, without reading company documents.
async function eligible(client: PlatformDb, now: Date, enabled: z.infer<typeof grants>) {
  if (!agents.some(a => enabled[a])) return [];
  return client.$queryRaw<Candidate[]>`
    WITH current_work AS (
      SELECT w."accountId", CASE WHEN w."accountName" LIKE '%@%' THEN 'Customer' ELSE w."accountName" END AS name, w.cycle, w.status, w.finish, w.clock,
        w."createdAt", w."workDue", w.attention, w."nextAt",
        EXISTS (SELECT 1 FROM "Org" o WHERE o."accountId"=w."accountId" AND o."archivedAt" IS NULL) AS setup,
        EXISTS (SELECT 1 FROM "User" u WHERE u."accountId"=w."accountId" AND u."lastLoginAt">=w."createdAt"+interval '1 day') AS returned
      FROM (${renewalCandidates(now)}) w
      LEFT JOIN "BillingReminderPreference" p ON p."accountId"=w."accountId"
      WHERE w."refusedAt" IS NULL AND w."suspendedAt" IS NULL AND w.finish IS NOT NULL
        AND w.status IN ('trialing','active')
        AND (w."nextAt" IS NULL OR w."nextAt"<=w.clock)
        AND (w."contactAt" IS NULL OR w."contactAt"<=w.clock-interval '24 hours')
        AND CASE WHEN w.status='trialing' THEN coalesce(p.trials,true) ELSE coalesce(p.renewals,true) END
    )
    SELECT "accountId", name, cycle, 'onboarding' AS agent,
      CASE WHEN NOT setup THEN 'setup' ELSE 'access' END AS reason, "createdAt"+interval '7 days' AS "dueAt"
    FROM current_work WHERE ${enabled.onboarding} AND status='trialing' AND finish>=clock
      AND "createdAt" BETWEEN clock-interval '30 days' AND clock-interval '7 days' AND (NOT setup OR NOT returned)
    UNION ALL
    SELECT "accountId", name, cycle, 'trial', CASE WHEN finish<clock THEN 'ended' ELSE 'ending' END, "workDue"
    FROM current_work WHERE ${enabled.trial} AND status='trialing'
      AND ("workDue"<=clock+interval '7 days' OR "nextAt"<=clock)
    UNION ALL
    SELECT "accountId", name, cycle, 'renewal', CASE WHEN attention THEN 'exception' ELSE 'renewal' END, "workDue"
    FROM current_work WHERE ${enabled.renewal} AND status='active'
      AND (attention OR "workDue"<=clock+interval '7 days')`;
}

// Serialise the worker with owner commands and pauses. A failure rolls back
// the task changes and the permission change or review together.
async function reconcile(command?: { actor: string; input: Command }) {
  return db.$transaction(async tx => {
    const [active] = await tx.$queryRaw<{ updatedAt: Date }[]>`
      SELECT "updatedAt" FROM "PlatformSetting" WHERE key='switch.opsCopilots'
      AND "value"->'open'='true'::jsonb FOR UPDATE`;
    if (!active) {
      if (command) throw new DraftError(403, 'Internal Ops assistants are off.');
      return;
    }
    const now = new Date();
    const policy = await permissions(tx);
    const input = command?.input;
    if (input && input.revision !== policy.revision) throw stale();
    const scope = input?.action === 'dispatch' ? input.agents : undefined;
    if (input?.action === 'dispatch') {
      if (input.switchRevision !== active.updatedAt.toISOString()) throw stale();
      if (input.agents.some(agent => !policy.grants[agent])) {
        throw new DraftError(403, 'Choose only agents enabled in Delegate work.');
      }
    }
    const enabled = input?.action === 'delegate' ? input.grants : { ...policy.grants };
    if (scope) for (const agent of agents) enabled[agent] &&= scope.includes(agent);
    if (input?.action === 'delegate') {
      const updatedAt = new Date(Math.max(+now, policy.revision ? Date.parse(policy.revision) + 1 : 0));
      const data = { value: enabled, updatedAt, updatedByUserId: command!.actor };
      await tx.platformSetting.upsert({ where: { key }, create: { key, ...data }, update: data });
    } else if (!agents.some(a => enabled[a])) {
      if (command) throw new DraftError(409, 'Delegate at least one type of work first.');
      return;
    }
    const candidates = await eligible(tx, now, enabled);
    const live = new Map(candidates.map(c => [identity(c), c]));
    // A targeted check cannot close another agent's work or mark the whole team current.
    const where = scope ? { agent: { in: scope } } : {};
    const existing = await tx.opsAiTask.findMany({ where });
    const cutoff = new Date(+now - 90 * 86400000);
    const expired: string[] = [];
    const close: string[] = [];
    for (const row of existing) {
      const current = live.get(identity(row));
      live.delete(identity(row));
      // Keep a decision while it still suppresses a matching task.
      if (row.reviewedAt) {
        if (!current && row.reviewedAt < cutoff) expired.push(row.id);
        continue;
      }
      if (!current) {
        if (!row.closedAt) close.push(row.id);
      } else if (row.closedAt || +row.dueAt !== +current.dueAt) {
        await tx.opsAiTask.update({ where: { id: row.id }, data: { closedAt: null, dueAt: current.dueAt, updatedAt: now } });
      }
    }
    if (close.length) await tx.opsAiTask.updateMany({ where: { id: { in: close } }, data: { closedAt: now, updatedAt: now } });
    if (live.size) await tx.opsAiTask.createMany({
      data: Array.from(live.values()).map(({ accountId, cycle, agent, reason, dueAt }) =>
        ({ accountId, cycle, agent, reason, dueAt, createdAt: now, updatedAt: now })), skipDuplicates: true,
    });
    if (input?.action === 'review') {
      const done = await tx.opsAiTask.updateMany({
        where: { id: input.id, updatedAt: new Date(input.updatedAt), reviewedAt: null, closedAt: null },
        data: { reviewedAt: now, updatedAt: now },
      });
      if (!done.count) throw stale();
    }
    if (command) await tx.operatorAuditEvent.create({ data: {
      operatorUserId: command.actor, at: now, action: 'OPS_AI_ASSIGNMENT_' + command.input.action.toUpperCase(),
      detail: command.input.action === 'review' ? { taskId: command.input.id } : { grants: enabled },
    } });
    if (!scope || agents.every(a => enabled[a] === policy.grants[a])) await tx.platformSetting.upsert({ where: { key: runKey },
      create: { key: runKey, value: now.toISOString() }, update: { value: now.toISOString() } });
    await tx.opsAiTask.deleteMany({ where: { ...where, OR: [{ closedAt: { lt: cutoff } }, { id: { in: expired } }] } });
  }, { timeout: 15000 });
}

export async function assignmentReport() {
  const switchRevision = await requireEnabled();
  const now = new Date();
  const since = todayIST(+now);
  const policy = await permissions(db);
  const [current, tasks, last] = await Promise.all([
    eligible(db, now, policy.grants),
    db.opsAiTask.findMany({ where: { OR: [
      { closedAt: null, reviewedAt: null }, { createdAt: { gte: since } },
      { closedAt: { gte: since } }, { reviewedAt: { gte: since } },
    ] }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }] }),
    db.platformSetting.findUnique({ where: { key: runKey } }),
  ]);
  if (await requireEnabled() !== switchRevision || (await permissions(db)).revision !== policy.revision) throw stale();
  const live = new Map(current.map(c => [identity(c), c]));
  const open = tasks.flatMap(t => {
    const c = live.get(identity(t));
    return !t.closedAt && !t.reviewedAt && c && +c.dueAt === +t.dueAt ? [{ id: t.id, updatedAt: t.updatedAt, ...c }] : [];
  });
  const report = agents.map(agent => {
    const rows = tasks.filter(t => t.agent === agent);
    return { agent, open: open.filter(t => t.agent === agent).length,
      created: rows.filter(t => t.createdAt >= since).length,
      reviewed: rows.filter(t => t.reviewedAt && t.reviewedAt >= since).length,
      closed: rows.filter(t => t.closedAt && t.closedAt >= since).length };
  });
  return { ...policy, switchRevision, lastRun: last?.value ?? null, report, open };
}

export async function runAssignmentCommand(actor: string, input: Command) {
  await reconcile({ actor, input });
  return assignmentReport();
}

export const runAssignments = () => outsideTenant('ops: maintain internal follow-up tasks', () => reconcile());

export function startAssignments() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const interval = 15 * 60_000;
  const tick = () => exclusive('ops.ai.assignments', leaseFor(interval), runAssignments, { idempotent: true })
    .catch(() => console.error('[ops.ai] Assignment check failed'));
  registerJob('ops.ai.assignments', tick, interval);
  setInterval(tick, interval).unref();
}
