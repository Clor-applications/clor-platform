import React, { useEffect, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAiCosts, opsAiHealth, opsAiUsage } from './api';
import { Err, Loading, errorWords, when } from './kit';
import { inr, rupeesText, toPaise } from './money';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const warnings = {
  budget: 'Today’s estimated cost reached the daily budget. Review the model usage below.',
  incomplete: 'Some calls have no estimate. Check the rate and the model’s token reporting.',
  fallback: 'At least three model attempts failed or returned unusable wording in the last hour. Check the model service.',
  brief: 'The morning briefing is overdue. Check the morning job in System health.',
};
const label = { sales: 'Sales', finance: 'Finance', support: 'Support', founder: 'Founder' };
const count = n => n.toLocaleString('en-IN');
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const dateLabel = date => new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });

function estimate(rows) {
  const attempts = sum(rows, 'attempts');
  const missing = sum(rows, 'missingCost');
  if (!attempts) return '—';
  if (attempts === missing) return 'Unknown';
  const total = sum(rows, 'milliPaise');
  const value = total > 0 && total < 1000 ? '< ₹0.01' : inr(Math.round(total / 1000));
  return missing ? value + ' (partial)' : value;
}

export function MonitorNotice({ open }) {
  const { data, error, reload } = useRequest(opsAiHealth, []);
  useEffect(() => {
    const timer = setInterval(reload, 5 * 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'check AI monitoring')}</Err>;
  if (!data || (!data.stale && !data.issues.length)) return null;
  return <div className="ws-notice flex flex-wrap items-center justify-between gap-2" role="status">
    <span>{data.stale ? 'AI monitoring has not updated recently.' : 'AI monitoring needs attention.'}</span>
    <button type="button" className={quiet} onClick={open}>Review checks</button>
  </div>;
}

function Checks({ health }) {
  if (!health) return <p className="ws-item-sub">Waiting for the first scheduled check.</p>;
  return <div className="grid gap-1">
    <p className="ws-item-sub">Last automated check · {when(health.at)}</p>
    {health.stale ? <p role="alert">This check is out of date. Check the job runner in System health.</p>
      : health.issues.length ? <ul className="ws-notice grid gap-1">{health.issues.map(code => <li key={code}>{warnings[code]}</li>)}</ul>
        : <p className="ws-card-blurb">No warnings at the last check.</p>}
  </div>;
}

function CostSettings({ settings, onSaved }) {
  const [rate, setRate] = useState(rupeesText(settings.ratePaise));
  const [budget, setBudget] = useState(rupeesText(settings.budgetPaise));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = rate !== rupeesText(settings.ratePaise) || budget !== rupeesText(settings.budgetPaise);
  async function save(e) {
    e.preventDefault();
    if (!dirty || busy) return;
    const ratePaise = toPaise(rate);
    const budgetPaise = toPaise(budget);
    if (rate.trim() && (ratePaise == null || ratePaise > 100000000)) return setError('Enter a non-negative rate up to ₹10,00,000 with at most two decimals.');
    if (budget.trim() && (!budgetPaise || budgetPaise > 2000000000)) return setError('Enter a positive budget up to ₹2,00,00,000 with at most two decimals.');
    setError('');
    setBusy(true);
    try {
      await opsAiCosts({ ratePaise, budgetPaise, revision: settings.revision });
      onSaved();
    } catch (err) { setError(errorWords(err, 'save estimate settings')); }
    finally { setBusy(false); }
  }
  return <Panel title="Cost settings">
    <form className="grid gap-3" onSubmit={save}>
      <p className="ws-card-blurb">Use your running cost for 1,000 combined input and output tokens. Rates apply to future attempts only. A blank rate leaves cost unknown.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="grid gap-1">Rate per 1,000 tokens (₹)
          <input className="ui-input" inputMode="decimal" value={rate} disabled={busy} placeholder="Not set" onChange={e => setRate(e.target.value)} />
        </label>
        <label className="grid gap-1">Daily warning budget (₹)
          <input className="ui-input" inputMode="decimal" value={budget} disabled={busy} placeholder="No warning" onChange={e => setBudget(e.target.value)} />
        </label>
      </div>
      <p className="ws-item-sub">Clear the budget to turn off cost warnings. Checks run about every five minutes while the server is awake. Warnings never stop work or contact customers.</p>
      <Err>{error}</Err>
      <button className="ws-btn ws-btn--primary justify-self-start" type="submit" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save cost settings'}</button>
    </form>
  </Panel>;
}

function ReportTable({ name, columns, rows }) {
  return <div className="ws-table-wrap">
    <table className="ws-table ops-stack">
      <caption className="sr-only">{name}</caption>
      <thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row[0]}>{row.map((cell, i) =>
        <td key={columns[i]} data-label={columns[i]} className="tabular-nums">{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Report({ data, onSaved }) {
  const { daily, settings, health } = data;
  const drafts = daily.flatMap(d => d.drafts);
  const model = daily.flatMap(d => d.model);
  const today = daily.at(-1);
  const maxDrafts = Math.max(1, ...daily.map(d => sum(d.drafts, 'created')));
  const missing = sum(model, 'missingCost');
  return <>
    <Panel title="Workspace usage">
      <div className="grid gap-3">
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['Drafts created', count(sum(drafts, 'created'))],
            ['Model attempts', count(sum(model, 'attempts'))],
            ['Reported tokens', count(sum(model, 'tokens'))],
            ['Estimated cost', estimate(model)],
          ].map(([key, value]) => <div key={key}><dt className="ws-item-sub">{key}</dt><dd className="text-xl font-semibold tabular-nums">{value}</dd></div>)}
        </dl>
        <p className="ws-card-blurb">Today · {estimate(today.model)} estimated · {settings.budgetPaise == null ? 'No budget warning set' : inr(settings.budgetPaise) + ' daily warning budget'}</p>
        {missing > 0 && <p className="ws-item-sub">Cost unavailable for {missing} of {sum(model, 'attempts')} attempts. Missing token counts on {sum(model, 'missingTokens')}.</p>}
        <Checks health={health} />
      </div>
    </Panel>
    <Panel title="Draft reviews">
      <ReportTable name="Draft reviews by assistant" columns={['Assistant', 'Created', 'Chosen', 'Discarded', 'No decision', 'Chosen / reviewed']}
        rows={['support', 'sales', 'finance'].map(agent => {
          const rows = drafts.filter(r => r.agent === agent);
          const created = sum(rows, 'created');
          const chosen = sum(rows, 'chosen');
          const discarded = sum(rows, 'discarded');
          const reviewed = chosen + discarded;
          return [label[agent], created, chosen, discarded, created - reviewed, reviewed ? Math.round(100 * chosen / reviewed) + '%' : '—'];
        })} />
      <p className="ws-item-sub">Reviews follow the draft’s creation date. Chosen means selected for editing in Support or approved for copying in Sales and Finance. Delivery is unverified. No decision includes expired drafts.</p>
    </Panel>
    <Panel title="Server model performance">
      <p className="ws-card-blurb">{data.centralEnabled ? 'Server AI configured.' : data.modelConfigured ? 'Local model configured.' : 'Server inference is off.'} Only live model requests count. Manager queries count under Founder. Samples and saved wording are excluded.</p>
      {model.length ? <ReportTable name="Model results by assistant" columns={['Assistant', 'Attempts', 'Usable', 'Rejected', 'Failed', 'Mean time', 'Tokens', 'Estimate']}
        rows={['founder', 'sales', 'finance'].map(agent => {
          const rows = model.filter(r => r.agent === agent);
          const n = sum(rows, 'attempts');
          return [label[agent], n, sum(rows, 'accepted'), sum(rows, 'rejected'), sum(rows, 'failed'),
            n ? count(Math.round(sum(rows, 'durationMs') / n)) + ' ms' : '—', count(sum(rows, 'tokens')), estimate(rows)];
        })} /> : <p className="ws-item-sub">No recorded model attempts for this period.</p>}
      <p className="ws-item-sub">Rejected or failed calls use saved wording, templates or local matching. Estimates exclude audio and hosting charges.</p>
    </Panel>
    <CostSettings key={settings.revision || 'unset'} settings={settings} onSaved={onSaved} />
    {daily.length > 1 && <Panel title="Daily activity · IST">
      <ReportTable name="Daily activity" columns={['Date', 'Drafts', 'Attempts', 'Reported tokens', 'Estimate']}
        rows={[...daily].reverse().map(d => {
          const n = sum(d.drafts, 'created');
          return [dateLabel(d.date), <span className="flex items-center gap-2" key="drafts"><meter aria-label={'Drafts on ' + d.date} max={maxDrafts} value={n} />{n}</span>,
            sum(d.model, 'attempts'), count(sum(d.model, 'tokens')), estimate(d.model)];
        })} />
    </Panel>}
  </>;
}

function PeriodReport({ days }) {
  const { data, loading, refreshing, error, reload } = useRequest(() => opsAiUsage(days), [days]);
  const [saved, setSaved] = useState(false);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load usage')}</Err>;
  if (loading || !data) return <Loading />;
  return <>
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <span className="ws-item-sub">Updated {when(data.asOf)} · Includes today in India</span>
      <button type="button" className={quiet} disabled={refreshing} onClick={reload}>Refresh report</button>
    </div>
    {saved && <p role="status">Cost settings saved. The next automated check will use the new budget.</p>}
    <Report data={data} onSaved={() => { setSaved(true); reload(); }} />
  </>;
}

export function Monitoring() {
  const [days, setDays] = useState(7);
  return <>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Reporting period">
      {[1, 7, 30].map(n => <button type="button" aria-pressed={days === n} key={n}
        className={days === n ? 'ws-btn ws-btn--primary ws-btn--small' : quiet}
        onClick={() => setDays(n)}>{n === 1 ? 'Today' : 'Last ' + n + ' days'}</button>)}
    </div>
    <PeriodReport key={days} days={days} />
  </>;
}
