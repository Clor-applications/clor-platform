import { afterAll, afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * What keeps an account working, and what does not:
 *  - a payment that names no invoice never starts a subscription, not even one
 *    stored before that rule and retried;
 *  - a trial's old end date means nothing once the plan is paid;
 *  - an unpaid renewal keeps the account working until a week after its due
 *    date, and the people who look after the plan are told;
 *  - a failed online payment is mailed once a day, only when reminders are on.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { applyGatewayEvent, retryable, retryEvent } = await import('../billing/events.js');
const { tellPaymentFailed } = await import('../billing/paymentFailed.js');
const { saveInvoicing } = await import('../billing/invoicing.js');
const { runRenewals } = await import('../billing/renewals.js');
const { GRACE_DAYS, standingNotice } = await import('../billing/standing.js');
const { appAccess, lapseReason, syncAccountEntitlement } = await import('../services/subscriptions.js');
const { entitlementFor } = await import('../services/entitlements.js');
const { collectFindings } = await import('../services/ops/alerts.js');
const { opsKit, at } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
const { company } = opsKit(app);
/* Only the switch: the same setting holds the next invoice number, which other files share. */
afterEach(() => saveInvoicing({ remindersOn: false }, 'test'));
afterAll(() => new Promise((done) => app.close(done)));

const DAY = 86_400_000;
const days = (n: number) => new Date(Date.now() + n * DAY);
const tag = () => Math.random().toString(36).slice(2, 9);
const setSub = (accountId: string, data: Record<string, unknown>) => platformPrisma.subscription.update({ where: { accountId }, data });
const captured = (accountId: string, extra: Record<string, unknown> = {}) => ({ gateway: 'razorpay', eventId: `evt_${tag()}`, type: 'payment.captured', accountId, amount: 100, reference: `pay_${tag()}`, raw: {}, ...extra });

describe('a payment that names no invoice', () => {
  it('is kept and changes no subscription, even when it claims a status', async () => {
    const c = await company('bare');
    await setSub(c.accountId, { status: 'trialing', trialEndsAt: days(-2), currentPeriodEnd: null });
    const r = await applyGatewayEvent(captured(c.accountId, { subscription: { status: 'active' } }));
    expect(r).toMatchObject({ status: 'RECORDED' });
    expect(r.detail).toMatch(/names no CLOR invoice/);
    expect(await platformPrisma.subscription.findUnique({ where: { accountId: c.accountId } })).toMatchObject({ status: 'trialing' });
    const row = await platformPrisma.paymentEvent.findUniqueOrThrow({ where: { id: r.id! } });
    expect(retryable(row)).toBe(false);
    await expect(retryEvent(row.id)).rejects.toMatchObject({ status: 409 });
  }, 60_000);
});

describe('a trial that became a paid plan', () => {
  it('keeps extras until the paid period ends, not the old trial end', async () => {
    const c = await company('converted');
    const end = days(20);
    await setSub(c.accountId, { status: 'active', trialEndsAt: days(-3), currentPeriodEnd: end });
    await syncAccountEntitlement(c.accountId);
    expect(await platformPrisma.accountEntitlement.findUnique({ where: { accountId: c.accountId } })).toMatchObject({ status: 'ACTIVE', validUntil: end });
    await setSub(c.accountId, { status: 'trialing', trialEndsAt: days(5), currentPeriodEnd: null });
    await syncAccountEntitlement(c.accountId);
    expect((await platformPrisma.accountEntitlement.findUnique({ where: { accountId: c.accountId } }))?.status).toBe('TRIAL');
  }, 60_000);
});

describe('an unpaid renewal', () => {
  it('keeps the account working until a week after the due date, then read-only', async () => {
    const c = await company('grace');
    await setSub(c.accountId, { status: 'active', trialEndsAt: null, billingInterval: 'month', currentPeriodEnd: days(3), planName: 'Growth', listAmount: 100000, periodAmount: 100000 });
    expect(await runRenewals(new Date(), [c.accountId])).toMatchObject({ issued: 1 });
    const inv = await platformPrisma.billingInvoice.findFirstOrThrow({ where: { accountId: c.accountId } });

    /* The period ends; the invoice is not due yet. Move both dates back together. */
    const end = days(-1);
    const { istDate } = await import('../utils/istDate.js');
    await setSub(c.accountId, { currentPeriodEnd: end });
    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { renewalFor: istDate(end), periodStart: istDate(end), dueDate: days(8) } });
    const open = await appAccess(c.accountId);
    expect(open.inGoodStanding).toBe(true);
    expect(open.entitledApps.length).toBeGreaterThan(0);
    /* What was added on top of the plan stays for the same time, even once the stored status says otherwise. */
    await syncAccountEntitlement(c.accountId);
    expect((await entitlementFor(c.accountId)).inGoodStanding).toBe(true);
    const me = (await request(app).get('/api/billing/subscription').set(at(c)).expect(200)).body;
    expect(me).toMatchObject({ inGoodStanding: true, reason: null, notice: { kind: 'unpaid', late: false, invoiceId: inv.id } });
    expect(me.notice.text).toMatch(/is due by .* becomes read-only on/);
    expect(me.grace).toBeUndefined();

    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { dueDate: days(-(GRACE_DAYS - 1)) } });
    const late = await appAccess(c.accountId);
    expect(late.inGoodStanding).toBe(true);
    expect(standingNotice(null, late.grace)).toMatchObject({ late: true, text: expect.stringMatching(/was due on/) });
    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { dueDate: days(-(GRACE_DAYS + 1)) } });
    expect(await appAccess(c.accountId)).toMatchObject({ inGoodStanding: false, entitledApps: [] });
    expect((await entitlementFor(c.accountId)).inGoodStanding).toBe(false);

    /* Finance is checking a payment for it: the customer has paid as far as they know. */
    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { paymentReviewId: 'check' } });
    expect((await appAccess(c.accountId)).inGoodStanding).toBe(true);
    /* Cancelled by staff: nothing is owed, so nothing holds it open. */
    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { paymentReviewId: null, status: 'VOID', dueDate: days(5) } });
    expect((await appAccess(c.accountId)).inGoodStanding).toBe(false);
  }, 60_000);

  it('gives no time to a plan set to stop, an invoice for another period, or added seats', async () => {
    const c = await company('nograce');
    const { istDate } = await import('../utils/istDate.js');
    const end = days(-1);
    await setSub(c.accountId, { status: 'active', trialEndsAt: null, currentPeriodEnd: end });
    const row = { accountId: c.accountId, status: 'ISSUED', total: 100, dueDate: days(8) };
    await platformPrisma.billingInvoice.createMany({ data: [{ ...row, periodStart: '2026-01-01' }, { ...row, source: 'ADDON', periodStart: istDate(end) }] });
    expect((await appAccess(c.accountId)).inGoodStanding).toBe(false);
    await platformPrisma.billingInvoice.create({ data: { ...row, periodStart: istDate(end) } });
    expect((await appAccess(c.accountId)).inGoodStanding).toBe(true);
    await setSub(c.accountId, { cancelAtPeriodEnd: true });
    expect((await appAccess(c.accountId)).inGoodStanding).toBe(false);
  }, 60_000);

  it('says what ended, not that the subscription is "active"', () => {
    expect(lapseReason({ status: 'active', trialEndsAt: null, currentPeriodEnd: new Date('2026-12-01T00:00:00Z') })).toMatch(/^Your paid period ended on 1 December 2026\./);
  });
});

describe('the trial notice', () => {
  const now = new Date('2026-12-25T06:00:00Z');
  const sub = (n: number) => ({ status: 'trialing', trialEndsAt: new Date(now.getTime() + n * DAY) });
  it('counts the last fourteen days and is quiet before and after', () => {
    expect(standingNotice(sub(15), null, now)).toBeNull();
    expect(standingNotice(sub(11), null, now)?.text).toBe('Your free trial ends on 5 January 2027, in 11 days. Choose a plan to keep working after that.');
    expect(standingNotice(sub(0.5), null, now)?.text).toMatch(/within a day/);
    expect(standingNotice(sub(-1), null, now)).toBeNull();
    expect(standingNotice({ status: 'active', trialEndsAt: sub(3).trialEndsAt }, null, now)).toBeNull();
  });
});

describe('a failed online payment', () => {
  it('mails the customer once a day, only with reminders on, and only for their own open invoice', async () => {
    const c = await company('failedpay');
    const inv = await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'ISSUED', number: `T/${tag()}`, total: 118000, dueDate: days(5) } });
    const ev = (accountId = c.accountId) => ({ gateway: 'razorpay', eventId: `evt_${tag()}`, type: 'payment.failed', accountId, raw: { payload: { payment: { entity: { notes: { accountId, invoiceId: inv.id } } } } } });
    const mails = () => platformPrisma.emailOutbox.count({ where: { toEmail: c.email, templateKey: 'billing.payment_failed' } });
    expect(await tellPaymentFailed(ev())).toBe(false);
    await saveInvoicing({ remindersOn: true }, 'test');
    expect(await tellPaymentFailed(ev('someone-else'))).toBe(false);
    expect(await tellPaymentFailed(ev())).toBe(true);
    expect(await tellPaymentFailed(ev())).toBe(false);
    expect(await mails()).toBe(1);
    const notice = await platformPrisma.emailOutbox.findFirstOrThrow({ where: { relatedId: inv.id, templateKey: 'billing.payment_failed' } });
    const { beforeReminder } = await import('../billing/reminderPolicy.js');
    await saveInvoicing({ remindersOn: false }, 'test');
    expect(await beforeReminder(notice, new Date())).toMatch(/switched off/);
  }, 60_000);

  it('keeps unresolved attempts across pages and never links a different account’s invoice', async () => {
    const c = await company('cashattempt');
    const other = await company('otherpayer');
    const invoice = (status: string, accountId = c.accountId, paymentReviewId: string | null = null) =>
      platformPrisma.billingInvoice.create({ data: { accountId, status, paymentReviewId, number: 'T/' + tag(), total: 118000, dueDate: days(5) } });
    const [paid, cancelled, open, held, foreign] = await Promise.all([
      invoice('PAID'), invoice('VOID'), invoice('ISSUED'), invoice('ISSUED', c.accountId, 'hold-' + tag()), invoice('PAID', other.accountId),
    ]);
    const event = (id: string, invoiceId: string) => ({
      gateway: 'cashfree', type: 'PAYMENT_FAILED_WEBHOOK', eventId: 'attempt-' + id, accountId: c.accountId,
      payload: JSON.stringify({ data: { order: { order_tags: { invoiceId, accountId: c.accountId } } }, private: 'HIDDEN_FAILED_ATTEMPT' }),
      reference: id, status: 'RECORDED',
    });
    const prefix = tag();
    await platformPrisma.paymentEvent.createMany({ data: Array.from({ length: 501 }, (_, i) =>
      event(prefix + i, i % 2 ? paid.id : cancelled.id)) });
    const ids = [open.id, held.id, foreign.id, 'truncated'].map((_, i) => prefix + '-' + i);
    await platformPrisma.paymentEvent.createMany({ data: [
      event(ids[0], open.id), event(ids[1], held.id), event(ids[2], foreign.id), { ...event(ids[3], paid.id), payload: '{' },
    ] });
    const alert = (await collectFindings()).find(f => f.key === 'payment-failed:' + c.accountId);
    expect(alert?.title).toContain('4 online payment attempts');
    const { listEvents } = await import('../billing/events.js');
    const { events } = await listEvents({ status: 'failed-attempts' });
    const lookup = (i: number) => events.find(e => e.reference === ids[i]);
    expect(lookup(0)?.invoice).toMatchObject({ id: open.id, held: false });
    expect(lookup(1)?.invoice).toMatchObject({ id: held.id, held: true });
    expect(lookup(2)?.invoice).toBeNull();
    expect(lookup(3)?.invoice).toBeNull();
    expect(JSON.stringify(events)).not.toContain('HIDDEN_FAILED_ATTEMPT');
    expect(JSON.stringify(events)).not.toContain(foreign.number);
  }, 60_000);

  it('raises a staff alert, and so does a refused webhook', async () => {
    const c = await company('failalert');
    await applyGatewayEvent({ gateway: 'razorpay', eventId: `evt_${tag()}`, type: 'payment.failed', accountId: c.accountId, raw: {} });
    await platformPrisma.paymentEvent.create({ data: { gateway: 'cashfree', eventId: `rejected:${tag()}`, type: 'rejected', payload: '', status: 'REJECTED' } });
    const keys = (await collectFindings()).map((f) => f.key);
    expect(keys).toContain(`payment-failed:${c.accountId}`);
    expect(keys).toContain('payment-refused:cashfree');
  }, 60_000);
});
