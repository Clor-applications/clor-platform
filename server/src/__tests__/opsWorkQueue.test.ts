import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { opsKit, at, rnd } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));

it('combines current work, scopes customer pages, and keeps approval decisions independent', async ({ onTestFinished }) => {
  const c = await company('work'), other = await company('outside');
  const accountId = c.accountId;
  const bill = await staff('BILLING'), support = await staff('SUPPORT');
  const queue = '/api/ops/my-work';
  await request(app).get(queue).set(at(c)).expect(403);
  await request(app).get(queue).set(support.h).query({ view: 'wrong' }).expect(400);
  await request(app).get(queue).set(support.h).query({ page: -1 }).expect(400);
  const query = async (params = {}, user = bill) => (await request(app).get(queue).set(user.h).query({ accountId, ...params }).expect(200)).body;
  const today = new Date(Math.floor((Date.now() + 19800000) / 86400000) * 86400000 - 19800000);
  const yesterday = new Date(+today - 1);
  onTestFinished(async () => {
    for (const id of [accountId, other.accountId]) await db.supportTicket.deleteMany({ where: { accountId: id } });
    await db.demoRequest.deleteMany({ where: { accountId } });
    await db.opsApproval.deleteMany({ where: { accountId } });
    await db.billingInvoice.deleteMany({ where: { accountId } });
  });
  const entry = { accountId, openedByUserId: c.userId, subject: 'Missing hours' };
  const ticket = await db.supportTicket.create({ data: { ...entry, priority: 'URGENT' } });
  await db.supportTicket.createMany({ data: [
    { ...entry, accountId: other.accountId, openedByUserId: other.userId },
    { ...entry, status: 'WAITING', assignedOperatorId: support.userId },
    { ...entry, status: 'CLOSED' },
  ] });
  await db.demoRequest.create({ data: { accountId, company: 'North Mill', name: 'Ravi', apps: [], assignedToUserId: bill.userId, followUpAt: today } });
  await db.billingInvoice.createMany({ data: [
    { accountId, number: 'Q-' + rnd(), status: 'ISSUED', dueDate: yesterday, total: 5500 },
    { accountId, status: 'PAID', dueDate: yesterday },
    { accountId, status: 'ISSUED', dueDate: yesterday, total: 7700, paymentReviewId: 'finance-' + rnd() },
  ] });
  const approval = { accountId, kind: 'DEAL', payload: {}, summary: 'Review monthly offer', reason: 'Renewal', requestedBy: support.userId, expiresAt: new Date(Date.now() + 3600000) };
  const review = await db.opsApproval.create({ data: approval });
  await db.opsApproval.createMany({ data: [{ ...approval, requestedBy: bill.userId }, { ...approval, expiresAt: yesterday }] });
  const result = await query();
  expect(result.counts).toMatchObject({ all: 5, mine: 1, unassigned: 1, waiting: 1 });
  expect(result.items[0]).toMatchObject({ id: ticket.id, urgent: true });
  expect(result.items.at(-1).waiting).toBe(true);
  expect((await query({ kind: 'approval' })).items.map((i: any) => i.id)).toEqual([review.id]);
  expect((await query({ kind: 'approval' }, support)).total).toBe(0);
  const single = await request(app).get('/api/ops/approvals').set(bill.h).query({ id: review.id }).expect(200);
  expect(single.body.approvals.map((i: any) => i.id)).toEqual([review.id]);
  expect((await query({ view: 'mine' })).items[0]).toMatchObject({ kind: 'demo', timing: 'today', mine: true });
  expect((await query({ q: 'north mill', view: 'due' })).total).toBe(1);
  const invoices = await query({ kind: 'invoice', view: 'due' });
  expect(invoices.total).toBe(1);
  expect(invoices.items[0]).toMatchObject({ timing: 'overdue', amount: 5500 });
  expect((await query({ q: '%' })).total).toBe(0);
  await db.supportTicket.createMany({ data: Array.from({ length: 6 }, () => entry) });
  const next = await query({ page: 1 });
  expect(next.items).toHaveLength(5);
  expect(next.total).toBe(11);
  expect(new Set([...(await query()).items, ...next.items].map(i => i.id)).size).toBe(10);
});

it('only lets one support operator take a ticket and removes solved work', async () => {
  const c = await company('claim');
  const one = await staff('SUPPORT'), two = await staff('SUPPORT');
  const ticket = await db.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'New branch' } });
  const url = '/api/ops/tickets/' + ticket.id;
  const results = await Promise.all([one, two].map(op => request(app).patch(url).set(op.h).send({ assignedOperatorId: op.userId })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const [owner, other] = results[0].status === 200 ? [one, two] : [two, one];
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: null }).expect(409);
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: other.userId, previousOwnerId: other.userId }).expect(409);
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: other.userId, previousOwnerId: owner.userId }).expect(200);
  await request(app).patch(url).set(owner.h).send({ assignedOperatorId: owner.userId, previousOwnerId: other.userId }).expect(200);
  const mine = async () => (await request(app).get('/api/ops/my-work').query({ accountId: c.accountId, view: 'mine' }).set(owner.h).expect(200)).body;
  expect((await mine()).total).toBe(1);
  await request(app).patch(url).set(owner.h).send({ status: 'SOLVED' }).expect(200);
  expect((await mine()).total).toBe(0);
});
