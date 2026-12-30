import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { renewalCandidates } from '../../billing/renewalCandidates.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { DraftError, todayIST } from './support.js';
import { recordOutcomes, recentCompletions, supervision } from './responsibilities.js';
import { grants, grantsKey as key, lockAssistants } from './agentPolicy.js';
import { requireEnabled } from './opsDrafts.js';

const responsibilityKey = 'ops.ai.responsibilities';
const runKey = 'ops.ai.assignmentRun';
const agents = ['onboarding', 'trial', 'renewal'] as const;
type Agent = typeof agents[number];
const selection = z.array(z.enum(agents)).max(agents.length).refine(list => new Set(list).size === list.length);
const responsibilities = z.object({ agents: selection, revision: z.string().datetime() }).strict();
const revision = z.string().datetime().nullable();
export const assignmentCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delegate'), grants, revision }).strict(),
  z.object({ action: z.literal('run'), revision }).strict(),
  z.object({ action: z.literal('automate'), agents: selection, revision, switchRevision: z.string().datetime() }).strict(),
  z.object({
    action: z.literal('dispatch'), revision, switchRevision: z.string().datetime(),
    agents: selection.refine(list => list.length > 0),
  }).strict(),
  z.object({ action: z.literal('review'), revision, id: z.string().min(1).max(100), updatedAt: z.string().datetime() }).strict(),
]);
type Command = z.infer<typeof assignmentCommand>;
type Candidate = { accountId: string; cycle: string; agent: Agent; reason: string; dueAt: Date; name: string; finish: Date; promised: Date | null };
const identity = (c: { accountId: string; cycle: string; agent: string; reason: string }) => JSON.stringify([c.accountId, c.cycle, c.agent, c.reason]);
const stale = () => new DraftError(409, 'Assignments changed. Refresh the list before continuing.');

async function permissions(client: PlatformDb) {
  const rows = await client.platformSetting.findMany({ where: { key: { in: [key, responsibilityKey] } } });
  const row = rows.find(r => r.key === key);
  const revision = row?.updatedAt.toISOString() ?? null;
  const allowed = row ? grants.parse(row.value) : { onboarding: false, trial: false, renewal: false };
  const saved = responsibilities.safeParse(rows.find(r => r.key === responsibilityKey)?.value);
  // A settings write from an older server must never restore a revoked responsibility.
  const managed = saved.success && saved.data.revision === revision ? saved.data.agents.filter(a => allowed[a]) : [];
  return { grants: allowed, revision, managed };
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
      CASE WHEN NOT setup THEN 'setup' ELSE 'access' END AS reason, "createdAt"+interval '7 days' AS "dueAt", finish, "nextAt" AS promised
    FROM current_work WHERE ${enabled.onboarding} AND status='trialing' AND finish>=clock
      AND "createdAt" BETWEEN clock-interval '30 days' AND clock-interval '7 days' AND (NOT setup OR NOT returned)
    UNION ALL
    SELECT "accountId", name, cycle, 'trial', CASE WHEN finish<clock THEN 'ended' ELSE 'ending' END, "workDue", finish, "nextAt"
    FROM current_work WHERE ${enabled.trial} AND status='trialing'
      AND ("workDue"<=clock+interval '7 days' OR "nextAt"<=clock)
    UNION ALL
    SELECT "accountId", name, cycle, 'renewal', CASE WHEN attention THEN 'exception' ELSE 'renewal' END, "workDue", finish, "nextAt"
    FROM current_work WHERE ${enabled.renewal} AND status='active'
      AND (attention OR "workDue"<=clock+interval '7 days')`;
}

// Serialise the worker with owner commands and pauses. A failure rolls back
// the task changes and the permission change or review together.
async function reconcile(command?: { actor: string; input: Command }) {
  return db.$transaction(async tx => {
    const active = await lockAssistants(tx);
    if (!active) {
      if (command) throw new DraftError(403, 'Internal Ops assistants are off.');
      return;
    }
    const now = new Date();
    const policy = await permissions(tx);
    const input = command?.input;
    if (input && input.revision !== policy.revision) throw stale();
    const scope = input?.action === 'dispatch' ? input.agents : undefined;
    if (input?.action === 'dispatch' || input?.action === 'automate') {
      if (input.switchRevision !== active.updatedAt.toISOString()) throw stale();
      if (input.agents.some(agent => !policy.grants[agent])) {
        throw new DraftError(403, 'Choose only agents enabled in Delegate work.');
      }
    }
    const enabled = input?.action === 'delegate' ? input.grants : { ...policy.grants };
    if (scope) for (const agent of agents) enabled[agent] &&= scope.includes(agent);
    const managed = input?.action === 'automate' ? input.agents : policy.managed.filter(a => enabled[a]);
    if (input?.action === 'delegate' || input?.action === 'automate') {
      const updatedAt = new Date(Math.max(+now, policy.revision ? Date.parse(policy.revision) + 1 : 0));
      const data = { value: enabled, updatedAt, updatedByUserId: command!.actor };
      await tx.platformSetting.upsert({ where: { key }, create: { key, ...data }, update: data });
      const revoked = agents.filter(a => policy.grants[a] && !enabled[a]);
      if (revoked.length) await tx.opsAgentFollowUp.updateMany({
        where: { closedAt: null, queue: { in: revoked } }, data: { closedAt: now, outcome: 'removed' },
      });
      const approval = { value: { agents: managed, revision: updatedAt.toISOString() }, updatedByUserId: command!.actor };
      await tx.platformSetting.upsert({ where: { key: responsibilityKey },
        create: { key: responsibilityKey, ...approval }, update: approval });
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
    const verify: string[] = [];
    for (const row of existing) {
      const current = live.get(identity(row));
      live.delete(identity(row));
      // Keep a decision while it still suppresses a matching task.
      if (row.reviewedAt) {
        if (!current && row.reviewedAt < cutoff) expired.push(row.id);
        continue;
      }
      if (!current) {
        if (!row.closedAt) {
          close.push(row.id);
          if (row.watchingAt && managed.some(a => a === row.agent)) verify.push(row.id);
        }
        continue;
      }
      const next = supervision(current, managed.includes(current.agent), now, row);
      if (row.closedAt || +row.dueAt !== +current.dueAt || row.watchingAt?.getTime() !== next.watchingAt?.getTime()
        || row.escalatedAt?.getTime() !== next.escalatedAt?.getTime() || row.escalateAt?.getTime() !== next.escalateAt?.getTime()) {
        await tx.opsAiTask.update({ where: { id: row.id }, data: {
          ...next, closedAt: null, outcome: null, dueAt: current.dueAt, updatedAt: now,
        } });
      }
    }
    if (close.length) await tx.opsAiTask.updateMany({ where: { id: { in: close } }, data: { closedAt: now, updatedAt: now } });
    await recordOutcomes(tx, verify);
    if (live.size) await tx.opsAiTask.createMany({
      data: Array.from(live.values()).map(item => {
        const { accountId, cycle, agent, reason, dueAt } = item;
        return { accountId, cycle, agent, reason, dueAt, createdAt: now, updatedAt: now,
          ...supervision(item, managed.includes(agent), now) };
      }), skipDuplicates: true,
    });
    if (input?.action === 'review') {
      const done = await tx.opsAiTask.updateMany({
        where: { id: input.id, updatedAt: new Date(input.updatedAt), reviewedAt: null, closedAt: null,
          OR: [{ watchingAt: null }, { escalatedAt: { not: null } }] },
        data: { reviewedAt: now, updatedAt: now },
      });
      if (!done.count) throw stale();
    }
    if (command) await tx.operatorAuditEvent.create({ data: {
      operatorUserId: command.actor, at: now, action: 'OPS_AI_ASSIGNMENT_' + command.input.action.toUpperCase(),
      detail: command.input.action === 'review' ? { taskId: command.input.id } : { grants: enabled, managed },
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
  const [current, tasks, last, completions] = await Promise.all([
    eligible(db, now, policy.grants),
    db.opsAiTask.findMany({ where: { OR: [
      { closedAt: null, reviewedAt: null }, { createdAt: { gte: since } },
      { closedAt: { gte: since } }, { reviewedAt: { gte: since } },
    ] }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }] }),
    db.platformSetting.findUnique({ where: { key: runKey } }),
    recentCompletions(db, now),
  ]);
  if (await requireEnabled() !== switchRevision || (await permissions(db)).revision !== policy.revision) throw stale();
  const live = new Map(current.map(c => [identity(c), c]));
  const pending = tasks.flatMap(t => {
    const c = live.get(identity(t));
    if (t.closedAt || t.reviewedAt || !c || +c.dueAt !== +t.dueAt) return [];
    const { accountId, name, agent, cycle, reason, dueAt } = c;
    return [{ id: t.id, updatedAt: t.updatedAt, accountId, name, agent, cycle, reason, dueAt,
      watchingAt: t.watchingAt, escalateAt: t.escalateAt, escalatedAt: t.escalatedAt }];
  });
  const watching = pending.filter(t => t.watchingAt && !t.escalatedAt);
  const open = pending.filter(t => !t.watchingAt || t.escalatedAt)
    .sort((a, b) => Number(Boolean(b.escalatedAt)) - Number(Boolean(a.escalatedAt)));
  const report = agents.map(agent => {
    const rows = tasks.filter(t => t.agent === agent);
    return { agent, open: open.filter(t => t.agent === agent).length,
      watching: watching.filter(t => t.agent === agent).length,
      escalated: open.filter(t => t.agent === agent && t.escalatedAt).length,
      completed: rows.filter(t => t.outcome && t.closedAt && t.closedAt >= since).length,
      created: rows.filter(t => t.createdAt >= since).length,
      reviewed: rows.filter(t => t.reviewedAt && t.reviewedAt >= since).length,
      closed: rows.filter(t => t.closedAt && t.closedAt >= since).length };
  });
  return { ...policy, switchRevision, lastRun: last?.value ?? null, report, open, watching, completions };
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
