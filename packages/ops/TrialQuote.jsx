import React from 'react';

const date = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});

export function TrialQuote({ quote, open, compact = false }) {
  const pending = quote.state === 'pending';
  const expired = quote.state === 'expired';
  const label = pending ? 'Decision pending' : expired ? 'Expired quote' : 'Saved quote';
  const through = date.format(new Date(quote.validThrough + 'T00:00:00+05:30'));
  return <div className="ops-trial-quote">
    <span className="ws-item-sub">{label}{!pending && <> · {expired ? 'Ended' : 'Valid through'} {through} IST</>}</span>
    {!compact && <p>{pending ? 'Check the decision before changing the plan.'
      : expired ? 'Compare current prices and agree new terms with the client.'
      : 'Open the saved terms to check the apps, price and renewal. Billing can review them before ending the trial.'}</p>}
    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(quote.requestId)}>
      {pending ? 'View quote' : expired ? 'Compare quote' : 'Review quote'}
    </button>
  </div>;
}
