import { request } from 'node:http';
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

function connection() {
  const target = process.env.OPS_N8N_SALES_TARGET;
  const token = process.env.OPS_N8N_SALES_TOKEN;
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return;
  if (target !== 'local' && target !== 'sidecar') return;
  const port = target === 'local' ? Number(process.env.OPS_N8N_LOCAL_PORT || 5678) : 5678;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
  return { hostname: target === 'local' ? '127.0.0.1' : 'ops-n8n', port, token };
}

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

function post({ hostname, port, token }: NonNullable<ReturnType<typeof connection>>, body: string) {
  return new Promise<unknown>((resolve, reject) => {
    // Use a direct private connection, without HTTP proxies or redirects.
    const req = request({ hostname, port, method: 'POST', agent: false,
      path: '/webhook/clor-sales-v1', signal: AbortSignal.timeout(2000),
      headers: { 'Content-Type': 'application/json', 'X-CLOR-Sales-Key': token },
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] || '')) {
        res.destroy();
        return reject(new Error('Sales workflow unavailable'));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 1024) res.destroy(new Error('Oversized response'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

export async function rankSales(leads: Lead[], work: Work[], now: Date): Promise<Ranking | undefined> {
  const config = connection();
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
  if (!connection() || prior.length !== leads.length || !valid(result.order, leads.length) ||
      !prior.every((w, i) => !w.held && w.id === leads[i].id && w.updatedAt === leads[i].updatedAt.toISOString()) ||
      await activeSales() !== result.roster) return;
  return result.order.map(index => leads[index]);
}
