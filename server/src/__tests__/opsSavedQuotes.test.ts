import { afterAll, beforeAll, expect, it } from 'vitest';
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

async function fixture(percent = 20) {
  const { accountId } = await company('salesquote');
  await db.subscription.upsert({ where: { accountId }, create: { accountId }, update: { status: 'trialing' } });
  const { id } = await db.demoRequest.create({ data: { name: 'Asha', company: 'Sample', apps: ['accounting'], status: 'ACCOUNT_CREATED', accountId } });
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
  const path = '/api/ops/accounts/' + accountId + '/deal';
  const review = async () => (await request(app).post(path + '/quote').set(billing.h).send(params).expect(200)).body;
  const seen = await review();
  const submit = (extra = {}, actor = billing, account = accountId) => request(app).post('/api/ops/accounts/' + account + '/deal').set(actor.h)
    .send({ ...params, reason: 'Client confirmed', reviewedSubscription: seen.current.updatedAt, reviewedApproval: seen.needsApproval, ...extra });
  const offer = () => db.offer.findUniqueOrThrow({ where: { code } });
  const lead = () => db.demoRequest.findUniqueOrThrow({ where: { id } });
  const plan = () => db.subscription.findUniqueOrThrow({ where: { accountId } });
  return { save, submit, offer, lead, plan, reviewed, preview, review, seen, quoteId, code, accountId };
}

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
  const second = await ask();
  await approve(second).expect(200);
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
