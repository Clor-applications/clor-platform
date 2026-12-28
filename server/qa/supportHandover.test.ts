import { generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { world } from '../../console/api/test/helpers.js';

// Use the actual HTTP contracts on both sides. Only delivery and external
// providers are simulated. No account records are passed between services.
const deliveries: string[] = [];
vi.mock('../src/services/mailer.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/services/mailer.js')>(),
  sendTemplate: async ({ templateKey, data }: { templateKey: string; data: { ticket: string } }) => {
    if (templateKey === 'support.ticket_reply') deliveries.push(data.ticket);
    return { status: 'SENT' };
  },
}));
const { buildApp } = await import('../src/app.js');
const { at, opsKit } = await import('../src/__tests__/opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>(done => app.close(() => done()));
});

it('takes two private client tickets through one incident and records independent results', async () => {
  const w = await world();
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  vi.stubEnv('CONSOLE_GRANT_PRIVATE_KEY', keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString());
  w.config.clor.grantPublicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const engineer = (await w.as('ENGINEER')).agent;
  const viewer = (await w.as('VIEWER')).agent;
  const support = await staff('SUPPORT');
  const a = await company('first'), b = await company('second');
  const clientPath = '/api/support/tickets';
  const opsPath = '/api/ops/tickets/';
  const incidents = '/monitoring/incidents';
  const reportPath = '/monitoring/support-report';
  const alarm = w.cloud.state.alarms[0];
  const incidentId = (await w.post(engineer, incidents, { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201)).body.id;
  const create = async (user: typeof a, consent: boolean) => {
    const response = await request(app).post(clientPath).set(at(user)).send({
      subject: 'Private client question', body: 'Private details for Support only.',
      app: 'people', category: 'PROBLEM', engineeringConsent: consent, submissionId: randomUUID(),
    }).expect(201);
    return response.body.ticket;
  };
  const one = await create(a, false), two = await create(b, true);
  const read = (user: typeof a, id: string) => request(app).get(clientPath + '/' + id).set(at(user));
  await read(a, two.id).expect(404);
  await read(b, one.id).expect(404);
  const prepare = (ticket: typeof one) => request(app).post(opsPath + ticket.id + '/engineering')
    .set(support.h).send({ reviewedAt: ticket.updatedAt, symptom: 'LOAD' });
  await prepare(one).expect(403);
  const approved = (await request(app).post(clientPath + '/' + one.id + '/engineering-consent').set(at(a))
    .send({ allow: true, reviewedAt: one.updatedAt }).expect(200)).body.ticket;
  for (const ticket of [approved, two]) {
    const prepared = await prepare(ticket).expect(200);
    const { handover } = prepared.body;
    await w.post(viewer, reportPath, { handover }).expect(403);
    const review = await w.post(engineer, reportPath, { handover }).expect(200);
    expect(review.body.report).toEqual({ code: ticket.code, app: 'people', symptom: 'LOAD', requestId: null, reportedAt: +new Date(ticket.createdAt) });
    expect(review.text).not.toMatch(/Private|example.com|accountId|openedBy/);
    const old = w.clock.at;
    const deadline = Date.parse(prepared.body.expiresAt);
    expect(Number.isFinite(deadline)).toBe(true);
    expect(review.body.expiresAt).toBe(prepared.body.expiresAt);
    w.clock.at = deadline - 1;
    await w.post(engineer, reportPath, { handover }).expect(200);
    w.clock.at = deadline;
    await w.post(engineer, reportPath, { handover, incidentId }).expect(400);
    w.clock.at = old;
    await w.post(engineer, reportPath, { handover, incidentId }).expect(201);
    await w.post(engineer, reportPath, { handover, incidentId }).expect(409);
  }
  const url = incidents + '/' + incidentId;
  await w.patch(engineer, url, { step: 'INVESTIGATING' }).expect(200);
  await w.patch(engineer, url, { step: 'FIX_IN_PROGRESS', note: 'Restored the page.' }).expect(200);
  alarm.state = 'OK';
  alarm.changedAt = w.clock.at;
  const test = { step: 'VERIFIED', note: 'Checked the page with practice records.' };
  await w.patch(engineer, url, { ...test, reviewedTickets: [one.code] }).expect(409);
  await w.patch(engineer, url, { ...test, reviewedTickets: [one.code, two.code] }).expect(200);
  expect(deliveries).toEqual([]);
  const ask = async (id: string) => {
    const ticket = (await request(app).get(opsPath + id).set(support.h).expect(200)).body.ticket;
    expect(ticket.status).toBe('OPEN');
    return (await request(app).post(opsPath + id + '/reply').set(support.h).send({
      body: 'Open the original page. Can you see the list?', requestCheck: true, reviewedAt: ticket.updatedAt, submissionId: randomUUID(),
    }).expect(200)).body.ticket;
  };
  const check = (user: typeof a, ticket: typeof one, result: string) => request(app).post(clientPath + '/' + ticket.id + '/check')
    .set(at(user)).send({ reviewedAt: ticket.updatedAt, result, submissionId: randomUUID() });
  const first = await ask(one.id), second = await ask(two.id);
  await check(b, first, 'PASSED').expect(404);
  expect((await check(a, first, 'FAILED').expect(200)).body.ticket).toMatchObject({ status: 'OPEN', checkState: 'FAILED' });
  expect((await check(b, second, 'PASSED').expect(200)).body.ticket).toMatchObject({ status: 'SOLVED', checkState: 'PASSED' });
  const failed = await read(a, one.id).expect(200);
  expect(failed.body.ticket.status).toBe('OPEN');
  expect(failed.text).not.toContain(two.code + '"');
  expect((await read(b, two.id)).text).not.toContain(one.code + '"');
  const next = await ask(one.id);
  expect((await check(a, next, 'PASSED').expect(200)).body.ticket).toMatchObject({ code: one.code, status: 'SOLVED' });
  expect(deliveries).toEqual([one.code, two.code, one.code]);
});
