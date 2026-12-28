import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { switchState } from '../platformSwitches.js';
import { snapshot } from './brief.js';
import { DraftError, todayIST } from './support.js';
import { assignmentCounts, assignmentRevision } from './assignments.js';

// Owner-managed staff reports. Text is a handoff note, never an executable tool,
// permission, model prompt or customer communication.
const key = 'ops.ai.agents';
const reportsKey = 'ops.ai.agentReports';
const queues = ['sales', 'support', 'finance', 'reviews', 'incidents', 'onboarding', 'trial', 'renewal'] as const;
const queue = z.enum(queues);
type Queue = z.infer<typeof queue>;
const fields = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(3).max(180),
  instructions: z.string().trim().min(3).max(1500),
  starter: z.string().trim().max(160),
  checks: z.array(queue).min(1).max(queues.length).refine(v => new Set(v).size === v.length),
  threshold: z.number().int().min(1).max(999),
  schedule: z.enum(['manual', 'every15m', 'paused']),
}).strict();
const agent = fields.extend({ id: z.string().min(1).max(64) });
type Agent = z.infer<typeof agent>;
const roster = z.array(agent).max(30);
const revision = z.string().datetime().nullable();
export const saveAgentInput = z.object({ id: z.string().min(1).max(64).optional(), revision, agent: fields }).strict();
const rows = z.array(z.object({ check: queue, count: z.number().int().nonnegative().nullable(), delayed: z.literal(true).optional() }));
const reports = z.object({
  revision, delegation: revision.optional(), expiresAt: z.string().datetime(), switchRevision: z.string(), at: z.string().datetime(),
  results: z.array(z.object({ id: z.string(), rows })),
});
const defaults: Agent[] = [
  { id: 'sales', name: 'Sales', checks: ['sales', 'trial'], description: 'Find demo enquiries and trial follow-ups.',
    instructions: 'Review new enquiries first. Check the demo stage before preparing a follow-up for approval.' },
  { id: 'support', name: 'Support', checks: ['support'], description: 'Flag urgent open tickets.',
    instructions: 'Start with the oldest urgent ticket. Read the latest public message before preparing a reply.' },
  { id: 'finance', name: 'Finance', checks: ['reviews', 'finance', 'renewal'], description: 'Track payment reviews, overdue invoices and renewals.',
    instructions: 'Resolve payment reviews before considering reminders. Check opt-outs and the latest payment status.' },
  { id: 'operations', name: 'Operations', checks: ['incidents', 'onboarding'], description: 'Watch critical alerts and stalled onboarding.',
    instructions: 'Prioritise critical incidents. Review setup and access issues after service is stable.' },
].map(item => agent.parse({ ...item, starter: 'What needs my attention?', threshold: 1, schedule: 'every15m' }));

function read(row: { value: unknown; updatedAt: Date } | null) {
  return { agents: row ? roster.parse(row.value) : defaults, revision: row?.updatedAt.toISOString() ?? null };
}
const stale = () => new DraftError(409, 'The team changed. Reload agents before continuing.');

export async function listAgents() {
  const [row, last, active] = await Promise.all([db.platformSetting.findUnique({ where: { key } }),
    db.platformSetting.findUnique({ where: { key: reportsKey } }), switchState('opsCopilots')]);
  const team = read(row);
  const saved = reports.safeParse(last?.value);
  const now = Date.now();
  const latest = active.open && saved.success && saved.data.revision === team.revision &&
    saved.data.switchRevision === active.updatedAt?.toISOString() &&
    Date.parse(saved.data.at) <= now && Date.parse(saved.data.at) >= +todayIST(now) &&
    now - Date.parse(saved.data.at) < 30 * 60_000 && Date.parse(saved.data.expiresAt) > now &&
    (saved.data.delegation === undefined || saved.data.delegation === await assignmentRevision()) ? saved.data : null;
  return { ...team, enabled: active.open, latest };
}

export async function saveAgent(actor: string, input: z.infer<typeof saveAgentInput>) {
  return db.$transaction(async tx => {
    const team = read(await tx.platformSetting.findUnique({ where: { key } }));
    if (input.revision !== team.revision) throw stale();
    if (input.id && !team.agents.some(a => a.id === input.id)) throw new DraftError(404, 'Agent not found.');
    if (!input.id && team.agents.length >= 30) throw new DraftError(400, 'Up to 30 agents are supported.');
    if (team.agents.some(a => a.id !== input.id && a.name.toLowerCase() === input.agent.name.toLowerCase())) {
      throw new DraftError(400, 'Choose a unique agent name.');
    }
    const next = { ...input.agent, id: input.id ?? randomUUID() };
    const value = input.id ? team.agents.map(a => a.id === next.id ? next : a) : [...team.agents, next];
    const updatedAt = new Date(Math.max(Date.now(), team.revision ? Date.parse(team.revision) + 1 : 0));
    const data = { value, updatedAt, updatedByUserId: actor };
    const changed = team.revision
      ? await tx.platformSetting.updateMany({ where: { key, updatedAt: new Date(team.revision) }, data })
      : await tx.platformSetting.createMany({ data: [{ key, ...data }], skipDuplicates: true });
    if (!changed.count) throw stale();
    await tx.operatorAuditEvent.create({ data: {
      operatorUserId: actor, action: input.id ? 'OPS_AGENT_UPDATED' : 'OPS_AGENT_CREATED',
      detail: { agentId: next.id, checks: next.checks, schedule: next.schedule, threshold: next.threshold },
    } });
    return { id: next.id, revision: updatedAt.toISOString() };
  });
}

// Read only aggregate staff workload. Existing delegation remains the sole
// source of task permissions. A disabled task queue never looks clear.
async function collect(agents: Agent[], now: Date) {
  const current = await snapshot(now);
  const counts: Record<Queue, number | null> = {
    incidents: current.incidents, support: current.support, reviews: current.reviews,
    sales: current.leads, finance: current.invoices, onboarding: null, trial: null, renewal: null,
  };
  const delegated = (['onboarding', 'trial', 'renewal'] as const).filter(k => agents.some(a => a.checks.includes(k)));
  const tasks = delegated.length ? await assignmentCounts(now) : null;
  const delayed = new Set<Queue>();
  // Like My AI team, retire snapshots after two missed runs or at India midnight.
  let until = Math.min(+now + 30 * 60_000, +todayIST(+now) + 86400000);
  for (const check of delegated) {
    if (!tasks?.grants[check]) continue;
    if (tasks.checkedAt === null) delayed.add(check);
    else {
      counts[check] = tasks.counts[check];
      until = Math.min(until, tasks.checkedAt + 30 * 60_000);
    }
  }
  const results = agents.map(a => ({ id: a.id, rows: a.checks.map(check => ({
    check, count: counts[check], ...(delayed.has(check) ? { delayed: true as const } : {}),
  })) }));
  return { results, expiresAt: new Date(until).toISOString(), ...(tasks && { delegation: tasks.revision }) };
}

export async function runAgents(id?: string) {
  const active = await switchState('opsCopilots');
  if (!active.open || !active.updatedAt) {
    if (id) throw new DraftError(403, 'Enable internal assistants in My AI team first.');
    return;
  }
  const team = read(await db.platformSetting.findUnique({ where: { key } }));
  const selected = team.agents.filter(a => id ? a.id === id : a.schedule === 'every15m');
  if (!selected.length && id) throw new DraftError(404, 'Agent not found.');
  if (!selected.length) return;
  if (selected[0].schedule === 'paused') throw new DraftError(403, 'This agent is paused.');
  const now = new Date();
  const report = await collect(selected, now);
  const latest = await switchState('opsCopilots');
  if (!latest.open || +latest.updatedAt! !== +active.updatedAt ||
      (report.delegation !== undefined && report.delegation !== await assignmentRevision()) ||
      read(await db.platformSetting.findUnique({ where: { key } })).revision !== team.revision) throw stale();
  const value = { at: now.toISOString(), revision: team.revision, switchRevision: active.updatedAt.toISOString(), ...report };
  if (!id) await db.platformSetting.upsert({ where: { key: reportsKey }, create: { key: reportsKey, value }, update: { value } });
  return value;
}
