import { demoRead } from './demoRead';
import { matchesEstimate, quotePricingAdvice } from './quotePricingAdvice';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { needsQuoteCheck, opsDemoPricing, opsDemoQuote, opsDemoRequest, opsSaveDemoQuote } from './api';
import { Err, Loading, PageFeedback, appsText, errorWords } from './kit';
import { quoteOrigin } from './trialQuoteRoute';
import { QuoteCheck, QuoteToReplace } from './SavedQuote';
import { inr } from './money';
import { accessApps } from './quoteApps';
import { QuoteCoverage } from './QuoteCoverage';

export function DemoPricing({ go, role, initial = {} }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    demoRead(Promise.all([opsDemoPricing(), initial.request ? opsDemoRequest(initial.request) : null]))
      .then(([r, lead]) => {
        if (!live) return;
        if (initial.request && lead?.request?.id !== initial.request) {
          setError('We could not confirm this demo request. Reopen the request or try again.');
          return;
        }
        if (!Array.isArray(r?.plans) || !Array.isArray(r.samples) || !Array.isArray(r.offers) || (r.plans.length && !Number.isInteger(r.version))) {
          setError('The price list is incomplete. Refresh before quoting.');
          return;
        }
        setData({ ...r, lead });
      })
      .catch((e) => { if (live) setError(errorWords(e, 'load demo prices')); });
    return () => { live = false; };
  }, [revision, initial.request]);
  const reload = () => { setError(''); setData(null); refresh(x => x + 1); };
  if (!data) return <>
    {initial.request && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('demos', quoteOrigin(initial), initial.request)}>Back to demo request</button>}
    <PageFeedback title="Demo pricing" error={error} onRetry={reload} />
  </>;
  return <Calculator data={data} initial={initial} go={go} role={role} reload={reload} />;
}

const units = { USER: 'Users', EMPLOYEE: 'Employees', COMPANY: 'Companies' };
const firstPeriod = p => p?.monthly ? 'MONTHLY' : 'YEARLY';
const applies = (o, plan, period) => (!o.planCodes.length || o.planCodes.includes(plan?.ref)) && (!o.periods.length || o.periods.includes(period));

function startingChoice(data, initial, sample) {
  const request = data.lead?.request;
  const saved = !sample && data.lead?.quote?.deal;
  const plans = sample ? data.samples : data.plans;
  const wanted = !sample && (saved?.offer?.code || initial.offer);
  const offer = data.offers.find(o => o.code === wanted);
  const apps = accessApps(request ? request.apps : initial.app ? [initial.app] : []);
  const covers = p => apps.every(app => accessApps(p.apps).includes(app));
  const matches = plans.filter(covers);
  const eligible = offer && matches.filter(p => (p.monthly && applies(offer, p, 'MONTHLY')) || (p.yearly && applies(offer, p, 'YEARLY')));
  const choices = eligible?.length ? eligible : matches;
  // Preserve book order for equivalent plans. Prefer an exact app set over a larger bundle.
  const plan = saved ? plans.find(p => p.ref === saved.plan.ref)
    : choices.find(p => accessApps(p.apps).length === apps.length) || choices[0];
  const users = request ? request.users : initial.users;
  const quantities = { USER: String(users || (request ? '' : 1)), COMPANY: '1', EMPLOYEE: request ? '' : '1' };
  if (saved) quantities[saved.plan.unit] = String(saved.quantity);
  const period = !plan ? '' : saved ? (plan[saved.period.toLowerCase()] ? saved.period : '')
    : offer && plan.yearly && !applies(offer, plan, 'MONTHLY') ? 'YEARLY' : firstPeriod(plan);
  return { ref: plan?.ref, period, quantities, code: offer?.code || '' };
}

function Calculator({ data, initial, go, role, reload }) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const previous = data.lead?.quote;
  const saved = previous?.deal;
  const [validThrough, setValidThrough] = useState('');
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState(null);
  const locked = pending || Boolean(recovery);
  const [saveError, setSaveError] = useState(null);
  // A client or offer link must never silently turn into a practice estimate.
  const missing = !data.plans.length && quotePricingAdvice(data.version == null ? 'NO_BOOK' : 'NO_PLANS', role);
  const [sample, setSample] = useState(Boolean(missing && data.samples.length && !initial.request && !initial.offer));
  const plans = sample ? data.samples : data.plans;
  // Keep practice inputs separate, including the quantity for each billing unit.
  const [choices, setChoices] = useState(() => ({
    live: startingChoice(data, initial, false), practice: startingChoice(data, initial, true),
  }));
  const source = sample ? 'practice' : 'live';
  const { ref, period, quantities, code } = choices[source];
  const [answer, setAnswer] = useState(null);
  function resetEstimate() {
    setAnswer(null);
    setSaveError(null);
  }
  function update(patch) {
    resetEstimate();
    setChoices(prev => ({ ...prev, [source]: { ...prev[source], ...patch } }));
  }
  function switchSource(next) {
    if (sample === next) return;
    resetEstimate();
    setSample(next);
  }
  const plan = plans.find(p => p.ref === ref);
  const quantity = plan ? quantities[plan.unit] : '';
  const wanted = saved?.offer?.code || initial.offer;
  const replacing = Boolean(saved && !sample);
  const offers = sample ? [] : data.offers.filter(o => applies(o, plan, period));
  const offerCode = offers.find(o => o.code === code)?.code || null;
  const [retry, setRetry] = useState(0);
  const selection = Boolean(plan && period);
  const valid = Boolean(selection && /^[1-9]\d*$/.test(quantity) && Number(quantity) <= 100000);
  const version = sample ? null : data.version;
  const key = JSON.stringify([sample, version, ref, period, quantity, offerCode, retry]);
  const current = answer?.key === key ? answer : null;
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const timer = setTimeout(() => {
      const input = { ...(initial.request && !sample ? { requestId: initial.request } : {}), sample, version, ref, period, quantity: Number(quantity), offerCode };
      demoRead(opsDemoQuote(input))
        .then(r => {
          if (!live) return;
          if (!matchesEstimate(r, input)) {
            setAnswer({ key, error: 'We could not confirm this estimate. Refresh prices before quoting.' });
            return;
          }
          setAnswer({ ...r, key });
        })
        .catch(e => { if (live) setAnswer({ key, error: errorWords(e, 'calculate this price') }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [key, valid, sample, version, ref, period, quantity, offerCode, initial.request]);
  function choose(p) {
    update({ ref: p?.ref, period: p ? firstPeriod(p) : '', code: '' });
  }
  const deal = current?.deal;
  async function save() {
    if (locked || !deal || sample || !validThrough) return;
    setSaveError(null);
    setPending(true);
    try {
      const result = await opsSaveDemoQuote(initial.request, { version, sample, ref, period, quantity: Number(quantity), offerCode,
        previousId: previous?.id || null, validThrough, reviewed: deal, reviewedRenewal: current.renewal });
      if (!active.current) return;
      if (!result?.quoteId || result.quoteId === previous?.id) throw new Error();
      go('demos', quoteOrigin(initial), initial.request);
    } catch (e) {
      if (needsQuoteCheck(e)) setRecovery({ conflict: e?.status === 409, estimate: { ...current, validThrough } });
      else setSaveError({ key, text: errorWords(e, 'save this quote') });
    } finally {
      setPending(false);
    }
  }
  const per = period === 'MONTHLY' ? 'month' : 'year';
  const header = <>
    <PageHead crumbs={['Sales']} title="Demo pricing" description="Estimate one subscription without creating an account, reserving an offer or sending an invoice."
      actions={<button className="ws-btn ws-btn--quiet" disabled={locked} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh prices</button>} />
    {data.lead && <button className="ws-name-link" disabled={pending} onClick={() => go('demos', quoteOrigin(initial), initial.request)}>Return to {data.lead.request.company}</button>}
    <div className="ops-price-actions">
      <div className="ops-segment" role="group" aria-label="Price source">
        <button disabled={locked || !data.plans.length} aria-pressed={!sample && !missing} onClick={() => switchSource(false)}>Published prices</button>
        <button disabled={locked || !data.samples.length} aria-pressed={sample} onClick={() => switchSource(true)}>Sample prices</button>
      </div>
      <button className="ws-name-link" disabled={locked} onClick={() => go('pricing')}>Open price books</button>
    </div>
    {missing && <div className="ws-notice" role="status">
      <strong>{data.version == null ? 'There is no published price list.' : missing.title}</strong>{' '}{missing.note}
      {!sample && data.samples.length > 0 && <p>Choose Sample prices to practise without saving a quote or applying a live offer.</p>}
    </div>}
    {sample && <p className="ws-notice" role="status">Sample prices are for practice only. Live offers are disabled.</p>}
  </>;
  if (missing && !sample) return header;
  return <>
    {header}
    {wanted && !offerCode && !sample && <p role="status" className="ws-notice">No offer applied. Check the selected plan, billing period and offer availability.</p>}
    <div className="ops-quote-grid">
      <Panel title="Plan details">
        <fieldset disabled={locked} className="ops-quote-fields">
          <QuoteCoverage request={data.lead?.request} plan={plan} quantity={quantity} />
          <label>Plan<select className="ui-select" value={ref || ''} onChange={e => choose(plans.find(p => p.ref === e.target.value))}>
            {!plan && <option value="">{replacing ? 'Choose a replacement plan' : 'Choose a plan'}</option>}
            {plans.map(p => <option key={p.ref} value={p.ref}>{p.name}</option>)}
          </select></label>
          {plan && <p className="ws-card-blurb">{appsText(plan.apps)} · {plan.includedUnits} {plan.includedUnits === 1 ? plan.unit.toLowerCase() : units[plan.unit].toLowerCase()} included</p>}
          <label className="ops-price-input">Billing period<select className="ui-select" disabled={!plan} value={period} onChange={e => update({ period: e.target.value, code: '' })}>
            {!period && <option value="">{plan ? 'Choose a new billing period' : 'Choose a plan first'}</option>}
            <option value="MONTHLY" disabled={!plan?.monthly}>Monthly</option><option value="YEARLY" disabled={!plan?.yearly}>Yearly</option>
          </select></label>
          <label className="ops-price-input">{units[plan?.unit] || 'Quantity'}<input className="ui-input ui-num" inputMode="numeric" disabled={!plan} value={quantity} aria-invalid={selection && !valid && Boolean(quantity)} aria-describedby={selection && !valid ? 'demo-units-error' : undefined} onChange={e => update({ quantities: { ...quantities, [plan.unit]: e.target.value } })} /></label>
          {selection && !valid && <span id="demo-units-error" role={quantity ? 'alert' : 'status'}>
            {!quantity && plan.unit === 'EMPLOYEE' ? 'Enter the employee count. The number of people who sign in can be different.' :
              !quantity && plan.unit === 'USER' ? 'Enter how many people will sign in.' : 'Enter a whole number from 1 to 100,000.'}
          </span>}
          {!sample && <label>Offer<select className="ui-select" disabled={!selection} value={offerCode || ''} onChange={e => update({ code: e.target.value })}>
            <option value="">No offer</option>{offers.map(o => <option key={o.code} value={o.code}>{o.code} · {o.words}</option>)}
          </select></label>}
          {!sample && <button className="ws-name-link" onClick={() => go('offers')}>View all offers</button>}
        </fieldset>
      </Panel>
      <Panel title={sample ? 'Sample estimate' : 'Price estimate'}>
        <div className="ops-quote-summary" aria-live="polite">
          {!plan && replacing ? <p>The saved plan is no longer published. Choose a replacement with the client.</p> :
          !plan ? <p>No single {sample ? 'sample' : 'published'} plan covers all requested apps. Choose a plan to check what it includes.</p> :
          !period ? <p>The saved billing period is unavailable. Choose a new period with the client.</p> :
          !valid ? <p>Check the quantity to see an estimate.</p> : current?.error ? <Err onRetry={() => setRetry(n => n + 1)}>{current.error}</Err> : !deal ? <Loading label="Calculating price…" /> :
            <>
              <div><strong>{inr(deal.total)}</strong> per {per}</div>
              <p className="ws-card-blurb">{deal.plan.name} · {sample ? 'Practice only' : 'Price book v' + version}</p>
              <dl>
                <dt>List price</dt><dd>{inr(deal.listAmount)}</dd>
                {deal.offer && <><dt>{deal.offer.code} · {deal.offer.words}</dt><dd>−{inr(deal.discount)}</dd></>}
                <dt>Before tax</dt><dd>{inr(deal.periodAmount)}</dd>
                <dt>GST{deal.tax.charged ? ' · ' + deal.tax.ratePercent + '%' : ''}</dt><dd>{inr(deal.tax.amount)}</dd>
              </dl>
              {current.renewal != null && <p>After the offer ends, the current price is {inr(current.renewal)} per {per} including applicable GST.</p>}
              {current.needsApproval && <p className="ws-notice">This discount needs a second person’s approval before sale.</p>}
            </>}
        </div>
        {previous?.pending && <p className="ws-notice">A decision is pending. Check Approvals before replacing the quote.</p>}
        {data.lead && !sample && !previous?.convertedAt && !previous?.pending && data.lead.request.status !== 'NOT_A_FIT' &&
          ['SALES', 'BILLING', 'SUPER_ADMIN'].includes(role) && (
          <div className="ops-quote-fields mt-4">
            {saved && <QuoteToReplace previous={previous} current={current} />}
            <label>Valid through (India)<input className="ui-input" type="date" disabled={locked} value={validThrough} onChange={e => setValidThrough(e.target.value)} /></label>
            <p className="ws-card-blurb">Only staff can see this quote for {data.lead.request.company}. Prices and offer availability are checked again before sale.</p>
            {saveError?.key === key && <Err>{saveError.text}</Err>}
            {recovery ? <QuoteCheck data={data.lead} {...recovery} openRequest={() => go('demos', quoteOrigin(initial), initial.request)} />
              : saved ? deal && <Replacement key={JSON.stringify([key, validThrough, deal, current.renewal])}
              saving={pending} validThrough={validThrough} save={save} /> :
              <button className="ws-btn ws-btn--primary" disabled={locked || !deal || !validThrough} onClick={save}>{pending ? 'Saving…' : 'Save quote'}</button>}
          </div>
        )}
      </Panel>
    </div>
  </>;
}

// Remount for any change to the estimate or validity date. A previous agreement
// cannot carry over to another price, even if someone switches back.
function Replacement({ saving, validThrough, save }) {
  const [agreed, setAgreed] = useState(false);
  return <>
    <label className="ops-replace-check">
      <input type="checkbox" className="ui-checkbox" disabled={saving || !validThrough}
        checked={agreed} onChange={e => setAgreed(e.target.checked)} />
      I confirmed the price, offer and end date with the client.
    </label>
    <button className="ws-btn ws-btn--primary" disabled={saving || !validThrough || !agreed} onClick={save}>{saving ? 'Saving…' : 'Replace quote'}</button>
  </>;
}
