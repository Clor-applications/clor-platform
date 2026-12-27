import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { istDate } from '../utils/istDate.js';
import { sendTemplate } from '../services/mailer.js';
import { rupees } from '../services/pricing/engine.js';
import type { NormalizedEvent } from './gateway.js';
import { recipientFor, recordedSend } from './invoiceEmail.js';
import { invoicing } from './invoicing.js';

/** A provider saying a payment did not go through. */
export const FAILED_PAYMENTS = ['payment.failed', 'PAYMENT_FAILED_WEBHOOK'];

/**
 * Tell the customer an online payment of a CLOR invoice failed, and where to
 * try again. It is one of the automatic payment emails, so it follows the same
 * switch in Ops (Money, Invoice settings, Reminders) and the same per-invoice
 * stop. At most one a day for an invoice, however many tries failed. The
 * invoice must belong to the account the event names and still be unpaid.
 */
export async function tellPaymentFailed(ev: NormalizedEvent): Promise<boolean> {
  if (!FAILED_PAYMENTS.includes(ev.type)) return false;
  const raw = ev.raw as any;
  const invoiceId = raw?.payload?.payment?.entity?.notes?.invoiceId || raw?.data?.order?.order_tags?.invoiceId;
  if (typeof invoiceId !== 'string' || !ev.accountId) return false;
  return outsideTenant('billing: failed payment email', async () => {
    if (!(await invoicing()).reminders.on) return false;
    const inv = await platformPrisma.billingInvoice.findUnique({ where: { id: invoiceId } });
    if (!inv || inv.accountId !== ev.accountId || inv.status !== 'ISSUED' || inv.paymentReviewId || inv.remindersOff) return false;
    const to = await recipientFor(inv);
    if (!to) return false;
    const app = (process.env.APP_URL || 'https://app.clor.in').replace(/\/$/, '');
    const sent = await recordedSend({ invoiceId: inv.id, accountId: inv.accountId, kind: 'REMINDER', step: `failed:${istDate(new Date())}`, auto: true, toEmail: to.email }, () =>
      sendTemplate({
        templateKey: 'billing.payment_failed',
        to: to.email,
        toName: to.name,
        accountId: inv.accountId,
        transactional: true,
        relatedType: 'BillingInvoice',
        relatedId: inv.id,
        data: {
          userName: to.name && to.name !== to.email ? to.name : '',
          number: inv.number || '',
          amount: rupees(inv.total),
          invoiceUrl: `${app}/?app=admin&open=invoices&invoice=${encodeURIComponent(inv.id)}`,
        },
      }),
    );
    return !sent.skipped && sent.delivery !== 'SUPPRESSED';
  });
}
