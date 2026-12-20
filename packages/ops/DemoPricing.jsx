import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { opsDemoPricing, opsDemoQuote } from './api';
import { Err, Loading, PageFeedback, appsText, errorWords } from './kit';
import { inr } from './money';

export function DemoPricing({ go, initial = {} }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    opsDemoPricing().then((r) => { if (live) setData(r); })
      .catch((e) => { if (live) setError(errorWords(e, 'load demo prices')); });
    return () => { live = false; };
  }, [revision]);
  const reload = () => { setError(''); setData(null); refresh(x => x + 1); };
  if (!data) return <PageFeedback title="Demo pricing" error={error} onRetry={reload} />;
  return <>
    <PageHead crumbs={['Sales']} title="Demo pricing" description="Estimate one subscription without creating an account, reserving an offer or sending an invoice."
      actions={<button className="ws-btn ws-btn--quiet" onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh prices</button>} />
    <Calculator data={data} initial={initial} go={go} />
  </>;
}

const units = { USER: 'Users', EMPLOYEE: 'Employees', COMPANY: 'Companies' };
const firstPeriod = p => p?.monthly ? 'MONTHLY' : 'YEARLY';
const applies = (o, plan, period) => (!o.planCodes.length || o.planCodes.includes(plan?.ref)) && (!o.periods.length || o.periods.includes(period));

function Calculator({ data, initial, go }) {
  const [sample, setSample] = useState(!data.plans.length);
  const plans = sample ? data.samples : data.plans;
  const requested = data.offers.find(o => o.code === initial.offer);
  const start = plans.find(p => requested
    ? (p.monthly && applies(requested, p, 'MONTHLY')) || (p.yearly && applies(requested, p, 'YEARLY'))
    : p.apps.includes(initial.app)) || plans[0];
  const [ref, setRef] = useState(start?.ref);
  const plan = plans.find(p => p.ref === ref);
  const [period, setPeriod] = useState(requested && start?.yearly && !applies(requested, start, 'MONTHLY') ? 'YEARLY' : firstPeriod(start));
  const [quantity, setQuantity] = useState(start?.unit === 'USER' && initial.users ? initial.users : '1');
  const [code, setCode] = useState(requested?.code || '');
  const offers = sample ? [] : data.offers.filter(o => applies(o, plan, period));
  const offerCode = offers.find(o => o.code === code)?.code || null;
  const [answer, setAnswer] = useState(null);
  const [retry, setRetry] = useState(0);
  const valid = Boolean(plan && /^[1-9]\d*$/.test(quantity) && Number(quantity) <= 100000);
  const version = sample ? null : data.version;
  const key = JSON.stringify([sample, version, ref, period, quantity, offerCode, retry]);
  const current = answer?.key === key ? answer : null;
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const timer = setTimeout(() => {
      opsDemoQuote({ sample, version, ref, period, quantity: Number(quantity), offerCode })
        .then(r => { if (live) setAnswer({ key, ...r }); })
        .catch(e => { if (live) setAnswer({ key, error: errorWords(e, 'calculate this price') }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [key, valid, sample, version, ref, period, quantity, offerCode]);
  function choose(p) {
    setRef(p?.ref);
    setPeriod(firstPeriod(p));
    setCode('');
    if (p?.unit !== plan?.unit) setQuantity('1');
  }
  const deal = current?.deal;
  const per = period === 'MONTHLY' ? 'month' : 'year';
  return <>
    <div className="ops-price-actions">
      <div className="ops-segment" role="group" aria-label="Price source">
        <button disabled={!data.plans.length} aria-pressed={!sample} onClick={() => { if (sample) { setSample(false); choose(data.plans[0]); } }}>Published prices</button>
        <button aria-pressed={sample} onClick={() => { if (!sample) { setSample(true); choose(data.samples[0]); } }}>Sample prices</button>
      </div>
      <button className="ws-name-link" onClick={() => go('pricing')}>Open price books</button>
    </div>
    {sample && <p className="ws-notice" role="status">{!data.plans.length && 'There is no published price list. '}Sample prices are for practice only. Live offers are disabled.</p>}
    {initial.offer && !offerCode && !sample && <p role="status" className="ws-notice">No offer applied. Check the selected plan, billing period and offer availability.</p>}
    <div className="ops-quote-grid">
      <Panel title="Plan details">
        <div className="ops-quote-fields">
          <label>Plan<select className="ui-select" value={ref || ''} onChange={e => choose(plans.find(p => p.ref === e.target.value))}>
            {plans.map(p => <option key={p.ref} value={p.ref}>{p.name}</option>)}
          </select></label>
          {plan && <p className="ws-card-blurb">{appsText(plan.apps)} · {plan.includedUnits} {plan.includedUnits === 1 ? plan.unit.toLowerCase() : units[plan.unit].toLowerCase()} included</p>}
          <label className="ops-price-input">Billing period<select className="ui-select" value={period} onChange={e => { setPeriod(e.target.value); setCode(''); }}>
            <option value="MONTHLY" disabled={!plan?.monthly}>Monthly</option><option value="YEARLY" disabled={!plan?.yearly}>Yearly</option>
          </select></label>
          <label className="ops-price-input">{units[plan?.unit] || 'Quantity'}<input className="ui-input ui-num" inputMode="numeric" value={quantity} aria-invalid={!valid} aria-describedby={!valid ? 'demo-units-error' : undefined} onChange={e => setQuantity(e.target.value)} /></label>
          {!valid && <span id="demo-units-error" role="alert">Enter a whole number from 1 to 100,000.</span>}
          {!sample && <label>Offer<select className="ui-select" value={offerCode || ''} onChange={e => setCode(e.target.value)}>
            <option value="">No offer</option>{offers.map(o => <option key={o.code} value={o.code}>{o.code} · {o.words}</option>)}
          </select></label>}
          {!sample && <button className="ws-name-link" onClick={() => go('offers')}>View all offers</button>}
        </div>
      </Panel>
      <Panel title={sample ? 'Sample estimate' : 'Price estimate'}>
        <div className="ops-quote-summary" aria-live="polite">
          {!valid ? <p>Check the quantity to see an estimate.</p> : current?.error ? <Err onRetry={() => setRetry(n => n + 1)}>{current.error}</Err> : !deal ? <Loading label="Calculating price…" /> :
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
      </Panel>
    </div>
  </>;
}
