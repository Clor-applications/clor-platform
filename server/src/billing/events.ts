import { attemptInvoiceId, FAILED_PAYMENTS } from './failedAttempts.js';
import { captureInvoicePayment, payInvoice, type Review } from './paymentReview.js';
import { randomUUID } from 'node:crypto';

import type { Prisma } from '../generated/platform/index.js';
import { istDate } from '../utils/istDate.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { getSubscription, syncAccountEntitlement } from '../services/subscriptions.js';
import type { NormalizedEvent } from './gateway.js';
import { PaymentsError } from './providers.js';
import { periodEnd } from '../services/pricing/deals.js';
import { cancelUnsentInvoiceMail } from './invoiceMailCancel.js';

/**
 * Every payment event CLOR hears of, kept in PaymentEvent for the Payments
 * log: provider webhooks, payments CLOR staff record by hand, and webhooks
 * refused because their signature did not match.
 *
 * Idempotent: a provider event id is kept once (unique gateway + eventId) and
 * a replay changes nothing. An event that could not be applied is kept as
 * FAILED with the reason, and staff can apply it again (Retry).
 */
export type EventStatus = 'APPLIED' | 'RECORDED' | 'FAILED' | 'REJECTED' | 'REVIEW' | 'PROCESSING';

export const receiptNumber = (number: string | null) => number ? 'RCPT-' + number : null;
const STATUS_WORD: Record<string, string> = { active: 'active', trialing: 'on trial', past_due: 'overdue', paused: 'paused', cancelled: 'cancelled' };
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** The event without its raw body, as kept for a retry. Dates as ISO text. */
const normalizedOf = (ev: NormalizedEvent) => ({
  gateway: ev.gateway,
  eventId: ev.eventId,
  type: ev.type,
  accountId: ev.accountId ?? null,
  amount: ev.amount ?? null,
  reference: ev.reference ?? null,
  subscription: ev.subscription ? { ...ev.subscription, currentPeriodEnd: ev.subscription.currentPeriodEnd ? new Date(ev.subscription.currentPeriodEnd).toISOString() : null } : null,
  invoice: ev.invoice ?? null,
  occurredAt: ev.occurredAt ? new Date(ev.occurredAt).toISOString() : null,
});
const eventFrom = (n: any): NormalizedEvent => ({
  ...n,
  subscription: n.subscription ? { ...n.subscription, currentPeriodEnd: n.subscription.currentPeriodEnd ? new Date(n.subscription.currentPeriodEnd) : undefined } : undefined,
  invoice: n.invoice ?? undefined,
  occurredAt: n.occurredAt ? new Date(n.occurredAt) : undefined,
  raw: null,
});

/**
 * A provider saying only that money arrived. It names no CLOR invoice, so
 * neither the amount nor the period can be checked, and it never starts or
 * extends a subscription. The paid payment link, which is checked against its
 * invoice (paymentReview.ts), does that. Kept by type too, so an event stored
 * before this rule cannot activate anything on Retry.
 */
const BARE_PAYMENTS = new Set(['payment.captured', 'PAYMENT_SUCCESS_WEBHOOK']);

/** Subscription states a payment moves on; a cancelled or paused one waits for a person. */
const LIVE = ['active', 'trialing', 'past_due'];

/**
 * When a payment for `months` leaves the subscription paid until. An invoice
 * for a period (periodStart, YYYY-MM-DD) pays to that period's end, and never
 * shortens what is already paid: the first period's invoice of a deal, whose
 * period the subscription already shows, adds nothing. A payment for a period
 * that has already ended, or with no period, counts from when the paid period
 * ends, or from today if that has passed. Month ends are kept (31 Jan + 1 is 28 Feb).
 */
export function paidUntil(currentPeriodEnd: Date | null, months: number, periodStart?: string | null, now = new Date()) {
  const by = (from: Date) => (months % 12 === 0 ? periodEnd(from, 'YEARLY', months / 12) : periodEnd(from, 'MONTHLY', months));
  const paidTo = currentPeriodEnd && currentPeriodEnd > now ? currentPeriodEnd : null;
  if (periodStart && /^\d{4}-\d{2}-\d{2}$/.test(periodStart)) {
    const end = by(new Date(`${periodStart}T00:00:00.000Z`));
    if (end > now) return paidTo && paidTo > end ? paidTo : end;
  }
  return by(paidTo ?? now);
}

/**
 * Whether a subscription event from this gateway that happened after `ev` has
 * already been applied to the account. Providers retry for days and promise
 * no order, so an event can arrive after the one that replaced it.
 */
async function newerApplied(ev: NormalizedEvent, rowId: string) {
  if (!ev.occurredAt || !ev.accountId) return false;
  const at = new Date(ev.occurredAt).getTime();
  let last: string | undefined;
  for (;;) {
    const rows: { id: string; normalized: Prisma.JsonValue | null; settlementKey: string | null; processedAt: Date | null }[] = await platformPrisma.paymentEvent.findMany({
      where: { accountId: ev.accountId, gateway: ev.gateway, status: 'APPLIED', id: { not: rowId, ...(last ? { lt: last } : {}) } },
      orderBy: { id: 'desc' }, take: 100,
      select: { id: true, normalized: true, settlementKey: true, processedAt: true },
    });
    if (rows.some(r => {
      const n = r.normalized as { subscription?: unknown; occurredAt?: string | null } | null;
      if (r.settlementKey && ev.subscription?.status === 'past_due') {
        return new Date(n?.occurredAt || r.processedAt || 0).getTime() >= at;
      }
      return Boolean(n?.subscription && n.occurredAt && new Date(n.occurredAt).getTime() > at);
    })) return true;
    if (rows.length < 100) return false;
    last = rows[rows.length - 1].id;
  }
}

/**
 * What an event does to the account's subscription, and the sentence the log shows for it.
 *
 * The rule for a subscription event (a webhook, a retry, or a payment
 * recorded by hand):
 *  - A cancelled subscription is never moved by an event. CLOR staff cancel
 *    it (Customers, Cancel), closing the last company cancels it
 *    (companyClosure.ts), and so does the gateway's own cancel event. Only a
 *    person brings it back: Reopen, a deal or a plan grant. Otherwise a late
 *    "active", or a provider's retry, would undo the cancellation. The write
 *    is conditional too, so a cancel that lands while the event is applied
 *    still wins.
 *  - An event older, by the provider's own event time, than one already
 *    applied from the same gateway changes nothing: the newer one stands.
 * Either is kept as RECORDED, with the reason, for staff to see.
 */
async function applyTo(ev: NormalizedEvent, rowId: string): Promise<{ status: EventStatus; detail: string | null }> {
  if (ev.invoice) return payInvoice(ev, rowId);
  if (BARE_PAYMENTS.has(ev.type)) return { status: 'RECORDED', detail: 'Payment received. This event names no CLOR invoice, so no subscription changed. A paid payment link settles its invoice on its own; for any other payment, mark the invoice paid.' };
  if (!ev.subscription) return { status: 'RECORDED', detail: null };
  if (!ev.accountId) return { status: 'RECORDED', detail: 'The event did not name a CLOR account, so no subscription changed.' };
  const s = ev.subscription;
  const cancelled = { status: 'RECORDED' as EventStatus, detail: 'The subscription is cancelled, so this event changed nothing. Reopen it under Customers if it should run, or refund the customer if they paid.' };
  const cur = await platformPrisma.subscription.findUnique({ where: { accountId: ev.accountId }, select: { status: true } });
  if (!cur) return { status: 'RECORDED', detail: 'This account has no subscription yet, so nothing changed. Retry once it has one.' };
  if (cur.status === 'cancelled') return cancelled;
  if (await newerApplied(ev, rowId)) return { status: 'RECORDED', detail: 'A newer event from this provider was already applied, so this older one changed nothing.' };
  const n = await platformPrisma.subscription.updateMany({
    where: { accountId: ev.accountId, status: { not: 'cancelled' } },
    data: {
      status: s.status ?? undefined,
      currentPeriodEnd: s.currentPeriodEnd ?? undefined,
      gatewayName: ev.gateway,
      gatewaySubscriptionId: s.gatewaySubscriptionId ?? undefined,
    },
  });
  if (!n.count) return cancelled;
  await syncAccountEntitlement(ev.accountId);
  const parts = [s.status ? `The subscription is now ${STATUS_WORD[s.status] || s.status}` : 'The subscription was updated', s.currentPeriodEnd ? `, paid until ${day(new Date(s.currentPeriodEnd))}` : ''];
  return { status: 'APPLIED', detail: `${parts.join('')}.` };
}

async function applyRow(id: string, ev: NormalizedEvent) {
  try {
    const r = await applyTo(ev, id);
    // Invoice, subscription and log are committed together by payInvoice.
    if (ev.invoice) return { applied: r.status === 'APPLIED', id, ...r };
    await platformPrisma.paymentEvent.update({ where: { id }, data: { status: r.status, detail: r.detail, processed: true, processedAt: new Date(), attempts: { increment: 1 } } });
    return { applied: true, id, status: r.status, detail: r.detail };
  } catch (e) {
    const detail = ev.invoice ? 'Payment processing stopped. Retry this event in Payments. Do not collect again.' : `The subscription could not be updated: ${String(e instanceof Error ? e.message : e).slice(0, 200)}. Retry when this is fixed.`;
    const changed = await platformPrisma.paymentEvent.updateMany({
      where: { id, ...(ev.invoice ? { OR: [{ status: 'FAILED' }, { status: 'PROCESSING', processed: false }] } : {}) },
      data: { status: 'FAILED', detail, attempts: { increment: 1 } },
    });
    if (!changed.count) {
      const current = await platformPrisma.paymentEvent.findUniqueOrThrow({ where: { id } });
      return { applied: false, id, status: current.status as EventStatus, detail: current.detail };
    }
    return { applied: false, id, status: 'FAILED' as EventStatus, detail };
  }
}

const isUnique = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/**
 * Keep a verified event and apply it. A replay of an event already kept is a
 * no-op: { applied: false, duplicate: true }.
 */
export async function applyGatewayEvent(ev: NormalizedEvent, by?: { userId?: string }): Promise<{ applied: boolean; duplicate?: boolean; id?: string; status?: EventStatus; detail?: string | null }> {
  let id: string;
  try {
    const data = {
      gateway: ev.gateway,
      eventId: ev.eventId,
      type: ev.type,
      accountId: ev.accountId ?? null,
      payload: JSON.stringify(ev.raw ?? null).slice(0, 20_000),
      amount: ev.amount ?? null,
      reference: ev.reference ?? null,
      normalized: normalizedOf(ev),
      status: 'RECORDED',
      recordedByUserId: by?.userId ?? null,
    };
    const row = ev.invoice ? await captureInvoicePayment(ev, data) : await platformPrisma.paymentEvent.create({ data });
    id = row.id;
  } catch (e) {
    if (isUnique(e)) return { applied: false, duplicate: true };
    throw e;
  }
  return applyRow(id, ev);
}

/** Whether Retry makes sense: it failed, or it waits for a subscription that may exist now. */
export const retryable = (row: { status: string; normalized: unknown; receivedAt?: Date }) => {
  const n = row.normalized as { type?: string; subscription?: unknown; accountId?: string; invoice?: unknown } | null;
  if (n?.type && BARE_PAYMENTS.has(n.type)) return false;
  if (n?.invoice) return row.status === 'FAILED' || (row.status === 'PROCESSING' && !!row.receivedAt && Date.now() - +row.receivedAt >= 120_000);
  return (row.status === 'FAILED' || row.status === 'RECORDED') && Boolean(n?.subscription && n?.accountId);
};

/** Apply a kept event again. */
export async function retryEvent(id: string) {
  const row = await platformPrisma.paymentEvent.findUnique({ where: { id } });
  if (!row) throw new PaymentsError('No such payment event.', 404);
  if (!retryable(row)) throw new PaymentsError(row.status === 'APPLIED' ? 'This event is already applied.' : 'This event has nothing to apply.', 409);
  const before = row.status;
  const r = await applyRow(id, eventFrom(row.normalized));
  return { ...r, before, gateway: row.gateway, eventId: row.eventId };
}

/**
 * Keep a refused webhook so staff can see why a provider's events are not
 * arriving. At most 200 an hour, so a stranger posting junk cannot fill the table.
 */
export async function recordRejected(gateway: string, reason: string, raw: string) {
  const recent = await platformPrisma.paymentEvent.count({ where: { status: 'REJECTED', receivedAt: { gte: new Date(Date.now() - 3600_000) } } });
  if (recent >= 200) return;
  await platformPrisma.paymentEvent.create({
    data: { gateway, eventId: `rejected:${randomUUID()}`, type: 'rejected', payload: raw.slice(0, 2000), status: 'REJECTED', detail: reason },
  });
}


/**
 * A payment made by UPI or bank transfer, recorded by CLOR staff ("Mark
 * paid"). The UTR or bank reference is the event id, so the same payment
 * cannot be recorded twice. The subscription becomes active and is paid
 * until the end of the months the payment covers, counted from when the
 * current paid period ends (or today, if that has passed).
 */
export async function recordManualPayment(input: { accountId: string; amount: number; reference: string; paidOn: Date; months: number; periodStart?: string | null; note?: string | null; userId: string }) {
  const account = await platformPrisma.account.findUnique({ where: { id: input.accountId }, select: { id: true, name: true } });
  if (!account) throw new PaymentsError('No such customer account.', 404);
  const sub = await getSubscription(input.accountId);
  const until = paidUntil(sub?.currentPeriodEnd ?? null, input.months, input.periodStart);
  const reference = input.reference.trim().toUpperCase();
  const ev: NormalizedEvent = {
    gateway: 'manual',
    eventId: `manual:${reference}`,
    type: 'payment.manual',
    accountId: input.accountId,
    amount: input.amount,
    reference,
    subscription: sub ? { status: 'active', currentPeriodEnd: until } : undefined,
    raw: { amount: input.amount, reference, paidOn: istDate(input.paidOn), months: input.months, note: input.note || null },
  };
  const r = await applyGatewayEvent(ev, { userId: input.userId });
  if (r.duplicate) throw new PaymentsError(`A payment with reference ${reference} is already recorded.`, 409);
  if (!sub) {
    const detail = 'Recorded. This account has no subscription yet, so nothing else changed.';
    await platformPrisma.paymentEvent.update({ where: { id: r.id! }, data: { detail } });
    return { ...r, detail, account, paidUntil: null };
  }
  return { ...r, account, paidUntil: until };
}

/**
 * Mark paid on one of CLOR's invoices (billing/invoices.ts): the payment kept,
 * the invoice claimed and the subscription moved on, in one transaction.
 *
 * The invoice is claimed (ISSUED to PAID, conditionally) before anything
 * else, so two clicks, or Mark paid racing the customer paying the same
 * invoice online (payInvoice above), move the subscription once: the loser
 * gets a 409 and its payment record is rolled back with it. The subscription
 * row is locked while its paid period is read and moved on. As online, a
 * cancelled or paused subscription is not started again: the invoice is paid
 * and a person decides.
 */
type InvoicePayment = { invoiceId: string; number: string | null; accountId: string; amount: number; reference: string; paidOn: Date; months: number; periodStart?: string | null; userId: string; tdsDeducted?: number };

export async function recordInvoicePaymentTransaction(tx: Prisma.TransactionClient, input: InvoicePayment, credit = false) {
  const reference = input.reference.trim().toUpperCase();
  const label = input.number ? `Invoice ${input.number}` : 'The invoice';
  const gateway = credit ? 'credits' : 'manual';
  const type = credit ? 'payment.clor_credit' : 'payment.manual';
  const paymentWords = credit ? 'with CLOR credits' : 'by hand';
  const row = await tx.paymentEvent.create({
    data: {
      gateway,
      eventId: gateway + ':' + reference,
      type,
      accountId: input.accountId,
      payload: JSON.stringify({ amount: input.amount, reference, paidOn: istDate(input.paidOn), months: input.months, note: label }),
      amount: input.amount,
      reference,
      /* Kept as an invoice payment, so Retry never applies it a second time (retryable). */
      normalized: { gateway, eventId: gateway + ':' + reference, type, accountId: input.accountId, amount: input.amount, reference, subscription: null, invoice: { invoiceId: input.invoiceId, linkId: '', currency: 'INR', amountPaid: input.amount } },
      status: 'RECORDED',
      recordedByUserId: input.userId, matchedInvoiceId: input.invoiceId,
    },
  });
  const claimed = await tx.billingInvoice.updateMany({
    where: { id: input.invoiceId, accountId: input.accountId, status: 'ISSUED', paymentReviewId: null },
    data: { status: 'PAID', paidAt: input.paidOn, paidAmount: input.amount, paymentReference: reference, paymentEventId: row.id, paidByUserId: input.userId, tdsDeducted: input.tdsDeducted || null },
  });
  if (!claimed.count) throw new PaymentsError('This invoice changed a moment ago. Open it again.', 409);
  /* Seats the customer added themselves (billing/selfServe.ts): paid, they stay; the paid period does not move. */
  const paidFor = await tx.billingInvoice.findUnique({ where: { id: input.invoiceId }, select: { source: true } });
  if (paidFor?.source === 'ADDON') {
    await tx.subscriptionChange.updateMany({ where: { invoiceId: input.invoiceId, status: 'OPEN' }, data: { status: 'PAID', settledAt: new Date(), settledByUserId: input.userId } });
    const detail = `${label} paid ${paymentWords}. The seats added with it stay on the plan.`;
    await tx.paymentEvent.update({ where: { id: row.id }, data: { status: 'APPLIED', detail, processed: true, processedAt: new Date(), attempts: 1 } });
    return { eventId: row.id, moved: false, paidUntil: null, detail };
  }
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "accountId" = ${input.accountId} FOR UPDATE`;
  const sub = await tx.subscription.findUnique({ where: { accountId: input.accountId }, select: { status: true, currentPeriodEnd: true } });
  const moved = Boolean(sub && LIVE.includes(sub.status));
  const until = moved ? paidUntil(sub!.currentPeriodEnd, input.months, input.periodStart) : null;
  if (moved) await tx.subscription.update({ where: { accountId: input.accountId }, data: { status: 'active', currentPeriodEnd: until } });
  const detail = !sub
    ? `${label} is paid. The account has no subscription, so nothing else changed.`
    : moved
      ? `${label} paid ${paymentWords}. The subscription is active, paid until ${day(until!)}.`
      : `${label} is paid, but the subscription is ${STATUS_WORD[sub.status] || sub.status}, so it was not started again. Restart it or refund the customer.`;
  await tx.paymentEvent.update({ where: { id: row.id }, data: { status: moved || !sub ? 'APPLIED' : 'RECORDED', detail, processed: true, processedAt: new Date(), attempts: 1 } });
  return { eventId: row.id, moved, paidUntil: until, detail };
}

export async function recordInvoicePayment(input: InvoicePayment) {
  const reference = input.reference.trim().toUpperCase();
  let out: Awaited<ReturnType<typeof recordInvoicePaymentTransaction>>;
  try {
    out = await platformPrisma.$transaction((tx) => recordInvoicePaymentTransaction(tx, input));
  } catch (e) {
    if (isUnique(e)) throw new PaymentsError(`A payment with reference ${reference} is already recorded.`, 409);
    throw e;
  }
  await cancelUnsentInvoiceMail(input.invoiceId, 'PAID');
  if (out.moved) await syncAccountEntitlement(input.accountId);
  return out;
}

/** In plain words, what an event was. */
export function describe(type: string): string {
  const known: Record<string, string> = {
    'payment.clor_credit': 'Paid with CLOR credits',
    PAYMENT_SUCCESS_WEBHOOK: 'Payment received',
    PAYMENT_FAILED_WEBHOOK: 'Payment failed',
    PAYMENT_USER_DROPPED_WEBHOOK: 'Customer left before paying',
    'payment.captured': 'Payment received',
    'payment.authorized': 'Payment authorised',
    'payment.failed': 'Payment failed',
    'payment.manual': 'Payment recorded by hand',
    'payment_link.paid': 'Invoice paid online',
    PAYMENT_LINK_EVENT: 'Payment link event',
    rejected: 'Event refused',
  };
  if (known[type]) return known[type];
  if (/^subscription\./.test(type)) return `Subscription ${type.slice(13).replace(/_/g, ' ')}`;
  if (/^SUBSCRIPTION_/.test(type)) return `Subscription ${type.slice(13).replace(/_WEBHOOK$/, '').replace(/_/g, ' ').toLowerCase()}`;
  return type;
}

// A provider notification being processed says nothing about collection.
// Only an invoice's actual payment event can claim that invoice was settled.
export function paymentHistory(event: { type: string; status: string }, settled: boolean) {
  if (FAILED_PAYMENTS.includes(event.type)) return { what: 'Online payment attempt failed', result: 'Attempt only', applied: false };
  if (event.status === 'FAILED') return { what: 'Payment update needs checking', result: 'Could not apply', applied: false };
  if (event.status === 'REJECTED') return { what: 'Payment update refused', result: 'Refused', applied: false };
  if (event.status === 'REVIEW') return { what: 'Payment needs review', result: 'Finance review', applied: false };
  if (event.status === 'PROCESSING') return { what: 'Checking payment', result: 'Checking', applied: false };
  if (settled) return { what: describe(event.type), result: 'Invoice paid', applied: true };
  if (event.type === 'payment_link.paid' || event.type === 'PAYMENT_LINK_EVENT')
    return { what: 'Payment link update', result: 'Check invoice', applied: false };
  const applied = event.status === 'APPLIED';
  return { what: describe(event.type), result: applied ? 'Applied' : 'Recorded only', applied };
}

export const EVENT_STATUSES: EventStatus[] = ['APPLIED', 'RECORDED', 'FAILED', 'REJECTED', 'REVIEW', 'PROCESSING'];

/** The Payments log, newest first, 50 at a time. */
export async function listEvents(q: { accountId?: string; status?: string; gateway?: string; before?: string; beforeId?: string; week?: boolean; actor?: string; finance?: boolean }) {
  const where: Record<string, unknown> = {};
  if (q.status && (EVENT_STATUSES as string[]).includes(q.status)) where.status = q.status;
  if (q.status === 'failed-attempts') where.type = { in: FAILED_PAYMENTS };
  if (q.accountId) where.accountId = q.accountId;
  if (q.gateway) where.gateway = q.gateway;
  if (q.week) where.receivedAt = { gte: new Date(Date.now() - 7 * 86_400_000) };
  // Several provider events can arrive within one millisecond.
  if (q.before) {
    const at = new Date(q.before);
    where.OR = [{ receivedAt: { lt: at } }, ...(q.beforeId ? [{ receivedAt: at, id: { lt: q.beforeId } }] : [])];
  }
  const rows = await platformPrisma.paymentEvent.findMany({ where, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: 51 });
  const page = rows.slice(0, 50);
  const ids = [...new Set(page.map((r) => r.accountId).filter(Boolean))] as string[];
  const accounts = ids.length ? await platformPrisma.account.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const name = new Map(accounts.map((a) => [a.id, a.name]));
  const attemptIds = new Map(page.map(row => [row.id, attemptInvoiceId(row)]));
  const invoiceIds = page.flatMap(r => r.matchedInvoiceId || attemptIds.get(r.id) || []);
  const owners = page.flatMap(r => (r.review as Review | null)?.owner || []);
  const [invoices, subs, operators] = await Promise.all([
    platformPrisma.billingInvoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, accountId: true, number: true, status: true, total: true, paymentReviewId: true, paymentEventId: true } }),
    platformPrisma.subscription.findMany({ where: { accountId: { in: ids } }, select: { accountId: true, status: true, currentPeriodEnd: true } }),
    platformPrisma.user.findMany({ where: { id: { in: owners } }, select: { id: true, fullName: true } }),
  ]);
  const context = (row: typeof page[number]) => {
    const inv = row.matchedInvoiceId ? invoices.find(i => i.id === row.matchedInvoiceId)
      : invoices.find(i => i.id === attemptIds.get(row.id) && i.accountId === row.accountId && i.status !== 'DRAFT');
    const review = row.review as Review | null;
    const currency = (row.normalized as NormalizedEvent | null)?.invoice?.currency;
    const reportedAmount = row.amount == null || !currency ? null : currency === 'INR' ? '₹' + (row.amount / 100).toFixed(2) : 'Different currency';
    const sub = subs.find(s => s.accountId === row.accountId);
    return {
      reportedAmount,
      invoice: inv ? { id: inv.id, number: inv.number, total: inv.total, status: inv.status, held: attemptIds.get(row.id) ? Boolean(inv.paymentReviewId) : inv.paymentReviewId === row.id,
        receipt: inv.paymentEventId === row.id ? receiptNumber(inv.number) : null, subscription: sub?.status, paidUntil: sub?.currentPeriodEnd } : null,
      review: review ? {
        version: row.reviewVersion, reason: review.reason, canMatch: review.canMatch,
        owner: operators.find(o => o.id === review.owner)?.fullName || (review.owner ? 'Billing operator' : null),
        mine: Boolean(q.actor && review.owner === q.actor), proposed: review.proposal?.action,
        ...(q.finance ? { adjustment: review.adjustment, originalActor: q.actor === row.recordedByUserId, note: review.proposal?.note, reference: review.proposal?.reference, amount: review.proposal?.amount, decision: review.decision?.note } : {}),
      } : null,
    };
  };
  return {
    events: page.map((r) => ({
      id: r.id,
      at: r.receivedAt,
      gateway: r.gateway,
      type: r.type,
      what: r.status === 'PROCESSING' ? 'Checking payment' : r.status === 'FAILED' && r.matchedInvoiceId ? 'Payment needs attention' : r.status === 'REVIEW' ? 'Payment needs review' : r.review && !r.settlementKey ? 'Review closed without settlement' : describe(r.type),
      ...context(r),
      accountId: r.accountId,
      accountName: r.accountId ? (name.get(r.accountId) ?? null) : null,
      amount: r.amount,
      reference: r.reference,
      status: r.status,
      detail: r.detail,
      attempts: r.attempts,
      canRetry: retryable(r),
    })),
    nextId: rows.length > 50 ? page[page.length - 1].id : null,
    next: rows.length > 50 ? page[page.length - 1].receivedAt.toISOString() : null,
  };
}
