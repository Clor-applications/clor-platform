import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { switchState } from '../platformSwitches.js';
import { grants, grantsKey, lockAssistants } from './agentPolicy.js';
import { snapshot } from './brief.js';
import { DraftError } from './support.js';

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
export const assignChecksInput = z.object({
  checks: fields.shape.checks, revision, switchRevision: z.string().datetime(), assignmentRevision: revision,
}).strict();
const rows = z.array(z.object({ check: queue, count: z.number().int().nonnegative().nullable() }));
const reports = z.object({
  revision, switchRevision: z.string(), at: z.string().datetime(),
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
  const latest = active.open && saved.success && saved.data.revision === team.revision &&
    saved.data.switchRevision === active.updatedAt?.toISOString() ? saved.data : null;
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
    return persist(tx, actor, team, next, !input.id);
  });
}

async function persist(tx: PlatformDb, actor: string, team: ReturnType<typeof read>, next: Agent, creating: boolean) {
  const value = creating ? [...team.agents, next] : team.agents.map(a => a.id === next.id ? next : a);
  const updatedAt = new Date(Math.max(Date.now(), team.revision ? Date.parse(team.revision) + 1 : 0));
  const data = { value, updatedAt, updatedByUserId: actor };
  const changed = team.revision
    ? await tx.platformSetting.updateMany({ where: { key, updatedAt: new Date(team.revision) }, data })
    : await tx.platformSetting.createMany({ data: [{ key, ...data }], skipDuplicates: true });
  if (!changed.count) throw stale();
  await tx.operatorAuditEvent.create({ data: {
    operatorUserId: actor, action: creating ? 'OPS_AGENT_CREATED' : 'OPS_AGENT_UPDATED',
    detail: { agentId: next.id, checks: next.checks, schedule: next.schedule, threshold: next.threshold },
  } });
  return { id: next.id, revision: updatedAt.toISOString() };
}

// A manager confirmation may only append checks. Never accept agent settings,
// schedule changes, free text or a new delegation from this command.
export async function assignChecks(actor: string, id: string, input: z.infer<typeof assignChecksInput>) {
  return db.$transaction(async tx => {
    const active = await lockAssistants(tx);
    if (!active) throw new DraftError(403, 'Internal Ops assistants are off.');
    const team = read(await tx.platformSetting.findUnique({ where: { key } }));
    const policy = await tx.platformSetting.findUnique({ where: { key: grantsKey } });
    if (input.switchRevision !== active.updatedAt.toISOString() || input.revision !== team.revision ||
        input.assignmentRevision !== (policy?.updatedAt.toISOString() ?? null)) throw stale();
    const current = team.agents.find(a => a.id === id);
    if (!current) throw new DraftError(404, 'Agent not found.');
    if (current.schedule === 'paused') throw new DraftError(403, 'This agent is paused.');
    const allowed = grants.safeParse(policy?.value);
    for (const check of input.checks) {
      if (current.checks.includes(check)) throw stale();
      if ((check === 'onboarding' || check === 'trial' || check === 'renewal') && !(allowed.success && allowed.data[check])) {
        throw new DraftError(403, 'Enable this check in Delegate work first.');
      }
    }
    return persist(tx, actor, team, { ...current, checks: [...current.checks, ...input.checks] }, false);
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
  const policy = await db.platformSetting.findUnique({ where: { key: grantsKey } });
  const allowedGrants = grants.safeParse(policy?.value);
  if (allowedGrants.success) {
    const allowed = (['onboarding', 'trial', 'renewal'] as const).filter(k => allowedGrants.data[k]);
    const tasks = await db.opsAiTask.groupBy({ by: ['agent'], where: {
      agent: { in: allowed }, closedAt: null, reviewedAt: null, OR: [{ watchingAt: null }, { escalatedAt: { not: null } }],
    }, _count: true });
    for (const check of allowed) counts[check] = tasks.find(t => t.agent === check)?._count ?? 0;
  }
  return agents.map(a => ({ id: a.id, rows: a.checks.map(check => ({ check, count: counts[check] })) }));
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
  const results = await collect(selected, now);
  const latest = await switchState('opsCopilots');
  if (!latest.open || +latest.updatedAt! !== +active.updatedAt ||
      read(await db.platformSetting.findUnique({ where: { key } })).revision !== team.revision) throw stale();
  const value = { at: now.toISOString(), revision: team.revision, switchRevision: active.updatedAt.toISOString(), results };
  if (!id) await db.platformSetting.upsert({ where: { key: reportsKey }, create: { key: reportsKey, value }, update: { value } });
  return value;
}
