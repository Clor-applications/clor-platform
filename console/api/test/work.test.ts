import { describe, expect, it } from 'vitest';

import { readConfig } from '../src/config.js';
import { readOpenProposals, realGitHub } from '../src/github.js';
import { sampleRun } from '../src/fakes.js';
import { world } from './helpers.js';

const reviewed = ({ headSha, base, baseSha }: { headSha: string; base: string; baseSha: string }) => ({ headSha, base, baseSha });
const HEAD7 = 'c5fbc8e';

describe('releases', () => {
  it('checks the full reviewed version even when the next version has the same short name and passed tests', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    const { head } = (await agent.get('/api/releases').expect(200)).body;
    w.github.state.head = HEAD7 + 'f'.repeat(33);
    w.github.state.ci = [sampleRun({ headSha: w.github.state.head })];
    await w.post(agent, '/releases/stage', { sha: head.sha }).expect(409);
    await w.post(agent, '/releases/stage').expect(409);
    await w.post(agent, '/releases/tests', { sha: head.sha }).expect(409);
    expect(w.github.calls).toEqual([]);
    expect((await agent.get('/api/releases')).body.head.sha).toBe(w.github.state.head);
  });

  it('requires the reviewed live and prepared versions before moving customers', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    w.cloud.state.service.revisions.unshift({ name: 'prepared', createdAt: new Date(w.clock.at).toISOString(), image: 'api:prepared', tags: ['rel-' + HEAD7] });
    const { head, serving, staged } = (await agent.get('/api/releases').expect(200)).body;
    const reviewed = { reason: 'Weekly changes', sha: head.sha, serving, staged: staged.revision };
    await w.post(agent, '/releases/go', { reason: reviewed.reason }).expect(409);
    await w.post(agent, '/releases/go', { ...reviewed, sha: 'a'.repeat(40) }).expect(409);
    w.cloud.state.service.revisions[0].name = 'other';
    await w.post(agent, '/releases/go', reviewed).expect(409);
    w.cloud.state.service.revisions[0].name = staged.revision;
    w.cloud.state.service.serving[0].revision = 'changed';
    await w.post(agent, '/releases/go', reviewed).expect(409);
    w.cloud.state.service.serving = [{ revision: serving, percent: 50 }, { revision: 'changed', percent: 50 }];
    await w.post(agent, '/releases/go', reviewed).expect(409);
    expect(w.github.calls).toEqual([]);
  });

  it('stops rollback when the starting version or active work changes during review', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    const { serving } = (await agent.get('/api/releases').expect(200)).body;
    const body = { revision: 'clor-api-00127-622', reason: 'Errors after release', serving };
    await w.post(agent, '/releases/rollback', { ...body, serving: undefined }).expect(409);
    w.cloud.state.service.serving[0].revision = 'changed';
    await w.post(agent, '/releases/rollback', body).expect(409);
    w.cloud.state.service.serving[0].revision = serving;
    w.github.state.release.unshift(sampleRun({ workflow: 'release.yml', status: 'waiting', conclusion: null }));
    await w.post(agent, '/releases/rollback', body).expect(409);
    expect(w.github.calls).toEqual([]);
  });

  it('starts tests for the reviewed main version only while a result is needed', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    w.github.state.ci = [];
    const { head } = (await agent.get('/api/releases').expect(200)).body;
    await w.post(agent, '/releases/tests', { sha: 'a'.repeat(40) }).expect(409);
    await w.post(agent, '/releases/tests', { sha: head.sha }).expect(202);
    w.github.state.ci = [sampleRun({ status: 'in_progress', conclusion: null })];
    await w.post(agent, '/releases/tests', { sha: head.sha }).expect(409);
    expect(w.github.calls).toEqual([{ what: 'dispatch', args: ['ci.yml', {}] }]);
  });

  it('requires a fresh result even just after a good read', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    const { head } = (await agent.get('/api/releases').expect(200)).body;
    w.github.state.down = true;
    await w.post(agent, '/releases/stage', { sha: head.sha }).expect(503);
    expect(w.github.calls).toEqual([]);
  });

  // protects=Stage starts the release workflow for the commit that was tested, in stage mode; fails_when=another mode, another commit or no dispatch; no_claim=the workflow itself is not run here, GitHub is canned
  it('stages the tested commit and logs it once', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    expect((await w.post(eng.agent, '/releases/stage', { sha: w.github.state.head })).status).toBe(202);
    expect(w.github.calls).toEqual([{ what: 'dispatch', args: ['release.yml', { mode: 'stage', sha: w.github.state.head }] }]);
    const log = w.store.audit.filter((e) => e.action.startsWith('RELEASE'));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'RELEASE_STAGED', target: HEAD7, actor: 'dev-engineer' });
  });

  // protects=nothing is staged on a commit whose full tests have not passed; fails_when=a dispatch goes out with tests missing, running or red; no_claim=none beyond protects
  it('will not stage until the full tests are green on main', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    for (const ci of [[], [sampleRun({ status: 'in_progress', conclusion: null })], [sampleRun({ conclusion: 'failure' })], [sampleRun({ event: 'push' })], [sampleRun({ headSha: 'f'.repeat(40) })]]) {
      w.github.state.ci = ci;
      w.clock.at += 60_000;
      await w.post(eng.agent, '/step-up', { code: eng.code() });
      expect((await w.post(eng.agent, '/releases/stage', { sha: w.github.state.head })).status).toBe(409);
    }
    expect(w.github.calls).toEqual([]);
  });

  // protects=Release is offered only for a commit already staged; fails_when=go is dispatched with no staged revision; no_claim=does not prove the staged revision answered /ready, the workflow checks that
  it('will not release a commit that is not staged, and releases one that is', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    expect((await w.post(owner.agent, '/releases/go', { reason: 'Weekly release', sha: w.github.state.head, serving: 'clor-api-00131-abc', staged: 'clor-api-00132-new' })).status).toBe(409);
    w.cloud.state.service.revisions.unshift({ name: 'clor-api-00132-new', createdAt: new Date(w.clock.at).toISOString(), image: `api:${HEAD7}`, tags: [`rel-${HEAD7}`] });
    w.clock.at += 60_000;
    await w.post(owner.agent, '/step-up', { code: owner.code() });
    expect((await owner.agent.get('/api/releases')).body.next).toBe('RELEASE');
    expect((await w.post(owner.agent, '/releases/go', { reason: 'Weekly release', sha: w.github.state.head, serving: 'clor-api-00131-abc', staged: 'clor-api-00132-new' })).status).toBe(202);
    expect(w.github.calls).toEqual([{ what: 'dispatch', args: ['release.yml', { mode: 'go', sha: w.github.state.head }] }]);
    expect(w.store.audit.at(-1)).toMatchObject({ action: 'RELEASE_STARTED', reason: 'Weekly release' });
  });

  // protects=two releases never run at once; fails_when=a second dispatch goes out while one is unfinished; no_claim=none beyond protects
  it('will not start a release while another is running', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    w.github.state.release.unshift(sampleRun({ id: 8001, workflow: 'release.yml', status: 'in_progress', conclusion: null }));
    expect((await w.post(eng.agent, '/releases/stage', { sha: w.github.state.head })).status).toBe(409);
    expect(w.github.calls).toEqual([]);
  });

  // protects=a rollback goes to a revision that exists and is not the one serving, with a reason; fails_when=an unknown or current revision is dispatched, or none is given a reason; no_claim=traffic is not moved here; the workflow does that
  it('rolls back to a named earlier revision only', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    expect((await w.post(eng.agent, '/releases/rollback', { revision: 'clor-api-00999-nope', reason: 'Errors after release' })).status).toBe(404);
    expect((await w.post(eng.agent, '/releases/rollback', { revision: 'clor-api-00131-abc', reason: 'Errors after release' })).status).toBe(409);
    expect((await w.post(eng.agent, '/releases/rollback', { revision: 'clor-api-00127-622' })).status).toBe(400);
    expect((await w.post(eng.agent, '/releases/rollback', { revision: 'clor-api-00127-622; rm -rf /', reason: 'Errors after release' })).status).toBe(400);
    expect(w.github.calls).toEqual([]);
    expect((await w.post(eng.agent, '/releases/rollback', { revision: 'clor-api-00127-622', serving: 'clor-api-00131-abc', reason: 'Errors after release' })).status).toBe(202);
    expect(w.github.calls).toEqual([{ what: 'dispatch', args: ['rollback.yml', { revision: 'clor-api-00127-622', reason: 'Errors after release' }] }]);
    expect(w.store.audit.at(-1)).toMatchObject({ action: 'ROLLED_BACK', target: 'clor-api-00127-622', detail: { from: 'clor-api-00131-abc' } });
  });

  it('keeps a waiting run linked from Notifications even after twelve newer completed runs', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const waiting = sampleRun({ id: 7777, status: 'waiting', conclusion: null, createdAt: '2020-01-01T00:00:00Z' });
    w.github.state.release = [...Array.from({ length: 12 }, (_, i) => sampleRun({ id: 1000 + i })), waiting];
    const events = (await agent.get('/api/notifications').expect(200)).body.events;
    expect(events).toContainEqual(expect.objectContaining({ kind: 'APPROVAL', runId: 7777, href: '/releases?run=7777' }));
    const result = (await agent.get('/api/releases').expect(200)).body;
    expect(result.next).toBe('BUSY');
    expect(result.runs).toContainEqual(expect.objectContaining({ id: 7777, status: 'waiting' }));
    expect(w.github.calls).toEqual([]);
  });

  // protects=the owner approves only what GitHub says is waiting for them, on a release run; fails_when=an approval is sent for another run or with nothing pending; no_claim=GitHub's own reviewer rule is canned
  it('approves a waiting release run and nothing else', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    w.github.state.release[0].status = 'waiting';
    expect((await w.post(owner.agent, '/releases/runs/8000/approve')).status).toBe(409);
    expect((await w.post(owner.agent, '/releases/runs/4242/approve')).status).toBe(404);
    w.github.state.pending[8000] = [{ environmentId: 55, environment: 'production', canApprove: true }];
    expect((await w.post(owner.agent, '/releases/runs/8000/approve', { environments: ['staging'] })).status).toBe(409);
    expect((await w.post(owner.agent, '/releases/runs/8000/approve')).status).toBe(409);
    expect((await w.post(owner.agent, '/releases/runs/8000/approve', { environments: ['production'] })).status).toBe(200);
    expect(w.github.calls).toEqual([{ what: 'approveRun', args: [8000, [55], 'Approved in the Console by suresh-3333.'] }]);
  });

  // protects=when GitHub is down nothing is started and the page is told so; fails_when=a write answers as if it worked, or a read invents a next step; no_claim=none beyond protects
  it('starts nothing and offers nothing when GitHub cannot be reached', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    w.github.state.down = true;
    w.clock.at += 120_000;
    await w.post(eng.agent, '/step-up', { code: eng.code() });
    expect((await w.post(eng.agent, '/releases/stage', { sha: w.github.state.head })).status).toBe(503);
    const read = await eng.agent.get('/api/releases');
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ reachable: false, next: 'UNKNOWN' });
  });

  // protects=a change that GitHub refuses is logged as failed and reported as failed; fails_when=the page is told ok or the log shows only the attempt; no_claim=none beyond protects
  it('logs a failed change as failed', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    w.github.state.failWrites = true;
    expect((await w.post(eng.agent, '/releases/stage', { sha: w.github.state.head })).status).toBe(502);
    expect(w.store.audit.slice(-2).map((e) => e.action)).toEqual(['RELEASE_STAGED', 'RELEASE_STAGED_FAILED']);
  });
});

describe('after a release', () => {
  it.each([
    [false, 'Changes to review'], [true, 'Partial list'],
  ] as const)('flags unnumbered changes when the comparison is truncated = %s', async (filesTruncated, state) => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    w.github.waitingSince = async () => ({ commits: 1, pulls: [], files: ['apps/admin/index.js'], filesTruncated });
    const row = (await viewer.agent.get('/api/overview')).body.rows.find((r: any) => r.key === 'waiting');
    expect(row).toMatchObject({ state, tone: 'warn' });
    const rel = (await viewer.agent.get('/api/releases')).body;
    expect(rel.waiting).toMatchObject({ empty: false, complete: !filesTruncated, pulls: [] });
  });

  it.each(['releaseTags', 'mainHead', 'waitingSince', 'no tag'] as const)('keeps a missing comparison unknown after a good result (%s)', async source => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    expect((await viewer.agent.get('/api/releases')).body.waiting.pulls).toHaveLength(2);
    w.clock.at += 61_000;
    if (source === 'no tag') w.github.releaseTags = async () => [];
    else w.github[source] = async () => { throw Error('unavailable'); };
    expect((await viewer.agent.get('/api/releases')).body.waiting).toBeNull();
    const row = (await viewer.agent.get('/api/overview')).body.rows.find((r: any) => r.key === 'waiting');
    expect(row).toMatchObject({ state: 'Could not check', tone: 'none' });
  });

  // protects=once main holds only the record of the last release, the Console offers no release step and says nothing is waiting; fails_when=it asks for tests or a stage for a CHANGELOG-only merge; no_claim=none beyond protects
  it('offers nothing when only the release record is new', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    w.github.waitingSince = async () => ({ commits: 2, pulls: [{ number: 279, title: 'Release record: rel-8a8ed97' }], files: ['CHANGELOG.md'], filesTruncated: false });
    const rel = (await viewer.agent.get('/api/releases')).body;
    expect(rel).toMatchObject({ next: 'NOTHING', waiting: { pulls: [] } });
    const row = (await viewer.agent.get('/api/overview')).body.rows.find((r: any) => r.key === 'waiting');
    expect(row).toMatchObject({ state: 'Nothing waiting', tone: 'ok' });
  });
});

describe('overview', () => {
  it('keeps a quick success separate from the full test result and the previous nightly version', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const read = async () => (await agent.get('/api/overview').expect(200)).body.rows.find((r: any) => r.key === 'tests');
    const quick = sampleRun({ event: 'push', url: 'https://github.com/quick' });
    const older = sampleRun({ headSha: 'e'.repeat(40), event: 'schedule' });
    const full = sampleRun({ url: 'https://github.com/full' });
    w.github.state.ci = [quick, older];
    expect(await read()).toMatchObject({ state: 'Quick checks only', tone: 'warn', fact: expect.stringContaining('eeeeeee') });
    expect((await agent.get('/api/releases')).body.next).toBe('TESTS');
    w.github.state.ci = [quick, { ...full, status: 'in_progress', conclusion: null }, older];
    w.clock.at += 30_000;
    expect(await read()).toMatchObject({ state: 'Full tests running', tone: 'warn', link: full.url });
    expect((await agent.get('/api/releases')).body.next).toBe('TESTS_RUNNING');
    w.github.state.ci = [quick, { ...full, conclusion: 'failure' }, older];
    w.clock.at += 30_000;
    expect(await read()).toMatchObject({ state: 'Full tests failed', tone: 'bad', link: full.url });
    w.github.state.ci = [quick, { ...full, event: 'schedule' }];
    w.clock.at += 30_000;
    expect(await read()).toMatchObject({ state: 'Full tests passed', tone: 'ok', link: full.url });
    expect(w.github.calls).toEqual([]);
  });

  it('does not carry a previous security pass across versions, a pending run or an unreadable head', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const read = async () => (await agent.get('/api/overview').expect(200)).body.rows.find((r: any) => r.key === 'security');
    const original = w.github.runs;
    const older = sampleRun({ workflow: 'security.yml', headSha: 'e'.repeat(40) });
    const checks = [older];
    w.github.runs = async (workflow, options) => workflow === 'security.yml' ? checks : original(workflow, options);
    expect(await read()).toMatchObject({ state: 'Not confirmed', tone: 'warn', since: null });
    checks.unshift(sampleRun({ workflow: 'security.yml', status: 'queued', conclusion: null, url: 'https://github.com/current' }));
    w.clock.at += 130_000;
    expect(await read()).toMatchObject({ state: 'Queued', tone: 'warn', link: checks[0].url });
    checks[0] = { ...checks[0], status: 'completed', conclusion: 'success' };
    w.clock.at += 130_000;
    const confirmed = await read();
    expect(confirmed).toMatchObject({ state: 'Passing', tone: 'ok' });
    w.github.mainHead = async () => { throw new Error('temporarily offline'); };
    w.clock.at += 30_000;
    expect(await read()).toMatchObject({ state: 'Could not check', tone: 'none', checkedAt: confirmed.checkedAt, since: null });
    expect((await agent.get('/api/releases')).body).toMatchObject({ next: 'UNKNOWN', reachable: false, testsAvailable: false, tests: null });
  });

  it('does not call a cancelled full run a failure or conceal a failing quick check', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const read = async () => (await agent.get('/api/overview').expect(200)).body.rows.find((r: any) => r.key === 'tests');
    w.github.state.ci = [sampleRun({ conclusion: 'cancelled' })];
    expect(await read()).toMatchObject({ state: 'Full tests stopped', tone: 'warn' });
    w.clock.at += 30_000;
    w.github.state.ci = [sampleRun({ event: 'push', conclusion: 'failure' }), sampleRun()];
    expect(await read()).toMatchObject({ state: 'Quick checks failed', tone: 'bad' });
  });

  it('distinguishes the AWS recovery time from a release backup and expires a cached reading after one hour', async () => {
    const w = await world();
    w.config.cloud = 'aws';
    const viewer = await w.as('VIEWER');
    const endedAt = new Date(w.clock.at - 59 * 60_000).toISOString();
    w.cloud.lastBackup = async () => ({ status: 'SUCCESSFUL', endedAt });
    const check = async () => (await viewer.agent.get('/api/overview').expect(200)).body.rows.find((r: any) => r.key === 'backup');
    const first = await check();
    expect(first).toMatchObject({ tone: 'ok', state: 'Recent recovery point', since: endedAt });
    w.clock.at += 60_000;
    expect(await check()).toMatchObject({ tone: 'bad', state: 'Backup overdue', checkedAt: first.checkedAt });
    w.clock.at += 300_000;
    w.cloud.lastBackup = async () => ({ status: 'SUCCESSFUL', endedAt: 'invalid' });
    expect(await check()).toMatchObject({ tone: 'none', state: 'Unknown', since: null });
  });

  // protects=missing records are unknown; fails_when=an empty answer claims a publication or a failure; no_claim=uses fake providers
  it('does not infer outcomes from missing records', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    w.cloud.pages = async () => null;
    w.cloud.lastMigration = async () => null;
    w.cloud.lastBackup = async () => null;
    const service = w.cloud.service.bind(w.cloud);
    w.cloud.service = async name => name === w.config.gcp.stagingService ? { serving: [], revisions: [] } : service(name);
    const { rows } = (await viewer.agent.get('/api/overview').expect(200)).body;
    for (const key of ['web', 'site', 'migration', 'backup', 'staging']) {
      expect(rows.find((row: { key: string }) => row.key === key), key).toMatchObject({ tone: 'none', state: 'Unknown' });
    }
  });

  // protects=a source that cannot be reached is shown as not checked, with the last good answer and its time, never as a fresh green; fails_when=a row keeps tone ok or loses its last answer; no_claim=last good answers live in memory and are lost on restart
  it('says "Could not check" with the last good answer when a source goes down', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    const before = (await viewer.agent.get('/api/overview')).body.rows;
    expect(before.find((r: any) => r.key === 'api')).toMatchObject({ tone: 'ok', state: 'Working', fact: 'rel-8a8ed97 is serving' });
    const seenAt = before.find((r: any) => r.key === 'backup').checkedAt;
    w.cloud.state.down = true;
    w.github.state.down = true;
    w.clock.at += 10 * 60_000;
    const after = (await viewer.agent.get('/api/overview')).body.rows;
    expect(after).toHaveLength(10);
    for (const row of after) expect(row, row.key).toMatchObject({ tone: 'none', state: 'Could not check' });
    expect(after.find((r: any) => r.key === 'backup')).toMatchObject({ checkedAt: seenAt, fact: 'Last good answer: Latest backup' });
  });

  // protects=no secret reaches the page in any read; fails_when=the session secret, a token or a sealed authenticator secret appears in a response; no_claim=covers the reads listed, with canned providers
  it('never sends a secret in a read', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    const sealedTotp = (await w.store.findByGithub('1001'))!.totpSecretEnc!;
    for (const path of ['/me', '/overview', '/releases', '/pulls', '/audit', '/members']) {
      const text = JSON.stringify((await owner.agent.get(`/api${path}`)).body);
      for (const secret of [w.config.sessionSecret, 'token-for-', owner.secret, sealedTotp]) expect(text.includes(secret), `${path} leaks`).toBe(false);
    }
  });
});

describe('pull requests', () => {
  // protects=each pull request is marked by what it touches and who wrote it; fails_when=a migration, release-path or Dependabot pull request is described as ordinary; no_claim=paths come from canned data; GitHub lists at most 100 per pull request
  it('marks what each pull request touches and who wrote it', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    const pulls = (await viewer.agent.get('/api/pulls')).body.pulls;
    const by = (n: number) => pulls.find((p: any) => p.number === n);
    expect(by(301)).toMatchObject({ writtenBy: 'AGENT', marks: [], cannotMerge: null });
    expect(by(302)).toMatchObject({ marks: ['RELEASE'], cannotMerge: 'It changes how releases or sign-in work. Review this one on GitHub.' });
    expect(by(303)).toMatchObject({ writtenBy: 'DEPENDABOT', cannotMerge: 'Its checks are failing.' });
    expect(by(304)).toMatchObject({ marks: ['MIGRATION'], cannotMerge: 'Its checks are still running.' });
  });

  // protects=only a green pull request that does not touch the release path, workflows or access code is merged, at the commit that was checked; fails_when=a red, running, draft, oversized or release-path pull request reaches GitHub's merge; no_claim=GitHub's branch protection is not exercised
  it('merges a green ordinary pull request and refuses the rest', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    w.github.state.pulls.push({ ...w.github.state.pulls[0], number: 305, draft: true }, { ...w.github.state.pulls[0], number: 306, filesTruncated: true }, { ...w.github.state.pulls[0], number: 307, files: ['.github/workflows/ci.yml'] }, { ...w.github.state.pulls[0], number: 308, files: ['console/api/src/app.ts'] }, { ...w.github.state.pulls[0], number: 309, checks: 'NONE' });
    for (const n of [302, 303, 304, 305, 306, 307, 308, 309]) expect((await w.post(owner.agent, `/pulls/${n}/merge`, reviewed(w.github.state.pulls.find(p => p.number === n)!))).status, `#${n}`).toBe(409);
    expect((await w.post(owner.agent, '/pulls/999/merge')).status).toBe(404);
    expect(w.github.calls).toEqual([]);
    expect((await w.post(owner.agent, '/pulls/301/merge', reviewed(w.github.state.pulls[0]))).status).toBe(200);
    expect(w.github.calls).toEqual([{ what: 'merge', args: [301, 'aaaaaaa1aaaaaaa1aaaaaaa1aaaaaaa1aaaaaaa1'] }]);
    expect(w.store.audit.at(-1)).toMatchObject({ action: 'PR_MERGED', target: '#301' });
  });

  it('only reports a confirmed merge and sends the reviewed version to GitHub', async () => {
    const config = readConfig({ NODE_ENV: 'test', CONSOLE_WEB_ORIGIN: 'https://console.clor.in', CONSOLE_SESSION_SECRET: 'a-test-secret-that-is-long-enough-000' });
    const sha = 'a'.repeat(40);
    const sent: unknown[] = [];
    let merged = false;
    const github = realGitHub(config, async (_, options) => {
      sent.push(JSON.parse(String(options?.body)));
      return Response.json({ merged });
    });
    await expect(github.merge('sample', 301, sha)).rejects.toThrow(/did not confirm/);
    merged = true;
    await expect(github.merge('sample', 301, sha)).resolves.toBeUndefined();
    expect(sent).toEqual(Array(2).fill({ sha, merge_method: 'merge' }));
  });

  it('reads the second page and rejects a partial or shifting list', async () => {
    const first = Array.from({ length: 60 }, (_, i) => ({ number: i + 1 }));
    const read = async (after?: string) => after === 'next'
      ? { totalCount: 61, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ number: 61 }] }
      : { totalCount: 61, pageInfo: { hasNextPage: true, endCursor: 'next' }, nodes: first };
    expect(await readOpenProposals(read)).toEqual([...first, { number: 61 }]);
    await expect(readOpenProposals(() => read())).rejects.toThrow(/changed/);
    await expect(readOpenProposals(async after => ({ ...await read(after), nodes: after ? [first[0]] : first }))).rejects.toThrow(/changed/);
    await expect(readOpenProposals(async after => ({ ...await read(after), totalCount: after ? 62 : 61 }))).rejects.toThrow(/changed/);
  });

  it('keeps stacked, conflicting, unconfirmed and review-blocked proposals out of the main merge action', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    const p = w.github.state.pulls[0];
    const open = async () => (await owner.agent.get('/api/pulls')).body.pulls[0];
    expect(await open()).toMatchObject({ ...reviewed(p), cannotMerge: null });
    for (const patch of [{ base: 'parent' }, { mergeable: 'CONFLICTING' }, { mergeable: 'UNKNOWN' },
      { review: 'REVIEW_REQUIRED' }, { review: 'CHANGES_REQUESTED' }] as const) {
      const changed = { ...p, ...patch };
      w.github.state.pulls[0] = changed;
      expect((await w.post(owner.agent, '/pulls/301/merge', reviewed(changed))).status).toBe(409);
      expect((await open()).cannotMerge).toBeTruthy();
    }
    expect(w.github.calls).toEqual([]);
  });

  it('checks both versions and the destination again before any GitHub write, even when the replacement passes', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    const original = w.github.state.pulls[0];
    const old = reviewed((await owner.agent.get('/api/pulls')).body.pulls[0]);
    for (const action of ['merge', 'full-tests', 'close']) {
      for (const patch of [{ headSha: 'a'.repeat(40) }, { baseSha: 'b'.repeat(40) }, { base: 'new-target' }, {}]) {
        w.github.state.pulls[0] = { ...original, ...patch };
        const body = { ...(Object.keys(patch).length ? old : {}), reason: 'Replaced proposal' };
        const result = await w.post(owner.agent, '/pulls/301/' + action, body);
        expect(result.status).toBe(409);
        expect(result.body.error).toMatch(/review both versions/);
      }
    }
    w.github.state.pulls[0] = { ...original, labels: ['full-tests'] };
    expect((await w.post(owner.agent, '/pulls/301/full-tests', old)).status).toBe(409);
    expect(w.github.calls).toEqual([]);
  });

  // protects=an Engineer can ask for the full tests and close with a reason, each logged; fails_when=the label or the comment differs, or a close goes out with no reason; no_claim=none beyond protects
  it('labels for full tests and closes with a reason', async () => {
    const w = await world();
    const eng = await w.as('ENGINEER');
    expect((await w.post(eng.agent, '/pulls/303/full-tests', reviewed(w.github.state.pulls[2]))).status).toBe(200);
    expect((await w.post(eng.agent, '/pulls/303/close', {})).status).toBe(400);
    expect((await w.post(eng.agent, '/pulls/303/close', { ...reviewed(w.github.state.pulls[2]), reason: 'Superseded by a newer bump' })).status).toBe(200);
    expect(w.github.calls).toEqual([
      { what: 'addLabel', args: [303, 'full-tests'] },
      { what: 'close', args: [303, 'Closed from the Console by dev-engineer: Superseded by a newer bump'] },
    ]);
    expect(w.store.audit.slice(-2).map((e) => [e.action, e.target])).toEqual([['PR_FULL_TESTS', '#303'], ['PR_CLOSED', '#303']]);
  });
});

describe('members', () => {
  // protects=an owner adds a person by their GitHub account, the numeric id is what is stored, and a reset makes them enrol again; fails_when=an unknown username is added, or a reset member still reads; no_claim=none beyond protects
  it('adds, changes and resets a member, logging each', async () => {
    const w = await world();
    const owner = await w.as('OWNER');
    w.github.state.users['new-dev'] = '2001';
    expect((await w.post(owner.agent, '/members', { githubLogin: 'nobody-here', role: 'VIEWER', reason: 'New joiner' })).status).toBe(404);
    const added = await w.post(owner.agent, '/members', { githubLogin: 'new-dev', role: 'ENGINEER', reason: 'New joiner' });
    expect(added.status).toBe(201);
    expect(added.body.member).toMatchObject({ githubLogin: 'new-dev', role: 'ENGINEER', authenticator: false });
    expect((await w.store.findByGithub('2001'))!.id).toBe(added.body.member.id);

    const eng = await w.as('ENGINEER');
    await w.post(owner.agent, '/step-up', { code: owner.code() });
    expect((await w.patch(owner.agent, `/members/${w.ids.engineer}`, { resetAuthenticator: true, reviewedRevision: (await w.store.getMember(w.ids.engineer))!.revision, reason: 'Lost phone' })).status).toBe(200);
    expect((await eng.agent.get('/api/pulls')).body.code).toBe('ENROL');
    expect(w.store.audit.filter((e) => e.action.startsWith('MEMBER')).map((e) => [e.action, e.target])).toEqual([['MEMBER_ADDED', 'new-dev'], ['MEMBER_CHANGED', 'dev-engineer']]);
  });
});

describe('reviewing Console access', () => {
  it('requires the reviewed member and records only the change that succeeded', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    const path = '/members/' + w.ids.viewer;
    const listed = async () => (await agent.get('/api/members').expect(200)).body.members.find((m: {id: string}) => m.id === w.ids.viewer);
    const before = await listed();
    const change = { role: 'ENGINEER', reason: 'Cover shift' };
    await w.patch(agent, path, change).expect(409);
    await w.patch(agent, path, { ...change, active: false, reviewedRevision: before.revision }).expect(400);
    const approved = { reviewedRevision: before.revision, reason: 'End of shift' };
    await w.patch(agent, path, { ...approved, active: false }).expect(200);
    const conflict = await w.patch(agent, path, { ...change, reviewedRevision: before.revision }).expect(409);
    expect(conflict.body.code).toBe('MEMBER_CHANGED');
    const current = await listed();
    expect(current).toMatchObject({ role: 'VIEWER', active: false });
    expect(current.revision).toBeGreaterThan(before.revision);
    expect(w.store.audit.filter(e => e.action === 'MEMBER_CHANGED')).toHaveLength(1);
    await w.patch(agent, path, { ...approved, active: true, reviewedRevision: current.revision }).expect(200);
    await w.patch(agent, path, { ...approved, active: false }).expect(409);
    expect((await listed()).active).toBe(true);
  });

  it('accepts only one decision on the same member even with overlapping requests', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    const member = (await agent.get('/api/members')).body.members.find((m: {id: string}) => m.id === w.ids.viewer);
    const send = (body: object) => w.patch(agent, '/members/' + member.id, { ...body, reviewedRevision: member.revision, reason: 'Shift handover' });
    const results = await Promise.all([send({ active: false }), send({ role: 'ENGINEER' })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(w.store.audit.filter(e => e.action === 'MEMBER_CHANGED')).toHaveLength(1);
  });
});

describe('adding staff to Console', () => {
  it.each([{ email: 'review@example.org' }, { clorEmail: 'review@example.org' }, { githubLogin: 'new-dev' }])(
    'records one addition for overlapping member requests with %o', async identity => {
      const w = await world();
      const { agent } = await w.as('OWNER');
      w.github.state.users['new-dev'] = '2001';
      const earlier = await w.store.listMembers();
      const add = () => w.post(agent, '/members', { ...identity, role: 'VIEWER', reason: 'Check service notices' });
      const responses = await Promise.all([add(), add()]);
      const [first, again] = responses.sort((a, b) => a.status - b.status);
      expect([first.status, again.status]).toEqual([201, 409]);
      expect(again.body.code).toBe('MEMBER_EXISTS');
      expect(again.body.setupCode).toBeUndefined();
      expect(await w.store.listMembers()).toHaveLength(earlier.length + 1);
      const events = w.store.audit.filter(e => e.action === 'MEMBER_ADDED');
      expect(events).toHaveLength(1);
      if (first.body.setupCode) expect(JSON.stringify(events)).not.toContain(first.body.setupCode);
    });

  it('refuses to create ordinary access for an identity reserved for a Console owner', async () => {
    const w = await world({ ownerClor: 'lead@example.org' });
    const { agent } = await w.as('OWNER');
    for (const identity of [{ email: 'Owner@clor.in' }, { clorEmail: 'Lead@example.org' }]) {
      const response = await w.post(agent, '/members', { ...identity, role: 'VIEWER', reason: 'Daily overview' }).expect(409);
      expect(response.body.code).toBe('MANAGED_OWNER');
      expect(response.body.setupCode).toBeUndefined();
    }
    expect(w.store.audit.filter(e => e.action === 'MEMBER_ADDED')).toHaveLength(0);
  });
});
