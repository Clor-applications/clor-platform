import React, { useEffect, useRef, useState } from 'react';
import { downloadCsv } from '@ui/utils/csv';
import { WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { opsInsights } from './api';
import { Loading, Err } from './kit';
import { inr } from './money';

const stamp = date => new Date(date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const explanation = {
  prices: 'The date is when the offer ended. Open the customer’s subscription and ask Billing to confirm the agreed rate. Check existing invoices and payments before contacting anyone. Refresh Insights after correction.',
  signups: 'Each row is an account created in this period. A new account can still be on trial.',
  cancellations: 'Each row is one cancellation recorded in Ops. A customer who rejoined and cancelled again can appear twice.',
  collected: 'Money received against invoices in the period. Voided invoices and wallet credits are excluded.',
  app: 'Active and trial accounts using this app. A bundle’s monthly price is split across its apps. The first apps in alphabetical order receive any spare paise.',
  plan: 'Active customers with this paid plan. Annual prices are divided by twelve and rounded to the nearest paise.',
  paying: 'Active accounts with a monthly price above zero. Annual prices are divided by twelve and the current offer is applied.',
  state: 'Accounts in this subscription state. Only active paid subscriptions contribute monthly revenue.',
};

const changed = () => Object.assign(new Error(), { status: 409 });
async function read(group, offset) {
  const page = await opsInsights({ records: group.version, offset });
  if (page?.version !== group.version || page.offset !== offset || !Array.isArray(page.rows) || !page.rows.length ||
      (group.count != null && page.count !== group.count) || (group.amount != null && page.amount !== group.amount) ||
      page.rows.length + offset > page.count || page.next !== (offset + page.rows.length < page.count ? offset + page.rows.length : null)) throw changed();
  return page;
}

const columns = [
  { key: 'customer', label: 'Account', value: r => r.customer?.name || 'Account unavailable' },
  { key: 'code', label: 'Client ID', value: r => r.customer?.code || '' },
  { key: 'reference', label: 'Reference', value: r => r.invoice || r.id },
  { key: 'at', label: 'When (IST)', value: r => r.at ? stamp(r.at) : '' },
  { key: 'plan', label: 'Plan' }, { key: 'status', label: 'State' },
  { key: 'amount', label: 'Amount (INR)', value: r => r.amount == null ? '' : (r.amount / 100).toFixed(2) },
];

export default function InsightRecords({ group, go, close, refresh }) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const live = useRef(false);
  const kind = group.key.split('.')[0];
  const payments = kind === 'collected';
  const amounts = !['signups', 'cancellations', 'prices'].includes(kind);
  function failed(e) {
    setPage(null);
    setError(e.status === 409 ? 'These records changed. Refresh Insights to see the new total.'
      : [401, 403].includes(e.status) ? 'Access has changed. Check your staff sign-in and refresh Insights.'
      : 'Could not verify these records. Try loading the page again.');
  }
  useEffect(() => {
    let active = true;
    live.current = true;
    read(group, offset).then(result => { if (active) setPage(result); }).catch(e => { if (active) failed(e); });
    return () => { live.current = false; active = false; };
  }, [group, offset, attempt]);
  function move(n) {
    setPage(null);
    setOffset(n);
    setError('');
    setProgress(null);
    setAttempt(a => a + 1);
  }
  async function exportAll() {
    if (progress !== null || !page) return;
    setProgress(0);
    const rows = [];
    try {
      let next = 0;
      do {
        const part = await read(group, next);
        if (!live.current) return;
        if (part.count !== page.count || part.amount !== page.amount) throw changed();
        rows.push(...part.rows);
        setProgress(rows.length);
        next = part.next;
      } while (next !== null);
      if (rows.length !== page.count || new Set(rows.map(r => r.id)).size !== page.count ||
        rows.reduce((sum, r) => sum + (r.amount ?? 0), 0) !== page.amount) throw changed();
      const pending = rows.filter(r => r.needsPrice).length;
      if (pending !== (page.needsPrice ?? 0) || (kind === 'prices' && pending !== rows.length)) throw changed();
      const fields = pending ? [...columns, { key: 'needsPrice', label: 'Price check', value: r => r.needsPrice ? 'Confirm regular price' : '' }] : columns;
      downloadCsv({ fileName: 'clor-' + kind + '-' + group.checked.slice(0, 10), columns: fields, rows });
    } catch (e) { if (live.current) failed(e); }
    finally { if (live.current) setProgress(null); }
  }
  const busy = progress !== null;
  return <WsDrawer open title={group.title} onClose={close} description={'As of ' + stamp(group.checked) + ' IST'}>
    <div className="ops-insight-records">
      <p>{group.key === 'app.unassigned' ? 'These paying subscriptions have no app assigned. Check each customer’s subscription.' : explanation[kind]}</p>
      {error ? <>
        <Err onRetry={() => move(offset)}>{error}</Err>
        <button className="ws-btn" onClick={refresh}>Refresh Insights</button>
      </> : !page ? <Loading label="Checking the total…" /> : <>
        <strong role="status">{page.count} {page.count === 1 ? 'record' : 'records'}{amounts && (!page.needsPrice || page.amount) ? ' · ' + inr(page.amount) + (page.needsPrice ? ' confirmed' : '') : ''}</strong>
        {amounts && page.needsPrice > 0 && <p>Unconfirmed prices are blank in the file. Ask Billing to check the regular price before quoting.</p>}
        <div className="ops-report-controls">
          <button className="ws-btn" disabled={busy} onClick={exportAll}>{busy ? 'Checked ' + progress + ' of ' + page.count : 'Download all records'}</button>
          {page.count > 100 && <>
            <button className="ws-btn" disabled={busy || !offset} onClick={() => move(Math.max(0, offset - 100))}>Previous</button>
            <span>{offset + 1}–{offset + page.rows.length} of {page.count}</span>
            <button className="ws-btn" disabled={busy || page.next === null} onClick={() => move(page.next)}>Next</button>
          </>}
        </div>
        <ul aria-label="Matching records">{page.rows.map(r => <li key={r.id}>
          <div>
            <strong>{r.customer?.name || 'Account unavailable'}</strong>
            <p>{[r.customer?.code, r.invoice || (payments || kind === 'cancellations' ? r.id : ''), r.at && stamp(r.at) + ' IST', r.plan,
              r.status === 'trialing' && 'Trial', kind === 'prices' && (r.status === 'past_due' ? 'Overdue' : 'Active')].filter(Boolean).join(' · ')}</p>
          </div>
          {r.needsPrice ? <strong>Confirm regular price</strong> : amounts && <strong className="tabular-nums">{inr(r.amount)}</strong>}
          {go && (payments || r.customer) && <button className="ws-btn ws-btn--quiet" disabled={busy}
            onClick={() => payments ? go('invoices', {}, r.id) : go('customers', {}, r.accountId, 'subscription')}>
            {payments ? 'Open invoice' : 'Open customer'}
          </button>}
        </li>)}</ul>
      </>}
    </div>
  </WsDrawer>;
}
