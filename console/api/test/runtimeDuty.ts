// Invoked only by scripts/test-database-check.sh --with-service on its private socket.
import assert from 'node:assert/strict';
import pg from 'pg';
import { pgStore } from '../src/store.js';
import { worldWithStore } from './helpers.js';

const host = process.argv[2];
assert.match(host, /^\/tmp\/clor-db-check\.[A-Za-z0-9]{8}$/);
const pool = new pg.Pool({ host, port: 5432, user: 'clor_console_app', database: 'clor_console', max: 3 });
try {
  const { as, ids, post, clock, store } = await worldWithStore(() => pgStore(pool));
  const { agent: owner, code } = await as('OWNER');
  await as('ENGINEER');
  const { agent: viewer } = await as('VIEWER');
  const path = '/monitoring/duty';
  const read = async (agent = viewer) => (await agent.get('/api' + path).expect(200)).body;
  const { people }: { people: { id: string; revision: number }[] } = await read(owner);
  const contacts = people.map(({ id, revision }) => ({ id, revision }));
  const start = Math.floor(clock.at / 60000) * 60000;
  const shift = {
    action: 'add', start, end: start + 3600000, reason: 'Confirmed morning cover',
    lead: contacts.find(p => p.id === ids.engineer),
    backup: contacts.find(p => p.id !== ids.engineer),
  };
  assert.ok(shift.lead && shift.backup);
  await post(viewer, path, shift).expect(403);
  const book = () => post(owner, path, shift);
  const results = await Promise.all([book(), book()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const current = await read();
  assert.equal(current.current.lead, 'dev-engineer');
  assert.equal(current.current.hasBackup, true);
  assert.equal('people' in current || 'shifts' in current, false);
  console.log('Owner bookings returned 200 and 409. Viewer saw coverage without the directory and could not book.');

  const next = { ...shift, start: shift.end, end: shift.end + 3600000, lead: shift.backup, backup: null };
  const { body } = await post(owner, path, next).expect(200);
  clock.at = shift.end;
  assert.equal((await read()).current.lead, current.current.backup);
  const cancel = { action: 'remove', id: body.id, reason: 'Replacement confirmed' };
  await post(viewer, path, cancel).expect(403);
  await post(owner, path, cancel).expect(401);
  await post(owner, '/step-up', { code: code() }).expect(200);
  await post(owner, path, { ...cancel, reason: 'Simulate audit failure' }).expect(500);
  assert.equal((await read(owner)).shifts[0].id, body.id);
  await post(owner, path, cancel).expect(200);
  await post(owner, path, cancel).expect(409);
  assert.equal((await read()).current, null);
  const history = await store.listAudit({ limit: 100 });
  assert.deepEqual(history.map(e => e.action).filter(a => a.startsWith('DUTY_')).reverse(),
    ['DUTY_ADDED', 'DUTY_ADDED', 'DUTY_REMOVED']);
  console.log('Handover, refused audit write, cancellation and stale retry verified with exactly three duty events.');
} finally {
  await pool.end();
}
