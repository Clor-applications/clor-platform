import { describe, expect, it } from 'vitest';

import { guideRevision } from '../src/explore.js';
import { MAX_REPOSITORY_PREVIEW } from '../src/repositoryPreview.js';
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

  it('opens only indexed files, at the matching snapshot, for Engineers and Owners', async () => {
    const w = await world();
    const main = 'f'.repeat(40);
    const guide = 'docs/platform guide.md';
    const image = 'website/public/brand/favicon.svg';
    const large = 'docs/large.md';
    w.github.state.head = main;
    w.github.repositoryTree = async () => ({
      paths: [guide, image, large, 'server/.env.production'],
      sizes: { [large]: MAX_REPOSITORY_PREVIEW + 1 },
      truncated: false,
    });
    const requests: Array<[string, string]> = [];
    w.github.repositoryFile = async (revision, path) => {
      requests.push([revision, path]);
      return path === image ? Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') : Buffer.from('# Platform guide');
    };

    const { agent } = await w.as('ENGINEER');
    const current = await agent.get('/api/explore/file').query({ path: guide }).expect(200);
    expect(current.headers['cache-control']).toBe('private, no-store');
    expect(current.body).toMatchObject({ sha: main, path: guide, kind: 'document', content: '# Platform guide' });
    const snapshot = await agent.get('/api/explore/repository').query({ revision: 'guide' }).expect(200);
    expect(snapshot.body.sha).toBe(guideRevision);
    const asset = await agent.get('/api/explore/file').query({ path: image, revision: 'guide' }).expect(200);
    expect(asset.body).toMatchObject({ sha: guideRevision, path: image, kind: 'image', mime: 'image/svg+xml' });
    expect((await agent.get('/api/explore/file').query({ path: large }).expect(200)).body.kind).toBe('large');
    await agent.get('/api/explore/file').query({ path: 'server/.env.production' }).expect(404);
    await agent.get('/api/explore/file').query({ path: '../README.md' }).expect(404);
    await agent.get('/api/explore/file').query({ path: guide, revision: main }).expect(400);
    const viewer = await w.as('VIEWER');
    await viewer.agent.get('/api/explore/file').query({ path: guide }).expect(403);
    expect(requests).toEqual([[main, guide], [guideRevision, image]]);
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
