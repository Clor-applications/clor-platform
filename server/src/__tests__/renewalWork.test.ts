import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { opsKit, at, rnd, bearer } from './opsTestKit.js';
import { renewalForCustomer } from '../billing/renewalWork.js';
import { runRenewals } from '../billing/renewals.js';
import { markInvoicePaid } from '../billing/invoices.js';
import { runTrialReminders } from '../billing/trialReminders.js';
import { deliver } from '../services/mailer.js';
import { beforeReminder, reminderGate } from '../billing/reminderPolicy.js';
import { istDate, addDays } from '../utils/istDate.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { company, staff } = opsKit(app);
const queue = '/api/ops/invoicing/follow-ups';
const client = '/api/billing/renewal';
const noon = new Date(istDate(new Date()) + 'T12:00:00+05:30');
const end = new Date(+noon + 2 * 86400000);
const cycle = 'renewal:' + istDate(end);
const deal = { status: 'active', currentPeriodEnd: end, billingInterval: 'year', planName: 'Growth', periodAmount: 90001,
  listAmount: 120001, offerEndsAt: end, offerCode: 'LAUNCH' };

it('uses the subscription name for display without changing access or another company', async () => {
  const customer = await company(), other = await company();
  const overview = async (c: typeof customer) => (await request(app).get('/api/account/overview').set(at(c)).expect(200)).body.plan;
  const before = await overview(customer);
  const unrelated = await overview(other);
  const rename = (planName: string | null) => db.subscription.update({ where: { accountId: customer.accountId }, data: { planName } });
  await rename('Books Starter');
  expect(await overview(customer)).toEqual({ ...before, name: 'Books Starter' });
  expect(await overview(other)).toEqual(unrelated);
  await rename('  ');
  expect(await overview(customer)).toEqual(before);
  await rename(null);
  expect(await overview(customer)).toEqual(before);
});

it('quotes the exact renewal including an add-on, opens the issued invoice and drops paid work and pending mail', async () => {
  const c = await company(), other = await company(), fin = await staff('BILLING');
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: deal });
  await db.subscriptionAddOn.create({ data: { accountId, createdByUserId: fin.userId, appCode: 'people', planCode: 'team', planName: 'Team', unit: 'USER', quantity: 1, listAmount: 20000 } });
  const preview = async () => (await request(app).get(client).set(at(c)).expect(200)).body;
  const initial = await preview();
  expect(initial.period).toMatchObject({ regular: true, base: 120001, offerPrice: 90001, date: istDate(end), subtotal: 140001, invoice: null });
  expect((await request(app).get('/api/account/overview').set(at(c)).expect(200)).body.runRate).toMatchObject({ periodAmount: 110001, monthly: 9167 });
  expect(initial.mayEdit).toBe(true);
  const rows = async (view: string) => (await request(app).get(queue).set(fin.h).query({ view }).expect(200)).body.items.filter((r: any) => r.accountId === accountId);
  expect(await rows('offers')).toMatchObject([{ cycle, total: initial.period.total, attention: true }]);
  await request(app).post(queue + '/' + accountId).set(fin.h).send({ action: 'CLAIM', cycle, version: 0 }).expect(200);
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 1 });
  const invoiced = (await preview()).period;
  expect(invoiced.invoice.status).toBe('ISSUED');
  const id = invoiced.invoice.id;
  const bill = (await request(app).get('/api/billing/invoices/' + id).set(at(c)).expect(200)).body;
  expect(bill.total).toBe(initial.period.total);
  await request(app).get('/api/billing/invoices/' + id).set(at(other)).expect(404);
  const mail = await db.emailOutbox.findFirstOrThrow({ where: { accountId, relatedId: id } });
  expect(mail.bodyText).toContain('?app=admin&open=invoices&invoice=' + id);
  await db.subscription.update({ where: { accountId }, data: { listAmount: 144444 } });
  expect((await preview()).period.total).toBe(bill.total);
  const queued = await db.emailOutbox.create({ data: { accountId, relatedType: 'BillingInvoice', relatedId: id,
    templateKey: 'billing.invoice_reminder', toEmail: c.email, subject: 'Due', bodyText: 'Due', status: 'FAILED', nextAttemptAt: end } });
  expect(await beforeReminder({ ...queued, toEmail: other.email }, noon)).toMatch(/recipient changed/);
  expect(await beforeReminder(queued, noon)).toBeNull();
  await markInvoicePaid(id, { reference: 'UTR' + rnd(), paidOn: noon }, fin.userId);
  expect((await deliver(queued.id))?.status).toBe('SUPPRESSED');
  expect(await rows('mine')).toHaveLength(0);
  expect(await rows('offers')).toHaveLength(0);
  expect(await rows('renewal')).toHaveLength(0);
  expect((await preview()).period.offerEnds).toBeNull();
  await request(app).post(queue + '/' + accountId).set(fin.h).send({ action: 'DECLINE', cycle, version: 1, note: 'Old cycle' }).expect(409);
});

it('serializes claims, records actual contacts, closes a refusal and prevents edits after cancellation', async () => {
  const c = await company(), sales = await staff('SALES'), fin = await staff('BILLING'), reader = await staff('READ_ONLY');
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: deal });
  const save = (who: typeof sales, action: string, version: number, data = {}) =>
    request(app).post(queue + '/' + accountId).set(who.h).send({ action, cycle, version, ...data });
  await request(app).get(queue).set(at(c)).expect(403);
  await save(reader, 'CLAIM', 0).expect(403);
  const noCode = await request(app).post(queue + '/' + accountId).set(bearer(sales)).send({ action: 'CLAIM', cycle, version: 0 }).expect(403);
  expect(noCode.body.code).toBe('STEP_UP_REQUIRED');
  const result = await Promise.all([save(sales, 'CLAIM', 0), save(fin, 'CLAIM', 0)]);
  expect(result.map(r => r.status).sort()).toEqual([200, 409]);
  const [owner, next] = result[0].status === 200 ? [sales, fin] : [fin, sales];
  const contact = { note: 'Requested a callback', next: addDays(istDate(noon), 1) };
  await save(next, 'CONTACT', 1, contact).expect(403);
  await save(owner, 'CONTACT', 1, contact).expect(200);
  const lookup = async (view: string) => (await request(app).get(queue).query({ view }).set(owner.h).expect(200)).body.items.find((i: any) => i.accountId === accountId);
  expect(await lookup('mine')).toMatchObject({ mine: true, next: contact.next, note: contact.note, contactAt: expect.any(String) });
  await save(owner, 'DECLINE', 2, { note: 'Customer declined the follow-up' }).expect(200);
  expect(await lookup('mine')).toBeUndefined();
  expect(await lookup('declined')).toMatchObject({ declined: true, version: 3 });
  expect(await reminderGate(accountId, cycle, noon)).toMatch(/declined/);
  await save(owner, 'REOPEN', 3, { note: 'Customer requested a callback again' }).expect(200);
  await db.subscription.update({ where: { accountId }, data: { status: 'paused' } });
  expect(await lookup('review')).toMatchObject({ paused: true, attention: true });
  await save(owner, 'CONTACT', 4, contact).expect(409);
  await db.subscription.update({ where: { accountId }, data: { cancelAtPeriodEnd: true } });
  expect(await lookup('review')).toBeUndefined();
  await save(owner, 'CLAIM', 4).expect(409);
  expect(await db.operatorAuditEvent.count({ where: { targetAccountId: accountId, action: { startsWith: 'RENEWAL_' } } })).toBe(4);
});

it('uses account-scoped reminder hours, prevents double sends, and rechecks opt-outs on retries', async () => {
  const c = await company(), other = await company();
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: { trialEndsAt: end } });
  const settings = { trials: true, renewals: false, fromHour: 11, untilHour: 13, version: 0 };
  const save = (v: object) => request(app).put(client + '/reminders').set(at(c)).send(v);
  await save({ ...settings, accountId: other.accountId }).expect(400);
  await save({ ...settings, untilHour: 10 }).expect(400);
  await save(settings).expect(200);
  await save(settings).expect(409);
  expect((await request(app).get(client).set(at(other)).expect(200)).body.preferences.renewals).toBe(true);
  const earlier = new Date(+noon - 2 * 3600000);
  expect((await runTrialReminders(earlier, [accountId])).sent).toBe(0);
  expect((await renewalForCustomer(accountId, earlier)).dates).toEqual([istDate(noon)]);
  const run = () => runTrialReminders(noon, [accountId]);
  const results = await Promise.all([run(), run()]);
  expect(results[0].sent + results[1].sent).toBe(1);
  const mail = await db.emailOutbox.findFirstOrThrow({ where: { accountId, relatedType: 'TrialReminder' } });
  expect((await renewalForCustomer(accountId, noon)).dates).toEqual([addDays(istDate(noon), 1)]);
  expect(await beforeReminder(mail, earlier)).toEqual(new Date(+noon - 3600000));
  expect(await beforeReminder({ ...mail, toEmail: other.email }, noon)).toMatch(/owner changed/);
  await save({ ...settings, trials: false, version: 1 }).expect(200);
  expect((await renewalForCustomer(accountId, noon)).dates).toEqual([]);
  await db.emailOutbox.update({ where: { id: mail.id }, data: { status: 'FAILED', nextAttemptAt: end } });
  expect((await deliver(mail.id))?.status).toBe('SUPPRESSED');
  expect(await beforeReminder(mail, noon)).toMatch(/turned off/);
  await db.accountMembership.updateMany({ where: { accountId, userId: c.userId }, data: { role: 'BILLING_ADMIN' } });
  await save({ ...settings, version: 2 }).expect(403);
});

it('holds suspended accounts for review and issues no renewal invoice while access is paused', async () => {
  const c = await company(), fin = await staff('BILLING');
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: deal });
  await db.account.update({ where: { id: accountId }, data: { suspendedAt: noon } });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 0, skipped: 1 });
  const rows = (await request(app).get(queue).query({ view: 'review' }).set(fin.h).expect(200)).body.items;
  expect(rows.find((i: any) => i.accountId === accountId)).toMatchObject({ paused: true, enabled: false, total: null });
  expect(await reminderGate(accountId, cycle, noon)).toMatch(/plan or billing period/);
});
