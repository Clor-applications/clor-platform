import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { grants, grantsKey } from './agentPolicy.js';
import { DraftError } from './support.js';

export const queues = ['sales', 'support', 'finance', 'reviews', 'incidents', 'onboarding', 'trial', 'renewal'] as const;
type Queue = typeof queues[number];
const timestamp = z.string().datetime();
export const teamVersions = { revision: timestamp.nullable(), switchRevision: timestamp, assignmentRevision: timestamp.nullable() };
const current = { id: z.string().min(1).max(64), version: z.number().int().positive() };
export const followUpInput = z.discriminatedUnion('action', [
  z.object({ ...teamVersions, action: z.literal('start'), queue: z.enum(queues), dueAt: timestamp }).strict(),
  z.object({ ...teamVersions, ...current, action: z.literal('reschedule'), dueAt: timestamp }).strict(),
  z.object({ ...teamVersions, ...current, action: z.literal('stop') }).strict(),
]);
type Command = z.infer<typeof followUpInput>;
type Agent = { id: string; schedule: string; checks: Queue[] };
const stale = () => new DraftError(409, 'Follow-ups changed. Refresh the agent and try again.');

export async function queuePolicy(client: PlatformDb) {
  const row = await client.platformSetting.findUnique({ where: { key: grantsKey } });
  const policy = grants.safeParse(row?.value);
  const allowed = queues.filter(k => (k !== 'onboarding' && k !== 'trial' && k !== 'renewal') ||
    (policy.success && policy.data[k]));
  return { allowed, assignmentRevision: row?.updatedAt.toISOString() ?? null };
}

export async function followUps() {
  const [active, recent, policy] = await Promise.all([
    db.opsAgentFollowUp.findMany({ where: { closedAt: null }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }] }),
    db.opsAgentFollowUp.findMany({ where: { closedAt: { not: null } }, orderBy: { closedAt: 'desc' }, take: 30 }),
    queuePolicy(db),
  ]);
  const now = new Date();
  return { active: active.map(task => ({ ...task, due: task.dueAt <= now })), recent, ...policy };
}

export async function changeFollowUp(tx: PlatformDb, actor: string, agent: Agent, allowed: Queue[], input: Command) {
  const now = new Date();
  const dueAt = input.action === 'stop' ? null : new Date(input.dueAt);
  if (dueAt && (!Number.isFinite(+dueAt) || dueAt <= now)) throw new DraftError(400, 'Choose a future deadline.');
  const task = input.action === 'start' ? null : await tx.opsAgentFollowUp.findFirst({
    where: { id: input.id, agentId: agent.id, version: input.version, closedAt: null },
  });
  if (input.action !== 'start' && !task) throw stale();
  const queue = input.action === 'start' ? input.queue : task!.queue as Queue;
  if (input.action !== 'stop' && (agent.schedule !== 'every15m' || !agent.checks.includes(queue) || !allowed.includes(queue))) {
    throw new DraftError(403, 'Choose an assigned check on a scheduled agent.');
  }
  let id;
  if (task) {
    const data = dueAt ? { dueAt, escalatedAt: null } : { closedAt: now, outcome: 'stopped' };
    const updated = await tx.opsAgentFollowUp.updateMany({
      where: { id: task.id, version: task.version, closedAt: null }, data: { ...data, version: { increment: 1 } },
    });
    if (!updated.count) throw stale();
    id = task.id;
  } else {
    const where = { agentId: agent.id, queue, closedAt: null };
    if (await tx.opsAgentFollowUp.findFirst({ where })) throw stale();
    const created = await tx.opsAgentFollowUp.create({ data: { agentId: agent.id, queue, dueAt: dueAt!, createdAt: now } });
    id = created.id;
  }
  await tx.operatorAuditEvent.create({ data: {
    operatorUserId: actor, action: 'OPS_AGENT_FOLLOW_UP_' + input.action.toUpperCase(),
    detail: { id, agentId: agent.id, queue, dueAt: dueAt?.toISOString() ?? null },
  } });
  return { id };
}

// Called only by scheduled reports under the same switch lock as owner edits.
// A missing observation is never evidence that a queue cleared.
export async function recordFollowUps(tx: PlatformDb, at: Date, results: {
  id: string; rows: { check: Queue; count: number | null }[];
}[]) {
  const pending = await tx.opsAgentFollowUp.findMany({ where: { closedAt: null, createdAt: { lte: at } } });
  // The lifecycle queues are produced by a separate worker. Use its actual
  // observation time so a pre-deadline zero cannot close a task after a delay.
  const lifecycle = new Set(['onboarding', 'trial', 'renewal']);
  const run = pending.some(t => lifecycle.has(t.queue))
    ? await tx.platformSetting.findUnique({ where: { key: 'ops.ai.assignmentRun' } }) : null;
  const syncedAt = typeof run?.value === 'string' ? new Date(run.value) : null;
  const counts = new Map(results.map(r => [r.id, new Map(r.rows.map(row => [row.check, row.count]))]));
  for (const task of pending) {
    const count = counts.get(task.agentId)?.get(task.queue as Queue);
    const observed = lifecycle.has(task.queue) ? syncedAt : at;
    if (count == null || !observed || !(observed >= task.createdAt && observed <= at) ||
        +at - +observed > 30 * 60000 || (task.lastCheckedAt && task.lastCheckedAt >= observed)) continue;
    const due = observed >= task.dueAt;
    await tx.opsAgentFollowUp.update({
      where: { id: task.id },
      data: {
        firstCount: task.firstCount ?? count, lastCount: count, lastCheckedAt: observed, runs: { increment: 1 },
        ...(due && count > 0 && !task.escalatedAt && { escalatedAt: at }),
        ...(due && count === 0 && { closedAt: at, outcome: 'clear' }),
      },
    });
  }
  await tx.opsAgentFollowUp.deleteMany({ where: { closedAt: { lt: new Date(+at - 90 * 86400000) } } });
}
