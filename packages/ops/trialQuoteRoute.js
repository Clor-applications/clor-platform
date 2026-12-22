// Search text stays in the signed-in view. Only carry the destination and
// the original Overview filter through pricing and back to the trial.
export function quoteOrigin({ from, account, ending, activity }) {
  if (from === 'trials') return { from, ...(activity === 'stalled' ? { activity } : ending && { ending }) };
  if (from === 'subscription' && account) return { from, account };
  return {};
}

export function quoteBack(params, go, fallback) {
  const { from, account, ...filters } = quoteOrigin(params);
  if (from === 'trials') return { backLabel: 'Trials', back: () => go('trials', filters) };
  if (from === 'subscription') return { backLabel: 'Subscription', back: () => go('customers', {}, account, 'subscription') };
  return fallback;
}
