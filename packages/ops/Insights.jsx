import React, { useEffect, useRef, useState } from 'react';
import InsightRecords from './InsightRecords';
import './insightRecords.css';
import { useQueue, useQueueView } from './useQueue';
import { ICON, PageHead, Panel, Stat } from '../../apps/admin/src/screens/wsKit';
import { opsInsights } from './api';
import { inr } from './money';
import { PageFeedback, APP_NAMES, Empty, when } from './kit';

/**
 * Insights (server: routes/opsInsights.ts): how CLOR is doing as a business,
 * from what is stored. Recurring revenue comes from the subscriptions staff
 * priced; a yearly price counts as a twelfth a month. A bundle's money is
 * shared evenly across its apps.
 */
const STATE_WORD = { trialing: 'Trial', active: 'Active', past_due: 'Overdue', paused: 'Paused', cancelled: 'Cancelled' };
const appRevenue = row => {
  if (!row.needsPrice) return inr(row.mrr);
  return row.mrr ? inr(row.mrr) + ' confirmed' : 'Check prices';
};
const monthWord = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const Num = ({ children, label }) => <td data-label={label} className="num tabular-nums" style={{ textAlign: 'right' }}>{children}</td>;
const NumHead = ({ children }) => <th className="num" style={{ textAlign: 'right' }}>{children}</th>;

function exportMonths(months) {
  const rows = [['Month (IST)', 'New accounts', 'Collected (INR)', 'Cancelled'],
    ...months.map(m => [m.month, m.signups, (m.collected / 100).toFixed(2), m.cancellations])];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([rows.map(r => r.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  link.download = 'clor-monthly-' + months.at(-1).month + '-to-' + months[0].month + '.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

export function Insights({ views, go }) {
  const { data: d, error, reload } = useQueue(opsInsights, 'load the insights');
  const [{ range, metric }, setView] = useQueueView(views, 'insights', 'monthly', { range: 12, metric: 'collected' });
  const [group, setGroup] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState('');
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  if (!d) return <PageFeedback title="Insights" error={error} onRetry={reload} />;
  const months = d.months.slice(-range).reverse();
  const peak = Math.max(1, ...months.map(m => m[metric]));
  const total = months.reduce((sum, m) => sum + m[metric], 0);
  const metrics = { collected: 'Collected', signups: 'New accounts', cancellations: 'Cancelled' };
  const emptyTrend = {
    collected: 'No invoice payments recorded in this period. Check the invoice before asking a client to pay.',
    signups: 'No new accounts in this period. Check the date range before comparing sign-ups.',
    cancellations: 'No cancellations recorded in Ops for this period.',
  };
  const refresh = () => { setMessage(''); setGroup(null); reload(); };
  const open = (key, title, count, amount) => d.checks?.[key]
    ? () => setGroup({ key, title, count, amount, checked: d.asOf, version: d.checks[key] }) : undefined;
  const number = (key, title, value, count, amount) => {
    const show = open(key, title, count, amount);
    return show ? <button type="button" className="ws-name-link ops-insight-number" aria-label={title + ' · ' + value} onClick={show}>{value}</button> : value;
  };
  const trend = (key, period, value, title) => number(key + '.' + period, metrics[key] + ' · ' + title,
    key === 'collected' ? inr(value) : value, key === 'collected' ? null : value, key === 'collected' ? value : null);
  async function download() {
    if (exporting) return;
    setMessage('');
    setExporting(true);
    try {
      const fresh = await opsInsights();
      if (!live.current) return;
      if (!fresh.checks || !d.checks || JSON.stringify(fresh.months.slice(-range).reverse()) !== JSON.stringify(months) ||
        Object.keys(metrics).some(k => fresh.checks[k + '.last' + range] !== d.checks[k + '.last' + range])) {
        setMessage('These figures changed. Refresh Insights before downloading.');
        return;
      }
      exportMonths(months);
    } catch {
      if (live.current) setMessage('Could not check access and figures. Refresh Insights before trying again.');
    } finally { if (live.current) setExporting(false); }
  }
  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Overview']} title="Insights" description="Revenue and customers, from the subscriptions and invoices CLOR holds." counts={`As of ${when(d.asOf)} IST`}
          actions={<button className="ws-btn ws-btn--quiet" disabled={exporting} onClick={refresh}>Refresh</button>} />
        {d.needsPrice > 0 && <div className="ws-notice ops-price-check">
          <div><strong>{d.needsPrice} {d.needsPrice === 1 ? 'account needs' : 'accounts need'} a regular price.</strong>{' '}
          An offer ended. Monthly revenue excludes unconfirmed prices. Ask Billing to check before quoting.</div>
          {d.checks?.prices && <button type="button" className="ws-btn" onClick={open('prices', 'Offers missing a regular price', d.needsPrice)}>Review prices</button>}
        </div>}
        {/* At most four figures, and none at zero (DESIGN.md "Layout"; design audit step 2). */}
        {d.mrr || d.paying || d.byState.trialing || d.byState.past_due ? (
          <div className="ws-stats ops-revenue-stats">
            {d.mrr ? <Stat icon={ICON.payments} onOpen={open('paying', 'Monthly recurring revenue', d.paying, d.mrr)} label="Monthly recurring revenue" value={inr(d.mrr)} note={`${inr(d.arr)} annualised`} /> : null}
            {d.paying ? <Stat icon={ICON.companies} onOpen={open('paying', 'Paying customers', d.paying, d.mrr)} label="Paying customers" value={d.paying} note={`${inr(d.averagePerCustomer)} per month`} /> : null}
            {d.byState.trialing ? <Stat icon={ICON.plan} tone={d.trialsEndingSoon ? 'warn' : null} onOpen={open('state.trialing', 'Trial accounts', d.byState.trialing)} label="Trial" value={d.byState.trialing} note={d.trialsEndingSoon ? `${d.trialsEndingSoon} ending in 7 days` : 'None end this week'} /> : null}
            {d.byState.past_due ? <Stat icon={ICON.warning} tone="warn" onOpen={open('state.past_due', 'Overdue accounts', d.byState.past_due)} label="Overdue" value={d.byState.past_due} note={`${d.byState.cancelled || 0} cancelled in all`} /> : null}
          </div>
        ) : null}

        <Panel title="Month by month">
          {message && <p role="alert">{message}</p>}
          <div className="ops-report-controls">
            <select className="ui-select" disabled={exporting} aria-label="Report period" value={range} onChange={e => setView({ metric, range: Number(e.target.value) })}>
              {[3, 6, 12].map(n => <option key={n} value={n}>Last {n} months</option>)}
            </select>
            <select className="ui-select" aria-label="Chart measure" value={metric} onChange={e => setView({ range, metric: e.target.value })}>
              {Object.entries(metrics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <button className="ws-btn ws-btn--quiet" disabled={!months.length || exporting} onClick={download}>{exporting ? 'Checking figures…' : 'Download monthly CSV'}</button>
          </div>
          <div className="ops-trend">
            <div className="ops-price-actions">
              <strong role="status">{metrics[metric]} · {trend(metric, 'last' + range, total, 'Last ' + range + ' months')}</strong>
              <span>Includes the current month to date · IST</span>
            </div>
            {months.some(m => m[metric] !== 0) ? <div className="ops-trend-bars" aria-hidden="true">
              {[...months].reverse().map(m => <div key={m.month} title={monthWord(m.month) + ' · ' + (metric === 'collected' ? inr(m[metric]) : m[metric])}>
                <span style={{ height: (m[metric] / peak * 100) + '%' }} />
                <small>{monthWord(m.month).slice(0, 3)}</small>
              </div>)}
            </div> : <p className="ws-card-blurb mt-2">{emptyTrend[metric]}</p>}
          </div>
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack ops-queue-table">
              <caption className="sr-only">Sign-ups, money collected and cancellations, {range === 12 ? 'last twelve months' : 'last ' + range + ' months'}</caption>
              <thead>
                <tr>
                  <th>Month</th>
                  <NumHead>New accounts</NumHead>
                  <NumHead>Collected</NumHead>
                  <NumHead>Cancelled</NumHead>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month}>
                    <td className="ops-primary">{monthWord(m.month)}</td>
                    <Num label="New accounts">{trend('signups', m.month, m.signups, monthWord(m.month))}</Num>
                    <Num label="Collected">{trend('collected', m.month, m.collected, monthWord(m.month))}</Num>
                    <Num label="Cancelled">{trend('cancellations', m.month, m.cancellations, monthWord(m.month))}</Num>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ws-card-blurb mt-2">Collected shows money received against CLOR invoices. Subscription credit activity appears in the wallet. Cancelled counts plans ended from this console.</p>
        </Panel>

        <Panel title="By app">
          {!d.byApp.length ? (
            <Empty>No customer has an app yet.</Empty>
          ) : (
            <div className="ws-table-wrap">
              <table className="ws-table ops-stack ops-queue-table">
                <caption className="sr-only">Customers and monthly revenue by app</caption>
                <thead>
                  <tr>
                    <th>App</th>
                    <NumHead>Active or trial accounts</NumHead>
                    <NumHead>Monthly revenue</NumHead>
                  </tr>
                </thead>
                <tbody>
                  {d.byApp.map((r) => (
                    <tr key={r.app}>
                      <td className="ops-primary">{r.app === 'unassigned' ? 'Unassigned' : APP_NAMES[r.app] || r.app}</td>
                      <Num label="Accounts">{number('app.' + r.app, (APP_NAMES[r.app] || r.app) + ' accounts', r.customers, r.customers, r.mrr)}</Num>
                      <Num label="Revenue">{number('app.' + r.app, (APP_NAMES[r.app] || r.app) + ' monthly revenue', appRevenue(r), r.customers, r.mrr)}</Num>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="By plan">
          {!d.byPlan.length ? (
            <Empty>{d.needsPrice ? 'No confirmed paid plans to show. Review prices above.' : 'No priced subscription yet. Set one from a customer’s Subscription tab.'}</Empty>
          ) : (
            <div className="ws-table-wrap">
              <table className="ws-table ops-stack ops-queue-table">
                <caption className="sr-only">Paying customers and monthly revenue by plan</caption>
                <thead>
                  <tr>
                    <th>Plan</th>
                    <NumHead>Paying customers</NumHead>
                    <NumHead>Monthly revenue</NumHead>
                  </tr>
                </thead>
                <tbody>
                  {d.byPlan.map((r) => (
                    <tr key={r.plan}>
                      <td className="ops-primary">{r.plan}</td>
                      <Num label="Paying">{number('plan.' + r.plan, r.plan + ' accounts', r.customers, r.customers, r.mrr)}</Num>
                      <Num label="Revenue">{number('plan.' + r.plan, r.plan + ' monthly revenue', inr(r.mrr), r.customers, r.mrr)}</Num>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Customers by state">
          <dl className="ws-rows">
            {Object.entries(STATE_WORD).map(([k, label]) => (
              <div key={k}>
                <dt>{go ? <button type="button" className="ws-name-link" onClick={() => go('subscriptions', { status: k })}>{label}</button> : label}</dt>
                <dd className="tabular-nums">{number('state.' + k, label + ' accounts', d.byState[k] || 0, d.byState[k])}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        {group && <InsightRecords group={group} close={() => setGroup(null)} go={go} refresh={refresh} />}
      </div>
    </div>
  );
}
