import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

/**
 * CLOR's invoices to customers (roadmap item 8) and the CLOR Books connector
 * (item 10): drafts, issuing with the year's series, the UPI QR and bank
 * details on an issued invoice, Mark paid moving the subscription on,
 * cancelling, what a customer sees, and a draft raised once in CLOR's own
 * Books company.
 */
const { buildApp } = await import('../app.js');
const { codeAt, stepNow } = await import('../services/totp.js');
const { clearOfStepEdge } = await import('./totpTiming.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { prisma } = await import('../utils/prisma.js');
const { outsideTenant, runInTenant } = await import('../utils/tenantScope.js');
const { setSubscription, getSubscription } = await import('../services/subscriptions.js');
const { clearProviderCache } = await import('../billing/providers.js');
const { istDate } = await import('../utils/istDate.js');
const { collectedInvoiceRows } = await import('../billing/invoices.js');
const { financialYear } = await import('../billing/invoicing.js');

const app = buildApp().listen(0, '127.0.0.1');
const db = <T>(fn: () => Promise<T>) => outsideTenant('test: invoices', fn);
const reset = async () => {
  await db(() => platformPrisma.billingInvoice.deleteMany({}));
  await db(() => platformPrisma.platformSetting.deleteMany({ where: { key: { in: ['billing.invoicing', 'billing.gst'] } } }));
  await db(() => platformPrisma.paymentProvider.deleteMany({}));
  await db(() => platformPrisma.paymentEvent.deleteMany({ where: { gateway: 'manual' } }));
  clearProviderCache();
};
beforeAll(reset);
afterAll(async () => {
  await reset();
  await new Promise((done) => app.close(done));
});
afterEach(() => {
  delete process.env.CLOR_OPERATOR_USER_IDS;
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const bearer = (c: Ctx) => ({ Authorization: `Bearer ${c.token}` });

async function company(name = `Inv Co ${rnd()}`): Promise<Ctx> {
  const email = `invoices.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: name, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as { userId: string };
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, userId: claims.userId };
}
const accountOf = async (c: Ctx) => (await db(() => platformPrisma.org.findUniqueOrThrow({ where: { id: c.orgId }, select: { accountId: true } }))).accountId!;
async function operator() {
  const op = await company();
  const sec = (p: string, b: unknown = {}) => request(app).post(`/api/orgs/${op.orgId}/security${p}`).set(at(op)).send(b as any);
  const { secret } = (await sec('/two-factor/setup', { password: 'Passw0rd!23' }).expect(200)).body;
  await clearOfStepEdge();
  await sec('/two-factor/enable', { code: codeAt(secret, stepNow() - 1) }).expect(200);
  process.env.CLOR_OPERATOR_USER_IDS = op.userId;
  const stepUp = (await request(app).post('/api/ops/step-up').set(bearer(op)).send({ code: codeAt(secret, stepNow()) }).expect(200)).body.token as string;
  return { op, h: { ...bearer(op), 'x-step-up': stepUp } };
}
const manual = (h: Record<string, string>) =>
  request(app)
    .put('/api/ops/payments/providers/manual')
    .set(h)
    .send({ enabled: true, manual: { upiId: 'clor@okaxis', payeeName: 'CLOR Applications', bank: { accountName: 'CLOR Applications Pvt Ltd', accountNumber: '50200012345678', ifsc: 'HDFC0001234', bankName: 'HDFC Bank' } } })
    .expect(200);
const LINES = [{ description: 'CLOR People, 25 users', appCode: 'people', quantity: 25, unitAmount: 9900 }];
const fy = financialYear(new Date());

describe('invoices to customers', () => {
  it('are for operators; changes need a fresh authenticator code', async () => {
    const c = await company();
    expect((await request(app).get('/api/ops/invoices').set(bearer(c)).expect(403)).body.code).toBe('OPERATOR_ONLY');
    const { op } = await operator();
    await request(app).get('/api/ops/invoices').set(bearer(op)).expect(200);
    expect((await request(app).post('/api/ops/invoices').set(bearer(op)).send({ accountId: 'x', lines: LINES }).expect(403)).body.code).toBe('STEP_UP_REQUIRED');
  });

  it('keeps old unpaid and held invoices visible across tied dates, without drafts or other accounts', async () => {
    const { h, op } = await operator();
    const cust = await company();
    const accountId = await accountOf(cust);
    const other = await accountOf(op);
    const createdAt = new Date('2026-01-10T00:00:00Z');
    const newer = { accountId, createdAt, issueDate: createdAt, status: 'PAID', total: 1000 };
    const older = { ...newer, status: 'ISSUED', issueDate: new Date('2025-01-01'), dueDate: new Date('2025-02-01') };
    const held = randomUUID();
    const foreign = randomUUID();
    const draft = randomUUID();
    await db(() => platformPrisma.billingInvoice.createMany({ data: [
      ...Array.from({ length: 101 }, () => newer),
      { ...older, total: 5500 }, { ...older, id: held, paymentReviewId: 'private-check' },
      { ...newer, id: draft, status: 'DRAFT', issueDate: null },
      { ...older, accountId: other, id: foreign, total: 99000 },
    ] }));
    const history = (after?: string) => request(app).get('/api/billing/invoices').set(at(cust)).query({ after });
    const first = (await history().expect(200)).body;
    expect(first.invoices).toHaveLength(100);
    expect(first.next).toBe(first.invoices[99].id);
    const last = (await history(first.next).expect(200)).body;
    expect(last.next).toBeNull();
    const rows = [...first.invoices, ...last.invoices];
    expect(new Set(rows.map(i => i.id)).size).toBe(103);
    expect(rows.find(i => i.id === held)).toMatchObject({ checkingPayment: true, overdue: false });
    expect(JSON.stringify(rows)).not.toContain('private-check');
    for (const id of [foreign, draft]) {
      expect(rows.some(i => i.id === id)).toBe(false);
      await history(id).expect(400);
    }
    const staffList = async (query = {}) => (await request(app).get('/api/ops/invoices').set(h).query({ accountId, ...query }).expect(200)).body;
    const page = await staffList();
    expect(page.balance).toEqual({ amount: 5500, count: 1, overdue: 1, paymentStarted: 0, underReview: 1 });
    expect(page.hasMore).toBe(true);
    const next = (row: { id: string; createdAt: string }) => staffList({ beforeId: row.id, before: row.createdAt });
    const second = await next(page.invoices.at(-1));
    const third = await next(second.invoices.at(-1));
    expect(new Set([...page.invoices, ...second.invoices, ...third.invoices].map(i => i.id)).size).toBe(104);
    expect((await staffList({ status: 'REVIEW' })).invoices.map((i: any) => i.id)).toEqual([held]);
    expect((await staffList({ status: 'UNPAID' })).invoices).toMatchObject([{ total: 5500 }]);
  });

  it('start from the subscription’s apps and the customer’s head office', async () => {
    const { h } = await operator();
    const cust = await company('Kaveri Traders');
    const accountId = await accountOf(cust);
    await db(() => setSubscription(accountId, { apps: [{ appCode: 'people', seats: 25, unitAmount: 9900 }] } as any));
    const s = await request(app).get(`/api/ops/invoices/start?accountId=${accountId}`).set(h).expect(200);
    expect(s.body.buyer.name).toBe('Kaveri Traders');
    expect(s.body.buyer.stateCode).toBe('29');
    expect(s.body.lines).toEqual([expect.objectContaining({ appCode: 'people', quantity: 25, unitAmount: 9900, amount: 247500 })]);
  });

  it('draft, issue with the year’s number and a UPI QR carrying the amount, then Mark paid moves the subscription on', async () => {
    const { op, h } = await operator();
    await manual(h);
    const cust = await company();
    const accountId = await accountOf(cust);
    await db(() => setSubscription(accountId, { apps: [{ appCode: 'people', seats: 25, unitAmount: 9900 }], trialDays: 14 } as any));

    const bad = await request(app).post('/api/ops/invoices').set(h).send({ accountId, lines: [{ description: '', quantity: 0, unitAmount: 100 }] }).expect(400);
    expect(bad.body.problems).toEqual(expect.arrayContaining(['Line 1: say what it is for.', 'Line 1: the quantity is a whole number from 1.']));

    const d = await request(app).post('/api/ops/invoices').set(h).send({ accountId, lines: LINES, months: 1 }).expect(201);
    expect(d.body).toMatchObject({ status: 'DRAFT', number: null, subtotal: 247500, taxTotal: 0, total: 247500 });
    expect(d.body.tax.charged).toBe(false);
    /* A customer never sees a draft. */
    expect((await request(app).get('/api/billing/invoices').set(at(cust)).expect(200)).body.invoices).toEqual([]);

    const changed = await request(app).patch(`/api/ops/invoices/${d.body.id}`).set(h).send({ lines: [{ ...LINES[0], quantity: 20 }] }).expect(200);
    expect(changed.body.total).toBe(198000);

    const i = await request(app).post(`/api/ops/invoices/${d.body.id}/issue`).set(h).expect(200);
    expect(i.body).toMatchObject({ status: 'ISSUED', number: `CLOR/${fy}/0001`, total: 198000 });
    expect(i.body.payTo.upiLink).toContain('am=1980.00');
    expect(i.body.payTo.upiLink).toContain(encodeURIComponent(`CLOR/${fy}/0001`));
    expect(i.body.payTo.qr).toMatch(/^data:image\/png;base64,/);
    expect(i.body.payTo.bank.accountNumber).toBe('50200012345678');
    await request(app).patch(`/api/ops/invoices/${d.body.id}`).set(h).send({ note: 'x' }).expect(409);

    /* The customer sees it, with how to pay. */
    const mine = await request(app).get(`/api/billing/invoices/${d.body.id}`).set(at(cust)).expect(200);
    expect(mine.body).toMatchObject({ number: `CLOR/${fy}/0001`, status: 'ISSUED' });
    expect(mine.body.payTo.upiId).toBe('clor@okaxis');
    expect(mine.body.issuedByUserId).toBeUndefined();
    /* Another customer does not. */
    const other = await company();
    await request(app).get(`/api/billing/invoices/${d.body.id}`).set(at(other)).expect(404);

    /* Short of the invoice: refused unless the request says CLOR agreed to take less; nothing moves. */
    const short = await request(app).post(`/api/ops/invoices/${d.body.id}/mark-paid`).set(h).send({ reference: 'UTR123456789012', paidOn: new Date().toISOString().slice(0, 10), amount: 150000 }).expect(409);
    expect(short.body.error).toContain('₹480.00 short');
    expect((await request(app).get(`/api/billing/invoices/${d.body.id}`).set(at(cust)).expect(200)).body.status).toBe('ISSUED');

    const mark = (amount: number, note?: string) => request(app).post(`/api/ops/invoices/${d.body.id}/mark-paid`).set(h)
      .send({ reference: 'UTR123456789012', paidOn: new Date().toISOString().slice(0, 10), amount, tdsDeducted: 1000, acceptShort: true, note });
    await mark(198000).expect(409);
    await mark(149000).expect(400);
    const pending = await mark(149000, 'Service credit agreed with the customer').expect(202);
    expect(pending.body).toMatchObject({ status: 'ISSUED', checkingPayment: true });
    const decision = (headers: Record<string, string>, action: string, version: number) =>
      request(app).post(`/api/ops/payments/events/${pending.body.reviewId}/review`).set(headers).send({ action, version, note: 'Reviewed the credit agreement' });
    await decision(h, 'APPROVE', 0).expect(403);
    const otherOp = await operator();
    process.env.CLOR_OPERATOR_USER_IDS = [op.userId, otherOp.op.userId].join(',');
    await decision(otherOp.h, 'RETURN', 0).expect(200);
    await decision(otherOp.h, 'APPROVE', 0).expect(409);
    await mark(149000, 'Another attempt to settle').expect(409);
    expect((await request(app).get(`/api/billing/invoices/${d.body.id}`).set(at(cust))).body).toMatchObject({ status: 'ISSUED', checkingPayment: true, payTo: null });
    await decision(h, 'ADJUST', 1).expect(200);
    await decision(otherOp.h, 'APPROVE', 2).expect(200);
    await decision(otherOp.h, 'APPROVE', 2).expect(409);
    const p = await request(app).get(`/api/ops/invoices/${d.body.id}`).set(h).expect(200);
    expect(p.body).toMatchObject({ status: 'PAID', paidAmount: 149000, tdsDeducted: 1000, paymentReference: 'UTR123456789012' });
    const history = (await request(app).get('/api/billing/invoices').set(at(cust)).expect(200)).body;
    expect(history.invoices[0]).toMatchObject({ total: 198000, paidAmount: 149000, tdsDeducted: 1000, creditApplied: 0 });
    expect((await getSubscription(accountId))?.status).toBe('active');
    expect((await getSubscription(accountId))?.currentPeriodEnd).toBeTruthy();
    await request(app).post(`/api/ops/invoices/${d.body.id}/mark-paid`).set(h).send({ reference: 'UTR999999999999', paidOn: new Date().toISOString().slice(0, 10) }).expect(409);
    await request(app).post(`/api/ops/invoices/${d.body.id}/void`).set(h).send({ reason: 'mistake' }).expect(409);
    expect((await request(app).get(`/api/billing/invoices/${d.body.id}`).set(at(cust)).expect(200)).body.payTo).toBeNull();

    const log = await db(() => platformPrisma.operatorAuditEvent.findMany({ where: { operatorUserId: op.userId, action: { startsWith: 'INVOICE_' } }, orderBy: { at: 'asc' } }));
    expect(log.map((e) => e.action)).toEqual(['INVOICE_DRAFTED', 'INVOICE_DRAFT_CHANGED', 'INVOICE_ISSUED', 'INVOICE_ADJUSTMENT_REQUESTED']);
    /* The shortfall CLOR agreed to is on the operator log. */
    expect((log.at(-1)?.detail as any)?.shortBy).toBe(48000);
  });

  it('keeps a single receipt and the date in India after competing payment confirmations', async () => {
    const { h } = await operator();
    const cust = await company();
    const accountId = await accountOf(cust);
    const path = '/api/ops/invoices';
    const { body: draft } = await request(app).post(path).set(h).send({ accountId, lines: LINES }).expect(201);
    const one = path + '/' + draft.id;
    await request(app).post(one + '/issue').set(h).send({ email: false }).expect(200);
    const paidOn = '2026-04-01';
    const submit = () => request(app).post(one + '/mark-paid').set(h).send({ reference: 'utr7654321000', paidOn });
    const results = await Promise.all([submit(), submit()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const events = await db(() => platformPrisma.paymentEvent.findMany({ where: { accountId } }));
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0].payload!)).toMatchObject({ paidOn });
    expect(events[0].normalized).toMatchObject({ invoice: { currency: 'INR', amountPaid: draft.total } });
    const ops = (await request(app).get(one).set(h).expect(200)).body;
    const pathForClient = '/api/billing/invoices/' + draft.id;
    const client = (await request(app).get(pathForClient).set(at(cust)).expect(200)).body;
    expect(ops.receipt).toBe('RCPT-' + ops.number);
    expect(client).toMatchObject({ receipt: ops.receipt, paidAmount: draft.total, creditApplied: 0 });
    expect(client).not.toHaveProperty('paidByUserId');
    await request(app).get(pathForClient).set(at(await company())).expect(404);
  });

  it('includes receipts from midnight IST through the last millisecond of the day', async () => {
    const cust = await company();
    const accountId = await accountOf(cust);
    const start = new Date('2025-02-01T00:00:00+05:30');
    const end = new Date('2025-02-02T00:00:00+05:30');
    const times = [+start - 1, +start, +start + 1, +end - 1, +end];
    await db(() => platformPrisma.billingInvoice.createMany({ data: times.map((ms, i) => ({
      accountId, status: 'PAID', paidAt: new Date(ms), paidAmount: 1200 + i, total: 1500,
    })) }));
    try {
      const rows = await db(() => collectedInvoiceRows(start, end));
      expect(rows.map(r => r.paidAmount).sort()).toEqual([1201, 1202, 1203]);
    } finally {
      await db(() => platformPrisma.billingInvoice.deleteMany({ where: { accountId } }));
    }
  });

  it('grants credits once and settles at most one competing subscription invoice', async () => {
    const { op, h } = await operator();
    const cust = await company();
    const accountId = await accountOf(cust);
    await db(() => setSubscription(accountId, { apps: [{ appCode: 'people', seats: 25, unitAmount: 9900 }], trialDays: 14 } as any));
    const path = '/api/ops/credits/' + accountId;
    const grant = { id: randomUUID(), kind: 'GRANT', amount: 247500, reason: 'Agreed subscription credit' };
    await request(app).get(path).set(bearer(cust)).expect(403);
    await request(app).post(path).set(bearer(op)).send(grant).expect(403);
    expect((await request(app).post(path).set(h).send(grant).expect(201)).body.balance).toBe(247500);
    expect((await request(app).post(path).set(h).send(grant).expect(200)).body.entries).toHaveLength(1);
    await request(app).post(path).set(h).send({ ...grant, amount: 100 }).expect(409);
    await request(app).post(path).set(h).send({ ...grant, id: randomUUID(), kind: 'REMOVE', amount: 247501 }).expect(409);

    const draft = () => request(app).post('/api/ops/invoices').set(h)
      .send({ accountId, lines: LINES, periodStart: '2027-01-01', periodEnd: '2027-01-31' }).expect(201);
    const first = (await draft()).body;
    const second = (await draft()).body;
    expect(first.creditBalance).toBe(247500);
    const spend = (id: string, creditTotal: number) => request(app).post('/api/ops/invoices/' + id + '/issue').set(h).send({ creditTotal });
    await spend(first.id, 247499).expect(409);
    const replies = await Promise.all([spend(first.id, 247500), spend(second.id, 247500)]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
    const settled = replies.find(({ status }) => status === 200)!.body;
    expect(settled).toMatchObject({ status: 'PAID', paidAmount: 247500, payTo: null, payLinkId: null, emailed: false });
    expect(settled.creditApplied).toBe(247500);
    const history = (await request(app).get('/api/billing/invoices').set(at(cust)).expect(200)).body;
    expect(history.invoices.find((i: any) => i.id === settled.id)).toMatchObject({ paidAmount: 247500, creditApplied: 247500 });
    const client = (await request(app).get('/api/billing/invoices/' + settled.id).set(at(cust)).expect(200)).body;
    expect(client).toMatchObject({ creditApplied: 247500, receipt: settled.receipt, paymentReference: null });
    const credit = (await request(app).get(path).set(h).expect(200)).body;
    expect(credit.balance).toBe(0);
    expect(credit.entries).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'INVOICE', amount: -247500, invoiceId: settled.id })]));
    expect(credit.entries).toHaveLength(2);
    expect(await db(() => platformPrisma.paymentEvent.count({ where: { gateway: 'credits', accountId } }))).toBe(1);
    expect((await getSubscription(accountId))?.status).toBe('active');

    const yesterday = new Date(Date.now() - 86_400_000);
    const month = istDate(yesterday).slice(0, 7);
    const home = async () => (await request(app).get('/api/ops/home').set(h).expect(200)).body.yesterday;
    const monthly = async () => (await request(app).get('/api/ops/insights').set(h).expect(200)).body.months.find((row: { month: string }) => row.month === month).collected;
    const [beforeHome, beforeMonth] = await Promise.all([home(), monthly()]);
    await db(() => platformPrisma.billingInvoice.update({ where: { id: settled.id }, data: { paidAt: yesterday } }));
    await db(() => platformPrisma.billingInvoice.create({ data: { accountId, status: 'PAID', paidAt: yesterday, paidAmount: 1200, total: 1500 } }));
    const [afterHome, afterMonth] = await Promise.all([home(), monthly()]);
    expect(afterHome.collected - beforeHome.collected).toBe(1200);
    expect(afterHome.invoicesPaid - beforeHome.invoicesPaid).toBe(1);
    expect(afterMonth - beforeMonth).toBe(1200);
  }, 60_000);

  it('numbers run on without a gap: a discarded draft takes none, a cancelled invoice keeps its own', async () => {
    const { h } = await operator();
    const accountId = await accountOf(await company());
    const draft = () => request(app).post('/api/ops/invoices').set(h).send({ accountId, lines: LINES }).expect(201);
    const gone = await draft();
    await request(app).delete(`/api/ops/invoices/${gone.body.id}`).set(h).expect(200);
    const a = await draft();
    const ia = await request(app).post(`/api/ops/invoices/${a.body.id}/issue`).set(h).expect(200);
    await request(app).delete(`/api/ops/invoices/${a.body.id}`).set(h).expect(409);
    const v = await request(app).post(`/api/ops/invoices/${a.body.id}/void`).set(h).send({ reason: 'Wrong number of users' }).expect(200);
    expect(v.body.status).toBe('VOID');
    const b = await draft();
    const ib = await request(app).post(`/api/ops/invoices/${b.body.id}/issue`).set(h).expect(200);
    const n = (s: string) => Number(s.split('/').pop());
    expect(n(ib.body.number)).toBe(n(ia.body.number) + 1);
    const list = await request(app).get('/api/ops/invoices?status=VOID').set(h).expect(200);
    expect(list.body.invoices.map((r: any) => r.id)).toContain(a.body.id);
  });

  it('settings set the prefix, the next number and when payment is due; GST shows once CLOR is registered', async () => {
    const { h } = await operator();
    await request(app).put('/api/ops/invoicing').set(h).send({ prefix: 'CL-1', nextNumber: 1 }).expect(400);
    await request(app).put('/api/ops/invoicing').set(h).send({ prefix: 'CLR', nextNumber: 41, dueDays: 7, address: 'Bengaluru 560001' }).expect(200);
    const s = await request(app).get('/api/ops/invoicing').set(h).expect(200);
    expect(s.body).toMatchObject({ prefix: 'CLR', dueDays: 7, nextNumber: `CLR/${fy}/0041` });
    await request(app)
      .put('/api/ops/settings/tax')
      .set(h)
      .send({ registered: true, gstin: '29AABCU9603R1ZJ', legalName: 'Clor Applications Pvt Ltd', state: 'Karnataka', sac: '998314', ratePercent: 18 })
      .expect(200);
    const cust = await company();
    const accountId = await accountOf(cust);
    const d = await request(app)
      .post('/api/ops/invoices')
      .set(h)
      .send({ accountId, lines: [{ description: 'CLOR Books', quantity: 1, unitAmount: 100000 }], periodStart: '2026-11-01', periodEnd: '2026-11-30' })
      .expect(201);
    expect(d.body.tax).toMatchObject({ kind: 'CGST_SGST', cgst: 9000, sgst: 9000 });
    const i = await request(app).post(`/api/ops/invoices/${d.body.id}/issue`).set(h).expect(200);
    expect(i.body).toMatchObject({ number: `CLR/${fy}/0041`, total: 118000 });
    /* The customer's list carries the taxable value, the GST and the period, for its own columns. */
    const listed = (await request(app).get('/api/billing/invoices').set(at(cust)).expect(200)).body.invoices;
    expect(listed[0]).toMatchObject({ id: d.body.id, subtotal: 100000, taxTotal: 18000, total: 118000, periodStart: '2026-11-01', periodEnd: '2026-11-30' });
    expect(i.body.seller).toMatchObject({ gstin: '29AABCU9603R1ZJ', sac: '998314', address: 'Bengaluru 560001' });
    expect(new Date(i.body.dueDate).getTime() - new Date(i.body.issueDate).getTime()).toBe(7 * 86400000);
    await request(app).put('/api/ops/invoicing').set(h).send({ nextNumber: 41 }).expect(400);
  });
});

describe('the CLOR Books connector', () => {
  it('is off until a company is chosen; then sends each invoice once, as a Books draft with the same number', async () => {
    const { h } = await operator();
    const clor = await company('Clor Applications');
    const clorAccount = await accountOf(clor);
    const accountId = await accountOf(await company('Godavari Foods'));
    const d = await request(app).post('/api/ops/invoices').set(h).send({ accountId, lines: LINES }).expect(201);
    const i = await request(app).post(`/api/ops/invoices/${d.body.id}/issue`).set(h).expect(200);
    expect(i.body.books).toBeNull();
    expect((await request(app).post(`/api/ops/invoices/${d.body.id}/books`).set(h).expect(409)).body.error).toMatch(/connector is off/);

    await request(app).put('/api/ops/invoicing/books').set(h).send({ enabled: true }).expect(400);
    const choices = await request(app).get('/api/ops/invoicing/books/choices?q=Clor Applications').set(h).expect(200);
    const mine = choices.body.accounts.find((a: any) => a.id === clorAccount);
    expect(mine.companies[0].branches[0].id).toBe(clor.branchId);
    await request(app).put('/api/ops/invoicing/books').set(h).send({ enabled: true, accountId: clorAccount, orgId: clor.orgId, branchId: clor.branchId }).expect(200);
    const t = await request(app).post('/api/ops/invoicing/books/test').set(h).expect(200);
    expect(t.body.ok).toBe(true);
    expect(t.body.message).toMatch(/holds 0 invoices/);

    const s1 = await request(app).post(`/api/ops/invoices/${d.body.id}/books`).set(h).expect(200);
    expect(s1.body.booksStatus).toBe('SENT');
    const s2 = await request(app).post(`/api/ops/invoices/${d.body.id}/books`).set(h).expect(200);
    expect(s2.body.booksInvoiceId).toBe(s1.body.booksInvoiceId);
    const inBooks = await runInTenant(clor.orgId, () => prisma.invoice.findMany({ where: { orgId: clor.orgId, sourceSystem: 'clor-billing' } }));
    expect(inBooks).toHaveLength(1);
    expect(inBooks[0]).toMatchObject({ number: i.body.number, status: 'Draft', customerName: 'Godavari Foods' });
    expect(Number(inBooks[0].total)).toBe(i.body.total / 100);
    expect(Number(inBooks[0].gstTotal)).toBe(i.body.taxTotal / 100);
    const party = await runInTenant(clor.orgId, () => prisma.party.findFirst({ where: { orgId: clor.orgId, name: 'Godavari Foods' } }));
    expect(party?.partyType).toBe('CUSTOMER');

    /* Sent by itself on issue, once switched on. */
    await request(app).put('/api/ops/invoicing/books').set(h).send({ autoSend: true }).expect(200);
    const d2 = await request(app).post('/api/ops/invoices').set(h).send({ accountId, lines: LINES }).expect(201);
    const i2 = await request(app).post(`/api/ops/invoices/${d2.body.id}/issue`).set(h).expect(200);
    expect(i2.body.books.ok).toBe(true);
    expect(i2.body.booksStatus).toBe('SENT');
    expect(await runInTenant(clor.orgId, () => prisma.party.count({ where: { orgId: clor.orgId, name: 'Godavari Foods' } }))).toBe(1);
  });
});
