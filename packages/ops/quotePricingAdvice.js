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
