import { demoRead } from './demoRead';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { Err, ReasonDrawer, appsText, errorWords } from './kit';
import { needsQuoteCheck, opsDealQuote, opsDemoRequest, opsLinkDemoTrial, opsSetDeal } from './api';
import { inr } from './money';
import { accessApps, appList } from './quoteApps';
import { ClientRequest, QuoteCoverage } from './QuoteCoverage';

export function LinkTrial({ data, disabled, reload }) {
  const [open, setOpen] = useState(false);
  const { request, trialAccount } = data;
  return <>
    {' '}<button className="ws-name-link" disabled={disabled} onClick={() => setOpen(true)}>Link existing trial</button>
    {disabled && ' Save your edits first.'}
    <ReasonDrawer open={open} title="Confirm the trial owner" confirmLabel="Link trial" onClose={() => setOpen(false)}
      what={`Check with the owner that ${request.company} uses ${trialAccount.name} (${trialAccount.code || 'no client code'}). Linking closes this demo request.${request.followUpAt ? ' The callback stays in My work.' : ''} Access, trial dates and billing stay the same. No email is sent. If unsure, cancel and ask the account owner.`}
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

function QuoteChanges({ saved, current }) {
  const terms = entry => {
    const { deal, renewal } = entry;
    return [...describe(deal),
      ['Included units', String(deal.plan.includedUnits)],
      ['GST rate', deal.tax.charged ? deal.tax.ratePercent + '%' : 'No GST'],
      ['After offer', renewal == null ? 'no scheduled change' : inr(renewal) + ' per ' + interval(deal)],
    ];
  };
  const difference = current.deal.total - saved.deal.total;
  const was = terms(saved);
  const changes = terms(current).map(([label, value], i) => [label, was[i][1], value])
    .filter(([, before, after]) => before !== after);
  if (!changes.length) return <p>The displayed prices and terms are unchanged.</p>;
  return <>
    {difference !== 0 && saved.deal.period === current.deal.period &&
      <p><b>{inr(Math.abs(difference))} {difference > 0 ? 'more' : 'less'} per {interval(current.deal)}</b> including applicable GST.</p>}
    <dl className="ops-facts">{changes.map(([label, before, after]) =>
      <React.Fragment key={label}><dt>{label}</dt><dd>Was {before}. Now {after === 'None' ? 'no offer' : after}.</dd></React.Fragment>)}</dl>
  </>;
}

export function QuoteToReplace({ previous, current }) {
  const saved = previous.deal;
  return <div className="ops-quote-summary">
    <p><b>Saved quote</b> · {saved.plan.name} · {quantity(saved)} · {inr(saved.total)} {saved.period.toLowerCase()} · {saved.offer?.code || 'No offer'}</p>
    <p>{previous.expired ? 'Expired' : 'Valid through'} {day(previous.validThrough)} in India.</p>
    {current?.deal && <QuoteChanges saved={previous} current={current} />}
  </div>;
}

const decisionTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const decisionAdvice = {
  PENDING: 'This quote is waiting for approval. A different person must review it. Do not submit it again.',
  REJECTED: 'This quote was turned down. Check the reason with Billing before discussing new terms.',
  CANCELLED: 'The approval request was withdrawn. Check with the person who requested it before continuing.',
  EXPIRED: 'The approval request expired. Check the quote date and current price before asking again.',
  FAILED: 'The change was not applied. Ask Billing to check the decision and the current plan before trying again.',
  APPROVED: 'This quote was approved. Check the subscription and receipt separately before confirming payment.',
};
const approvalLink = id => id ? '#/approvals/' + encodeURIComponent(id) : '#/approvals';

function QuoteDecision({ quote, checking }) {
  const { decision, pending, otherPending, approvalId } = quote;
  const waiting = decision?.status === 'PENDING';
  const time = waiting || decision?.status === 'EXPIRED' ? decision.expiresAt : decision?.decidedAt;
  return <>
    {decision && <div className="ops-quote-summary">
      <p><b>Latest request for this quote</b><br />{decisionAdvice[decision.status] || 'Ask Billing to confirm the decision.'}</p>
      {time && Number.isFinite(Date.parse(time)) && <p>{waiting ? 'Decision due by' : decision.status === 'EXPIRED' ? 'Request expired' : 'Decision recorded'} {decisionTime.format(new Date(time))} IST</p>}
      <a className="ws-name-link" href={approvalLink(decision.id)}>{waiting ? 'Check approvals' : 'View quote decision'}</a>
    </div>}
    {pending && !waiting && <p>{otherPending
      ? 'A different plan change is waiting. Check it before making another request.'
      : checking ? 'A decision is pending on this account. Ask Billing to check Approvals before proceeding.'
        : 'Another decision is pending on this account.'}{' '}
      <a className="ws-name-link" href={approvalLink(approvalId)}>{otherPending ? 'Check other change' : 'Check approvals'}</a></p>}
  </>;
}

export function QuoteCheck({ data, estimate, conflict, openRequest }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [latest, setLatest] = useState(null);
  const button = useRef(null);
  useLayoutEffect(() => { button.current?.focus(); }, []);
  const check = async () => {
    setBusy(true);
    setError('');
    setLatest(null);
    try {
      const result = await demoRead(opsDemoRequest(data.request.id));
      if (result?.request?.id !== data.request.id || result.account?.id !== data.account?.id ||
        !(result.quote === null || (result.quote?.id && result.quote.deal?.plan && result.quote.deal.tax))) {
        setError('We could not verify the company and quote. Ask Billing to check the demo request.');
      } else setLatest(result);
    } catch {
      setError('We could not read the latest status. Check your connection and access, then check again or ask Billing.');
    } finally {
      setBusy(false);
    }
  };
  const q = latest?.quote;
  const same = q && q.id === data.quote?.id;
  return <div className="ops-quote-summary">
    {!latest && <p className="ws-notice" role="alert">
      {conflict ? 'The details changed during review.' : 'We could not confirm the result.'} Check the latest status before trying again. This check only reads the demo request.
    </p>}
    <button ref={button} type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={check}>
      {busy ? 'Checking…' : estimate ? 'Check saved quote' : 'Check subscription status'}
    </button>
    {error && <Err>{error}</Err>}
    {latest && <div className="ops-quote-summary" role="status">
      {!q ? <p>No quote is visible yet. Check again in a moment. Ask Billing if it is still missing.</p> : <>
        <p><b>{same ? 'The same quote is on file.' : data.quote ? 'A different quote is on file.' : 'A quote is on file.'}</b> {q.deal.plan.name} · {inr(q.deal.total)} per {interval(q.deal)} · {q.expired ? 'Expired' : 'Valid through'} {day(q.validThrough)} in India.</p>
        {estimate && !same && <>
          <p>{estimate.validThrough === q.validThrough
            ? 'The end date matches your estimate.'
            : 'The end date differs. You chose ' + day(estimate.validThrough) + ' in India.'}</p>
          <QuoteChanges saved={estimate} current={q} />
        </>}
        {q.convertedAt && <p>Subscription started on {day(q.convertedAt)}. Open the account to check access and billing.</p>}
        {q.decision || q.pending ? <QuoteDecision quote={q} checking />
          : q.convertedAt ? null
          : !estimate ? <p>This check found no start date or pending decision for the current quote. Ask Billing to check the account before trying again.</p>
          : <p>Saving a quote alone does not start a subscription. Review the saved terms with the client before proceeding.</p>}
      </>}
    </div>}
    {openRequest && <button className="ws-btn ws-btn--quiet" onClick={openRequest}>Open demo request</button>}
  </div>;
}

export function SavedQuote({ data, billing, reload, preview }) {
  const { quote, account, request } = data;
  const { deal, renewal, expired, pending, convertedAt } = quote;
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState(null);
  const [submitted, setSubmitted] = useState('');
  const body = { source: 'book', ref: deal.plan.ref, quantity: deal.quantity, period: deal.period, offerCode: deal.offer?.code || null, quoteId: quote.id };
  const check = async () => {
    setError('');
    setBusy(true);
    setReview(null);
    try {
      setReview(await demoRead(opsDealQuote(account.id, body)));
    } catch (e) {
      setError(errorWords(e, 'check this price') + ' Reopen the request or use Preview price to check other offers.');
    } finally {
      setBusy(false);
    }
  };
  const current = review?.current;
  const approval = review?.needsApproval;
  const apps = accessApps(deal.plan.apps);
  const title = approval ? 'Request approval' : 'Start paid subscription';
  const total = inr(deal.total) + ' per ' + interval(deal);
  const after = renewal == null ? '' : 'After the offer, ' + inr(renewal) + ' per ' + interval(deal) + ' at current rates.';
  const lost = accessApps(current?.items.map(i => i.appCode)).filter(app => !apps.includes(app));
  const confirm = async reason => {
    let result;
    try {
      result = await opsSetDeal(account.id, { ...body, status: 'active', reviewedSubscription: current.updatedAt, reviewedApproval: approval, reason });
      if (!result?.subscription && result?.needsApproval !== true) throw new Error();
    } catch (e) {
      if (!needsQuoteCheck(e)) throw e;
      setReview(null);
      setRecovery({ conflict: e?.status === 409 });
      return;
    }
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
      {!convertedAt && <QuoteCoverage request={request} plan={deal.plan} quantity={deal.quantity} />}
      {expired && !convertedAt && <p role="status">Quote expired. Agree a new end date with the client before replacing it.</p>}
      {!recovery && (pending || quote.decision) && <QuoteDecision quote={quote} />}
      {convertedAt ? <p role="status">Subscription started on {day(convertedAt)}. Open the account to check access and billing.</p>
        : recovery ? <QuoteCheck data={data} conflict={recovery.conflict} />
        : pending ? null
        : submitted ? <p role="status">{submitted}</p>
        : request.status === 'NOT_A_FIT' ? <p>This request is closed.</p>
        : !account ? <p>Confirm the company and link or create a trial before starting a paid subscription.</p>
        : expired && !billing ? <p>Use Preview price to compare the latest terms.</p>
        : !billing ? <p>Ask Billing to review this quote for {account.name} before starting a paid subscription.</p>
        : <>
            <p>Check the price and the trial for {account.name} before making any changes.</p>
            {error && <Err onRetry={check}>{error}</Err>}
            {review && !review.matches && <div role="status" className="grid gap-2">
              {review.quoteExpired && !expired && <p>Quote expired. Agree a new end date with the client.</p>}
              {review.unavailable && <p><b>{review.unavailable}</b> The current price below has no discount.</p>}
              <QuoteChanges saved={quote} current={review} />
              <p>The subscription is unchanged. Confirm the new terms with the client, then use Preview price to replace this quote.</p>
            </div>}
            {!expired && review?.matches && current?.status !== 'trialing' && <p role="alert">This account has no current trial. Open the account to review its subscription.</p>}
            <div className="ops-inline-actions">
              {preview && (error || review?.matches === false) && <button className="ws-btn ws-btn--primary" onClick={preview}>Preview updated price</button>}
              {!error && <button className={review?.matches === false ? 'ws-btn ws-btn--quiet' : 'ws-btn ws-btn--primary'} disabled={busy} onClick={check}>
                {busy ? 'Checking price…' : review?.matches === false ? 'Check again' : expired ? 'Compare current price' : 'Review subscription'}
              </button>}
            </div>
            {!expired && review?.matches && current?.status === 'trialing' && <ReasonDrawer open title={title} confirmLabel={title} onClose={() => setReview(null)} onConfirm={confirm}
              what={<span className="grid gap-3">
                <span><b>{account.name}</b> · {account.code || 'No client code'}</span>
                <ClientRequest request={request} />
                <span>{approval ? 'Another person must approve. Approval' : 'Confirming'} ends the trial{current.trialEndsAt ? ' scheduled through ' + day(current.trialEndsAt) : ''} and starts {appsText(apps)}.</span>
                {lost.length > 0 && <span><b>Access ends for {appList(lost)}.</b></span>}
                <span>{deal.plan.name} · {quantity(deal)}<br /><b>{total}</b> including applicable GST. {deal.offer && deal.offer.words + '. '}{after}</span>
                <span>No payment is taken or invoice sent here. Confirm the client agreed. To correct a mistake, contact Billing with the client code.</span>
              </span>} />}
          </>}
    </div>
  </Panel>;
}
