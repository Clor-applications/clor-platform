import { describe, expect, it } from 'vitest';

import { world } from './helpers.js';

describe('read-only platform explorer', () => {
  it('serves the sourced guide and a filtered repository index to a signed-in viewer', async () => {
    const w = await world();
    const revision = 'f'.repeat(40);
    w.github.state.head = revision;
    w.github.repositoryTree = async (treeSha) => {
      expect(treeSha).toBe(revision);
      return {
        paths: [
          'server/src/routes/leave.ts', '.github/workflows/ci.yml', 'apps/people/src/screens.js',
          'server/.env.production', 'deploy/aws/api.env', 'deploy/access.pem', 'deploy/credentials.json',
        ],
        truncated: true,
      };
    };
    const { agent } = await w.as('VIEWER');
    const guide = await agent.get('/api/explore').expect(200);
    expect(guide.headers['cache-control']).toBe('private, no-store');
    expect(guide.body).toMatchObject({
      guideRevision: expect.stringMatching(/^[a-f0-9]{40}$/),
      products: expect.arrayContaining([expect.objectContaining({ id: 'people' })]),
      leave: expect.arrayContaining([expect.objectContaining({ source: expect.objectContaining({ path: 'server/src/routes/leave.ts' }) })]),
    });
    const index = await agent.get('/api/explore/repository').expect(200);
    expect(index.headers['cache-control']).toBe('private, no-store');
    expect(index.body).toMatchObject({
      sha: revision,
      paths: ['.github/workflows/ci.yml', 'apps/people/src/screens.js', 'server/src/routes/leave.ts'],
      stale: false,
      truncated: true,
    });
    expect(w.github.calls).toEqual([]);
  });

  it('marks a cached index as stale when GitHub stops answering', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    const before = await agent.get('/api/explore/repository').expect(200);
    w.github.state.down = true;
    w.clock.at += 121_000;
    const after = await agent.get('/api/explore/repository').expect(200);
    expect(after.body).toMatchObject({ sha: before.body.sha, checkedAt: before.body.checkedAt, stale: true });
  });

  it('keeps the guide available when the repository integration is off', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    w.github.state.down = true;
    await agent.get('/api/explore/repository').expect(503);
    await agent.get('/api/explore').expect(200);
  });
});
