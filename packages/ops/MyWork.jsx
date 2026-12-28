import { trialNotice, demoNotice, sameCallDay } from './trialContact';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { Ownership, Workload, ReportLabel } from './Workload';
import { QueueFollowUp } from './RenewalWork';
import { opsSaveFollowUp, opsTicketChange, opsWork, opsSetDemoStatus } from './api';
import { Err, Loading, Pager, countsChanged, errorWords, may } from './kit';
import { ticketActions, ticketClock } from './ticketActions';
import { inr } from './money';
import { paymentCheck } from './invoiceFollowUp';
import { useQueue, useQueueView } from './useQueue';

const viewsList = { all: 'All work', mine: 'Assigned to me', due: 'Due or overdue', overdue: 'Overdue', unassigned: 'Unassigned', handover: 'Needs handover', waiting: 'Waiting on client' };
const kinds = { ticket: 'Ticket', demo: 'Demo', invoice: 'Invoice', approval: 'Approval', renewal: 'Trials and renewals' };
const handoverTeam = { ticket: 'Support', demo: 'Sales, Support or Finance', renewal: 'Sales or Finance' };
const targets = { ticket: 'tickets', demo: 'demos', invoice: 'invoices', approval: 'approvals' };
const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function nextStep(row, role) {
  if (role === 'READ_ONLY') return 'View ' + kinds[row.kind].toLowerCase();
  if (row.needsHandover) return row.kind === 'ticket' && !may(role, 'SUPPORT') ? 'View ticket' : 'Review handover';
  if (row.kind === 'renewal') return row.followUp.attention ? 'Review account' : 'View follow-up';
  if (row.ticketAction) return 'View follow-up';
  if (row.waiting) return 'Check reply';
  if (row.kind === 'ticket') return may(role, 'SUPPORT') && row.mine ? 'Reply' : 'View ticket';
  if (row.kind === 'approval') return 'Review decision';
  if (row.kind === 'invoice') return may(role, 'BILLING') ? 'Check payment' : 'View invoice';
  if (row.demoMinutes) return row.timing === 'overdue' ? 'Record outcome' : 'Review demo';
  if (row.kind === 'demo' && row.accountId && row.dueAt) return 'Review callback';
  return row.dueAt ? 'Follow up' : 'Review lead';
}

const sameItem = (row, claim) => row?.kind === claim.kind && row.id === claim.id;

function ownershipMessage(claim, data, error) {
  if (error) return 'Owner unknown. Check again before contacting the client.';
  if (!data) return 'Checking who owns this work…';
  // Older services can only confirm an owner if the exact item is still on this page.
  const row = data.assignment === undefined ? data.items.find(item => sameItem(item, claim)) : data.assignment;
  if (!sameItem(row, claim)) return 'This item is no longer on this list. Check its status before contacting the client.';
  if (claim.cycle && claim.cycle !== (row.cycle ?? row.followUp?.cycle)) return 'The follow-up period changed. Review the account before calling.';
  if (row.needsHandover) return 'The previous owner can no longer handle this. Ask ' + handoverTeam[row.kind] + ' to review the handover.';
  if (row.waiting) return 'Waiting for a client reply. Check the conversation first.';
  if (row.unassigned) return 'Still unassigned. Review the latest details before taking this work.';
  if (row.mine) return claim.title + ' is now assigned to you.';
  return (row.owner || 'Another team member') + ' now owns ' + claim.title + '. Check with them before contacting the client.';
}

function WorkList({ accountId, me, go, views, fromWork }) {
  const compact = Boolean(accountId);
  const [{ view, kind, page, q, report }, change] = useQueueView(views, compact ? 'customer-work' : 'my-work', accountId || 'queue',
    { view: 'all', kind: 'all', page: 0, q: '' });
  const canFollow = may(me.role, 'SALES', 'BILLING');
  const [follow, setFollow] = useState(null);
  const [claim, setClaim] = useState(null);
  const status = useRef(null);
  const filterVersion = useRef(0);
  const fetchRows = useCallback(() => opsWork({ accountId, view, kind, page, q: q.trim(),
    ...(claim && { claimId: claim.id, claimKind: claim.kind }),
    ...(report && { report }), ...(canFollow && { withRenewals: '1' }) }), [accountId, view, kind, page, q, canFollow, report, claim]);
  const { data, error, reload } = useQueue(fetchRows, 'load work', q ? 240 : 0, report ? 0 : 60000);
  useEffect(() => {
    if (claim && document.activeElement === document.body) status.current?.focus();
  }, [claim]);
  useEffect(() => {
    if (page && data && !data.items.length) {
      change(prev => ({ ...prev, page: Math.max(0, Math.ceil(data.total / data.pageSize) - 1) }));
    }
  }, [page, data, change]);
  const [taking, setTaking] = useState('');
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const update = patch => {
    filterVersion.current++;
    setClaim(null);
    setNotice('');
    setFailure('');
    change(prev => ({ ...prev, page: 0, ...patch }));
  };
  const choose = group => update({ view: 'all', report: group });
  const grouped = report && report !== 'summary';
  const take = async row => {
    const version = filterVersion.current;
    const check = () => setClaim({ id: row.id, kind: row.kind, title: row.kind === 'renewal' ? row.customer : row.title, cycle: row.followUp?.cycle });
    setTaking(row.id);
    setNotice('');
    setFailure('');
    try {
      if (row.kind === 'renewal') await opsSaveFollowUp(row.accountId, {
        action: 'CLAIM', cycle: row.followUp.cycle, version: row.followUp.version,
      });
      else if (row.kind === 'demo') await opsSetDemoStatus(row.id, { assignedToUserId: me.user.id, reviewedAt: row.updatedAt });
      else await opsTicketChange(row.id, { assignedOperatorId: me.user.id, reviewedAt: row.updatedAt });
      countsChanged();
      if (version === filterVersion.current) check();
    } catch (e) {
      if (version !== filterVersion.current) return;
      if (!e.status || e.status === 408 || e.status === 409 || e.status >= 500) {
        check();
        if (row.kind === 'renewal' && e.status === 409) setFailure('This follow-up changed. Check the current owner and date before calling.');
      } else {
        setClaim(null);
        setFailure(errorWords(e, 'take this ' + row.kind));
      }
    } finally {
      setTaking('');
      reload();
    }
  };
  const origin = compact ? { from: 'account', account: accountId, ...(fromWork ? { via: 'my-work' } : {}) } : { from: 'my-work' };
  const open = row => {
    if (row.kind === 'renewal') {
      setFailure('');
      setNotice('');
      setClaim(null);
      setFollow(row);
    } else go(targets[row.kind], origin, row.id);
  };
  const finish = message => {
    setFollow(null);
    if (message) {
      setNotice(message);
    }
    reload();
  };
  const refresh = <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={reload}>
    <RefreshCw size={15} aria-hidden="true" /> Refresh
  </button>;
  const canReview = may(me.role, 'BILLING');
  return <section className="ops-work" aria-label={compact ? 'Customer work' : 'Work queue'}>
    {compact ? <div className="ops-section-head">
      <h2 className="ops-h2">Open work{data ? ' (' + data.total + ')' : ''}</h2>
      {refresh}
    </div> : <>
      <PageHead title="My work" actions={<>
        <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" aria-expanded={Boolean(report)}
          onClick={() => grouped ? choose(undefined) : update({ report: report ? undefined : 'summary' })}>
          {report ? 'Close report' : 'Workload report'}
        </button>
        {refresh}
      </>} />
      <div className="ops-task-tools">
        <label><Search size={17} aria-hidden="true" /><input className="ui-input" type="search" value={q} maxLength={100}
          aria-label="Search work" placeholder="Client, code or subject" title="Search by customer, reference or subject" onChange={e => update({ q: e.target.value })} /></label>
        <select className="ui-select" aria-label="Type of work" value={kind} onChange={e => update({ kind: e.target.value, view: 'all', report: report && 'summary' })}>
          <option value="all">All types</option>
          {Object.entries(kinds).filter(([key]) => (key !== 'approval' || canReview) && (key !== 'renewal' || canFollow)).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </div>
      {report && <Workload data={data} group={report} choose={choose} />}
      {!grouped && <div className="ops-work-filters" role="group" aria-label="Filter work">
        {Object.entries(viewsList).filter(([key]) => key !== 'handover' || view === key || data?.counts.handover != null).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={view === key} onClick={() => update({ view: key })}>
            {label} <span>{data?.counts[key] ?? '–'}</span>
          </button>)}
      </div>}
    </>}
    {view === 'handover' && data?.items.length > 0 && <p className="ws-notice">
      The previous owner can no longer handle this work. {me.role === 'READ_ONLY'
        ? 'Ask the team shown or an Ops owner to take over.'
        : 'Check the latest notes and dates with the team shown before taking over.'}
    </p>}
    <Err onRetry={claim ? undefined : reload}>{error}</Err>
    {claim && <div className="ws-notice ops-owner-check">
      <span role="status" tabIndex={-1} ref={status}>{ownershipMessage(claim, data, error)}</span>
      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={reload} disabled={!data && !error}>Check owner</button>
      {claim.kind !== 'renewal' && <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(claim)}>Open {claim.kind}</button>}
    </div>}
    <Err>{failure}</Err>
    {notice && <p role="status" className="ws-notice">{notice}</p>}
    {!data && !error && <Loading />}
    {data && (data.items.length ? <table className="ops-work-table">
      <caption className="sr-only">{compact ? 'Work for this account' : grouped ? <ReportLabel group={report} /> : viewsList[view]}</caption>
      <thead><tr><th scope="col">Work item</th><th scope="col">Owner</th><th scope="col">Timing · IST</th><th scope="col">Next action</th></tr></thead>
      <tbody>{data.items.map(row => <tr key={row.kind + row.id + (row.demoMinutes ? '-appointment' : '')}>
        <td>
          <div className="ops-work-tags"><span>{row.demoMinutes ? 'Scheduled demo' : row.kind === 'demo' && row.dueAt ? (row.accountId ? 'Account callback' : 'Follow-up') : kinds[row.kind]}</span>
            {row.followUp?.attention && <span className="ws-pill ws-pill--warn">Needs review</span>}
            {row.urgent && <span className="ws-pill ws-pill--danger">Urgent</span>}
            {row.checkState === 'FAILED' && <span className="ws-pill ws-pill--warn">Client check failed</span>}
            {row.checkState === 'PENDING' && <span className="ws-pill ws-pill--warn">{row.waiting ? 'Check requested' : 'Reply needed during check'}</span>}
            {row.waiting && !row.checkState && <span className="ws-pill ws-pill--warn">{row.ticketAction ? 'Client reply pending' : 'Waiting on client'}</span>}
            {row.amount != null && <strong>{inr(row.amount)}</strong>}
          </div>
          <button type="button" className="ws-name-link" onClick={() => open(row)}>{row.title}</button>
          {row.kind === 'invoice' && row.paymentStarted && <span className="ws-item-sub">{paymentCheck}</span>}
          {row.ticketAction && <span className="ws-item-sub">{ticketActions[row.ticketAction]}</span>}
          {!compact && (row.accountId ? <button type="button" className="ops-link ops-work-customer" onClick={() => go('customers', { from: 'my-work' }, row.accountId)}>
            {row.customer || 'Open account'}
          </button> : <span className="ws-item-sub">{row.customer}</span>)}
        </td>
        <td><span className="ops-work-mobile">Owner</span><div className="ops-work-owner">{row.needsHandover ? <>
            <strong>Needs handover</strong>
            <span className="ws-item-sub">{handoverTeam[row.kind]}</span>
            {row.owner && <span className="ws-item-sub">Previously {row.owner}</span>}
          </> : row.mine ? 'You' : row.unassigned ? 'Unassigned' : row.owner || (row.kind === 'invoice' || row.kind === 'approval' ? 'Billing team' : 'Staff')}
          {sameCallDay(row.trialContact) && !row.demoMinutes
            ? <div className="ws-item-sub"><strong>Trial and demo callbacks share this date. Agree who will call.</strong></div>
            : row.kind === 'demo' && trialNotice(row.trialContact)
              ? <div className="ws-item-sub"><strong>{trialNotice(row.trialContact)}</strong></div>
              : row.kind === 'renewal' && demoNotice(row.trialContact) && <div className="ws-item-sub">{demoNotice(row.trialContact)}</div>}
          <Ownership row={row} />
          {row.followUp && <div className="ws-item-sub">{row.followUp.contactAt ? 'Last contact ' + date.format(new Date(row.followUp.contactAt)) : 'No contact recorded'}</div>}
          </div>
        </td>
        <td><span className="ops-work-mobile">Timing · IST</span>
          <div>{row.timing === 'overdue' ? <strong className="ws-pill ws-pill--danger">Overdue</strong> : row.timing === 'today' ? 'Due today' : row.demoMinutes ? 'Booked' : row.dueAt ? 'Due' : 'Updated'}
            <span className="ws-item-sub">{date.format(new Date(row.dueAt || row.updatedAt))}{row.ticketAction && ' · ' + ticketClock(row.dueAt)}{row.kind === 'invoice' && row.dueAt && ' · ' + clock.format(new Date(row.dueAt))}</span>
            {row.demoMinutes && <span className="ws-item-sub">{clock.format(new Date(row.dueAt))} · {row.demoMinutes} min</span>}</div>
        </td>
        <td>
          {row.unassigned && !(claim && sameItem(row, claim)) && !row.needsHandover && !row.waiting && ((row.kind === 'ticket' && may(me.role, 'SUPPORT')) ||
            (row.kind === 'demo' && may(me.role, 'SALES', 'SUPPORT', 'BILLING')) || (row.kind === 'renewal' && canFollow)) ?
            <button type="button" className="ws-btn ws-btn--primary ws-btn--small" aria-label={row.kind === 'renewal' ? 'Take follow-up for ' + row.customer : 'Take ' + row.kind + ' ' + row.title} disabled={Boolean(taking)} onClick={() => take(row)}>
              {taking === row.id ? 'Taking…' : row.kind === 'renewal' ? 'Take follow-up' : 'Take ' + row.kind}
            </button> :
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(row)}>{nextStep(row, me.role)}</button>}
        </td>
      </tr>)}</tbody>
    </table> : <div className="ws-empty" role="status">{compact && !page ? 'No open work for this account.' : view === 'handover' && !page && !q && kind === 'all' ? 'No work needs a handover.' : 'No matching work.'}
      {!compact && (q || grouped || kind !== 'all' || view !== 'all' || page > 0) && <button type="button" className="ws-name-link" onClick={() => update({ q: '', view: 'all', kind: 'all', report: report && 'summary' })}>Clear filters</button>}
    </div>)}
    {data && <Pager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={page => update({ page })} />}
    {follow && canFollow && <QueueFollowUp row={follow} onClose={() => finish()} onDone={finish}
      openDemo={id => go('demos', origin, id)}
      openCustomer={id => go('customers', origin, id, 'subscription')}
      openInvoice={id => go('invoices', origin, id)} />}
  </section>;
}

export function MyWork(props) {
  return <WorkList key={JSON.stringify([props.accountId, props.me.user?.id])} {...props} />;
}
