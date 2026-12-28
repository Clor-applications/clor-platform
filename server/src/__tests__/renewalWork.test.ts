import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { opsKit, at, rnd, bearer } from './opsTestKit.js';
import { renewalForCustomer } from '../billing/renewalWork.js';
import { saveInvoicing } from '../billing/invoicing.js';
import { runRenewals } from '../billing/renewals.js';
import { periodEnd } from '../services/pricing/deals.js';
import { createDraft, dealLine, issueInvoice, markInvoicePaid, suggestedLines } from '../billing/invoices.js';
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
  const mine = async () => (await request(app).get('/api/ops/my-work').set(fin.h).query({ accountId, kind: 'renewal', view: 'mine' }).expect(200)).body.items;
  expect(await rows('offers')).toMatchObject([{ cycle, total: initial.period.total, attention: true }]);
  await request(app).post(queue + '/' + accountId).set(fin.h).send({ action: 'CLAIM', cycle, version: 0 }).expect(200);
  expect(await mine()).toMatchObject([{ title: expect.stringContaining('Offer ending'), followUp: { cycle, attention: true, version: 1 } }]);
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
  await db.billingInvoiceSend.create({ data: { invoiceId: id, accountId, kind: 'REMINDER', auto: false,
    sentByUserId: fin.userId, toEmail: c.email, outboxId: queued.id, dedupeKey: 'manual-' + queued.id } });
  expect(await beforeReminder({ ...queued, toEmail: other.email }, noon)).toMatch(/recipient changed/);
  expect(await beforeReminder(queued, noon)).toBeNull();
  await markInvoicePaid(id, { reference: 'UTR' + rnd(), paidOn: noon }, fin.userId);
  expect((await deliver(queued.id))?.status).toBe('SUPPRESSED');
  expect(await rows('mine')).toHaveLength(0);
  expect(await mine()).toHaveLength(0);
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

it('retires a stale day count within the same trial step and shows only the safe reason in Ops', async () => {
  const c = await company(), sales = await staff('SALES');
  const accountId = c.accountId;
  const day = 86400000;
  const start = new Date(+noon - 2 * day);
  const trialEndsAt = new Date(+start + 6.75 * day);
  await db.subscription.update({ where: { accountId }, data: { trialEndsAt } });
  expect((await runTrialReminders(start, [accountId])).sent).toBe(1);
  const original = await db.emailOutbox.findFirstOrThrow({ where: { accountId, relatedType: 'TrialReminder' } });
  expect(original.subject).toContain('7 days');
  expect(original.createdAt).toEqual(start);
  const mail = await db.emailOutbox.update({ where: { id: original.id },
    data: { status: 'FAILED', sentAt: null, nextAttemptAt: noon } });
  expect(await beforeReminder(mail, new Date(+start + 60000))).toBeNull();
  expect(await beforeReminder(mail, new Date(+start + day))).toMatch(/countdown/i);
  const stopped = await deliver(mail.id);
  expect(stopped).toMatchObject({ status: 'SUPPRESSED', attempts: mail.attempts, nextAttemptAt: null });
  expect((await deliver(mail.id))?.status).toBe('SUPPRESSED');
  expect((await runTrialReminders(noon, [accountId])).sent).toBe(0);
  await db.emailOutbox.create({ data: { accountId, templateKey: 'billing.trial_ending', status: 'SUPPRESSED',
    toEmail: c.email, subject: 'private subject', bodyText: 'private body', lastError: 'provider private details' } });
  const history = await request(app).get(queue).query({ accountId }).set(sales.h).expect(200);
  expect(history.body.items[0].delivery).toContainEqual(expect.objectContaining({ stoppedBecause: 'TRIAL_COUNTDOWN' }));
  expect(history.text).not.toMatch(/provider private details|private body|private subject|lastError/);
  expect(history.text).not.toContain(c.email);
  expect((await runTrialReminders(new Date(+noon + 2 * day), [accountId])).sent).toBe(1);
});

it('previews only available trial notices without sharing the owner address', async () => {
  const c = await company(), other = await company();
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: { trialEndsAt: end } });
  const preview = () => renewalForCustomer(accountId, noon);
  expect((await preview()).dates).toEqual([istDate(noon)]);
  const stop = (templateKey: string, email = c.email) => db.emailOptOut.create({ data: { email, templateKey } });
  await stop('billing.trial_ending', other.email);
  expect((await preview()).dates).toEqual([istDate(noon)]);
  await stop('billing.trial_ending');
  const after = await preview();
  expect(after.dates).toEqual([istDate(end)]);
  expect(after).toMatchObject({ trialNotice: 'ENDED' });
  expect(JSON.stringify(after)).not.toContain(c.email);
  await stop('billing.trial_ended');
  expect(await preview()).toMatchObject({ dates: [], trialNotice: 'UNAVAILABLE' });
  expect(await renewalForCustomer(accountId, new Date(+end + 8 * 86400000))).not.toHaveProperty('trialNotice');
  await db.emailOptOut.deleteMany({ where: { email: c.email } });
  await db.user.update({ where: { id: c.userId }, data: { isActive: false } });
  expect(await preview()).toMatchObject({ dates: [], trialNotice: 'UNAVAILABLE' });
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

it('shares one trial callback between My work and Renewals, keeps the date in India and closes both views', async () => {
  const { accountId } = await company();
  const sales = await staff('SALES'), billing = await staff('BILLING'), support = await staff('SUPPORT');
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end, planName: 'First month' } });
  const work = async (actor = sales, params = {}) =>
    (await request(app).get('/api/ops/my-work').set(actor.h).query({ accountId, kind: 'renewal', ...params }).expect(200)).body;
  const details = async () => (await request(app).get(queue).set(sales.h).query({ accountId }).expect(200)).body.items;
  const trial = 'trial:' + istDate(end);
  expect((await work(support)).items).toEqual([]);
  expect((await work(sales, { kind: 'all' })).items).toEqual([]);
  const first = await work(sales, { kind: 'all', withRenewals: '1', view: 'unassigned', q: 'First month' });
  expect(first.items).toMatchObject([{ accountId, kind: 'renewal', unassigned: true, followUp: { cycle: trial, version: 0 } }]);
  expect(await details()).toMatchObject([{ accountId, cycle: trial, mine: false }]);
  const save = (actor: typeof sales, version: number, action: string, extra = {}) => request(app).post(queue + '/' + accountId)
    .set(actor.h).send({ action, cycle: trial, version, ...extra });
  await save(support, 0, 'CLAIM').expect(403);
  const claims = await Promise.all([save(sales, 0, 'CLAIM'), save(billing, 0, 'CLAIM')]);
  expect(claims.map(r => r.status).sort()).toEqual([200, 409]);
  const [owner, other] = claims[0].status === 200 ? [sales, billing] : [billing, sales];
  expect((await work(other, { view: 'mine' })).total).toBe(0);
  expect((await work(owner, { view: 'mine' })).counts).toMatchObject({ all: 1, mine: 1, unassigned: 0 });
  const note = 'Private callback note';
  await save(owner, 1, 'CONTACT', { note, next: istDate(new Date()) }).expect(200);
  const due = await work(owner, { view: 'due' });
  expect(due.items).toMatchObject([{ timing: 'today', mine: true, followUp: { cycle: trial, version: 2, contactAt: expect.any(String) } }]);
  expect(JSON.stringify(due)).not.toContain(note);
  expect((await work(owner, { view: 'overdue' })).total).toBe(0);
  await db.renewalFollowUp.update({ where: { accountId_cycle: { accountId, cycle: trial } }, data: { nextAt: new Date(Date.now() - 2 * 86400000) } });
  expect((await work(owner, { view: 'overdue' })).items).toMatchObject([{ timing: 'overdue', mine: true }]);
  expect(await details()).toMatchObject([{ accountId, version: 2, note }]);
  await save(owner, 2, 'DECLINE', { note: 'No more calls this period' }).expect(200);
  expect((await work()).total).toBe(0);
  expect(await details()).toEqual([]);
  await save(other, 2, 'CLAIM').expect(409);
  await save(owner, 3, 'REOPEN', { note: 'Client requested a call' }).expect(200);
  expect((await work(owner, { view: 'mine' })).total).toBe(1);
  await db.subscription.update({ where: { accountId }, data: { status: 'active', currentPeriodEnd: null } });
  expect((await work()).total).toBe(0);
  await save(owner, 4, 'CONTACT', { note, next: istDate(end) }).expect(409);
});

it('keeps a promised callback after the trial window, then removes it on cancellation', async () => {
  const { accountId } = await company();
  const sales = await staff('SALES');
  const oldEnd = new Date(Date.now() - 14 * 86400000);
  const cycle = 'trial:' + istDate(oldEnd);
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: oldEnd } });
  const work = async () => (await request(app).get('/api/ops/my-work').set(sales.h).query({ accountId, kind: 'renewal' }).expect(200)).body.items;
  const list = async () => (await request(app).get(queue).set(sales.h).query({ accountId }).expect(200)).body.items;
  expect(await work()).toEqual([]);
  await db.renewalFollowUp.create({ data: { accountId, cycle, ownerId: sales.userId, nextAt: noon } });
  expect(await work()).toMatchObject([{ title: expect.stringContaining('Trial ended'), timing: 'today', mine: true }]);
  expect(await list()).toMatchObject([{ accountId, cycle, mine: true }]);
  await db.subscription.update({ where: { accountId }, data: { cancelAtPeriodEnd: true } });
  expect(await work()).toEqual([]);
  expect(await list()).toEqual([]);
});

it('keeps a trial callback and private note when its previous owner loses billing access', async () => {
  const { accountId } = await company(), sales = await staff('SALES'), billing = await staff('BILLING');
  const cycle = 'trial:' + istDate(end);
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const note = 'Discuss requested apps on Friday';
  const current = await db.renewalFollowUp.create({ data: { accountId, cycle, ownerId: billing.userId, nextAt: noon, note } });
  const handover = async (actor = sales) => (await request(app).get('/api/ops/my-work').set(actor.h)
    .query({ accountId, kind: 'renewal', view: 'handover' }).expect(200)).body;
  expect((await handover()).total).toBe(0);
  await db.platformOperator.update({ where: { userId: billing.userId }, data: { role: 'SUPPORT' } });
  expect((await handover(billing)).total).toBe(0);
  const pending = await handover();
  expect(pending.items).toMatchObject([{ kind: 'renewal', needsHandover: true, unassigned: false }]);
  expect(JSON.stringify(pending)).not.toContain(note);
  await request(app).post(queue + '/' + accountId).set(sales.h).send({ action: 'CLAIM', cycle, version: current.version }).expect(200);
  expect((await handover()).total).toBe(0);
  expect(await db.renewalFollowUp.findUnique({ where: { accountId_cycle: { accountId, cycle } } }))
    .toMatchObject({ ownerId: sales.userId, note, nextAt: noon });
});

it('extends the reviewed trial once and keeps the callback, client date and later refusal together', async () => {
  const c = await company('extend'), sales = await staff('SALES'), billing = await staff('BILLING');
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const original = 'trial:' + istDate(end);
  const followUp = (body: object) => request(app).post(queue + '/' + accountId).set(sales.h).send(body);
  await followUp({ action: 'CLAIM', version: 0, cycle: original }).expect(200);
  const note = 'Private callback for the agreed date';
  await followUp({ action: 'CONTACT', version: 1, cycle: original, next: istDate(noon), note }).expect(200);
  const base = '/api/ops/accounts/' + accountId;
  const review = async () => (await request(app).get(base).set(sales.h).expect(200)).body.subscription;
  const first = await review();
  const row = (await request(app).get('/api/ops/accounts').query({ q: c.email, status: 'trialing' }).set(billing.h).expect(200)).body.accounts[0];
  expect(row).toMatchObject({ id: accountId, trialVersion: first.trialVersion, trialEndsAt: first.trialEndsAt });
  const extend = (sub: typeof first, actor = billing) => request(app).post(base + '/extend-trial').set(actor.h)
    .send({ days: 7, reason: 'One more week requested', reviewedEnd: sub.trialEndsAt, trialVersion: sub.trialVersion });
  await request(app).post(base + '/extend-trial').set(sales.h).send({ days: 7, reason: 'Missing review' }).expect(409);
  await extend({ ...row, trialEndsAt: null }).expect(409);
  const changed = (await extend(row).expect(200)).body;
  expect(Date.parse(changed.trialEndsAt)).toBe(+end + 7 * 86400000);
  await extend(first, sales).expect(409);
  await extend(row).expect(409);
  const next = 'trial:' + addDays(istDate(end), 7);
  const detail = (await request(app).get(queue).set(sales.h).query({ accountId }).expect(200)).body.items;
  expect(detail).toMatchObject([{ cycle: next, version: 3, next: istDate(noon), mine: true, note }]);
  const mine = async () => (await request(app).get('/api/ops/my-work').set(sales.h).query({ accountId, kind: 'renewal', view: 'mine' }).expect(200)).body.items;
  expect(await mine()).toMatchObject([{ timing: 'today', followUp: { cycle: next } }]);
  await followUp({ action: 'DECLINE', version: 2, cycle: original, note }).expect(409);
  expect(await db.operatorAuditEvent.count({ where: { targetAccountId: accountId, action: 'TRIAL_EXTENDED' } })).toBe(1);
  expect(await db.authEvent.count({ where: { accountId, eventType: 'OPERATOR_TRIAL_EXTENDED' } })).toBe(1);
  await followUp({ action: 'DECLINE', version: 3, cycle: next, note }).expect(200);
  const second = await review();
  await extend(second, sales).expect(200);
  const date = addDays(istDate(end), 14);
  const owner = (await request(app).get(client).set(at(c)).expect(200)).body;
  expect(owner).toMatchObject({ period: { trial: true, date }, declined: true, dates: [] });
  expect(JSON.stringify(owner)).not.toContain(note);
  expect(await reminderGate(accountId, 'trial:' + date, noon)).toMatch(/declined/);
  expect(await mine()).toEqual([]);
  expect((await request(app).get('/api/account/overview').set(at(c)).expect(200)).body.renewal.endsAt)
    .toBe(new Date(+end + 14 * 86400000).toISOString());
}, 90000);

it('keeps a refusal findable beyond 30 days and restores only a requested callback without changing email choices', async () => {
  const c = await company('longtrial'), sales = await staff('SALES'), reader = await staff('READ_ONLY');
  const { accountId } = c;
  const sub = await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const save = (body: object, actor = sales) => request(app).post(queue + '/' + accountId).set(actor.h).send(body);
  const list = async (view: string) => (await request(app).get(queue).set(sales.h).query({ accountId, view }).expect(200)).body.items;
  const work = async () => (await request(app).get('/api/ops/my-work').set(sales.h)
    .query({ accountId, kind: 'renewal' }).expect(200)).body.items;
  const current = 'trial:' + istDate(end);
  await save({ action: 'CLAIM', version: 0, cycle: current }).expect(200);
  await save({ action: 'DECLINE', version: 1, cycle: current, note: 'Stop follow-ups for this trial' }).expect(200);
  await request(app).post('/api/ops/accounts/' + accountId + '/extend-trial').set(sales.h)
    .send({ days: 60, reason: 'More time to evaluate', reviewedEnd: end, trialVersion: sub.updatedAt }).expect(200);
  const later = 'trial:' + addDays(istDate(end), 60);
  expect(await list('declined')).toMatchObject([{ cycle: later, declined: true, version: 3, enabled: false }]);
  expect(await list('all')).toEqual([]);
  expect(await work()).toEqual([]);
  expect(await reminderGate(accountId, later, noon)).toMatch(/declined/);
  const pref = { trials: false, renewals: true, fromHour: 10, untilHour: 18, version: 0 };
  await request(app).put(client + '/reminders').set(at(c)).send(pref).expect(200);
  const next = addDays(istDate(noon), 2);
  const reopen = { action: 'REOPEN', cycle: later, version: 3, next, note: 'Asked to call on Friday' };
  await save(reopen, reader).expect(403);
  await save({ ...reopen, next: addDays(istDate(noon), -1) }).expect(400);
  await db.account.update({ where: { id: accountId }, data: { suspendedAt: noon } });
  await save(reopen).expect(409);
  await db.account.update({ where: { id: accountId }, data: { suspendedAt: null } });
  await save(reopen).expect(200);
  await save(reopen).expect(409);
  expect(await list('declined')).toEqual([]);
  expect(await list('mine')).toMatchObject([{ cycle: later, next, version: 4, declined: false, enabled: false }]);
  const assigned = await work();
  expect(assigned).toMatchObject([{ mine: true, timing: 'later' }]);
  expect(Date.parse(assigned[0].dueAt)).toBe(Date.parse(next + 'T00:00:00+05:30'));
  expect(await reminderGate(accountId, later, noon)).toMatch(/turned off/);
  const preview = (await request(app).get(client).set(at(c)).expect(200)).body;
  expect(preview).toMatchObject({ declined: false, preferences: { trials: false }, dates: [] });
  expect(JSON.stringify(preview)).not.toContain(reopen.note);
  expect(await db.operatorAuditEvent.count({ where: { targetAccountId: accountId, action: 'RENEWAL_REOPEN' } })).toBe(1);
}, 90000);

it('rolls back the extension if another record already uses the destination trial date', async () => {
  const { accountId } = await company('conflict'), billing = await staff('BILLING');
  const sub = await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const future = 'trial:' + addDays(istDate(end), 7);
  await db.renewalFollowUp.create({ data: { accountId, cycle: future, ownerId: billing.userId, refusedAt: noon } });
  const refused = await request(app).post('/api/ops/accounts/' + accountId + '/extend-trial').set(billing.h)
    .send({ days: 7, reason: 'Requested extension', reviewedEnd: end, trialVersion: sub.updatedAt }).expect(409);
  expect(refused.body.code).toBe('FOLLOW_UP_CONFLICT');
  expect((await db.subscription.findUniqueOrThrow({ where: { accountId } })).trialEndsAt).toEqual(end);
  expect(await db.renewalFollowUp.findMany({ where: { accountId } })).toMatchObject([{ cycle: future, refusedAt: noon }]);
  expect(await db.operatorAuditEvent.count({ where: { targetAccountId: accountId, action: 'TRIAL_EXTENDED' } })).toBe(0);
});

it('shows the later price with current add-ons to both roles only while a discount still covers the next period', async () => {
  const c = await company(), fin = await staff('BILLING');
  const accountId = c.accountId;
  const update = (data: object) => db.subscription.update({ where: { accountId }, data });
  const preview = async () => (await request(app).get(client).set(at(c)).expect(200)).body.period;
  const later = new Date(+end + 365 * 86400000);
  await update({ ...deal, offerEndsAt: later });
  await db.subscriptionAddOn.create({ data: { accountId, createdByUserId: fin.userId, appCode: 'people', planCode: 'team', planName: 'Team', unit: 'USER', quantity: 1, listAmount: 20000 } });
  const quoted = await preview();
  expect(quoted).toMatchObject({ regular: false, subtotal: 110001, offerEnds: istDate(later), afterOffer: { subtotal: 140001 } });
  const list = await request(app).get(queue).set(fin.h).query({ accountId }).expect(200);
  expect(list.body.items).toMatchObject([{ accountId, total: quoted.total, afterOffer: quoted.afterOffer }]);
  await update({ offerEndsAt: end });
  const regular = await preview();
  expect(regular.afterOffer).toBeNull();
  expect(quoted.afterOffer).toEqual({ subtotal: regular.subtotal, tax: regular.tax, total: regular.total });
  for (const state of [{ status: 'paused' }, { cancelAtPeriodEnd: true }, { offerEndsAt: null }, { listAmount: null }, { offerCode: null }, { status: 'trialing' }]) {
    await update({ ...deal, cancelAtPeriodEnd: false, offerEndsAt: later, ...state });
    expect((await preview()).afterOffer).toBeNull();
  }
  expect(await db.billingInvoice.count({ where: { accountId } })).toBe(0);
  await update({ ...deal, offerEndsAt: later });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 1 });
  const issued = await preview();
  expect(issued).toMatchObject({ invoice: { status: 'ISSUED' }, total: quoted.total, afterOffer: quoted.afterOffer });
  await update({ periodAmount: 81000 });
  expect(await preview()).toMatchObject({ total: quoted.total, afterOffer: null });
});

it('distinguishes a fully discounted period from an unknown price and leaves the subscription unchanged', async () => {
  const { accountId } = await company();
  await db.subscription.update({ where: { accountId }, data: { ...deal, offerEndsAt: new Date(+end + 365 * 86400000), periodAmount: 0 } });
  const { period } = await renewalForCustomer(accountId, noon);
  expect(period).toMatchObject({ subtotal: 0, total: 0, tax: 0, invoice: null, afterOffer: { subtotal: 120001 } });
  expect((await db.subscription.findUniqueOrThrow({ where: { accountId } })).periodAmount).toBe(0);
});

it('renews a fully covered offer once at the boundary, then bills only the first regular period', async () => {
  const { accountId } = await company('covered');
  const asker = await staff('BILLING'), approver = await staff('BILLING');
  const plan = (await request(app).post('/api/ops/custom-plans').set(asker.h).send({
    accountId, name: 'Practice plan', apps: ['accounting'], unit: 'USER', includedUnits: 5, monthlyPrice: 100000,
    monthlyExtra: 10000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false,
  }).expect(201)).body.plan;
  const code = 'FREE' + rnd().toUpperCase();
  await request(app).post('/api/ops/offers').set(asker.h).send({
    code, name: 'Two covered months', kind: 'PERCENT', value: 100, durationPeriods: 2,
  }).expect(201);
  const ask = await request(app).post('/api/ops/accounts/' + accountId + '/deal').set(asker.h).send({
    source: 'custom', ref: plan.id, period: 'MONTHLY', quantity: 5, offerCode: code, reason: 'Two months of onboarding', draftInvoice: false,
  }).expect(202);
  await request(app).post('/api/ops/approvals/' + ask.body.approval.id + '/approve').set(approver.h).send({}).expect(200);
  const subscription = () => db.subscription.findUniqueOrThrow({ where: { accountId } });
  const sub = await subscription(), start = sub.currentPeriodEnd!, finish = sub.offerEndsAt!;
  expect(sub).toMatchObject({ status: 'active', periodAmount: 0, listAmount: 100000 });
  const before = new Date(+start - 86400000);
  await runRenewals(before, [accountId]);
  expect(await subscription()).toEqual(sub);
  await request(app).post('/api/ops/invoicing/renewals/run').set(approver.h).send({
    reviewed: [{ accountId, renewsOn: istDate(start), version: sub.updatedAt, total: 100000 }],
  }).expect(409);
  expect(await subscription()).toEqual(sub);
  const runs = await Promise.all([runRenewals(start, [accountId]), runRenewals(start, [accountId], 'coveredOnly')]);
  expect(await subscription()).toMatchObject({ currentPeriodStart: start, currentPeriodEnd: finish, offerEndsAt: finish });
  expect(runs.map(r => r.covered).sort()).toEqual([0, 1]);
  expect(await db.accountEntitlement.findUnique({ where: { accountId } })).toMatchObject({ validUntil: finish, status: 'ACTIVE' });
  expect(await db.operatorAuditEvent.count({ where: { action: 'RENEWAL_OFFER_COVERED', targetAccountId: accountId } })).toBe(1);
  expect(await db.billingInvoice.count({ where: { accountId } })).toBe(0);
  expect(await db.emailOutbox.count({ where: { accountId, templateKey: 'billing.renewal_invoice' } })).toBe(0);
  expect(await renewalForCustomer(accountId, start)).toMatchObject({ period: { date: istDate(finish), regular: true, subtotal: 100000 }, dates: [] });
  expect(await runRenewals(new Date(+finish - 86400000), [accountId])).toMatchObject({ issued: 1, covered: 0 });
  expect(await db.billingInvoice.findMany({ where: { accountId } })).toMatchObject([{ status: 'ISSUED', renewalFor: istDate(finish), subtotal: 100000 }]);
});

it('keeps a covered offer out of the issue count, protects holds and still invoices chargeable add-ons', async () => {
  const { accountId } = await company(), fin = await staff('BILLING');
  const covered = { ...deal, offerId: 'test', trialEndsAt: null, periodAmount: 0, offerEndsAt: null };
  const update = (data: object) => db.subscription.update({ where: { accountId }, data });
  const row = async () => (await request(app).get('/api/ops/invoicing/renewals').set(fin.h).expect(200)).body.upcoming.find((r: any) => r.accountId === accountId);
  await update(covered);
  expect(await row()).toMatchObject({ covered: true, dueNow: false });
  const run = () => runRenewals(end, [accountId]);
  for (const state of [{ cancelAtPeriodEnd: true }, { status: 'paused' }, { gatewaySubscriptionId: 'managed' }, { currency: 'USD' }, { planName: null }, { listAmount: null }]) {
    const before = await update({ ...covered, cancelAtPeriodEnd: false, gatewaySubscriptionId: null, currency: 'INR', ...state });
    await run();
    expect(await db.subscription.findUnique({ where: { accountId } })).toEqual(before);
  }
  await update(covered);
  await db.account.update({ where: { id: accountId }, data: { suspendedAt: noon } });
  expect(await run()).toMatchObject({ covered: 0 });
  await db.account.update({ where: { id: accountId }, data: { suspendedAt: null } });
  const hold = await db.billingInvoice.create({ data: { accountId, paymentReviewId: 'pending' } });
  expect(await run()).toMatchObject({ covered: 0 });
  await db.billingInvoice.update({ where: { id: hold.id }, data: { paymentReviewId: null, source: 'RENEWAL', renewalFor: istDate(end), total: 100000 } });
  expect(await run()).toMatchObject({ covered: 0, issued: 0 });
  expect(await db.billingInvoice.findUnique({ where: { id: hold.id } })).toMatchObject({ status: 'DRAFT' });
  await db.billingInvoice.delete({ where: { id: hold.id } });
  await db.subscriptionAddOn.create({ data: { accountId, createdByUserId: fin.userId, appCode: 'people', planCode: 'team', planName: 'Team', unit: 'USER', quantity: 1, listAmount: 20000 } });
  expect(await row()).toMatchObject({ covered: false, dueNow: true });
  expect(await runRenewals(end, [accountId], 'coveredOnly')).toMatchObject({ issued: 0, covered: 0 });
  expect(await run()).toMatchObject({ issued: 1, covered: 0 });
  expect(await db.billingInvoice.findMany({ where: { accountId } })).toMatchObject([{ subtotal: 20000 }]);
  expect(await db.subscription.findUnique({ where: { accountId } })).toMatchObject({ currentPeriodEnd: end });
});

it('honours the automatic switch and the leap-year boundary on a covered yearly plan', async () => {
  const { accountId } = await company(), fin = await staff('BILLING');
  const year = (Math.ceil((end.getUTCFullYear() + 1) / 4) * 4);
  const start = new Date(Date.UTC(year, 1, 29)), finish = new Date(Date.UTC(year + 1, 1, 28));
  const sub = await db.subscription.update({ where: { accountId }, data: {
    ...deal, trialEndsAt: null, periodAmount: 0, offerId: 'test', offerEndsAt: null, currentPeriodEnd: start,
  } });
  const run = () => runRenewals(start, [accountId], 'coveredOnly');
  await saveInvoicing({ renewalsOn: false }, fin.userId);
  try {
    expect(await run()).toMatchObject({ issued: 0, covered: 0 });
    expect(await db.subscription.findUnique({ where: { accountId } })).toEqual(sub);
  } finally {
    await saveInvoicing({ renewalsOn: true }, fin.userId);
  }
  expect(await run()).toMatchObject({ issued: 0, covered: 1 });
  expect(await db.subscription.findUnique({ where: { accountId } })).toMatchObject({ currentPeriodStart: start, currentPeriodEnd: finish });
});

it('reaches covered and paid renewals past 500 earlier accounts even on a repeat run', async () => {
  const past = new Date(+noon - 86400000);
  const accounts = Array.from({ length: 500 }, (_, index) => ({ id: 'batch-' + rnd() + '-' + index, name: 'On hold', suspendedAt: past }));
  const ids = accounts.map(a => a.id);
  await db.account.createMany({ data: accounts });
  const free = await company('coveredlate'), paid = await company('paidlate');
  const offer = { ...deal, trialEndsAt: null, periodAmount: 0, offerId: 'batch-test', offerEndsAt: null };
  try {
    await db.subscription.createMany({ data: ids.map(accountId => ({ ...offer, accountId, currentPeriodEnd: past })) });
    await db.subscription.update({ where: { accountId: free.accountId }, data: { ...offer, currentPeriodEnd: noon } });
    await db.subscription.update({ where: { accountId: paid.accountId }, data: deal });
    const scope = [...ids, free.accountId, paid.accountId];
    const viewer = await staff('READ_ONLY');
    const listPage = async (page: number) => (await request(app).get('/api/ops/invoicing/renewals').query({ page }).set(viewer.h).expect(200)).body;
    const first = await listPage(0), second = await listPage(1);
    expect(first.more).toBe(true);
    expect(first.upcoming).toHaveLength(25);
    expect(new Set([...first.upcoming, ...second.upcoming].map(row => row.accountId)).size).toBe(50);
    expect(second.upcoming.every((r: any) => r.paused && !r.dueNow)).toBe(true);
    expect(await runRenewals(noon, scope, 'coveredOnly')).toMatchObject({ skipped: 500, covered: 1, issued: 0 });
    expect(await runRenewals(noon, scope)).toMatchObject({ skipped: 500, covered: 0, issued: 1 });
    expect(await runRenewals(noon, scope)).toMatchObject({ skipped: 501, covered: 0, issued: 0 });
    expect(await db.billingInvoice.count({ where: { accountId: { in: scope } } })).toBe(1);
    expect(await db.operatorAuditEvent.count({ where: { targetAccountId: free.accountId, action: 'RENEWAL_OFFER_COVERED' } })).toBe(1);
  } finally {
    await db.subscription.deleteMany({ where: { accountId: { in: ids } } });
    await db.account.deleteMany({ where: { id: { in: ids } } });
  }
}, 60000);

it('only issues the reviewed page of renewals and rejects changed prices, older tabs and repeat approvals', async () => {
  const a = await company('review'), b = await company('unreviewed'), billing = await staff('BILLING');
  const route = '/api/ops/invoicing/renewals';
  const set = (accountId: string, amount: number) => db.subscription.update({ where: { accountId }, data: {
    ...deal, offerEndsAt: null, periodAmount: amount, currentPeriodEnd: new Date(Date.now() - 5 * 86400000),
  } });
  const submit = (body: object) => request(app).post(route + '/run').set(billing.h).send(body);
  const review = async () => {
    const list = (await request(app).get(route).set(billing.h).query({ page: 0 }).expect(200)).body;
    const { accountId, version, renewsOn, total } = list.upcoming.find((r: any) => r.accountId === a.accountId);
    return { reviewed: [{ accountId, version, renewsOn, total }] };
  };
  await set(a.accountId, 50000);
  const old = await review();
  await set(b.accountId, 70000);
  await set(a.accountId, 60000);
  await submit({}).expect(409);
  await request(app).post(route + '/run').set((await staff('READ_ONLY')).h).send(old).expect(403);
  await submit(old).expect(409);
  const fresh = await review();
  expect(fresh.reviewed[0].total).toBe(60000);
  await submit({ reviewed: [...fresh.reviewed, ...fresh.reviewed] }).expect(400);
  await submit({ reviewed: [{ ...fresh.reviewed[0], total: 1 }] }).expect(409);
  expect(await db.billingInvoice.count({ where: { accountId: { in: [a.accountId,b.accountId] } } })).toBe(0);
  expect((await submit(fresh).expect(200)).body).toMatchObject({ issued: 1, skipped: 0 });
  await submit(fresh).expect(409);
  expect(await db.billingInvoice.findMany({ where: { accountId: { in: [a.accountId,b.accountId] } } })).toMatchObject([{ accountId: a.accountId, total: 60000, status: 'ISSUED' }]);
  expect(await db.emailOutbox.count({ where: { accountId: b.accountId, templateKey: 'billing.renewal_invoice' } })).toBe(0);
});

it('holds an expired offer with no regular price across the client, staff, add-ons and both renewal runs', async () => {
  const c = await company(), fin = await staff('BILLING');
  const { accountId } = c;
  const update = (data: object) => db.subscription.update({ where: { accountId }, data });
  const sub = await update({ ...deal, listAmount: null });
  await db.subscriptionAddOn.create({ data: { accountId, createdByUserId: fin.userId, appCode: 'people', planCode: 'team', planName: 'Team', unit: 'USER', quantity: 1, listAmount: 20000 } });
  const preview = async () => (await request(app).get(client).set(at(c)).expect(200)).body.period;
  const review = async () => (await request(app).get(queue).set(fin.h).query({ accountId, view: 'review' }).expect(200)).body.items;
  expect(await preview()).toMatchObject({ total: null, base: null, subtotal: null, priceCheck: true, invoice: null });
  expect(await review()).toMatchObject([{ accountId, priceCheck: true, attention: true, total: null }]);
  expect((await suggestedLines(accountId))[0].amount).toBe(90001);
  const upcoming = (await request(app).get('/api/ops/invoicing/renewals').set(fin.h).expect(200)).body.upcoming;
  expect(upcoming.find(r => r.accountId === accountId)).toMatchObject({ priceCheck: true, covered: false, dueNow: false, total: null });
  const manual = { reviewed: [{ accountId, renewsOn: istDate(end), total: 110001, version: sub.updatedAt.toISOString() }] };
  await request(app).post('/api/ops/invoicing/renewals/run').set(fin.h).send(manual).expect(409);
  for (const amount of [90001, 0]) {
    await update({ periodAmount: amount });
    expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 0, covered: 0, skipped: 1 });
  }
  expect(await db.billingInvoice.count({ where: { accountId } })).toBe(0);
  expect(await db.emailOutbox.count({ where: { accountId, templateKey: 'billing.renewal_invoice' } })).toBe(0);
  expect((await db.subscription.findUniqueOrThrow({ where: { accountId } })).currentPeriodEnd).toEqual(end);
  await update({ periodAmount: 90001, offerEndsAt: new Date(+noon - 86400000) });
  expect(await suggestedLines(accountId)).toEqual([]);
  await update({ periodAmount: 90001, offerEndsAt: new Date(+end + 1) });
  expect(await preview()).toMatchObject({ subtotal: 110001, priceCheck: false, afterOffer: null });
  await update({ offerEndsAt: end, listAmount: deal.listAmount });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 1 });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 0 });
  await update({ listAmount: null });
  expect(await preview()).toMatchObject({ subtotal: 140001, priceCheck: false, invoice: { status: 'ISSUED' } });
  expect(await db.billingInvoice.count({ where: { accountId } })).toBe(1);
});

it('keeps a renewal draft unnumbered when its regular price disappears before staff issue it', async () => {
  const { accountId } = await company(), fin = await staff('BILLING');
  const sub = await db.subscription.update({ where: { accountId }, data: deal });
  const first = istDate(end);
  const draft = await createDraft({ accountId, lines: [dealLine(sub, end)!], periodStart: first,
    periodEnd: addDays(istDate(periodEnd(end, 'YEARLY')), -1), months: 12,
  }, null, { source: 'RENEWAL', renewalFor: first });
  await db.subscription.update({ where: { accountId }, data: { listAmount: null } });
  await expect(issueInvoice(draft.id, fin.userId)).rejects.toMatchObject({ code: 'RENEWAL_CHANGED' });
  expect(await db.billingInvoice.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT', number: null });
  expect(await runRenewals(end, [accountId])).toMatchObject({ issued: 0, skipped: 1 });
  expect((await renewalForCustomer(accountId, noon)).period).toMatchObject({ total: null, priceCheck: true, invoice: null });
  await db.subscription.update({ where: { accountId }, data: { listAmount: deal.listAmount } });
  expect(await runRenewals(end, [accountId])).toMatchObject({ issued: 1 });
  expect(await db.billingInvoice.findMany({ where: { accountId } })).toMatchObject([{ id: draft.id, status: 'ISSUED' }]);
});

it('retries an interrupted draft only while its saved period and prices still agree', async () => {
  const { accountId } = await company();
  const sub = await db.subscription.update({ where: { accountId }, data: deal });
  const first = istDate(end);
  const draft = await createDraft({
    accountId, lines: [dealLine(sub, end)!], periodStart: first,
    periodEnd: addDays(istDate(periodEnd(end, 'YEARLY')), -1), months: 12,
  }, null, { source: 'RENEWAL', renewalFor: first });
  await db.subscription.update({ where: { accountId }, data: { listAmount: 130000 } });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 0, skipped: 1 });
  expect(await db.billingInvoice.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT', number: null });
  await db.subscription.update({ where: { accountId }, data: { listAmount: deal.listAmount } });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 1 });
  expect(await db.billingInvoice.findMany({ where: { accountId } })).toMatchObject([{ id: draft.id, status: 'ISSUED', subtotal: deal.listAmount }]);
});

it('warns both sides about a renewal payment link without treating it as a payment or disclosing it', async () => {
  const c = await company(), other = await company(), sales = await staff('SALES');
  const accountId = c.accountId;
  await db.subscription.update({ where: { accountId }, data: { ...deal, offerCode: null, offerEndsAt: null, periodAmount: 120001 } });
  expect(await runRenewals(noon, [accountId])).toMatchObject({ issued: 1 });
  const { id } = await db.billingInvoice.findFirstOrThrow({ where: { accountId, source: 'RENEWAL' } });
  const preview = async () => (await request(app).get(client).set(at(c)).expect(200)).body.period.invoice;
  const review = async () => (await request(app).get(queue).query({ accountId, view: 'review' }).set(sales.h).expect(200)).body.items;
  const work = async () => (await request(app).get('/api/ops/my-work').query({ accountId, kind: 'renewal' }).set(sales.h).expect(200)).body.items;
  expect(await review()).toEqual([]);
  const mail = () => db.emailOutbox.count({ where: { accountId } });
  const before = await mail();
  await db.billingInvoice.update({ where: { id }, data: { payLinkId: 'private-link-id', payLinkUrl: 'https://example.test/private-link-url' } });
  const [customer, renewals, tasks] = await Promise.all([preview(), review(), work()]);
  expect(customer).toMatchObject({ id, status: 'ISSUED', held: false, paymentStarted: true });
  expect(renewals).toMatchObject([{ attention: true, invoice: customer }]);
  expect(tasks).toMatchObject([{ followUp: { attention: true }, title: expect.stringContaining('Check payment') }]);
  expect(JSON.stringify([customer, renewals, tasks])).not.toMatch(/private-link|payLinkUrl|payLinkId/);
  await request(app).get('/api/billing/invoices/' + id).set(at(other)).expect(404);
  await db.billingInvoice.update({ where: { id }, data: { paymentReviewId: 'review' } });
  expect(await preview()).toMatchObject({ held: true, paymentStarted: false });
  expect(await work()).toMatchObject([{ title: expect.stringContaining('Payment under review') }]);
  await db.billingInvoice.update({ where: { id }, data: { status: 'VOID', paymentReviewId: null } });
  expect(await preview()).toMatchObject({ status: 'VOID', paymentStarted: false });
  expect((await work())[0].title).not.toContain('Check payment');
  expect(await mail()).toBe(before);
});

it('hands over one overdue renewal with the original contact, protects refusal and rejects stale or ineligible replacements', async () => {
  const c = await company(), sales = await staff('SALES'), finance = await staff('BILLING'), former = await staff('SALES');
  const support = await staff('SUPPORT'), viewer = await staff('READ_ONLY');
  const { accountId } = c;
  await db.subscription.update({ where: { accountId }, data: deal });
  const nextAt = new Date(+noon - 86400000), contactAt = new Date(+noon - 2 * 86400000);
  const note = 'Please call after lunch';
  await db.renewalFollowUp.create({ data: { accountId, cycle, ownerId: former.userId, contactAt, nextAt, note } });
  await db.platformOperator.update({ where: { userId: former.userId }, data: { active: false } });
  await db.user.updateMany({ where: { id: { in: [sales.userId, finance.userId] } }, data: { fullName: 'Mira Shah' } });
  const team = queue + '/team';
  for (const who of [viewer, support]) {
    await request(app).get(team).set(who.h).expect(403);
    const rows = await request(app).get(queue).query({ accountId }).set(who.h).expect(200);
    expect(rows.body.items[0]).not.toHaveProperty('ownerId');
  }
  const owners = (await request(app).get(team).set(finance.h).expect(200)).body.team;
  for (const person of [sales, finance]) expect(owners).toContainEqual(expect.objectContaining({ userId: person.userId, name: expect.stringContaining(person.email) }));
  for (const person of [former, viewer, support]) expect(owners).not.toContainEqual(expect.objectContaining({ userId: person.userId }));
  const myWork = async (op: typeof sales, view: string) => (await request(app).get('/api/ops/my-work').set(op.h)
    .query({ kind: 'renewal', accountId, view }).expect(200)).body.items;
  expect(await myWork(sales, 'handover')).toMatchObject([{ timing: 'overdue', needsHandover: true }]);
  const url = queue + '/' + accountId;
  const input = { action: 'TRANSFER', cycle, ownerId: finance.userId, previousOwnerId: former.userId, version: 1 };
  const save = (patch = {}, op = sales) => request(app).post(url).set(op.h).send({ ...input, ...patch });
  await request(app).post(url).set(at(c)).send(input).expect(403);
  await request(app).post(url).set(bearer(sales)).send(input).expect(403);
  await save({}, viewer).expect(403);
  await save({}, support).expect(403);
  for (const patch of [{ next: istDate(noon) }, { note }, { previousOwnerId: undefined }]) await save(patch).expect(400);
  for (const patch of [{ cycle: 'trial:' + istDate(end) }, { previousOwnerId: null }, { ownerId: former.userId }, { ownerId: support.userId }]) await save(patch).expect(409);
  await db.user.update({ where: { id: finance.userId }, data: { totpEnabledAt: null } });
  await save().expect(409);
  await db.user.update({ where: { id: finance.userId }, data: { totpEnabledAt: new Date() } });
  const preview = async () => (await request(app).get(client).set(at(c)).expect(200)).body;
  const before = await preview();
  const attempts = await Promise.all([save(), save({ ownerId: sales.userId }, finance)]);
  expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
  const [winner, other] = attempts[0].status === 200 ? [finance, sales] : [sales, finance];
  expect(attempts.find(r => r.status === 200)?.body).toEqual({ accountId, cycle, ownerId: winner.userId, version: 2, next: istDate(nextAt) });
  expect((await request(app).get(queue).query({ accountId }).set(other.h).expect(200)).body.items[0])
    .toMatchObject({ ownerId: winner.userId, next: istDate(nextAt), contactAt: contactAt.toISOString(), note, version: 2 });
  expect(await myWork(other, 'handover')).toHaveLength(0);
  expect(await myWork(other, 'mine')).toHaveLength(0);
  expect(await myWork(winner, 'mine')).toMatchObject([{ timing: 'overdue', followUp: { version: 2 } }]);
  expect(await preview()).toEqual(before);
  expect(await db.operatorAuditEvent.count({ where: { action: 'RENEWAL_TRANSFER', targetAccountId: accountId } })).toBe(1);
  await save().expect(409);
  await request(app).post(url).set(winner.h).send({ action: 'DECLINE', cycle, version: 2, note: 'Stop calling' }).expect(200);
  await save({ version: 3, previousOwnerId: winner.userId, ownerId: other.userId }).expect(409);
  expect(await myWork(winner, 'mine')).toHaveLength(0);
  expect(await reminderGate(accountId, cycle, noon)).toMatch(/declined/);
}, 60000);

it('assigns a trial without inventing a contact or taking over a linked demo appointment and callback', async () => {
  const c = await company(), sales = await staff('SALES'), finance = await staff('BILLING');
  const { accountId } = c;
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const demo = await db.demoRequest.create({ data: { name: rnd(), company: 'Office', apps: ['people'], status: 'ACCOUNT_CREATED',
    accountId, assignedToUserId: sales.userId, demoAt: end, demoMinutes: 30, followUpAt: noon } });
  const body = { action: 'TRANSFER', previousOwnerId: null, ownerId: finance.userId, version: 0, cycle: 'trial:' + istDate(end) };
  const url = queue + '/' + accountId;
  await request(app).post(url).set(sales.h).send(body).expect(200);
  const row = (await request(app).get(queue).set(finance.h).query({ accountId, view: 'mine' }).expect(200)).body.items[0];
  expect(row).toMatchObject({ ownerId: finance.userId, version: 1, next: null, note: null, contactAt: null,
    trialContact: { demo: istDate(noon), declined: false }, demoRequestId: demo.id });
  expect(await db.demoRequest.findUnique({ where: { id: demo.id } })).toEqual(demo);
  await db.subscription.update({ where: { accountId }, data: { cancelAtPeriodEnd: true } });
  await request(app).post(url).set(finance.h).send({ ...body, version: 1, previousOwnerId: finance.userId, ownerId: sales.userId }).expect(409);
});
