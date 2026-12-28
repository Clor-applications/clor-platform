import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { world } from './helpers.js';
import { sampleRun } from '../src/fakes.js';

const old = '1'.repeat(40);
const target = sampleRun().headSha;
const review = 'https://github.com/Clor-applications/clor-platform/actions/runs/210';
const row = (data: any, id: string) => data.rows.find((r: any) => r.id === id);
const read = async (agent: any) => (await agent.get('/api/releases').expect(200)).body.evidence;

async function setup() {
  const versions: Record<string, string> = { 'ops.clor.in': old };
  const scripts: Record<string, string> = {};
  const bodies: Record<string, string> = {};
  const w = await world({ publicFetch: async (input, options) => {
    const u = new URL(String(input));
    expect(options?.redirect).toBe('manual');
    if (u.pathname.startsWith('/assets/')) {
      expect(options?.headers).toMatchObject({ range: 'bytes=0-511' });
      return new Response(bodies[u.hostname] ?? 'import "./app.js"', { status: 206, headers: { 'Content-Type': scripts[u.hostname] ?? 'application/javascript' } });
    }
    const version = versions[u.hostname] ?? target;
    const product = u.hostname === 'clor.in' ? 'website' : u.hostname.split('.')[0];
    const label = ['console', 'books', 'website'].includes(product) ? product : 'platform';
    return new Response('<head><meta name="clor-release" content="' + label + ':' + version + '"><script type="module" crossorigin src="/assets/index-one.js"></script></head>', { headers: { 'Content-Type': 'text/html' } });
  } });
  const runs = w.github.runs;
  w.github.runs = async (workflow, opts) => workflow === 'release-books-frontend.yml'
    ? [sampleRun({ headSha: old, url: 'https://github.com/wrong' }), sampleRun({ id: 210, workflow, status: 'waiting', conclusion: null, url: review })] : runs(workflow, opts);
  w.github.runSteps = async () => [{ name: 'Build platform frontend', job: 'build', status: 'completed', conclusion: 'success' }];
  w.config.consoleRevision = target;
  w.cloud.state.service.serving = [{ revision: target.slice(0, 7), percent: 100 }];
  w.github.releaseTags = async () => [{ sha: target, name: 'rel-' + target.slice(0, 7), date: new Date().toISOString(), message: '', by: 'owner' }];
  return { w, versions, scripts, bodies };
}

describe('release evidence', () => {
  it('reports Partial when the API moved but Ops is older, and links only the matching web review', async () => {
    const { w } = await setup();
    await request(w.app).get('/api/releases').expect(401);
    const { agent } = await w.as('VIEWER');
    const data = await read(agent);
    expect(data).toMatchObject({ status: 'PARTIAL', target });
    expect(row(data, 'api')).toMatchObject({ live: target, status: 'CHECK' });
    expect(row(data, 'platform')).toMatchObject({ live: null, status: 'MIXED', review: { url: review, status: 'waiting' } });
    expect(row(data, 'platform').hosts.find((h: any) => h.id === 'ops').sha).toBe(old);
    expect(row(data, 'connector')).toMatchObject({ live: null, status: 'UNKNOWN' });
    w.clock.at += 30_000;
    w.github.runSteps = async () => [{ job: 'build', name: 'Build platform frontend', status: 'completed', conclusion: 'skipped' }];
    const booksOnly = await read(agent);
    expect(row(booksOnly, 'platform').review).toBeNull();
    expect(row(booksOnly, 'books').review.url).toBe(review);
    expect(w.github.calls).toEqual([]);
  });

  it('looks again before copying a shift note even if a different web review just replaced the first one', async () => {
    const { w, versions } = await setup();
    const { agent } = await w.as('VIEWER');
    versions['ops.clor.in'] = target;
    versions['app.clor.in'] = old;
    const first = row(await read(agent), 'platform');
    expect(first).toMatchObject({ status: 'MIXED', review: { url: review, status: 'waiting' } });
    const runs = w.github.runs;
    const replacement = review + '1';
    w.github.runs = async (workflow, opts) => workflow === 'release-books-frontend.yml'
      ? [sampleRun({ id: 2101, workflow, status: 'waiting', conclusion: null, url: replacement })] : runs(workflow, opts);
    expect(row(await read(agent), 'platform').review.url).toBe(review);
    const latest = async () => row((await agent.get('/api/releases?handover=1').expect(200)).body.evidence, 'platform');
    expect((await latest()).review.url).toBe(replacement);
    versions['app.clor.in'] = target;
    expect(await latest()).toMatchObject({ matched: true, status: 'CHECK' });
    expect(w.github.calls).toEqual([]);
  });

  it('does not turn an HTML fallback, a missing version, split traffic or stale status into a pass', async () => {
    const { w, versions, scripts } = await setup();
    scripts['ops.clor.in'] = 'text/html';
    versions['books.clor.in'] = '';
    w.cloud.state.service.serving[0].percent = 50;
    const { agent } = await w.as('OWNER');
    const data = await read(agent);
    expect(data.status).toBe('FAILED');
    expect(row(data, 'platform').status).toBe('FAULT');
    expect(row(data, 'books').status).toBe('UNKNOWN');
    expect(row(data, 'api').status).toBe('UNKNOWN');
    w.github.state.down = w.cloud.state.down = true;
    w.clock.at += 120_000;
    const res = await agent.get('/api/releases').expect(200);
    expect(res.body).toMatchObject({ serving: null, reachable: false, evidence: { status: 'UNKNOWN', target: null } });
    expect(res.body.revisions.some((r: any) => r.serving)).toBe(false);
  });

  it('records signed-in outcomes with fresh authorisation, rejects stale observations and reserves scope for owners', async () => {
    const { w, versions } = await setup();
    const engineer = await w.as('ENGINEER');
    const viewer = await w.as('VIEWER');
    const owner = await w.as('OWNER');
    const data = await read(engineer.agent);
    const path = '/releases/evidence';
    const input = (id: string) => ({ destination: id, target, observation: row(data, id).observation, check: 'SIGNED_IN', result: 'PASSED', note: 'Opened the intended task in the QA account.' });
    const plan = { ...input('connector'), result: 'UNCHANGED', check: 'PLAN', note: 'No office update planned.' };
    await w.post(viewer.agent, path, input('api')).expect(403);
    await w.post(engineer.agent, path, plan).expect(403);
    await w.post(owner.agent, path, { ...plan, destination: 'platform', observation: row(data, 'platform').observation }).expect(409);
    await w.post(owner.agent, path, plan).expect(201);
    await w.post(engineer.agent, path, { ...input('api'), check: 'PUBLIC_SITE' }).expect(400);
    await w.post(engineer.agent, path, input('platform')).expect(409);
    await w.post(engineer.agent, path, { ...input('api'), result: 'FAILED' }).expect(201);
    expect((await read(viewer.agent)).status).toBe('FAILED');
    await w.post(engineer.agent, path, input('api')).expect(201);
    const latest = await read(viewer.agent);
    expect(row(latest, 'connector').status).toBe('UNCHANGED');
    expect(row(latest, 'api').status).toBe('CHECKED');
    expect(row(latest, 'api').history.map((e: any) => e.result)).toEqual(['PASSED', 'FAILED']);
    versions['books.clor.in'] = old;
    await w.post(engineer.agent, path, input('books')).expect(409);
    w.github.state.head = old;
    await w.post(engineer.agent, path, input('api')).expect(409);
    w.clock.at += 6 * 60_000;
    await w.post(engineer.agent, path, input('api')).expect(401);
    expect(w.store.audit.filter(e => e.action === 'RELEASE_CHECK')).toHaveLength(3);
    expect(w.github.calls).toEqual([]);
  });

  it('checks the Console page and service independently and invalidates a pass after a replacement', async () => {
    const { w, versions } = await setup();
    versions['ops.clor.in'] = target;
    const { agent } = await w.as('ENGINEER');
    const first = await read(agent);
    const service = first.consoleService;
    expect(service).toMatchObject({ id: 'consoleService', live: target, matched: true, status: 'CHECK' });
    // Older web builds only understand the original destinations.
    expect(row(first, 'consoleService')).toBeUndefined();
    const pass = (entry: any) => w.post(agent, '/releases/evidence', {
      destination: entry.id, target, observation: entry.observation, check: 'SIGNED_IN',
      result: 'PASSED', note: 'Opened the current staff schedule as a Viewer.',
    });
    await pass(row(first, 'console')).expect(201);
    await pass(service).expect(201);
    expect((await read(agent)).consoleService.status).toBe('CHECKED');
    versions['console.clor.in'] = old;
    w.clock.at += 21_000;
    expect((await read(agent)).consoleService.status).toBe('CHECK');
    await pass(service).expect(409);
    versions['console.clor.in'] = target;
    w.clock.at += 21_000;
    w.config.consoleRevision = old;
    const changed = await read(agent);
    expect(changed.status).toBe('PARTIAL');
    expect(changed.consoleService).toMatchObject({ live: old, matched: false, status: 'DIFFERENT', canLeave: true });
    expect(row(changed, 'console').status).toBe('CHECK');
    await pass(service).expect(409);
    await pass(row(first, 'console')).expect(409);
    w.config.consoleRevision = target.slice(0, 7);
    const unknown = await read(agent);
    expect(unknown.consoleService).toMatchObject({ status: 'UNKNOWN', live: null, canLeave: false });
    expect(unknown.status).toBe('PARTIAL');
    expect(w.github.calls).toEqual([]);
  });

  it('stops a release when a tag disagrees with the actual service', async () => {
    const { w } = await setup();
    w.cloud.state.service.serving = [{ revision: old, percent: 100 }];
    const { agent } = await w.as('OWNER');
    const result = await agent.get('/api/releases').expect(200);
    expect(result.body).toMatchObject({ next: 'UNKNOWN', conflictingTag: true, serving: old });
    await w.post(agent, '/releases/go', { reason: 'Check before moving traffic' }).expect(503);
    expect(w.github.calls).toEqual([]);
  });

  it('requires a task result for each matching destination and detects a broken script even with a valid type', async () => {
    const { w, versions, bodies } = await setup();
    versions['ops.clor.in'] = target;
    const { agent } = await w.as('OWNER');
    const data = await read(agent);
    for (const item of [...data.rows, data.consoleService]) {
      const connector = item.id === 'connector';
      await w.post(agent, '/releases/evidence', {
        destination: item.id, target, observation: item.observation,
        check: connector ? 'PLAN' : item.id === 'website' ? 'PUBLIC_SITE' : 'SIGNED_IN',
        result: connector ? 'UNCHANGED' : 'PASSED',
        note: connector ? 'No office update planned.' : 'Checked the changed task.',
      }).expect(201);
    }
    expect((await read(agent)).status).toBe('CHECKED');
    bodies['ops.clor.in'] = '  <!doctype html>';
    bodies['books.clor.in'] = '';
    w.clock.at += 21_000;
    const broken = await read(agent);
    expect(broken.status).toBe('FAILED');
    expect(row(broken, 'platform').status).toBe('FAULT');
    expect(row(broken, 'books').status).toBe('FAULT');
    expect(row(broken, 'platform').history[0].result).toBe('PASSED');
    expect(w.github.calls).toEqual([]);
  });
});
