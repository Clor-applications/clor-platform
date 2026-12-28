import { may } from './opsTools';

export function quotePricingAdvice(status, role) {
  if (status === 'UNAVAILABLE') return {
    title: 'Could not check demo prices',
    note: 'Open Demo pricing to check again before quoting. You can still follow up with clients.',
  };
  if (status !== 'NO_PLANS' && status !== 'NO_BOOK') return null;
  return {
    title: status === 'NO_BOOK' ? 'No price book is published' : 'No published plan is available for demo quotes',
    note: may(role, 'BILLING')
      ? 'Before the first client quote, check plans, prices and tax. Publish only agreed terms, then refresh Demo pricing.'
      : 'Ask Finance or an Ops owner to review the price book. Refresh Demo pricing before giving the client a price.',
  };
}

// A preview is safe to show only for the selected price list and exact inputs.
// All amounts are integer paise. No missing amount should render as a zero.
export function matchesEstimate(result, input) {
  const deal = result?.deal;
  const amount = n => Number.isSafeInteger(n) && n >= 0;
  return result?.sample === input.sample && result.version === input.version &&
    typeof result.needsApproval === 'boolean' && (result.renewal === null || amount(result.renewal)) &&
    deal?.plan?.ref === input.ref && deal.period === input.period && deal.quantity === input.quantity &&
    (deal.offer?.code || null) === input.offerCode &&
    [deal.total, deal.listAmount, deal.periodAmount, deal.discount, deal.tax?.amount].every(amount) &&
    deal.periodAmount === deal.listAmount - deal.discount && deal.total === deal.periodAmount + deal.tax.amount;
}
