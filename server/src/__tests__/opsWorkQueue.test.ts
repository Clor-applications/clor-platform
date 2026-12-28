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

it('agrees with invoice balances just after a due time and signals payment checks without disclosing links', async () => {
  const { workQueue, workFilters } = await import('../services/ops/workQueue.js');
  const { invoiceBalances } = await import('../billing/invoiceBalance.js');
  const { accountId } = await company('deadlines');
  const bill = await staff('BILLING');
  const now = new Date('2030-06-01T06:00:00.000Z');
  const q = 'invoice-' + rnd() + '-';
  const earlier = new Date(+now - 1);
  const entry = { accountId, total: 1000, status: 'ISSUED', dueDate: earlier };
  const started = await db.billingInvoice.create({ data: { ...entry, number: q + rnd(), payLinkId: 'private-' + rnd() } });
  await db.billingInvoice.createMany({ data: [
    { ...entry, number: q + rnd(), dueDate: now },
    { ...entry, number: q + rnd(), dueDate: new Date(+now + 1) },
    { ...entry, number: q + rnd(), paymentReviewId: 'held-' + rnd() },
    { ...entry, number: q + rnd(), status: 'PAID' },
  ] });
  const [balance] = await invoiceBalances([accountId], now);
  expect(balance).toMatchObject({ count: 3, overdue: 1, paymentStarted: 1, underReview: 1 });
  const queue = await workQueue(workFilters.parse({ q, kind: 'invoice', report: 'summary' }), bill.userId, 'BILLING', now);
  expect(queue.counts).toMatchObject({ due: 3, overdue: balance.overdue });
  expect(queue.workload?.overdue).toEqual({ billing: 1 });
  expect(queue.items[0]).toMatchObject({ id: started.id, paymentStarted: true, timing: 'overdue' });
  expect(queue.items.slice(1).map(i => i.timing)).toEqual(['today', 'today']);
  expect(JSON.stringify(queue)).not.toContain('private-');
});

it('only lets one support operator take a ticket and removes solved work', async () => {
  const c = await company('claim');
  const one = await staff('SUPPORT'), two = await staff('SUPPORT');
  const ticket = await db.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'New branch' } });
  const url = '/api/ops/tickets/' + ticket.id;
  const work = async (op: typeof one, extra = {}) =>
    (await request(app).get('/api/ops/my-work').set(op.h).query({ accountId: c.accountId, view: 'unassigned', ...extra }).expect(200)).body;
  const lookup = { claimKind: 'ticket', claimId: ticket.id };
  const first = await work(one);
  expect(first).not.toHaveProperty('assignment');
  const reviewedAt = first.items[0].updatedAt;
  const results = await Promise.all([one, two].map(op => request(app).patch(url).set(op.h).send({ assignedOperatorId: op.userId, reviewedAt })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const [owner, other] = results[0].status === 200 ? [one, two] : [two, one];
  expect(await work(owner, lookup)).toMatchObject({ items: [], total: 0, assignment: { id: ticket.id, mine: true } });
  const teammate = await work(other, lookup);
  expect(teammate.assignment).toMatchObject({ id: ticket.id, kind: 'ticket', mine: false, owner: 'Owner', unassigned: false });
  expect(teammate.assignment).not.toHaveProperty('messages');
  expect((await work(other, { ...lookup, accountId: other.accountId })).assignment).toBeNull();
  expect((await work(other, { ...lookup, q: 'unrelated work' })).assignment).toBeNull();
  expect((await work(other, { ...lookup, report: 'awaiting', accountId: undefined, view: 'all' })).assignment).toMatchObject({ mine: false });
  for (const query of [{ claimKind: 'ticket' }, { claimId: ticket.id }, { ...lookup, claimKind: 'approval' }])
    await request(app).get('/api/ops/my-work').set(other.h).query(query).expect(400);
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: null }).expect(409);
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: other.userId, previousOwnerId: other.userId }).expect(409);
  await request(app).patch(url).set(other.h).send({ assignedOperatorId: other.userId, previousOwnerId: owner.userId }).expect(200);
  await request(app).patch(url).set(owner.h).send({ assignedOperatorId: owner.userId, previousOwnerId: other.userId }).expect(200);
  const mine = async () => (await request(app).get('/api/ops/my-work').query({ accountId: c.accountId, view: 'mine' }).set(owner.h).expect(200)).body;
  expect((await mine()).total).toBe(1);
  await request(app).patch(url).set(owner.h).send({ status: 'SOLVED' }).expect(200);
  expect((await mine()).total).toBe(0);
  for (const op of [owner, other]) expect(await work(op, { ...lookup, view: 'all' })).toMatchObject({ assignment: null, items: [], total: 0 });
});

it('requires a fresh look before taking a ticket after a new client reply', async () => {
  const c = await company('comment'), support = await staff('SUPPORT');
  const t = await db.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'Work location' } });
  const queue = async () => (await request(app).get('/api/ops/my-work').set(support.h).query({ accountId: c.accountId }).expect(200)).body.items[0];
  const claim = (reviewedAt: string) => request(app).patch('/api/ops/tickets/' + t.id).set(support.h)
    .send({ assignedOperatorId: support.userId, reviewedAt });
  const previous = await queue();
  await request(app).post('/api/support/tickets/' + t.id + '/reply').set(at(c)).send({ body: 'Please hold off on calling.' }).expect(200);
  await claim(previous.updatedAt).expect(409);
  const current = await queue();
  expect(current.unassigned).toBe(true);
  await claim(current.updatedAt).expect(200);
  expect((await queue()).mine).toBe(true);
});

it('explains first ownership from real events and opens the actions behind each overdue total', async ({ onTestFinished }) => {
  const client = await company('timings'), sales = await staff('SALES'), support = await staff('SUPPORT');
  const { accountId } = client;
  const q = 'measure-' + rnd();
  const url = '/api/ops/my-work';
  const query = async (report: string, extra = {}) =>
    (await request(app).get(url).set(support.h).query({ report, q, ...extra }).expect(200)).body;
  await request(app).get(url).set(at(client)).query({ report: 'summary' }).expect(403);
  for (const bad of [{ report: 'wrong' }, { report: 'summary', accountId }, { report: 'missing', view: 'mine' }]) {
    await request(app).get(url).set(support.h).query(bad).expect(400);
  }
  const createdAt = new Date(Date.now() - 3 * 86400000);
  const after = (seconds: number) => new Date(+createdAt + seconds * 1000);
  onTestFinished(async () => {
    await db.supportTicket.deleteMany({ where: { accountId } });
    await db.demoRequest.deleteMany({ where: { name: q } });
    await db.billingInvoice.deleteMany({ where: { accountId } });
  });
  const base = { accountId, openedByUserId: client.userId, subject: q, createdAt };
  const ticket = await db.supportTicket.create({ data: { ...base, assignedOperatorId: support.userId } });
  const waiting = await db.supportTicket.create({ data: base });
  const message = { authorUserId: support.userId, body: 'private text', fromStaff: true };
  await db.supportMessage.createMany({ data: [
    { ...message, ticketId: ticket.id, internal: true, createdAt: after(2) },
    { ...message, ticketId: ticket.id, createdAt: after(600) },
    { ...message, ticketId: waiting.id, internal: true, createdAt: after(30) },
  ] });
  const lead = { name: q, company: 'North Mill', apps: [], createdAt, followUpAt: after(60) };
  const demo = await db.demoRequest.create({ data: { ...lead, assignedToUserId: sales.userId } });
  const incomplete = await db.demoRequest.create({ data: { ...lead, assignedToUserId: support.userId } });
  const unowned = await db.demoRequest.create({ data: lead });
  const event = { action: 'DEMO_REQUEST_ASSIGNED', operatorUserId: sales.userId };
  await db.operatorAuditEvent.createMany({ data: [
    { ...event, at: after(120), detail: { demoRequestId: demo.id, from: null, to: sales.userId } },
    { ...event, at: after(800), detail: { demoRequestId: demo.id, from: sales.userId, to: support.userId } },
    { ...event, at: after(800), detail: { demoRequestId: incomplete.id, from: sales.userId, to: support.userId } },
  ] });
  const invoice = await db.billingInvoice.create({ data: { accountId, number: q, total: 5000, status: 'ISSUED', dueDate: after(30) } });
  const summary = await query('summary');
  expect(summary.workload).toMatchObject({ measured: 2, missing: 1, awaiting: 2, medianSeconds: 360,
    overdue: { billing: 1, sales: 1, support: 1, unowned: 1 } });
  expect(JSON.stringify(summary)).not.toContain('private text');
  for (const [group, ids] of Object.entries({ measured: [ticket.id, demo.id], missing: [incomplete.id],
    awaiting: [waiting.id, unowned.id], sales: [demo.id], support: [incomplete.id], billing: [invoice.id], unowned: [unowned.id] })) {
    const result = await query(group);
    expect(result.items.map((row: { id: string }) => row.id).sort()).toEqual(ids.sort());
    expect(result.total).toBe(ids.length);
    expect(result.workload.measured).toBe(2);
  }
  expect((await query('summary', { kind: 'invoice' })).workload.medianSeconds).toBeNull();
  expect((await query('summary', { q: 'absent-' + q })).workload).toMatchObject({ medianSeconds: null, overdue: {}, measured: 0 });
  await request(app).patch('/api/ops/tickets/' + waiting.id).set(support.h).send({ assignedOperatorId: support.userId }).expect(200);
  expect((await query('summary')).workload).toMatchObject({ measured: 3, awaiting: 1, medianSeconds: 600 });
  await db.operatorAuditEvent.create({ data: { ...event, action: 'DEMO_LEAD_CREATED', at: createdAt, detail: { demoRequestId: demo.id } } });
  expect((await query('summary', { kind: 'demo' })).workload.medianSeconds).toBe(0);
  expect((await request(app).get(url).query({ q }).set(support.h).expect(200)).body).not.toHaveProperty('workload');
});

it('routes work by current access without erasing assignments or counting handovers as first assignments', async () => {
  const c = await company('handover'), owner = await staff('SUPER_ADMIN'), member = await staff('SUPPORT'), next = await staff('SUPPORT');
  const accountId = c.accountId, q = 'handover-' + rnd();
  const entry = { accountId, openedByUserId: c.userId, subject: q, assignedOperatorId: member.userId };
  const ticket = await db.supportTicket.create({ data: { ...entry, status: 'WAITING' } });
  await db.supportTicket.create({ data: { ...entry, status: 'CLOSED' } });
  const followUpAt = new Date(Date.now() - 172800000);
  const demo = await db.demoRequest.create({ data: { accountId, company: q, name: q, apps: [], assignedToUserId: member.userId, followUpAt } });
  const url = '/api/ops/operators/' + member.userId;
  const change = (body: object) => request(app).patch(url).set(owner.h).send({ ...body, reason: 'Team change' }).expect(200);
  const queue = async (params = {}, actor = owner) =>
    (await request(app).get('/api/ops/my-work').set(actor.h).query({ view: 'handover', q, ...params }).expect(200)).body;
  expect((await queue()).total).toBe(0);
  await change({ role: 'SALES' });
  expect((await queue({}, member)).counts).toMatchObject({ all: 2, mine: 1, unassigned: 1, handover: 1 });
  expect((await queue({ view: 'unassigned' })).items).toMatchObject([{ id: ticket.id, needsHandover: true, waiting: true, unassigned: false }]);
  await change({ active: false });
  const report = await queue({ report: 'summary' });
  expect(report.total).toBe(2);
  expect(report.workload).toMatchObject({ awaiting: 0, missing: 2, overdue: { unowned: 1 } });
  expect((await queue({ report: 'unowned', view: 'all' })).items).toMatchObject([{ id: demo.id, needsHandover: true }]);
  await change({ active: true, role: 'SUPPORT' });
  expect((await queue()).total).toBe(0);
  await change({ role: 'READ_ONLY' });
  expect((await queue({}, member)).total).toBe(2);
  const take = (actor: typeof next) => request(app).patch('/api/ops/tickets/' + ticket.id).set(actor.h)
    .send({ previousOwnerId: member.userId, assignedOperatorId: actor.userId });
  await take(member).expect(403);
  await take(next).expect(200);
  await take(owner).expect(409);
  await change({ role: 'SUPPORT' });
  expect((await queue({ view: 'mine' }, next)).items).toMatchObject([{ id: ticket.id, waiting: true }]);
  await db.user.update({ where: { id: member.userId }, data: { isActive: false } });
  expect((await queue()).total).toBe(1);
  await db.user.update({ where: { id: member.userId }, data: { isActive: true } });
  await request(app).delete(url).set(owner.h).send({ reason: 'Staff departure' }).expect(200);
  const remaining = await queue();
  expect(remaining.items).toMatchObject([{ id: demo.id, needsHandover: true }]);
  expect(new Date(remaining.items[0].dueAt)).toEqual(followUpAt);
}, 60000);
