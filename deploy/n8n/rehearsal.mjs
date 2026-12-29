// Passed on stdin to the compiled API in the disposable ARM64 project.
import assert from 'node:assert/strict';
import { platformPrisma as db } from './dist/utils/platformPrisma.js';
import { dashboard } from './dist/services/aiWorkspace/opsDrafts.js';
import { prepareTeam } from './dist/services/aiWorkspace/team.js';
import { outsideTenant } from './dist/utils/tenantScope.js';
import { prepareTriage, reviewTriage } from './dist/services/aiWorkspace/triage.js';
import { setSwitch } from './dist/services/platformSwitches.js';
import { rankSales, orderedSales } from './dist/services/aiWorkspace/salesRouting.js';

assert.equal(process.env.CLOR_N8N_ISOLATED_TEST, 'yes');
assert.equal(process.env.PLATFORM_DATABASE_URL, 'postgresql://clor_ci:clor_ci@db:5432/clor_platform');
assert.equal(process.env.OPS_N8N_SALES_TARGET, 'sidecar');
const phase = process.argv[2];
assert.ok(['connected', 'connected_again', 'offline', 'restored'].includes(phase));
const now = new Date();
const leads = ['CONTACTED', 'NEW', 'DEMO_DONE'].map((status, i) => ({
  id: String(i), status, updatedAt: now, createdAt: i === 2 ? new Date(+now - 86400000) : now, followUpAt: null,
}));
const work = leads.map(({ id }) => ({ id, kind: 'sales', held: false, updatedAt: now.toISOString() }));
const item = signal => ({ signal, id: 'fixture-' + signal, version: now });
const inbox = { incidents: [item('seen'), item('unacknowledged')], support: [item('reply'), item('follow_up')],
  payments: [item('pending'), item('past_due')] };
await outsideTenant('private Ops integration fixture', async () => {
  if (phase === 'connected') {
    assert.equal(await rankSales(leads, work, now), undefined);
    await setSwitch('opsCopilots', true, null, 'fixture');
  }
  const [plan, triage] = await Promise.all([rankSales(leads, work, now), prepareTriage(inbox)]);
  if (phase === 'offline') {
    assert.equal(plan, undefined);
    assert.equal(triage, undefined);
    assert.deepEqual(leads.map(l => l.id), ['0', '1', '2']);
    return;
  }
  assert.deepEqual(await reviewTriage(inbox, triage), { incidents: [1, 0], support: [1, 0], payments: [1, 0] });
  assert.deepEqual(plan?.order, [2, 1, 0]);
  const ranked = await orderedSales(leads, work, plan);
  assert.deepEqual(ranked.map(l => l.id), ['2', '1', '0']);
  if (phase === 'connected_again') {
    const alert = { severity: 'critical', kind: 'worker', audience: 'SUPPORT', title: 'Test incident' };
    const older = await db.opsAlert.create({ data: { ...alert, key: 'fixture:old',
      firstSeenAt: new Date(+now - 60000), acknowledgedAt: now } });
    const newer = await db.opsAlert.create({ data: { ...alert, key: 'fixture:new', firstSeenAt: now } });
    await prepareTeam();
    const owner = () => dashboard('fixture', 'SUPER_ADMIN');
    const rows = (await owner()).team.urgent.incidents;
    assert.deepEqual(rows.map(r => r.id), [newer.id, older.id]);
    assert.equal(rows[0].signal, 'unacknowledged');
    assert.equal((await dashboard('fixture', 'BILLING')).team, null);
    await db.opsAlert.update({ where: { id: newer.id }, data: { acknowledgedAt: new Date() } });
    const stale = (await owner()).team.urgent.incidents;
    assert.deepEqual(stale.map(r => r.id), [older.id, newer.id]);
    assert.ok(stale.every(row => !('signal' in row)));
    console.log('Verified the owner inbox, role boundary and live acknowledgement change.');
  }
  if (phase === 'restored') {
    await setSwitch('opsCopilots', false, null, 'fixture');
    assert.equal(await reviewTriage(inbox, triage), undefined);
    assert.equal(await prepareTriage(inbox), undefined);
    assert.equal(await rankSales(leads, work, now), undefined);
  }
});
console.log('Ops Sales and triage checks passed', phase);
process.exit(0);
