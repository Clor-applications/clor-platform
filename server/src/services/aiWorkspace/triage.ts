import { createHash } from 'node:crypto';
import { z } from 'zod';
import { listAgents } from './agents.js';
import { connection, post } from './privateWorkflow.js';

const lanes = ['incidents', 'support', 'payments'] as const;
type Lane = typeof lanes[number];
const owners = { incidents: 'operations', support: 'support', payments: 'finance' } as const;
const checks = { incidents: 'incidents', support: 'support', payments: 'reviews' } as const;
const allowed = {
  incidents: ['unacknowledged', 'seen'],
  support: ['follow_up', 'unassigned', 'reply', 'assigned'],
  payments: ['past_due', 'pending'],
};
type Entry = { id: string; signal: string; version: Date };
type Inbox = Record<Lane, Entry[]>;
const order = z.array(z.number().int().min(0).max(2)).min(1).max(3);
const orders = z.object({ incidents: order.optional(), support: order.optional(), payments: order.optional() }).strict();
const response = z.object({ version: z.literal(1), orders }).strict();
export const triagePlan = z.object({
  roster: z.string().nullable(), batch: z.string().length(64), orders,
});
type Plan = z.infer<typeof triagePlan>;

async function batchFor(inbox: Inbox) {
  const team = await listAgents();
  if (!team.enabled) return;
  const queues: Partial<Record<Lane, string[]>> = {};
  const digest = createHash('sha256');
  for (const lane of lanes) {
    const agent = team.agents.find(a => a.id === owners[lane]);
    const items = inbox[lane];
    if (agent?.schedule !== 'every15m' || !agent.checks.includes(checks[lane]) || !items.length) continue;
    if (items.length > 3 || items.some(item => !allowed[lane].includes(item.signal))) return;
    queues[lane] = items.map(item => item.signal);
    // Record versions bind the cached result locally. Only status labels go to n8n.
    digest.update(JSON.stringify([lane, items.map(i => [i.id, i.version, i.signal])]));
  }
  if (Object.keys(queues).length) return { queues, roster: team.revision, batch: digest.digest('hex') };
}

function matches(queues: Partial<Record<Lane, string[]>>, result: Plan['orders']) {
  return lanes.every(lane => {
    const n = queues[lane]?.length;
    const indices = result[lane];
    if (!n) return indices === undefined;
    return indices?.length === n && new Set(indices).size === n && indices.every(i => i < n);
  });
}

export async function prepareTriage(inbox: Inbox): Promise<Plan | undefined> {
  const config = connection('triage');
  if (!config) return;
  try {
    const batch = await batchFor(inbox);
    if (!batch) return;
    const { queues, roster, batch: fingerprint } = batch;
    const result = response.parse(await post(config, JSON.stringify({ version: 1, queues })));
    if (!matches(queues, result.orders)) throw new Error('Invalid triage order');
    return { roster, batch: fingerprint, orders: result.orders };
  } catch {
    console.warn('[ops.ai] Private triage unavailable. Using the standard order.');
  }
}

export async function reviewTriage(inbox: Inbox, plan?: Plan) {
  if (!plan || !connection('triage')) return;
  const fresh = await batchFor(inbox).catch(() => undefined);
  if (fresh && fresh.roster === plan.roster && fresh.batch === plan.batch &&
      matches(fresh.queues, plan.orders)) return plan.orders;
}
