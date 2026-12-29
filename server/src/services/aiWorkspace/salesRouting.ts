import { connection, post } from './privateWorkflow.js';
import { z } from 'zod';
import { listAgents } from './agents.js';

type Lead = { id: string; status: string; updatedAt: Date; createdAt: Date; followUpAt: Date | null };
type Work = { id: string; kind: string; updatedAt: string; held: boolean };
export const ranking = z.object({
  roster: z.string().nullable(),
  order: z.array(z.number().int().min(0).max(7)).min(2).max(8),
});
type Ranking = z.infer<typeof ranking>;
const response = ranking.pick({ order: true }).extend({ version: z.literal(1) }).strict();

async function activeSales() {
  const team = await listAgents();
  if (team.enabled && team.agents.some(a => a.id === 'sales' && a.schedule === 'every15m' && a.checks.includes('sales'))) {
    return team.revision;
  }
  return undefined;
}

// The workflow can suggest only a permutation of this exact batch. Never give
// it a record ID, contact, message, company, timestamp, invoice or API access.
function valid(order: number[], size: number) {
  return order.length === size && new Set(order).size === size && order.every(index => index < size);
}

export async function rankSales(leads: Lead[], work: Work[], now: Date): Promise<Ranking | undefined> {
  const config = connection('sales');
  if (!config || leads.length < 2 || leads.length > 8 || work.some(w => w.kind === 'sales' && w.held)) return;
  try {
    const roster = await activeSales();
    if (roster === undefined) return;
    const batch = leads.map(lead => ({
      stage: z.enum(['NEW', 'CONTACTED', 'DEMO_DONE']).parse(lead.status),
      overdue: +now - +(lead.followUpAt ?? lead.createdAt) >= 24 * 60 * 60_000,
    }));
    const { order } = response.parse(await post(config, JSON.stringify({ version: 1, leads: batch })));
    if (!valid(order, leads.length)) throw new Error('Invalid order');
    return { roster, order };
  } catch {
    // Keep the normal review queue intact even if the sidecar is down.
    console.warn('[ops.ai] Sales ranking unavailable. Using the standard order.');
  }
}

export async function orderedSales<T extends Lead>(leads: T[], work: Work[], result: Ranking) {
  const prior = work.filter(w => w.kind === 'sales');
  if (!connection('sales') || prior.length !== leads.length || !valid(result.order, leads.length) ||
      !prior.every((w, i) => !w.held && w.id === leads[i].id && w.updatedAt === leads[i].updatedAt.toISOString()) ||
      await activeSales() !== result.roster) return;
  return result.order.map(index => leads[index]);
}
