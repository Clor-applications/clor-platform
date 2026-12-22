/** A trial that has run out is overdue, whatever the subscription row says. */
export const customerStatus = (plan, trialEndsAt) => (plan === 'trialing' && trialEndsAt && new Date(trialEndsAt).getTime() < Date.now() ? 'overdue' : plan);

// A newer service returns the complete account balance. Older versions
// provide only global totals, so fall back to this account's visible rows.
export function unpaidOf(invoices = [], balance) {
  if (balance) return balance;
  const issued = invoices.filter(r => r.status === 'ISSUED');
  const open = issued.filter(r => !r.checkingPayment);
  return {
    count: open.length, amount: open.reduce((sum, r) => sum + (r.total || 0), 0),
    overdue: open.filter(r => r.overdue).length, underReview: issued.length - open.length,
    paymentStarted: open.filter(r => r.paymentStarted).length,
  };
}

export function paymentCaution(balance) {
  if (balance?.underReview) return 'Finance is checking a payment. Do not request payment on invoices under review.';
  if (balance?.paymentStarted) return 'Check payment status before asking the customer to pay again.';
  return '';
}
