import React, { useCallback, useEffect, useState } from 'react';
import { Pagination } from '@ui/components/list/ListPageParts';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowLeft, ArrowRight, ExternalLink, Plus, Send } from '@ui/components/ui/lineIcons';

import { confirmDialog } from '@ui/components/ui/notify';
import { closeTicketPrompt, useTicketSend } from '@ui/components/ui/useTicketSend';
import { ReaderReport } from '@ui/components/ui/SyncReceipt';
import { TicketScreenshot } from '@ui/components/ui/TicketScreenshot';
import ScreenshotPicker from './ScreenshotPicker';
import { getTicketScreenshot, removeTicketScreenshot, getTicket, listTickets, openTicket, replyTicket, ticketSharing, ticketCheck, ticketSolved } from '@platform/admin/account';
import { apiFetch, lastErrorRef } from '@platform/http';
import { hasApp, requestOpenHelp } from '@platform/context';
import { Avatar, LoadError, Loading, PageHead, WsDrawer, ago, askDiscard } from './wsKit';
import './workspace.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { STATUS_URL } from '../../../../packages/shell/AskSupport';

/* This page's colour icon, the one its menu item wears. */
const PAGE_ICON = emoji('red-question-mark');
const EMPTY_ICON = emoji('speech-balloon');

/**
 * Workspace → Help and support (Ops plan P1, customer tickets).
 *
 * Ask CLOR for help and follow the answer here. Everyone sees the tickets
 * they opened; the account's owners and administrators see every ticket the
 * account opened. CLOR answers from its own console and the person who asked
 * gets an email; replies show as "CLOR support".
 */

const STATUS = {
  OPEN: { label: 'With CLOR', pill: 'ws-pill ws-pill--warn', tone: 'info' },
  WAITING: { label: 'Waiting for you', pill: 'ws-pill ws-pill--warn', tone: 'warn' },
  SOLVED: { label: 'Solved', pill: 'ws-pill ws-pill--ok', tone: 'ok' },
  CLOSED: { label: 'Closed', pill: 'ws-pill ws-pill--off', tone: 'off' },
};
const CATEGORY = [
  ['QUESTION', 'A question', 'How to do something'],
  ['PROBLEM', 'Something is not working', 'An error, a wrong figure, a page that will not load'],
  ['BILLING', 'Plan or billing', 'Your plan, an invoice, a payment'],
  ['DATA', 'My data', 'Importing, exporting, or a correction you cannot make yourself'],
  ['OTHER', 'Something else', ''],
];
const APP = [
  ['', 'Not about one app'],
  ['accounting', 'Books'],
  ['people', 'People'],
  ['attendance', 'Attendance'],
  ['payroll', 'Payroll'],
  ['workspace', 'Admin center'],
];
const APP_NAME = Object.fromEntries(APP.filter(([k]) => k));
const SHOW = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'waiting', label: 'Needs your reply' },
  { key: 'done', label: 'Resolved' },
];

const emptyTicket = { subject: '', body: '', category: 'QUESTION', app: '', requestId: '', urgent: false, engineeringConsent: false };

const ticketFromUrl = () => {
  try {
    return new URLSearchParams(window.location.search).get('ticket');
  } catch {
    return null;
  }
};

function PaymentQuestion({ invoiceId, onOpen, onPrepare }) {
  const [question, setQuestion] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    apiFetch('/support/payment-ticket/' + encodeURIComponent(invoiceId), { skipWarehouseHeader: true })
      .then(inv => {
        if (!cancelled) setQuestion(inv?.id === invoiceId && inv.number ? inv : { unavailable: true });
      })
      .catch(err => { if (!cancelled) setQuestion({ unavailable: [403, 404].includes(err.status) }); });
    return () => { cancelled = true; };
  }, [invoiceId, attempt]);
  if (!question) return <p role="status">Checking for a payment ticket…</p>;
  if (question.unavailable) return <p role="alert">We could not open this invoice. Ask the account owner to check Billing before paying again.</p>;
  if (!question.number) return <LoadError onRetry={() => { setQuestion(null); setAttempt(n => n + 1); }}>We could not check for a payment ticket. Check again before paying or sending another request.</LoadError>;
  const { number, ticket: existing } = question;
  const subject = 'Check payment for invoice ' + number;
  return <section className="ws-section grid gap-2" aria-label="Payment question">
    <h2 className="ws-h2">{subject}</h2>
    {existing ? <>
      <p>{existing.status === 'SOLVED' ? 'This payment question was marked solved. Read the answer or reply to reopen it.' : 'There is already a ticket for this payment. Check the latest reply or add a message there.'}</p>
      <button type="button" className="ws-btn ws-btn--primary justify-self-start" onClick={() => onOpen(existing.id)}>Open ticket {existing.code}</button>
    </> : <>
      <p>Review the invoice number and message before sending. Leave out card details, bank statements and sign-in codes.</p>
      <button type="button" className="ws-btn ws-btn--primary justify-self-start" onClick={() => onPrepare({
        subject, category: 'BILLING', billingInvoiceId: invoiceId, invoiceNumber: number,
        body: 'Please check the payment for invoice ' + number + ' and confirm the balance before I pay again.',
      })}>Prepare billing ticket</button>
    </>}
  </section>;
}

export default function Support({ params }) {
  const [openId, setOpenId] = useState(() => params?.ticket || ticketFromUrl());
  const [asking, setAsking] = useState(false);
  const [callback, setCallback] = useState(params?.billingCallback === true);
  const [renewalPrice, setRenewalPrice] = useState(params?.renewalPrice === true && !callback);
  const [filters, setFilters] = useState(() => ({
    view: params?.waiting ? 'waiting' : 'all', q: callback ? 'callback' : renewalPrice ? 'renewal' : '', page: 0, pageSize: 25,
  }));
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [unsent, setUnsent] = useState('');
  const heading = React.useRef(null);
  const retryButton = React.useRef(null);
  const moveFocus = React.useRef(false);
  const { view: show, q: query, page, pageSize } = filters;
  const needle = query.trim();
  const change = (patch, focusResults = false) => {
    moveFocus.current = focusResults;
    setFilters(old => ({ ...old, page: 0, ...patch }));
  };
  const move = patch => change(patch, true);
  const retry = () => setAttempt(n => n + 1);
  const current = result?.filters === filters && result?.attempt === attempt;
  const error = current ? result.error : '';
  const data = current ? result.data : null;

  useEffect(() => {
    if (openId) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      listTickets({ ...filters, q: filters.q.trim() }).then(response => {
        if (!live) return;
        const last = Math.max(0, Math.ceil(response.total / filters.pageSize) - 1);
        if (filters.page > last) {
          setFilters({ ...filters, page: last });
          return;
        }
        setResult({ filters, attempt, data: response });
      }).catch(e => {
        if (!live) return;
        const denied = [401, 403, 404].includes(e.status);
        setResult(previous => ({
          filters, attempt, error: errorWords(e, 'load your tickets'),
          data: !denied && previous?.filters === filters ? previous.data : null,
        }));
      });
    }, filters.q.trim() ? 220 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [openId, filters, attempt]);
  React.useLayoutEffect(() => {
    if (openId || !current || !moveFocus.current) return;
    moveFocus.current = false;
    const target = error ? retryButton.current : heading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'center' });
  }, [openId, current, error]);

  if (openId) return <TicketView key={openId} id={openId} unsent={unsent} onBack={denied => {
    if (denied) setResult(null);
    moveFocus.current = true;
    setUnsent('');
    setOpenId(null);
    retry();
  }} />;

  const shown = data?.tickets;
  const whole = data?.wholeAccount;
  const numbers = data?.counts;
  const waiting = numbers?.WAITING ?? 0;
  const open = (numbers?.OPEN ?? 0) + waiting;
  const done = (numbers?.SOLVED ?? 0) + (numbers?.CLOSED ?? 0);
  const totals = { all: open + done, open, waiting, done };
  const counts = numbers && !needle ? [
    { label: totals.all === 1 ? 'ticket' : 'tickets', value: totals.all },
    { label: 'open', value: open },
  ] : [];
  const byStatus = Object.keys(STATUS).map(k => ({ k, n: numbers?.[k] })).filter(x => x.n);
  const pageCount = Math.ceil((data?.total || 0) / pageSize);

  return (
    <div className="ws ws-support-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Home', 'Support']}
          icon={PAGE_ICON}
          title="Support"
          counts={counts}
          actions={
            <>
              <a className="ws-btn ws-btn--quiet" href={STATUS_URL} target="_blank" rel="noopener">
                Service status <ExternalLink size={14} aria-hidden="true" />
              </a>
              <button type="button" className="ws-btn ws-btn--primary" onClick={() => setAsking(true)}>
                <Plus size={16} aria-hidden="true" /> New ticket
              </button>
            </>
          }
        />

        {renewalPrice && <section className="ws-support-notice grid gap-2">
          <h2 className="ws-h2">Check a renewal price</h2>
          <p>Look for an existing request below. Reply on the same ticket if you already asked. Otherwise, prepare a question for Billing and review it before sending.</p>
          <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={!data || Boolean(error)}
            onClick={() => setAsking({ category: 'BILLING', subject: 'Confirm my renewal price',
              body: 'Please confirm the regular price after my offer ends, the renewal date and any add-ons and GST. Reply here. Please leave my plan and contact choices unchanged.' })}>
            Prepare price question
          </button>
        </section>}
        {callback && <section className="ws-support-notice grid gap-2">
          <h2 className="ws-h2">Ask about a billing callback</h2>
          <p>Check the tickets below first. If you already asked, reply on the same ticket. Otherwise, add a preferred day, time and time zone. Wait for Support to confirm. This request leaves regular follow-ups stopped.</p>
          <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={!data || Boolean(error)}
            onClick={() => setAsking({ category: 'BILLING', subject: 'Request a billing callback',
              body: 'Please arrange one call about my trial or renewal. Confirm the time here. Leave regular follow-ups stopped. Keep my plan and email choices unchanged.' })}>
            Prepare callback request
          </button>
        </section>}
        {typeof params?.payment?.invoiceId === 'string' &&
          <PaymentQuestion key={params.payment.invoiceId} invoiceId={params.payment.invoiceId} onOpen={setOpenId} onPrepare={setAsking} />}
        {waiting && !needle && !error && show === 'all' ? (
          <p role="status" className="ws-support-notice">
            CLOR replied to {waiting === 1 ? 'one ticket' : `${waiting} tickets`} and is waiting for you.{' '}
            <button type="button" className="ws-row-link" onClick={() => move({ view: 'waiting' })}>See replies</button>
          </p>
        ) : null}
        <div className="ws-activity-layout">
          <div className="ws-activity-main">
            <div className="flex flex-wrap items-center gap-2">
              <label className="ws-search ws-ticket-search"><span className="sr-only">Search tickets</span>
                <input type="search" className="ui-input" placeholder="Number or subject" maxLength={160}
                  value={query} onChange={event => change({ q: event.target.value })} />
              </label>
              {query && <button type="button" className="ws-row-link" onClick={() => move({ q: '' })}>Clear search</button>}
            </div>
            <div className="ws-support-filters" role="group" aria-label="Show tickets">
              {SHOW.map((s) => (
                <button key={s.key} type="button" aria-pressed={show === s.key} className="ui-chip" onClick={() => change({ view: s.key })}>
                  {s.label}
                  {totals[s.key] ? <span className="ws-support-filter-count">{totals[s.key]}</span> : null}
                </button>
              ))}
            </div>
            {error && <LoadError retryRef={retryButton} onRetry={() => {
              moveFocus.current = true;
              retry();
            }}>{error}{data ? ' Showing the last loaded tickets.' : ''}</LoadError>}
            {!current && <Loading shape="rows" rows={3} label="Loading your tickets…" />}
            <p ref={heading} tabIndex={-1} aria-live="polite" className="ws-ticket-range ws-card-blurb">
              {data && <>{whole ? 'Account tickets' : 'Tickets you opened'} · {data.total} {data.total === 1 ? 'result' : 'results'}
                {pageCount > 1 && ` · Page ${page + 1} of ${pageCount}`}</>}
            </p>
            {shown && !shown.length ? (
              <div className="ws-inbox-empty">
                <EMPTY_ICON size={28} aria-hidden="true" />
                <div>
                  <p className="ws-inbox-empty-title">{needle ? 'No tickets match your search.' : show !== 'all' ? 'No tickets here.' : 'No tickets yet.'}</p>
                  {show !== 'all' && totals.all ? <button type="button" className="ws-row-link" onClick={() => move({ view: 'all' })}>
                    Check all statuses ({totals.all})
                  </button> : <p className="ws-card-blurb">{needle ? 'Check the ticket number and account, or try another subject.' : 'Ask a question and CLOR answers here and by email.'}</p>}
                </div>
              </div>
            ) : shown && (
              <div className="ws-table-wrap">
                <table className="ws-table ws-sec-table ws-activity-table ws-ticket-table" role="table">
                  <caption className="sr-only">Tickets</caption>
                  <colgroup>
                    <col className="ws-ticket-subject" />
                    <col className="ws-ticket-person" />
                    <col className="ws-ticket-status" />
                    <col className="ws-ticket-updated" />
                    <col className="ws-ticket-action" />
                  </colgroup>
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col" className="ws-ticket-subject">Ticket</th>
                      <th role="columnheader" scope="col" className="ws-ticket-person">{whole ? 'Opened by' : 'App'}</th>
                      <th role="columnheader" scope="col" className="ws-mid">Status</th>
                      <th role="columnheader" scope="col" className="ws-mid">Updated</th>
                      <th role="columnheader" scope="col"><span className="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {shown.map((t) => (
                      <tr key={t.id} role="row">
                        <td className="ws-ticket-subject" role="cell">
                          <strong>{t.subject}</strong>
                          <div className="ws-card-blurb">
                            <span className="ui-num">{t.code}</span>
                            {t.app && whole ? ` · ${APP_NAME[t.app]}` : ''}
                            {t.checkState === 'FAILED' && ' · With Support again'}
                            {t.checkState === 'PENDING' && (t.status === 'OPEN' ? ' · With Support' : ' · Check requested')}
                          </div>
                        </td>
                        <td className="ws-ticket-person" role="cell">
                          {whole ? (
                            t.openedBy ? <span className="ws-sec-who"><Avatar name={t.openedBy} /><span>{t.openedBy}</span></span> : '—'
                          ) : (t.app ? APP_NAME[t.app] : 'Not about one app')}
                        </td>
                        <td className="ws-mid ws-ticket-status" role="cell"><span className="ws-state" data-tone={STATUS[t.status]?.tone}>{STATUS[t.status]?.label || t.status}</span></td>
                        <td className="ws-mid ws-sec-when ws-ticket-updated" role="cell">{ago(t.updatedAt)}</td>
                        <td className="num ws-ticket-action" role="cell">
                          <button type="button" className="ws-row-link" onClick={() => setOpenId(t.id)} aria-label={`Open ${t.code} ${t.subject}`}>
                            Open <ArrowRight size={14} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data && !error && (pageCount > 1 || pageSize !== 25) && <Pagination
              className="ws-ticket-pages" total={data.total} page={page + 1} perPage={pageSize} pageCount={pageCount}
              onPage={target => move({ page: target - 1 })} onPerPage={size => move({ pageSize: size })} noun="tickets" />}
          </div>

          <aside className="ws-activity-side" aria-label="Support summary">
            {byStatus.length ? <section className="ws-activity-box">
              <h2 className="ws-h2">{needle ? 'Matches by status' : 'Tickets by status'}</h2>
              <ul className="ws-activity-bars ws-activity-bars--wide" aria-label="By status">
                  {byStatus.map((x) => (
                    <li key={x.k} data-tone={x.k === 'WAITING' ? 'danger' : x.k === 'SOLVED' ? 'ok' : undefined}>
                      <span className="ws-activity-bar-label">{STATUS[x.k].label}</span>
                      <span className="ws-activity-bar"><span style={{ width: `${Math.max(6, Math.round((x.n / totals.all) * 100))}%` }} /></span>
                      <span className="ws-activity-bar-n ui-num">{x.n}</span>
                    </li>
                  ))}
              </ul>
            </section> : null}
            <section className="ws-activity-box">
              <h2 className="ws-h2">Help centre</h2>
              <button type="button" className="ws-row-link" onClick={() => requestOpenHelp('welcome')}>
                Open the help centre <ArrowRight size={14} aria-hidden="true" />
              </button>
            </section>
          </aside>
        </div>
      </div>
      <NewTicket key={asking?.subject || 'new'} draft={asking?.subject ? asking : null} open={Boolean(asking)} onClose={() => setAsking(false)} onOpened={(t, message = '') => { setCallback(false); setRenewalPrice(false); setAsking(false); setUnsent(message); setOpenId(t.id); }} />
    </div>
  );
}

function NewTicket({ open, onClose, onOpened, draft }) {
  const delivery = useTicketSend();
  const [existing, setExisting] = useState(null);
  const reviewButton = React.useRef(null);
  React.useLayoutEffect(() => {
    if (existing) reviewButton.current?.focus();
  }, [existing]);
  const [form, setForm] = useState(() => {
    const { invoiceNumber: _number, ...fields } = draft || {};
    return { ...emptyTicket, ...fields };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attendanceInsidePeople = hasApp('people');
  const canChooseAttendance = attendanceInsidePeople || hasApp('attendance');
  const lastCode = open ? lastErrorRef() : null;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setScreenshot = screenshot => setForm(f => ({ ...f, screenshot }));
  /* Why Send is off, said beside it. */
  const sendRule = form.subject.trim().length < 4 ? 'Write a subject of at least 4 characters.' : form.body.trim().length < 10 ? 'Say what happened in at least 10 characters.' :
    form.screenshot?.loading ? 'Wait for the preview.' :
    form.screenshot?.photo && !form.screenshot.allow ? 'Confirm sharing or remove the screenshot.' : '';
  const valid = !sendRule;
  /* Typed into the form: closing it asks before the words are lost. */
  const dirty = !busy && Boolean(form.screenshot || form.subject.trim() || form.body.trim() || form.requestId.trim() || form.urgent || form.engineeringConsent || form.app || form.category !== 'QUESTION');

  const send = async (e) => {
    e.preventDefault();
    if (!valid || busy || existing) return;
    setBusy(true);
    setError('');
    try {
      const t = await delivery.send({ ...form, screenshot: form.screenshot?.allow ? form.screenshot : undefined, app: form.app || null, requestId: form.requestId.trim() || null }, openTicket);
      setForm(emptyTicket);
      onOpened(t);
    } catch (err) {
      if (form.billingInvoiceId && err.code === 'PAYMENT_TICKET_EXISTS' && err.data?.ticket?.id) {
        setExisting(err.data.ticket);
      } else {
        setError(errorWords(err, 'send the ticket'));
      }
    } finally {
      setBusy(false);
    }
  };

  function discardTicket() {
    delivery.reset();
    setForm(emptyTicket);
    setError('');
    onClose();
  }

  return (
    <WsDrawer
      open={open}
      onClose={discardTicket}
      busy={busy}
      dirty={dirty}
      discardPrompt={delivery.retry ? closeTicketPrompt : undefined}
      widthClass="w-[min(36rem,100vw)]"
      title="New ticket"
      description="CLOR support answers by email, usually within one working day."
      footer={
        <div className="ws flex flex-wrap justify-end gap-2">
          {delivery.retry && <p className="w-full ui-caption" id="ws-ticket-confirm">Retry here to check if the ticket was saved. After closing, check Support before starting again.</p>}
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await (delivery.retry ? confirmDialog(closeTicketPrompt) : askDiscard(dirty))) discardTicket(); }}>Cancel</button>
          <button type="submit" form="ws-ticket" className="ws-btn ws-btn--primary" disabled={!valid || busy || Boolean(existing)} aria-describedby={delivery.retry ? 'ws-ticket-confirm' : sendRule ? 'ws-ticket-rule' : undefined}>
            <Send size={16} aria-hidden="true" /> {busy ? 'Sending…' : delivery.retry ? 'Retry same ticket' : 'Send to CLOR'}
          </button>
        </div>
      }
    >
      <form id="ws-ticket" aria-label="Ticket details" tabIndex={delivery.retry || existing ? 0 : undefined} className="ws-support-ticket-form" onSubmit={send}>
        {error ? <LoadError>{error}</LoadError> : null}
        {draft?.invoiceNumber && <p>Billing question for invoice <strong>{draft.invoiceNumber}</strong>. You can edit the subject and message.</p>}
        {existing && <div role="alert" className="grid gap-2">
          <p>Ticket {existing.code} already covers this invoice. No second ticket was sent. Open it to check the conversation. Only new message text carries over as a draft.</p>
          <button type="button" ref={reviewButton} className="ws-btn ws-btn--primary justify-self-start" onClick={() => onOpened(existing, form.body)}>Review ticket {existing.code}</button>
        </div>}
        <fieldset disabled={busy || Boolean(delivery.retry) || Boolean(existing)} className="ws-ticket-fields min-w-0">
          {!form.billingInvoiceId && <>
            <div className="grid">
              <label htmlFor="ws-ticket-category" className="text-sm">What is it?</label>
              <select id="ws-ticket-category" className="ui-select" value={form.category} onChange={set('category')} aria-describedby="ws-ticket-category-help">
                {CATEGORY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <span id="ws-ticket-category-help" className="ui-caption">{CATEGORY.find(([k]) => k === form.category)?.[2]}</span>
            </div>
            <div className="grid">
              <label htmlFor="ws-ticket-app" className="text-sm">Which app</label>
              <select id="ws-ticket-app" className="ui-select" value={form.app} onChange={set('app')}>
                {APP.filter(([k]) => k !== 'attendance' || canChooseAttendance).map(([k, l]) => <option key={k || 'none'} value={k}>{k === 'attendance' && attendanceInsidePeople ? 'Attendance in People' : l}</option>)}
              </select>
            </div>
          </>}
          <label className="grid">
            <span>Subject</span>
            <input className="ui-input" value={form.subject} onChange={set('subject')} maxLength={160} placeholder="Payslips show the wrong month" required />
          </label>
          <label className="grid">
            <span>What happened</span>
            <textarea className="ui-input" rows={6} value={form.body} onChange={set('body')} maxLength={8000} placeholder="What you did, what you expected, and what you saw instead." required />
          </label>
          {open && <ScreenshotPicker value={form.screenshot} onChange={setScreenshot} busy={busy} />}
          <div className="grid">
            <label htmlFor="ws-ticket-code" className="text-sm">Error code (if you saw one)</label>
            <input id="ws-ticket-code" className="ui-input" value={form.requestId} onChange={set('requestId')} maxLength={80} spellCheck={false} aria-describedby="ws-ticket-code-help" />
            <span id="ws-ticket-code-help" className="ui-caption">
              It is under the error message. It lets CLOR find exactly what went wrong.
              {lastCode && !form.requestId ? (
                <>
                  {' '}
                  <button type="button" className="ws-link" onClick={() => setForm((f) => ({ ...f, requestId: lastCode }))}>
                    Use the code from the last error here
                  </button>
                </>
              ) : null}
            </span>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.urgent} onChange={set('urgent')} />
            <span>Urgent: work has stopped</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={form.engineeringConsent} onChange={set('engineeringConsent')} />
            <span>Allow Support to share a limited report with CLOR Engineering (optional)
              <span className="block ui-caption">Includes the ticket number, app, time, problem type and any error code you enter. Your messages stay in Support. This gives nobody access to your account.</span>
            </span>
          </label>
        </fieldset>
        {sendRule ? <p id="ws-ticket-rule" className="ui-caption">{sendRule}</p> : null}
      </form>
    </WsDrawer>
  );
}

function checkedTicket(ticket, id) {
  if (ticket?.id !== id || !Array.isArray(ticket.messages) || !ticket.updatedAt) {
    throw Object.assign(new Error('Ticket unavailable'), { status: 404 });
  }
  return ticket;
}

function TicketView({ id, onBack, unsent }) {
  const delivery = useTicketSend();
  const [receipt, setReceipt] = useState('');
  const [reviewSolve, setReviewSolve] = useState(false);
  const solveButton = React.useRef(null);
  const keepButton = React.useRef(null);
  const restoreSolve = React.useRef(false);
  useEffect(() => {
    if (reviewSolve) keepButton.current?.focus();
    else if (restoreSolve.current) solveButton.current?.focus();
    restoreSolve.current = false;
  }, [reviewSolve]);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [reviewDraft, setReviewDraft] = useState(false);
  const [t, setT] = useState(null);
  const [error, setError] = useState('');
  const [editedReply, setReply] = useState(null);
  const repeated = editedReply === null && unsent && t?.messages.some(m => !m.fromStaff && m.body.trim() === unsent.trim());
  const reply = editedReply ?? (repeated ? '' : unsent);
  /* What is out: 'reply' or 'solved', so each button says its own verb while it waits. */
  const [busy, setBusy] = useState('');
  /* A ticket that did not load: kept apart from an action's error, which leaves the ticket on screen. */
  const [loadError, setLoadError] = useState('');
  const [denied, setDenied] = useState(false);

  const loadTicket = useCallback(() => {
    getTicket(id).then(ticket => { setT(checkedTicket(ticket, id)); setDenied(false); setLoadError(''); }).catch(e => {
      if ([401, 403, 404].includes(e.status)) setDenied(true);
      setLoadError(e.status === 404 ? 'This ticket is not yours to see, or no longer exists.' : errorWords(e, 'load the ticket'));
    });
  }, [id]);
  useEffect(loadTicket, [loadTicket]);

  /* `what` is the action in words, for the error: marking a ticket solved is not sending a reply. */
  const act = async (key, fn, what) => {
    if (busy || (key !== 'refresh' && (needsRefresh || reviewDraft))) return;
    setBusy(key);
    setReceipt('');
    setError('');
    try {
      const latest = checkedTicket(await fn(), id);
      if (key === 'refresh' && latest.updatedAt !== t.updatedAt && !delivery.retry && reply?.trim()) {
        setReviewDraft(true);
      }
      setReviewSolve(false);
      setNeedsRefresh(false);
      if (latest.canConfirm === false && delivery.retry?.result) {
        delivery.reset();
        setReceipt('The earlier result may have been saved. Check the ticket history in the reporting company before trying again.');
        setReply('');
      }
      setT(latest);
      if (key === 'reply') setReceipt(latest.replayed ? 'Your reply was already saved. Nothing was sent again.' : 'Your reply was saved.');
      else if (key === 'check' && latest.replayed) setReceipt('Your earlier result was already saved. Read the latest update before doing anything else.');
      if (key === 'reply' || key === 'check') setReply('');
    } catch (e) {
      if ([401, 403, 404].includes(e.status)) {
        setT(null);
        setReply('');
        delivery.reset();
        setReviewSolve(false);
        setReviewDraft(false);
        setNeedsRefresh(false);
        setDenied(true);
        setLoadError('Access to this ticket could not be confirmed. Check your account or ask your administrator.');
      } else if (key === 'solved') {
        setReviewSolve(false);
        setNeedsRefresh(true);
        setError(e.status === 409 ? 'The ticket changed. Refresh the ticket and review the latest update before marking it solved.'
          : 'We could not confirm whether this ticket was solved. Refresh the ticket to check its status before trying again.');
      } else if (e.status === 409 || key === 'refresh') {
        setReviewSolve(false);
        setNeedsRefresh(true);
        setError(key === 'refresh' ? 'We could not refresh this ticket. Check your connection and refresh again.'
          : 'The ticket changed. Refresh the ticket before sending a reply or confirming a result.');
      } else setError(errorWords(e, what));
    } finally {
      setBusy('');
    }
  };

  const closed = t?.status === 'CLOSED';
  const canConfirm = t?.canConfirm !== false;
  const checking = canConfirm && (t?.checkState === 'PENDING' || t?.checkState === 'FAILED');
  const retryResult = delivery.retry?.result;
  const report = result => act('check', () => delivery.send({
    reviewedAt: t.updatedAt, result, note: reply.trim() || undefined,
  }, fields => ticketCheck(t.id, fields)), 'record the check');

  async function backToTickets() {
    if (!busy && await (delivery.retry ? confirmDialog(closeTicketPrompt) : askDiscard(Boolean(reply.trim())))) onBack(denied);
  }

  return (
    <div className="ws ws-support-page ws-support-ticket">
      <div className="ws-inner ws-board">
        <header className="ws-head">
          <div style={{ minWidth: 0 }}>
            <button type="button" className="ws-row-link ws-support-back" onClick={backToTickets} disabled={Boolean(busy)}>
              <ArrowLeft size={16} aria-hidden="true" /> Back to tickets
            </button>
            <h1 className="ws-title">{t?.subject || 'Ticket'}</h1>
            {t ? (
              <p className="ws-lede">
                <span className={STATUS[t.status]?.pill}>{STATUS[t.status]?.label}</span>{' '}
                {[t.code, t.app ? APP_NAME[t.app] : null, `opened by ${t.openedBy} ${ago(t.createdAt)}`, t.requestId ? `error code ${t.requestId}` : null].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {t && <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)} onClick={() => act('refresh', () => getTicket(id), 'refresh this ticket')}>{busy === 'refresh' ? 'Refreshing…' : 'Refresh ticket'}</button>}
            {t && canConfirm && !delivery.retry && !checking && (t.status === 'OPEN' || t.status === 'WAITING') ? (
              reviewSolve ? <div className="grid gap-2" role="group" aria-label="Mark this ticket solved?">
                {t.readerReport && <p>Confirm only after a fresh punch appears once and the full register matches the reader log, including any rejected lines.</p>}
                <p>Keep this ticket open if you still expect a call or other help. Marking it solved ends any planned follow-up on this ticket.</p>
                <div className="flex flex-wrap gap-2">
                  <button ref={keepButton} type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)}
                    onClick={() => { restoreSolve.current = true; setReviewSolve(false); }}>Keep open</button>
                  <Button plain className="ws-btn ws-btn--quiet" loading={busy === 'solved'} disabled={Boolean(busy)}
                    onClick={() => act('solved', () => ticketSolved(t.id, t.updatedAt), 'mark the ticket solved')}>Mark solved</Button>
                </div>
              </div> : <button ref={solveButton} type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy) || needsRefresh || reviewDraft}
                onClick={() => setReviewSolve(true)}>It is solved</button>
            ) : null}
          </div>
        </header>

        {error && retryResult ? <p role="alert" className="ws-support-notice">{error}</p>
          : error ? <LoadError onRetry={() => act('refresh', () => getTicket(id), 'refresh this ticket')}>{error}</LoadError> : null}
        {loadError ? <LoadError onRetry={() => { setLoadError(''); loadTicket(); }}>{loadError}</LoadError> : null}
        {!t && !loadError ? <Loading shape="card" label="Loading the ticket…" /> : null}

        {reviewDraft && !needsRefresh && <div className="ws-support-notice grid gap-2">
          <p role="status">The ticket changed while you were writing. Read the latest messages and check your draft before continuing.</p>
          <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={Boolean(busy)}
            onClick={() => setReviewDraft(false)}>I reviewed the conversation</button>
        </div>}
        {repeated && <p role="status" className="ws-support-notice">This message is already in the conversation. You don’t need to send it again.</p>}
        {!denied && unsent && editedReply === null && reply && (
          <div role="status" className="ws-support-notice">
            <p>Your message is still a draft. Check the conversation before sending a reply.</p>
            {(!t || closed) && <p>{reply}</p>}
          </div>
        )}
        {t ? (
          <>
            {t.readerReport && <details className="ws-support-notice">
              <summary>Reader details shared when you opened this ticket</summary>
              <ReaderReport report={t.readerReport} />
              <p>Check Integrations for the latest figures. Compare the register with the original log before confirming recovery.</p>
            </details>}
            <ol className="ws-thread" aria-label="Conversation">
              {t.messages.map((m) => (
                <li key={m.id} className={`ws-msg${m.fromStaff ? ' ws-msg--staff' : ''}`}>
                  <p className="ws-msg-head">
                    <strong>{m.author}</strong> <span>{ago(m.at)}</span>
                  </p>
                  <p className="ws-msg-body">{m.body}</p>
                </li>
              ))}
            </ol>
            {t.hasScreenshot && t.id === id && <TicketScreenshot key={t.id} busy={Boolean(busy)} load={() => getTicketScreenshot(t.id)}
              remove={() => act('remove', async () => {
                await removeTicketScreenshot(t.id);
                return { ...t, hasScreenshot: false };
              }, 'remove the screenshot')} />}
            {(!closed && t.status !== 'SOLVED' || t.engineeringConsentAt) && <details className="my-3 text-sm">
              <summary className="cursor-pointer font-semibold">Engineering reports · {t.engineeringConsentAt ? 'Allowed' : 'Off'}</summary>
              <p className="my-2">Support can share the ticket number, app, report time, problem type and any error code with CLOR Engineering. Your messages stay in Support. This gives nobody access to your account.</p>
              {t.engineeringConsentAt && <p className="my-2">Stopping future reports leaves existing reports in place. A code already prepared can be used for up to 10 minutes.</p>}
              <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)}
                onClick={() => act('sharing', () => ticketSharing(t.id, { allow: !t.engineeringConsentAt, reviewedAt: t.updatedAt }), 'change report sharing')}>
                {t.engineeringConsentAt ? 'Stop future reports' : 'Allow limited reports'}
              </button>
            </details>}
            {t.status === 'SOLVED' && t.checkState === 'PASSED' && <p role="status" className="ws-notice">You confirmed the task works. This ticket is solved.</p>}
            {!canConfirm && (t.status === 'OPEN' || t.status === 'WAITING') &&
              <p role="status" className="ws-support-notice">You can reply here. To confirm the result, switch to the company that reported the issue and reopen this ticket. If you still cannot confirm it, ask that company’s administrator.</p>}
            {canConfirm && t.status === 'OPEN' && !checking && t.messages.at(-1)?.fromStaff &&
              <p className="ws-support-notice">CLOR has the next step. You can reply here if anything changes.</p>}
            {receipt && <p role="status" className="ws-support-notice">{receipt}</p>}
            {retryResult ? (
              <div className="ws-support-reply grid gap-3">
                <h2 className="ws-h2">Check your answer · {retryResult === 'PASSED' ? 'It works now' : 'Still not working'}</h2>
                {delivery.retry.note && <p className="ws-msg-body">{delivery.retry.note}</p>}
                <p id="ws-result-help">Retrying checks your original answer and saves it if the request is unchanged. It won’t answer a newer request. Don’t repeat a payment or create another record.</p>
                <div><button type="button" className="ws-btn ws-btn--primary" aria-describedby="ws-result-help"
                  disabled={Boolean(busy) || needsRefresh} onClick={() => report(retryResult)}>{busy === 'check' ? 'Checking…' : 'Retry same result'}</button></div>
              </div>
            ) : closed && !delivery.retry ? (
              <p className="ws-support-notice">This ticket is closed. If you need more help, open a new ticket and mention {t.code}.</p>
            ) : (
              <form
                className="ws-support-reply"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!needsRefresh && !reviewDraft && reply.trim()) act('reply', () => delivery.send({ body: reply.trim(), reviewedAt: t.updatedAt },
                    ({ body, ...stamp }) => replyTicket(t.id, body, stamp)), 'send the reply');
                }}
              >
                {delivery.retry && <p className="ui-caption">Retry here to check if your reply was saved. If you leave this page, read the latest messages before replying again.</p>}
                {checking && !delivery.retry && <div className="grid gap-1">
                  <h2 className="ws-h2">{t.checkState === 'FAILED' ? 'With Support again' : 'Check the original task'}</h2>
                  <p role="status">{t.checkState === 'FAILED'
                    ? 'We recorded the failure. Your ticket stays open with the same number. You can add details below.'
                    : 'Read the latest reply and check the result. Avoid repeating a payment or creating a record twice. If you’re unsure, send a question instead.'}</p>
                  {t.checkState === 'PENDING' && t.status === 'OPEN' && <p>Support has the next step. If you asked a question, wait for their reply before confirming.</p>}
                  {t.readerReport && <p>Check that a fresh punch appears once and the full register matches the original log. If any entry is missing, tell Support.</p>}
                  <p className="ws-card-blurb">Your answer includes any text below. Confirming success marks the ticket solved.</p>
                </div>}
                <div className="grid">
                  <label htmlFor="ws-support-reply">{t.status === 'SOLVED' ? 'Still not right? Reply and the ticket opens again' : 'Reply'}</label>
                  <textarea disabled={Boolean(busy) || Boolean(delivery.retry)} id="ws-support-reply" className="ui-input" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={8000} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {checking && !delivery.retry && <>
                    <button type="button" className="ws-btn ws-btn--primary" disabled={Boolean(busy) || needsRefresh || reviewDraft} onClick={() => report('PASSED')}>It works now</button>
                    {t.checkState === 'PENDING' && <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy) || needsRefresh || reviewDraft} onClick={() => report('FAILED')}>Still not working</button>}
                  </>}
                  <button type="submit" className={checking ? 'ws-btn ws-btn--quiet' : 'ws-btn ws-btn--primary'} disabled={!reply.trim() || Boolean(busy) || needsRefresh || reviewDraft}>
                    <Send size={16} aria-hidden="true" /> {busy === 'reply' ? 'Sending…' : delivery.retry ? 'Retry same reply' : 'Send reply'}
                  </button>
                </div>
              </form>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
