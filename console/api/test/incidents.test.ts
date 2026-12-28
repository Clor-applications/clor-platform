import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { world } from './helpers.js';

const path = '/monitoring/incidents';

describe('CloudWatch incidents', () => {
  it('requires sign-in and lets viewers read alarms without opening incidents', async () => {
    const w = await world();
    await request(w.app).get(`/api${path}`).expect(401);
    const { agent } = await w.as('VIEWER');
    const response = await agent.get(`/api${path}`).expect(200);
    expect(response.body).toMatchObject({ reachable: true, alarms: expect.arrayContaining([
      expect.objectContaining({ id: 'clor-api-errors', state: 'ALARM', area: 'CLOR API' }),
    ]) });
    await w.post(agent, path, { alarmId: 'clor-api-errors', detectedAt: w.cloud.state.alarms[0].changedAt }).expect(403);
  });

  it('retains open incidents for viewers when alerts are disconnected', async () => {
    const w = await world({ noAlarms: true });
    const { agent } = await w.as('VIEWER');
    await w.store.openIncident({ id: 'prior', alarmId: 'clor-api-errors', detectedAt: w.clock.at, owner: 'staff', step: 'OPEN', events: [] });
    const result = await agent.get('/api' + path).expect(200);
    expect(result.body).toMatchObject({ connected: false, reachable: false, checkedAt: null, incidents: [{ id: 'prior' }] });
    expect(result.body.alarms.every((alarm: { state: string | null }) => alarm.state === null)).toBe(true);
    expect((await agent.get('/api/releases').expect(200)).body.preview).toBe(false);
    w.config.devFakes = true;
    expect((await agent.get('/api/releases').expect(200)).body.preview).toBe(true);
  });

  it('retains warnings without reporting an empty incident list during a failed read', async () => {
    const w = await world();
    const { agent } = await w.as('VIEWER');
    w.store.listIncidents = async () => { throw new Error('private connection details'); };
    const result = await agent.get('/api' + path).expect(200);
    expect(result.body).toMatchObject({ reachable: true, incidents: null, alarms: expect.arrayContaining([
      expect.objectContaining({ id: 'clor-api-errors', state: 'ALARM' }),
    ]) });
    expect(result.text).not.toContain('private connection details');
  });

  it('records one incident and closes it only after a fresh confirmed recovery', async () => {
    const w = await world();
    const { agent } = await w.as('ENGINEER');
    const alarm = w.cloud.state.alarms[0];
    const input = { alarmId: alarm.id, detectedAt: alarm.changedAt };
    const [one, two] = await Promise.all([w.post(agent, path, input), w.post(agent, path, input)]);
    expect([one.status, two.status].sort()).toEqual([201, 409]);
    const incident = `${path}/${(one.status === 201 ? one : two).body.id}`;

    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(409);
    await w.patch(agent, incident, { step: 'INVESTIGATING' }).expect(200);
    await w.patch(agent, incident, { step: 'FIX_IN_PROGRESS', note: '   ' }).expect(400);
    await w.patch(agent, incident, { step: 'FIX_IN_PROGRESS', note: 'Restored the previous API revision in the test environment.' }).expect(200);
    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(409);

    w.cloud.state.down = true;
    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(503);
    w.cloud.state.down = false;
    alarm.state = 'INSUFFICIENT_DATA';
    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(409);
    alarm.state = 'OK';
    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(409);

    alarm.changedAt = w.clock.at;
    await w.patch(agent, incident, { step: 'VERIFIED' }).expect(200);
    const response = await agent.get(`/api${path}`).expect(200);
    expect(response.body.incidents).toHaveLength(1);
    const tracked = response.body.incidents[0];
    expect(tracked).toMatchObject({ step: 'VERIFIED', owner: 'dev-engineer', detectedAt: input.detectedAt });
    expect(tracked.events.map((event: { step: string }) => event.step)).toEqual(['OPEN', 'INVESTIGATING', 'FIX_IN_PROGRESS', 'VERIFIED']);
    expect(tracked.events[3].recoveredAt).toBe(alarm.changedAt);

    alarm.state = 'ALARM';
    alarm.changedAt += 1;
    await w.post(agent, path, input).expect(409);
    await w.post(agent, path, { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201);
  });

  it('uses an explicit stale status when CloudWatch becomes unavailable', async () => {
    const w = await world();
    const { agent } = await w.as('OWNER');
    const first = await agent.get(`/api${path}`).expect(200);
    w.clock.at += 31_000;
    w.cloud.state.down = true;
    const second = await agent.get(`/api${path}`).expect(200);
    expect(second.body).toMatchObject({ reachable: false, checkedAt: first.body.checkedAt, alarms: first.body.alarms });
  });
});

it('links two signed reports to one incident without client identity and requires evidence of a check before closure', async () => {
  const w = await world();
  const { agent } = await w.as('ENGINEER'), viewer = await w.as('VIEWER');
  const alarm = w.cloud.state.alarms[0];
  const incidentId = (await w.post(agent, path, { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201)).body.id;
  const endpoint = '/monitoring/support-report';
  const who = { id: 'private-id', email: 'private@example.com' };
  const report = { code: 'T-124', app: 'people', symptom: 'LOAD', reportedAt: w.clock.at, requestId: 'request-1234' };
  const sign = (fields = {}) => w.pass('', who, { aud: 'clor-console-support', ...report, ...fields });
  const handover = sign();
  await w.post(viewer.agent, endpoint, { handover }).expect(403);
  await w.post(agent, endpoint, { handover: w.pass('login', who) }).expect(400);
  await w.post(agent, endpoint, { handover: sign({ exp: Math.floor(w.clock.at / 1000) }) }).expect(400);
  await w.post(agent, endpoint, { handover: sign({ code: 'customer@example.com' }) }).expect(400);
  expect((await w.post(agent, endpoint, { handover }).expect(200)).body).toEqual({
    report, expiresAt: new Date(Math.floor(w.clock.at / 1000) * 1000 + 60000).toISOString(),
  });
  expect((await w.store.getIncident(incidentId))!.events).toHaveLength(1);
  const notice = async () => (await viewer.agent.get('/api/notifications').expect(200)).body.events
    .find((event: { incidentId?: string }) => event.incidentId === incidentId);
  const initial = await notice();
  w.clock.at += 1000;
  await w.post(agent, endpoint, { handover, incidentId }).expect(201);
  const one = await notice();
  expect(one).toMatchObject({ supportCount: 1, at: w.clock.at, step: 'OPEN' });
  expect(one.id).not.toBe(initial.id);
  await w.post(agent, endpoint, { handover, incidentId }).expect(409);
  expect(await notice()).toEqual(one);
  await w.post(agent, endpoint, { handover: sign({ code: 'T-125', requestId: null }), incidentId }).expect(201);
  // Both tickets were linked during the same clock tick.
  const two = await notice();
  expect(two).toMatchObject({ supportCount: 2, at: w.clock.at, step: 'OPEN', href: one.href });
  expect(two.id).not.toBe(one.id);
  expect(JSON.stringify([one, two])).not.toMatch(/T-124|T-125|request-1234|private-id|private@example|LOAD|people/);
  const saved = (await w.store.getIncident(incidentId))!;
  expect(saved.events).toHaveLength(3);
  expect(JSON.stringify(saved)).not.toMatch(/private-id|private@example/);
  const url = path + '/' + incidentId;
  await w.patch(agent, url, { step: 'INVESTIGATING' }).expect(200);
  await w.patch(agent, url, { step: 'FIX_IN_PROGRESS', note: 'Restored the last release' }).expect(200);
  alarm.state = 'OK';
  alarm.changedAt = w.clock.at;
  await w.patch(agent, url, { step: 'VERIFIED' }).expect(400);
  const check = { step: 'VERIFIED', note: 'Test employee directory opened' };
  await w.patch(viewer.agent, url, { ...check, reviewedTickets: ['T-124', 'T-125'] }).expect(403);
  for (const reviewedTickets of [undefined, ['T-124'], ['T-124', 'T-124'], ['T-124', 'T-126']]) {
    await w.patch(agent, url, { ...check, reviewedTickets }).expect(409);
  }
  const reviewedTickets = ['T-124', 'T-125'];
  await w.patch(agent, url, { ...check, reviewedTickets }).expect(200);
  expect((await w.store.getIncident(incidentId))!.events.at(-1)).toMatchObject({ ...check, reviewedTickets });
  expect(await notice()).toBeUndefined();
  await w.post(agent, endpoint, { handover: sign({ code: 'T-126' }), incidentId }).expect(409);
});

it('gives Support a new notice when a warning clears without changing the incident or repeating the prompt', async () => {
  const w = await world();
  const { agent } = await w.as('ENGINEER'), viewer = await w.as('VIEWER');
  const alarm = w.cloud.state.alarms[0];
  const { body } = await w.post(agent, path, { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201);
  const read = async () => {
    w.clock.at += 31_000;
    const { events } = (await viewer.agent.get('/api/notifications').expect(200)).body;
    return events.find((row: { incidentId?: string }) => row.incidentId === body.id);
  };
  const active = await read();
  expect(active.alarmState).toBe('ALARM');
  alarm.state = 'OK';
  alarm.changedAt = w.clock.at;
  const cleared = await read();
  expect(cleared.id).not.toBe(active.id);
  expect(cleared).toMatchObject({ alarmState: 'OK', clearedAt: alarm.changedAt, at: alarm.changedAt, step: 'OPEN', href: active.href });
  expect(await read()).toEqual(cleared);
  w.cloud.state.down = true;
  const unknown = await read();
  expect(unknown.alarmState).toBeNull();
  expect(unknown.clearedAt).toBeUndefined();
  w.cloud.state.down = false;
  expect(await read()).toEqual(cleared);
  alarm.changedAt = w.clock.at;
  const again = await read();
  expect(again.id).not.toBe(cleared.id);
  expect(again.href).toBe(active.href);
  expect((await w.store.getIncident(body.id))!.events).toHaveLength(1);
});
