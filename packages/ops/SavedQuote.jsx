import React, { useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { Err, ReasonDrawer, appsText, errorWords } from './kit';
import { opsDealQuote, opsLinkDemoTrial, opsSetDeal } from './api';
import { inr } from './money';

export function LinkTrial({ data, disabled, reload }) {
  const [open, setOpen] = useState(false);
  const { request, trialAccount } = data;
  return <>
    {' '}<button className="ws-name-link" disabled={disabled} onClick={() => setOpen(true)}>Link existing trial</button>
    {disabled && ' Save your edits first.'}
    <ReasonDrawer open={open} title="Confirm the trial owner" confirmLabel="Link trial" onClose={() => setOpen(false)}
      what={`Check with the owner that ${request.company} uses ${trialAccount.name} (${trialAccount.code || 'no client code'}). Linking closes this demo request. Access, trial dates and billing stay the same. No email is sent. If unsure, cancel and ask the account owner.`}
      onConfirm={async reason => {
        await opsLinkDemoTrial(request.id, { accountId: trialAccount.id, reason });
        setOpen(false);
        reload();
      }} />
  </>;
}

const day = date => new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const interval = d => d.period === 'MONTHLY' ? 'month' : 'year';
const quantity = d => d.quantity + ' ' + (d.quantity === 1 ? d.plan.unit.toLowerCase() : { USER: 'users', COMPANY: 'companies', EMPLOYEE: 'employees' }[d.plan.unit]);
const describe = d => [
  ['Plan', d.plan.name], ['Apps', appsText(d.plan.apps)],
  ['Quantity', quantity(d)],
  ['Billing', d.period === 'MONTHLY' ? 'Monthly' : 'Yearly'],
  ['List price', inr(d.listAmount)], ['Offer', d.offer ? d.offer.code + ' · ' + d.offer.words : 'None'],
  ['Discount', inr(d.discount)], ['GST', inr(d.tax.amount)], ['Total', inr(d.total)],
];

function Comparison({ saved, current }) {
  const terms = entry => [...describe(entry.deal), ['After offer', inr(entry.renewal)]];
  const was = terms(saved);
  return <div role="alert" className="grid gap-2">
    <p>Terms changed. Confirm the new terms with the client, then use Preview price to replace this quote.</p>
    <dl className="ops-facts">{terms(current).map(([label, value], i) => value !== was[i][1] &&
      <React.Fragment key={label}><dt>{label}</dt><dd>Was {was[i][1]}. Now {value}.</dd></React.Fragment>)}</dl>
  </div>;
}

export function SavedQuote({ data, billing, reload, approvals }) {
  const { quote, account, request } = data;
  const { deal, renewal, expired, pending, convertedAt } = quote;
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState('');
  const body = { source: 'book', ref: deal.plan.ref, quantity: deal.quantity, period: deal.period, offerCode: deal.offer?.code || null, quoteId: quote.id };
  const check = async () => {
    setError('');
    setBusy(true);
    setReview(null);
    try {
      setReview(await opsDealQuote(account.id, body));
    } catch (e) {
      setError(errorWords(e, 'check this price') + ' Reopen the request or use Preview price to check other offers.');
    } finally {
      setBusy(false);
    }
  };
  const current = review?.current;
  const approval = review?.needsApproval;
  const apps = [...new Set([...deal.plan.apps, ...(deal.plan.apps.includes('people') ? ['attendance'] : [])])];
  const title = approval ? 'Request approval' : 'Start paid subscription';
  const total = inr(deal.total) + ' per ' + interval(deal);
  const after = renewal == null ? '' : 'After the offer, ' + inr(renewal) + ' per ' + interval(deal) + ' at current rates.';
  const lost = current?.items.map(i => i.appCode).filter(app => !apps.includes(app)) || [];
  const confirm = async reason => {
    const result = await opsSetDeal(account.id, { ...body, status: 'active', reviewedSubscription: current.updatedAt, reviewedApproval: approval, reason });
    setSubmitted(result.needsApproval ? 'Sent for approval. The trial stays in place until another person approves.' : 'Subscription started. Open the account to check access and billing.');
    setReview(null);
    reload();
  };
  return <Panel title="Saved quote">
    <div className="ops-quote-summary">
      <div><strong>{total}</strong>{after && <p className="ws-card-blurb mt-1">{after}</p>}</div>
      <p className="ws-card-blurb">Saved {day(quote.createdAt)} · Valid through {day(quote.validThrough)} in India · Price book v{quote.version}</p>
      <dl className="ops-saved-terms">{describe(deal).slice(0, -1).map(([label, value]) =>
        <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
      {convertedAt ? <p role="status">Subscription started on {day(convertedAt)}. Open the account to check access and billing.</p>
        : pending ? <p role="status">Another decision is pending on this account. <button className="ws-name-link" onClick={approvals}>Check approvals</button></p>
        : submitted ? <p role="status">{submitted}</p>
        : expired ? <p role="status">Quote expired. Use Preview price and agree a new end date with the client.</p>
        : request.status === 'NOT_A_FIT' ? <p>This request is closed.</p>
        : !account ? <p>Confirm the company and link or create a trial before starting a paid subscription.</p>
        : !billing ? <p>Ask Billing to review this quote for {account.name} before starting a paid subscription.</p>
        : <>
            <p>Check the price and the trial for {account.name} before making any changes.</p>
            {error && <Err onRetry={check}>{error}</Err>}
            {review && !review.matches && <Comparison saved={quote} current={review} />}
            {review?.matches && current?.status !== 'trialing' && <p role="alert">This account has no current trial. Open the account to review its subscription.</p>}
            <div><button className="ws-btn ws-btn--primary" disabled={busy} onClick={check}>{busy ? 'Checking price…' : 'Review subscription'}</button></div>
            {review?.matches && current?.status === 'trialing' && <ReasonDrawer open title={title} confirmLabel={title} onClose={() => setReview(null)} onConfirm={confirm}
              what={<span className="grid gap-3">
                <span><b>{account.name}</b> · {account.code || 'No client code'}</span>
                <span>{approval ? 'Another person must approve. Approval' : 'Confirming'} ends the trial{current.trialEndsAt ? ' scheduled through ' + day(current.trialEndsAt) : ''} and starts {appsText(apps)}.</span>
                {lost.length > 0 && <span><b>Access ends for {appsText(lost)}.</b></span>}
                <span>{deal.plan.name} · {quantity(deal)}<br /><b>{total}</b> including applicable GST. {deal.offer && deal.offer.words + '. '}{after}</span>
                <span>No payment is taken or invoice sent here. Confirm the client agreed. To correct a mistake, contact Billing with the client code.</span>
              </span>} />}
          </>}
    </div>
  </Panel>;
}
