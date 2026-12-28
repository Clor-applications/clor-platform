import { demoRead } from './demoRead';
import ClientSetup from './ClientSetup';
import { accessApps, appList } from './quoteApps';
import { SavedQuote, LinkTrial } from './SavedQuote';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Err, Loading, countsChanged, errorWords } from './kit';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { dateChoices, dateFilters, emptyList, hiddenColumns, savedFilters } from './demoView';
import { trialNotice, callbackAdvice } from './trialContact';
import { DemoViewControls } from './DemoViewControls';
import { FilteredExport } from './FilteredExport';
import { opsDemoViews, opsExportDemos } from './api';
import { LeadEntry } from './LeadEntry';
import { ArrowLeft } from '@ui/components/ui/lineIcons';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import { GST_STATE_BY_CODE } from '@ui/utils/gst';
import { PageHead, Panel, WsDrawer, ago } from '../../apps/admin/src/screens/wsKit';
import { opsCreateDemoAccount, opsDemoRequest, opsDemoRequests, opsDemoTeam, opsEndExplore, opsResendExplore, opsRecordDemoCallback, opsSetDemoStatus } from './api';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/**
 * Demo requests from clor.in/demo and leads entered by staff (server: routes/demoRequests.ts). The team
 * calls, holds the demo, then makes the account from here: Create account
 * makes the owner and company with the chosen apps on a trial and emails the
 * owner a link to set their password. A second click returns the same account.
 *
 * A pipeline (platform audit, 11 Nov 2026): each lead has someone on the team
 * who looks after it and a date to call next; Mine, Due and overdue calls and
 * Nobody's yet find them, and Source says where the visitor came from.
 */
const DEMO_STATUS = { NEW: 'New', CONTACTED: 'Contacted', DEMO_DONE: 'Demo done', ACCOUNT_CREATED: 'Account created', NOT_A_FIT: 'Not a fit' };
const SETTABLE = ['NEW', 'CONTACTED', 'DEMO_DONE', 'NOT_A_FIT'];
/* clor.in's names and order. */
const APPS = [
  ['accounting', 'Books'],
  ['payroll', 'Payroll'],
  ['people', 'People'],
  ['attendance', 'Attendance'],
];
const appName = (code) => APPS.find(([k]) => k === code)?.[1] || code;
const appsText = (codes = []) => APPS.filter(([k]) => codes.includes(k)).map(([, n]) => n).join(', ') || '—';
const SIZE = { '1-10': '1–10', '11-20': '11–20', '21-50': '21–50', '51-200': '51–200', '200+': '200+' };
const STATES = [...new Set(Object.values(GST_STATE_BY_CODE))].filter((s) => !/\(Old\)/.test(s)).sort((a, b) => a.localeCompare(b));
/* +919845012345 as people read it: +91 98450 12345. */
const phone = (p) => (/^\+91\d{10}$/.test(p || '') ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p);
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const may = (role, ...roles) => role === 'SUPER_ADMIN' || roles.includes(role);

/* What the team did, in a line each. */
const HISTORY = { DEMO_QUOTE_SAVED: 'Quote saved', SUBSCRIPTION_DEAL_SET: 'Subscription started', DEMO_TRIAL_LINKED: 'Trial linked', DEMO_ACCOUNT_CREATED: 'Account created', EXPLORE_RESENT: 'Explore link sent again', EXPLORE_ENDED: 'Explore access ended', DEMO_REQUEST_ASSIGNED: 'Given to someone', DEMO_REQUEST_FOLLOW_UP: 'Follow-up date set' };
const VIEWS = [
  ['all', 'Everyone’s'],
  ['mine', 'Mine'],
  ['due', 'Due and overdue calls'],
  ['mineOverdue', 'My overdue follow-ups'],
  ['minePast', 'My demos awaiting an outcome'],
  ['scheduled', 'Scheduled demos'],
  ['unassigned', 'Nobody’s yet'],
];
/* A follow-up date as the day in India, and whether it is today or earlier. */
const istDay = (d) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10);
const istInput = d => d ? new Date(Date.parse(d) + 330 * 60_000).toISOString().slice(0, 16) : '';
const appointmentTime = d => new Date(d).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
}) + ' IST';
const todayInIndia = () => istDay(Date.now());
function callTiming(date) {
  const target = istDay(date);
  const today = todayInIndia();
  if (target < today) return 'Overdue';
  if (target === today) return 'Due today';
  return 'Next call';
}
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

const demoQuery = view => ({ status: view.status, ...dateFilters(view), ...(view.view !== 'all' ? { view: view.view } : {}), ...(view.source ? { source: view.source } : {}) });
const demoColumns = hidden => [
  ['Received (IST)', r => istDay(r.createdAt), 'date'],
  ['Name', 'name'], ['Email or phone', r => r.contact ?? (r.email || r.phone)], ['Company', 'company'], ['City', 'city'], ['Source', 'source'],
  ['Apps', r => appsText(r.apps), 'apps'], ['Size', r => SIZE[r.companySize] || r.companySize, 'size'],
  ['Users', 'users', 'users'], ['Looked after by', r => r.assignedToName || 'Nobody yet', 'owner'],
  ['Demo (IST)', r => r.demoAt && istInput(r.demoAt).replace('T', ' ')], ['Minutes', 'demoMinutes'],
  ['Follow up (IST)', r => r.followUpAt && istDay(r.followUpAt)], ['Status', r => DEMO_STATUS[r.status] || r.status],
  ['Trial follow-up (IST)', r => trialNotice(r.trialContact)],
].filter(([, , key]) => !hidden.includes(key));

function DemoExport({ data, view, hidden, refresh }) {
  if (!data.requests.length) return null;
  const review = data.exportReview;
  const valid = (item, count) => !!item?.version && Number.isInteger(item.stopped) && item.stopped >= 0 && item.stopped <= count;
  if (!valid(review?.page, data.requests.length) || (data.total <= 5000 && !valid(review?.all, data.total))) {
    return <span role="status">Refresh the list before exporting. If this persists, ask Support to check the update.</span>;
  }
  return <FilteredExport data={data} visible={data.requests} refresh={refresh} allowPage
    fileName="clor-demo-requests" subject={data.total === 1 ? 'demo request' : 'demo requests'} columns={demoColumns(hidden)}
    description="Includes contact details. Private notes and hidden columns stay out."
    scopeNote={scope => {
      const count = review[scope].stopped;
      return count ? <><strong>{count} {count === 1 ? 'client declined' : 'clients declined'} trial follow-ups.</strong> Skip trial calls for those clients. Only return a call they specifically requested.</>
        : 'Check the latest request and trial contact choice before calling.';
    }}
    load={scope => opsExportDemos({ ...demoQuery(view), expected: data.total, hidden, scope,
      ...(scope === 'page' && { page: data.page }), reviewedVersion: review[scope].version })} />;
}

export function DemoPill({ status }) {
  const tone = status === 'ACCOUNT_CREATED' ? 'ws-pill ws-pill--ok' : status === 'NEW' ? 'ws-pill ws-pill--warn' : status === 'NOT_A_FIT' ? 'ws-pill ws-pill--off' : 'ws-pill';
  return <span className={tone}>{DEMO_STATUS[status] || status}</span>;
}

/* ------------------------------------------------------------------ list */
export function DemoRequests(props) {
  if (!props.onFilters || !may(props.role, 'SALES', 'SUPPORT', 'BILLING')) return <DemoList {...props} />;
  return <PersonalDemoList key={props.role} {...props} />;
}

function PersonalDemoList(props) {
  const [preferences, setPreferences] = useState(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const reload = () => { setPreferences(null); setFailure(''); setAttempt(n => n + 1); };
  useEffect(() => {
    let live = true;
    demoRead(opsDemoViews()).then(result => {
      if (live) setPreferences(result);
    }).catch(e => { if (live) setFailure(errorWords(e, 'load your saved demo views')); });
    return () => { live = false; };
  }, [attempt]);
  const explicit = Object.keys(props.initial || {}).length > 0;
  const pinned = preferences?.settings.views.find(item => item.id === preferences.settings.pinned);
  if (!preferences && !failure) return <Loading label="Loading your demo views…" />;
  if (failure && !explicit) return <>
    <PageHead crumbs={['Customers and sales']} title="Demo requests" />
    <Err onRetry={reload}>{failure} We could not check your default view.</Err>
    <button type="button" className="ws-link" onClick={() => props.onFilters({ view: 'all' })}>Show all demo requests</button>
  </>;
  return <>
    {failure && <Err onRetry={reload}>{failure} Saved views are unavailable. Using the filters in this link.</Err>}
    <DemoList {...props} initial={pinned && !explicit ? savedFilters(pinned) : props.initial}
      preferences={preferences} update={setPreferences} reload={reload} />
  </>;
}

function DemoList({ openRequest, role, initial = {}, onFilters, preferences, update, reload }) {
  const [entryDay, setEntryDay] = useState('');
  const canAdd = may(role, 'SALES', 'SUPPORT', 'BILLING');
  const [local, setLocal] = useState(emptyList);
  const controlled = Boolean(onFilters);
  const view = React.useMemo(() => controlled ? {
    status: Object.hasOwn(DEMO_STATUS, initial.status) ? initial.status : 'all',
    page: /^\d+$/.test(initial.page) && Number(initial.page) <= 10000 ? Number(initial.page) : 0,
    view: VIEWS.some(([key]) => key === initial.view) ? initial.view : 'all',
    source: (initial.source || '').slice(0, 60),
    ...dateFilters({ dateBy: initial.dateBy, from: initial.from, to: initial.to }),
    ...(initial.hide ? { hide: hiddenColumns(initial.hide).join(',') } : {}),
  } : local, [initial.status, initial.page, initial.view, initial.source, initial.hide, initial.from, initial.to, initial.dateBy, local, controlled]);
  const hidden = hiddenColumns(view.hide);
  const summary = [VIEWS.find(([key]) => key === view.view)?.[1], DEMO_STATUS[view.status] || 'Every status', view.source || 'Every source'].join(' · ');
  const setView = (change) => {
    const next = change(view);
    if (!onFilters) return setLocal(next);
    // An explicit all view bypasses the operator’s pinned filters, including after refresh.
    onFilters({ ...next, status: next.status === 'all' ? '' : next.status });
  };
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const error = failure?.view === view ? failure.message : '';
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    /* Only the filters in use go on the address. */
    demoRead(opsDemoRequests({ ...demoQuery(view), page: view.page }))
      .then((r) => live && (setData({ ...r, filter: view }), setFailure(null)))
      .catch((e) => live && setFailure({ view, message: errorWords(e, 'load the demo requests') }));
    return () => {
      live = false;
    };
  }, [view, tick]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const ready = data?.filter === view && !error;
  const refresh = () => { setData(null); setTick(n => n + 1); };
  const waiting = data?.counts?.NEW || 0;
  return (
    <>
      <PageHead crumbs={['Customers and sales']} title="Demo requests" counts={ready && view.status === 'all' && view.view === 'all' && !view.source && !view.dateBy ? (waiting ? `${waiting} new` : 'None new') : null}
        actions={canAdd && <button type="button" className="ws-btn ws-btn--primary" onClick={() => setEntryDay(istDay(Date.now()))}>Find or add a lead</button>} />
      {canAdd && entryDay && <LeadEntry onClose={() => setEntryDay('')} products={APPS} statuses={DEMO_STATUS}
        today={entryDay} openRequest={id => { setEntryDay(''); openRequest(id); }} />}
      <div className="flex flex-wrap gap-2 items-center ops-lead-filters">
        <select className="ui-select" style={{ width: 'auto' }} aria-label="Whose" value={view.view} onChange={(e) => setView((v) => ({ ...v, view: e.target.value, page: 0 }))}>
          {VIEWS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
              {k !== 'all' && ready && data.views?.[k] ? ` (${data.views[k]})` : ''}
            </option>
          ))}
        </select>
        <select className="ui-select" style={{ width: 'auto' }} aria-label="Status" value={view.status} onChange={(e) => setView((v) => ({ ...v, status: e.target.value, page: 0 }))}>
          <option value="all">Every status</option>
          {Object.entries(DEMO_STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
              {ready && data.counts?.[k] ? ` (${data.counts[k]})` : ''}
            </option>
          ))}
        </select>
        {view.source || data?.sources?.length ? (
          <select className="ui-select" style={{ width: 'auto' }} aria-label="Source" value={view.source} onChange={(e) => setView((v) => ({ ...v, source: e.target.value, page: 0 }))}>
            <option value="">Every source</option>
            {view.source && !data?.sources?.some(x => x.source === view.source) && <option value={view.source}>{view.source}</option>}
            {(data?.sources || []).map((x) => (
              <option key={x.source} value={x.source}>{x.source}{ready ? ` (${x.count})` : ''}</option>
            ))}
          </select>
        ) : null}
        <DemoViewControls current={view} preferences={preferences} apply={next => setView(() => next)} update={update} reload={reload} summary={summary} />
      </div>
      <div className="ops-lead-summary">
        <div>
          {ready && <p role="status"><strong>{data.total} {data.total === 1 ? 'request' : 'requests'}</strong>
            {data.checkedAt && <span className="ws-item-sub"> · Checked {appointmentTime(data.checkedAt)}</span>}</p>}
          {view.dateBy && <p>{dateChoices[view.dateBy]} · {view.from && day(view.from)}{view.from && view.to ? ' – ' : view.from ? ' onwards' : 'Through '}{view.to && day(view.to)} IST</p>}
          {view.view === 'mineOverdue' && <p>Open calls assigned to you, due before today in India. Oldest first.</p>}
          {view.view === 'minePast' && <p>Your scheduled start time has passed. Check the outcome before marking a demo held.</p>}
        </div>
        {ready && <div className="flex flex-wrap gap-3 items-center">
          <button type="button" className="ws-link" onClick={refresh}>Refresh list</button>
          {canAdd && <DemoExport data={data} view={view} hidden={hidden} refresh={refresh} />}
        </div>}
      </div>
      <Err onRetry={() => { setFailure(null); setTick((n) => n + 1); }}>{error}</Err>
      {!ready ? (
        error ? null : <Loading />
      ) : data.requests.length === 0 ? (
        <div className="ws-empty">
          <p>
            {view.page > 0 ? 'No requests on this page. Go back to the previous page.' :
              view.view === 'mineOverdue' ? 'No overdue follow-ups match these filters.' :
              view.view === 'minePast' ? 'No past demo starts match these filters.' :
              view.dateBy ? 'No requests match these dates. Change the dates or clear the filters.' :
              view.view === 'scheduled' ? 'No scheduled demos match these filters.' : view.view === 'due'
              ? 'No follow-up is due today.'
              : view.view === 'mine'
                ? 'No open request is yours.'
                : view.view === 'unassigned'
                  ? 'Every open request has someone looking after it.'
                  : view.status === 'all' && !view.source
                    ? 'Nobody has asked for a demo yet. Requests from clor.in/demo land here.'
                    : 'No request matches.'}
          </p>
        </div>
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-leads">
            <caption className="sr-only">{['scheduled', 'minePast'].includes(view.view) ? 'Demo appointments, earliest first' : ['due', 'mineOverdue'].includes(view.view) ? 'Demo requests, earliest follow-up first' : 'Demo requests, newest first'}</caption>
            <thead>
              <tr>
                {!hidden.includes('date') && <th>Date</th>}
                <th>Name</th>
                <th>Company</th>
                {!hidden.includes('apps') && <th>Apps</th>}
                {!hidden.includes('size') && <th>Size</th>}
                {!hidden.includes('users') && <th className="num">Users</th>}
                {!hidden.includes('owner') && <th>Looked after by</th>}
                <th>Next dates</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.requests.map((r) => (
                <tr key={r.id}>
                  {!hidden.includes('date') && <td data-label="Date">
                    {day(r.createdAt)}
                    <div className="ws-item-sub">{ago(r.createdAt)}</div>
                  </td>}
                  <td data-label="Contact">
                    <button type="button" className="ws-name-link" onClick={() => openRequest(r.id)}>{r.name}</button>
                    <div className="ws-item-sub">{r.email || phone(r.phone)}</div>
                  </td>
                  <td data-label="Company">
                    <div>{r.company}</div>
                    <div className="ws-item-sub">{[r.sourceDetail?.kind === 'enquiry' ? 'Enquiry' : '', r.city, r.source].filter(Boolean).join(' · ')}</div>
                  </td>
                  {!hidden.includes('apps') && <td data-label="Apps">{appsText(r.apps)}</td>}
                  {!hidden.includes('size') && <td data-label="Size">{SIZE[r.companySize] || r.companySize || '—'}</td>}
                  {!hidden.includes('users') && <td data-label="Users" className="num">{r.users ?? '—'}</td>}
                  {!hidden.includes('owner') && <td data-label="Owner">{r.assignedToName || <span className="ws-item-sub">Nobody yet</span>}</td>}
                  <td data-label="Next dates">
                    {r.demoAt && <div><b>Demo</b> {appointmentTime(r.demoAt)} · {r.demoMinutes} min</div>}
                    {r.followUpAt && r.status !== 'NOT_A_FIT'
                      ? <div>{r.trialContact?.declined ? 'Demo callback' : callTiming(r.followUpAt)} <span className={istDay(r.followUpAt) <= todayInIndia() ? 'ws-pill ws-pill--warn' : undefined}>{day(r.followUpAt)}</span></div>
                      : !r.demoAt && '—'}
                    {trialNotice(r.trialContact) && <div className="ws-item-sub"><strong>{trialNotice(r.trialContact)}</strong></div>}
                  </td>
                  <td data-label="Status"><DemoPill status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ready && (pages > 1 || view.page > 0) ? (
        <nav className="flex items-center gap-2" aria-label="Pages">
          <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page === 0} onClick={() => setView((v) => ({ ...v, page: v.page - 1 }))}>Previous</button>
          <span className="ws-head-meta">{view.page >= pages ? 'This page is empty' : `Page ${view.page + 1} of ${pages}`}</span>
          <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page + 1 >= pages} onClick={() => setView((v) => ({ ...v, page: v.page + 1 }))}>Next</button>
        </nav>
      ) : null}
    </>
  );
}

const callWords = { REACHED: 'Spoke to client', NO_ANSWER: 'No answer', CLOSED: 'No call needed' };

const hostRejected = err => (err.code || err.data?.code) === 'DEMO_HOST_UNAVAILABLE';

function CallResult({ request, close, refresh, unavailable, reloadTeam }) {
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [check, setCheck] = useState(false);
  const reviewButton = useRef(null);
  const reviewSave = confirmedAt => refresh({ request, outcome, next, note: note.trim(), confirmedAt });
  const checkLatest = () => reviewSave();
  useEffect(() => { if (check) reviewButton.current?.focus(); }, [check]);
  const today = todayInIndia();
  const needsHandover = unavailable && (next || outcome === 'NO_ANSWER');
  const valid = outcome && !needsHandover && (next ? next >= today : outcome !== 'NO_ANSWER');
  const submit = async e => {
    e.preventDefault();
    if (busy || check || !valid) return;
    setBusy(true);
    setError('');
    try {
      const { callback } = await opsRecordDemoCallback(request.id, {
        reviewedAt: request.updatedAt, outcome, next: next || null, ...(note.trim() && { note: note.trim() }),
      });
      if (callback?.id !== request.id || callback.outcome !== outcome || !(Date.parse(callback.updatedAt) > Date.parse(request.updatedAt))
        || (next ? istDay(callback.followUpAt) !== next : callback.followUpAt !== null)) throw new Error();
      reviewSave(callback.updatedAt);
    } catch (err) {
      if (hostRejected(err)) {
        reloadTeam();
        setError('The call was not saved. Check who can take the next call.');
      } else if (err.status === 400) setError(errorWords(err, 'save this result'));
      else {
        setCheck(true);
        setError(err.status === 409 || err.code === 'REQUEST_CHANGED'
          ? 'This request changed. Check what the team did before recording another result.'
          : [401, 403].includes(err.status) ? 'Check your access with a supervisor before trying again.'
          : 'We could not confirm the save. Check the latest history before trying again.');
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <WsDrawer open busy={busy} dirty={!check && Boolean(outcome || note)} onClose={check ? checkLatest : close}
      title="Record call result" description={request.company + ' · ' + request.name}
      actions={check ? <button ref={reviewButton} className="ws-btn ws-btn--primary" type="button" onClick={checkLatest}>Check latest history</button>
        : <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={!valid || busy} type="submit" form="ops-call">Save call result</Button>}>
      <form id="ops-call" className="grid gap-4 ops-schedule" onSubmit={submit}>
        {trialNotice(request.trialContact) && <p className="ws-notice"><strong>{trialNotice(request.trialContact)}</strong>. {callbackAdvice(request.trialContact)}</p>}
        <p>Scheduled call · {day(request.followUpAt)} (India) · {request.assignedToName || 'Nobody assigned yet'}</p>
        <div className="grid gap-1">
          <label className="text-sm font-semibold" htmlFor="call-result">Call result</label>
          <select data-autofocus id="call-result" className="ui-select" value={outcome} disabled={busy || check} required onChange={e => {
            setOutcome(e.target.value);
            if (e.target.value === 'CLOSED') setNext('');
          }}>
            <option value="">Choose a result</option>
            {Object.entries(callWords).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {outcome && outcome !== 'CLOSED' && <div className="grid gap-1">
          <label className="text-sm font-semibold" htmlFor="call-next">Next call (India){outcome === 'REACHED' && ' · optional'}</label>
          <input id="call-next" className="ui-input" type="date" min={today} required={outcome === 'NO_ANSWER'} disabled={busy || check}
            value={next} onChange={e => setNext(e.target.value)} />
        </div>}
        <div className="grid gap-1">
          <label className="text-sm font-semibold" htmlFor="call-note">Staff note (optional)</label>
          <textarea id="call-note" className="ui-input" rows={3} maxLength={500} disabled={busy || check} value={note} onChange={e => setNote(e.target.value)} />
        </div>
        {outcome && <p className="ws-notice" role="status">
          {!needsHandover && outcome === 'REACHED' && request.status === 'NEW' && 'This marks the request as contacted. '}
          {needsHandover ? 'Close this form and choose another team member under Looked after by. Save the handover before scheduling the next call.'
            : !valid ? 'Choose today or a later date in India for the next call.'
            : next ? 'My work will show the next call for ' + (request.assignedToName || 'unassigned work') + '.'
            : 'This clears only the callback date.'}
        </p>}
        <p className="ws-card-blurb">Only staff see this result. No message is sent. Bookings, trial reminders and access stay the same.</p>
        <Err>{error}</Err>
      </form>
    </WsDrawer>
  );
}

/* ------------------------------------------------------------ one request */
// Reread the saved booking and callback together. A new timestamp alone
// could be another colleague's edit to the same request.
function sameHandover(expected, saved) {
  const instant = value => value ? new Date(value).getTime() : null;
  return expected.id === saved.id && (expected.accountId ?? null) === (saved.accountId ?? null)
    && Date.parse(saved.updatedAt) > Date.parse(expected.updatedAt)
    && saved.status === expected.status && (saved.note || '') === (expected.note || '')
    && saved.assignedToUserId === expected.assignedToUserId
    && instant(saved.followUpAt) === instant(expected.followUpAt)
    && instant(saved.demoAt) === instant(expected.demoAt)
    && (saved.demoMinutes ?? null) === (expected.demoMinutes ?? null);
}

// The same date or staff name is insufficient. Correlate the old version,
// the committed event and the current booking without resending the write.
function matchesCall({ request, outcome, next, note, confirmedAt }, { request: saved, history }) {
  const status = request.status === 'NEW' && outcome === 'REACHED' ? 'CONTACTED' : request.status;
  const followUpAt = next ? next + 'T00:00:00+05:30' : null;
  if (!sameHandover({ ...request, status, followUpAt }, saved)) return false;
  // A direct acknowledgement already identifies the write. Still make sure
  // a newer edit has not replaced the date before showing it to staff.
  if (confirmedAt) return confirmedAt === saved.updatedAt;
  const event = history.find(e => e.action === 'DEMO_CALLBACK_RECORDED');
  const detail = event?.detail;
  return event?.mine === true && detail?.demoRequestId === request.id
    && detail.reviewedAt === request.updatedAt && detail.savedAt === saved.updatedAt
    && detail.previous === request.followUpAt && detail.at === saved.followUpAt
    && detail.from === request.status && detail.to === status
    && detail.outcome === outcome && (detail.note || '') === note;
}

export function DemoRequestDetail({ id, role, back, backLabel = 'Demo requests', openAccount, quote }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('NEW');
  const [note, setNote] = useState('');
  const [owner, setOwner] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [slot, setSlot] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [action, setAction] = useState('');
  const [stale, setStale] = useState(false);
  const handover = useRef(null);
  const [checkOwner, setCheckOwner] = useState(false);
  const checkButton = useRef(null);
  const [team, setTeam] = useState([]);
  const [teamError, setTeamError] = useState('');
  const [teamRevision, retryTeam] = useState(0);
  const [teamLoaded, setTeamLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [creating, setCreating] = useState(false);
  const [calling, setCalling] = useState(false);
  const pendingCall = useRef(null);
  const [callDraft, setCallDraft] = useState(null);
  const [receipt, setReceipt] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (checkOwner && !refreshing && document.activeElement === document.body) checkButton.current?.focus();
  }, [checkOwner, refreshing]);
  const generation = useRef(null);
  const history = useRef(null);
  const confirmation = useRef(null);
  const returnTo = useRef(null);
  useEffect(() => {
    if (refreshing || !returnTo.current) return;
    const target = returnTo.current.current;
    if (target && !error) {
      target.focus();
      target.scrollIntoView?.({ block: 'center' });
      returnTo.current = null;
    }
  }, [refreshing, error, d]);
  const load = useCallback(() => {
    const current = Symbol();
    generation.current = current;
    setRefreshing(true);
    demoRead(opsDemoRequest(id))
      .then((r) => {
        if (current !== generation.current) return;
        if (r?.request?.id !== id || !Array.isArray(r.history)) {
          setD(null);
          pendingCall.current = null;
          setCallDraft(null);
          setReceipt('');
          setCalling(false);
          setError('We could not confirm this demo request. Return to your list or try again.');
          return;
        }
        if (!handover.current) setReceipt('');
        if (pendingCall.current) {
          const draft = pendingCall.current;
          if (matchesCall(draft, r)) {
            pendingCall.current = null;
            setCallDraft(null);
            setReceipt((draft.confirmedAt ? callWords[draft.outcome] + ' saved. ' : 'Saved call checked. ' + callWords[draft.outcome] + '. ') +
              (draft.next ? 'Next call on ' + day(draft.next) + ' (India).' : 'No further call scheduled.') +
              (r.request.trialContact?.declined ? ' Trial follow-ups stopped. Only return a requested call.' : ''));
            returnTo.current = confirmation;
          } else {
            setReceipt('');
            setCallDraft(draft);
            returnTo.current = history;
          }
        }
        if (handover.current) {
          const expected = handover.current;
          handover.current = null;
          setCheckOwner(false);
          setError('');
          if (!sameHandover(expected, r.request)) {
            setStale(true);
            setSaveError('The saved owner or request differs from your edits. Keep calls on hold. Review your draft before reloading the latest request.');
            return;
          }
          const name = r.request.assignedToName || (r.request.assignedToUserId ? 'a team member' : 'nobody');
          setReceipt('Saved owner checked. This request is assigned to ' + name + '. The demo and callback match your edits. No message was sent.');
          returnTo.current = confirmation;
          countsChanged();
        }
        setD(r);
        setError('');
        setSlot(istInput(r.request.demoAt));
        setMinutes(r.request.demoMinutes || 30);
        setAction('');
        setSaveError('');
        setStale(false);
        setStatus(r.request.status);
        setNote(r.request.note || '');
        setOwner(r.request.assignedToUserId || '');
        setFollowUp(r.request.followUpAt ? istDay(r.request.followUpAt) : '');
      })
      .catch((e) => {
        if (current !== generation.current) return;
        if ([401, 403, 404].includes(e.status)) {
          setD(null);
          pendingCall.current = null;
          setCallDraft(null);
          setCalling(false);
          setReceipt('');
        }
        setError(errorWords(e, 'load the demo request'));
      })
      .finally(() => { if (current === generation.current) setRefreshing(false); });
  }, [id]);
  useEffect(() => {
    load();
    return () => { generation.current = null; };
  }, [load]);
  useEffect(() => {
    if (!may(role, 'SALES', 'SUPPORT', 'BILLING')) return;
    let live = true;
    setTeamError('');
    setTeamLoaded(false);
    demoRead(opsDemoTeam())
      .then((t) => { if (live) { setTeam(t?.team || []); setTeamLoaded(true); } })
      .catch((e) => { if (live) setTeamError(errorWords(e, 'load the team')); });
    return () => { live = false; };
  }, [role, teamRevision]);

  const r = d?.request;
  const wasFollowUp = r?.followUpAt ? istDay(r.followUpAt) : '';
  const editing = action === 'edit';
  const remove = action === 'cancel' || status === 'NOT_A_FIT';
  const done = !remove && (action === 'done' || (r?.demoAt && status === 'DEMO_DONE' && r.status !== status));
  const scheduled = !remove && !done && (editing || Boolean(r?.demoAt));
  const slotChanged = editing && (slot !== istInput(r?.demoAt) || minutes !== (r?.demoMinutes || 30));
  const selectedHost = team.find(t => t.userId === owner);
  const unavailable = Boolean(owner && teamLoaded && !selectedHost);
  const ownerChanged = owner !== (r?.assignedToUserId || '');
  const newCall = status !== 'NOT_A_FIT' && followUp && followUp !== wasFollowUp;
  const blockedHost = Boolean(owner && (!teamLoaded || unavailable) && (ownerChanged || (scheduled && slotChanged) || newCall));
  const reloadTeam = () => retryTeam(n => n + 1);
  const slotTime = Date.parse(slot + ':00+05:30');
  const invalidSlot = scheduled && (!owner || !slot || (slotChanged && !(slotTime > Date.now())));
  const changed = Boolean(r) && (slotChanged || action === 'done' || action === 'cancel' || status !== r.status || note.trim() !== (r.note || '') || ownerChanged || followUp !== wasFollowUp);
  /* Leaving the page, or closing the tab, with a change not saved asks first. */
  useUnsavedChanges(changed || Boolean(callDraft));
  const backButton = back && <div>
    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={back}>
      <ArrowLeft size={14} aria-hidden="true" /> {backLabel}
    </button>
  </div>;
  if (!d) return <>{backButton}{error ? <Err onRetry={() => (setError(''), load())}>{error}</Err> : <Loading />}</>;
  const closed = r.status === 'ACCOUNT_CREATED';
  const mayMove = may(role, 'SALES', 'SUPPORT', 'BILLING');
  const mayCreate = may(role, 'SALES', 'BILLING');

  const locked = saving || stale || refreshing || Boolean(error || callDraft);
  const contactUnavailable = locked;
  const lastCall = d.history.find(e => e.action === 'DEMO_CALLBACK_RECORDED');
  const otherCall = callDraft && !refreshing && !error && lastCall?.mine === false &&
    lastCall.detail?.reviewedAt === callDraft.request.updatedAt && lastCall.detail?.demoRequestId === r.id;
  const save = async (e) => {
    e.preventDefault();
    if (invalidSlot || blockedHost || locked || !changed) return;
    setReceipt('');
    setSaving(true);
    setSaveError('');
    const expected = ownerChanged ? {
      id: r.id, accountId: r.accountId, updatedAt: r.updatedAt, assignedToUserId: owner || null,
      status: done && !closed ? 'DEMO_DONE' : status, note: closed ? r.note : note.trim(),
      demoAt: scheduled ? slotChanged ? slotTime : r.demoAt : null,
      demoMinutes: scheduled ? slotChanged ? minutes : r.demoMinutes : null,
      followUpAt: status === 'NOT_A_FIT' ? null : followUp === wasFollowUp ? r.followUpAt
        : followUp ? followUp + 'T00:00:00+05:30' : null,
    } : null;
    try {
      await opsSetDemoStatus(r.id, {
        ...(r.updatedAt ? { reviewedAt: r.updatedAt } : {}),
        ...(!closed ? { status, note: note.trim() || null } : {}),
        ...(done ? { appointment: 'done' } : remove && r.demoAt ? { appointment: null }
          : slotChanged && scheduled ? { appointment: { at: slot + ':00+05:30', minutes } } : {}),
        ...(owner !== (r.assignedToUserId || '') ? { assignedToUserId: owner || null } : {}),
        /* A date is a day in India: midnight IST, due all that day. */
        ...(followUp !== wasFollowUp ? { followUpAt: followUp ? `${followUp}T00:00:00+05:30` : null } : {}),
      });
      if (expected) {
        handover.current = expected;
        setStale(true);
        setCheckOwner(true);
      } else {
        notify.success('Saved. It is on the record.');
        countsChanged();
      }
      load();
    } catch (err) {
      if (hostRejected(err)) {
        reloadTeam();
        setSaveError('Nothing was saved. Check the team and choose who will take over.');
        return;
      }
      if (expected && ![err.code, err.data?.code].includes('REQUEST_CHANGED') &&
          (!err.status || err.status === 408 || err.status >= 500)) {
        handover.current = expected;
        setCheckOwner(true);
        setStale(true);
        setSaveError('Owner change unconfirmed. Check the saved request before calling. This check sends nothing.');
        return;
      }
      setStale(err.code === 'REQUEST_CHANGED' || err.data?.code === 'REQUEST_CHANGED');
      setSaveError(errorWords(err, 'save the demo request'));
    } finally {
      setSaving(false);
    }
  };

  const declined = r.status === 'NOT_A_FIT';
  const preview = !declined && quote && (() => quote({ request: r.id }));
  return (
    <>
      {backButton}
      <PageHead
        crumbs={['Customers and sales', 'Demo requests']}
        title={r.company}
        counts={<>{r.name} · {r.sourceDetail?.channel === 'staff' ? 'added in Ops' : 'asked'} {day(r.createdAt)}</>}
        actions={
          <div className="ops-inline-actions">
            {preview && <button className="ws-btn ws-btn--quiet" disabled={changed || locked} onClick={preview}>Preview price</button>}
            {preview && changed && <span className="ws-card-blurb">Save your edits before previewing a price.</span>}
            {closed && d.account ? (
              <button type="button" className="ws-btn ws-btn--quiet" onClick={() => openAccount(d.account.id)}>Open the account</button>
            ) : d.trialAccount ? (
              <button type="button" className="ws-btn ws-btn--primary" onClick={() => openAccount(d.trialAccount.id)}>Review existing account</button>
            ) : mayCreate && !closed && !declined ? (
              <button type="button" className="ws-btn ws-btn--primary" disabled={changed || locked} onClick={() => setCreating(true)}>Create account</button>
            ) : null}
          </div>
        }
      />
      {declined && mayMove && <p className="ws-notice" role="status">
        This request is closed. If the client wants to continue, change the status and save to reopen it.
      </p>}
      {d.trialAccount && (
        <p className="ws-notice" role="status">
          This email started a trial for <strong>{d.trialAccount.name}</strong>. Check the company with the client before discussing account details. The demo request is still separate.
          {mayCreate && !declined && <LinkTrial data={d} disabled={changed || locked} reload={load} />}
        </p>
      )}
      {closed && d.account ? (
        <p className="ws-notice" role="status">
          {d.trialLinkedAt ? 'Linked trial' : 'Account made'}: {d.account.name} (<span className="ui-mono">{d.account.code || '—'}</span>). {d.trialLinkedAt ? 'Linking kept their existing access and billing unchanged.' : 'Ask the owner to check for the email to set their password.'}
        </p>
      ) : null}

      <div className="ws-layout">
        <div className="ws-main">
          {error && <Err onRetry={load}>{error}</Err>}
          {d.quote && <SavedQuote key={d.quote.id} preview={changed || locked ? null : preview} data={d} billing={may(role, 'BILLING')} reload={load} />}
          {closed && d.account && mayCreate && <ClientSetup key={r.id + ':' + d.account.id + ':' + (d.quote?.convertedAt || '')}
            requestId={r.id} account={d.account} />}
          {closed && <div className="ws-notice grid gap-2">
            <div role="status">{contactUnavailable
              ? refreshing ? 'Checking contact status…' : callDraft && !error ? 'Hold calls. Review the call result in What the team did.' : 'Contact status unavailable. Refresh this request before calling.'
              : <>
                {trialNotice(r.trialContact) && <strong className="block">{trialNotice(r.trialContact)}</strong>}
                {callbackAdvice(r.trialContact)}
              </>}</div>
            {!error && !stale && !callDraft && <div><button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={locked || changed} onClick={load}>
              Check contact status
            </button></div>}
            {changed && <span>Save or undo your edits before refreshing.</span>}
          </div>}
          <Panel title="What they asked for">
            <dl className="ops-facts">
              {r.sourceDetail?.audience === 'firm' && <><dt>Walkthrough</dt><dd>Accounting firm</dd></>}
              {r.sourceDetail?.channel === 'chat' && <><dt>Sent from</dt><dd>Chat on clor.in</dd></>}
              {r.sourceDetail?.kind === 'enquiry' && <><dt>Type</dt><dd>Enquiry, not a demo</dd></>}
              <dt>Name</dt>
              <dd>{r.name}</dd>
              <dt>Work email</dt>
              <dd>{r.email && !contactUnavailable ? <a href={`mailto:${r.email}`}>{r.email}</a> : '—'}</dd>
              <dt>Phone</dt>
              <dd>{r.phone && !contactUnavailable ? <a className="ui-num" href={`tel:${r.phone}`}>{phone(r.phone)}</a> : '—'}</dd>
              <dt>City</dt>
              <dd>{r.city || '—'}</dd>
              <dt>People who work there</dt>
              <dd>{SIZE[r.companySize] || r.companySize || '—'}</dd>
              <dt>Will sign in</dt>
              <dd>{r.users ?? '—'}</dd>
              <dt>Apps</dt>
              <dd>{appsText(r.apps)}</dd>
              <dt>{r.sourceDetail?.channel === 'chat' ? 'Conversation' : 'Message'}</dt>
              <dd style={{ whiteSpace: 'pre-line' }}>{r.message || '—'}</dd>
              <dt>Came from</dt>
              <dd>
                {r.source || '—'}
                {r.sourceDetail?.utm_campaign ? <div className="ws-item-sub">Campaign: {r.sourceDetail.utm_campaign}{r.sourceDetail.utm_medium ? ` (${r.sourceDetail.utm_medium})` : ''}</div> : null}
                {r.sourceDetail?.landing ? <div className="ws-item-sub">First page: clor.in{r.sourceDetail.landing}</div> : null}
              </dd>
            </dl>
          </Panel>
        </div>
        <aside className="ws-side">
          <Panel title="Demo and follow-up">
            {receipt && !error && !refreshing && <p ref={confirmation} tabIndex={-1} role="status" className="ws-notice">{receipt}</p>}
            {refreshing && <p role="status">Checking the latest history…</p>}
            {!error && !refreshing && lastCall && <p className="ws-card-blurb">Last result · {callWords[lastCall.detail.outcome]} · {lastCall.operatorName || 'Staff'} · {appointmentTime(lastCall.at)}</p>}
            {r.followUpAt && r.status !== 'NOT_A_FIT' && <div className="grid gap-2 mb-4">
              <p><strong>{callTiming(r.followUpAt)}</strong> · {day(r.followUpAt)} (India)</p>
              {mayMove && <button className="ws-btn ws-btn--quiet" type="button" disabled={locked || changed || !r.updatedAt} onClick={() => setCalling(true)}>Record call result</button>}
              {mayMove && changed && <p className="ws-card-blurb">Save your edits before recording a call.</p>}
            </div>}
            {!mayMove ? (
              <div className="grid gap-2">
                <div><DemoPill status={r.status} /></div>
                {r.demoAt && <p>Demo on {appointmentTime(r.demoAt)} · {r.demoMinutes} min</p>}
                <p className="ws-card-blurb">Looked after by {r.assignedToName || 'nobody yet'}.</p>
                {r.note ? <p className="ws-card-blurb" style={{ whiteSpace: 'pre-line' }}>{r.note}</p> : null}
              </div>
            ) : (
              <form className="grid gap-4 ops-schedule" onSubmit={save}>
                <fieldset disabled={locked} className="grid gap-4 min-w-0 border-0 p-0 m-0">
                {closed ? <div><DemoPill status={r.status} /></div> : <label className="grid gap-1">
                  <span className="text-sm font-semibold">Status</span>
                  <select className="ui-select" value={status} onChange={(e) => setStatus(e.target.value)}>
                    {SETTABLE.map((k) => (
                      <option key={k} value={k}>{DEMO_STATUS[k]}</option>
                    ))}
                  </select>
                </label>}
                <label className="grid gap-1">
                  <span className="text-sm font-semibold">Looked after by</span>
                  <SelectField className="ui-select" disabled={!teamLoaded} value={owner} onChange={(e) => { setOwner(e.target.value); setSaveError(''); }}>
                    <option value="">Nobody yet</option>
                    {team.map((t) => (
                      <option key={t.userId} value={t.userId}>{t.name}</option>
                    ))}
                    {owner && !selectedHost && <option value={owner} disabled>{ownerChanged ? 'Selected person' : r.assignedToName || 'Assigned person'}{unavailable && ' (unavailable)'}</option>}
                  </SelectField>
                </label>
                {unavailable && <p role="status" className="ws-notice">
                  {ownerChanged ? 'The selected person' : r.assignedToName || 'The assigned person'} cannot take new work. Choose another team member before booking a demo or scheduling a call. Existing dates stay in place until you change them.
                </p>}
                {teamError ? <Err onRetry={reloadTeam}>{teamError}</Err>
                  : !teamLoaded ? <span role="status">Loading team…</span>
                  : !team.length && <p role="status">No hosts available. Ask the owner to check Staff and roles.</p>}
                <div className="grid gap-2">
                  {r.demoAt && <p><b>Booked demo</b><br />{appointmentTime(r.demoAt)} · {r.demoMinutes} min</p>}
                  {declined && status === 'NOT_A_FIT' ? null : remove || done ? (
                    <p role="status" className="ws-notice">{status === 'NOT_A_FIT'
                      ? 'Saving closes the request and clears the demo and follow-up.'
                      : done ? 'Saving records the demo as held and frees the time.' : 'Saving removes the appointment. Tell the client about the cancellation.'}</p>
                  ) : editing ? <>
                    <label className="grid gap-1">
                      <span className="text-sm font-semibold">Demo time (India)</span>
                      <input type="datetime-local" className="ui-input" required step="60" value={slot} onChange={(e) => setSlot(e.target.value)} />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-sm font-semibold">Duration</span>
                      <select className="ui-select" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
                        {[15, 30, 45, 60, 90, 120].map(n => <option value={n} key={n}>{n} minutes</option>)}
                      </select>
                    </label>
                    {slotTime > Date.now() && <p role="status">{appointmentTime(slotTime)} · {minutes} min</p>}
                    <p className="ws-card-blurb">This reserves time in My work. Confirm the time with the client yourself. No invitation is sent.</p>
                  </> : <div className="ops-inline-actions">
                    <button type="button" className="ws-name-link" onClick={() => setAction('edit')}>{r.demoAt ? 'Reschedule' : 'Schedule demo'}</button>
                    {r.demoAt && <>
                      <button type="button" className="ws-name-link" onClick={() => setAction('done')}>Mark demo held</button>
                      <button type="button" className="ws-name-link" onClick={() => setAction('cancel')}>Cancel demo</button>
                    </>}
                  </div>}
                  {action && status !== 'NOT_A_FIT' && <button type="button" className="ws-name-link" onClick={() => {
                    setAction(''); setSlot(istInput(r.demoAt)); setMinutes(r.demoMinutes || 30);
                  }}>Undo demo changes</button>}
                  {invalidSlot && <p role="status" className="ws-card-blurb">{!owner ? 'Choose who will run the demo above.' : 'Choose a future time in India.'}</p>}
                </div>
                <label className="grid gap-1">
                  <span className="text-sm font-semibold">Follow up on</span>
                  <input type="date" className="ui-input" value={followUp} onChange={(e) => setFollowUp(e.target.value)} disabled={status === 'NOT_A_FIT'} />
                </label>
                {!ownerChanged && !blockedHost && followUp !== wasFollowUp && status !== 'NOT_A_FIT' && <span role="status" className="ws-card-blurb">
                  {followUp ? 'The callback will appear in My work for ' + (owner ? selectedHost?.name || 'the assigned person' : 'the unassigned team queue') + ' on ' + day(followUp) + ' (India).' : 'Saving clears the date without recording a call result.'}
                </span>}
                {!closed ? <>
                  <label className="grid gap-1">
                    <span className="text-sm font-semibold">Note</span>
                    <textarea className="ui-input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="What did the client ask for?" />
                  </label>
                </> : r.note && <p className="ws-card-blurb">{r.note}</p>}
                {ownerChanged && !blockedHost && !stale && <p className="ws-notice">
                  {r.assignedToName || 'Unassigned'} → {selectedHost?.name || 'Unassigned'}. {scheduled ? 'Demo ' + appointmentTime(slotChanged ? slotTime : r.demoAt) + ' · ' + minutes + ' min.' : 'No booking.'}
                  {followUp && status !== 'NOT_A_FIT' ? ' Callback ' + day(followUp) + ' (India).' : ' No callback.'}
                  {' '}No message will be sent. {closed && 'The trial or renewal owner stays the same.'}
                </p>}
                </fieldset>
                <Err>{saveError}</Err>
                {checkOwner ? <button type="button" ref={checkButton} className="ws-btn ws-btn--quiet" disabled={refreshing} onClick={load}>Check saved handover</button> : stale && <button type="button" className="ws-name-link" onClick={load}>Discard my edits and reload</button>}
                <div>
                  <Button plain className="ws-btn ws-btn--quiet" loading={saving} disabled={!changed || invalidSlot || blockedHost || locked} type="submit">
                    {action === 'cancel' ? 'Confirm cancellation' : done ? 'Save outcome' : editing || closed ? 'Save demo' : 'Save status and note'}
                  </Button>
                </div>
              </form>
            )}
          </Panel>
          <ExplorePanel id={r.id} pass={d.explore} allowSend={!locked && !declined && status !== 'NOT_A_FIT'} mayAct={mayMove && Boolean(r.email)} onChange={load} />
          <Panel title="What the team did" labelledBy="demo-history-title">
            <div ref={history} tabIndex={-1} role="group" aria-labelledby="demo-history-title">
              {callDraft && <div className="ws-notice grid gap-2 mb-3" style={{ overflowWrap: 'anywhere' }}>
                <strong role="alert">{callDraft.confirmedAt ? 'The request changed after your save.' : 'Your call result is unconfirmed.'} Hold the call.</strong>
                {refreshing ? <p>Checking the request. Nothing will be sent.</p>
                  : error ? <p>History is unavailable. Keep your draft and check again.</p>
                  : otherCall ? <p>{lastCall.operatorName || 'Another team member'} recorded a result for this call. Confirm who will call next before discarding your draft.</p>
                  : <p>Compare your draft with the latest activity below. Check with the person responsible before recording anything again.</p>}
                <p><strong>{callDraft.confirmedAt ? 'Your earlier result' : 'Your draft'}</strong> · {callWords[callDraft.outcome]} · {callDraft.next ? 'Next call on ' + day(callDraft.next) + ' (India)' : 'No further call scheduled'}</p>
                {callDraft.note && <p style={{ whiteSpace: 'pre-wrap' }}>{callDraft.note}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="ws-btn ws-btn--quiet" disabled={refreshing} onClick={load}>Check again</button>
                  <button type="button" className="ws-btn ws-btn--quiet" disabled={refreshing} onClick={() => {
                    pendingCall.current = null;
                    setCallDraft(null);
                    returnTo.current = history;
                    load();
                  }}>{callDraft.confirmedAt ? 'Use latest request' : 'Discard draft and reload'}</button>
                </div>
              </div>}
              {callDraft && (error || refreshing) ? null : d.history.length ? (
                <ul className="ws-list">
                  {d.history.map((e) => (
                    <li key={e.id}>
                      <div className="ws-item">
                        <span className="ws-item-text">
                          <span className="ws-item-title">
                            {e.action === 'DEMO_CALLBACK_RECORDED'
                              ? (callWords[e.detail.outcome] || 'Call recorded') + (e.detail.at ? ' · Next call on ' + day(e.detail.at) : ' · No further call scheduled')
                              : e.action === 'DEMO_LEAD_CREATED'
                              ? e.detail?.followUp ? `Lead added in Ops · Follow up on ${day(e.detail.followUp)}` : 'Lead added in Ops'
                              : e.action === 'DEMO_APPOINTMENT'
                              ? e.detail?.at ? `${e.detail.previous ? 'Rescheduled' : 'Scheduled'} for ${appointmentTime(e.detail.at)} · ${e.detail.minutes} min`
                                : `${e.detail?.completed ? 'Held' : 'Cancelled'} demo for ${appointmentTime(e.detail?.previous)}`
                              : e.action === 'DEMO_REQUEST_ASSIGNED'
                              ? `Given to ${team.find((t) => t.userId === e.detail?.to)?.name || e.detail?.hostName || (e.detail?.to ? 'another team member' : 'nobody')}`
                              : e.action === 'DEMO_REQUEST_FOLLOW_UP'
                                ? e.detail?.at ? `Follow up on ${day(e.detail.at)}` : 'Follow-up date cleared'
                                : HISTORY[e.action] || `${DEMO_STATUS[e.detail?.from] || e.detail?.from} → ${DEMO_STATUS[e.detail?.to] || e.detail?.to}`}
                          </span>
                          <span className="ws-item-sub">{e.operatorName || 'Staff'} · {e.action === 'DEMO_CALLBACK_RECORDED' ? appointmentTime(e.at) : ago(e.at)}{e.detail?.note ? ` · ${e.detail.note}` : ''}</span>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ws-card-blurb">Nothing done yet. Status changes, notes and follow-ups show here.</p>
              )}
            </div>
          </Panel>
        </aside>
      </div>

      {calling && mayMove && <CallResult request={r} unavailable={unavailable} reloadTeam={reloadTeam} close={() => setCalling(false)} refresh={draft => {
        pendingCall.current = draft;
        setCallDraft(draft.confirmedAt ? null : draft);
        setCalling(false);
        setReceipt('');
        countsChanged();
        load();
      }} />}
      <CreateAccount open={creating} request={r} quotedPlan={d.quote && !d.quote.expired ? d.quote.deal.plan : null} daysBySelection={d.daysBySelection} onClose={() => setCreating(false)} onDone={() => { setCreating(false); load(); }} />
    </>
  );
}

/**
 * The Explore link sent with the request (server: services/explore.ts): a
 * read-only look at the sample company for 14 days. Resend mails a new link
 * (the old one stops working; an ended link opens again for 14 days); End
 * access stops the link and signs out whoever is using it.
 */
const PASS_STATE = { active: ['Open', 'ws-pill ws-pill--ok'], expired: ['Ran out', 'ws-pill ws-pill--off'], ended: ['Ended', 'ws-pill ws-pill--off'] };
function ExplorePanel({ id, pass, mayAct, allowSend, onChange }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const act = async (kind) => {
    if (kind === 'end' && !(await confirmDialog({ title: 'End Explore access?', message: 'The link stops working and anyone using it now is signed out.', confirmLabel: 'End access' }))) return;
    setBusy(kind);
    setError('');
    try {
      if (kind === 'end') {
        const r = await opsEndExplore(id);
        notify.success(r.sessionsEnded ? `Access ended. ${r.sessionsEnded} open session${r.sessionsEnded === 1 ? '' : 's'} signed out.` : 'Access ended.');
      } else {
        await opsResendExplore(id);
        notify.success('A new link is on its way. The old one no longer works.');
      }
      onChange();
    } catch (e) {
      setError(errorWords(e, 'change the Explore link'));
    } finally {
      setBusy('');
    }
  };
  const [label, tone] = pass ? PASS_STATE[pass.state] || [pass.state, 'ws-pill'] : [];
  return (
    <Panel title="Explore link">
      {pass ? (
        <div className="grid gap-3">
          <div><span className={tone}>{label}</span></div>
          <dl className="ops-facts">
            <dt>Sent</dt>
            <dd>{when(pass.sentAt)}{pass.sendCount > 1 ? ` (${pass.sendCount} times)` : ''}</dd>
            <dt>Last used</dt>
            <dd>{pass.lastUsedAt ? ago(pass.lastUsedAt) : 'Not yet'}</dd>
            <dt>Times used</dt>
            <dd className="tabular-nums">{pass.useCount}</dd>
            <dt>{pass.state === 'active' ? 'Works until' : 'Worked until'}</dt>
            <dd>{day(pass.revokedAt || pass.expiresAt)}</dd>
          </dl>
        </div>
      ) : (
        <p className="ws-card-blurb">No link was sent with this request.</p>
      )}
      <Err>{error}</Err>
      {mayAct ? (
        <div className="flex flex-wrap gap-2 mt-3">
          {allowSend && <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={busy === 'resend'} disabled={Boolean(busy)} onClick={() => act('resend')}>
            {pass ? 'Resend' : 'Send a link'}
          </Button>}
          {pass && pass.state === 'active' ? (
            <Button plain className="ws-btn ws-btn--danger ws-btn--small" loading={busy === 'end'} disabled={Boolean(busy)} onClick={() => act('end')}>
              End access
            </Button>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

function CreateAccount({ open, request, quotedPlan, daysBySelection, onClose, onDone }) {
  const defaults = quotedPlan?.apps || request.apps;
  const [ownerEmail, setOwnerEmail] = useState('');
  const [state, setState] = useState('');
  const [apps, setApps] = useState(() => new Set(defaults));
  const [customDays, setCustomDays] = useState(null);
  const suggestedDays = daysBySelection?.[[...apps].sort().join(',')] ?? (daysBySelection ? 0 : 30);
  const trialDays = customDays ?? (suggestedDays || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setOwnerEmail('');
    setState('');
    setCustomDays(null);
    setApps(new Set(defaults));
    setError('');
  }, [open, defaults]);
  const days = Number(trialDays);
  const daysOk = /^\d+$/.test(String(trialDays)) && Number.isInteger(days) && days >= 1 && days <= 90;
  const dirty = Boolean(state || ownerEmail) || customDays !== null || apps.size !== defaults.length || defaults.some((k) => !apps.has(k));
  const trialApps = accessApps([...apps]);
  const missing = request.apps.filter(app => !trialApps.includes(app));
  const quoted = accessApps(quotedPlan?.apps);
  const trialOnly = quotedPlan ? trialApps.filter(app => !quoted.includes(app)) : [];
  const quoteOnly = quoted.filter(app => !trialApps.includes(app));
  const close = () => { if (!busy) onClose(); };
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !daysOk || !state || !apps.size) return;
    setBusy(true);
    setError('');
    try {
      const r = await opsCreateDemoAccount(request.id, {
        ...(request.updatedAt ? { reviewedAt: request.updatedAt } : {}),
        ...(request.email ? {} : { ownerEmail }),
        state, apps: APPS.map(([k]) => k).filter((k) => apps.has(k)), trialDays: Number(trialDays),
      });
      notify.success(r.created ? 'Account made. Ask the owner to check for the setup email.' : 'This account was already made.');
      onDone();
    } catch (err) {
      if (['REQUEST_CLOSED', 'REQUEST_CHANGED'].includes(err.code || err.data?.code)) {
        notify.error('The request changed. No trial was created. Review the latest details.');
        onDone();
        return;
      }
      setError(errorWords(err, 'create the account'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <WsDrawer
      open={open}
      onClose={close}
      dirty={dirty || busy}
      title="Create account"
      description={`${request.company}, owned by ${request.name} ${request.email ? '(' + request.email + ')' : ''}. They get an email with a link to set their password. You will be asked for an authenticator code.${request.followUpAt ? ' The callback stays in My work.' : ''}`}
      actions={
        <>
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={close}>Cancel</button>
          <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={!state || !apps.size || !daysOk} type="submit" form="ops-demo-create">
            Create account
          </Button>
        </>
      }
    >
      <form id="ops-demo-create" className="grid gap-5" onSubmit={submit}>
        {!request.email && <label className="grid gap-1"><span className="text-sm font-semibold">Owner email</span><input className="ui-input" required type="email" value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} /></label>}
        <Err>{error}</Err>
        <div className="grid gap-1">
          <label htmlFor="ops-demo-state" className="text-sm font-semibold">State of the head office</label>
          <SelectField id="ops-demo-state" className="ui-select" value={state} onChange={(e) => setState(e.target.value)} required aria-describedby="ops-demo-state-hint">
            <option value="">Choose</option>
            {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </SelectField>
          <span id="ops-demo-state-hint" className="ws-card-blurb">{request.city ? `They said ${request.city}. ` : ''}The state decides CGST and SGST or IGST on every invoice.</span>
        </div>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold" style={{ marginBottom: 6 }}>Apps</legend>
          {APPS.map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" checked={apps.has(k) || (k === 'attendance' && apps.has('people'))} disabled={k === 'attendance' && apps.has('people')} onChange={() => setApps((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} /> {label}
              {k === 'attendance' && apps.has('people') ? <span className="ws-item-sub"> · included with People</span> : request.apps.includes(k) ? <span className="ws-item-sub"> · asked for</span> : null}
            </label>
          ))}
        </fieldset>
        <div role="status" className="grid gap-2 text-sm">
          {quotedPlan && <p>Saved quote · {quotedPlan.name} · {appsText(quoted)}</p>}
          {missing.length > 0 && <p className="ws-notice">Requested but missing from this trial: {appList(missing)}.</p>}
          {trialOnly.length > 0 && <p className="ws-notice">In the trial only: {appList(trialOnly)}. Billing should review the quote before starting a paid plan.</p>}
          {quoteOnly.length > 0 && <p className="ws-notice">Quoted but missing from the trial: {appList(quoteOnly)}.</p>}
          {quotedPlan && <p>Changing the trial apps leaves the saved quote unchanged.</p>}
        </div>
        <label className="grid gap-1">
          <span className="text-sm font-semibold">Trial length, days</span>
          <input
            className="ui-input ui-num"
            style={{ maxWidth: 128 }}
            type="text"
            inputMode="numeric"
            value={trialDays}
            onChange={(e) => setCustomDays(e.target.value)}
            aria-invalid={!daysOk || undefined}
            aria-describedby="ops-demo-days-hint"
          />
          <span id="ops-demo-days-hint" className="text-xs" style={{ color: daysOk ? 'rgb(var(--fg-muted))' : 'rgb(var(--ws-danger))' }}>{suggestedDays ? `Standard trial is ${suggestedDays} days. ` : 'No standard trial for this selection. '}Enter 1 to 90 days.</span>
        </label>
        <p className="ws-card-blurb">
          {apps.size ? `They will open ${appName(request.apps.find((k) => trialApps.includes(k)) || APPS.map(([k]) => k).find((k) => apps.has(k)))} first. ` : 'Tick at least one app. '}
          No payment is taken.
        </p>
      </form>
    </WsDrawer>
  );
}
