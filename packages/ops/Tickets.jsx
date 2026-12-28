import { SupportDraft } from './SupportDraft';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from '@ui/components/ui/lineIcons';
import { confirmDialog } from '@ui/components/ui/notify';

import { PageHead, Panel, ago } from '../../apps/admin/src/screens/wsKit';
import { APP_NAMES, Err, Loading, Pager, ReasonDrawer, Tabs, appsText, countsChanged, day, may, when, errorWords, countLine } from './kit';
import TicketPlan from './TicketPlan';
import { ticketActions, ticketDeadline } from './ticketActions';
import { EngineeringReport } from './EngineeringReport';
import { ChooseCustomer } from './ChooseCustomer';
import { useTicketSend } from '@ui/components/ui/useTicketSend';
import { CallReplay } from './CallReplay';
import { ReaderReport } from '@ui/components/ui/SyncReceipt';
import { TicketScreenshot } from '@ui/components/ui/TicketScreenshot';
import { opsTicketScreenshot, opsOpenTicket, opsAccount, opsInvoices, opsTicket, opsReportTicket, opsTicketChange, opsTicketReply, opsTickets } from './api';
import { StatusPill } from './Customers';
import { customerStatus, paymentCaution, unpaidOf } from './customerStatus';
import { inr } from './money';
import { useQueueView } from './useQueue';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { SavedReplyPicker } from './SavedReplies';

/**
 * Customer tickets (operator console, Ops plan P1). Everyone on the console
 * reads them; Support answers, decides the priority and takes a ticket. A
 * reply goes to the customer by email and shows to them as "CLOR support";
 * an internal note is for CLOR only. The list puts the longest-waiting
 * active ticket first.
 */
const STATUS = {
  OPEN: ['Needs an answer', 'ws-pill--warn'],
  WAITING: ['Waiting on customer', 'ws-pill'],
  SOLVED: ['Solved', 'ws-pill--ok'],
  CLOSED: ['Closed', 'ws-pill--off'],
};
const PRIORITY = { NORMAL: ['Normal', 'ws-pill'], HIGH: ['High priority', 'ws-pill--warn'], URGENT: ['Urgent', 'ws-pill--danger'] };
/* In the list only a ticket still open wears a status tag, and only a raised priority wears one (DESIGN.md
   "Status tags"): solved, closed and normal are the expected states. The ticket page keeps its full pill. */
const isOpen = (t) => t.status === 'OPEN' || t.status === 'WAITING';
function statusLabel(t) {
  if (t.status === 'OPEN' && t.followUp && t.lastStaffAt &&
      (!t.lastCustomerAt || Date.parse(t.lastStaffAt) >= Date.parse(t.lastCustomerAt))) return 'With CLOR';
  return STATUS[t.status]?.[0] || t.status;
}
function RowStatus({ ticket }) {
  const { status } = ticket;
  const word = statusLabel(ticket);
  const pill = STATUS[status]?.[1] || '';
  return status === 'OPEN' || status === 'WAITING' ? <span className={`ws-pill ${pill}`}>{word}</span> : <span className="ws-item-sub">{word}</span>;
}
function RowPriority({ priority }) {
  const [word, pill] = PRIORITY[priority] || [priority, ''];
  return priority === 'HIGH' || priority === 'URGENT' ? <span className={`ws-pill ${pill}`}>{word}</span> : <span className="ws-item-sub">{word || 'Normal'}</span>;
}
const CATEGORY = { QUESTION: 'Question', PROBLEM: 'Problem', BILLING: 'Plan or billing', DATA: 'Data', OTHER: 'Other' };
const appName = (a) => (a === 'workspace' ? 'Admin center' : APP_NAMES[a] || a);
/* Keep the return page and filters when staff open a ticket. */
const PAGE = 50;

export function Tickets({ initialStatus = 'active', openTicket, newTicket, me, views }) {
  const [view, setView] = useQueueView(views, 'tickets', initialStatus, {
    status: ['active', 'all', 'attention', 'failed-checks', 'pending-checks', 'mine', 'OPEN', 'WAITING', 'SOLVED', 'CLOSED'].includes(initialStatus) ? initialStatus : 'active',
    q: '', page: 0,
  });
  const { status, q, page } = view;
  const setStatus = status => setView(v => ({ ...v, status, page: 0 }));
  const setQ = q => setView(v => ({ ...v, q, page: 0 }));
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const needle = q.trim();
  const query = JSON.stringify([status, needle, retry, page]);
  const pending = response?.query !== query;
  const d = pending ? null : response.data;
  const total = d?.total ?? d?.tickets.length ?? 0;
  const error = pending ? '' : response.error;

  useEffect(() => {
    let live = true;
    const params = status === 'mine' ? { status: 'active', mine: '1' } : status === 'attention' ? { status: 'active', attention: '1' } : { status };
    const timer = setTimeout(() => {
      opsTickets({ ...params, page, q: needle || undefined })
        .then((data) => {
          if (!live) return;
          setResponse({ query, data });
        })
        .catch((failure) => {
          if (live) setResponse({ query, error: errorWords(failure, 'load the tickets') });
        });
    }, needle ? 250 : 0);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [needle, status, page, query]);

  return (
    <div className="ws ops-ticket-list">
      <div className="ws-inner">
        <PageHead
          crumbs={['Customers and sales']}
          title="Tickets"
          description={status === 'failed-checks' ? 'Clients who tried the task and still need help. Investigate before asking them to check again.'
            : status === 'pending-checks' ? 'Read any new questions first. Keep the ticket open until the client confirms the result.'
            : status === 'all' ? 'All tickets, including solved and closed cases. Most recently updated first.' : 'Search within the selected list. Choose All statuses to include solved and closed tickets.'}
          actions={newTicket && may(me?.role, 'SUPPORT') ? <button type="button" className="ws-btn ws-btn--primary" onClick={newTicket}>New ticket</button> : null}
          counts={d && (needle || ['all', 'failed-checks', 'pending-checks'].includes(status)) ? `${total} matching ${total === 1 ? 'ticket' : 'tickets'}` : d ? countLine([[d.counts.open, (k) => `${k} with CLOR`], [d.counts.waiting, 'waiting on customers']], 'No open tickets') : null}
        />
        <div className="ops-list-panel">
          <div className="ops-ticket-toolbar">
            <Tabs
              label="Which tickets"
              value={status}
              onChange={setStatus}
              tabs={[
                ['active', 'Active'],
                ['all', 'All statuses'],
                ['attention', 'Urgent or unassigned'],
                ['failed-checks', 'Failed checks'],
                ['pending-checks', 'Checks requested'],
                ['OPEN', 'With CLOR'],
                ['WAITING', 'With customer'],
                ['mine', `Mine${d?.counts?.mine ? ` (${d.counts.mine})` : ''}`],
                ['SOLVED', 'Solved'],
                ['CLOSED', 'Closed'],
              ]}
            />
            <input className="ui-input" type="search" aria-label="Find a ticket" maxLength={120} placeholder="Number or subject" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Err onRetry={() => setRetry((attempt) => attempt + 1)}>{error}</Err>
          {pending ? (
            <Loading label="Loading tickets…" />
          ) : d && d.tickets.length === 0 ? (
            <div className="ws-empty">
              {needle ? (
                <>
                  <p>No tickets match your search.</p>
                  {status !== 'all' && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setStatus('all')}>Search all statuses</button>}
                  <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setQ('')}>Clear search</button>
                </>
              ) : (
                <p>{status === 'failed-checks' ? 'No open tickets with failed checks.' : status === 'pending-checks' ? 'No outstanding check requests.'
                  : status === 'active' ? 'No customer is waiting on CLOR.' : status === 'mine' ? 'You have no active tickets.' : status === 'SOLVED' ? 'No solved tickets yet.' : status === 'CLOSED' ? 'No closed tickets yet.' : 'No tickets here.'}</p>
              )}
            </div>
          ) : d ? (
            <div className="ws-table-wrap">
              <table className="ws-table ops-ticket-table" role="table">
                <caption className="sr-only">Tickets</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">Ticket</th>
                    <th scope="col" role="columnheader">Customer</th>
                    <th scope="col" role="columnheader">Status</th>
                    <th scope="col" role="columnheader">Priority</th>
                    <th scope="col" role="columnheader">Assigned to</th>
                    <th scope="col" role="columnheader" className="num">Last change</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {exceptionsFirst(d.tickets, isOpen).map((t) => (
                    <tr key={t.id} role="row" className="ops-ticket-row" onClick={() => openTicket(t.id)}>
                      <td role="cell" data-ticket-col="ticket">
                        <button
                          type="button" className="ws-link ops-ticket-open"
                          aria-describedby={`ops-ticket-code-${t.id}`}
                          onClick={(event) => { event.stopPropagation(); openTicket(t.id); }}
                        >
                          {t.subject}
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        <div className="ws-item-sub">
                          <span id={`ops-ticket-code-${t.id}`} className="ui-mono">{t.code}</span>
                          {[CATEGORY[t.category], t.app ? appName(t.app) : null].filter(Boolean).map((label) => <React.Fragment key={label}> · {label}</React.Fragment>)}
                        </div>
                      </td>
                      <td role="cell" data-ticket-col="customer">
                        <span className="ops-ticket-field-name" aria-hidden="true">Customer</span>
                        {t.account?.name || '—'}
                        {t.openedBy?.name ? <div className="ws-item-sub">{t.openedBy.name}</div> : null}
                      </td>
                      <td role="cell" data-ticket-col="status">
                        <span className="ops-ticket-field-name" aria-hidden="true">Status</span>
                        <RowStatus ticket={t} />
                        {t.followUp && <div className="ws-item-sub">{ticketActions[t.followUp.action]} · {ticketDeadline(t.followUp.dueAt)}</div>}
                        {t.checkState === 'FAILED' && <div className="ws-item-sub">Client check failed</div>}
                        {t.checkState === 'PENDING' && <div className="ws-item-sub">{t.status === 'OPEN' ? 'Reply needed during check' : 'Check requested'}</div>}
                      </td>
                      <td role="cell" data-ticket-col="priority">
                        <span className="ops-ticket-field-name" aria-hidden="true">Priority</span>
                        <RowPriority priority={t.priority} />
                      </td>
                      <td role="cell" data-ticket-col="assignee">
                        <span className="ops-ticket-field-name" aria-hidden="true">Assigned to</span>
                        {t.assignedTo ? (t.assignedTo.id === me?.user?.id ? 'You' : t.assignedTo.name) : <span className="ws-item-sub">Nobody yet</span>}
                      </td>
                      <td role="cell" data-ticket-col="updated" className="num">
                        <span className="ops-ticket-field-name" aria-hidden="true">Last change</span>
                        {ago(t.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d ? <Pager page={page} pages={Math.ceil((d.total ?? d.tickets.length) / (d.pageSize || PAGE))} onPage={page => setView(v => ({ ...v, page }))} /> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Who is asking, for the person answering: the account's plan, what it has
 * not paid and what else it is waiting on. Each part is fetched on its own
 * and a part that fails is left out, because the reply must never wait on it.
 */
function useCustomerContext(accountId, ticketId) {
  const [c, setC] = useState({});
  useEffect(() => {
    if (!accountId) return undefined;
    let live = true;
    const put = (k) => (v) => live && setC((cur) => ({ ...cur, [k]: v }));
    const quiet = () => {};
    opsAccount(accountId).then(put('account')).catch(quiet);
    opsInvoices({ accountId, status: 'ISSUED' }).then((r) => put('owed')(unpaidOf(r?.invoices, r?.balance))).catch(quiet);
    opsTickets({ accountId, status: 'active' }).then((r) => put('others')((r?.tickets || []).filter((x) => x.id !== ticketId).slice(0, 5))).catch(quiet);
    return () => {
      live = false;
    };
  }, [accountId, ticketId]);
  return [c, () => setC({})];
}

export function TicketPage(props) {
  const { id, me } = props;
  return <TicketConversation key={JSON.stringify([id, me?.user?.id, me?.role])} {...props} />;
}

const matchesTicket = (ticket, id, accountId) => ticket?.id === id && ticket.account?.id
  && (!accountId || ticket.account.id === accountId) && Array.isArray(ticket.messages) && Boolean(ticket.updatedAt);
const accessLost = 'Access to this ticket could not be confirmed. Check your staff account or ask an Ops owner.';

function TicketConversation({ id, back, backLabel = 'All tickets', openCustomer, openTicket, lookUp, me }) {
  const [t, setT] = useState(null);
  const [error, setError] = useState('');
  const replyEditor = useRef(null);
  const [reply, setReply] = useState('');
  const [privateNote, setPrivateNote] = useState('');
  const delivery = useTicketSend();
  const [askClientAt, setAskClientAt] = useState(null);
  const staffTask = t && isOpen(t) && !['PENDING', 'FAILED'].includes(t.checkState) &&
    ['CALL', 'CHECK_ENGINEERING'].includes(t.followUp?.action);
  const keepWithSupport = staffTask && askClientAt !== t.updatedAt;
  const [savedReplyId, setSavedReplyId] = useState('');
  const [internal, setInternal] = useState(false);
  const body = internal ? privateNote : reply;
  const setBody = internal ? setPrivateNote : setReply;
  const [working, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [reviewDraft, setReviewDraft] = useState(false);
  const busy = working || needsRefresh || reviewDraft || Boolean(delivery.retry);
  const [notice, setNotice] = useState('');
  const retryButton = React.useRef(null);
  const receipt = React.useRef(null);
  const retrying = React.useRef(false);
  React.useLayoutEffect(() => {
    if (working) return;
    const target = delivery.retry ? retryButton.current : retrying.current || notice ? receipt.current : null;
    retrying.current = Boolean(delivery.retry);
    // Saves can replace the focused control. Restore keyboard focus
    // only if the operator has not moved to another control during the save.
    if (document.activeElement === document.body) target?.focus();
  }, [delivery.retry, working, notice]);
  const canAct = may(me?.role, 'SUPPORT');

  const loadTicket = useCallback(() => {
    let live = true;
    opsTicket(id).then(ticket => {
      if (!live) return;
      if (!matchesTicket(ticket, id)) return setError(accessLost);
      setT(ticket);
      setError('');
    }).catch(e => { if (live) setError(errorWords(e, 'load the ticket')); });
    return () => { live = false; };
  }, [id]);
  useEffect(loadTicket, [loadTicket]);
  const [about, clearCustomer] = useCustomerContext(t?.account?.id, id);

  const forgetTicket = () => {
    clearCustomer();
    setT(null);
    setError(accessLost);
    setReply('');
    setPrivateNote('');
    setInternal(false);
    setAskClientAt(null);
    setSavedReplyId('');
    delivery.reset();
    setNeedsRefresh(false);
    setReviewDraft(false);
  };
  const run = async (fn, said, mode = 'change') => {
    const reading = mode === 'refresh';
    if (working || (!reading && (needsRefresh || reviewDraft || (delivery.retry && mode !== 'message')))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fn();
      const latest = r?.ticket ?? r;
      if (!matchesTicket(latest, id, t.account.id)) return forgetTicket();
      if (reading && latest.updatedAt !== t.updatedAt && !delivery.retry && (reply.trim() || privateNote.trim())) {
        setReviewDraft(true);
      }
      setNeedsRefresh(false);
      setT(latest);
      setError('');
      countsChanged();
      if (said) setNotice(typeof said === 'function' ? said(r) : said);
    } catch (e) {
      if ([401, 403, 404].includes(e.status)) return forgetTicket();
      if (reading || e.status === 409 || (mode !== 'message' && (!e.status || e.status === 408 || e.status >= 500))) {
        setNeedsRefresh(true);
        setError(reading ? 'We could not refresh this ticket. Check your connection and refresh again.'
          : e.status === 409 ? 'The ticket changed. Refresh the ticket before making changes.'
            : 'We could not confirm the change. Refresh the ticket before making changes.');
      } else setError(errorWords(e, 'save the change'));
    } finally {
      setBusy(false);
    }
  };
  const refresh = () => run(() => opsTicket(id), 'Showing the latest ticket.', 'refresh');
  const replyDue = t?.followUp?.action === 'REPLY';
  const checkingReply = t?.followUp?.action === 'CHECK_CLIENT';
  const send = (solve, requestCheck = false) =>
    run(async () => {
      const r = await delivery.send({
        body: body.trim(), internal, solve, reviewedAt: t.updatedAt,
        ...(keepWithSupport && !internal && !solve && !requestCheck && { keepWithSupport: true }), ...(requestCheck ? { requestCheck: true } : {}),
        ...(savedReplyId && !internal ? { savedReplyId } : {}),
      }, fields => opsTicketReply(id, fields));
      setBody('');
      setAskClientAt(null);
      if (!internal) setSavedReplyId('');
      return r;
    }, r => {
      if (internal) return r.replayed ? 'This private note was already saved. It stays visible only to staff.' : 'Note added. The customer does not see it.';
      if (r.replayed) return 'The reply was already saved. No second email was requested. Check the email log for delivery.';
      const deliveryNotice = r.told ? 'Reply saved. The email service accepted the message.' : 'Reply saved in Admin Centre. Email delivery is unconfirmed.';
      return replyDue && !solve && r.ticket?.followUp === null ? 'Reply task completed. ' + deliveryNotice : deliveryNotice;
    }, 'message');

  const pending = t?.followUp && ticketActions[t.followUp.action] + ' · ' + ticketDeadline(t.followUp.dueAt);
  const removal = pending ? 'This removes the scheduled task from My work. ' + pending : '';
  const sendAndSolve = async () => {
    if (pending && !await confirmDialog({
      title: 'Send reply and mark ' + t.code + ' solved?',
      message: removal + (replyDue ? '. To leave the ticket open, choose Send reply instead.' : '. To keep the task, choose Send reply instead.'),
      confirmLabel: 'Send and mark solved', cancelLabel: 'Keep editing',
    })) return;
    send(true);
  };
  const askForCheck = async () => {
    const approved = await confirmDialog({
      title: 'Send this check to ' + t.openedBy.name + '?',
      message: body.trim() + '\n\nThe customer will see these words and can confirm success or report a failure. Make sure the check cannot repeat a payment or create a duplicate.' +
        (replyDue ? '\n\nSending this check completes the reply task. ' + pending
          : checkingReply ? '\n\nA client reply or check result completes the reminder. A failed check keeps the ticket open.'
            : pending ? '\n\nIf the client confirms success, this task leaves My work. ' + pending : ''),
      confirmLabel: 'Send for checking', cancelLabel: 'Keep editing',
    });
    if (approved) send(false, true);
  };
  const prepare = (symptom, ready) => run(async () => {
    const { handover, handoverAt, expiresAt } = await opsReportTicket(id, { symptom, reviewedAt: t.updatedAt });
    const deadline = Date.parse(expiresAt);
    if (!handover || !Number.isFinite(Date.parse(handoverAt)) || !Number.isFinite(deadline)) {
      throw new Error('Check the ticket before preparing another report.');
    }
    return { ticket: { ...t, handoverAt, updatedAt: handoverAt }, handover, deadline };
  }, result => {
    ready({ code: result.handover, deadline: result.deadline, version: result.ticket.updatedAt });
    return '';
  });
  const readerPending = t?.readerReport && t.checkState !== 'PASSED';
  const checking = t?.checkState === 'PENDING' || t?.checkState === 'FAILED';

  /* Closing ends the conversation: the customer can no longer reply on it, so it asks first. */
  const changeStatus = async (next) => {
    if (next === t.status) return;
    if (next === 'CLOSED') {
      const ok = await confirmDialog({
        title: `Close ${t.code}?`,
        message: `${t.account.name}: “${t.subject}”. ${t.openedBy.name} can no longer reply on it, and you cannot send a reply on a closed ticket.` + (removal ? ' ' + removal : ''),
        confirmLabel: 'Close ticket',
        cancelLabel: 'Keep it open',
      });
      if (!ok) return;
    } else if (next === 'SOLVED' && pending && !await confirmDialog({
      title: 'Mark ' + t.code + ' solved?', message: removal,
      confirmLabel: 'Mark solved', cancelLabel: 'Keep it open',
    })) return;
    run(() => opsTicketChange(id, { status: next, reviewedAt: t.updatedAt }), `Status changed to ${STATUS[next]?.[0]?.toLowerCase() || next}.`);
  };

  if (!t) return <div className="ws"><div className="ws-inner">{error ? <Err onRetry={() => (setError(''), loadTicket())}>{error}</Err> : <Loading />}</div></div>;
  const mineNow = t.assignedTo?.id === me?.user?.id;
  const takeOver = Boolean(t.assignedTo && !mineNow);
  const changeOwner = async () => {
    if (takeOver && !await confirmDialog({
      title: 'Take over ' + t.code + '?',
      message: t.assignedTo.name + ' is listed as the owner. You will replace them and handle future replies.',
      confirmLabel: 'Take over',
    })) return;
    const change = { reviewedAt: t.updatedAt, assignedOperatorId: mineNow ? null : me.user.id, ...(takeOver ? { previousOwnerId: t.assignedTo.id } : {}) };
    run(() => opsTicketChange(id, change), mineNow ? 'You let it go.' : 'It is yours now.');
  };
  const acct = about.account?.account ? about.account : null;
  const sub = acct?.subscription;
  const planStatus = !acct ? null : acct.account.suspendedAt ? 'suspended' : sub ? customerStatus(sub.status, sub.trialEndsAt) : acct.account.legacyUnrestrictedAt ? 'legacy' : 'no-plan';

  return (
    <div className="ws ops-ticket-page">
      <div className="ws-inner">
        <PageHead
          crumbs={['Customers and sales', 'Tickets', t.code]}
          title={t.subject}
          description={`${CATEGORY[t.category]}${t.app ? ` · ${appName(t.app)}` : ''} · opened ${when(t.createdAt)}`}
          actions={
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ws-btn ws-btn--quiet" onClick={back}>{backLabel}</button>
              <button type="button" className="ws-btn ws-btn--quiet" disabled={working} onClick={refresh}>Refresh ticket</button>
            </div>
          }
        />
        {notice ? <p ref={receipt} role="status" tabIndex={-1} className="ws-notice">{notice}</p> : null}
        <Err>{error}</Err>
        <div className="ws-layout">
          <div className="ws-main">
            {t.checkState && !(isOpen(t) && t.checkState === 'PASSED') && <p className="ws-notice" role="status">{t.checkState === 'FAILED'
              ? 'The customer tried the task and it still fails. Investigate, then send a new check. This ticket stays open.'
              : t.checkState === 'PENDING' && t.status === 'OPEN' ? 'Read the latest message. Answer any questions before asking the customer to continue. The original check is still open.'
              : t.checkState === 'PENDING' ? 'Waiting for the customer to check the original task. You can still answer questions.'
              : 'The customer confirmed the task works.'}</p>}
            <ol className="ws-thread" aria-label="Conversation">
              {t.messages.map((m) => (
                <li key={m.id} className={`ws-msg${m.fromStaff ? ' ws-msg--staff' : ''}${m.internal ? ' ws-msg--note' : ''}`}>
                  <p className="ws-msg-head">
                    <strong>{m.author}</strong> <span>{m.internal ? 'internal note · ' : ''}{when(m.at)}</span>
                  </p>
                  <p className="ws-msg-body">{m.body}</p>
                </li>
              ))}
            </ol>
            {canAct && t.id === id && t.calls && <CallReplay key={t.id + t.calls} ticket={t} />}
            {canAct && t.id === id && t.hasScreenshot && <TicketScreenshot key={t.id} busy={busy} load={() => opsTicketScreenshot(t.id)} />}
            {canAct ? (
              <form className="ops-ticket-send grid gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy && !delivery.retry && body.trim() && (internal || t.status !== 'CLOSED')) send(false); }}>
                {reviewDraft && !needsRefresh && <div className="ws-notice grid gap-2">
                  <p role="status">The ticket changed while you were writing. Read the latest messages and check your drafts before continuing.</p>
                  <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={working}
                    onClick={() => setReviewDraft(false)}>I reviewed the conversation</button>
                </div>}
                {t.canDraft && t.id === id && t.status === 'OPEN' && !internal && !busy && !body &&
                  t.messages.filter(m => !m.internal).at(-1)?.fromStaff === false &&
                  <SupportDraft key={t.updatedAt} ticket={t} onUse={text => { setReply(text); setSavedReplyId(''); replyEditor.current?.focus(); }} />}
                {!internal && !busy ? (
                  <SavedReplyPicker
                    ticketId={id}
                    onPick={(r) => {
                      setBody(r.filled || r.body);
                      setSavedReplyId(r.id);
                    }}
                  />
                ) : null}
                <label className="grid">
                  <span>{internal ? 'Internal note (CLOR only)' : `Reply to ${t.openedBy.name}`}</span>
                  <textarea ref={replyEditor} disabled={working || Boolean(delivery.retry)} className="ui-input" rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={8000} />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={internal} disabled={working || Boolean(delivery.retry)} onChange={(e) => setInternal(e.target.checked)} />
                  <span>Internal note: the customer does not see it</span>
                </label>
                {replyDue && !delivery.retry && <p className="ws-card-blurb">{internal
                  ? 'A private note keeps the reply task scheduled.'
                  : 'Sending a reply completes the reply task for ' + (t.assignedTo?.name || 'Support') + ' due ' + ticketDeadline(t.followUp.dueAt) + '. The ticket stays open unless you mark it solved.'}</p>}
                {checkingReply && !internal && !delivery.retry && <p className="ws-card-blurb">
                  A client reply or check result completes this reminder. A failed check keeps the ticket open for Support.
                </p>}
                {staffTask && !internal && !delivery.retry && <div className="grid gap-1">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={keepWithSupport} disabled={busy}
                      onChange={e => setAskClientAt(e.target.checked ? null : t.updatedAt)} />
                    Keep the next step with Support
                  </label>
                  <p className="ws-card-blurb">{keepWithSupport
                    ? 'After Send reply, the client will see “With CLOR”. The staff task stays in My work.'
                    : 'After Send reply, the client will see “Waiting for you”. Use this when you need an answer. The staff task stays scheduled.'}</p>
                </div>}
                {delivery.retry ? <div key="retry" className="grid gap-2">
                  <p id="ticket-retry-help" className="ws-card-blurb">Retry the original action. If it was saved, the ticket will open without repeating it.</p>
                  <button ref={retryButton} aria-describedby="ticket-retry-help" type="button" className="ws-btn ws-btn--primary" disabled={working || needsRefresh}
                    onClick={() => send(delivery.retry.solve, delivery.retry.requestCheck)}>
                    {internal ? 'Retry private note' : delivery.retry.solve ? 'Retry reply and mark solved' : delivery.retry.requestCheck ? 'Retry request to check' : 'Retry same reply'}
                  </button>
                </div> : (
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" className="ws-btn ws-btn--primary" disabled={!body.trim() || busy || (t.status === 'CLOSED' && !internal)}>
                      {internal ? 'Add note' : 'Send reply'}
                    </button>
                    {!internal && isOpen(t) && t.checkState !== 'PENDING' && <button type="button" className="ws-btn ws-btn--quiet" disabled={!body.trim() || busy} onClick={askForCheck}>
                      Ask client to check
                    </button>}
                    {!internal && !checking && !readerPending ? (
                      <button type="button" className="ws-btn ws-btn--quiet" disabled={!body.trim() || busy || t.status === 'CLOSED'} onClick={sendAndSolve}>
                        Send and mark solved
                      </button>
                    ) : null}
                  </div>
                )}
              </form>
            ) : (
              <p className="ws-item-sub">Only Support staff answer tickets.</p>
            )}
          </div>
          <aside className="ws-side" aria-label="Ticket details">
            <Panel title="Ticket">
              <dl className="ws-rows">
                <div><dt>Status</dt><dd><span className={`ws-pill ${STATUS[t.status]?.[1] || ''}`}>{statusLabel(t)}</span></dd></div>
                <div><dt>Priority</dt><dd><span className={`ws-pill ${PRIORITY[t.priority]?.[1] || ''}`}>{PRIORITY[t.priority]?.[0]}</span></dd></div>
                <div><dt>Looked after by</dt><dd>{t.assignedTo ? (mineNow ? 'You' : t.assignedTo.name) : 'Nobody yet'}</dd></div>
                {t.billingInvoiceNumber ? <div><dt>Linked invoice</dt><dd className="ui-num">{t.billingInvoiceNumber}</dd></div> : null}
                {t.requestId ? <div><dt>Request ID</dt><dd className="ui-num">{t.requestId}</dd></div> : null}
              </dl>
              {t.requestId ? (
                <button type="button" className="ws-link" onClick={() => lookUp(t.requestId)}>Look up this request ID</button>
              ) : null}
              {canAct ? (
                <div className="grid gap-3" style={{ marginTop: 8 }}>
                  <div className="grid">
                    <label htmlFor="tk-priority" className="text-sm">Priority</label>
                    <select id="tk-priority" className="ui-select" value={t.priority} disabled={busy} onChange={(e) => run(() => opsTicketChange(id, { priority: e.target.value, reviewedAt: t.updatedAt }), 'Priority changed.')}>
                      {Object.entries(PRIORITY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </div>
                  <div className="grid">
                    <label htmlFor="tk-status" className="text-sm">Status</label>
                    <select id="tk-status" className="ui-select" value={t.status} disabled={busy} onChange={(e) => changeStatus(e.target.value)}>
                      {Object.entries(STATUS).filter(([k]) => (!readerPending || k === 'OPEN' || k === 'WAITING') && (!checking || k === 'OPEN' || (t.checkState === 'PENDING' && k === 'WAITING'))).map(([k, [l]]) => <option key={k} value={k}>{k === 'OPEN' ? 'With CLOR' : l}</option>)}
                    </select>
                  </div>
                  {(mineNow || ['OPEN', 'WAITING'].includes(t.status)) && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || Boolean(mineNow && t.followUp)} onClick={changeOwner}>
                    {mineNow ? 'Let it go' : takeOver ? 'Take over' : 'Take it'}
                  </button>}
                </div>
              ) : null}
              {isOpen(t) && <TicketPlan key={t.id + t.updatedAt} ticket={t} me={me} canAct={canAct} busy={busy} refreshing={working} run={run} />}
            </Panel>
            {canAct && t.readerReport && <Panel title="Reader report at opening">
              <ReaderReport report={t.readerReport} />
              {readerPending && <p className="ws-card-blurb">Only the client can confirm recovery. {checking ? 'Keep this ticket open until they confirm.' : 'Use Ask client to check when the records are ready.'}</p>}
              <p className="ws-card-blurb">Check this company in Connections. Ask the attendance administrator to match the reader log to the register before closing. Keep reader details out of Engineering reports.</p>
            </Panel>}
            {canAct && isOpen(t) && <EngineeringReport ticket={t} app={appName(t.app)} busy={busy} prepare={prepare} />}
            {/\b(accountants?|auditors?|outside access|ca firm|ca access)\b/i.test(t.subject) && (
              <Panel title="Accountant access">
                <details className="ops-accountant-help text-sm">
                  <summary className="cursor-pointer py-3 font-medium">Guide the client</summary>
                  <ol className="list-decimal pl-5 space-y-2">
                    <li>Ask the client administrator to open Admin Centre → Users &amp; access → Outside access → Accountants. Check the company and branch.</li>
                    <li>For a new accountant, use their verified CLOR email. Choose apps, set an end date, then use Review role. Tell them which company to open. No email is sent.</li>
                    <li>Check the end time in India. Changing an expired date can restore access. Paused also needs Resume. Ended needs a new grant and a check of previous roles.</li>
                    <li>Leave changes to the client. Never ask for passwords or use CLOR support access for an accountant. Ask them to confirm the intended app works before closing.</li>
                  </ol>
                </details>
              </Panel>
            )}
            {/\b(company roles?|change role|save role|role change|branch roles?|lost permissions?|wrong role|member roles?)\b/i.test(t.subject) && (
              <Panel title="Company role change">
                <details className="ops-role-help text-sm">
                  <summary className="cursor-pointer py-3 font-medium">Check a saved role</summary>
                  <ol className="list-decimal pl-5 space-y-2">
                    <li>Confirm the task, company and branch. Ask the client administrator to open Admin Centre → Members and choose the person.</li>
                    <li>After an interrupted save, use Check latest role or reopen the member. Avoid repeating the change.</li>
                    <li>Change role → Review role shows gains and losses. Saving replaces all direct company roles. A profile or branch role can still give access.</li>
                    <li>Leave approval to the client. Never ask for codes or recommend administrator access as a shortcut. Confirm the original task before closing.</li>
                  </ol>
                </details>
              </Panel>
            )}
            <Panel title="Customer">
              <dl className="ws-rows">
                <div><dt>Account</dt><dd>{t.account.name}</dd></div>
                <div><dt>Asked by</dt><dd>{t.openedBy.name}</dd></div>
                {t.openedBy.email ? <div><dt>Email</dt><dd style={{ overflowWrap: 'anywhere' }}>{t.openedBy.email}</dd></div> : null}
                {t.openedBy.phone ? <div><dt>Phone</dt><dd className="ui-num">{t.openedBy.phone}</dd></div> : null}
                {acct ? (
                  <>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <StatusPill status={planStatus} />
                        {sub?.status === 'trialing' && sub.trialEndsAt ? <div className="ws-item-sub tabular-nums">trial {planStatus === 'overdue' ? 'ended' : 'ends'} {day(sub.trialEndsAt)}</div> : null}
                      </dd>
                    </div>
                    {sub?.deal?.planName ? <div><dt>Plan</dt><dd>{sub.deal.planName}</dd></div> : null}
                    <div><dt>Apps on</dt><dd>{sub ? appsText(sub.apps) : acct.account.legacyUnrestrictedAt ? 'Every app (older account)' : 'None'}</dd></div>
                    <div><dt>Users</dt><dd className="ui-num">{acct.members.length}</dd></div>
                    <div><dt>Companies</dt><dd className="ui-num">{acct.companies.length}</dd></div>
                  </>
                ) : null}
                {about.owed?.count ? (
                  <div>
                    <dt>Unpaid</dt>
                    <dd className="ui-num">
                      {inr(about.owed.amount)}
                      <div className="ws-item-sub">{about.owed.count} {about.owed.count === 1 ? 'invoice' : 'invoices'}{about.owed.overdue ? `, ${about.owed.overdue} overdue` : ''}</div>
                    </dd>
                  </div>
                ) : null}
              </dl>
              {paymentCaution(about.owed) && <p className="ws-notice" role="status">{paymentCaution(about.owed)}</p>}
              {about.others?.length ? (
                <div className="grid gap-1" style={{ marginTop: 8 }}>
                  <h3 id="tk-others" className="text-sm font-semibold">Other open tickets</h3>
                  <ul className="grid gap-1" aria-labelledby="tk-others">
                    {about.others.map((x) => (
                      <li key={x.id}>
                        <button type="button" className="ws-link" style={{ textAlign: 'left' }} onClick={() => openTicket?.(x.id)}>
                          <span className="ui-num">{x.code}</span> {x.subject}
                        </button>
                        <div className="ws-item-sub">{statusLabel(x)}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <button type="button" className="ws-link" style={{ marginTop: 8 }} onClick={() => openCustomer(t.account.id)}>Open account</button>
            </Panel>
          </aside>
        </div>
      </div>
    </div>
  );
}

export function NewOpsTicket({ accountId, go }) {
  const [account, setAccount] = useState(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!accountId) return undefined;
    let live = true;
    opsAccount(accountId).then((reply) => { if (live) setAccount(reply.account ?? reply); })
      .catch((failure) => { if (live) setError(errorWords(failure, 'load the customer')); });
    return () => { live = false; };
  }, [accountId]);
  const canSave = subject.trim().length >= 4 && body.trim().length > 0;
  async function save() {
    const ticket = await opsOpenTicket({ id: confirm, accountId, subject, body, priority });
    countsChanged();
    go('tickets', {}, ticket.id);
  }

  return <>
    <PageHead title="New support ticket" description="Open a ticket for a customer account."
      actions={<button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('tickets')}>All tickets</button>} />
    <Err>{error}</Err>
    {!accountId ? <ChooseCustomer onSelect={(id) => go('tickets', { account: id }, 'new')} /> : null}
    {accountId && !account && !error ? <Loading /> : null}
    {account ? <Panel title={account.title || account.name}>
      <p className="ws-card-blurb">The customer’s account owner can see the subject and message in the Admin Centre.</p>
      <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); setConfirm(crypto.randomUUID()); }}>
        <label>Subject<input className="ui-input block" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={160} required /></label>
        <label>Message<textarea className="ui-input block" rows={5} value={body} onChange={(event) => setBody(event.target.value)} maxLength={8000} required /></label>
        <label>Priority<select className="ui-select block" value={priority} onChange={(event) => setPriority(event.target.value)}>
          {Object.entries(PRIORITY).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <div className="flex gap-2">
          <button type="submit" className="ws-btn ws-btn--primary" disabled={!canSave}>Review ticket</button>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('tickets', {}, 'new')}>Choose another customer</button>
        </div>
      </form>
    </Panel> : null}
    <ReasonDrawer open={Boolean(confirm)} title="Open this customer ticket?"
      what={subject} confirmLabel="Open ticket" reasonOptional onConfirm={save} onClose={() => setConfirm('')} />
  </>;
}
