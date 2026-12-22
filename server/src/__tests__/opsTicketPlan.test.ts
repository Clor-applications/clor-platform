import { afterAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { opsKit, at, rnd } from './opsTestKit.js';

const mail = vi.hoisted(() => vi.fn(async () => ({ status: 'SENT' })));
vi.mock('../services/mailer.js', async original => ({ ...await original<object>(), sendTemplate: mail }));
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));

it('keeps one private next step, refuses a stale handover and removes the deadline after resolution', async ({ onTestFinished }) => {
  const c = await company('buyer'), agent = await staff('SUPPORT'), other = await staff('SUPPORT');
  const sales = await staff('SALES'), viewer = await staff('READ_ONLY');
  const { accountId } = c;
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  await db.user.update({ where: { id: other.userId }, data: { fullName: 'Dev Shah' } });
  const ticket = await db.supportTicket.create({ data: {
    accountId, openedByUserId: c.userId, subject: rnd(), assignedOperatorId: agent.userId, status: 'WAITING',
  } });
  const path = '/api/ops/tickets/' + ticket.id, plan = path + '/follow-up', client = '/api/support/tickets/' + ticket.id;
  const row = () => db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } });
  const queue = async (actor = other, view = 'mine') => (await request(app).get('/api/ops/my-work')
    .set(actor.h).query({ accountId, view }).expect(200)).body.items;
  const dueAt = new Date(Date.now() + 1800000).toISOString();
  const input = { action: 'schedule', reviewedAt: ticket.updatedAt.toISOString(), assignedOperatorId: other.userId, task: 'CALL', dueAt };
  const save = (patch = {}) => request(app).put(plan).set(agent.h).send({ ...input, ...patch });
  await request(app).get(plan).set(sales.h).expect(403);
  await request(app).put(plan).set(viewer.h).send(input).expect(403);
  await request(app).put(plan).set(at(c)).send(input).expect(403);
  const eligible = (await request(app).get(plan).set(agent.h).expect(200)).body.owners.map((o: {id: string}) => o.id);
  expect(eligible).toContain(other.userId);
  expect(eligible).not.toContain(sales.userId);
  await save({ dueAt: new Date(0).toISOString() }).expect(400);
  await save({ task: 'custom' }).expect(400);
  await save({ assignedOperatorId: sales.userId }).expect(409);
  await db.platformOperator.update({ where: { userId: other.userId }, data: { active: false } });
  await save().expect(409);
  await db.platformOperator.update({ where: { userId: other.userId }, data: { active: true } });
  await request(app).patch(path).set(agent.h).send({ assignedOperatorId: other.userId }).expect(400);
  mail.mockClear();
  const results = await Promise.all([save(), save()]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const saved = results.find(r => r.status === 200)?.body.ticket;
  expect(saved).toMatchObject({ assignedTo: { id: other.userId }, followUp: { action: 'CALL', dueAt } });
  expect(await db.operatorAuditEvent.count({ where: { action: 'TICKET_CHANGED', targetAccountId: accountId } })).toBe(1);
  const timeline = (await request(app).get('/api/ops/accounts/' + accountId + '/activity').set(agent.h).expect(200)).body;
  expect(timeline.lines).toContainEqual(expect.objectContaining({
    kind: 'support', detail: expect.stringMatching(/Call the client · Dev Shah · .* IST/), link: { page: 'tickets', id: ticket.id },
  }));
  expect(await queue(agent)).toEqual([]);
  expect(await queue()).toMatchObject([{ id: ticket.id, ticketAction: 'CALL', waiting: true, mine: true }]);
  expect(mail).not.toHaveBeenCalled();
  const visible = (await request(app).get(client).set(at(c)).expect(200)).body.ticket;
  expect(visible).not.toHaveProperty('followUp');
  expect(JSON.stringify(visible)).not.toContain(other.userId);
  await request(app).patch(path).set(other.h).send({ assignedOperatorId: null }).expect(409);
  const clear = (reviewedAt: string) => request(app).put(plan).set(other.h).send({ action: 'clear', reviewedAt });
  await clear(input.reviewedAt).expect(409);
  await clear(saved.updatedAt).expect(200);
  expect(await row()).toMatchObject({ assignedOperatorId: other.userId, followUpAt: null, followUpAction: null });
  await save({ reviewedAt: (await row()).updatedAt.toISOString(), task: 'CHECK_CLIENT' }).expect(200);
  await db.supportTicket.update({ where: { id: ticket.id }, data: { followUpAt: new Date(Date.now() - 1000) } });
  expect(await queue(other, 'due')).toMatchObject([{ timing: 'overdue', ticketAction: 'CHECK_CLIENT' }]);
  await request(app).post(client + '/solved').set(at(c)).send({}).expect(409);
  await request(app).post(client + '/solved').set(at(c)).send({ reviewedAt: saved.updatedAt }).expect(409);
  const current = (await request(app).get(client).set(at(c)).expect(200)).body.ticket;
  expect((await row()).followUpAction).toBe('CHECK_CLIENT');
  await request(app).post(client + '/solved').set(at(c)).send({ reviewedAt: current.updatedAt }).expect(200);
  expect(await queue()).toEqual([]);
  expect(await row()).toMatchObject({ followUpAt: null, followUpAction: null });
  await save({ reviewedAt: (await row()).updatedAt.toISOString() }).expect(409);
  await request(app).post(client + '/reply').set(at(c)).send({ body: 'I still need help.' }).expect(200);
  expect(await queue()).toMatchObject([{ dueAt: null, ticketAction: null }]);
  await save({ reviewedAt: (await row()).updatedAt.toISOString() }).expect(200);
  await request(app).patch(path).set(agent.h).send({ status: 'CLOSED' }).expect(200);
  expect(await row()).toMatchObject({ followUpAt: null, followUpAction: null });
}, 60000);

it('keeps a promised call with Support after a public update, including a replay', async ({ onTestFinished }) => {
  const c = await company('call'), agent = await staff('SUPPORT'), viewer = await staff('READ_ONLY');
  const { accountId } = c;
  const dueAt = new Date(Date.now() + 3_600_000);
  const ticket = await db.supportTicket.create({ data: {
    accountId, openedByUserId: c.userId, subject: rnd(), status: 'WAITING', assignedOperatorId: agent.userId,
    followUpAt: dueAt, followUpAction: 'CALL',
  } });
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  const url = '/api/ops/tickets/' + ticket.id + '/reply';
  const input = { body: 'We will call at the agreed time.', submissionId: crypto.randomUUID(),
    keepWithSupport: true, reviewedAt: ticket.updatedAt.toISOString() };
  const post = (extra = {}) => request(app).post(url).set(agent.h).send({ ...input, ...extra });
  await request(app).post(url).set(viewer.h).send(input).expect(403);
  for (const extra of [{ solve: true }, { internal: true }, { requestCheck: true }]) await post(extra).expect(400);
  await post({ reviewedAt: undefined }).expect(409);
  const sent = (await post().expect(200)).body;
  expect(sent.ticket).toMatchObject({ status: 'OPEN', followUp: { action: 'CALL', dueAt: dueAt.toISOString() } });
  expect((await post().expect(200)).body.replayed).toBe(true);
  await post({ keepWithSupport: false }).expect(409);
  await post({ submissionId: crypto.randomUUID() }).expect(409);
  const client = (await request(app).get('/api/support/tickets/' + ticket.id).set(at(c)).expect(200)).body.ticket;
  expect(client.status).toBe('OPEN');
  expect(client).not.toHaveProperty('followUp');
  expect(client.messages).toHaveLength(1);
  const waiting = await request(app).get('/api/ops/my-work').query({ accountId, view: 'waiting' }).set(agent.h).expect(200);
  expect(waiting.body.items).toEqual([]);
  const ask = (await post({ body: 'Does that time work?', keepWithSupport: false, submissionId: crypto.randomUUID(), reviewedAt: sent.ticket.updatedAt }).expect(200)).body;
  expect(ask.ticket).toMatchObject({ status: 'WAITING', followUp: sent.ticket.followUp });
}, 60000);
