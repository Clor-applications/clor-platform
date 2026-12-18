/**
 * What making a provider active does, in words: which one it replaces, and whether money is real.
 * Shared by the confirm and its test.
 */
export function activateWords(p, current) {
  const mode = p.code === 'manual'
    ? 'Customers pay by UPI or bank transfer, and each payment is recorded by hand.'
    : p.mode === 'LIVE'
      ? `${p.name} is on its Live keys: customers who pay an invoice online pay real money into CLOR’s account.`
      : `${p.name} is on its Test keys: payments go to the provider’s sandbox and no real money moves. Customers trying to pay an invoice online cannot pay for real.`;
  const replaced = current && current.code !== p.code
    ? `${current.name}${current.code === 'manual' ? '' : current.mode === 'LIVE' ? ' (Live)' : ' (Test)'} stops taking payments.`
    : 'No provider is active now.';
  return {
    title: `Make ${p.name}${p.code === 'manual' ? '' : p.mode === 'LIVE' ? ' (Live)' : ' (Test)'} the active provider?`,
    message: `${replaced} ${mode}`,
    confirmLabel: `Make ${p.name} active`,
  };
}
