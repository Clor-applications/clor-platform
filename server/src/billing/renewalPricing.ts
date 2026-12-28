import type { Subscription } from '../generated/platform/index.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { istDate } from '../utils/istDate.js';
import { taxSetting } from '../services/pricing/settings.js';
import { buyerLocation, dealLine, invoiceTotals, missingRegularPrice, type Line } from './invoices.js';
import { addOnLines, renewalAddOns } from './addOns.js';

export function offerCoversPlan(sub: Subscription) {
  return sub.periodAmount === 0 && !!sub.offerCode?.trim() && !!sub.planName?.trim() && (sub.listAmount ?? 0) > 0
    && !!sub.currentPeriodEnd && dealLine(sub, sub.currentPeriodEnd)?.amount === 0;
}

export function renewalLines(sub: Subscription, extras: Line[]) {
  // Never let paid extras become the entire renewal when the plan is unpriced.
  if (sub.currentPeriodEnd && missingRegularPrice(sub, sub.currentPeriodEnd)) return [];
  const plan = sub.currentPeriodEnd && dealLine(sub, sub.currentPeriodEnd);
  return [...(plan && plan.amount > 0 ? [plan] : []), ...extras];
}

// A priced deal replaces the individual app prices. The account overview
// still needs a monthly equivalent, even when the deal is paid yearly.
export async function dealRate(sub: Subscription) {
  if (sub.status !== 'active' || sub.currency !== 'INR' || !['month', 'year'].includes(sub.billingInterval || '')) return null;
  const plan = dealLine(sub, sub.currentPeriodStart ?? new Date());
  if (!plan) return null;
  const extras = await addOnLines(sub.accountId, sub.billingInterval);
  const periodAmount = extras.reduce((n, line) => n + line.amount, plan.amount);
  return { periodAmount, monthly: Math.round(periodAmount / (sub.billingInterval === 'year' ? 12 : 1)),
    interval: sub.billingInterval, status: sub.status, currency: sub.currency, unpriced: [] };
}

export function cycleFor(sub: Subscription) {
  const trial = sub.status === 'trialing';
  const end = trial ? sub.trialEndsAt : sub.currentPeriodEnd;
  const date = end ? istDate(end) : null;
  return { trial, end, date, cycle: (trial ? 'trial:' : 'renewal:') + (date || 'undated') };
}

// Load one page together. Use the same first company, state, GST rounding,
// offer boundary and active add-ons as the issuing job. A saved invoice wins.
export async function renewalPrices(subs: Subscription[], now = new Date()) {
  const ids = subs.map(s => s.accountId);
  const dates = subs.flatMap(s => s.currentPeriodEnd ? [istDate(s.currentPeriodEnd)] : []);
  const [accounts, extras, invoices, gst, paid] = await Promise.all([
    db.account.findMany({ where: { id: { in: ids } }, select: {
      id: true, name: true, code: true, suspendedAt: true,
      orgs: { where: { archivedAt: null }, orderBy: { createdAt: 'asc' }, take: 1, select: {
        name: true, branches: { where: { isActive: true }, orderBy: { createdAt: 'asc' }, take: 1, select: { state: true, gstin: true } },
      } },
    } }),
    db.subscriptionAddOn.findMany({ where: { accountId: { in: ids }, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } }),
    db.billingInvoice.findMany({ where: { accountId: { in: ids }, renewalFor: { in: dates }, source: 'RENEWAL' },
      select: { id: true, accountId: true, renewalFor: true, status: true, number: true, total: true, subtotal: true, taxTotal: true,
        dueDate: true, issueDate: true, paymentReviewId: true, payLinkId: true, remindersOff: true, reminderCount: true } }),
    taxSetting(),
    db.billingInvoice.groupBy({ by: ['accountId'], where: { accountId: { in: ids }, status: 'PAID', source: 'RENEWAL' },
      _max: { renewalFor: true } }),
  ]);
  return subs.map(sub => {
    const account = accounts.find(a => a.id === sub.accountId);
    const org = account?.orgs[0];
    const { date, trial, cycle } = cycleFor(sub);
    const inv = !trial && date ? invoices.find(i => i.accountId === sub.accountId && i.renewalFor === date) : null;
    const issued = inv && inv.status !== 'DRAFT' ? inv : null;
    const stopping = sub.cancelAtPeriodEnd || sub.status === 'cancelled';
    const paused = sub.status === 'paused' || Boolean(account?.suspendedAt);
    const paidFrom = paid.find(i => i.accountId === sub.accountId)?._max.renewalFor;
    const expiry = sub.offerCode && sub.offerEndsAt ? istDate(sub.offerEndsAt) : null;
    const offerEnds = expiry && (!paidFrom || paidFrom < expiry) ? expiry : null;
    const regular = Boolean(offerEnds && sub.currentPeriodEnd && sub.offerEndsAt! <= sub.currentPeriodEnd);
    const addOns = renewalAddOns(extras.filter(e => e.accountId === sub.accountId), sub.billingInterval);
    const lines = renewalLines(sub, addOns);
    const state = buyerLocation(org?.branches[0]).stateCode;
    const base = sub.currentPeriodEnd && dealLine(sub, sub.currentPeriodEnd)?.amount;
    // An offer may cover the entire plan. The issuing job still skips empty invoices.
    const fullyDiscounted = offerCoversPlan(sub);
    const priceCheck = !issued && !stopping && !paused && sub.status === 'active' &&
      !!sub.currentPeriodEnd && missingRegularPrice(sub, sub.currentPeriodEnd);
    const priced = !priceCheck && !trial && !stopping && !paused && sub.status === 'active' && date && sub.currency === 'INR'
      && ['month', 'year'].includes(sub.billingInterval || '') && sub.periodAmount != null && (lines.length > 0 || fullyDiscounted);
    const estimate = priced ? invoiceTotals(lines, state, gst) : null;
    const bill = issued?.status === 'VOID' ? null : issued ?? estimate;
    const comparable = estimate && (!issued || (issued.status !== 'VOID' && issued.subtotal === estimate.subtotal));
    // Only project a later amount if the next period still carries the offer.
    // A conflicting invoice, payment review or missing list price needs Billing.
    const normal = comparable && offerEnds && !regular && sub.offerEndsAt && sub.listAmount != null &&
      base != null && base < sub.listAmount && !issued?.paymentReviewId && (!issued || issued.total === estimate?.total)
      ? dealLine(sub, sub.offerEndsAt) : null;
    const later = normal ? invoiceTotals([normal, ...addOns], state, gst) : null;
    const customer = {
      ended: Boolean(trial && sub.trialEndsAt && sub.trialEndsAt <= now),
      trial, date, stopping, paused, priceCheck, plan: sub.planName, interval: sub.billingInterval,
      offerEnds: comparable ? offerEnds : null, regular,
      offerPrice: comparable && regular ? sub.periodAmount : null,
      base: comparable ? base ?? null : null,
      afterOffer: later ? { subtotal: later.subtotal, tax: later.taxTotal, total: later.total } : null,
      subtotal: bill?.subtotal ?? null, tax: bill?.taxTotal ?? null, total: bill?.total ?? null,
      invoice: issued ? { id: issued.id, number: issued.number, status: issued.status, held: !!issued.paymentReviewId,
        paymentStarted: issued.status === 'ISSUED' && Boolean(issued.payLinkId) && !issued.paymentReviewId,
        due: issued.dueDate && istDate(issued.dueDate) } : null,
    };
    return { sub, cycle, customer, inv, name: org?.name || account?.name || 'Customer', code: account?.code,
      priceChanged: Boolean(estimate && inv && estimate.total !== inv.total) || Boolean(!trial && regular && sub.periodAmount !== sub.listAmount) };
  });
}
