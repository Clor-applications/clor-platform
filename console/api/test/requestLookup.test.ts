import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { summarizeRequests } from '../src/requestLookup.js';
import { world } from './helpers.js';

const path = '/monitoring/request-lookup';
const id = 'demo-request-500';

describe('request lookup', () => {
  it('extracts only approved fields and links a release from matching error evidence', () => {
    const url = '/api/orgs/company-private/invoices?secret=private';
    const event = (timestamp: number, body: object) => ({ timestamp, message: JSON.stringify(body) });
    const logged = { requestId: id, orgId: 'company-private', message: 'secret stack', httpRequest: {
      requestMethod: 'POST', requestUrl: url, status: 500, latency: '0.214s', userAgent: 'private-browser',
    } };
    const error = event(100, { requestId: id, serviceContext: { service: 'clor-api', version: 'rel-012ab34' },
      context: { httpRequest: { method: 'POST', url } } });
    expect(summarizeRequests([error, event(105, logged), event(106, { ...logged, requestId: 'other-request' })], id)).toEqual([
      { at: 105, operation: 'Create Books invoice', method: 'POST', status: 500, durationMs: 214, release: 'rel-012ab34' },
    ]);
    expect(summarizeRequests([error, event(105, logged), event(107, logged)], id).map(({ release }) => release)).toEqual([null, null]);
    const other = { ...logged, httpRequest: { ...logged.httpRequest, requestUrl: '/api/unknown/private@email.com' } };
    expect(summarizeRequests([error, event(105, other)], id)[0]).toMatchObject({ operation: 'CLOR API request', release: null });
  });

  it('requires staff access and rejects filter syntax provided as a request ID', async () => {
    const w = await world();
    await request(w.app).post(`/api${path}`).set('Origin', w.config.webOrigin).set('X-Console', '1').send({ id, window: '1h' }).expect(401);
    const viewer = await w.as('VIEWER');
    await w.post(viewer.agent, path, { id, window: '1h' }).expect(403);
    const { agent } = await w.as('ENGINEER');
    await w.post(agent, path, { id: 'reference*"', window: '1h' }).expect(400);
    await w.post(agent, path, { id, window: '30d' }).expect(400);
  });

  it('attaches server-provided evidence once, limited to the member who found it', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    const owner = await w.as('OWNER');
    const alarm = w.cloud.state.alarms[0];
    const open = await w.post(agent, '/monitoring/incidents', { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201);
    const response = await w.post(agent, path, { id, window: '1h' }).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const match = response.body.matches[0];
    const attachment = `/monitoring/incidents/${open.body.id}/requests`;
    await w.post(owner.agent, attachment, { evidence: match.evidence }).expect(400);
    await w.post(agent, attachment, { evidence: 'A'.repeat(100) }).expect(400);
    const writes = await Promise.all([w.post(agent, attachment, { evidence: match.evidence }), w.post(agent, attachment, { evidence: match.evidence })]);
    expect(writes.map(({ status }) => status).sort()).toEqual([201, 409]);
    const tracked = (await agent.get('/api/monitoring/incidents').expect(200)).body.incidents[0];
    expect(tracked.events).toHaveLength(2);
    expect(tracked.events[1]).toMatchObject({ kind: 'REQUEST', requestId: id, request: { status: 500, release: 'rel-8a8ed97' } });
    expect(tracked.events[1].request).not.toHaveProperty('evidence');
    w.clock.at += 11 * 60_000;
    await w.post(agent, attachment, { evidence: match.evidence }).expect(400);
  });
});
