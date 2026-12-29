// Passed on stdin to the compiled API in the disposable ARM64 project.
import assert from 'node:assert/strict';
import { outsideTenant } from './dist/utils/tenantScope.js';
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
await outsideTenant('private Sales integration fixture', async () => {
  if (phase === 'connected') {
    assert.equal(await rankSales(leads, work, now), undefined);
    await setSwitch('opsCopilots', true, null, 'fixture');
  }
  const plan = await rankSales(leads, work, now);
  if (phase === 'offline') {
    assert.equal(plan, undefined);
    assert.deepEqual(leads.map(l => l.id), ['0', '1', '2']);
    return;
  }
  assert.deepEqual(plan?.order, [2, 1, 0]);
  const ranked = await orderedSales(leads, work, plan);
  assert.deepEqual(ranked.map(l => l.id), ['2', '1', '0']);
  if (phase === 'restored') {
    await setSwitch('opsCopilots', false, null, 'fixture');
    assert.equal(await rankSales(leads, work, now), undefined);
  }
});
console.log('Ops Sales check passed', phase);
process.exit(0);
