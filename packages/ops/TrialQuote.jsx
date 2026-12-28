import React, { useEffect, useState } from 'react';

const date = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});

const due = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});

function TrialDecision({ decision, blocked }) {
  const deadline = Date.parse(decision.expiresAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!(deadline > now)) return;
    const check = () => setNow(Date.now());
    const timer = setTimeout(check, Math.min(deadline - Date.now(), 2147483647));
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deadline, now]);
  if (!(deadline > now)) return <span role="status" className="ws-item-sub">Check the latest decision before continuing.</span>;
  return <span className="ws-item-sub">
    <strong>{blocked ? 'Another change is waiting' : 'Quote awaiting approval'}</strong><br />
    Due by {due.format(deadline)} IST<br />
    {decision.mine ? 'You asked. Find another reviewer.' : decision.canDecide ? 'You can review this in Approvals.' : 'Ask Billing to review this.'}
  </span>;
}

export function TrialQuote({ quote, open, compact = false }) {
  const blocked = quote.state === 'blocked';
  const pending = quote.state === 'pending' || blocked;
  const expired = quote.state === 'expired';
  const label = pending ? 'Decision pending' : expired ? 'Expired quote' : 'Saved quote';
  const through = date.format(new Date(quote.validThrough + 'T00:00:00+05:30'));
  return <div className="ops-trial-quote">
    {pending && quote.decision ? <TrialDecision key={quote.decision.expiresAt} decision={quote.decision} blocked={blocked} /> :
      <span className="ws-item-sub">{label}{!pending && <> · {expired ? 'Ended' : 'Valid through'} {through} IST</>}</span>}
    {!compact && <p>{blocked ? 'This decision is for another change. Open the request and choose Check other change.'
      : pending ? 'Check the decision before changing the plan.'
      : expired ? 'Compare current prices and agree new terms with the client.'
      : 'Open the saved terms to check the apps, price and renewal. Billing can review them before ending the trial.'}</p>}
    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(quote.requestId)}>
      {blocked ? 'Check other change' : pending ? 'View quote' : expired ? 'Compare quote' : 'Review quote'}
    </button>
  </div>;
}
