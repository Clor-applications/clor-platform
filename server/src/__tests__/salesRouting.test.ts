import { createServer } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { orderedSales, rankSales } from '../services/aiWorkspace/salesRouting.js';
import { listAgents } from '../services/aiWorkspace/agents.js';

vi.mock('../services/aiWorkspace/agents.js', () => ({ listAgents: vi.fn() }));
const now = new Date('2026-12-29T12:00:00Z');
const leads = ['CONTACTED', 'NEW', 'DEMO_DONE'].map((status, i) => ({
  id: 'private-' + i, status, company: 'Private', email: 'private@example.com',
  followUpAt: i === 0 ? new Date(+now - 86_400_000) : null, createdAt: now, updatedAt: now,
}));
const work = leads.map(lead => ({ id: lead.id, updatedAt: lead.updatedAt.toISOString(), kind: 'sales', held: false }));
const roster = { enabled: true, revision: null, latest: null, agents: [
  { id: 'sales', name: 'Sales', schedule: 'every15m' as const, checks: ['sales' as const], threshold: 1, instructions: '', description: '', starter: '' },
] };
const seen: unknown[] = [];
let reply: unknown;
let code = 200;
const server = createServer((req, res) => {
  let body = '';
  req.on('data', part => { body += part; });
  req.on('end', () => {
    seen.push([req.method, req.url, req.headers['x-clor-sales-key'], JSON.parse(body)]);
    res.writeHead(code, { 'Content-Type': 'application/json', Location: '/redirect' });
    res.end(JSON.stringify(reply));
  });
});
beforeAll(async () => {
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Expected local HTTP server');
  vi.stubEnv('OPS_N8N_LOCAL_PORT', String(bound.port));
});
beforeEach(() => {
  vi.stubEnv('OPS_N8N_SALES_TARGET', 'local');
  vi.stubEnv('OPS_N8N_SALES_TOKEN', 'a'.repeat(64));
  vi.mocked(listAgents).mockResolvedValue(roster);
  seen.length = 0;
  reply = { version: 1, order: [1, 2, 0] };
  code = 200;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

it('sends only coarse attributes and accepts a complete order for the same owner batch', async () => {
  const result = await rankSales(leads, work, now);
  expect(seen).toEqual([['POST', '/webhook/clor-sales-v1', 'a'.repeat(64), { version: 1, leads: [
    { stage: 'CONTACTED', overdue: true }, { stage: 'NEW', overdue: false }, { stage: 'DEMO_DONE', overdue: false },
  ] }]]);
  expect(await orderedSales(leads, work, result!)).toEqual([leads[1], leads[2], leads[0]]);
  expect(await orderedSales([...leads].reverse(), work, result!)).toBeUndefined();
  expect(await orderedSales([{ ...leads[0], updatedAt: new Date(+now + 1) }, ...leads.slice(1)], work, result!)).toBeUndefined();
  vi.mocked(listAgents).mockResolvedValue({ ...roster, revision: now.toISOString() });
  expect(await orderedSales(leads, work, result!)).toBeUndefined();
});

it('makes no requests for disabled, paused, held, small or unconfigured queues', async () => {
  vi.mocked(listAgents).mockResolvedValueOnce({ ...roster, enabled: false })
    .mockResolvedValueOnce({ ...roster, agents: [{ ...roster.agents[0], schedule: 'paused' }] });
  expect(await rankSales(leads, work, now)).toBeUndefined();
  expect(await rankSales(leads, work, now)).toBeUndefined();
  expect(await rankSales(leads, work.map(w => ({ ...w, held: true })), now)).toBeUndefined();
  expect(await rankSales([leads[0]], work, now)).toBeUndefined();
  vi.stubEnv('OPS_N8N_SALES_TARGET', 'https://other.example');
  expect(await rankSales(leads, work, now)).toBeUndefined();
  vi.stubEnv('OPS_N8N_SALES_TARGET', 'local');
  vi.stubEnv('OPS_N8N_SALES_TOKEN', '');
  expect(await rankSales(leads, work, now)).toBeUndefined();
  expect(seen).toHaveLength(0);
});

it('rejects redirection, unavailable services and invalid or actionable responses', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const value of [{ order: [0, 0, 1] }, { order: [0, 1] }, { order: [0, 1, 7] },
    { order: [0, 1, 2], send: true }, { order: [1, 0, 2], message: 'x'.repeat(1200) }]) {
    reply = { version: 1, ...value };
    expect(await rankSales(leads, work, now)).toBeUndefined();
  }
  for (code of [302, 503]) expect(await rankSales(leads, work, now)).toBeUndefined();
  expect(seen).toHaveLength(7);
  expect(warning).toHaveBeenCalledTimes(7);
});
