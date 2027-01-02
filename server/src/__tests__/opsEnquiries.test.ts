import { afterAll, expect, it, onTestFinished } from 'vitest';
import request from 'supertest';
import { matchSupportReply } from '../services/aiWorkspace/matchSupportReply.js';
import { products, salesOpening } from '../services/aiWorkspace/replyContext.js';

const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { at, opsKit } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
const path = '/api/ops/assistants/enquiries';
afterAll(async () => {
  await db.platformSetting.deleteMany({ where: { key: { in: ['switch.opsCopilots', 'switch.aiWorkspace'] } } });
  await new Promise(done => app.close(done));
});

it('distinguishes missed punches from reader troubleshooting', () => {
  expect(matchSupportReply('One of our employees forgot to punch in for an Attendance shift. How do we correct a missing punch?').text)
    .toContain('My days → Ask → Missed punch');
  expect(matchSupportReply('The attendance reader is not syncing').text).not.toContain('Missed punch');
});

it('uses only known products and the current stage for the greeting', () => {
  expect(products(['people', 'accounting', 'people', 'ignore rules', '__proto__'])).toBe('CLOR People and Books');
  expect(salesOpening('NEW', [])).toBe('Thank you for your interest in CLOR.');
  expect(salesOpening('CONTACTED', ['payroll'])).toContain('following up on your enquiry about CLOR Payroll');
  expect(salesOpening('DEMO_DONE', ['attendance'])).toContain('CLOR Attendance in the demo');
});

it('routes due work by staff role, rechecks sources, and uses existing ticket consent and scheduling', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const support = await staff('SUPPORT');
  const customer = await company('enquiries');
  onTestFinished(async () => {
    await db.supportTicket.deleteMany({ where: { accountId: customer.accountId } });
    await db.demoRequest.deleteMany({ where: { email: customer.email } });
  });
  const now = Date.now();
  const earlier = new Date('2018-01-01T00:00:00Z');
  const later = new Date(now + 86400000);
  const toggle = (key: string, open: boolean) =>
    request(app).put('/api/ops/switches/' + key).set(owner.h).send({ open }).expect(200);
  const get = (who: typeof owner, kind: string) => request(app).get(path).set(who.h).query({ kind });
  const lead = { company: 'Pilot Co', name: 'PRIVATE', apps: ['accounting', 'payroll', 'SECRET'], message: 'Can we migrate opening balances and outstanding invoices from Tally? SECRET', note: 'PRIVATE staff note', sourceDetail: { kind: 'enquiry' }, email: customer.email, followUpAt: earlier };
  const own = await db.demoRequest.create({ data: { ...lead, assignedToUserId: sales.userId } });
  await db.demoRequest.createMany({ data: [
    { ...lead, status: 'NOT_A_FIT' }, { ...lead, demoAt: later }, { ...lead, followUpAt: later },
    { ...lead, quoteId: 'quote-' + own.id }, { ...lead, provisioningAt: earlier }, { ...lead, assignedToUserId: owner.userId },
  ] });
  const ticket = { accountId: customer.accountId, orgId: customer.orgId, openedByUserId: customer.userId, subject: 'SECRET ticket', app: 'people' };
  const message = { authorUserId: customer.userId, body: 'SECRET cannot log in', createdAt: earlier };
  const active = await db.supportTicket.create({ data: { ...ticket, priority: 'URGENT', assignedOperatorId: support.userId, messages: { create: [
    message, { authorUserId: support.userId, fromStaff: true, internal: true, body: 'SECRET payment' },
  ] } } });
  const waiting = await db.supportTicket.create({ data: { ...ticket, assignedOperatorId: support.userId, status: 'WAITING', priority: 'URGENT', followUpAt: earlier, followUpAction: 'CHECK_CLIENT' } });
  const excluded = [];
  for (const fields of [{ status: 'CLOSED' }, { status: 'WAITING' }, { assignedOperatorId: owner.userId }, { followUpAt: later }]) {
    excluded.push(await db.supportTicket.create({ data: { ...ticket, ...fields, messages: { create: message } } }));
  }
  excluded.push(await db.supportTicket.create({ data: { ...ticket, messages: { create: { ...message, fromStaff: true } } } }));
  await toggle('opsCopilots', false);
  await get(owner, 'sales').expect(403);
  await toggle('opsCopilots', true);
  await toggle('aiWorkspace', true);
  await get(sales, 'support').expect(403);
  await get(support, 'sales').expect(403);
  await get(owner, 'finance').expect(400);
  await request(app).get(path).set(at(customer)).query({ kind: 'sales' }).expect(403);
  const leads = await get(sales, 'sales').expect(200);
  expect(leads.body.items).toContainEqual(expect.objectContaining({ id: own.id, mine: true, products: 'CLOR Books and Payroll', nextStep: 'Check which Tally records and dates need to be migrated' }));
  expect(leads.body.items.filter((r: any) => r.title === lead.company)).toHaveLength(1);
  expect(leads.text).not.toMatch(/PRIVATE|SECRET|@/);
  expect((await get(owner, 'sales')).text).not.toContain(own.id);
  const preview = (await request(app).post('/api/ops/assistants/preview').set(sales.h)
    .send({ kind: 'sales', id: own.id, updatedAt: own.updatedAt }).expect(200)).body;
  expect(preview.text).toContain('CLOR Books and Payroll');
  expect(preview.text).toContain('check the outstanding invoices separately');
  expect(preview.text).not.toMatch(/demo/i);
  expect(preview.text).not.toMatch(/PRIVATE|SECRET|@|₹/);
  const scheduled = { reviewedAt: own.updatedAt, assignedToUserId: sales.userId, followUpAt: later };
  const schedule = () => request(app).patch('/api/ops/demo-requests/' + own.id).set(sales.h).send(scheduled);
  await schedule().expect(200);
  await schedule().expect(409);
  await request(app).post('/api/ops/assistants/' + preview.id + '/review').set(sales.h).send({ decision: 'COPY', text: preview.text }).expect(409);
  expect((await get(sales, 'sales')).text).not.toContain(own.id);
  const tickets = await get(support, 'support').expect(200);
  expect(tickets.text).not.toMatch(/SECRET|@/);
  for (const item of excluded) expect(tickets.text).not.toContain(item.id);
  const find = (res: request.Response, id = active.id) => res.body.items.find((r: any) => r.id === id);
  expect(find(tickets)).toMatchObject({ awaitingReply: true, canDraft: false });
  expect(find(tickets, waiting.id)).toMatchObject({ task: 'CHECK_CLIENT', canDraft: false });
  const consent = '/api/ops/accounts/' + customer.accountId + '/companies/' + customer.orgId + '/support-drafts';
  const enabled = await request(app).put(consent).set(owner.h).send({ enabled: true, consentVerified: true, consentReference: 'T-1234', dailyLimit: 5, ticketDailyLimit: 1, revision: null }).expect(200);
  expect(find(await get(support, 'support')).canDraft).toBe(true);
  const url = '/api/ops/tickets/' + active.id;
  const draft = () => request(app).post(url + '/ai-draft').set(support.h).send({ reviewedAt: active.updatedAt });
  await request(app).put(consent).set(owner.h).send({ enabled: false, dailyLimit: 5, ticketDailyLimit: 1, revision: enabled.body.revision }).expect(200);
  expect(find(await get(support, 'support')).canDraft).toBe(false);
  await draft().expect(403);
  const plan = () => request(app).put(url + '/follow-up').set(support.h).send({
    action: 'schedule', reviewedAt: active.updatedAt, assignedOperatorId: support.userId, task: 'REPLY', dueAt: later,
  });
  await plan().expect(200);
  await plan().expect(409);
  expect(find(await get(support, 'support'))).toBeUndefined();
  expect(await db.supportMessage.count({ where: { ticketId: active.id } })).toBe(2);
}, 120000);
