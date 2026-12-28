import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * Offers, custom plans and paid subscriptions on the operator console: Billing
 * makes them with a reason on the record; a deal sets the customer's apps,
 * units, period and price; an offer counts each customer once and stops at its
 * limit; the first invoice is drafted at the offer's price.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { suggestedLines } = await import('../billing/invoices.js');
const { opsKit, lastAudit, at } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});
const { company, staff } = opsKit(app);
const tag = () => Math.random().toString(36).slice(2, 7).toUpperCase();

describe('offers, custom plans and subscription deals', () => {
  it('finds an older active code behind 300 archived offers and counts matching states before paging', async ({ onTestFinished }) => {
    const reader = await staff('READ_ONLY');
    const prefix = 'O' + tag() + tag();
    const base = { name: 'Festival', kind: 'PERCENT', value: 10, planCodes: [], periods: [], createdByUserId: reader.userId };
    const now = new Date();
    const past = new Date(+now - 86400000);
    const future = new Date(+now + 86400000);
    const where = { code: { startsWith: prefix } };
    onTestFinished(async () => { await platformPrisma.offer.deleteMany({ where }); });
    await platformPrisma.offer.createMany({ data: [
      { ...base, code: prefix + 'OLD', createdAt: past, startsAt: past, name: 'Save 10%_today', redemptions: 1, maxRedemptions: 2 },
      { ...base, code: prefix + 'LAST', endsAt: future },
      { ...base, code: prefix + 'NEXT', startsAt: future },
      { ...base, code: prefix + 'STOP', pausedAt: now, endsAt: past },
      { ...base, code: prefix + 'END', startsAt: past, endsAt: past, redemptions: 2, maxRedemptions: 2 },
      { ...base, code: prefix + 'FULL', maxRedemptions: 1, redemptions: 1 },
      ...Array.from({ length: 300 }, (_, i) => ({ ...base, code: prefix + i, archivedAt: now, pausedAt: now, createdAt: now })),
    ] });
    const check = (tab: string, page = 0, q = prefix.toLowerCase()) =>
      request(app).get('/api/ops/offers').query({ tab, page, q }).set(reader.h);
    const first = (await check('active').expect(200)).body;
    expect(first.offers.map(o => o.code)).toEqual([prefix + 'LAST', prefix + 'OLD']);
    expect(first.counts).toEqual({ active: 2, scheduled: 1, paused: 1, ended: 1, 'used-up': 1, archived: 300 });
    expect(first.checkedAt).toBeTruthy();
    expect((await check('active', 0, '10%_today').expect(200)).body.offers.map(o => o.code)).toContain(prefix + 'OLD');
    expect((await check('active', 0, prefix + '%').expect(200)).body.offers).toHaveLength(0);
    for (const tab of ['scheduled', 'paused']) expect((await check(tab).expect(200)).body.offers.map(o => o.status)).toEqual([tab]);
    const over = (await check('over').expect(200)).body;
    const next = (await check('over', 1).expect(200)).body;
    expect(over.offers).toHaveLength(25);
    expect(new Set([...over.offers, ...next.offers].map(o => o.id)).size).toBe(50);
    expect((await check('over', 12).expect(200)).body.offers).toHaveLength(2);
    await check('active', -1).expect(400);
    await check('unknown').expect(400);
    await request(app).post('/api/ops/offers/' + first.offers[0].id + '/pause').set(reader.h).send({}).expect(403);
  });

  it('keeps a newer Billing decision when a colleague saves or archives from an old review', async () => {
    const fin = await staff('BILLING');
    const another = await staff('BILLING');
    const offer = (await request(app).post('/api/ops/offers').set(fin.h)
      .send({ code: 'S' + tag() + tag(), name: 'Original terms', kind: 'PERCENT', value: 10 }).expect(201)).body.offer;
    const path = '/api/ops/offers/' + offer.id;
    const reviewedAt = offer.updatedAt;
    const fresh = (await request(app).patch(path).set(another.h).send({ reviewedAt, value: 15 }).expect(200)).body.offer;
    await request(app).patch(path).set(fin.h).send({ reviewedAt, value: 30 }).expect(409);
    for (const step of ['archive', 'pause']) await request(app).post(path + '/' + step).set(fin.h).send({ reviewedAt }).expect(409);
    expect((await request(app).post(path + '/pause').set(fin.h).send({ reviewedAt: fresh.updatedAt }).expect(200)).body.offer)
      .toMatchObject({ status: 'paused', value: 15 });
    await request(app).post(path + '/resume').set(fin.h).send({ reviewedAt: fresh.updatedAt }).expect(409);
    await request(app).patch(path).set(fin.h).send({ reviewedAt: 'unknown', name: 'Invalid review' }).expect(400);
    const paused = await platformPrisma.offer.findUniqueOrThrow({ where: { id: offer.id } });
    const edits = await Promise.all([fin, another].map((person, i) => request(app).patch(path).set(person.h)
      .send({ reviewedAt: paused.updatedAt.toISOString(), value: 20 + i })));
    expect(edits.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await platformPrisma.offer.findUniqueOrThrow({ where: { id: offer.id } })).value)
      .toBe(edits.find(r => r.status === 200)?.body.offer.value);
  });

  it('pages past payments with identical timestamps without skipping or duplicating any', async ({ onTestFinished }) => {
    const reader = await staff('READ_ONLY');
    const prefix = 'cursor-' + reader.accountId;
    const receivedAt = new Date(Date.now() - 1000);
    const where = { gateway: 'test', eventId: { startsWith: prefix } };
    onTestFinished(async () => { await platformPrisma.paymentEvent.deleteMany({ where }); });
    await platformPrisma.paymentEvent.createMany({ data: Array.from({ length: 52 }, (_, i) => ({
      gateway: 'test', type: 'payment.captured', eventId: prefix + i, payload: '{}', status: 'FAILED',
      receivedAt: i ? receivedAt : new Date(Date.now() - 8 * 86_400_000), reference: prefix + i,
    })) });
    const page = (cursor = {}) => request(app).get('/api/ops/payments/events').query({ gateway: 'test', status: 'FAILED', window: 'week', ...cursor }).set(reader.h).expect(200);
    const first = (await page()).body;
    const second = (await page({ before: first.next, beforeId: first.nextId })).body;
    const refs = [...first.events, ...second.events].map(e => e.reference).filter(r => r?.startsWith(prefix));
    expect(refs).toHaveLength(51);
    expect(new Set(refs).size).toBe(51);
    expect(refs).not.toContain(prefix + '0');
  });

  it('binds direct subscription review to price, account and version and recovers a single draft after a lost reply', async () => {
    const fin = await staff('BILLING');
    const sup = await staff('SUPPORT');
    const a = await company('direct');
    const b = await company('other');
    const plan = (await request(app).post('/api/ops/custom-plans').set(fin.h).send({
      accountId: null, name: 'Direct plan', apps: ['people'], unit: 'USER', includedUnits: 5, monthlyPrice: 100000,
      monthlyExtra: 15000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false,
    }).expect(201)).body.plan;
    const path = (id = a.accountId) => '/api/ops/accounts/' + id + '/deal';
    const ask = { source: 'custom', ref: plan.id, period: 'MONTHLY', quantity: 5 };
    const preview = async () => (await request(app).post(path() + '/quote').set(fin.h).send(ask).expect(200)).body;
    const { deal, current, renewal, needsApproval } = await preview();
    const review = { accountId: a.accountId, deal, renewal, needsApproval, subscriptionUpdatedAt: current?.updatedAt ?? null };
    const startsOn = '2026-12-15';
    const body = { ...ask, review, startsOn, reason: 'Approved order', draftInvoice: true };
    const submit = (extra = {}) => request(app).post(path()).set(fin.h).send({ ...body, ...extra });
    await request(app).post(path(b.accountId)).set(fin.h).send(body).expect(409);
    await submit({ review: { ...review, deal: { ...deal, total: 1 } } }).expect(409);
    await submit({ review: { ...review, renewal: 1 } }).expect(409);
    await submit({ review: { ...review, needsApproval: true } }).expect(409);
    await submit({ review: { ...review, subscriptionUpdatedAt: undefined } }).expect(400);
    const pair = await Promise.all([submit(), submit()]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
    const invoiceId = pair.find(r => r.status === 200)!.body.invoiceId;
    expect(invoiceId).toBeTruthy();
    const check = (id = a.accountId) => request(app).get(path(id) + '/check').query({ startsOn });
    await check().set(sup.h).expect(403);
    await request(app).get(path() + '/check').query({ startsOn: '2026-02-31' }).set(fin.h).expect(400);
    expect((await check(b.accountId).set(fin.h).expect(200)).body.invoices).toEqual([]);
    const state = (await check().set(fin.h).expect(200)).body;
    expect(state.plan).toMatchObject({ status: 'active', planName: 'Direct plan', quantity: 5, periodAmount: 100000 });
    expect(state.invoices).toEqual([{ id: invoiceId, status: 'DRAFT', total: 100000, periodEnd: '2027-01-14' }]);
    expect(state.pending).toBeNull();
    expect((await request(app).get('/api/billing/invoices').set(at(a)).expect(200)).body.invoices).toEqual([]);
    await request(app).get('/api/billing/invoices/' + invoiceId).set(at(a)).expect(404);
    const fresh = await preview();
    await submit({ review: { ...review, subscriptionUpdatedAt: fresh.current.updatedAt } }).expect(409);
    expect(await platformPrisma.billingInvoice.count({ where: { accountId: a.accountId } })).toBe(1);
  });

  it('checks the reviewed version before asking and approves a fully discounted period without a zero invoice', async () => {
    const fin = await staff('BILLING');
    const approver = await staff('BILLING');
    const { accountId } = await company('covered');
    const path = '/api/ops/accounts/' + accountId + '/deal';
    const plan = (await request(app).post('/api/ops/custom-plans').set(fin.h).send({
      accountId, name: 'Pilot plan', apps: ['accounting'], unit: 'USER', includedUnits: 5,
      monthlyPrice: 100000, monthlyExtra: 10000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false,
    }).expect(201)).body.plan;
    const code = 'START' + tag();
    await request(app).post('/api/ops/offers').set(fin.h).send({ code, name: 'First month', kind: 'PERCENT', value: 100, durationPeriods: 1 }).expect(201);
    const ask = { source: 'custom', ref: plan.id, period: 'MONTHLY', quantity: 5, offerCode: code };
    const { deal, current, renewal, needsApproval } = (await request(app).post(path + '/quote').set(fin.h).send(ask).expect(200)).body;
    expect(renewal).toBe(100000);
    const review = { accountId, deal, renewal, needsApproval, subscriptionUpdatedAt: current?.updatedAt ?? null };
    const startsOn = '2026-12-15';
    const body = { ...ask, review, startsOn, reason: 'Pilot order', draftInvoice: true };
    await request(app).post(path).set(fin.h).send({ ...body, review: { ...review, subscriptionUpdatedAt: new Date(0).toISOString() } }).expect(409);
    const { id } = (await request(app).post(path).set(fin.h).send(body).expect(202)).body.approval;
    expect((await request(app).get(path + '/check').query({ startsOn }).set(fin.h).expect(200)).body.pending).toEqual({ id });
    await request(app).post(path).set(fin.h).send({ ...ask, offerCode: null, reason: 'Different order' }).expect(409);
    const result = await request(app).post('/api/ops/approvals/' + id + '/approve').set(approver.h).send({}).expect(200);
    expect(result.body).toMatchObject({ status: 'APPROVED', invoiceId: null, invoiceProblem: null });
    expect(await platformPrisma.billingInvoice.count({ where: { accountId } })).toBe(0);
    expect(await platformPrisma.subscription.findUnique({ where: { accountId } })).toMatchObject({ periodAmount: 0, listAmount: 100000 });
  });

  it('Billing makes a custom plan and an offer, sets the deal with a first invoice, and the offer stops at its limit', async () => {
    const fin = await staff('BILLING');
    const sup = await staff('SUPPORT');
    const a = await company('deal');
    const b = await company('deal');

    /* A plan for customer A: ₹1,000 a month for 5 users, ₹150 for each more. */
    const planBody = { accountId: a.accountId, name: 'Meridian special', apps: ['people'], unit: 'USER', includedUnits: 5, monthlyPrice: 100000, monthlyExtra: 15000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false };
    expect((await request(app).post('/api/ops/custom-plans').set(sup.h).send(planBody).expect(403)).body.code).toBe('OPERATOR_ROLE');
    await request(app).post('/api/ops/custom-plans').set(fin.h).send({ ...planBody, monthlyPrice: null }).expect(400);
    const plan = (await request(app).post('/api/ops/custom-plans').set(fin.h).send(planBody).expect(201)).body.plan;
    expect(plan.accountName).toBeTruthy();

    const code = `FIRST${tag()}`;
    const offerBody = { code: code.toLowerCase(), name: 'First three months', kind: 'PERCENT', value: 20, durationPeriods: 3, maxRedemptions: 1 };
    await request(app).post('/api/ops/offers').set(fin.h).send({ ...offerBody, value: 120 }).expect(400);
    const offer = (await request(app).post('/api/ops/offers').set(fin.h).send(offerBody).expect(201)).body.offer;
    expect(offer).toMatchObject({ code, status: 'active', words: '20% off for 3 billing periods' });
    await request(app).post('/api/ops/offers').set(fin.h).send(offerBody).expect(409);
    expect((await lastAudit(fin.userId, 'OFFER_MADE'))?.detail).toMatchObject({ code });

    /* The price before setting it: 7 users = ₹1,000 + 2 × ₹150 = ₹1,300, less 20%. */
    const ask = { source: 'custom', ref: plan.id, period: 'MONTHLY', quantity: 7, offerCode: code };
    const q = (await request(app).post(`/api/ops/accounts/${a.accountId}/deal/quote`).set(sup.h).send(ask).expect(200)).body.deal;
    expect(q).toMatchObject({ listAmount: 130000, discount: 26000, periodAmount: 104000, total: 104000 });
    /* Made for A, so not for B. */
    expect((await request(app).post(`/api/ops/accounts/${b.accountId}/deal/quote`).set(fin.h).send(ask).expect(409)).body.error).toMatch(/another customer/);
    await request(app).post(`/api/ops/accounts/${a.accountId}/deal/quote`).set(fin.h).send({ ...ask, period: 'YEARLY' }).expect(400);

    await request(app).post(`/api/ops/accounts/${a.accountId}/deal`).set(sup.h).send({ ...ask, reason: 'Signed' }).expect(403);
    await request(app).post(`/api/ops/accounts/${a.accountId}/deal`).set(fin.h).send(ask).expect(400);
    const set = (await request(app).post(`/api/ops/accounts/${a.accountId}/deal`).set(fin.h).send({ ...ask, startsOn: '2026-11-15', draftInvoice: true, reason: 'Signed the order form' }).expect(200)).body;
    expect(set.subscription.items.map((i: any) => i.appCode).sort()).toEqual(['attendance', 'people']);
    const sub = await platformPrisma.subscription.findUnique({ where: { accountId: a.accountId } });
    expect(sub).toMatchObject({ status: 'active', billingInterval: 'month', planSource: 'custom', planName: 'Meridian special', quantity: 7, listAmount: 130000, periodAmount: 104000, offerCode: code });
    expect(sub?.currentPeriodStart?.toISOString().slice(0, 10)).toBe('2026-11-15');
    expect(sub?.currentPeriodEnd?.toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(sub?.offerEndsAt?.toISOString().slice(0, 10)).toBe('2027-02-15');
    const inv = await platformPrisma.billingInvoice.findUnique({ where: { id: set.invoiceId } });
    expect(inv).toMatchObject({ status: 'DRAFT', total: 104000, periodStart: '2026-11-15', periodEnd: '2026-12-14' });
    expect((await suggestedLines(a.accountId))[0]).toMatchObject({ unitAmount: 104000, description: `CLOR Meridian special, 7 users, monthly (${code})` });
    expect((await lastAudit(fin.userId, 'SUBSCRIPTION_DEAL_SET'))?.detail).toMatchObject({ plan: 'Meridian special', units: 7, price: '₹1,040', reason: 'Signed the order form' });
    expect(await platformPrisma.authEvent.count({ where: { accountId: a.accountId, eventType: 'OPERATOR_SUBSCRIPTION_DEAL_SET' } })).toBe(1);

    /* Setting A's deal again does not count A twice; B finds the one place taken. */
    await request(app).post(`/api/ops/accounts/${a.accountId}/deal`).set(fin.h).send({ ...ask, quantity: 8, reason: 'One more user' }).expect(200);
    expect((await platformPrisma.offer.findUnique({ where: { code } }))?.redemptions).toBe(1);
    const planB = (await request(app).post('/api/ops/custom-plans').set(fin.h).send({ ...planBody, accountId: null, name: 'Open plan' }).expect(201)).body.plan;
    const usedUp = await request(app).post(`/api/ops/accounts/${b.accountId}/deal/quote`).set(fin.h).send({ ...ask, ref: planB.id }).expect(409);
    expect(usedUp.body.error).toMatch(/used by all 1/);

    /* Once taken, the price and rules stay; the name and limit may change. */
    expect((await request(app).patch(`/api/ops/offers/${offer.id}`).set(fin.h).send({ value: 50 }).expect(409)).body.error).toMatch(/has taken it/);
    await request(app).patch(`/api/ops/offers/${offer.id}`).set(fin.h).send({ maxRedemptions: 0 }).expect(400);
    expect((await request(app).patch(`/api/ops/offers/${offer.id}`).set(fin.h).send({ name: 'First three, renamed', maxRedemptions: 5 }).expect(200)).body.offer).toMatchObject({ name: 'First three, renamed', status: 'active' });
    await request(app).post(`/api/ops/offers/${offer.id}/pause`).set(fin.h).send({}).expect(200);
    expect((await request(app).post(`/api/ops/accounts/${b.accountId}/deal/quote`).set(fin.h).send({ ...ask, ref: planB.id }).expect(409)).body.error).toMatch(/paused/);

    /* Everyone on the console can read the list of subscriptions and what they bring in. */
    const reader = await staff('READ_ONLY');
    const list = (await request(app).get('/api/ops/subscriptions').set(reader.h).expect(200)).body;
    expect(list.subscriptions.find((s: any) => s.accountId === a.accountId)).toMatchObject({ planName: 'Meridian special', quantity: 8, amount: 116000, interval: 'month', offerCode: code });
    expect(list.monthly).toBeGreaterThanOrEqual(116000);
    const renewals = () => request(app).get('/api/ops/subscriptions').query({ q: 'Meridian special', status: 'renewing', page: 0 }).set(reader.h).expect(200);
    await platformPrisma.subscription.update({ where: { accountId: a.accountId }, data: { currentPeriodEnd: new Date(Date.now() + 2 * 86400000), cancelAtPeriodEnd: false } });
    expect((await renewals()).body.subscriptions.map((s: any) => s.accountId)).toContain(a.accountId);
    await platformPrisma.subscription.update({ where: { accountId: a.accountId }, data: { cancelAtPeriodEnd: true } });
    expect((await renewals()).body.subscriptions.map((s: any) => s.accountId)).not.toContain(a.accountId);
    const opts = (await request(app).get(`/api/ops/accounts/${a.accountId}/deal-options`).set(reader.h).expect(200)).body;
    expect(opts.plans.find((p: any) => p.ref === plan.id)).toMatchObject({ forThisCustomer: true });
    expect(opts.offers.find((o: any) => o.code === code)).toBeUndefined(); // paused
  }, 180_000);
});
