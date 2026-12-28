import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import request from 'supertest';

const { currentPrice } = await import('../services/ops/recurringRevenue.js');
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { seedSampleBook } = await import('../services/pricing/seed.js');
const { clearPublishedCache } = await import('../services/pricing/books.js');
const { opsKit, rnd } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
let billing: Awaited<ReturnType<typeof staff>>;
let sales: typeof billing;
let reviewer: typeof billing;

beforeAll(async () => {
  await db.priceBook.deleteMany({});
  await seedSampleBook();
  clearPublishedCache();
  billing = await staff('BILLING');
  sales = await staff('SALES');
  reviewer = await staff('SUPER_ADMIN');
}, 60_000);
afterAll(async () => {
  await db.priceBook.deleteMany({});
  clearPublishedCache();
  await new Promise((done) => app.close(done));
});

async function saveOfferQuote(id: string, percent: number) {
  const code = 'QUOTE' + rnd().toUpperCase();
  await request(app).post('/api/ops/offers').set(billing.h).send({ code, name: 'Welcome', kind: 'PERCENT', value: percent, durationPeriods: 2 }).expect(201);
  const ask = { ref: 'books-starter', quantity: 3, period: 'MONTHLY', offerCode: code };
  const input = { ...ask, sample: false, version: 1 };
  const preview = async () => (await request(app).post('/api/ops/demo-pricing/quote').set(sales.h).send(input).expect(200)).body;
  const { deal: reviewed, renewal: reviewedRenewal } = await preview();
  const save = (extra = {}, actor = sales) => request(app).post('/api/ops/demo-pricing/requests/' + id).set(actor.h)
    .send({ ...input, reviewed, reviewedRenewal, validThrough: '2099-01-01', previousId: null, ...extra });
  const { quoteId } = (await save().expect(201)).body;
  const params = { ...ask, source: 'book', quoteId };
  return { code, preview, reviewed, save, quoteId, params };
}

async function fixture(percent = 20) {
  const { accountId } = await company('salesquote');
  await db.subscription.upsert({ where: { accountId }, create: { accountId }, update: { status: 'trialing' } });
  const { id } = await db.demoRequest.create({ data: { name: 'Asha', company: 'Sample', apps: ['accounting'], status: 'ACCOUNT_CREATED', accountId } });
  const { code, preview, reviewed, save, quoteId, params } = await saveOfferQuote(id, percent);
  const path = '/api/ops/accounts/' + accountId + '/deal';
  const review = async () => (await request(app).post(path + '/quote').set(billing.h).send(params).expect(200)).body;
  const seen = await review();
  const submit = (extra = {}, actor = billing, account = accountId) => request(app).post('/api/ops/accounts/' + account + '/deal').set(actor.h)
    .send({ ...params, reason: 'Client confirmed', reviewedSubscription: seen.current.updatedAt, reviewedApproval: seen.needsApproval, ...extra });
  const offer = () => db.offer.findUniqueOrThrow({ where: { code } });
  const lead = () => db.demoRequest.findUniqueOrThrow({ where: { id } });
  const plan = () => db.subscription.findUniqueOrThrow({ where: { accountId } });
  const compare = (extra = {}, account = accountId) => request(app).post('/api/ops/accounts/' + account + '/deal/quote').set(billing.h).send({ ...params, ...extra });
  return { save, submit, compare, offer, lead, plan, reviewed, preview, review, seen, quoteId, code, accountId };
}

it('carries a public enquiry through Sales, an assisted trial, Billing and a separate approval', async () => {
  const email = `trial.${rnd()}@example.com`;
  await request(app).post('/api/public/demo-requests').send({
    name: 'Asha Rao', company: 'Sample Textiles', email, phone: '98450 12345',
    city: 'Mysuru', apps: ['books'], companySize: '11-20', users: 3,
  }).expect(201);
  const { id } = await db.demoRequest.findFirstOrThrow({ where: { email } });
  const path = '/api/ops/demo-requests/' + id;
  const { params, quoteId, code } = await saveOfferQuote(id, 40);
  const lead = (await request(app).get(path).set(sales.h).expect(200)).body;
  expect(lead.quote.id).toBe(quoteId);
  const trial = { state: 'Karnataka', apps: ['accounting'], trialDays: 14, reviewedAt: lead.request.updatedAt };
  const { account } = (await request(app).post(path + '/create-account').set(sales.h).send(trial).expect(201)).body;
  const setup = async () => (await request(app).get(path + '/setup').set(sales.h).expect(200)).body;
  const before = await setup();
  expect(before).toMatchObject({ accountId: account.id, status: 'trialing', apps: ['accounting'] });
  const deal = '/api/ops/accounts/' + account.id + '/deal';
  const review = (await request(app).post(deal + '/quote').set(billing.h).send(params).expect(200)).body;
  expect(review).toMatchObject({ matches: true, needsApproval: true });
  const submitted = await request(app).post(deal).set(billing.h).send({
    ...params, reviewedSubscription: review.current.updatedAt, reviewedApproval: true, reason: 'Customer accepted quote',
  }).expect(202);
  const approve = '/api/ops/approvals/' + submitted.body.approval.id + '/approve';
  await request(app).post(approve).set(billing.h).send({}).expect(403);
  expect(await setup()).toEqual(before);
  await request(app).post(approve).set(reviewer.h).send({}).expect(200);
  await request(app).post(approve).set(reviewer.h).send({}).expect(409);
  expect(await setup()).toEqual({ ...before, status: 'active' });
  expect((await db.offer.findUniqueOrThrow({ where: { code } })).redemptions).toBe(1);
  expect((await request(app).get(path).set(sales.h).expect(200)).body.quote).toMatchObject({
    id: quoteId, convertedAt: expect.any(String), decision: { status: 'APPROVED' },
  });
}, 60_000);

it('keeps the reviewed terms and redeems a quote only once, even under concurrent submission', async () => {
  const q = await fixture();
  expect((await q.preview()).deal.total).toBe(72000);
  expect(q.seen).toMatchObject({ matches: true, deal: { listAmount: 90000, total: 72000 } });
  expect((await q.lead()).quote).toMatchObject({ renewal: 90000, deal: q.reviewed });
  expect((await q.offer()).redemptions).toBe(0);
  await q.submit({ reviewedApproval: true }).expect(409);
  await q.submit({}, sales).expect(403);
  await q.submit({}, billing, sales.accountId).expect(409);
  await q.submit({ quantity: 4 }).expect(409);
  await q.submit({ reviewedSubscription: null }).expect(409);
  const results = await Promise.all([q.submit(), q.submit()]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect((await q.plan())).toMatchObject({ status: 'active', periodAmount: 72000, listAmount: 90000, quantity: 3, offerCode: q.code });
  const subscription = await q.plan();
  const end = subscription.offerEndsAt!;
  expect(currentPrice(subscription, new Date(end.getTime() - 1))).toBe(72000);
  expect(currentPrice(subscription, end)).toBe(90000);
  expect((await q.offer()).redemptions).toBe(1);
  expect((await q.lead()).quoteConvertedAt).toBeTruthy();
  await q.save({ previousId: q.quoteId }).expect(409);
});

it('refuses samples, stale edits, altered amounts, expired quotes and changes to the offer', async () => {
  const q = await fixture();
  const previousId = q.quoteId;
  await q.save({ previousId }, await staff('SUPPORT')).expect(403);
  await q.save({ previousId, sample: true }).expect(400);
  await q.save({ previousId, validThrough: '2000-01-01' }).expect(400);
  await q.save({ previousId, reviewedRenewal: 1 }).expect(409);
  await q.save({ previousId, reviewed: { ...q.reviewed, total: 1 } }).expect(409);
  await q.save().expect(409);
  await db.offer.update({ where: { code: q.code }, data: { value: 10 } });
  expect(await q.review()).toMatchObject({ matches: false, deal: { total: 81000 } });
  await q.submit().expect(409);
  const replacement = (await q.save({ previousId, reviewed: (await q.preview()).deal }).expect(201)).body.quoteId;
  await q.submit().expect(409);
  await db.demoRequest.update({ where: { quoteId: replacement }, data: { quote: { ...(await q.lead()).quote as object, validThrough: '2000-01-01' } } });
  await q.submit({ quoteId: replacement }).expect(409);
  expect((await q.offer()).redemptions).toBe(0);
  expect((await q.plan()).status).toBe('trialing');
});

it('requires another person and rechecks duration even when discount percentage stays the same', async () => {
  const q = await fixture(40);
  const ask = async () => (await q.submit().expect(202)).body.approval.id;
  const approve = (id: string, actor = reviewer) => request(app).post('/api/ops/approvals/' + id + '/approve').set(actor.h).send({});
  const id = await ask();
  await q.submit().expect(409);
  await approve(id, billing).expect(403);
  await q.save({ previousId: q.quoteId }).expect(409);
  await db.offer.update({ where: { code: q.code }, data: { durationPeriods: 1 } });
  await approve(id).expect(409);
  expect((await q.lead()).quoteConvertedAt).toBeNull();
  expect((await q.offer()).redemptions).toBe(0);
  await db.offer.update({ where: { code: q.code }, data: { durationPeriods: 2 } });
  const leadId = (await q.lead()).id;
  const history = () => request(app).get('/api/ops/demo-requests/' + leadId).set(billing.h).expect(200);
  expect((await history()).body.quote.decision).toMatchObject({ id, status: 'FAILED' });
  const second = await ask();
  const linked = await request(app).get('/api/ops/demo-requests/' + (await q.lead()).id).set(sales.h).expect(200);
  expect(linked.body.quote).toMatchObject({ pending: true, approvalId: second });
  const path = '/api/ops/approvals?id=' + second;
  const detail = (await request(app).get(path).set(reviewer.h).expect(200)).body.approvals;
  expect(detail).toMatchObject([{ id: second, terms: { renewal: 90000, endsTrial: true, units: '3 users', reviewedPrice: {
    listAmount: 90000, discount: 36000, total: 54000, plan: { apps: ['accounting'] },
  } } }]);
  expect(detail[0].terms).not.toHaveProperty('quoteId');
  expect(detail[0].terms.reviewedPrice.plan).not.toHaveProperty('ref');
  expect((await request(app).get(path).set(sales.h).expect(200)).body.approvals).toMatchObject([{ id: second, canDecide: false, terms: null }]);
  const other = await staff('BILLING');
  const decisions = await Promise.all([approve(second), approve(second, other)]);
  expect(decisions.map(r => r.status).sort()).toEqual([200, 409]);
  const outcome = await db.opsApproval.findUniqueOrThrow({ where: { id: second } });
  expect(outcome.status).toBe('APPROVED');
  const converted = await history();
  expect(converted.headers['cache-control']).toContain('no-store');
  expect(converted.body.quote).toMatchObject({ pending: false, convertedAt: expect.any(String), decision: { id: second, status: 'APPROVED' } });
  expect(outcome.decidedBy).toBe(decisions[0].status === 200 ? reviewer.userId : other.userId);
  expect(outcome.result).toEqual({ invoiceId: null, invoiceCheck: false });
  await approve(second).expect(409);
  expect((await q.offer()).redemptions).toBe(1);
  expect((await q.plan()).periodAmount).toBe(54000);
});

it('shows a changed tax and renewal and refuses to sell the old price', async () => {
  const q = await fixture();
  try {
    await request(app).put('/api/ops/settings/tax').set(reviewer.h).send({
      registered: true, gstin: '29AABCU9603R1ZJ', legalName: 'Example', state: 'Karnataka', sac: '998314', ratePercent: 18,
    }).expect(200);
    expect(await q.review()).toMatchObject({ matches: false, deal: { tax: { amount: 12960 }, total: 84960 }, renewal: 106200 });
    await q.submit().expect(409);
    expect((await q.offer()).redemptions).toBe(0);
    expect((await q.plan()).status).toBe('trialing');
  } finally {
    await db.platformSetting.deleteMany({ where: { key: 'billing.gst' } });
  }
});

it('compares a lost discount with list price without reserving an offer or starting a sale', async () => {
  const q = await fixture(40);
  for (const [data, message] of [
    [{ endsAt: new Date(0) }, /has ended/],
    [{ endsAt: null, pausedAt: new Date() }, /paused/],
    [{ pausedAt: null, maxRedemptions: 1, redemptions: 1 }, /used by all/],
    [{ redemptions: 0, periods: ['YEARLY'] }, /yearly/],
    [{ archivedAt: new Date() }, /archived/],
  ] as const) {
    await db.offer.update({ where: { code: q.code }, data: { ...data, periods: 'periods' in data ? [...data.periods] : [] } });
    expect(await q.review()).toMatchObject({ matches: false, unavailable: expect.stringMatching(message),
      deal: { total: 90000, offer: null }, renewal: null, quoteExpired: false });
    await q.submit().expect(409);
    await q.compare({ quoteId: undefined }).expect(409);
  }
  await q.compare({}, sales.accountId).expect(409);
  await q.compare({ quantity: 4 }).expect(409);
  await q.compare({ offerCode: null }).expect(409);
  expect((await q.offer()).redemptions).toBe(0);
  expect((await q.lead()).quoteConvertedAt).toBeNull();
  expect((await q.plan()).status).toBe('trialing');

  const input = { ref: 'books-starter', quantity: 3, period: 'MONTHLY', offerCode: null, sample: false, version: 1 };
  const { deal } = (await request(app).post('/api/ops/demo-pricing/quote').set(sales.h).send(input).expect(200)).body;
  const { quoteId } = (await q.save({ previousId: q.quoteId, offerCode: null, reviewed: deal, reviewedRenewal: null }).expect(201)).body;
  await q.compare().expect(409);
  await q.submit().expect(409);
  const next = { offerCode: null, quoteId };
  const { current, matches, needsApproval } = (await q.compare(next).expect(200)).body;
  expect(matches).toBe(true);
  await q.submit({ ...next, reviewedSubscription: current.updatedAt, reviewedApproval: needsApproval }).expect(200);
  expect(await q.plan()).toMatchObject({ status: 'active', periodAmount: 90000, offerId: null });
  expect((await q.offer()).redemptions).toBe(0);
});

it('can compare an expired quote but never confirms it, even at an identical price', async () => {
  const q = await fixture();
  await db.demoRequest.update({ where: { quoteId: q.quoteId }, data: { quote: { ...(await q.lead()).quote as object, validThrough: '2000-01-01' } } });
  expect(await q.review()).toMatchObject({ matches: false, quoteExpired: true, deal: { total: 72000 }, renewal: 90000 });
  await q.submit().expect(409);
  expect((await q.plan()).status).toBe('trialing');
  expect((await q.offer()).redemptions).toBe(0);
});

it('keeps a self-service trial on the same account through the quote decision and owner refresh', async () => {
  const email = 'trial.' + rnd() + '@example.com';
  const companyName = 'Trial ' + rnd();
  const start = await request(app).post('/api/public/signup/start').send({ email, app: 'books' }).expect(201);
  const { body } = await request(app).post('/api/public/signup/confirm').send({
    token: start.body.devStartToken, ownerName: 'Asha Rao', companyName, apps: ['books'], state: 'Karnataka',
  }).expect(201);
  const branch = await db.branch.findFirstOrThrow({ where: { orgId: body.activeOrgId } });
  const owner = { Authorization: 'Bearer ' + body.token, 'x-org-id': body.activeOrgId, 'x-branch-id': branch.id };
  const overview = async () => (await request(app).get('/api/account/overview').set(owner).expect(200)).body;
  const trial = await overview();
  expect(trial.renewal.status).toBe('trialing');
  await request(app).post('/api/public/demo-requests').send({ name: 'Asha Rao', company: companyName, apps: ['books'], email }).expect(201);
  const { id } = await db.demoRequest.findFirstOrThrow({ where: { email } });
  const lead = '/api/ops/demo-requests/' + id;
  const { params, code, reviewed } = await saveOfferQuote(id, 40);
  const list = async (filter: string, actor = sales) => (await request(app).get('/api/ops/accounts').set(actor.h)
    .query({ q: email, status: 'trialing', trialQuote: filter }).expect(200)).body;
  expect((await list('none')).total).toBe(1);
  const accountId = (await request(app).get(lead).set(sales.h).expect(200)).body.trialAccount.id;
  await request(app).post(lead + '/link-trial').set(sales.h).send({ accountId, reason: 'Verified with the account owner' }).expect(200);
  expect((await list('saved')).accounts[0].trialQuote.requestId).toBe(id);
  const deal = '/api/ops/accounts/' + accountId + '/deal';
  const preview = async () => (await request(app).post(deal + '/quote').set(billing.h).send(params).expect(200)).body;
  const offer = () => db.offer.findUniqueOrThrow({ where: { code } });
  const endsAt = new Date(Date.now() + 3600000);
  await db.offer.update({ where: { code }, data: { endsAt } });
  const first = await preview();
  expect(await preview()).toMatchObject({ matches: true, needsApproval: true, deal: reviewed, renewal: 90000 });
  expect((await offer()).redemptions).toBe(0);
  const ask = await request(app).post(deal).set(billing.h).send({
    ...params, reviewedSubscription: first.current.updatedAt, reviewedApproval: true, reason: 'Owner confirmed the offer',
  }).expect(202);
  const approve = '/api/ops/approvals/' + ask.body.approval.id + '/approve';
  await request(app).post(approve).set(billing.h).send({}).expect(403);
  for (const actor of [sales, billing, reviewer]) {
    const { trialQuote } = (await list('pending', actor)).accounts[0];
    expect(trialQuote).toEqual({ requestId: id, validThrough: '2099-01-01', state: 'pending',
      decision: { expiresAt: endsAt.toISOString(), mine: actor === billing, canDecide: actor === reviewer } });
  }
  expect(await overview()).toMatchObject({ account: { id: accountId }, renewal: { status: 'trialing' }, plan: trial.plan });
  await request(app).post(approve).set(reviewer.h).send({}).expect(200);
  await request(app).post(approve).set(reviewer.h).send({}).expect(409);
  expect((await list('all')).total).toBe(0);
  expect(await overview()).toMatchObject({ account: { id: accountId }, renewal: { status: 'active' },
    plan: { name: reviewed.plan.name }, runRate: { periodAmount: 54000 } });
  expect(await db.subscription.findMany({ where: { accountId } })).toMatchObject([
    { quantity: 3, status: 'active', periodAmount: 54000, listAmount: 90000, offerCode: code },
  ]);
  expect((await offer()).redemptions).toBe(1);
  expect(await db.billingInvoice.count({ where: { accountId } })).toBe(0);
}, 60000);

it('separates other plan decisions from the quote and sorts by decision deadline before paging', async () => {
  const key = 'Other-' + rnd();
  const [a, b, c] = [await fixture(40), await fixture(40), await fixture(40)];
  const list = async (trialQuote: string, page = 0) => (await request(app).get('/api/ops/accounts').set(sales.h)
    .query({ q: key, status: 'trialing', sort: 'decisionEnd', trialQuote, limit: 1, page }).expect(200)).body;
  for (const [index, q] of [a, b, c].entries()) {
    await db.account.update({ where: { id: q.accountId }, data: { name: key + index } });
  }
  await a.submit().expect(202);
  const other = async (accountId: string, kind: string, minutes: number) => db.opsApproval.create({ data: {
    accountId, kind, requestedBy: billing.userId, summary: 'Private change', payload: { quoteId: 'different' },
    reason: 'Private reason', expiresAt: new Date(Date.now() + minutes * 60000),
  } });
  const later = await other(b.accountId, 'GRANT', 30);
  const earlier = await other(c.accountId, 'DEAL', 10);
  expect(await list('pending')).toMatchObject({ total: 1, accounts: [{ id: a.accountId }] });
  expect(await list('blocked')).toMatchObject({ total: 2, accounts: [{ id: c.accountId }] });
  const second = await list('blocked', 1);
  expect(second.accounts[0].id).toBe(b.accountId);
  const quote = { state: 'blocked', validThrough: '2099-01-01', requestId: (await b.lead()).id,
    decision: { expiresAt: later.expiresAt.toISOString(), mine: false, canDecide: false } };
  expect(second.accounts[0].trialQuote).toEqual(quote);
  expect((await request(app).get('/api/ops/accounts/' + b.accountId).set(sales.h).expect(200)).body.trialQuote).toEqual(quote);
  expect(JSON.stringify(second)).not.toContain('Private');
  await db.opsApproval.update({ where: { id: earlier.id }, data: { expiresAt: new Date(0) } });
  expect(await list('blocked')).toMatchObject({ total: 1, accounts: [{ id: b.accountId }] });
  expect((await c.plan()).status).toBe('trialing');
  expect((await c.offer()).redemptions).toBe(0);
}, 60000);

it('finds linked trial quotes before paging and keeps prices and notes off the account list', async () => {
  const q = await fixture(40);
  const key = 'Trial-' + rnd();
  const other = await company('separate');
  const { id } = await q.lead();
  await db.account.update({ where: { id: q.accountId }, data: { name: key + ' quoted' } });
  await db.account.update({ where: { id: other.accountId }, data: { name: key + ' separate' } });
  const trialEndsAt = new Date(Date.now() + 3 * 86400000);
  await db.subscription.update({ where: { accountId: q.accountId }, data: { trialEndsAt } });
  await db.subscription.update({ where: { accountId: other.accountId }, data: { status: 'trialing', trialEndsAt } });
  await db.demoRequest.update({ where: { id }, data: { email: other.email, note: 'Staff notes only' } });
  const url = '/api/ops/accounts';
  const read = async (trialQuote: string, extra = {}) =>
    (await request(app).get(url).set(sales.h).query({ q: key, status: 'trialing', sort: 'trialEnd', trialQuote, limit: 1, ...extra }).expect(200)).body;
  const account = async (actor = billing) => (await request(app).get(url + '/' + q.accountId).set(actor.h).expect(200)).body;
  const support = await staff('SUPPORT');
  for (const actor of [support, await staff('READ_ONLY')]) {
    await request(app).get(url).set(actor.h).query({ status: 'trialing', trialQuote: 'all' }).expect(403);
    expect(await account(actor)).not.toHaveProperty('trialQuote');
  }
  await request(app).get(url).set(sales.h).query({ trialQuote: 'all' }).expect(400);
  await request(app).get(url).set(sales.h).query({ status: 'trialing', trialQuote: 'bad' }).expect(400);
  expect((await read('all')).total).toBe(2);
  expect((await read('none')).accounts[0]).toMatchObject({ id: other.accountId, trialQuote: null });
  const quote = { state: 'saved', validThrough: '2099-01-01', requestId: id };
  const found = await read('saved', { endingWithin: 7 });
  expect(found).toMatchObject({ total: 1, trialsEndingIn7d: 1, accounts: [{ id: q.accountId, trialQuote: quote }] });
  expect(found.accounts[0].trialQuote).toEqual(quote);
  expect(JSON.stringify(found)).not.toContain('Staff notes only');
  expect((await account()).trialQuote).toEqual(quote);
  expect((await read('expired')).total).toBe(0);
  expect((await q.offer()).redemptions).toBe(0);
  await q.submit().expect(409);
  const reviewedSubscription = (await q.review()).current.updatedAt;
  const decision = (await q.submit({ reviewedSubscription }).expect(202)).body.approval.id;
  expect((await read('pending')).accounts[0].trialQuote.state).toBe('pending');
  expect((await read('saved')).total).toBe(0);
  await request(app).post('/api/ops/approvals/' + decision + '/approve').set(reviewer.h).send({}).expect(200);
  expect((await read('all')).total).toBe(1);
  expect(await account()).not.toHaveProperty('trialQuote');
  expect((await q.offer()).redemptions).toBe(1);
});

it('finds an expired quote but excludes closed leads and consumed revisions', async () => {
  const q = await fixture();
  const key = 'Lapsed-' + rnd();
  await db.account.update({ where: { id: q.accountId }, data: { name: key } });
  const row = await q.lead();
  const where = { id: row.id };
  await db.demoRequest.update({ where, data: { quote: { ...row.quote as object, validThrough: '2000-01-01' } } });
  const read = async () => (await request(app).get('/api/ops/accounts').set(billing.h)
    .query({ q: key, status: 'trialing', trialQuote: 'expired' }).expect(200)).body;
  expect((await read()).accounts[0].trialQuote).toEqual({ requestId: row.id, validThrough: '2000-01-01', state: 'expired' });
  await db.demoRequest.update({ where, data: { status: 'NOT_A_FIT' } });
  expect((await read()).total).toBe(0);
  await db.demoRequest.update({ where, data: { status: 'ACCOUNT_CREATED', quoteConvertedAt: new Date() } });
  expect((await read()).total).toBe(0);
});

it('prepares setup only for linked, active companies and the apps on the current plan', async () => {
  const q = await fixture();
  const { id, accountId } = await q.lead();
  const path = '/api/ops/demo-requests/' + id + '/setup';
  const get = (actor = sales) => request(app).get(path).set(actor.h);
  await request(app).get(path).expect(401);
  await get(await staff('SUPPORT')).expect(403);
  await get(await staff('READ_ONLY')).expect(403);
  await q.submit().expect(200);
  await db.demoRequest.update({ where: { id }, data: { apps: ['people'] } });
  const where = { accountId: q.accountId };
  const org = await db.org.findFirstOrThrow({ where, select: { code: true, name: true } });
  expect(org.code).toMatch(/^\d{10}$/);
  const expected = { accountId, status: 'active', apps: ['accounting'], companies: [{ ...org, apps: ['accounting'] }] };
  expect((await get().expect('Cache-Control', /no-store/).expect(200)).body).toEqual(expected);
  expect((await get(billing).expect(200)).body).toEqual(expected);
  await db.subscription.update({ where, data: { status: 'trialing', trialEndsAt: new Date(Date.now() + 86400000) } });
  expect((await get(reviewer).expect(200)).body).toEqual({ ...expected, status: 'trialing' });
  await db.subscription.update({ where, data: { trialEndsAt: new Date(0) } });
  await get().expect(409);
  await db.subscription.update({ where, data: { status: 'paused' } });
  await get().expect(409);
  await db.subscription.update({ where, data: { status: 'active' } });
  await db.org.updateMany({ where, data: { archivedAt: new Date() } });
  expect((await get().expect(200)).body.companies).toEqual([]);
  await db.account.update({ where: { id: q.accountId }, data: { suspendedAt: new Date() } });
  await get().expect(409);
  await db.demoRequest.update({ where: { id }, data: { accountId: null, email: sales.email } });
  await get().expect(409);
});

it('checks each company separately before naming its enabled apps in setup instructions', async () => {
  const q = await fixture();
  const { id } = await q.lead();
  await q.submit().expect(200);
  const accountId = q.accountId;
  const org = await db.org.findFirstOrThrow({ where: { accountId } });
  const { newDisplayCode } = await import('../services/displayCodes.js');
  const second = await db.org.create({ data: { accountId, createdByUserId: org.createdByUserId,
    code: newDisplayCode(), name: 'Another office' } });
  await db.subscription.update({ where: { accountId }, data: { items: { create: { appCode: 'people' } } } });
  const { runInTenant } = await import('../utils/tenantScope.js');
  const toggle = (orgId: string, enabled: boolean) => runInTenant(orgId, () => db.featureSetting.upsert({
    where: { orgId_key: { orgId, key: 'people' } },
    create: { accountId, orgId, key: 'people', enabled, updatedByUserId: org.createdByUserId }, update: { enabled },
  }));
  await toggle(org.id, true);
  await toggle(second.id, false);
  const read = async () => (await request(app).get('/api/ops/demo-requests/' + id + '/setup').set(sales.h).expect(200)).body;
  const info = await read();
  expect(info.apps).toEqual(['accounting', 'people']);
  expect(info.companies).toHaveLength(2);
  expect(info.companies).toContainEqual({ code: org.code, name: org.name, apps: ['accounting', 'people'] });
  expect(info.companies).toContainEqual({ code: second.code, name: second.name, apps: ['accounting'] });
  await toggle(org.id, false);
  expect((await read()).companies).toContainEqual({ code: org.code, name: org.name, apps: ['accounting'] });
});

it('recovers the latest decision for this exact quote independently of other pending changes', async () => {
  const q = await fixture(40);
  const lead = await q.lead();
  const read = async (actor = sales) => (await request(app).get('/api/ops/demo-requests/' + lead.id).set(actor.h).expect(200)).body.quote;
  const ask = async () => (await q.submit().expect(202)).body.approval.id;
  const first = await ask();
  const pending = await read();
  expect(pending.decision).toEqual({ id: first, status: 'PENDING', requestedAt: expect.any(String), expiresAt: expect.any(String), decidedAt: null });
  await request(app).post('/api/ops/approvals/' + first + '/reject').set(reviewer.h).send({ note: 'Private reason for the reviewer' }).expect(200);
  const rejected = await read();
  expect(rejected).toMatchObject({ pending: false, decision: { id: first, status: 'REJECTED', decidedAt: expect.any(String) } });
  expect(JSON.stringify(rejected)).not.toContain('Private reason');
  expect((await read(await staff('SUPPORT'))).decision).toBeNull();
  const next = await ask();
  await request(app).post('/api/ops/approvals/' + next + '/withdraw').set(billing.h).send({}).expect(200);
  expect((await read()).decision).toMatchObject({ id: next, status: 'CANCELLED' });
  const third = await ask();
  await db.opsApproval.update({ where: { id: third }, data: { expiresAt: new Date(0) } });
  expect(await read()).toMatchObject({ pending: false, decision: { id: third, status: 'EXPIRED' } });
  const other = await db.opsApproval.create({ data: { accountId: q.accountId, kind: 'GRANT', requestedBy: billing.userId,
    summary: 'Other change', payload: {}, reason: 'Customer request', expiresAt: new Date(Date.now() + 60000) } });
  expect(await read()).toMatchObject({ pending: true, otherPending: true, approvalId: other.id, decision: { id: third, status: 'EXPIRED' } });
  await q.save({ previousId: q.quoteId }).expect(409);
  await request(app).post('/api/ops/approvals/' + other.id + '/withdraw').set(billing.h).send({}).expect(200);
  await q.save({ previousId: q.quoteId }).expect(201);
  expect((await read()).decision).toBeNull();
  expect((await q.plan()).status).toBe('trialing');
  expect((await q.offer()).redemptions).toBe(0);
});

it('ends the decision with the quote in India and releases the trial for a replacement', async () => {
  const q = await fixture(40);
  const validThrough = new Date(Date.now() + (24 * 60 + 330) * 60000).toISOString().slice(0, 10);
  const end = validThrough + 'T18:29:59.999Z';
  const { quoteId } = (await q.save({ previousId: q.quoteId, validThrough }).expect(201)).body;
  const { approval } = (await q.submit({ quoteId }).expect(202)).body;
  expect(approval.expiresAt).toBe(end);
  const row = await q.lead();
  const read = async () => (await request(app).get('/api/ops/demo-requests/' + row.id).set(sales.h).expect(200)).body.quote;
  expect(await read()).toMatchObject({ pending: true, decision: { expiresAt: end } });
  const detail = async () => (await request(app).get('/api/ops/approvals?id=' + approval.id).set(reviewer.h).expect(200)).body.approvals[0];
  expect(await detail()).toMatchObject({ canDecide: true, expiresAt: end, terms: { deadlineSource: 'quote' } });
  // Move the stored deadline into the past without advancing staff sessions.
  await db.opsApproval.update({ where: { id: approval.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  expect(await detail()).toMatchObject({ canDecide: false, status: 'EXPIRED' });
  expect(await read()).toMatchObject({ pending: false, decision: { status: 'EXPIRED' } });
  const result = await request(app).post('/api/ops/approvals/' + approval.id + '/approve').set(reviewer.h).send({}).expect(409);
  expect(result.body.error).toMatch(/expired/i);
  expect(result.body.error).not.toMatch(/72/);
  await q.save({ previousId: quoteId }).expect(201);
  expect((await q.plan()).status).toBe('trialing');
  expect((await q.offer()).redemptions).toBe(0);
});

it('uses an earlier offer deadline and never shortens a deal for a customer already holding it', async () => {
  const q = await fixture(40);
  const endsAt = new Date(Date.now() + 3600000);
  const offer = await db.offer.update({ where: { code: q.code }, data: { endsAt } });
  const { approval } = (await q.submit().expect(202)).body;
  expect(approval.expiresAt).toBe(endsAt.toISOString());
  const read = (who: typeof billing) => request(app).get('/api/ops/approvals?id=' + approval.id).set(who.h).expect(200);
  expect((await read(reviewer)).body.approvals[0].terms.deadlineSource).toBe('offer');
  expect((await read(sales)).body.approvals[0].terms).toBeNull();
  await request(app).post('/api/ops/approvals/' + approval.id + '/withdraw').set(billing.h).send({}).expect(200);
  await db.subscription.update({ where: { accountId: q.accountId }, data: { offerId: offer.id } });
  const seen = await q.review();
  const start = Date.now();
  const next = (await q.submit({ reviewedSubscription: seen.current.updatedAt }).expect(202)).body.approval;
  expect(Date.parse(next.expiresAt)).toBeGreaterThanOrEqual(start + 72 * 3600000);
  expect(Date.parse(next.expiresAt)).toBeLessThanOrEqual(Date.now() + 72 * 3600000);
  expect((await q.offer()).redemptions).toBe(0);
});

it.each([
  ['ended', { endsAt: new Date(0) }],
  ['discount changed', { value: 5 }],
  ['duration changed', { durationPeriods: 1 }],
  ['places filled', { maxRedemptions: 1, redemptions: 1 }],
] as const)('does not claim an offer that changed between pricing and redemption (%s)', async (_, change) => {
  const q = await fixture(10);
  const before = await q.offer();
  // The pricing reads saw the earlier offer. The conditional write sees
  // the real, concurrently edited row in the disposable database.
  const edited = await db.offer.update({ where: { id: before.id }, data: change });
  const read = vi.spyOn(db.offer, 'findUnique').mockResolvedValue(before);
  try {
    await q.submit().expect(409);
  } finally { read.mockRestore(); }
  expect((await q.offer()).redemptions).toBe(edited.redemptions);
  expect((await q.lead()).quoteConvertedAt).toBeNull();
  expect((await q.plan()).status).toBe('trialing');
});

it('never leaves a pending request for a quote replaced during submission', async () => {
  const q = await fixture(40);
  const [replacement, approval] = await Promise.all([q.save({ previousId: q.quoteId }), q.submit()]);
  expect([[201, 409], [409, 202]]).toContainEqual([replacement.status, approval.status]);
  const found = await db.opsApproval.findFirst({ where: { accountId: q.accountId, status: 'PENDING' } });
  if (approval.status === 202) expect(found?.payload).toMatchObject({ quoteId: (await q.lead()).quoteId });
  else expect(found).toBeNull();
  expect((await q.offer()).redemptions).toBe(0);
});

it('refuses a closed lead in price review, direct conversion and final approval', async () => {
  for (const percent of [20, 40]) {
    const q = await fixture(percent);
    const approval = percent === 40 ? (await q.submit().expect(202)).body.approval.id : null;
    await db.demoRequest.update({ where: { id: (await q.lead()).id }, data: { status: 'NOT_A_FIT' } });
    await q.compare().expect(409);
    await q.submit().expect(409);
    if (approval) await request(app).post('/api/ops/approvals/' + approval + '/approve').set(reviewer.h).send({}).expect(409);
    expect((await q.lead()).quoteConvertedAt).toBeNull();
    expect((await q.plan()).status).toBe('trialing');
    expect((await q.offer()).redemptions).toBe(0);
  }
});
