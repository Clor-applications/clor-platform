import { expect, it } from 'vitest';
import { world } from './helpers.js';

// protects=viewer can find an earlier entry across tied times and both IST boundaries; fails_when=rows vanish, repeat or cross the date range; no_claim=no live access
it('reads a full Indian day across pages and ignores newer entries while loading older ones', async () => {
  const w = await world();
  const { agent } = await w.as('VIEWER');
  const start = Date.parse('2025-02-01T00:00:00+05:30');
  const record = (at: number, target: string) => {
    w.clock.at = at;
    return w.store.addAudit({ memberId: w.ids.engineer, actor: 'Staff', ip: 'internal', action: 'RELEASE_STARTED', target, reason: null, detail: {} });
  };
  const saved = w.clock.at;
  await record(start - 1, 'outside');
  for (let i = 0; i < 201; i++) await record(start, 'release-' + i);
  await record(start + 86400000 - 1, 'end');
  await record(start + 86400000, 'outside');
  w.clock.at = saved;
  const range = { from: '2025-02-01', to: '2025-02-01' };
  const first = await agent.get('/api/audit').query(range).expect(200);
  expect(first.headers['cache-control']).toContain('no-store');
  expect(first.body.events).toHaveLength(200);
  expect(first.body.events[0].target).toBe('end');
  expect(first.body.events[0]).not.toHaveProperty('ip');
  expect(first.body.next).toBe(first.body.events.at(-1).id);
  await record(start + 1, 'newer');
  w.clock.at = saved;
  const last = await agent.get('/api/audit').query({ ...range, before: first.body.next }).expect(200);
  expect(last.body.next).toBeNull();
  expect(last.body.events.map((e: { target: string }) => e.target)).toEqual(['release-1', 'release-0']);
  expect(new Set([...first.body.events, ...last.body.events].map(e => e.id)).size).toBe(202);
  expect((await agent.get('/api/audit').query({ ...range, who: w.ids.viewer }).expect(200)).body.events).toEqual([]);
  expect(w.github.calls).toEqual([]);
});

// protects=invalid audit filters fail explicitly; fails_when=a malformed date silently broadens results; no_claim=read only
it('rejects invalid searches and requires a signed-in member', async () => {
  const w = await world();
  const { agent } = await w.as('VIEWER');
  for (const params of ['from=2025-02-29', 'from=2025-05-02&to=2025-05-01', 'before=abc', 'before=9223372036854775808']) {
    await agent.get('/api/audit?' + params).expect(400);
  }
  await w.post(agent, '/auth/sign-out');
  await agent.get('/api/audit?before=1').expect(401);
});
