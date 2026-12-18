/** A trial that has run out is overdue, whatever the subscription row says. */
export const customerStatus = (plan, trialEndsAt) => (plan === 'trialing' && trialEndsAt && new Date(trialEndsAt).getTime() < Date.now() ? 'overdue' : plan);

/** What an account still owes, from its invoice rows: issued and not paid, and how many of those are past due. */
export const unpaidOf = (invoices = []) => {
  const open = invoices.filter((r) => r.status === 'ISSUED');
  return { count: open.length, amount: open.reduce((sum, r) => sum + (r.total || 0), 0), overdue: open.filter((r) => r.overdue).length };
};
