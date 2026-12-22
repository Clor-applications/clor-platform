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
import { renewalLines } from './renewalPricing.js';
import { createDraft, issueInvoice } from './invoices.js';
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

export type RenewalRun = { issued: number; skipped: number; failed: Array<{ accountId: string; reason: string }> };

/** The subscriptions whose next period should be invoiced now. */
export async function dueRenewals(now = new Date(), daysBefore = 7, only?: string[]) {
  return platformPrisma.subscription.findMany({
    where: {
      ...(only ? { accountId: { in: only } } : {}),
      status: 'active',
      cancelAtPeriodEnd: false,
      periodAmount: { not: null },
      billingInterval: { in: ['month', 'year'] },
      currentPeriodEnd: { lte: new Date(now.getTime() + daysBefore * 86_400_000), gt: new Date(now.getTime() - PAST_DAYS * 86_400_000) },
    },
    orderBy: { currentPeriodEnd: 'asc' },
    take: 500,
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

/** One pass: invoice every subscription that is due (`only`: just these accounts, for tests). */
export async function runRenewals(now = new Date(), only?: string[]): Promise<RenewalRun> {
  return outsideTenant('billing: renewal invoices', async () => {
    const settings = await invoicing();
    const out: RenewalRun = { issued: 0, skipped: 0, failed: [] };
    if (!settings.renewals.on) return out;
    const due = await dueRenewals(now, settings.renewals.daysBefore, only);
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
      const had = await platformPrisma.billingInvoice.findFirst({ where: { accountId: sub.accountId, renewalFor: startIso }, select: { id: true, status: true } });
      /* Issued already, or cancelled by staff: done. A draft left by a run that failed to issue it is tried again. */
      if (had && had.status !== 'DRAFT') {
        out.skipped += 1;
        continue;
      }
      let draftId: string | null = had?.id ?? null;
      let inv: Awaited<ReturnType<typeof issueInvoice>>;
      try {
        if (!draftId) {
          /* The offer's price only if it lasts beyond the moment the paid period ends. */
          const lines = renewalLines(sub, await addOnLines(sub.accountId, sub.billingInterval));
          if (!lines.length) {
            out.skipped += 1;
            continue;
          }
          const draft = await createDraft(
            { accountId: sub.accountId, lines, periodStart: startIso, periodEnd: lastIso, months: period === 'YEARLY' ? 12 : 1, note: 'Renewal of your CLOR subscription.' },
            null,
            { source: 'RENEWAL', renewalFor: startIso },
          );
          draftId = draft.id;
        }
        inv = await issueInvoice(draftId, null);
      } catch (e) {
        if (isUnique(e) || (e instanceof PaymentsError && e.code === 'RENEWAL_CHANGED')) {
          out.skipped += 1;
          continue;
        }
        /* A draft that could not be issued stays under Invoices, Drafts, and the next run tries it again. */
        const reason = `${draftId ? 'Drafted, not issued' : 'Not drafted'}: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
        out.failed.push({ accountId: sub.accountId, reason });
        await platformPrisma.operatorAuditEvent
          .create({ data: { operatorUserId: SYSTEM_OPERATOR, action: 'INVOICE_RENEWAL_FAILED', targetAccountId: sub.accountId, detail: { invoiceId: draftId, period: `${startIso} to ${lastIso}`, reason } as any } })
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
    return out;
  });
}

export function startRenewals({ intervalMs = EVERY_MS, startupDelayMs = 180_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () =>
    exclusive('billing.renewals', leaseFor(intervalMs), () => runRenewals(), { idempotent: true })
      .then((r) => r && (r.issued || r.failed.length) && console.log('[billing.renewals]', JSON.stringify(r)))
      .catch((e) => console.error('[billing.renewals] failed:', e instanceof Error ? e.message : e));
  registerJob('billing.renewals', tick, intervalMs);
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}
