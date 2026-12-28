import { demoNotice, trialNotice } from './trialContact';
import { TrialExtension } from './TrialExtension';
import { quoteOrigin } from './trialQuoteRoute';
import { TrialQuote } from './TrialQuote';
import { daysLeft } from './trialDays';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Search } from 'lucide-react';
import { useQueue, useQueueView } from './useQueue';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { dayTimeText } from '@ui/utils/errorWords';
import { PageHead, Panel, ago } from '../../apps/admin/src/screens/wsKit';
import { Err, Loading, Pager, errorWords } from './kit';
import { opsAccounts, opsResendSignup, opsSignups } from './api';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Trials (roadmap item 7): every account on a free trial, and every trial
 * sign-up from clor.in's pricing page, pending or made.
 *
 * Two things Billing does here:
 *  - Extend trial: more days on an account's trial, with a fresh code
 *    (server: routes/ops.ts).
 *  - Set up paid plan: opens the account's Subscription tab, where New
 *    subscription puts it on a plan at a price and drafts the first invoice.
 *    Nothing is granted from this list: the button used to give the apps
 *    free and call that paid.
 * Support may send a pending link again.
 *
 * The accounts come soonest to end first, a page at a time: that is the order
 * staff work them in. `ending` (a number of days, from Overview's "See all")
 * opens the list narrowed to the trials that end within that many days.
 */
const APPS = [
  ['accounting', 'Books'],
  ['people', 'People'],
  ['attendance', 'Attendance'],
  ['payroll', 'Payroll'],
];
const appName = (code) => APPS.find(([k]) => k === code)?.[1] || code;
const appsText = (codes = []) => APPS.filter(([k]) => codes.includes(k)).map(([, n]) => n).join(', ') || '—';
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
const may = (role, ...roles) => role === 'SUPER_ADMIN' || roles.includes(role);
const SIGNUP_STATE = { PENDING: ['Awaiting setup', 'ws-pill ws-pill--warn'], CONFIRMED: ['Account made', 'ws-pill ws-pill--ok'], EXPIRED: ['Expired', 'ws-pill ws-pill--off'] };
const QUOTES = { all: 'All trials', saved: 'Saved quote', pending: 'Quote awaiting approval', blocked: 'Another plan change', expired: 'Expired quote', none: 'No saved quote' };
const FILTERS = { all: 'All sign-ups', PENDING: 'Pending', CONFIRMED: 'Activated', EXPIRED: 'Expired' };
export function Trials({ role, openAccount, openSubscription = openAccount, ending = '', activity, views, go }) {
  const [action, setAction] = useState(null);
  const [view, setView] = useQueueView(views, 'trials', activity || ending, { onlyStalled: activity === 'stalled', page: 0, within: Number(ending) || 0, q: '', status: 'all', signupPage: 0 });
  const { page, onlyStalled, within, q, status, signupPage, search = '', quote = 'all' } = view;
  const showQuotes = may(role, 'SALES', 'BILLING');
  const byDecision = showQuotes && (quote === 'pending' || quote === 'blocked');
  const filtered = Boolean(search.trim() || (showQuotes && quote !== 'all'));
  const change = useCallback(patch => setView(current => ({ ...current, ...patch })), [setView]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { data: accounts, error: accountError, reload: loadAccounts } = useQueue(
    useCallback(() => opsAccounts({
      status: onlyStalled ? 'stalled' : 'trialing', sort: byDecision ? 'decisionEnd' : 'trialEnd', page, endingWithin: within || undefined,
      ...(search.trim() && { q: search.trim() }), ...(showQuotes && { trialQuote: quote }),
    }), [onlyStalled, page, within, search, showQuotes, quote, byDecision]),
    'load the trials', search.trim() ? 250 : 0,
  );
  const { data: signups, error: signupError, reload: loadSignups } = useQueue(
    useCallback(() => opsSignups({ q: q.trim() || undefined, status, page: signupPage }), [q, status, signupPage]),
    'load the sign-ups', q.trim() ? 250 : 0,
  );
  useEffect(() => {
    if (page && accounts && !accounts.accounts.length) change({ page: page - 1 });
    if (signupPage && signups && !signups.signups.length) change({ signupPage: signupPage - 1 });
  }, [page, accounts, signupPage, signups, change]);
  // The row disappears while loading. Return to the outcome, never to the
  // replacement button where a second press of Enter could start a new send.
  const reviewId = useRef(null);
  const signupList = useRef(null);
  const signupSearch = useRef(null);
  useLayoutEffect(() => {
    if (!reviewId.current || (!signups && !signupError)) return;
    const cells = signupList.current?.querySelectorAll('[data-signup-status]') || [];
    const target = Array.from(cells).find(cell => cell.dataset.signupStatus === reviewId.current);
    if (document.activeElement === document.body) (target || signupSearch.current)?.focus();
    if (signups) reviewId.current = null;
  }, [signups, signupError]);
  const counts = signups?.counts;
  const count = key => key === 'all' ? Object.values(counts).reduce((sum, value) => sum + value, 0) : counts[key] || 0;
  const billing = may(role, 'BILLING');
  const support = may(role, 'SUPPORT', 'BILLING');
  const offer = signups?.offer;
  /* Both numbers are the server's, over every trial, not over the page shown. */
  const endingSoon = accounts?.trialsEndingIn7d || 0;
  const pages = accounts ? Math.ceil(accounts.total / (accounts.pageSize || 25)) : 0;
  const meta = !accounts ? null : within ? `${accounts.total} ending in the next ${within} days` : `${accounts.total} on trial${endingSoon ? ` · ${endingSoon} ending within a week` : ''}`;

  return (
    <>
      <PageHead crumbs={['Customers and sales']} title="Trials" counts={meta} actions={go && (
        <div className="ops-inline-actions">
          <button className="ws-btn ws-btn--quiet" type="button" onClick={() => go('demos')}>Demo requests</button>
          <button className="ws-btn ws-btn--quiet" type="button" onClick={() => go('demoPricing')}>Demo pricing</button>
        </div>
      )} />
      <Panel title="Accounts on trial">
        <div className="ops-task-tools ops-trial-tools mb-4" role="search" aria-label="Filter trial accounts">
          <label>
            <Search size={17} aria-hidden="true" />
            <input className="ui-input" type="search" aria-label="Search trial accounts" placeholder="Company, code or email" maxLength={120}
              value={search} onChange={e => change({ search: e.target.value, page: 0 })} />
          </label>
          {showQuotes && <select className="ui-select" aria-label="Trial quote status" value={quote}
            onChange={e => change({ quote: e.target.value, page: 0 })}>
            {Object.entries(QUOTES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>}
        </div>
        <label className="ops-inline-actions mb-4">
          <input type="checkbox" checked={onlyStalled} onChange={event => change({ onlyStalled: event.target.checked, page: 0 })} />
          Stalled trials only
        </label>
        {byDecision && <p className="ws-card-blurb">
          {quote === 'blocked' ? 'A different request is waiting. Check it before changing the saved quote.' : 'These quotes need a second reviewer.'}
          {' '}Earliest decision deadline first. Times are in India.
        </p>}
        {onlyStalled && <p className="ws-card-blurb">These trials started 7 to 30 days ago and are still open. Nobody signed in after the first 24 hours. Check Renewals before calling.</p>}
        {within ? (
          <p className="ws-card-blurb">
            Only the trials that end in the next {within} days.{' '}
            <button type="button" className="ops-link" onClick={() => change({ page: 0, within: 0 })}>{onlyStalled ? 'Remove time limit' : 'Show every trial'}</button>
          </p>
        ) : null}
        {accountError ? <Err onRetry={loadAccounts}>{accountError}</Err> : !accounts ? (
          <Loading />
        ) : accounts.accounts.length === 0 ? (
          <div className="ws-empty" role="status">{filtered ? <>No matching trial accounts.{' '}
            <button className="ws-name-link" type="button" onClick={() => change({ search: '', quote: 'all', page: 0 })}>Clear trial filters</button>
          </> : within ? `No trial ends in the next ${within} days.` : onlyStalled ? 'No stalled trials right now.' : 'Nobody is on a trial right now.'}</div>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack ops-queue-table ops-trial-table">
              <caption className="sr-only">Accounts on a free trial, {byDecision ? 'earliest decision first' : 'soonest to end first'}</caption>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Owner</th>
                  <th>Trial ends</th>
                  <th>Last active</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {accounts.accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="ops-primary">
                      <button type="button" className="ws-name-link" onClick={() => openAccount(a.id)}>{a.title || a.name}</button>
                      <div className="ws-item-sub">{appsText(a.apps)}</div>
                      <div className="ws-item-sub ui-mono">{a.code || '—'}</div>
                    </td>
                    <td data-label="Owner">
                      <div>{a.owner?.name || '—'}</div>
                      <div className="ws-item-sub">{a.owner?.email || ''}</div>
                    </td>
                    <td data-label="Trial ends">
                      {day(a.trialEndsAt)}
                      {a.trialContact?.demo && <div className="ws-item-sub">{demoNotice(a.trialContact)}</div>}
                      {!a.trialDeclined && a.trialContact?.next && <div className="ws-item-sub">{trialNotice(a.trialContact)}</div>}
                      {a.trialDeclined && <div className="ws-item-sub">Follow-ups stopped for this trial</div>}
                      {a.suspended && <div className="ws-item-sub">Account suspended</div>}
                      <div className="ws-item-sub">{daysLeft(a.trialEndsAt, now)}</div>
                    </td>
                    <td data-label="Last active">{a.lastActiveAt ? ago(a.lastActiveAt) : 'Never'}</td>
                    <td className="ops-stack-actions num">
                      {showQuotes && a.trialQuote && go && <TrialQuote compact quote={a.trialQuote}
                        open={id => go('demos', quoteOrigin({ from: 'trials', ending, activity }), id)} />}
                      {billing && !a.suspended ? (
                        <span className="ops-trial-actions">
                          <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAction({ kind: 'extend', account: a })}>Extend trial</button>
                          {(!a.trialQuote || !go) && <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => openSubscription(a.id)}>Set up paid plan</button>}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {accounts ? <Pager page={page} pages={pages} onPage={page => change({ page })} /> : null}
      </Panel>

      <Panel title="Sign-ups from clor.in">
        <div className="ops-task-tools mb-4" role="search" aria-label="Filter sign-ups">
          <label>
            <Search size={17} aria-hidden="true" />
            <input className="ui-input" type="search" ref={signupSearch} aria-label="Search sign-ups" placeholder="Email or company" maxLength={100} value={q} onChange={e => change({ q: e.target.value, signupPage: 0 })} />
          </label>
          <select className="ui-select" aria-label="Sign-up status" value={status} onChange={e => change({ status: e.target.value, signupPage: 0 })}>
            {Object.entries(FILTERS).map(([key, label]) => <option key={key} value={key}>{label}{counts ? ` (${count(key)})` : ''}</option>)}
          </select>
        </div>
        {offer && <p className="ws-card-blurb">
          {offer.source === 'published'
            ? 'Trial length depends on the selected products and published plan.'
            : `A trial from clor.in runs ${offer.trialDays} days with ${offer.apps.map(a => a.name).join(', ')}. No prices are published yet.`}
        </p>}
        {signupError ? <Err onRetry={loadSignups}>{signupError}</Err> : !signups ? (
          <Loading />
        ) : signups.signups.length === 0 ? (
          <div className="ws-empty" role="status">{q || status !== 'all' ? <>No matching sign-ups. <button type="button" className="ws-name-link" onClick={() => change({ q: '', status: 'all', signupPage: 0 })}>Clear filters</button></> : 'No trial sign-ups yet.'}</div>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack ops-queue-table ops-trial-table">
              <caption className="sr-only">Trial sign-ups, newest first</caption>
              <thead>
                <tr>
                  <th className="ops-trial-date">Date</th>
                  <th>Email</th>
                  <th className="ops-trial-product">Asked for</th>
                  <th>Company</th>
                  <th>Status</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody ref={signupList}>
                {signups.signups.map((s) => {
                  const [label, tone] = SIGNUP_STATE[s.status] || [s.status, 'ws-pill'];
                  return (
                    <tr key={s.id}>
                      <td data-label="Date">
                        {day(s.createdAt)}
                        <div className="ws-item-sub">{ago(s.createdAt)}</div>
                      </td>
                      <td className="ops-primary">{s.email}</td>
                      <td data-label="Asked for">{s.app ? appName(s.app) : 'Choose at setup'}{s.planCode && <div className="ws-item-sub">{s.planCode}</div>}</td>
                      <td data-label="Company">
                        {s.status === 'CONFIRMED' && s.accountId ? (
                          <button type="button" className="ws-name-link" onClick={() => openAccount(s.accountId)}>{s.companyName || 'Open'}</button>
                        ) : (
                          '—'
                        )}
                        {s.status === 'CONFIRMED' ? <div className="ws-item-sub">{appsText(s.apps)}{s.trialDays ? ` · ${s.trialDays} days` : ''}</div> : null}
                      </td>
                      <td data-label="Status" data-signup-status={s.id} tabIndex={-1}>
                        <span className={tone}>{label}</span>
                        {s.status !== 'CONFIRMED' && s.expiresAt && <div className="ws-item-sub">{s.status === 'PENDING' ? 'Expires ' : 'Expired '}{dayTimeText(s.expiresAt)} IST</div>}
                        {s.lastSentAt && s.status !== 'CONFIRMED' && <div className="ws-item-sub">Last attempt {dayTimeText(s.lastSentAt)} IST · {s.sendCount} total</div>}
                      </td>
                      <td className="ops-stack-actions num">
                        {support && s.status !== 'CONFIRMED' ? <ResendButton key={s.updatedAt} signup={s} onDone={() => { reviewId.current = s.id; loadSignups(); }} /> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {signups && <Pager page={signupPage} pages={Math.ceil(signups.total / (signups.pageSize || 25))} onPage={signupPage => change({ signupPage })} />}
      </Panel>

      {action && billing && <TrialExtension account={action.account} onClose={() => setAction(null)} onDone={() => { setAction(null); loadAccounts(); }} />}
    </>
  );
}

function ResendButton({ signup, onDone }) {
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState('');
  const refresh = useRef(null);
  useLayoutEffect(() => { if (check) refresh.current?.focus(); }, [check]);

  const send = async () => {
    if (busy || check) return;
    setBusy(true);
    try {
      if (!await confirmDialog({
        title: 'Replace the trial link?',
        message: `Send a new setup link to ${signup.email}? The previous link will stop working immediately. Check whether the customer is still using it.`,
        confirmLabel: 'Replace and send',
      })) return;
      const result = await opsResendSignup(signup.id, signup.updatedAt);
      const row = result?.signup;
      if (row?.id !== signup.id || row.email !== signup.email || row.status !== 'PENDING' || row.sendCount !== signup.sendCount + 1) {
        setCheck('We could not confirm the new link. Check the latest attempt before sending another.');
      } else if (result.delivery === 'SENT') {
        notify.success('The mail service accepted the new link. The previous link no longer works.');
        onDone();
      } else {
        setCheck('The previous link is no longer valid. Check the email log for delivery or a retry before sending again.');
      }
    } catch (e) {
      if (e?.status === 409) setCheck(errorWords(e, 'replace the trial link'));
      else if (!e?.status || e.status === 408 || e.status >= 500) {
        setCheck('We could not confirm the change. Check the latest attempt before sending another link.');
      } else notify.error(errorWords(e, 'send the link'));
    } finally {
      setBusy(false);
    }
  };

  if (check || !signup.updatedAt) return <div>
    <p className="ws-item-sub" role="status">{check || 'Refresh for the latest sign-up details.'}</p>
    <button type="button" ref={refresh} className="ws-btn ws-btn--quiet ws-btn--small" onClick={onDone}>Refresh sign-ups</button>
  </div>;
  return (
    <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={busy} onClick={send}>Send link again</Button>
  );
}
