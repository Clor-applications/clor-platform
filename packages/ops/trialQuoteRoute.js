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

// Keep each pricing visit tied to its own browser history entry, even across
// reloads. Avoid copying contact details, search text or notes to that entry.
const listKeys = new Set(['view', 'status', 'source', 'page', 'dateBy', 'from', 'to', 'hide']);
export function demoReturnPath(params) {
  const { from, account, via } = params;
  if (from === 'my-work') return { from };
  if (from === 'account' && account) return { from, account, ...(via === 'my-work' && { via }) };
  if (from === 'trials' || from === 'subscription') return quoteOrigin(params);
  return Object.fromEntries(Object.entries(params).filter(([key, value]) =>
    listKeys.has(key) && (key !== 'from' && key !== 'to' || /^\d{4}-\d{2}-\d{2}$/.test(value))));
}
