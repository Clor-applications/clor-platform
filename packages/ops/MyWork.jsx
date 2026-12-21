import React, { useCallback, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { opsTicketChange, opsWork, opsSetDemoStatus } from './api';
import { Err, Loading, Pager, countsChanged, errorWords, may } from './kit';
import { inr } from './money';
import { useQueue, useQueueView } from './useQueue';

const viewsList = { all: 'All work', mine: 'Assigned to me', due: 'Due or overdue', unassigned: 'Unassigned', waiting: 'Waiting on client' };
const kinds = { ticket: 'Ticket', demo: 'Demo', invoice: 'Invoice', approval: 'Approval' };
const targets = { ticket: 'tickets', demo: 'demos', invoice: 'invoices', approval: 'approvals' };
const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function nextStep(row, role) {
  if (role === 'READ_ONLY') return 'View ' + kinds[row.kind].toLowerCase();
  if (row.waiting) return 'Check reply';
  if (row.kind === 'ticket') return may(role, 'SUPPORT') && row.mine ? 'Reply' : 'View ticket';
  if (row.kind === 'approval') return 'Review decision';
  if (row.kind === 'invoice') return may(role, 'BILLING') ? 'Check payment' : 'View invoice';
  if (row.demoMinutes) return row.timing === 'overdue' ? 'Record outcome' : 'Review demo';
  return row.dueAt ? 'Follow up' : 'Review lead';
}

function WorkList({ accountId, me, go, views, fromWork }) {
  const compact = Boolean(accountId);
  const [{ view, kind, page, q }, change] = useQueueView(views, compact ? 'customer-work' : 'my-work', accountId || 'queue',
    { view: 'all', kind: 'all', page: 0, q: '' });
  const fetchRows = useCallback(() => opsWork({ accountId, view, kind, page, q: q.trim() }), [accountId, view, kind, page, q]);
  const { data, error, reload } = useQueue(fetchRows, 'load work', q ? 240 : 0);
  const [taking, setTaking] = useState('');
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const update = patch => {
    setNotice('');
    setFailure('');
    change(prev => ({ ...prev, page: 0, ...patch }));
  };
  const take = async row => {
    setTaking(row.id);
    setNotice('');
    setFailure('');
    try {
      if (row.kind === 'demo') await opsSetDemoStatus(row.id, { assignedToUserId: me.user.id, reviewedAt: row.updatedAt });
      else await opsTicketChange(row.id, { assignedOperatorId: me.user.id });
      countsChanged();
      setNotice(row.title + ' is now assigned to you.');
      if (view === 'unassigned' && data.items.length === 1 && page > 0) change(prev => ({ ...prev, page: page - 1 }));
    } catch (e) {
      setFailure(errorWords(e, 'take this ' + row.kind));
    } finally {
      setTaking('');
      reload();
    }
  };
  const origin = compact ? { from: 'account', account: accountId, ...(fromWork ? { via: 'my-work' } : {}) } : { from: 'my-work' };
  const open = row => go(targets[row.kind], origin, row.id);
  const refresh = <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={reload}>
    <RefreshCw size={15} aria-hidden="true" /> Refresh
  </button>;
  const canReview = may(me.role, 'BILLING');
  return <section className="ops-work" aria-label={compact ? 'Customer work' : 'Work queue'}>
    {compact ? <div className="ops-section-head">
      <h2 className="ops-h2">Open work{data ? ' (' + data.total + ')' : ''}</h2>
      {refresh}
    </div> : <>
      <PageHead title="My work" actions={refresh} />
      <div className="ops-task-tools">
        <label><Search size={17} aria-hidden="true" /><input className="ui-input" type="search" value={q} maxLength={100}
          aria-label="Search work" placeholder="Search customer, reference or subject" onChange={e => update({ q: e.target.value })} /></label>
        <select className="ui-select" aria-label="Type of work" value={kind} onChange={e => update({ kind: e.target.value, view: 'all' })}>
          <option value="all">All types</option>
          {Object.entries(kinds).filter(([key]) => key !== 'approval' || canReview).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </div>
      <div className="ops-work-filters" role="group" aria-label="Filter work">
        {Object.entries(viewsList).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={view === key} onClick={() => update({ view: key })}>
            {label} <span>{data?.counts[key] ?? '–'}</span>
          </button>)}
      </div>
    </>}
    <Err onRetry={reload}>{error}</Err>
    <Err>{failure}</Err>
    {notice && <p role="status" className="ws-notice">{notice}</p>}
    {!data && !error && <Loading />}
    {data && (data.items.length ? <table className="ops-work-table">
      <caption className="sr-only">{compact ? 'Work for this account' : viewsList[view]}</caption>
      <thead><tr><th scope="col">Work item</th><th scope="col">Owner</th><th scope="col">Timing · IST</th><th scope="col">Next action</th></tr></thead>
      <tbody>{data.items.map(row => <tr key={row.kind + row.id + (row.demoMinutes ? '-appointment' : '')}>
        <td>
          <div className="ops-work-tags"><span>{row.demoMinutes ? 'Scheduled demo' : row.kind === 'demo' && row.dueAt ? 'Follow-up' : kinds[row.kind]}</span>
            {row.urgent && <span className="ws-pill ws-pill--danger">Urgent</span>}
            {row.waiting && <span className="ws-pill ws-pill--warn">Waiting on client</span>}
            {row.amount != null && <strong>{inr(row.amount)}</strong>}
          </div>
          <button type="button" className="ws-name-link" onClick={() => open(row)}>{row.title}</button>
          {!compact && (row.accountId ? <button type="button" className="ops-link ops-work-customer" onClick={() => go('customers', { from: 'my-work' }, row.accountId)}>
            {row.customer || 'Open account'}
          </button> : <span className="ws-item-sub">{row.customer}</span>)}
        </td>
        <td><span className="ops-work-mobile">Owner</span>{row.mine ? 'You' : row.unassigned ? 'Unassigned' : row.owner || (row.kind === 'invoice' || row.kind === 'approval' ? 'Billing team' : 'Staff')}</td>
        <td><span className="ops-work-mobile">Timing · IST</span>
          <div>{row.timing === 'overdue' ? <strong className="ws-pill ws-pill--danger">Overdue</strong> : row.timing === 'today' ? 'Due today' : row.demoMinutes ? 'Booked' : row.dueAt ? 'Due' : 'Updated'}
            <span className="ws-item-sub">{date.format(new Date(row.dueAt || row.updatedAt))}</span>
            {row.demoMinutes && <span className="ws-item-sub">{clock.format(new Date(row.dueAt))} · {row.demoMinutes} min</span>}</div>
        </td>
        <td>
          {row.unassigned && !row.waiting && ((row.kind === 'ticket' && may(me.role, 'SUPPORT')) ||
            (row.kind === 'demo' && may(me.role, 'SALES', 'SUPPORT', 'BILLING'))) ?
            <button type="button" className="ws-btn ws-btn--primary ws-btn--small" aria-label={'Take ' + row.kind + ' ' + row.title} disabled={Boolean(taking)} onClick={() => take(row)}>
              {taking === row.id ? 'Taking…' : 'Take ' + row.kind}
            </button> :
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(row)}>{nextStep(row, me.role)}</button>}
        </td>
      </tr>)}</tbody>
    </table> : <div className="ws-empty" role="status">{compact && !page ? 'No open work for this account.' : 'No matching work.'}
      {!compact && (q || kind !== 'all' || view !== 'all' || page > 0) && <button type="button" className="ws-name-link" onClick={() => update({ q: '', view: 'all', kind: 'all' })}>Clear filters</button>}
    </div>)}
    {data && <Pager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={page => update({ page })} />}
  </section>;
}

export function MyWork(props) {
  return <WorkList key={props.accountId || 'all'} {...props} />;
}
