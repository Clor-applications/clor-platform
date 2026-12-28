import { outsideTenant } from '../utils/tenantScope.js';
import { collectFindings } from '../services/ops/alerts.js';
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

it('keeps one owner after competing plans and retires a reply deadline once, without closing the case', async ({ onTestFinished }) => {
  const client = await company('reply'), first = await staff('SUPPORT'), second = await staff('SUPPORT');
  const { accountId } = client;
  const ticket = await db.supportTicket.create({ data: { accountId, openedByUserId: client.userId, subject: rnd() } });
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  const url = '/api/ops/tickets/' + ticket.id;
  const dueAt = new Date(Date.now() + 60000).toISOString();
  const plan = (op: typeof first, task: string, reviewedAt: string) => request(app).put(url + '/follow-up').set(op.h)
    .send({ action: 'schedule', assignedOperatorId: op.userId, task, dueAt, reviewedAt });
  const results = await Promise.all([first, second].map(op => plan(op, 'REPLY', ticket.updatedAt.toISOString())));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const [winner, other] = results[0].status === 200 ? [first, second] : [second, first];
  const queue = async (op: typeof first) => (await request(app).get('/api/ops/my-work').set(op.h)
    .query({ q: ticket.subject, kind: 'ticket', view: 'mine', report: 'summary' }).expect(200)).body;
  expect((await queue(other)).total).toBe(0);
  const overdue = await db.supportTicket.update({ where: { id: ticket.id }, data: { followUpAt: new Date(Date.now() - 5000) } });
  const taskAlert = () => outsideTenant('test: overdue reply', async () =>
    (await collectFindings()).filter(f => f.key.startsWith('ticket-task:' + ticket.id + ':')));
  expect((await queue(winner)).workload.overdue.support).toBe(1);
  expect(await taskAlert()).toHaveLength(1);
  const reply = { body: 'Please confirm the branch.', reviewedAt: overdue.updatedAt.toISOString(), submissionId: crypto.randomUUID() };
  const send = (payload: object) => request(app).post(url + '/reply').set(winner.h).send(payload);
  await send({ ...reply, submissionId: crypto.randomUUID(), reviewedAt: ticket.updatedAt.toISOString() }).expect(409);
  await send({ ...reply, submissionId: crypto.randomUUID(), internal: true }).expect(200);
  expect((await queue(winner)).items).toMatchObject([{ timing: 'overdue', ticketAction: 'REPLY' }]);
  mail.mockClear();
  const answered = (await send(reply).expect(200)).body.ticket;
  expect(answered).toMatchObject({ followUp: null, assignedTo: { id: winner.userId }, status: 'WAITING' });
  expect(await queue(winner)).toMatchObject({ items: [{ id: ticket.id, dueAt: null, ticketAction: null, waiting: true }], counts: { overdue: 0 } });
  expect((await queue(winner)).workload.overdue.support).toBeUndefined();
  expect(await taskAlert()).toHaveLength(0);
  const next = (await plan(winner, 'CALL', answered.updatedAt).expect(200)).body.ticket;
  const replay = (await send(reply).expect(200)).body;
  expect(replay).toMatchObject({ replayed: true, ticket: { followUp: next.followUp, updatedAt: next.updatedAt } });
  expect(mail).toHaveBeenCalledTimes(1);
  expect(await db.supportMessage.count({ where: { ticketId: ticket.id, internal: false } })).toBe(1);
}, 60000);

it('finishes a wait for a client reply while preserving the owner, a replacement plan and unrelated promises', async ({ onTestFinished }) => {
  const client = await company('waiting'), agent = await staff('SUPPORT');
  const { accountId } = client;
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  for (const task of ['CALL', 'CHECK_ENGINEERING', 'REPLY', 'CHECK_CLIENT']) {
    const ticket = await db.supportTicket.create({ data: { accountId, openedByUserId: client.userId, subject: rnd(), status: 'WAITING',
      assignedOperatorId: agent.userId, followUpAction: task, followUpAt: new Date(Date.now() - 1000) } });
    const url = '/api/support/tickets/' + ticket.id + '/reply';
    const reply = { body: 'It was the main branch.', reviewedAt: ticket.updatedAt.toISOString(), submissionId: crypto.randomUUID() };
    const send = () => request(app).post(url).set(at(client)).send(reply).expect(200);
    const visible = (await send()).body.ticket;
    expect(visible).not.toHaveProperty('followUp');
    const row = () => db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(await row()).toMatchObject({ status: 'OPEN', assignedOperatorId: agent.userId,
      followUpAction: task === 'CHECK_CLIENT' ? null : task, followUpAt: task === 'CHECK_CLIENT' ? null : ticket.followUpAt });
    const due = new Date(Date.now() + 60000);
    await db.supportTicket.update({ where: { id: ticket.id }, data: { followUpAction: 'CHECK_CLIENT', followUpAt: due } });
    expect((await send()).body.replayed).toBe(true);
    expect((await row()).followUpAt).toEqual(due);
  }
}, 60000);

it('returns a failed client check to Support without chasing a reply already received', async ({ onTestFinished }) => {
  const client = await company('retest'), agent = await staff('SUPPORT');
  const { accountId } = client;
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  const ticket = await db.supportTicket.create({ data: { accountId, openedByUserId: client.userId, subject: rnd(), status: 'OPEN',
    assignedOperatorId: agent.userId, followUpAction: 'CHECK_CLIENT', followUpAt: new Date(Date.now() + 60000) } });
  const pending = (await request(app).post('/api/ops/tickets/' + ticket.id + '/reply').set(agent.h)
    .send({ body: 'Please check again.', requestCheck: true, reviewedAt: ticket.updatedAt.toISOString() }).expect(200)).body.ticket;
  expect(pending.followUp.action).toBe('CHECK_CLIENT');
  await request(app).post('/api/support/tickets/' + ticket.id + '/check').set(at(client))
    .send({ result: 'FAILED', reviewedAt: pending.updatedAt, note: 'Still missing.' }).expect(200);
  const mine = await request(app).get('/api/ops/my-work').set(agent.h).query({ accountId, view: 'mine' }).expect(200);
  expect(mine.body.items).toMatchObject([{ id: ticket.id, waiting: false, checkState: 'FAILED', ticketAction: null, dueAt: null }]);
}, 60000);

it('preserves a plan for an unversioned reply and preserves separate promises through a failed retest', async ({ onTestFinished }) => {
  const client = await company('promise'), agent = await staff('SUPPORT');
  const { accountId } = client;
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  for (const task of ['REPLY', 'CALL', 'CHECK_ENGINEERING']) {
    const due = new Date(Date.now() + 60_000);
    const ticket = await db.supportTicket.create({ data: { accountId, openedByUserId: client.userId, subject: rnd(),
      assignedOperatorId: agent.userId, followUpAction: task, followUpAt: due } });
    const send = (payload: object) => request(app).post('/api/ops/tickets/' + ticket.id + '/reply').set(agent.h).send(payload).expect(200);
    const legacy = (await send({ body: 'A short update from an earlier version.' })).body.ticket;
    expect(legacy.followUp).toEqual({ action: task, dueAt: due.toISOString() });
    const pending = (await send({ body: 'Check the date shown.', reviewedAt: legacy.updatedAt, requestCheck: true })).body.ticket;
    expect(pending.followUp).toEqual(task === 'REPLY' ? null : legacy.followUp);
    await request(app).post('/api/support/tickets/' + ticket.id + '/check').set(at(client))
      .send({ result: 'FAILED', reviewedAt: pending.updatedAt, note: 'Still not working.' }).expect(200);
    expect(await db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).toMatchObject({
      status: 'OPEN', checkState: 'FAILED', assignedOperatorId: agent.userId, followUpAt: task === 'REPLY' ? null : due,
      followUpAction: task === 'REPLY' ? null : task,
    });
  }
}, 60000);

it('hands overdue work to one eligible colleague without changing the promise or contacting the client', async ({ onTestFinished }) => {
  const c = await company('handoff'), lead = await staff('SUPPORT'), former = await staff('SUPPORT');
  const next = await staff('SUPPORT'), viewer = await staff('READ_ONLY'), sales = await staff('SALES');
  const { accountId } = c;
  const due = new Date(Date.now() - 300_123);
  const t = await db.supportTicket.create({ data: {
    accountId, openedByUserId: c.userId, subject: rnd(), assignedOperatorId: former.userId,
    status: 'WAITING', followUpAction: 'CALL', followUpAt: due,
  } });
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId } }); });
  const path = '/api/ops/tickets/' + t.id + '/follow-up';
  const queue = async (op: typeof lead, view: string) => (await request(app).get('/api/ops/my-work').set(op.h)
    .query({ q: t.subject, view, report: 'summary' }).expect(200)).body;
  const input = { action: 'transfer', assignedOperatorId: next.userId, previousOwnerId: former.userId, reviewedAt: t.updatedAt.toISOString() };
  const save = (patch = {}, headers = lead.h) => request(app).put(path).set(headers).send({ ...input, ...patch });
  await save({}, viewer.h).expect(403);
  await save({}, sales.h).expect(403);
  await save({ dueAt: new Date().toISOString() }).expect(400);
  await save({ task: 'REPLY' }).expect(400);
  await save({ previousOwnerId: null }).expect(409);
  await save({ assignedOperatorId: former.userId }).expect(409);
  await save({ assignedOperatorId: sales.userId }).expect(409);
  await db.platformOperator.update({ where: { userId: former.userId }, data: { active: false } });
  await db.user.update({ where: { id: next.userId }, data: { totpEnabledAt: null } });
  expect((await queue(lead, 'handover')).items).toMatchObject([{ id: t.id, timing: 'overdue' }]);
  await save().expect(409);
  await db.user.update({ where: { id: next.userId }, data: { totpEnabledAt: new Date() } });
  mail.mockClear();
  const results = await Promise.all([save(), save({ assignedOperatorId: lead.userId }, next.h)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const [winner, other] = results[0].status === 200 ? [next, lead] : [lead, next];
  const fresh = results.find(r => r.status === 200)?.body.ticket;
  expect(fresh).toMatchObject({ status: 'WAITING', assignedTo: { id: winner.userId }, followUp: { action: 'CALL', dueAt: due.toISOString() } });
  await save().expect(409);
  expect((await queue(winner, 'handover')).total).toBe(0);
  expect((await queue(other, 'mine')).total).toBe(0);
  const mine = await queue(winner, 'mine');
  expect(mine.items).toMatchObject([{ id: t.id, timing: 'overdue', ticketAction: 'CALL', waiting: true }]);
  expect(mine.workload.overdue.support).toBe(1);
  expect(mine.workload.missing).toBe(1);
  const changes = await db.operatorAuditEvent.findMany({ where: { targetAccountId: accountId, action: 'TICKET_CHANGED' } });
  expect(changes).toHaveLength(1);
  expect(changes[0].detail).toMatchObject({ from: { assigned: former.userId, followUpAt: due.toISOString() },
    to: { assignedOperatorId: winner.userId }, note: expect.stringMatching(/Call the client.*IST/) });
  const client = '/api/support/tickets/' + t.id;
  const visible = (await request(app).get(client).set(at(c)).expect(200)).body.ticket;
  expect(visible).not.toHaveProperty('assignedTo');
  expect(visible).not.toHaveProperty('followUp');
  expect(visible.messages).toHaveLength(0);
  expect(mail).not.toHaveBeenCalled();
  await request(app).post(client + '/solved').set(at(c)).send({ reviewedAt: fresh.updatedAt }).expect(200);
  expect((await queue(winner, 'mine')).total).toBe(0);
  const solved = await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } });
  await save({ reviewedAt: solved.updatedAt.toISOString(), previousOwnerId: winner.userId, assignedOperatorId: other.userId }).expect(409);
  const empty = await db.supportTicket.create({ data: { accountId, openedByUserId: c.userId, subject: rnd() } });
  const assigned = await request(app).put('/api/ops/tickets/' + empty.id + '/follow-up').set(lead.h)
    .send({ ...input, reviewedAt: empty.updatedAt.toISOString(), previousOwnerId: null }).expect(200);
  expect(assigned.body.ticket).toMatchObject({ assignedTo: { id: next.userId }, followUp: null, status: 'OPEN' });
}, 60000);
