import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { weeklyMarketingPlan } from '../services/aiWorkspace/marketingPlan.js';

const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { prepareTeam } = await import('../services/aiWorkspace/team.js');
const { OPS_ALERT_RULES_KEY, RULES } = await import('../services/ops/alerts.js');
const { opsKit, at } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
const path = '/api/ops/assistants';
afterAll(() => new Promise<void>(done => app.close(() => done())));

it('escalates missing sales plans and overdue tickets only to the owner, without taking action', async ({ onTestFinished }) => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const support = await staff('SUPPORT');
  const customer = await company('agentchecks');
  const keys = ['ops.ai.agents', 'ops.ai.team', 'ops.ai.agentReports', 'switch.opsCopilots', OPS_ALERT_RULES_KEY];
  onTestFinished(async () => {
    await db.platformSetting.deleteMany({ where: { key: { in: keys } } });
    await db.supportTicket.deleteMany({ where: { accountId: customer.accountId } });
    await db.demoRequest.deleteMany({ where: { email: customer.email } });
  });
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const load = (kind: string, who = owner, page = 0) => request(app).get(path + '/enquiries').query({ kind, page }).set(who.h);
  const home = async () => (await request(app).get(path).set(owner.h).expect(200)).body.team;
  const items = async (kind: string, page = 0) => (await load(kind, owner, page).expect(200)).body.items;
  const rules = { ...RULES, urgentTicketMinutes: 15, ticketWaitHours: 2 };
  await db.platformSetting.upsert({ where: { key: OPS_ALERT_RULES_KEY }, create: { key: OPS_ALERT_RULES_KEY, value: rules }, update: { value: rules } });
  const old = new Date('2010-01-01T00:00:00Z');
  const later = new Date(Date.now() + 86400000);
  const lead = { name: 'PRIVATE', email: customer.email, company: 'Test enquiry', apps: ['people'], createdAt: old,
    updatedAt: old, status: 'CONTACTED', message: 'PRIVATE', note: 'PRIVATE' };
  const pending = await db.demoRequest.create({ data: { ...lead, status: 'DEMO_DONE' } });
  const assigned = await db.demoRequest.create({ data: { ...lead, assignedToUserId: sales.userId } });
  for (const action of ['DEMO_CALLBACK_RECORDED', 'DEMO_REQUEST_FOLLOW_UP']) {
    const cleared = await db.demoRequest.create({ data: lead });
    await db.operatorAuditEvent.create({ data: { operatorUserId: sales.userId, action, detail: { demoRequestId: cleared.id, at: null } } });
  }
  const reached = await db.demoRequest.create({ data: { ...lead, statusChangedAt: new Date(+old + 2) } });
  await db.operatorAuditEvent.create({ data: { operatorUserId: sales.userId, action: 'DEMO_CALLBACK_RECORDED',
    at: old, detail: { demoRequestId: reached.id, at: null, to: 'CONTACTED' } } });
  await db.demoRequest.createMany({ data: [
    { ...lead, status: 'NOT_A_FIT' }, { ...lead, demoAt: later }, { ...lead, quoteId: 'quote-' + pending.id },
    { ...lead, accountId: customer.accountId }, { ...lead, provisioningAt: old }, { ...lead, followUpAt: later },
    { ...lead, updatedAt: new Date() },
  ] });
  const ticket = { accountId: customer.accountId, orgId: customer.orgId, openedByUserId: customer.userId, subject: 'PRIVATE',
    app: 'accounting', priority: 'URGENT' };
  const message = { authorUserId: customer.userId, body: 'PRIVATE', createdAt: new Date(Date.now() - 20 * 60000) };
  const reply = { authorUserId: support.userId, body: 'PRIVATE', fromStaff: true };
  const urgent = await db.supportTicket.create({ data: { ...ticket, assignedOperatorId: support.userId,
    messages: { create: [message, { ...reply, internal: true }] } } });
  const late = await db.supportTicket.create({ data: { ...ticket, priority: 'NORMAL',
    messages: { create: { ...message, createdAt: new Date(Date.now() - 3 * 3600000) } } } });
  const due = await db.supportTicket.create({ data: { ...ticket, status: 'WAITING', followUpAt: old, followUpAction: 'CHECK_CLIENT' } });
  for (const fields of [{ status: 'WAITING' }, { status: 'CLOSED', followUpAt: old }, { status: 'SOLVED' },
    { priority: 'NORMAL' }, { followUpAt: later }]) {
    await db.supportTicket.create({ data: { ...ticket, ...fields, messages: { create: message } } });
  }
  await db.supportTicket.create({ data: { ...ticket, messages: { create: [message, reply] } } });
  await toggle(true);
  await load('salesReview', sales).expect(403);
  await load('supportReview', support).expect(403);
  await request(app).get(path + '/enquiries?kind=supportReview').set(at(customer)).expect(403);
  expect((await load('salesReview').expect(200)).body.unavailable).toBe(true);
  const before = await db.supportMessage.count({ where: { ticket: { accountId: customer.accountId } } });
  await prepareTeam();
  await prepareTeam();
  const saved = await db.platformSetting.findUniqueOrThrow({ where: { key: 'ops.ai.team' } });
  expect(JSON.stringify(saved.value)).not.toMatch(/PRIVATE|Test enquiry|@/);
  const scheduled = await home();
  expect(scheduled.attention).toMatchObject({ sales: 2, support: 3 });
  expect(scheduled.marketing).toEqual(weeklyMarketingPlan(new Date(scheduled.lastRun)));
  const leads = await items('salesReview');
  expect(leads).toContainEqual(expect.objectContaining({ id: pending.id, status: 'DEMO_DONE', delegated: false }));
  expect(leads).toContainEqual(expect.objectContaining({ id: assigned.id, delegated: true }));
  const tickets = await items('supportReview');
  expect(tickets).toContainEqual(expect.objectContaining({ id: urgent.id, delegated: true, canDraft: false,
    deadline: new Date(+message.createdAt + 15 * 60000).toISOString() }));
  expect(tickets).toContainEqual(expect.objectContaining({ id: due.id, deadline: old.toISOString(), task: 'CHECK_CLIENT' }));
  expect(tickets).toContainEqual(expect.objectContaining({ id: late.id, awaitingReply: true }));
  expect(JSON.stringify([leads, tickets])).not.toMatch(/PRIVATE|@/);
  expect(await db.supportMessage.count({ where: { ticket: { accountId: customer.accountId } } })).toBe(before);
  expect(await db.demoRequest.findUnique({ where: { id: pending.id } })).toMatchObject({ updatedAt: old, followUpAt: null });
  await request(app).post(path + '/preview').set(owner.h).send({ kind: 'sales', id: pending.id, updatedAt: old }).expect(409);
  await request(app).patch('/api/ops/demo-requests/' + pending.id).set(owner.h)
    .send({ reviewedAt: old, assignedToUserId: owner.userId, followUpAt: later }).expect(200);
  await db.supportMessage.create({ data: { ...reply, ticketId: urgent.id } });
  await db.supportTicket.update({ where: { id: due.id }, data: { followUpAt: later } });
  expect((await home()).attention).toEqual({ sales: 1, support: 1 });
  expect(await items('supportReview')).toHaveLength(1);
  expect(await items('salesReview')).toHaveLength(1);
  await db.platformSetting.update({ where: { key: OPS_ALERT_RULES_KEY }, data: { value: RULES } });
  expect(await items('supportReview')).toEqual([]);
  const roster = (await request(app).get(path + '/agents').set(owner.h).expect(200)).body;
  const { id, ...agent } = roster.agents.find((a: { id: string }) => a.id === 'sales');
  await request(app).post(path + '/agents').set(owner.h).send({ id, revision: roster.revision, agent: { ...agent, schedule: 'paused' } }).expect(200);
  expect(await items('salesReview')).toEqual([]);
  await prepareTeam();
  const paused = await home();
  expect(paused.attention).toEqual({ sales: null, support: 0 });
  expect(paused.marketing).toBeUndefined();
  await toggle(false);
  await load('supportReview').expect(403);
}, 120000);

it('rotates marketing on Monday in India and keeps one theme across a year boundary', () => {
  const monday = weeklyMarketingPlan(new Date('2026-12-27T18:30:00Z'));
  expect(monday.monday).toBe('2026-12-28');
  expect(weeklyMarketingPlan(new Date('2027-01-03T18:29:59Z'))).toEqual(monday);
  const next = weeklyMarketingPlan(new Date('2027-01-03T18:30:00Z'));
  expect(next.monday).toBe('2027-01-04');
  expect(next.product).not.toBe(monday.product);
});
