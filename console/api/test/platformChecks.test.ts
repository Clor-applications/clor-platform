import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';

import { world } from './helpers.js';

it('shares a saved Ops run with signed-in Console members and links a failed check from Notifications', async () => {
  const w = await world();
  const root = await mkdtemp(join(tmpdir(), 'clor-console-checks-'));
  w.config.cloud = 'aws';
  w.config.aws.stateDir = root;
  try {
    await request(w.app).get('/api/platform-checks').expect(401);
    const { agent } = await w.as('VIEWER');
    await agent.get('/api/platform-checks').expect(200, { configured: true, runs: [] });
    const run = { id: randomUUID(), at: new Date(w.clock.at).toISOString(),
      stores: { platform: true, accounting: false, payroll: true, people: true }, workers: null, signals: null };
    const folder = join(root, 'platform-checks');
    await mkdir(folder);
    await writeFile(join(folder, 'runs.json'), JSON.stringify({ version: 1, runs: [{ ...run, internal: 'do not copy' }] }));
    w.clock.at += 6000;
    await agent.get('/api/platform-checks').expect(200, { configured: true, runs: [run] });
    const events = (await agent.get('/api/notifications').expect(200)).body.events;
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      kind: 'PLATFORM_CHECK', href: '/control?task=checks&run=' + run.id,
    })]));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
