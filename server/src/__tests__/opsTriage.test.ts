import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { listAgents } from '../services/aiWorkspace/agents.js';
import { prepareTriage, reviewTriage } from '../services/aiWorkspace/triage.js';

vi.mock('../services/aiWorkspace/agents.js', () => ({ listAgents: vi.fn() }));
const revision = '2026-12-29T12:00:00Z';
const agent = (id: string, check: 'incidents' | 'support' | 'reviews') => ({
  id, name: id, schedule: 'every15m' as const, checks: [check], threshold: 1,
  description: 'Private', instructions: 'Private instruction', starter: '',
});
const agents = [agent('operations', 'incidents'), agent('support', 'support'), agent('finance', 'reviews')];
const team = { enabled: true, revision, latest: null, agents };
const row = (signal: string) => ({ signal, id: 'private-' + signal, version: new Date(revision),
  record: { title: 'private alert', number: 'private invoice', email: 'private@example.com' } });
const inbox = { incidents: [row('seen'), row('unacknowledged')], support: [row('reply'), row('follow_up')],
  payments: [row('pending'), row('past_due')] };
const orders = { incidents: [1, 0], support: [1, 0], payments: [1, 0] };
let reply: unknown;
const requests: unknown[] = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    requests.push([req.url, req.headers['x-clor-triage-key'], req.headers['x-clor-sales-key'], JSON.parse(body)]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
});
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Expected local port');
  vi.stubEnv('OPS_N8N_LOCAL_PORT', String(bound.port));
  vi.stubEnv('OPS_N8N_SALES_TOKEN', 'a'.repeat(64));
});
beforeEach(() => {
  vi.stubEnv('OPS_N8N_TRIAGE_TARGET', 'local');
  vi.stubEnv('OPS_N8N_TRIAGE_TOKEN', 'b'.repeat(64));
  vi.mocked(listAgents).mockResolvedValue(team);
  requests.length = 0;
  reply = { version: 1, orders };
});
afterAll(() => {
  vi.unstubAllEnvs();
  return new Promise<void>(resolve => server.close(() => resolve()));
});

it('sends only labels and discards stale results without repeating the request on read', async () => {
  const plan = await prepareTriage(inbox);
  expect(await reviewTriage(inbox, plan)).toEqual(orders);
  expect(JSON.stringify(plan)).not.toContain('private');
  expect(await reviewTriage({ ...inbox, incidents: [...inbox.incidents].reverse() }, plan)).toBeUndefined();
  expect(await reviewTriage({ ...inbox, payments: [{ ...inbox.payments[0], version: new Date(1) }, inbox.payments[1]] }, plan)).toBeUndefined();
  expect(await reviewTriage({ ...inbox, support: [{ ...inbox.support[0], signal: 'assigned' }, inbox.support[1]] }, plan)).toBeUndefined();
  vi.mocked(listAgents).mockResolvedValueOnce({ ...team, revision: null });
  expect(await reviewTriage(inbox, plan)).toBeUndefined();
  expect(requests).toEqual([['/webhook/clor-triage-v1', 'b'.repeat(64), undefined,
    { version: 1, queues: { incidents: ['seen', 'unacknowledged'], support: ['reply', 'follow_up'], payments: ['pending', 'past_due'] } }]]);
});

it('omits paused, manual and reassigned queues and refuses missing, shared or external connections', async () => {
  vi.mocked(listAgents).mockResolvedValueOnce({ ...team, agents: [
    { ...agents[0], schedule: 'paused' }, agents[1], { ...agents[2], schedule: 'manual' },
  ] });
  reply = { version: 1, orders: { support: [1, 0] } };
  expect((await prepareTriage(inbox))?.orders).toEqual({ support: [1, 0] });
  expect(requests[0]).toEqual(['/webhook/clor-triage-v1', 'b'.repeat(64), undefined,
    { version: 1, queues: { support: ['reply', 'follow_up'] } }]);
  vi.mocked(listAgents).mockResolvedValueOnce({ ...team, agents: [agent('finance', 'support')] });
  expect(await prepareTriage(inbox)).toBeUndefined();
  vi.mocked(listAgents).mockResolvedValueOnce({ ...team, enabled: false });
  expect(await prepareTriage(inbox)).toBeUndefined();
  expect(await prepareTriage({ support: [], incidents: [], payments: [] })).toBeUndefined();
  expect(await prepareTriage({ ...inbox, support: [row('private@example.com')] })).toBeUndefined();
  vi.stubEnv('OPS_N8N_TRIAGE_TARGET', 'https://example.invalid');
  expect(await prepareTriage(inbox)).toBeUndefined();
  vi.stubEnv('OPS_N8N_TRIAGE_TARGET', 'local');
  for (const token of ['', 'a'.repeat(64)]) {
    vi.stubEnv('OPS_N8N_TRIAGE_TOKEN', token);
    expect(await prepareTriage(inbox)).toBeUndefined();
  }
  expect(requests).toHaveLength(1);
});

it('refuses missing, invented, repeated, out-of-range and actionable answers', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    for (const invalid of [{}, { ...orders, sales: [0] }, { ...orders, payments: [0, 0] },
      { ...orders, support: [1, 2] }, { ...orders, incidents: [1] }, { ...orders, send: true }]) {
      reply = { version: 1, orders: invalid };
      expect(await prepareTriage(inbox)).toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(6);
  } finally { warn.mockRestore(); }
});
