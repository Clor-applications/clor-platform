import { dealLine } from '../../billing/invoices.js';
import type { Subscription } from '../../generated/platform/index.js';

export const estimateFields = {
  accountId: true, status: true, billingInterval: true, currency: true, currentPeriodEnd: true,
  cancelAtPeriodEnd: true, planName: true, planUnit: true, quantity: true, periodAmount: true,
  listAmount: true, offerCode: true, offerEndsAt: true,
} as const;

// Only the base plan. The renewal queue checks issued invoices, add-ons and tax.
export function nextPlanAmount(sub: Pick<Subscription, keyof typeof estimateFields>, now: Date) {
  const end = sub.currentPeriodEnd;
  if (sub.status !== 'active' || sub.cancelAtPeriodEnd || !end || end <= now ||
      sub.currency !== 'INR' || !['month', 'year'].includes(sub.billingInterval ?? '')) return null;
  return dealLine(sub, end)?.amount ?? null;
}
