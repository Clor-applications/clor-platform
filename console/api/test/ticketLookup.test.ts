import request from 'supertest';
import { expect, it } from 'vitest';
import { world } from './helpers.js';
import type { Incident } from '../src/incidents.js';

const path = '/monitoring/ticket-lookup';
const code = 'T-725';
const report = { kind: 'SUPPORT' as const, code, app: 'people', symptom: 'SAVE', requestId: 'private-request', reportedAt: 123, actor: 'private-author', at: 543 };
function closed(n: number): Incident {
  return { id: 'record-' + n, alarmId: 'clor-api-errors', detectedAt: n, owner: 'private-owner', step: 'VERIFIED', events: [
    { ...report, code: n === 1 ? code : 'T-7250' },
    { step: 'VERIFIED', actor: 'private-author', note: 'private-note', at: n + 1, reviewedTickets: [code, 'T-7250'] },
  ] };
}

it('finds an exact linked ticket past the first 50 incidents for a Viewer, even without live alarms', async () => {
  const w = await world({ noAlarms: true });
  const { agent } = await w.as('VIEWER');
  for (let n = 1; n <= 55; ++n) await w.store.openIncident(closed(n));
  const recent = await agent.get('/api/monitoring/incidents').expect(200);
  expect(recent.body.incidents).toHaveLength(50);
  expect(recent.text).not.toContain('"code":"T-725"');
  const found = await w.post(agent, path, { code }).expect(200);
  expect(found.headers['cache-control']).toContain('no-store');
  expect(found.body).toEqual({ preview: false, code, matches: [
    { id: 'record-1', alarmId: 'clor-api-errors', detectedAt: 1, step: 'VERIFIED', tested: true, contact: null },
  ] });
  expect((await w.post(agent, path, { code: 'T-72' }).expect(200)).body.matches).toEqual([]);
  expect((await w.post(agent, path, { code: 'T-7250' }).expect(200)).body.limited).toBe(true);
});

it('separates an active investigation from an earlier service check and omits unrelated records', async () => {
  const w = await world();
  const { agent } = await w.as('VIEWER');
  await w.as('ENGINEER');
  await w.store.openIncident({ ...closed(1), events: [report] });
  await w.store.openIncident({ ...closed(2), step: 'OPEN', events: [
    report, { ...report, code: 'T-726' },
    { kind: 'CONTACT', memberId: w.ids.engineer, actor: 'Engineer', at: w.clock.at, nextAt: w.clock.at + 60000 },
  ] });
  w.config.devFakes = true;
  const found = await w.post(agent, path, { code }).expect(200);
  expect(found.body).toMatchObject({ preview: true, matches: [
    { step: 'OPEN', tested: false, contact: { available: true, name: 'Engineer' } },
    { step: 'VERIFIED', tested: false, contact: null },
  ] });
  expect(found.text).not.toMatch(/private|T-726|memberId|SAVE|people/);
  await w.post(agent, '/monitoring/support-report', { handover: 'example' }).expect(403);
});

it('requires an enrolled staff session, an exact number and a successful read', async () => {
  const w = await world();
  await w.post(request.agent(w.app), path, { code }).expect(401);
  const { agent } = await w.as('VIEWER');
  for (const input of [{ code: 'T-0' }, { code: 'T-01' }, { code: 'client text' }, { code, note: 'private' }]) {
    await w.post(agent, path, input).expect(400);
  }
  w.store.listIncidents = async () => { throw new Error('private-error'); };
  const failure = await w.post(agent, path, { code }).expect(503);
  expect(failure.text).not.toContain('private-error');
  expect(failure.body.matches).toBeUndefined();
});
