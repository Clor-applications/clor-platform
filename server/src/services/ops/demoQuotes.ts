import { isDeepStrictEqual } from 'node:util';
import { DealError, type Deal } from '../pricing/deals.js';

// The tax split can change when the buyer's state becomes known. Compare the
// rate and full charge, including the list price that applies after a discount.
export function priceTerms(d: Deal) {
  const { plan, period, quantity, listAmount, discount, periodAmount, total, offer, tax } = d;
  return { plan, period, quantity, listAmount, discount, periodAmount, total, offer,
    tax: { charged: tax.charged, amount: tax.amount, ratePercent: tax.ratePercent } };
}

export type SavedQuote = {
  deal: Deal;
  renewal: number | null;
  needsApproval: boolean;
  version: number;
  createdAt: string;
  validThrough: string;
};

export const quoteExpiry = (date: string) => new Date(date + 'T23:59:59.999+05:30');
export const expired = (date: string) => !(quoteExpiry(date).getTime() > Date.now());

export function checkQuote(saved: unknown, deal: Deal, renewal: number | null) {
  if (!saved) throw new DealError('This quote was replaced, used or belongs to another account. Reopen the demo request.', 409);
  const quote = saved as SavedQuote;
  if (expired(quote.validThrough)) throw new DealError('The quote expired. Review prices with the client and save a new quote.', 409);
  return renewal === quote.renewal && isDeepStrictEqual(priceTerms(quote.deal), priceTerms(deal));
}

export const changedPrice = () => new DealError('The price, apps or offer changed. Review the new terms with the client before continuing.', 409);
