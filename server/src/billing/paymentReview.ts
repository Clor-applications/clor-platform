import { z } from 'zod';
import type { BillingInvoice, PaymentEvent, Prisma } from '../generated/platform/index.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { syncAccountEntitlement } from '../services/subscriptions.js';
import { cancelUnsentInvoiceMail } from './invoiceMailCancel.js';
import { paidUntil } from './events.js';
import type { NormalizedEvent } from './gateway.js';
import { PaymentsError } from './providers.js';

type Tx = Prisma.TransactionClient;
type Proposal = { by: string; action: 'MATCH' | 'RELEASE' | 'ADJUST'; reference: string; amount: number; note: string; at: string };
export type Review = {
  owner?: string; proposal?: Proposal; canMatch: boolean; reason: string;
  adjustment?: { tds: number; shortBy: number; paidOn: string };
  decision?: { by: string; at: string; note: string; action: string };
};
const conflict = () => new PaymentsError('The payment changed. Refresh the log and check again.', 409);
const held = 'Finance is checking this payment. Do not ask the customer to pay again.';

async function lockEvent(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "PaymentEvent" WHERE id = ${id} FOR UPDATE`;
  return tx.paymentEvent.findUnique({ where: { id } });
}

async function lockInvoice(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "BillingInvoice" WHERE id = ${id} FOR UPDATE`;
  return tx.billingInvoice.findUnique({ where: { id } });
}

// Also look for older settlements made before settlementKey existed. Link IDs
// are identifiers of checkout pages and cannot replace a payment reference.
async function used(tx: Tx, gateway: string, reference: string) {
  const key = gateway + ':' + reference;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  return Boolean(await tx.paymentEvent.findUnique({ where: { settlementKey: key }, select: { id: true } })
    || await tx.billingInvoice.findFirst({ where: { payLinkGateway: gateway, paymentReference: reference, status: 'PAID' }, select: { id: true } }));
}

// Reserve the same bank reference used by ordinary manual payments. A second
// operator must verify the actual cash and the amount CLOR agreed to waive.
export async function requestAdjustment(inv: BillingInvoice, actor: string, input: {
  amount: number; tds: number; reference: string; paidOn: Date; note: string;
}) {
  const reference = input.reference.trim().toUpperCase();
  const shortBy = inv.total - input.tds - input.amount;
  const detail = 'Waiting for a second billing operator to check the short payment in Payments.';
  const review: Review = {
    owner: actor, canMatch: false, reason: 'The bank payment and any tax withheld do not cover this invoice.',
    adjustment: { shortBy, tds: input.tds, paidOn: input.paidOn.toISOString() },
    proposal: { by: actor, action: 'ADJUST', reference, amount: input.amount, at: new Date().toISOString(), note: input.note },
  };
  try {
    const eventId = 'manual:' + reference;
    const data = { gateway: 'manual', eventId, type: 'payment.manual', accountId: inv.accountId, reference, amount: input.amount };
    const id = await platformPrisma.$transaction(async tx => {
      const event = await tx.paymentEvent.create({ data: {
        ...data, recordedByUserId: actor, matchedInvoiceId: inv.id, review, detail, status: 'REVIEW',
        normalized: { ...data, invoice: { invoiceId: inv.id, amountPaid: input.amount, currency: 'INR', linkId: '' } },
        payload: JSON.stringify({ ...data, ...review.adjustment }),
      } });
      const claim = await tx.billingInvoice.updateMany({
        where: { id: inv.id, accountId: inv.accountId, total: inv.total, status: 'ISSUED', paymentReviewId: null },
        data: { paymentReviewId: event.id },
      });
      if (!claim.count) throw conflict();
      return event.id;
    });
    await cancelUnsentInvoiceMail(inv.id, 'REVIEW');
    return { reviewId: id, detail };
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') throw new PaymentsError('That bank reference is already recorded or awaiting review.', 409);
    throw error;
  }
}

async function settle(tx: Tx, event: PaymentEvent, inv: BillingInvoice, reference: string, review?: Review) {
  if (inv.status !== 'ISSUED' || (inv.paymentReviewId && inv.paymentReviewId !== event.id)) throw conflict();
  const now = new Date();
  const adjustment = review?.adjustment;
  const amount = adjustment ? event.amount! : inv.total;
  await tx.billingInvoice.update({ where: { id: inv.id }, data: {
    status: 'PAID', paidAt: adjustment ? new Date(adjustment.paidOn) : now, paidAmount: amount, paymentReference: reference,
    ...(adjustment ? { paidByUserId: event.recordedByUserId, tdsDeducted: adjustment.tds || null } : {}),
    paymentEventId: event.id, paymentReviewId: null,
  } });
  let status: 'APPLIED' | 'RECORDED' = 'APPLIED';
  let detail = `Invoice ${inv.number} is paid. The receipt is available in Admin Centre.`;
  if (inv.source === 'ADDON') {
    await tx.subscriptionChange.updateMany({ where: { invoiceId: inv.id, status: 'OPEN' }, data: { status: 'PAID', settledAt: now, settledByUserId: event.recordedByUserId } });
  } else {
    await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "accountId" = ${inv.accountId} FOR UPDATE`;
    const sub = await tx.subscription.findUnique({ where: { accountId: inv.accountId } });
    if (sub && ['active', 'trialing', 'past_due'].includes(sub.status)) {
      const until = paidUntil(sub.currentPeriodEnd, inv.months, inv.periodStart, now);
      await tx.subscription.update({ where: { id: sub.id }, data: { status: 'active', currentPeriodEnd: until, gatewayName: adjustment ? undefined : event.gateway } });
    } else if (sub) {
      status = 'RECORDED';
      detail += ' The subscription was not started again. Check the account before restoring access.';
    }
  }
  await tx.paymentEvent.update({ where: { id: event.id }, data: {
    accountId: inv.accountId, matchedInvoiceId: inv.id, reference, settlementKey: event.gateway + ':' + reference,
    amount, status, detail, processed: true, processedAt: now, attempts: { increment: 1 },
    ...(review ? { review, reviewVersion: { increment: 1 } } : {}),
  } });
  await syncAccountEntitlement(inv.accountId, tx);
  return { status, detail, invoice: inv };
}

// Capture and hold in one commit. If a worker stops here, Finance can resume
// this exact event without creating a new charge or losing the payment hold.
export async function captureInvoicePayment(ev: NormalizedEvent, data: Prisma.PaymentEventCreateInput) {
  const linkId = ev.invoice?.linkId;
  const event = await platformPrisma.$transaction(async tx => {
    const matches = linkId ? await tx.billingInvoice.findMany({
      where: { payLinkGateway: ev.gateway, payLinkId: linkId }, take: 2, select: { id: true, accountId: true },
    }) : [];
    const match = matches.length === 1 ? matches[0] : null;
    const row = await tx.paymentEvent.create({ data: {
      ...data, accountId: match?.accountId ?? null, matchedInvoiceId: match?.id ?? null,
      status: 'PROCESSING', detail: 'Checking the payment. Do not collect again.',
    } });
    if (match) {
      const claim = await tx.billingInvoice.updateMany({
        where: { id: match.id, payLinkGateway: ev.gateway, payLinkId: linkId, status: 'ISSUED', paymentReviewId: null },
        data: { paymentReviewId: row.id },
      });
      if (claim.count) return { id: row.id, held: match.id };
    }
    return { id: row.id, held: null };
  });
  if (event.held) await cancelUnsentInvoiceMail(event.held, 'REVIEW');
  return event;
}

export async function payInvoice(ev: NormalizedEvent, id: string) {
  const p = ev.invoice!;
  const result = await platformPrisma.$transaction(async tx => {
    const event = await lockEvent(tx, id);
    if (!event || (event.status !== 'FAILED' && (event.processed || event.status !== 'PROCESSING'))) throw conflict();
    const candidates = p.linkId ? await tx.billingInvoice.findMany({
      where: { payLinkGateway: ev.gateway, payLinkId: p.linkId }, take: 2, select: { id: true },
    }) : [];
    const invoice = candidates.length === 1 ? await lockInvoice(tx, candidates[0].id) : null;
    const inv = invoice && invoice.payLinkId === p.linkId && invoice.payLinkGateway === ev.gateway ? invoice : null;
    if (event.matchedInvoiceId && inv?.id !== event.matchedInvoiceId) throw conflict();
    const review = async (reason: string, canMatch = false) => {
      const hold = inv?.status === 'ISSUED' && (!inv.paymentReviewId || inv.paymentReviewId === id) ? inv : null;
      if (hold && !hold.paymentReviewId) await tx.billingInvoice.update({ where: { id: hold.id }, data: { paymentReviewId: id } });
      const detail = hold ? reason + ' ' + held : reason;
      await tx.paymentEvent.update({ where: { id }, data: {
        status: 'REVIEW', processed: true, processedAt: new Date(), detail, attempts: { increment: 1 },
        accountId: inv?.accountId ?? null, matchedInvoiceId: inv?.id ?? null, review: { reason, canMatch: canMatch && !!hold },
      } });
      return { status: 'REVIEW' as const, detail, hold };
    };
    if (!inv) return review('No single invoice has this payment link. Check the original provider record.');
    if (inv.status === 'PAID' && inv.paymentEventId === id) {
      await syncAccountEntitlement(inv.accountId, tx);
      const detail = 'Payment already recorded. Refreshed access without collecting again.';
      await tx.paymentEvent.update({ where: { id }, data: { status: 'APPLIED', detail, attempts: { increment: 1 }, processed: true, processedAt: new Date() } });
      return { status: 'APPLIED' as const, detail, invoice: inv };
    }
    if (inv.status !== 'ISSUED' || (inv.paymentReviewId && inv.paymentReviewId !== id)) return review('This invoice is already paid, cancelled or under review. Check for a second payment.');
    if (p.conflict || (ev.accountId && ev.accountId !== inv.accountId) || (p.invoiceId && p.invoiceId !== inv.id)
        || (inv.payLinkAmount != null && inv.payLinkAmount !== inv.total))
      return review('The company, invoice or provider details disagree. Check the original payment.');
    if (p.currency && p.currency !== 'INR') return review('The payment currency differs from the invoice currency.');
    if (p.amountPaid != null && p.amountPaid !== inv.total)
      return review(p.amountPaid < inv.total ? 'The customer paid less than invoice total.' : 'The payment exceeds the invoice total.');
    const reference = ev.reference?.trim();
    if (!p.currency || p.amountPaid == null || !reference || reference.length > 120)
      return review('The provider did not confirm the amount, currency or payment reference.', true);
    if (await used(tx, ev.gateway, reference)) return review('Another invoice already uses this provider reference.');
    return settle(tx, event, inv, reference);
  });
  if ('hold' in result && result.hold) await cancelUnsentInvoiceMail(result.hold.id, 'REVIEW');
  return { status: result.status, detail: result.detail };
}

export const decisionSchema = z.object({
  version: z.number().int().nonnegative(),
  action: z.enum(['TAKE', 'MATCH', 'ADJUST', 'RELEASE', 'APPROVE', 'RETURN']),
  note: z.string().trim().min(8).max(500).optional(),
  reference: z.string().trim().min(1).max(120).optional(),
  amount: z.number().int().positive().optional(),
  currency: z.literal('INR').optional(),
});

export async function reviewPayment(id: string, actor: string, input: z.infer<typeof decisionSchema>) {
  const result = await platformPrisma.$transaction(async tx => {
    const event = await lockEvent(tx, id);
    if (!event || event.status !== 'REVIEW' || event.reviewVersion !== input.version) throw conflict();
    const review = event.review as Review;
    const proposal = review.proposal;
    const at = new Date().toISOString();
    const inv = event.matchedInvoiceId ? await lockInvoice(tx, event.matchedInvoiceId) : null;
    const save = async (detail: string, status = 'REVIEW') => {
      await tx.paymentEvent.update({ where: { id }, data: { review, reviewVersion: { increment: 1 }, status, detail,
        ...(status === 'RECORDED' ? { processed: true, processedAt: new Date(),
          ...(review.adjustment ? { eventId: 'released:' + id } : {}) } : {}),
      } });
      return { status, detail };
    };
    if (input.action === 'TAKE') {
      if (proposal) throw conflict();
      review.owner = actor;
      return save(review.reason + ' Assigned to Finance.');
    }
    if (!input.note) throw new PaymentsError('Explain the evidence in at least eight characters.', 400);
    if (input.action === 'MATCH' || input.action === 'ADJUST' || input.action === 'RELEASE') {
      if (proposal || review.owner !== actor) throw new PaymentsError('Take responsibility for this review first.', 403);
      if (input.action === 'MATCH') {
        if (!review.canMatch || !inv || inv.paymentReviewId !== id || input.amount !== inv.total || !input.reference || !input.currency
            || (event.reference && event.reference.trim() !== input.reference))
          throw new PaymentsError('Verify the exact invoice amount in INR and the provider reference.', 409);
        if (await used(tx, event.gateway, input.reference)) throw new PaymentsError('That reference has already been used.', 409);
      }
      if (input.action === 'ADJUST' && !review.adjustment) throw conflict();
      review.proposal = { by: actor, action: input.action, note: input.note, at,
        reference: input.action === 'ADJUST' ? event.reference! : input.reference || '', amount: input.action === 'ADJUST' ? event.amount! : input.amount || 0 };
      return save('Waiting for another billing operator to verify the proposed action.');
    }
    if (!proposal) throw conflict();
    if (proposal.by === actor || (review.adjustment && event.recordedByUserId === actor)) throw new PaymentsError('Another billing operator must review your proposal.', 403);
    review.decision = { by: actor, at, note: input.note, action: input.action };
    if (input.action === 'RETURN') {
      delete review.proposal;
      return save('Returned to Finance for further checks. ' + review.reason);
    }
    if (proposal.action === 'ADJUST') {
      const adjustment = review.adjustment;
      if (!inv || inv.paymentReviewId !== id || inv.accountId !== event.accountId || !adjustment || event.gateway !== 'manual'
          || !event.reference || !event.amount || event.amount + adjustment.tds + adjustment.shortBy !== inv.total
          || adjustment.shortBy <= 0 || event.eventId !== 'manual:' + event.reference) throw conflict();
      return settle(tx, event, inv, event.reference, review);
    }
    if (proposal.action === 'MATCH') {
      if (!inv || inv.paymentReviewId !== id || inv.accountId !== event.accountId || inv.total !== proposal.amount || !review.canMatch
          || inv.payLinkGateway !== event.gateway || inv.payLinkId !== (event.normalized as any)?.invoice?.linkId) throw conflict();
      if (await used(tx, event.gateway, proposal.reference)) throw new PaymentsError('That reference has already been used.', 409);
      return settle(tx, event, inv, proposal.reference, review);
    }
    if (proposal.action !== 'RELEASE') throw conflict();
    if (inv?.paymentReviewId === id) {
      await tx.billingInvoice.update({ where: { id: inv.id }, data: { paymentReviewId: null, payLinkAt: null, payLinkUrl: null, payLinkId: null, payLinkGateway: null, payLinkAmount: null } });
    }
    return save('Finance completed its review without applying the payment. Invoice status unchanged.', 'RECORDED');
  });
  if ('invoice' in result && result.invoice) await cancelUnsentInvoiceMail((result.invoice as BillingInvoice).id, 'PAID');
  return { status: result.status, detail: result.detail };
}
