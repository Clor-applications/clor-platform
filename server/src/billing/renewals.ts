import { PaymentsError } from './providers.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { exclusive, leaseFor } from '../services/jobLease.js';
import { registerJob } from '../services/jobRegistry.js';
import { sendTemplate } from '../services/mailer.js';
import { periodEnd } from '../services/pricing/deals.js';
import { rupees } from '../services/pricing/engine.js';
import { SYSTEM_OPERATOR } from '../routes/ops.js';
import { addOnLines } from './addOns.js';
import { autoSend } from './booksConnector.js';
import type { Subscription } from '../generated/platform/index.js';
import { syncAccountEntitlement } from '../services/subscriptions.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { offerCoversPlan, renewalLines, renewalPrices } from './renewalPricing.js';
import { isDeepStrictEqual } from 'node:util';
import { cleanLines, createDraft, issueInvoice } from './invoices.js';
import { recipientFor, recordedSend } from './invoiceEmail.js';
import { invoicing } from './invoicing.js';
import { istDate as istDay } from '../utils/istDate.js';

/**
 * Renewal invoices. A few days before a paid period ends (Money, Invoice
 * settings, Renewals: on, and how many days), CLOR drafts the next period's
 * invoice from the subscription's deal, issues it with the next number, sends
 * it to CLOR Books when that is on, and emails the customer (the email on the
 * invoice, else the account owner: invoiceEmail.ts). The offer's
 * price is used while the offer lasts, the list price for a period that starts
 * after it ends.
 *
 * Only subscriptions with a price CLOR staff set (routes/opsDeals.ts), active,
 * not cancelling at the period end. One renewal per account and period (a
 * unique index on BillingInvoice.renewalFor), so a second run or a second
 * server changes nothing. A period that ended more than PAST_DAYS ago is left
 * to staff: that customer needs a person, not an invoice.
 */
const EVERY_MS = 6 * 3600_000;
const PAST_DAYS = 30;

/** A date as the day it is in India, YYYY-MM-DD. */
const utcDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const words = (iso: string) => new Date(`${iso}T00:00:00.000Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const isUnique = (e: unknown) => (e as { code?: string })?.code === 'P2002';

export type RenewalRun = { issued: number; covered: number; skipped: number; failed: Array<{ accountId: string; reason: string }> };

const BATCH_SIZE = 500;
export const RENEWAL_PAGE_SIZE = 25;
type Slice = { page: number } | { afterId: string | undefined };
type Review = { accountId: string; renewsOn: string; version: string; total: number };

/** Staff see date order. Jobs use a stable key because a renewal changes the date. */
export async function dueRenewals(now = new Date(), daysBefore = 7, only?: string[], coveredOnly = false, slice: Slice = { afterId: undefined }) {
  return platformPrisma.subscription.findMany({
    where: {
      ...('afterId' in slice && slice.afterId ? { id: { gt: slice.afterId } } : {}),
      ...(only ? { accountId: { in: only } } : {}),
      status: 'active',
      cancelAtPeriodEnd: false,
      periodAmount: coveredOnly ? 0 : { not: null },
      ...(coveredOnly ? { offerId: { not: null }, gatewayName: null, gatewaySubscriptionId: null, currency: 'INR' } : {}),
      billingInterval: { in: ['month', 'year'] },
      currentPeriodEnd: { lte: new Date(now.getTime() + daysBefore * 86_400_000), gt: new Date(now.getTime() - PAST_DAYS * 86_400_000) },
    },
    orderBy: 'page' in slice ? [{ currentPeriodEnd: 'asc' }, { id: 'asc' }] : [{ id: 'asc' }],
    skip: 'page' in slice ? slice.page * RENEWAL_PAGE_SIZE : 0,
    take: 'page' in slice ? RENEWAL_PAGE_SIZE + 1 : BATCH_SIZE,
  });
}

/**
 * The renewal email, to whoever a hand-issued invoice would go to
 * (invoiceEmail.ts recipientFor), and on the invoice's record of emails as
 * its first one, so a copy or a reminder sent later knows it went.
 */
async function tellOwner(accountId: string, inv: { id: string; accountId: string; buyer: unknown; number: string | null; total: number; dueDate: Date | null; periodStart: string | null; periodEnd: string | null }) {
  const to = await recipientFor(inv);
  if (!to) return false;
  const app = (process.env.APP_URL || 'https://app.clor.in').replace(/\/$/, '');
  return recordedSend({ invoiceId: inv.id, accountId, kind: 'ISSUED', step: 'renewal', auto: true, toEmail: to.email }, () =>
    sendTemplate({
      templateKey: 'billing.renewal_invoice',
      to: to.email,
      toName: to.name,
      accountId,
      transactional: true,
      relatedType: 'BillingInvoice',
      relatedId: inv.id,
      data: {
        userName: to.name && to.name !== to.email ? to.name : '',
        number: inv.number || '',
        amount: rupees(inv.total),
        period: inv.periodStart && inv.periodEnd ? `${words(inv.periodStart)} to ${words(inv.periodEnd)}` : 'the next period',
        renewsOn: inv.periodStart ? words(inv.periodStart) : '',
        dueOn: inv.dueDate ? words(istDay(inv.dueDate)) : '',
        billingUrl: `${app}/?app=admin&open=invoices&invoice=${encodeURIComponent(inv.id)}`,
      },
    }),
  )
    .then((r) => !r.skipped)
    .catch(() => false);
}

// A zero-price period has no invoice or payment event to move its access date.
// Wait for the boundary so cancellation remains possible for the whole prior period.
async function renewCoveredPeriod(snapshot: Subscription, now: Date, startIso: string) {
  const { accountId, currentPeriodEnd: start } = snapshot;
  if (!start || start > now) return false;
  const end = periodEnd(start, snapshot.billingInterval === 'year' ? 'YEARLY' : 'MONTHLY');
  if (end <= now) return false;
  return platformPrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "accountId" = ${accountId} FOR UPDATE`;
    const sub = await tx.subscription.findUnique({ where: { accountId } });
    if (!sub || sub.id !== snapshot.id || +sub.updatedAt !== +snapshot.updatedAt || sub.currentPeriodEnd?.getTime() !== +start
        || sub.status !== 'active' || sub.cancelAtPeriodEnd || sub.trialEndsAt || sub.currency !== 'INR'
        || sub.gatewaySubscriptionId || sub.gatewayName || !sub.offerId || !offerCoversPlan(sub)) return false;
    const active = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Account" WHERE id = ${accountId} AND "suspendedAt" IS NULL FOR SHARE`;
    if (!active.length) return false;
    // A human draft, void, payment review or unsettled change needs Billing.
    const invoice = await tx.billingInvoice.findFirst({ where: { accountId, OR: [
      { renewalFor: startIso }, { periodStart: startIso }, { paymentReviewId: { not: null } },
    ] }, select: { id: true } });
    if (invoice || await tx.subscriptionChange.findFirst({ where: { accountId, status: 'OPEN' }, select: { id: true } })
        || await tx.subscriptionAddOn.findFirst({ where: { accountId, status: 'ACTIVE', listAmount: { gt: 0 } }, select: { id: true } })) return false;
    await tx.subscription.update({ where: { id: sub.id }, data: { currentPeriodStart: start, currentPeriodEnd: end } });
    await syncAccountEntitlement(accountId, tx);
    await tx.operatorAuditEvent.create({ data: {
      operatorUserId: SYSTEM_OPERATOR, targetAccountId: accountId, action: 'RENEWAL_OFFER_COVERED',
      detail: { offer: sub.offerCode, periodStart: startIso, nextRenewal: istDay(end) },
    } });
    return true;
  });
}

/** One pass: invoice every subscription that is due (`only`: just these accounts, for tests). */
export async function runRenewals(now = new Date(), only?: string[], mode: 'scheduled' | 'coveredOnly' | { reviewed: Review[] } = 'scheduled'): Promise<RenewalRun> {
  return outsideTenant('billing: renewal invoices', async () => {
    const settings = await invoicing();
    const out: RenewalRun = { issued: 0, covered: 0, skipped: 0, failed: [] };
    if (!settings.renewals.on) return out;
    const coveredOnly = mode === 'coveredOnly';
    const review = typeof mode === 'object' ? new Map(mode.reviewed.map(r => [r.accountId, r])) : null;
    const scope = review ? [...review.keys()] : only;
    let afterId: string | undefined;
    for (;;) {
      const due = await dueRenewals(now, coveredOnly ? 0 : settings.renewals.daysBefore, scope, coveredOnly, { afterId });
      if (review) {
        // Verify the entire selection before issuing the first invoice.
        const prices = await renewalPrices(due, now);
        if (due.length !== review.size || prices.some(({ sub, inv, customer }) => {
          const seen = review.get(sub.accountId);
          return !seen || inv || customer.paused || seen.version !== sub.updatedAt.toISOString()
            || seen.renewsOn !== customer.date || seen.total !== customer.total;
        })) throw new PaymentsError('The renewals changed. Refresh the list and check the dates and amounts again.', 409);
      }
      if (!due.length) break;
      await processBatch(due, now, coveredOnly, review, out);
      if (review || due.length < BATCH_SIZE || !(await invoicing()).renewals.on) break;
      afterId = due[due.length - 1].id;
    }
    return out;
  });
}

async function processBatch(due: Subscription[], now: Date, coveredOnly: boolean, review: Map<string, Review> | null, out: RenewalRun) {
  const accounts = await platformPrisma.account.findMany({ where: { id: { in: due.map(s => s.accountId) }, suspendedAt: null }, select: { id: true } });
  const eligible = new Set(accounts.map(a => a.id));
  for (const sub of due) {
    if (!eligible.has(sub.accountId)) {
      out.skipped += 1;
      continue;
    }
    const startIso = istDay(sub.currentPeriodEnd!);
    const period = sub.billingInterval === 'year' ? 'YEARLY' : 'MONTHLY';
    const lastIso = new Date(periodEnd(utcDay(startIso), period).getTime() - 86_400_000).toISOString().slice(0, 10);
    const had = await platformPrisma.billingInvoice.findFirst({ where: { accountId: sub.accountId, renewalFor: startIso }, select: { id: true, status: true, lines: true, periodStart: true, periodEnd: true, months: true, updatedAt: true } });
    /* Issued already, or cancelled by staff: done. A draft left by a run that failed to issue it is tried again. */
    if (had && (review || had.status !== 'DRAFT')) {
      out.skipped += 1;
      continue;
    }
    let draft = had;
    let inv: Awaited<ReturnType<typeof issueInvoice>>;
    try {
      // The manual button authorises issuing invoices only. A saved draft
      // from before a full discount must never be sent automatically.
      const covered = offerCoversPlan(sub);
      const lines = coveredOnly ? [] : renewalLines(sub, await addOnLines(sub.accountId, sub.billingInterval));
      // Only retry an interrupted draft if it still represents this period and price.
      if (had && (had.months !== (period === 'YEARLY' ? 12 : 1) || had.periodStart !== startIso || had.periodEnd !== lastIso || !isDeepStrictEqual(had.lines, cleanLines(lines).lines))) {
        out.skipped += 1;
        continue;
      }
      if (!lines.length) {
        if (covered && !draft && !review && await renewCoveredPeriod(sub, now, startIso)) {
          clearAccessCache();
          out.covered += 1;
        } else out.skipped += 1;
        continue;
      }
      if (!draft) {
        draft = await createDraft(
          { accountId: sub.accountId, lines, periodStart: startIso, periodEnd: lastIso, months: period === 'YEARLY' ? 12 : 1, note: 'Renewal of your CLOR subscription.' },
          null,
          { source: 'RENEWAL', renewalFor: startIso },
        );
      }
      inv = await issueInvoice(draft.id, null, { renewal: { version: sub.updatedAt, draftVersion: draft.updatedAt, total: review?.get(sub.accountId)?.total } });
    } catch (e) {
      if (isUnique(e) || (e instanceof PaymentsError && e.code === 'RENEWAL_CHANGED')) {
        out.skipped += 1;
        continue;
      }
      /* A draft that could not be issued stays under Invoices, Drafts, and the next run tries it again. */
      const reason = `${draft ? 'Drafted, not issued' : 'Not drafted'}: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
      out.failed.push({ accountId: sub.accountId, reason });
      await platformPrisma.operatorAuditEvent
        .create({ data: { operatorUserId: SYSTEM_OPERATOR, action: 'INVOICE_RENEWAL_FAILED', targetAccountId: sub.accountId, detail: { invoiceId: draft?.id ?? null, period: `${startIso} to ${lastIso}`, reason } as any } })
        .catch(() => null);
      continue;
    }
    out.issued += 1;
    /* Issued: what follows is told, never counted as a failure to issue. */
    const emailed = await tellOwner(sub.accountId, inv).catch(() => false);
    await autoSend(inv.id).catch(() => null);
    await platformPrisma.operatorAuditEvent
      .create({
        data: {
          operatorUserId: SYSTEM_OPERATOR,
          action: 'INVOICE_RENEWAL_ISSUED',
          targetAccountId: sub.accountId,
          detail: { invoiceId: inv.id, number: inv.number, total: rupees(inv.total), period: `${startIso} to ${lastIso}`, emailed: emailed ? 'yes' : 'no, send it from Billing' } as any,
        },
      })
      .catch(() => null);
  }
}

export function startRenewals({ intervalMs = EVERY_MS, startupDelayMs = 180_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () =>
    exclusive('billing.renewals', leaseFor(intervalMs), () => runRenewals(), { idempotent: true })
      .then((r) => r && (r.issued || r.covered || r.failed.length) && console.log('[billing.renewals]', JSON.stringify(r)))
      .catch((e) => console.error('[billing.renewals] failed:', e instanceof Error ? e.message : e));
  registerJob('billing.renewals', tick, intervalMs);
  // Staff deals start at UTC midnight. Check at that boundary as well as
  // on the ordinary six-hour catch-up, without sending invoices early.
  const dayMs = 86_400_000;
  const boundary = () => {
    const t = setTimeout(() => {
      timer = boundary();
      void exclusive('billing.coveredRenewals', leaseFor(intervalMs), () => runRenewals(new Date(), undefined, 'coveredOnly'), { idempotent: true })
        .then(r => r && (r.covered || r.failed.length) && console.log('[billing.coveredRenewals]', JSON.stringify(r)))
        .catch(e => console.error('[billing.coveredRenewals] failed:', e instanceof Error ? e.message : e));
    }, dayMs - Date.now() % dayMs);
    t.unref?.();
    return t;
  };
  let timer = boundary();
  let i: ReturnType<typeof setInterval> | undefined;
  const t = setTimeout(() => {
    tick();
    i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => { clearTimeout(t); clearTimeout(timer); clearInterval(i); };
}
