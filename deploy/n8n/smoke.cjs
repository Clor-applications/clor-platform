// Run only in the disposable test container. It has no network or live volume.
const { spawn, execFileSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const assert = require('node:assert/strict');
const source = require('./sales-follow-ups.json');
const seedOnly = process.argv[2] === '--seed-only';
const id = 'clorSalesFixture';
const credential = { id: 'testSalesFixture', name: 'Test key' };
const path = 'http://127.0.0.1:5678/webhook/clor-sales-v1';
const cli = (...args) => execFileSync('n8n', args, { stdio: 'inherit', timeout: 90000 });

async function smoke() {
  assert.equal(process.env.CLOR_N8N_ISOLATED_TEST, 'yes');
  const key = seedOnly ? readFileSync(0, 'utf8').trim() : randomBytes(32).toString('hex');
  assert.ok(/^[0-9a-f]{64}$/.test(key));
  assert.equal(source.active, false);
  source.id = id;
  source.nodes.find(n => n.type === 'n8n-nodes-base.webhook').credentials = { httpHeaderAuth: credential };
  writeFileSync('/tmp/batch.json', JSON.stringify([source]), { mode: 0o600 });
  writeFileSync('/tmp/key.json', JSON.stringify([{ ...credential, type: 'httpHeaderAuth',
    data: { name: 'X-CLOR-Sales-Key', value: key } }]), { mode: 0o600 });
  cli('import:credentials', '--input=/tmp/key.json');
  cli('import:workflow', '--input=/tmp/batch.json');
  cli('export:workflow', '--id=' + id, '--output=/tmp/check.json');
  const [saved] = require('/tmp/check.json');
  assert.deepEqual(saved.connections, source.connections);
  cli('publish:workflow', '--id=' + id);
  if (seedOnly) return;
  const server = spawn('n8n', ['start'], { stdio: 'inherit' });
  try {
    const send = async (leads, token = key) => fetch(path, { method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json', 'X-CLOR-Sales-Key': token },
      body: JSON.stringify({ version: 1, leads }) });
    const leads = [{ stage: 'CONTACTED', overdue: false }, { stage: 'NEW', overdue: false }, { stage: 'DEMO_DONE', overdue: true }];
    let response;
    for (let attempt = 0; attempt < 60 && server.exitCode === null; attempt++) {
      await pause(1000);
      response = await send(leads, 'wrong').catch(() => null);
      if (response && response.status !== 404 && response.status !== 503) break;
    }
    assert.ok([401, 403].includes(response?.status), 'Expected header auth, got ' + response?.status);
    const valid = await send(leads);
    assert.equal(valid.status, 200);
    assert.deepEqual(await valid.json(), { version: 1, order: [2, 1, 0] });
    const full = [...leads, ...leads, leads[0], leads[1]];
    let slowest = 0;
    for (let i = 0; i < 24; i++) {
      const started = performance.now();
      const batch = await send(full);
      assert.equal(batch.status, 200);
      assert.deepEqual(await batch.json(), { version: 1, order: [2, 5, 1, 4, 7, 0, 3, 6] });
      slowest = Math.max(slowest, performance.now() - started);
    }
    console.log('24 full Sales batches. Slowest response (ms)', Math.ceil(slowest));
    assert.ok(slowest < 2000, 'Exceeded the API timeout');
    const peakPath = '/sys/fs/cgroup/memory.peak';
    if (existsSync(peakPath)) {
      console.log('Container peak (MiB)', Math.ceil(Number(readFileSync(peakPath, 'utf8')) / 1048576));
    }
    const invalid = await send([...leads, { stage: 'CLOSED', overdue: true }]);
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'invalid_batch' });
    console.log('Verified n8n import, wiring, header auth, ranking and rejection.');
  } finally { server.kill('SIGTERM'); }
}
smoke().catch(e => { console.error(e.message); process.exitCode = 1; });
