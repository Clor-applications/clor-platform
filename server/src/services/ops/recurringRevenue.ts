type Price = { periodAmount: number | null; listAmount: number | null; offerEndsAt: Date | null };

/** The current subscription price, including the transition out of a limited offer. */
export function currentPrice(s: Price, now: Date) {
  if (s.periodAmount == null) return null;
  return s.offerEndsAt && s.offerEndsAt <= now ? s.listAmount : s.periodAmount;
}

export function monthlyPaise(s: { periodAmount: number | null; billingInterval: string | null }) {
  if (!s.periodAmount || s.periodAmount <= 0) return 0;
  return s.billingInterval === 'year' ? Math.round(s.periodAmount / 12) : s.periodAmount;
}
