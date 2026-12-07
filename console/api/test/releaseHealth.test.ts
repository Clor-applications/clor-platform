import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import type { Run, RunStep } from '../src/github.js';
import { readConfig } from '../src/config.js';
import { RELEASE_SETTLE_MS, RELEASE_WINDOW_MS } from '../src/releaseHealth.js';
import { world } from './helpers.js';

describe('Release Health', () => {
  it('waits for ingestion, then compares traffic and shares the scan across reads', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const liveAt = w.clock.at;
    w.cloud.state.service.serving[0].since = new Date(liveAt).toISOString();
    w.cloud.state.alarms.forEach((alarm) => { alarm.state = 'OK'; });
    const scan = vi.spyOn(w.cloud, 'releaseTraffic');
    await request(w.app).get('/api/releases/health').expect(401);
    const first = await agent.get('/api/releases/health').expect(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    expect(first.body).toMatchObject({ status: 'MONITORING', trafficState: 'COLLECTING', traffic: null,
      live: { revision: 'rel-8a8ed97', at: liveAt }, previous: { label: 'rel-70e780f', recorded: false } });
    expect(scan).not.toHaveBeenCalled();
    w.clock.at += RELEASE_WINDOW_MS + RELEASE_SETTLE_MS;
    const second = await agent.get('/api/releases/health').expect(200);
    expect(second.body).toMatchObject({ status: 'ATTENTION', trafficState: 'COMPLETE', latencyComplete: true,
      concerns: ['Server errors increased after the release.', 'Slow requests took longer after the release.'] });
    await agent.get('/api/releases/health').expect(200);
    expect(scan).toHaveBeenCalledExactlyOnceWith(liveAt);
  });

  it('withholds verification for partial evidence and separates it from a verified release', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    w.cloud.state.alarms.forEach((alarm) => { alarm.state = 'OK'; });
    const window = { requests: 40, errors: 0, latencySamples: 40, p95Ms: 100 };
    const scan = vi.spyOn(w.cloud, 'releaseTraffic').mockResolvedValueOnce({ before: window, after: window, partial: true })
      .mockResolvedValueOnce({ before: window, after: window, partial: false });
    expect((await agent.get('/api/releases/health')).body).toMatchObject({ status: 'UNAVAILABLE', trafficState: 'PARTIAL' });
    w.clock.at += 121_000;
    expect((await agent.get('/api/releases/health')).body).toMatchObject({ status: 'VERIFIED', trafficState: 'COMPLETE' });
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('only sends server-selected evidence to the explanation provider and limits requests', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    const engineer = await w.as('ENGINEER');
    const explain = vi.spyOn(w.cloud, 'explainRelease');
    await w.post(viewer.agent, '/releases/health/explain').expect(403);
    const result = await w.post(engineer.agent, '/releases/health/explain', { instructions: 'user content' }).expect(200);
    expect(result.body).toMatchObject({ live: { revision: 'rel-8a8ed97' }, text: expect.any(String) });
    expect(explain).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'ATTENTION', readiness: true, windowMinutes: 15 }));
    expect(JSON.stringify(explain.mock.calls[0][0])).not.toContain('user content');
    await w.post(engineer.agent, '/releases/health/explain').expect(429);
  });

  it('hands release evidence only to the authenticated Pages forwarder after the Engineer role check', async () => {
    const w = await world();
    const viewer = await w.as('VIEWER');
    const engineer = await w.as('ENGINEER');
    const mark = 'x-console-workers-ai';
    const path = '/releases/health/explain';
    const explain = vi.spyOn(w.cloud, 'explainRelease');
    const preview = await w.post(engineer.agent, path).set(mark, '1').expect(200);
    expect(preview.headers['x-console-ai-evidence']).toBeUndefined();
    expect(preview.body.text).toBeTypeOf('string');

    w.config.edgeSecret = 'test-pages-edge-key';
    w.clock.at += 15_000;
    await w.post(engineer.agent, path).set(mark, '1').expect(403);
    await w.post(viewer.agent, path).set(mark, '1').set('x-console-edge', w.config.edgeSecret).expect(403);
    const result = await w.post(engineer.agent, path, { instructions: 'user content' })
      .set(mark, '1').set('x-console-edge', w.config.edgeSecret).expect(200);
    expect(result.headers['x-console-ai-evidence']).toBe('1');
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body).toMatchObject({ live: { revision: 'rel-8a8ed97' }, evidence: { status: 'ATTENTION', windowMinutes: 15 } });
    expect(Object.keys(result.body.evidence).sort()).toEqual(['alarms', 'concerns', 'readiness', 'status', 'traffic', 'trafficState', 'windowMinutes']);
    expect(JSON.stringify(result.body)).not.toContain('user content');
    expect(explain).toHaveBeenCalledTimes(1);
  });

  it('reports a configured dashboard link without passing private URL fields through', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    Object.assign(w.config.integrations, readConfig({ CONSOLE_GRAFANA_DASHBOARD_URL: 'https://grafana.example.test/d/core',
      CONSOLE_GLITCHTIP_URL: 'https://user:secret@glitchtip.example.test/', CONSOLE_UPTIME_KUMA_URL: 'https://uptime.example.test/?token=example' }).integrations);
    expect((await agent.get('/api/integrations').expect(200)).body).toMatchObject({ cloudWatch: 'CONNECTED', github: 'CONNECTED', workersAi: 'CONFIGURED',
      dashboards: { grafana: 'https://grafana.example.test/d/core', glitchtip: null, uptimeKuma: null } });
  });

  it('shows a failure for the live release, then clears it when the same version is deployed again', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    const liveAt = w.clock.at - 10_000;
    const release = w.cloud.state.service.serving[0];
    const headSha = '8a8ed97a00000000000000000000000000000000';
    release.revision = headSha.slice(0, 7);
    release.since = new Date(liveAt).toISOString();
    const run: Run = {
      id: 7241, workflow: 'release.yml', event: 'workflow_dispatch',
      status: 'completed', conclusion: 'success', headSha, title: `Release go ${headSha}`,
      actor: 'operator', createdAt: new Date(liveAt - 30_000).toISOString(), updatedAt: new Date(liveAt + 1000).toISOString(), url: '',
    };
    vi.spyOn(w.github, 'runs').mockImplementation(async (workflow) => workflow === 'release.yml' ? [run] : []);
    const marker: RunStep = {
      job: 'release', name: 'Books check / Invoice list failed', status: 'completed', conclusion: 'success', completedAt: run.updatedAt,
    };
    vi.spyOn(w.github, 'runSteps').mockResolvedValue([marker]);

    const health = await agent.get('/api/releases/health').expect(200);
    expect(health.body.books).toEqual(expect.arrayContaining([expect.objectContaining({
      scope: 'api', status: 'FAILED', at: liveAt + 1000, revision: '8a8ed97',
      reason: 'The QA account signed in, but the Sales Invoices screen or its invoice list did not load.',
    })]));
    const inbox = await agent.get('/api/notifications').expect(200);
    expect(inbox.body.events).toEqual(expect.arrayContaining([expect.objectContaining({
      kind: 'BOOKS_CHECK', id: `books:api:7241:${liveAt + 1000}`, href: '/release-health',
    })]));

    w.clock.at += 35_000;
    release.since = new Date(w.clock.at - 2000).toISOString();
    expect((await agent.get('/api/releases/health')).body.books[0]).toMatchObject({ status: 'UNAVAILABLE', at: null });
    expect((await agent.get('/api/notifications')).body.events.some(({ kind }: { kind: string }) => kind === 'BOOKS_CHECK')).toBe(false);
  });

  it('uses the frontend result matching the version Books is serving, ignoring skipped marker steps', async () => {
    let sourceCommit = 'aaa12121';
    const w = await world({ publicFetch: async () => Response.json({ sourceCommit }) });
    const { agent } = await w.as('VIEWER');
    const at = new Date(w.clock.at).toISOString();
    const run: Run = {
      id: 7239, workflow: 'verify-live-books.yml', event: 'workflow_dispatch',
      status: 'completed', conclusion: 'success', headSha: 'fa1ebec', title: 'Verify live Books aaa12121',
      actor: 'operator', createdAt: at, updatedAt: at, url: '',
    };
    vi.spyOn(w.github, 'runs').mockImplementation(async (workflow) => workflow === run.workflow
      ? [{ ...run, id: 7240, title: 'Verify live Books bbb12121' }, run] : []);
    const read = vi.spyOn(w.github, 'runSteps').mockResolvedValue([
      { job: 'verify', name: 'Books check / Invoice list failed', status: 'completed', conclusion: 'skipped', completedAt: at },
      { job: 'verify', name: 'Books check / QA setup unavailable', status: 'completed', conclusion: 'success', completedAt: at },
    ]);
    expect((await agent.get('/api/releases/health')).body.books[1]).toMatchObject({
      scope: 'frontend', status: 'UNAVAILABLE', revision: 'aaa12121', runId: 7239, at: w.clock.at,
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(7239);

    w.clock.at += 35_000;
    sourceCommit = 'ccc12121';
    expect((await agent.get('/api/releases/health')).body.books[1]).toMatchObject({
      scope: 'frontend', status: 'UNAVAILABLE', revision: 'ccc12121', runId: null, at: null,
    });
  });

  it('shows one notification for an alarm episode once an incident is tracking it', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    const alarm = w.cloud.state.alarms.find(({ state }) => state === 'ALARM')!;
    const open = await agent.get('/api/notifications').expect(200);
    expect(open.body.events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'ALARM', href: `/monitoring?alarm=${alarm.id}` })]));
    const incident = await w.post(agent, '/monitoring/incidents', { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201);
    const tracked = await agent.get('/api/notifications').expect(200);
    expect(tracked.body.events.filter(({ kind }: { kind: string }) => ['ALARM', 'INCIDENT'].includes(kind))).toEqual([
      expect.objectContaining({ kind: 'INCIDENT', href: `/monitoring?incident=${incident.body.id}` }),
    ]);
  });
});
