import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { articles, guides } from '../platform/clorKnowledge';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAssistantPricing } from './api';
import { inr } from './money';
import { policies, staffReference } from './staffKnowledge';

const units = { COMPANY: ['company', 'companies'], USER: ['user', 'users'], EMPLOYEE: ['employee', 'employees'] };
const products = { accounting: /\b(?:books|accounting)\b/i, payroll: /\bpayroll\b/i, people: /\bpeople\b/i, attendance: /\battendance\b/i };
const quiet = 'ws-btn ws-btn--quiet ws-btn--small';

function PublishedPlans({ question }) {
  const { data, error, reload, refreshing } = useRequest(opsAssistantPricing, []);
  if (error) return <div role="alert">Pricing unavailable. <button type="button" className={quiet} onClick={reload}>Retry</button></div>;
  if (!data || refreshing) return <p role="status">Checking prices…</p>;
  const requested = Object.keys(products).filter(k => products[k].test(question));
  const plans = data.plans.filter(p => requested.every(code => p.apps.includes(code)));
  return <div className="grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{plans.length ? 'Published plans · v' + data.version : 'No matching published plan. Request a quote.'}</strong>
      <button type="button" className={quiet} onClick={reload}>Refresh prices</button>
    </div>
    {plans.length > 0 && <ul className="ws-list">{plans.map(plan => {
      const [one, many] = units[plan.unit];
      const price = rate => inr(rate.basePrice) + (rate.extraUnitPrice ? ' + ' + inr(rate.extraUnitPrice) + ' per extra ' + one : '');
      return <li key={plan.code} className="ws-item flex-wrap justify-between gap-2">
        <div>
          <strong>{plan.name}</strong>
          <p className="ws-item-sub">{plan.includedUnits} {plan.includedUnits === 1 ? one : many} included · {
            data.gst.charged && plan.gstApplies ? 'Plus ' + data.gst.ratePercent + '% GST' : 'No GST charged'}</p>
        </div>
        <div className="tabular-nums">
          {plan.monthly && <p>Monthly · {price(plan.monthly)}</p>}
          {plan.yearly && <p>Yearly · {price(plan.yearly)}</p>}
        </div>
      </li>;
    })}</ul>}
  </div>;
}

export function Reference({ article, question = '' }) {
  return <div className="grid gap-2 py-2" role="region" aria-label="CLOR reference">
    <strong>{article.title}</strong>
    <p>{article.text}</p>
    {article.path === '/pricing' && <PublishedPlans question={question} />}
    {guides[article.title] && <p className="ws-card-blurb"><strong>Ask next</strong> · {guides[article.title][0]}</p>}
    {article.path ? <a className="ws-name-link" href={'https://clor.in' + article.path} target="_blank" rel="noopener noreferrer">Source · clor.in{article.path}</a>
      : <span className="ws-item-sub">Source · {article.source}</span>}
  </div>;
}

export function Knowledge() {
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const match = words && staffReference(words);
  const options = [...policies, ...articles].filter(a => !words || a === match || a.title.toLowerCase().includes(words));
  return <Panel title="CLOR knowledge base">
    <div className="grid gap-3">
      <div className="flex gap-2">
        <input type="search" aria-label="Search CLOR knowledge" className="ui-input flex-1 min-w-0"
          placeholder="Search products, policies or pricing" autoComplete="off" maxLength={300}
          value={query} onChange={e => setQuery(e.target.value)} />
        <button type="button" className={quiet} disabled={!query} onClick={() => setQuery('')}>Clear</button>
      </div>
      <div aria-live="polite">
        {match ? <Reference article={match} question={query} /> : words && !options.length ?
          <p>No verified answer found. Check with the team.</p> : null}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Knowledge topics">
        {options.filter(a => a !== match).map(a => <button type="button" key={a.title}
          className={quiet} onClick={() => setQuery(a.title)}>{a.title}</button>)}
      </div>
    </div>
  </Panel>;
}
