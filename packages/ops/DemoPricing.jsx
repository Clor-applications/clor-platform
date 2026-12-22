import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { needsQuoteCheck, opsDemoPricing, opsDemoQuote, opsDemoRequest, opsSaveDemoQuote } from './api';
import { Err, Loading, PageFeedback, appsText, errorWords } from './kit';
import { quoteOrigin } from './trialQuoteRoute';
import { QuoteCheck, QuoteToReplace } from './SavedQuote';
import { inr } from './money';

export function DemoPricing({ go, role, initial = {} }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([opsDemoPricing(), initial.request ? opsDemoRequest(initial.request) : null])
      .then(([r, lead]) => { if (live) setData({ ...r, lead }); })
      .catch((e) => { if (live) setError(errorWords(e, 'load demo prices')); });
    return () => { live = false; };
  }, [revision, initial.request]);
  const reload = () => { setError(''); setData(null); refresh(x => x + 1); };
  if (!data) return <PageFeedback title="Demo pricing" error={error} onRetry={reload} />;
  return <>
    <PageHead crumbs={['Sales']} title="Demo pricing" description="Estimate one subscription without creating an account, reserving an offer or sending an invoice."
      actions={<button className="ws-btn ws-btn--quiet" onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh prices</button>} />
    {data.lead && <button className="ws-name-link" onClick={() => go('demos', quoteOrigin(initial), initial.request)}>Return to {data.lead.request.company}</button>}
    <Calculator data={data} initial={initial} go={go} role={role} />
  </>;
}

const units = { USER: 'Users', EMPLOYEE: 'Employees', COMPANY: 'Companies' };
const firstPeriod = p => p?.monthly ? 'MONTHLY' : 'YEARLY';
const applies = (o, plan, period) => (!o.planCodes.length || o.planCodes.includes(plan?.ref)) && (!o.periods.length || o.periods.includes(period));

function Calculator({ data, initial, go, role }) {
  const previous = data.lead?.quote;
  const saved = previous?.deal;
  const [validThrough, setValidThrough] = useState('');
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState(null);
  const locked = pending || Boolean(recovery);
  const [saveError, setSaveError] = useState(null);
  const [sample, setSample] = useState(!data.plans.length);
  const plans = sample ? data.samples : data.plans;
  const wanted = saved?.offer?.code || initial.offer;
  const requested = data.offers.find(o => o.code === wanted);
  const preset = data.plans.find(p => p.ref === saved?.plan.ref);
  const start = saved && !sample ? preset : plans.find(p => requested
    ? (p.monthly && applies(requested, p, 'MONTHLY')) || (p.yearly && applies(requested, p, 'YEARLY'))
    : p.apps.includes(initial.app)) || plans[0];
  const [ref, setRef] = useState(start?.ref);
  const plan = plans.find(p => p.ref === ref);
  const [period, setPeriod] = useState(preset ? (start[saved.period.toLowerCase()] ? saved.period : '') : requested && start?.yearly && !applies(requested, start, 'MONTHLY') ? 'YEARLY' : firstPeriod(start));
  const [quantity, setQuantity] = useState(preset ? String(saved.quantity) : start?.unit === 'USER' && initial.users ? initial.users : '1');
  const [code, setCode] = useState(requested?.code || '');
  const offers = sample ? [] : data.offers.filter(o => applies(o, plan, period));
  const offerCode = offers.find(o => o.code === code)?.code || null;
  const [answer, setAnswer] = useState(null);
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
      opsDemoQuote({ ...(initial.request && !sample ? { requestId: initial.request } : {}), sample, version, ref, period, quantity: Number(quantity), offerCode })
        .then(r => { if (live) setAnswer({ key, ...r }); })
        .catch(e => { if (live) setAnswer({ key, error: errorWords(e, 'calculate this price') }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [key, valid, sample, version, ref, period, quantity, offerCode, initial.request]);
  function choose(p) {
    setRef(p?.ref);
    setPeriod(firstPeriod(p));
    setCode('');
    if (p?.unit !== plan?.unit) setQuantity('1');
  }
  function published() {
    setSample(false);
    if (!saved) return choose(data.plans[0]);
    setRef(preset?.ref);
    setPeriod(preset?.[saved.period.toLowerCase()] ? saved.period : '');
    setQuantity(String(saved.quantity));
    setCode(requested?.code || '');
  }
  const deal = current?.deal;
  async function save() {
    if (locked || !deal || sample || !validThrough) return;
    setSaveError(null);
    setPending(true);
    try {
      const result = await opsSaveDemoQuote(initial.request, { version, sample, ref, period, quantity: Number(quantity), offerCode,
        previousId: previous?.id || null, validThrough, reviewed: deal, reviewedRenewal: current.renewal });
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
  return <>
    <div className="ops-price-actions">
      <div className="ops-segment" role="group" aria-label="Price source">
        <button disabled={locked || !data.plans.length} aria-pressed={!sample} onClick={() => { if (sample) published(); }}>Published prices</button>
        <button disabled={locked} aria-pressed={sample} onClick={() => { if (!sample) { setSample(true); choose(data.samples[0]); } }}>Sample prices</button>
      </div>
      <button className="ws-name-link" onClick={() => go('pricing')}>Open price books</button>
    </div>
    {sample && <p className="ws-notice" role="status">{!data.plans.length && 'There is no published price list. '}Sample prices are for practice only. Live offers are disabled.</p>}
    {wanted && !offerCode && !sample && <p role="status" className="ws-notice">No offer applied. Check the selected plan, billing period and offer availability.</p>}
    <div className="ops-quote-grid">
      <Panel title="Plan details">
        <fieldset disabled={locked} className="ops-quote-fields">
          <label>Plan<select className="ui-select" value={ref || ''} onChange={e => choose(plans.find(p => p.ref === e.target.value))}>
            {!plan && <option value="">Choose a replacement plan</option>}
            {plans.map(p => <option key={p.ref} value={p.ref}>{p.name}</option>)}
          </select></label>
          {plan && <p className="ws-card-blurb">{appsText(plan.apps)} · {plan.includedUnits} {plan.includedUnits === 1 ? plan.unit.toLowerCase() : units[plan.unit].toLowerCase()} included</p>}
          <label className="ops-price-input">Billing period<select className="ui-select" value={period} onChange={e => { setPeriod(e.target.value); setCode(''); }}>
            {!period && <option value="">Choose a new billing period</option>}
            <option value="MONTHLY" disabled={!plan?.monthly}>Monthly</option><option value="YEARLY" disabled={!plan?.yearly}>Yearly</option>
          </select></label>
          <label className="ops-price-input">{units[plan?.unit] || 'Quantity'}<input className="ui-input ui-num" inputMode="numeric" value={quantity} aria-invalid={selection && !valid} aria-describedby={selection && !valid ? 'demo-units-error' : undefined} onChange={e => setQuantity(e.target.value)} /></label>
          {selection && !valid && <span id="demo-units-error" role="alert">Enter a whole number from 1 to 100,000.</span>}
          {!sample && <label>Offer<select className="ui-select" value={offerCode || ''} onChange={e => setCode(e.target.value)}>
            <option value="">No offer</option>{offers.map(o => <option key={o.code} value={o.code}>{o.code} · {o.words}</option>)}
          </select></label>}
          {!sample && <button className="ws-name-link" onClick={() => go('offers')}>View all offers</button>}
        </fieldset>
      </Panel>
      <Panel title={sample ? 'Sample estimate' : 'Price estimate'}>
        <div className="ops-quote-summary" aria-live="polite">
          {!plan ? <p>The saved plan is no longer published. Choose a replacement with the client.</p> :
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
