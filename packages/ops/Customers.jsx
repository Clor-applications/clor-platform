import { AttendanceAlerts } from './AttendanceAlerts';
import { dayText, dayTimeText } from '@ui/utils/errorWords';
import { invitationDeliveryLabel } from '@platform/admin/invitationDelivery';
import { SupportDraftSettings } from './SupportDraftSettings';
import { TrialExtension } from './TrialExtension';
import { useConnectionCheck } from '@ui/hooks/useConnectionCheck';
import { SyncReceipt } from '@ui/components/ui/SyncReceipt';
import { activityLabel } from './connectionActivity';
import { customerStatus, paymentCaution, unpaidOf } from './customerStatus';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronRight, Search } from '@ui/components/ui/lineIcons';

import { notify } from '@ui/components/ui/notify';
import { useQueueView } from './useQueue';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { PageHead, Panel, ago } from '../../apps/admin/src/screens/wsKit';
import { InvoiceStatus } from '../../apps/admin/src/screens/InvoiceDocument';
import { inr } from './money';
import { units } from './CustomPlans';
import { Limits } from './Limits';
import { SupportAccess } from './SupportAccess';
import { CustomerNotes } from './CustomerNotes';
import { PhoneRule, PinnedNotes } from './PinnedNotes';
import { TrialQuote } from './TrialQuote';
import { DealDrawer } from './Deals';
import { ADD_ONS, APP_NAMES, Empty, Err, Loading, Pager, REASON, ReasonDrawer, SELLABLE, Tabs, appsText, day, errorWords, hostedIn, may, reasonShort, when } from './kit';
import { STATE_WORD } from './statusLabels';
import {
  opsAccount,
  opsAccountEntitlements,
  opsAccounts,
  opsCancelSubscription,
  opsChangeApps,
  opsCustomerActivity,
  opsCustomerConnections,
  opsCustomerPayments,
  opsCustomerRequests,
  opsCustomerUsers,
  opsGrantPlan,
  opsInvoices,
  opsReinstate,
  opsReopenSubscription,
  opsResendInvitation,
  opsResetAuthenticator,
  opsRetryEmails,
  opsUnlockUser,
  opsSendResetLink,
  opsSignOutEverywhere,
  opsSuspend,
  opsTags,
  opsSeatChanges,
  opsTakeBackSeats,
  opsEndAddOn,
} from './api';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Customers (operator console; roadmap item 13): every customer account, and
 * one page for each with what CLOR staff need to look after it. Account
 * metadata only, never a customer's books, people or payroll. Every change
 * asks why, takes an authenticator code, and goes in the audit log and the
 * customer's own security record.
 */

/* What a customer's state is called on the console. */
const STATUS = {
  active: 'Active',
  trialing: 'Trial',
  past_due: 'Overdue',
  overdue: 'Overdue',
  paused: 'Paused',
  cancelled: 'Cancelled',
  legacy: 'Active (older account)',
  'no-plan': 'No plan',
  suspended: 'Suspended',
};
const FILTERS = [
  ['all', 'All'],
  ['new-week', 'Joined in the last 7 full days'],
  ['trialing', 'Trial'],
  ['ending', 'Trial ends in the next 7 days'],
  ['stalled', 'Stalled trials'],
  ['quiet', 'Quiet accounts'],
  ['active', 'Active'],
  ['subscribed', 'Active subscriptions'],
  ['legacy', 'Older accounts with no plan'],
  ['overdue', 'Overdue'],
  ['suspended', 'Suspended'],
  ['cancelled', 'Cancelled'],
  /* Active with no paid period: not invoiced, never lapses. Staff check each is meant to be so. */
  ['no-end', 'Active, no end date'],
];

export function StatusPill({ status }) {
  const tone =
    status === 'active' || status === 'legacy'
      ? 'ws-pill ws-pill--ok'
      : status === 'suspended' || status === 'past_due' || status === 'overdue'
        ? 'ws-pill ws-pill--danger'
        : status === 'trialing'
          ? 'ws-pill ws-pill--warn'
          : status === 'cancelled' || status === 'no-plan'
            ? 'ws-pill ws-pill--off'
            : 'ws-pill';
  return <span className={tone}>{STATUS[status] || status}</span>;
}

/* An account that is paid up and running is the expected state: no tag on its row (DESIGN.md "Status tags"). */
const isNormal = (status) => status === 'active' || status === 'legacy';
function RowStatus({ status }) {
  return isNormal(status) ? <span className="ws-item-sub">{STATUS[status]}</span> : <StatusPill status={status} />;
}

const planWords = (a) => (a.plan === 'no-plan' || a.plan === 'legacy' ? '—' : a.interval === 'year' ? 'Yearly' : a.interval === 'month' ? 'Monthly' : a.byHand ? 'Set by hand' : 'Through payments');

/* ------------------------------------------------------------------ list */
/* How a customer is doing (server: services/opsAccountHealth.ts). Colour is never alone: the word is always there. */
const HEALTH = { risk: ['At risk', 'danger'], watch: ['Watch', 'warn'], good: ['Good', 'ok'] };
const HEALTH_PART = { payment: 'Payment', support: 'Support', usage: 'Usage' };

/** In a list: a tag only when something is wrong, with the worst reason under it. A customer doing well shows no tag. */
function HealthCell({ health }) {
  if (!health) return <span className="ws-item-sub">—</span>;
  if (health.level === 'good') return <span className="ws-item-sub">Good</span>;
  const worst = health.reasons.find((r) => r.level === health.level);
  return (
    <>
      <span className={`ws-pill ws-pill--${HEALTH[health.level][1]}`}>{HEALTH[health.level][0]}</span>
      {worst ? <div className="ws-item-sub" style={{ whiteSpace: 'normal' }}>{worst.text}</div> : null}
    </>
  );
}

/** On the customer's page: the word, then each of the three reasons and, where there is one, what to do next. */
const HEALTH_LINKS = { payment: ['money', 'View billing'], support: ['requests', 'View requests'], usage: ['activity', 'View activity'] };
function HealthPanel({ health, setTab }) {
  if (!health) return null;
  const [word, tone] = HEALTH[health.level];
  return (
    <section className="ops-health" aria-label="How this customer is doing">
      <p className="ops-health-head">
        <span className={`ws-pill ws-pill--${tone}`}>{word}</span>
        <span className="ws-item-sub">{health.level === 'good' ? 'Nothing needs you here.' : 'The reasons, and what to do next:'}</span>
      </p>
      <ul className="ops-health-list">
        {health.reasons.map((r) => (
          <li key={r.key}>
            <span className="ops-health-part">{HEALTH_PART[r.key] || r.key}</span>
            <span className={r.level === 'good' ? 'ws-item-sub' : 'ops-ink'}>{r.text}</span>
            {r.action && <div className="ops-health-action">
              <span>{r.action}</span>
              {HEALTH_LINKS[r.key] && <div><button type="button" className="ops-link" onClick={() => setTab(HEALTH_LINKS[r.key][0])}>{HEALTH_LINKS[r.key][1]}</button></div>}
            </div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Customers({ initialStatus = 'all', initialTag = '', openCustomer, views }) {
  const [view, setView] = useQueueView(views, 'customers', JSON.stringify([initialStatus, initialTag]), { q: '', status: FILTERS.some(([key]) => key === initialStatus) ? initialStatus : 'all', tag: initialTag, page: 0, sort: 'created' });
  const [response, setResponse] = useState(null);
  const [tags, setTags] = useState([]);
  const [tick, setTick] = useState(0);
  const pending = response?.view !== view || response?.tick !== tick;
  const data = pending ? null : response.data;
  const error = pending ? '' : response.error;
  const filtered = Boolean(view.q.trim() || view.status !== 'all' || view.tag);
  const setFilter = (patch) => setView((current) => ({ ...current, ...patch, page: 0 }));

  useEffect(() => {
    opsTags().then((r) => setTags(r.tags || [])).catch(() => setTags([]));
  }, []);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      const { q, status, page, sort, tag } = view;
      opsAccounts({ q: q.trim(), status, page, sort, ...(tag ? { tag } : {}) })
        .then((result) => { if (live) setResponse({ view, tick, data: result }); })
        .catch((failure) => {
          if (live) setResponse({ view, tick, error: errorWords(failure, 'load the accounts') });
        });
    }, view.q.trim() ? 200 : 0);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [view, tick]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  useEffect(() => {
    if (data && view.page >= pages) setView(current => ({ ...current, page: pages - 1 }));
  }, [data, view.page, pages, setView]);
  const accounts = data && (view.sort === 'health' ? data.accounts : exceptionsFirst(data.accounts, (a) => !isNormal(customerStatus(a.plan, a.trialEndsAt))));
  return (
    <>
      <PageHead
        title="Accounts"
        description="Every customer account. Open one to see its companies, subscription, users and support access."
        counts={data ? `${data.total.toLocaleString('en-IN')} ${data.total === 1 ? 'account' : 'accounts'}` : null}
      />
      {view.status === 'new-week' && <p className="ws-card-blurb">Accounts created in the seven days through yesterday, India time. Check setup progress and recent contact before offering help.</p>}
      {view.status === 'subscribed' && <p className="ws-card-blurb">Active subscriptions include manual plans. Check billing before confirming payment.</p>}
      {view.status === 'legacy' && <p className="ws-card-blurb">These accounts have unrestricted access without a subscription. Confirm which apps the customer needs before changing access.</p>}
      {view.status === 'quiet' && <p className="ws-card-blurb">Active subscriptions with no sign-in in the last 14 days, including accounts nobody has used yet.</p>}
      {view.status === 'stalled' && <p className="ws-card-blurb">Unexpired trials started 7 to 30 days ago with no sign-in after the first 24 hours. Check contact preferences before calling.</p>}
      <div className="ops-list-panel">
        <div className="ops-account-toolbar" role="search" aria-label="Filter accounts">
          <label className="ops-account-search">
            <span className="ops-account-filter-label">Search customers</span>
            <span className="ops-account-search-input">
              <Search size={16} aria-hidden="true" />
              <input
                className="ui-input" type="search" value={view.q} maxLength={120}
                onChange={(event) => setFilter({ q: event.target.value })}
                placeholder="Name, account ID or owner email"
              />
            </span>
          </label>
          <div className="ops-account-filter">
            <label className="ops-account-filter-label" htmlFor="ops-account-status">Status</label>
            <select id="ops-account-status" className="ui-select" value={view.status} onChange={(event) => setFilter({ status: event.target.value })}>
              {FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
          <div className="ops-account-filter">
            <label className="ops-account-filter-label" htmlFor="ops-account-sort">Order</label>
            <select id="ops-account-sort" className="ui-select" value={view.sort} onChange={(event) => setFilter({ sort: event.target.value })}>
              <option value="created">Newest first</option>
              <option value="health">Worst first</option>
            </select>
          </div>
          {tags.length || view.tag ? (
            <div className="ops-account-filter ops-account-tag">
              <label className="ops-account-filter-label" htmlFor="ops-account-tag">Tag</label>
              <select id="ops-account-tag" className="ui-select" value={view.tag} onChange={(event) => setFilter({ tag: event.target.value })}>
                <option value="">Any tag</option>
                {view.tag && !tags.some((t) => t.tag === view.tag) ? <option value={view.tag}>{view.tag}</option> : null}
                {tags.map((t) => <option key={t.tag} value={t.tag}>{`${t.tag} (${t.customers})`}</option>)}
              </select>
            </div>
          ) : null}
        </div>
        {filtered ? <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setFilter({ q: '', status: 'all', tag: '' })}>Clear filters</button> : null}
        <Err onRetry={() => setTick((n) => n + 1)}>{error}</Err>
        {pending ? (
          <Loading label="Loading accounts…" />
        ) : !accounts ? null : accounts.length === 0 ? (
          <div className="ws-empty">
            <p>{filtered ? 'No accounts match these filters.' : 'No accounts yet.'}</p>
          </div>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-account-table" role="table">
              <caption className="sr-only">Customer accounts</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" data-account-col="account">Account</th>
                  <th role="columnheader" scope="col" data-account-col="state">Status</th>
                  <th role="columnheader" scope="col" data-account-col="health">Health</th>
                  <th role="columnheader" scope="col" data-account-col="owner">Owner</th>
                  <th role="columnheader" scope="col" data-account-col="plan">Plan and apps</th>
                  <th role="columnheader" scope="col" data-account-col="size" className="hidden md:table-cell">Size</th>
                  <th role="columnheader" scope="col" data-account-col="seen" className="hidden md:table-cell">Last sign-in</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {accounts.map((a) => {
                  const status = customerStatus(a.plan, a.trialEndsAt);
                  const trial = a.plan === 'trialing';
                  const periodEnd = trial ? a.trialEndsAt : a.renewsAt;
                  const periodLabel = trial ? (status === 'overdue' ? 'Trial ended' : 'Trial ends') : 'Period end';
                  return (
                    <tr key={a.id} role="row" className="ops-account-row">
                      <td role="cell" data-account-col="account">
                        <button type="button" className="ws-link ops-account-open" onClick={() => openCustomer(a.id)}>
                          {a.title || a.name}
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        <div className="ws-item-sub ui-mono">{a.code || '—'}</div>
                        {view.status === 'new-week' && a.createdAt && <div className="ws-item-sub">Joined {dayText(a.createdAt)}</div>}
                        {a.tags?.length ? (
                          <div className="ops-account-tags">
                            {a.tags.map((tag) => <span key={tag} className="ws-pill">{tag}</span>)}
                          </div>
                        ) : null}
                      </td>
                      <td role="cell" data-account-col="state">
                        <span className="ops-account-field-name" aria-hidden="true">Status</span>
                        <RowStatus status={status} />
                        {trial && a.trialDeclined && <div className="ws-item-sub">Follow-ups stopped for this trial</div>}
                      </td>
                      <td role="cell" data-account-col="health">
                        <span className="ops-account-field-name" aria-hidden="true">Health</span>
                        <HealthCell health={a.health} />
                      </td>
                      <td role="cell" data-account-col="owner">
                        <span className="ops-account-field-name" aria-hidden="true">Owner</span>
                        <div>{a.owner?.name || '—'}</div>
                        <div className="ws-item-sub">{a.owner?.email || ''}</div>
                      </td>
                      <td role="cell" data-account-col="plan">
                        <span className="ops-account-field-name" aria-hidden="true">Plan and apps</span>
                        <div>{planWords(a)}</div>
                        {a.cancelAtPeriodEnd && a.plan !== 'cancelled' && <div className="ws-item-sub">Renewal off</div>}
                        <div className="ws-item-sub">{appsText(a.apps)}</div>
                        {periodEnd ? <div className="ws-item-sub tabular-nums">{periodLabel} {dayText(periodEnd)}</div> : null}
                      </td>
                      <td role="cell" data-account-col="size" className="hidden md:table-cell tabular-nums">
                        <div>{a.companies} {a.companies === 1 ? 'company' : 'companies'}</div>
                        <div className="ws-item-sub">{a.users} {a.users === 1 ? 'user' : 'users'}</div>
                      </td>
                      <td role="cell" data-account-col="seen" className="hidden md:table-cell">{a.lastActiveAt ? ago(a.lastActiveAt) : 'Never'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data ? <Pager page={view.page} pages={pages} onPage={(page) => setView((v) => ({ ...v, page }))} /> : null}
      </div>
    </>
  );
}

/* ------------------------------------------------------------ one customer */
const TABS = [
  ['overview', 'Overview'],
  ['subscription', 'Subscription'],
  ['limits', 'Limits'],
  ['money', 'Invoices and payments'],
  ['requests', 'Requests'],
  ['users', 'Users'],
  ['connections', 'Connections'],
  ['access', 'Support access'],
  ['notes', 'Notes'],
  ['activity', 'Timeline'],
];

export function CustomerPage({ id, tab: asked, role, back, backLabel = 'Accounts', work, setTab, openDemo, openLink = () => {}, openDenials, openOrgs }) {
  /* An old or mistyped link opens the overview rather than an empty page. */
  const tab = TABS.some(([k]) => k === asked) ? asked : 'overview';
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const readNumber = useRef(0);
  const load = useCallback(() => {
    const request = ++readNumber.current;
    opsAccount(id)
      .then(r => {
        if (request !== readNumber.current) return;
        setError('');
        setD({ ...r, loadedAt: Date.now() });
      })
      .catch(e => {
        if (request !== readNumber.current) return;
        setD(null);
        setError(errorWords(e, 'load this account'));
      });
  }, [id]);
  useEffect(load, [load]);
  /* The account's invoices, fetched once when the page opens: the line under the name says what is unpaid, and the Invoices and payments tab lists the same rows. */
  const [got, setInv] = useState(null);
  const [invTick, setInvTick] = useState(0);
  useEffect(() => {
    let live = true;
    opsInvoices({ accountId: id })
      .then((r) => live && setInv({ forId: id, balance: r?.balance, invoices: r?.invoices || [], hasMore: Boolean(r?.hasMore) }))
      .catch((e) => live && setInv({ forId: id, error: errorWords(e, 'load the invoices') }));
    return () => {
      live = false;
    };
  }, [id, invTick]);
  const reloadInvoices = useCallback(() => {
    setInv(null);
    setInvTick((n) => n + 1);
  }, []);
  /* Another account's rows never show while this one's are on their way. */
  const inv = got?.forId === id ? got : null;

  if (!d) return error ? <Err onRetry={() => { setError(''); load(); }}>{error}</Err> : <Loading />;
  const a = d.account;
  const s = d.subscription;
  const name = a.title || a.name;
  const plan = a.suspendedAt ? 'suspended' : s ? customerStatus(s.status, s.trialEndsAt) : a.legacyUnrestrictedAt ? 'legacy' : 'no-plan';
  const owner = d.members.find((m) => m.role === 'OWNER');
  /* The next date that matters, read without opening the Subscription tab. Open tickets are not here: the account payload carries no count. */
  const trialFact = !s?.cancelAtPeriodEnd && s?.status === 'trialing' && s.trialEndsAt ? `trial ${customerStatus(s.status, s.trialEndsAt) === 'overdue' ? 'ended' : 'ends'} ${dayText(s.trialEndsAt)}` : null;
  const cancelling = Boolean(s?.cancelAtPeriodEnd) && s.status !== 'cancelled';
  const end = s?.status === 'trialing' ? s.trialEndsAt : s?.currentPeriodEnd;
  const renewFact = s?.status === 'active' && s.currentPeriodEnd && !cancelling ? `renews ${dayText(s.currentPeriodEnd)}` : null;
  const owed = unpaidOf(inv?.invoices, inv?.balance);
  return (
    <>
      <div>
        <button type="button" className="ops-back" onClick={back}>
          <ArrowLeft size={14} aria-hidden="true" /> {backLabel}
        </button>
      </div>
      <PageHead
        title={name}
        description={a.ownerName && a.ownerName !== name ? `Owner: ${a.ownerName}` : null}
        actions={
          tab !== 'subscription' && may(role, 'BILLING', 'SALES') ? (
            <button type="button" className="ws-btn ws-btn--primary" onClick={() => setTab('subscription')}>
              Change subscription
            </button>
          ) : null
        }
      />
      <div className="ops-id-line">
        <span className="tabular-nums">{a.code || '—'}</span>
        <span>{d.companies.length} {d.companies.length === 1 ? 'company' : 'companies'}</span>
        <span>{d.members.length} {d.members.length === 1 ? 'user' : 'users'}</span>
        {owner?.email ? <span>owner {owner.email}</span> : null}
        {trialFact ? <span className="tabular-nums">{trialFact}</span> : null}
        {renewFact ? <span className="tabular-nums">{renewFact}</span> : null}
        {owed.amount ? <span className="tabular-nums">{inr(owed.amount)} unpaid{inv?.hasMore && !inv.balance ? ' on this page' : ''}</span> : null}
      </div>
      <div className="ops-pills">
        <StatusPill status={plan} />
        {s?.apps?.length ? <span className="ws-pill">{appsText(s.apps)}</span> : null}
        {cancelling ? <span className="ws-pill ws-pill--warn">Renewal off{end ? ` · ${s.status === 'trialing' ? 'Trial' : 'Period'} ${Date.parse(end) <= d.loadedAt ? 'ended' : 'ends'} ${dayText(end)}` : ''}</span> : null}
        {a.legacyUnrestrictedAt && !s ? <span className="ws-pill ws-pill--warn">No plan: every app open</span> : null}
      </div>
      <HealthPanel health={d.health} setTab={setTab} />
      {(d.incidents || []).map((i) => (
        <p key={i.id} className="ws-notice" role="status">
          <span className="ws-pill ws-pill--warn">{i.kind === 'MAINTENANCE' ? 'Maintenance' : 'Open incident'}</span> This customer is hit by “{i.title}” ({STATE_WORD[i.state] || i.state}, since {when(i.startsAt)}). {i.owner ? `${i.owner} is handling it.` : 'Nobody is handling it yet.'}{' '}
          <button type="button" className="ops-link" onClick={() => openLink({ page: 'status' })}>Open the status page posts</button>
        </p>
      ))}
      {s?.status === 'active' && !s.currentPeriodEnd && !a.suspendedAt ? (
        <p className="ws-notice" role="status">
          <span className="ws-pill ws-pill--warn">No end date</span> This account is active with no paid period, so it is never invoiced and never lapses. That is right for a free grant. If the customer should pay, set the period under Subscription.
        </p>
      ) : null}
      {a.suspendedAt ? (
        <p className="ws-notice" role="status">
          Suspended on {day(a.suspendedAt)}: {a.suspendedReason}. Nobody in this account can open any of its companies until it is resumed.
        </p>
      ) : null}
      {tab !== 'notes' ? <PinnedNotes id={id} onOpen={() => setTab('notes')} /> : null}
      <Tabs label={name} tabs={TABS} value={tab} onChange={setTab} />
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="grid gap-8">
        {tab === 'overview' && work}
        {tab === 'overview' ? <Overview d={d} plan={plan} setTab={setTab} role={role} openDenials={openDenials} openOrgs={openOrgs} /> : null}
        {tab === 'subscription' ? <Subscription d={d} name={name} plan={plan} role={role} reload={() => { setD(null); load(); }} openDemo={openDemo} openInvoice={(invoiceId) => openLink({ page: 'invoices', id: invoiceId })} /> : null}
        {tab === 'limits' ? <Limits id={id} name={name} role={role} /> : null}
        {tab === 'money' ? <Money id={id} inv={inv} setInv={setInv} reloadInvoices={reloadInvoices} openInvoice={(invoiceId) => openLink({ page: 'invoices', id: invoiceId })} /> : null}
        {tab === 'requests' ? <Requests id={id} openDemo={openDemo} openLink={openLink} /> : null}
        {tab === 'users' ? (
          <>
            <PhoneRule />
            <Users key={id} id={id} role={role} name={name} />
          </>
        ) : null}
        {tab === 'connections' ? <Connections key={id} id={id} role={role} customer={name} /> : null}
        {tab === 'access' ? <SupportAccess id={id} companies={d.companies} role={role} /> : null}
        {tab === 'notes' ? <CustomerNotes id={id} role={role} /> : null}
        {tab === 'activity' ? <Timeline id={id} openLink={openLink} /> : null}
      </div>
    </>
  );
}

function Facts({ rows }) {
  return (
    <dl className="ops-facts">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/* Shortcuts to where each support job lives on this page; every one still asks why and goes in the audit log. */
const SUPPORT_JOBS = [
  ['users', 'Reset a password or sign someone out', 'Users', ['SUPPORT']],
  ['subscription', 'Extend trial, change apps, suspend', 'Reason', ['BILLING', 'SALES', 'SUPPORT']],
  ['access', 'Ask to look inside a company', 'Customer approves', ['SUPPORT']],
  ['connections', 'Send failed emails again', 'Reason', ['SUPPORT']],
];

/* Seats in use at or above this share of those bought reads "Near seats". */
const NEAR_SEATS = 0.9;
const APP_INITIAL = { accounting: 'B', people: 'P', payroll: '₹', attendance: 'A', projects: 'Pr' };
function seatStanding(a) {
  if (!a.owned) return ['Not on their plan', 'ws-pill ws-pill--off'];
  if (a.standing === 'lapsed') return ['Lapsed', 'ws-pill ws-pill--danger'];
  if (a.seatsBought && a.seatsUsed != null && a.seatsUsed >= a.seatsBought) return ['At seat limit', 'ws-pill ws-pill--danger'];
  if (a.seatsBought && a.seatsUsed != null && a.seatsUsed >= a.seatsBought * NEAR_SEATS) return ['Near seats', 'ws-pill ws-pill--warn'];
  return ['Good', 'ws-pill ws-pill--ok'];
}
const TIER = { FULL: 'Full', GROWTH: 'Growth', STARTER: 'Starter', LITE: 'Lite', PRO: 'Pro' };
const ago2 = (d) => {
  const t = new Date(d);
  const today = new Date();
  return t.toDateString() === today.toDateString() ? t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : ago(d);
};

/** The entitlement panel (R&D CLOR-06): how access is decided here, seats per app, and the latest refusals. */
function Entitlements({ id, d, openDenials, children }) {
  const [e, setE] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.resolve(opsAccountEntitlements(id))
      .then((r) => live && r && setE(r))
      .catch((err) => live && setError(errorWords(err, 'load what this account can open')));
    return () => {
      live = false;
    };
  }, [id, tick]);
  /* The organizations (children) show whatever happens to this panel. */
  if (error || !e)
    return (
      <>
        {error ? <Err onRetry={() => { setError(''); setTick((n) => n + 1); }}>{error}</Err> : <Loading />}
        {children}
      </>
    );
  const plan = e.planName ? `${e.planName}${e.interval ? ` · ${e.interval === 'year' ? 'yearly' : 'monthly'}` : ''}` : null;
  return (
    <>
      <div className="ops-entitlement" data-tone={e.legacyFailOpen ? undefined : 'ok'} role="note">
        <AlertTriangle size={16} aria-hidden="true" />
        <strong>{e.legacyFailOpen ? 'Access: older account, every app open' : e.explicit ? 'Access: follows their subscription' : 'Access: no subscription, every app closed'}</strong>
        <span>
          A person can open something only if they belong to the company, their role allows it, the subscription covers it, the feature is on and a seat is free.{' '}
          {e.legacyFailOpen
            ? 'This older account has no plan, so every app is open to it until it moves to one.'
            : e.explicit
              ? 'Apps open and close with the subscription.'
              : 'Without a subscription, nobody in this account can open any app.'}
        </span>
        {openDenials ? (
          <button type="button" className="ops-link" onClick={() => openDenials(d.account.id)}>
            See every refusal for this account →
          </button>
        ) : null}
      </div>
      <section className="ops-section" aria-labelledby="ops-seats">
        <h2 id="ops-seats" className="ops-h2">Subscription and seats</h2>
        <div className="ws-table-wrap">
          <table className="ws-table">
            <caption className="sr-only">Apps, seats and standing</caption>
            <thead>
              <tr>
                <th>App</th>
                <th className="hidden md:table-cell">Ownership</th>
                <th className="num">Seats</th>
                <th>Standing</th>
              </tr>
            </thead>
            <tbody>
              {e.apps.map((a) => {
                const [word, cls] = seatStanding(a);
                return (
                  <tr key={a.app}>
                    <td>
                      <span className="ops-app" data-owned={a.owned ? 'true' : 'false'}>
                        <span className="ops-app-mark" aria-hidden="true" style={{ '--app': `var(--app-${a.app})` }}>
                          {APP_INITIAL[a.app] || a.name[0]}
                        </span>
                        {APP_NAMES[a.app] || a.name}
                      </span>
                    </td>
                    <td className="hidden md:table-cell">
                      {!a.owned ? <span className="ws-item-sub">Not owned</span> : e.legacyFailOpen ? 'Older account, every app' : [plan || 'Set by hand', a.tier ? `${TIER[a.tier] || a.tier} tier` : null].filter(Boolean).join(' · ')}
                    </td>
                    <td className="num" title={a.app !== 'accounting' && a.owned ? 'Employees are counted inside the app, not here' : undefined}>
                      {!a.owned ? '—' : a.seatsBought ? `${a.seatsUsed ?? '—'} / ${a.seatsBought}` : a.seatsUsed != null ? `${a.seatsUsed} ${a.seatsUsed === 1 ? 'user' : 'users'}` : 'Not metered'}
                    </td>
                    <td>
                      <span className={cls} title={a.reason || undefined}>{word}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {children}
      <section className="ops-section" aria-labelledby="ops-denials">
        <h2 id="ops-denials" className="ops-h2">Recently refused</h2>
        {e.denials.length ? (
          <div className="ws-table-wrap">
            <table className="ws-table">
              <caption className="sr-only">Recent refusals in this account</caption>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Reason</th>
                  <th className="hidden md:table-cell">Request ID</th>
                </tr>
              </thead>
              <tbody>
                {e.denials.map((x) => (
                  <tr key={x.id}>
                    <td className="tabular-nums" title={when(x.at)}>{ago2(x.at)}</td>
                    <td>{x.who?.name || x.who?.email || 'Someone signed in'}</td>
                    <td title={REASON[x.code] || undefined}>
                      <span>{reasonShort(x.code)}</span>
                    </td>
                    <td className="hidden md:table-cell tabular-nums ops-clip" style={{ maxWidth: 200 }}>{x.requestId || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ws-card-blurb">Nobody in this account has been refused in the last 30 days.</p>
        )}
      </section>
    </>
  );
}

function Overview({ d, plan, setTab = () => {}, role, openDenials, openOrgs }) {
  const [draftOrg, setDraftOrg] = useState('');
  const selected = d.companies.find(c => c.id === draftOrg);
  const owners = d.members.filter((m) => m.role === 'OWNER');
  const s = d.subscription;
  const jobs = SUPPORT_JOBS.filter(([, , , roles]) => may(role, ...roles));
  return (
    <div className="ops-detail">
      <div className="ops-detail-main">
        <Entitlements id={d.account.id} d={d} openDenials={openDenials}>
          <section className="ops-section" aria-labelledby="ops-companies">
            <div className="ops-section-head">
              <h2 id="ops-companies" className="ops-h2">Companies ({d.companies.length})</h2>
              {openOrgs && d.companies.length ? (
                <button type="button" className="ops-link" onClick={() => openOrgs(d.account.id)}>
                  GSTIN and apps →
                </button>
              ) : null}
            </div>
            {d.companies.length ? (
              <div className="ws-table-wrap">
                <table className="ws-table">
                  <caption className="sr-only">Companies</caption>
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th className="hidden md:table-cell">Company ID</th>
                      <th className="num">Members</th>
                      <th className="hidden md:table-cell">Since</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.companies.map((c) => (
                      <tr key={c.id}>
                        <td style={{ whiteSpace: 'normal' }}>
                          <span className="ops-strong">{c.name}</span>
                          {role === 'SUPER_ADMIN' && <div>
                            <button type="button" className="ops-link" aria-expanded={draftOrg === c.id}
                              onClick={() => setDraftOrg(draftOrg === c.id ? '' : c.id)}>
                              {draftOrg === c.id ? 'Close draft settings' : 'Support draft settings'}
                            </button>
                          </div>}
                          {c.branches?.length ? (
                            <div className="ws-item-sub">Branches: {c.branches.map((b) => `${b.name}${b.state ? ` (${b.state})` : ''}`).join(', ')}</div>
                          ) : null}
                        </td>
                        <td className="hidden md:table-cell tabular-nums">{c.code || '—'}</td>
                        <td className="num">{c.people}</td>
                        <td className="hidden md:table-cell">{day(c.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="ws-card-blurb">No company yet. The owner makes one when they first sign in.</p>
            )}
          </section>
        </Entitlements>
        {role === 'SUPER_ADMIN' && selected && <SupportDraftSettings accountId={d.account.id} company={selected} />}
      </div>
      <aside className="ops-detail-side">
        <section className="ops-card" aria-labelledby="ops-account-facts">
          <h2 id="ops-account-facts" className="ops-h2">Account</h2>
          <Facts
            rows={[
              ['Account ID', <span key="c" className="tabular-nums">{d.account.code || '—'}</span>],
              ['Owner', owners.length ? owners.map((o) => <div key={o.userId}>{o.name || '—'} · <a href={`mailto:${o.email}`}>{o.email}</a></div>) : '—'],
              ['Status', <StatusPill key="s" status={plan} />],
              ['Apps on', s ? appsText(s.apps) : d.account.legacyUnrestrictedAt ? 'Every app (older account)' : 'None'],
              ...(s?.deal?.planName
                ? [
                    ['Plan', `${s.deal.planName}${s.billingInterval ? ` · ${s.billingInterval === 'year' ? 'yearly' : 'monthly'}` : ''}`],
                    ['MRR', <span key="m" className="tabular-nums">{inr(s.billingInterval === 'year' ? Math.round(s.deal.amount / 12) : s.deal.amount)}</span>],
                  ]
                : []),
              ['Users', <span key="u" className="tabular-nums">{d.members.length}</span>],
              ['Created', day(d.account.createdAt)],
              ['Last activity', d.lastActiveAt ? `${ago(d.lastActiveAt)} (${when(d.lastActiveAt)})` : 'Nobody has signed in yet'],
            ]}
          />
        </section>
        {jobs.length ? (
          <section className="ops-card" aria-labelledby="ops-support-jobs">
            <h2 id="ops-support-jobs" className="ops-h2">Support actions</h2>
            <div className="ops-jobs">
              {jobs.map(([k, label, hint]) => (
                <button key={k} type="button" className="ops-job" onClick={() => setTab(k)}>
                  <span>{label}</span>
                  <span className="ops-job-hint">{hint}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </aside>
    </div>
  );
}

/* ----------------------------------------------------------- subscription */
/* People carries Attendance: ticking People ticks Attendance and holds it there. */
const withIncluded = (set) => {
  const n = new Set(set);
  if (n.has('people')) n.add('attendance');
  return n;
};
const toggle = (set, k) => {
  const n = new Set(set);
  if (n.has(k)) n.delete(k);
  else n.add(k);
  return n;
};

const ACTIONS = {
  trial: { label: 'Extend trial', roles: ['BILLING', 'SALES'] },
  apps: { label: 'Change apps', title: 'Change apps', confirm: 'Change apps', roles: ['BILLING'] },
  deal: { label: 'New subscription', roles: ['BILLING'] },
  plan: { label: 'Free plan by hand', title: 'Set a free plan by hand', confirm: 'Set plan', roles: ['BILLING'] },
  suspend: { label: 'Suspend', title: 'Suspend this customer', confirm: 'Suspend', roles: ['SUPPORT', 'BILLING'], tone: 'danger' },
  resume: { label: 'Resume', title: 'Resume this customer', confirm: 'Resume', roles: ['SUPPORT', 'BILLING'] },
  cancel: { label: 'Cancel subscription now', title: 'End access now?', confirm: 'Cancel now', roles: ['BILLING'], tone: 'danger' },
  reopen: { label: 'Reopen', title: 'Reopen the subscription', confirm: 'Reopen', roles: ['BILLING'] },
};

function Subscription({ d, name, plan, role, reload, openDemo, openInvoice }) {
  const a = d.account;
  const s = d.subscription;
  const [action, setAction] = useState(null);
  const [apps, setApps] = useState(new Set());
  const [trialDays, setTrialDays] = useState(30);
  const validTrial = /^\d+$/.test(trialDays) && Number(trialDays) >= 1 && Number(trialDays) <= 365;
  const [status, setStatus] = useState('trialing');
  const [dealOpen, setDealOpen] = useState(false);
  /* Any field in the panel changed since it opened: closing it then asks first. */
  const [touched, setTouched] = useState(false);
  const touch = (fn) => (...args) => {
    setTouched(true);
    fn(...args);
  };
  const openAction = (k) => {
    if (k === 'deal') return setDealOpen(true);
    setTouched(false);
    if (k === 'apps') setApps(withIncluded(new Set(s?.apps || [])));
    if (k === 'plan') setApps(new Set(['accounting']));
    setAction(k);
  };

  const can = (k) => may(role, ...ACTIONS[k].roles);
  const offered = [
    can('deal') ? 'deal' : null,
    !s && can('plan') ? 'plan' : null,
    s?.status === 'trialing' && can('trial') ? 'trial' : null,
    s && s.status !== 'cancelled' && can('apps') ? 'apps' : null,
    s && s.status !== 'cancelled' && can('cancel') ? 'cancel' : null,
    s?.status === 'cancelled' && can('reopen') ? 'reopen' : null,
    a.suspendedAt ? (can('resume') ? 'resume' : null) : can('suspend') ? 'suspend' : null,
  ].filter(Boolean);

  const what = {
    apps: `Apps and add-ons added are switched on for every company ${name} has; those taken away are switched off. Their data stays. One added comes in free, so it waits in Approvals until a colleague approves it; taking one away is done at once.`,
    plan: `Gives ${name} a plan by hand: a free trial, or active for a deal paid outside CLOR. Only CLOR can set a plan by hand. A trial of up to 90 days is set at once; apps given free for good wait in Approvals until a colleague approves them.`,
    suspend: `Suspending ${name} stops everyone in it from opening any of its companies, to read or to change anything, until you resume. They are told CLOR suspended it and to contact support. Their data stays.`,
    resume: `Everyone in ${name} can sign in and work again.`,
    cancel: `This stops access immediately for every company on ${name}’s account. ${s?.cancelAtPeriodEnd ? 'Renewal is already off.' : 'For a stop at the end of the period, ask the owner to turn off renewal in Admin Centre.'} Only continue for a confirmed immediate cancellation. The account, records and existing invoices stay.`,
    reopen: `Restores ${name}’s subscription for every company. ${s?.trialEndsAt && Date.parse(s.trialEndsAt) > d.loadedAt ? 'The remaining trial resumes.' : s?.currentPeriodEnd && Date.parse(s.currentPeriodEnd) > d.loadedAt ? 'The paid period resumes with renewal enabled.' : 'The plan becomes active without an end date. Confirm the terms with Billing first.'}`,
  };

  const run = async (reason) => {
    const id = a.id;
    let r = null;
    if (action === 'apps') r = await opsChangeApps(id, [...withIncluded(apps)].filter((k) => hostedIn(k, apps)), reason);
    if (action === 'plan') r = await opsGrantPlan(id, { apps: [...withIncluded(apps)].map((appCode) => ({ appCode, priceModel: 'free' })), status, reason, ...(status === 'trialing' ? { trialDays: Number(trialDays) } : {}) });
    /* Over the limit: nothing changed yet; a colleague approves it in Approvals (server: services/ops/grants.ts). */
    if (r?.needsApproval) {
      notify.success(`Sent for approval. Nothing changes for ${name} until a colleague approves it in Approvals.`);
      setAction(null);
      reload();
      return;
    }
    if (action === 'suspend') await opsSuspend(id, reason);
    if (action === 'resume') await opsReinstate(id, reason);
    if (action === 'cancel' || action === 'reopen') {
      const change = action === 'cancel' ? opsCancelSubscription : opsReopenSubscription;
      try {
        await change(id, reason, s.updatedAt);
      } catch (error) {
        if (error?.status && error.status < 500 && ![408, 409].includes(error.status)) throw error;
        setAction(null);
        notify.error('Check the reloaded subscription and staff audit log before trying again. The change may already be saved.');
        reload();
        return;
      }
    }
    notify.success(
      {
        apps: 'Apps changed.',
        plan: 'Plan set.',
        suspend: `${name} is suspended.`,
        resume: `${name} can work again.`,
        cancel: `${name}'s subscription is cancelled.`,
        reopen: 'Subscription reopened.',
      }[action],
    );
    setAction(null);
    reload();
  };

  const period = s?.currentPeriodStart || s?.currentPeriodEnd ? `${dayText(s.currentPeriodStart) || '—'} to ${dayText(s.currentPeriodEnd) || '—'}` : '—';
  const w = d.waitingApproval;
  const quote = s?.status === 'trialing' && may(role, 'SALES', 'BILLING') && d.trialQuote;
  return (
    <>
      {s?.cancelAtPeriodEnd && s.status !== 'cancelled' && <p className="ws-notice" role="status">
        No further action is needed to stop renewal. Check any existing invoice separately. Cancelling now would end access for every company immediately.
      </p>}
      {quote && <TrialQuote quote={quote} open={openDemo} />}
      {w ? (
        <p className="ws-notice" role="status">
          Waiting in Approvals: {w.summary}. Asked by {w.mine ? 'you' : w.askedBy}, {when(w.createdAt)}. Nothing changes for {name} until {w.mine ? 'a colleague' : 'someone other than the person who asked'} approves it, by {when(w.expiresAt)}.
        </p>
      ) : null}
      <Facts
        rows={[
          ['Status', <StatusPill key="s" status={plan} />],
          ['Apps', s ? appsText(s.apps) : a.legacyUnrestrictedAt ? 'Every app (older account, no plan)' : 'No plan yet'],
          ...(s?.deal?.planName
            ? [
                ['Plan', `${s.deal.planName}${s.deal.quantity && s.deal.unit ? `, ${units(s.deal.unit, s.deal.quantity)}` : ''}`],
                ['Price', `${inr(s.deal.amount)} a ${s.billingInterval === 'year' ? 'year' : 'month'} before GST${s.deal.offerCode && s.deal.amount !== s.deal.listAmount ? ` (${s.deal.offerCode}${s.deal.offerEndsAt ? ` until ${day(s.deal.offerEndsAt)}` : ''}; then ${inr(s.deal.listAmount)})` : ''}`],
              ]
            : []),
          ['Billed', !s ? '—' : s.billingInterval === 'year' ? 'Yearly' : s.billingInterval === 'month' ? 'Monthly' : s.gateway ? `Through ${s.gateway}` : 'Set by hand (no payment taken)'],
          ['Period', period],
          ['Trial', s?.trialEndsAt ? `${customerStatus(s.status, s.trialEndsAt) === 'overdue' ? 'Ended' : 'Ends'} ${dayText(s.trialEndsAt)}` : '—'],
          ['Since', s ? day(s.createdAt) : '—'],
        ]}
      />
      {offered.length ? (
        <div className="ops-actions">
          {[offered.filter((k) => ACTIONS[k].tone !== 'danger'), offered.filter((k) => ACTIONS[k].tone === 'danger')].map((group, i) =>
            group.length ? (
              <div key={i} className={i ? 'ops-actions-danger' : 'ops-actions-main'}>
                {group.map((k) => (
                  <button key={k} type="button" className={`ws-btn ${i ? 'ws-btn--danger-quiet' : 'ws-btn--quiet'}`} onClick={() => openAction(k)}>
                    {k === 'deal' && quote ? 'Choose a different plan' : ACTIONS[k].label}
                  </button>
                ))}
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <p className="ws-card-blurb">Your role can look at this subscription but not change it.</p>
      )}
      <SeatChanges accountId={a.id} name={name} role={role} openInvoice={openInvoice} reload={reload} />
      <DealDrawer
        open={dealOpen}
        account={{ id: a.id, name }}
        openInvoice={openInvoice}
        onClose={() => setDealOpen(false)}
        onDone={() => {
          setDealOpen(false);
          reload();
        }}
      />
      {action === 'trial' && s?.status === 'trialing' && can('trial') && (
        <TrialExtension key={a.id} account={{ id: a.id, name, trialEndsAt: s.trialEndsAt, trialVersion: s.trialVersion }}
          onClose={() => setAction(null)} onDone={() => { setAction(null); reload(); }} />
      )}
      <ReasonDrawer
        open={Boolean(action) && action !== 'trial'}
        title={action ? ACTIONS[action].title : ''}
        what={action ? what[action] : ''}
        confirmLabel={action ? ACTIONS[action].confirm : ''}
        cancelLabel={action === 'cancel' ? 'Keep subscription' : 'Cancel'}
        tone={action ? ACTIONS[action].tone : 'primary'}
        ready={((action !== 'apps' && action !== 'plan') || [...apps].some((k) => hostedIn(k, apps))) && (action !== 'plan' || status !== 'trialing' || validTrial)}
        dirty={touched}
        onClose={() => setAction(null)}
        onConfirm={run}
      >
        {action === 'apps' || action === 'plan' ? (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold" style={{ marginBottom: 6 }}>Apps</legend>
            {SELLABLE.map((k) => {
              const included = k === 'attendance' && apps.has('people');
              return (
                <label key={k} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    style={{ marginTop: 4 }}
                    checked={included || apps.has(k)}
                    disabled={included}
                    aria-describedby={included ? 'ops-included-attendance' : undefined}
                    onChange={touch(() => setApps((cur) => withIncluded(toggle(cur, k))))}
                  />
                  <span>
                    {APP_NAMES[k]}
                    {included ? <span id="ops-included-attendance" className="ws-item-sub" style={{ display: 'block' }}>Included with People</span> : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {action === 'apps' ? (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold" style={{ marginBottom: 6 }}>Add-ons</legend>
            {ADD_ONS.map((a) => {
              const usable = hostedIn(a.code, apps);
              return (
                <label key={a.code} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    style={{ marginTop: 4 }}
                    checked={usable && apps.has(a.code)}
                    disabled={!usable}
                    aria-describedby={`ops-addon-${a.code}`}
                    onChange={touch(() => setApps((cur) => toggle(cur, a.code)))}
                  />
                  <span>
                    {a.name}
                    <span id={`ops-addon-${a.code}`} className="ws-item-sub" style={{ display: 'block' }}>
                      {usable ? a.blurb : `Needs ${new Intl.ListFormat('en-IN', { type: 'disjunction' }).format(a.worksWith.map((k) => APP_NAMES[k]))}.`}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {action === 'plan' ? (
          <>
            <label className="grid gap-1">
              <span className="text-sm font-semibold">Status</span>
              <select className="ui-select" value={status} onChange={touch((e) => setStatus(e.target.value))}>
                <option value="trialing">Free trial</option>
                <option value="active">Active (free, or paid outside CLOR)</option>
              </select>
            </label>
            {status === 'trialing' ? (
              <label className="grid gap-1">
                <span className="text-sm font-semibold">Trial length in days</span>
                <input className="ui-input tabular-nums" type="text" inputMode="numeric" aria-describedby="ops-plan-days-hint" value={trialDays} onChange={touch((e) => setTrialDays(e.target.value))} aria-invalid={!validTrial} style={{ maxWidth: 140 }} />
                <span id="ops-plan-days-hint" className="ws-card-blurb" role={validTrial ? undefined : "alert"}>Enter 1 to 365 whole days.</span>
              </label>
            ) : null}
          </>
        ) : null}
      </ReasonDrawer>
    </>
  );
}

/* ------------------------------------------------- invoices and payments */
function Money({ id, inv, setInv, reloadInvoices, openInvoice }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loadPayments = useCallback(() => {
    opsCustomerPayments(id).then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'load the invoices and payments')));
  }, [id]);
  useEffect(loadPayments, [loadPayments]);
  const rows = inv?.invoices || [];
  const owed = unpaidOf(rows, inv?.balance);
  /* The list comes fifty at a time, newest first; older ones are added under the ones already shown. */
  const older = async () => {
    setBusy(true);
    try {
      const r = await opsInvoices({ accountId: id, before: rows.at(-1).createdAt, beforeId: rows.at(-1).id });
      setInv({ forId: id, balance: r?.balance, invoices: [...rows, ...(r?.invoices || [])], hasMore: Boolean(r?.hasMore) });
    } catch (e) {
      notify.error(errorWords(e, 'load older invoices'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <section className="ops-section" aria-labelledby="ops-invoices">
        <h2 id="ops-invoices" className="ops-h2">Invoices</h2>
        {!inv ? (
          <Loading />
        ) : inv.error ? (
          <Err onRetry={reloadInvoices}>{inv.error}</Err>
        ) : !rows.length ? (
          <Empty>No invoices yet. One shows here when a new subscription is set up for this account, or a draft is made for it in Billing and setup, Invoices.</Empty>
        ) : (
          <>
            {paymentCaution(owed) && <p className="ws-notice" role="status">{paymentCaution(owed)}</p>}
            {owed.count ? (
              <p className="ws-head-meta tabular-nums">
                {inr(owed.amount)} unpaid on {owed.count} {owed.count === 1 ? 'invoice' : 'invoices'}
                {owed.overdue ? `; ${owed.overdue} overdue` : ''}
                {inv.hasMore && !inv.balance ? ', among the invoices shown' : ''}
              </p>
            ) : null}
            <div className="ws-table-wrap">
              <table className="ws-table ops-stack ops-billing-table">
                <caption className="sr-only">Invoices</caption>
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Issued</th>
                    <th>Due</th>
                    <th className="ui-num" style={{ textAlign: 'right' }}>
                      Amount
                    </th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="ops-primary">
                        <button type="button" className={`ws-name-link${r.number ? ' ui-mono' : ''}`} onClick={() => openInvoice(r.id)}>
                          {r.number || 'Draft'}
                        </button>
                      </td>
                      <td data-label="Issued">{day(r.issueDate)}</td>
                      <td data-label="Due">{day(r.dueDate)}</td>
                      <td data-label="Amount" className="num">
                        {inr(r.total)}
                      </td>
                      <td data-label="Status">
                        <InvoiceStatus status={r.status} overdue={r.overdue} checkingPayment={r.checkingPayment} paymentStarted={r.paymentStarted} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {inv.hasMore ? (
              <div>
                <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={busy} onClick={older}>
                  Show older invoices
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>
      <section className="ops-section" aria-labelledby="ops-payment-events">
        <h2 id="ops-payment-events" className="ops-h2">Payment events</h2>
        {!d ? (
          error ? <Err onRetry={() => (setError(''), loadPayments())}>{error}</Err> : <Loading />
        ) : !d.payments.length ? (
          <p className="ws-card-blurb">No payment events yet. What a payment gateway tells CLOR about this customer shows here.</p>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack ops-billing-table">
              <caption className="sr-only">Payment events</caption>
              <thead>
                <tr><th>When</th><th>Through</th><th>What</th><th>Result</th></tr>
              </thead>
              <tbody>
                {d.payments.map((p) => (
                  <tr key={p.id}>
                    <td data-label="When" className="tabular-nums">{dayTimeText(p.at)} IST</td>
                    <td data-label="Through">{p.gateway}</td>
                    <td data-label="What">{p.what || paymentEventWord(p.type)}</td>
                    <td data-label="Result">{p.result || (['payment.failed', 'PAYMENT_FAILED_WEBHOOK'].includes(p.type) ? 'Attempt only' : 'Check Payments log')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/* --------------------------------------------------------------- requests */
/* What a payment gateway told CLOR, in words (Cashfree and Razorpay event names). */
const PAYMENT_EVENT_WORD = {
  'payment.captured': 'Payment received',
  'payment.authorized': 'Payment authorised',
  'payment.failed': 'Payment failed',
  'order.paid': 'Payment received',
  'refund.processed': 'Refund made',
  'refund.created': 'Refund started',
  'subscription.activated': 'Subscription started',
  'subscription.charged': 'Subscription charged',
  'subscription.cancelled': 'Subscription cancelled',
  'subscription.halted': 'Subscription stopped after failed payments',
  'subscription.paused': 'Subscription paused',
  'subscription.resumed': 'Subscription resumed',
  PAYMENT_SUCCESS_WEBHOOK: 'Payment received',
  PAYMENT_FAILED_WEBHOOK: 'Payment failed',
  MANUAL: 'Recorded by hand',
};
const paymentEventWord = (t) => PAYMENT_EVENT_WORD[t] || String(t || '').replace(/[._]/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const DEMO_WORDS = { NEW: 'New', CONTACTED: 'Contacted', DEMO_DONE: 'Demo done', ACCOUNT_CREATED: 'Account created', NOT_A_FIT: 'Not a fit' };

const TICKET_WORDS = { OPEN: 'With CLOR', WAITING: 'Waiting on customer', SOLVED: 'Solved', CLOSED: 'Closed' };

function Requests({ id, openDemo, openLink }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    opsCustomerRequests(id).then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'load the requests')));
  }, [id]);
  useEffect(load, [load]);
  if (!d) return error ? <Err onRetry={() => (setError(''), load())}>{error}</Err> : <Loading />;
  return (
    <>
      <Panel title="Demo requests">
        {d.demoRequests.length ? (
          <ul className="ws-list">
            {d.demoRequests.map((r) => (
              <li key={r.id}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    <button type="button" className="ws-name-link" style={{ textAlign: 'left' }} onClick={() => openDemo(r.id)}>
                      {r.name}, {r.company}
                    </button>
                    <span className="ws-item-sub">{r.email} · {day(r.createdAt)} · {DEMO_WORDS[r.status] || r.status} · {appsText(r.apps)}</span>
                    {r.message ? <span className="ws-item-sub">“{r.message}”</span> : null}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ws-card-blurb">No demo request from this customer’s addresses.</p>
        )}
      </Panel>
      <Panel title="Help tickets">
        {d.support?.length ? (
          <ul className="ws-list">
            {d.support.map((t) => (
              <li key={t.id}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    <button type="button" className="ws-name-link" style={{ textAlign: 'left' }} onClick={() => openLink({ page: 'tickets', id: t.id })}>
                      {t.code} {t.subject}
                    </button>
                    <span className="ws-item-sub">{[TICKET_WORDS[t.status] || t.status, t.priority === 'URGENT' ? 'Urgent' : null, `opened ${day(t.createdAt)}`].filter(Boolean).join(' · ')}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ws-card-blurb">This customer has not asked for help in the app.</p>
        )}
      </Panel>
    </>
  );
}

/* ------------------------------------------------------------------ users */
/* What each user action does, said before it is done. */
const DRAWER = {
  reset: { title: 'Send a password reset link', confirm: 'Send link', what: (who) => `${who} gets an email with a link to set a new password. It works for 30 minutes. You never see the link or the password.` },
  signout: { title: 'Sign out everywhere', confirm: 'Sign out everywhere', what: (who) => `${who} is signed out on every phone and computer. A page they have open may keep working for up to 15 minutes.` },
  invite: { title: 'Resend the invitation', confirm: 'Resend invite' },
  unlock: { title: 'Unlock sign-in', confirm: 'Unlock', what: (who) => `${who} was locked out after too many wrong passwords. Unlocking lets them try again now. Their password does not change.` },
  authenticator: {
    title: 'Remove their authenticator',
    confirm: 'Remove authenticator',
    what: (who) => `${who} can then sign in with only their password, and is signed out everywhere and told by email. Do this only after checking it is really them, for example by calling the number on file. Write who asked and how you checked.`,
  },
};

const ACCOUNT_ROLE = { OWNER: 'Owner', ADMIN: 'Administrator', BILLING_ADMIN: 'Billing administrator', MEMBER: 'Member' };

const deliveryPriority = i => i.delivery === 'stopped' ? 0 : i.delivery === 'waiting' ? 2 : 1;

function Users({ id, role, name }) {
  const [receipt, setReceipt] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteStatus, setInviteStatus] = useState('all');
  const [invitePage, setInvitePage] = useState(0);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [act, setAct] = useState(null); // { kind, user | invitation }
  const load = useCallback(() => {
    const attempt = ++request.current;
    setRefreshing(true);
    opsCustomerUsers(id).then(r => {
      if (attempt !== request.current) return;
      setD(r);
      setError('');
    }).catch(e => {
      if (attempt !== request.current) return;
      if ([401, 403].includes(e?.status)) {
        setD(null);
        setAct(null);
        setReceipt('');
        setInviteSearch('');
        setInvitePage(0);
        setInviteStatus('all');
      }
      setError(errorWords(e, 'load the users'));
    }).finally(() => {
      if (attempt === request.current) setRefreshing(false);
    });
  }, [id]);
  useEffect(load, [load]);
  const support = may(role, 'SUPPORT');
  const owner = role === 'SUPER_ADMIN';

  const run = async (reason) => {
    if (act.kind === 'reset') {
      const r = await opsSendResetLink(id, act.user.userId, reason);
      notify.success(r.sent ? `Reset link sent to ${r.email}. It works for 30 minutes.` : `The reset link to ${r.email} did not go. See Platform, Email log.`);
    }
    if (act.kind === 'signout') {
      const r = await opsSignOutEverywhere(id, act.user.userId, reason);
      notify.success(r.sessionsEnded ? `Signed out on ${r.sessionsEnded} ${r.sessionsEnded === 1 ? 'device' : 'devices'}.` : 'They were not signed in anywhere.');
    }
    if (act.kind === 'unlock') {
      await opsUnlockUser(id, act.user.userId, reason);
      notify.success(`${act.user.name || act.user.email} can sign in again.`);
    }
    if (act.kind === 'authenticator') {
      const r = await opsResetAuthenticator(id, act.user.userId, reason);
      notify.success(`Authenticator taken off. Signed out on ${r.sessionsEnded} ${r.sessionsEnded === 1 ? 'device' : 'devices'}${r.told ? '; they were told by email' : ''}.`);
    }
    if (act.kind === 'invite') {
      const { invitation } = act;
      try {
        const response = await opsResendInvitation(id, invitation.id, reason, invitation.sendCount);
        const updated = response?.invitation;
        if (updated?.id !== invitation.id || updated.sendCount !== invitation.sendCount + 1) throw new Error();
        setReceipt(invitation.email + ' · ' + invitationDeliveryLabel(updated.delivery));
      } catch (err) {
        if (err?.status && err.status < 500 && err.status !== 409 && err.status !== 404) throw err;
        const message = err?.status === 409 || err?.status === 404
          ? 'This invitation may have been replaced or withdrawn. Refresh invitations and check the newest request with the company administrator before resending.'
          : 'Result unknown. Check the latest time and email status before requesting another link.';
        setReceipt(invitation.email + ' · ' + message);
      }
    }
    setAct(null);
    load();
  };

  if (!d) return error ? <Err onRetry={load}>{error}</Err> : <Loading />;
  const who = act?.user ? act.user.name || act.user.email : act?.invitation?.email;
  const needsCheck = d.invitations.filter(i => !i.expired && i.delivery !== 'sent');
  const checkingDelivery = inviteStatus === 'delivery';
  const invitations = checkingDelivery
    ? needsCheck.sort((a, b) => deliveryPriority(a) - deliveryPriority(b))
    : d.invitations;
  const inviteMatches = invitations.filter(i => i.email.toLowerCase().includes(inviteSearch.trim().toLowerCase())
    && (checkingDelivery || inviteStatus === 'all' || (inviteStatus === 'expired' ? i.expired : !i.expired)));
  const invitePages = Math.ceil(inviteMatches.length / 10);
  const shownPage = Math.max(0, Math.min(invitePage, invitePages - 1));
  return (
    <>
      <div className="ws-table-wrap">
        <table className="ws-table ops-stack ops-account-users">
          <caption className="sr-only">Users</caption>
          <thead>
            <tr>
              <th>Name</th>
              <th className="hidden sm:table-cell">Role</th>
              <th className="hidden md:table-cell">Authenticator</th>
              <th className="hidden md:table-cell">Last sign-in</th>
              <th className="hidden lg:table-cell">Signed in on</th>
              {support ? <th><span className="sr-only">Actions</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {d.users.map((u) => (
              <tr key={u.userId}>
                <td className="ops-primary">
                  <strong style={{ fontWeight: 600 }}>{u.name || '—'}</strong>
                  {u.status === 'off' ? <> <span className="ws-pill ws-pill--off">Off</span></> : null}
                  {u.lockedUntil ? <> <span className="ws-pill ws-pill--warn" title={`Locked until ${when(u.lockedUntil)}`}>Locked out</span></> : null}
                  <div className="ws-item-sub">{u.email}{u.emailConfirmed ? '' : ' · email not confirmed'}</div>
                </td>
                <td className="hidden sm:table-cell" data-label="Role">{ACCOUNT_ROLE[u.role] || u.role}</td>
                <td className="hidden md:table-cell" data-label="Authenticator">{u.authenticator ? 'Set up' : 'Not yet'}</td>
                <td className="hidden md:table-cell" data-label="Last sign-in">{u.lastLoginAt ? ago(u.lastLoginAt) : 'Never'}</td>
                <td className="hidden lg:table-cell tabular-nums" data-label="Signed in on">{u.signedInOn ? `${u.signedInOn} ${u.signedInOn === 1 ? 'device' : 'devices'}` : '—'}</td>
                {support ? (
                  <td className="num ops-stack-actions">
                    <div className="flex flex-wrap justify-end gap-1">
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={u.status === 'off'} onClick={() => setAct({ kind: 'reset', user: u })}>Send reset link</button>
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={!u.signedInOn} onClick={() => setAct({ kind: 'signout', user: u })}>Sign out everywhere</button>
                      {u.lockedUntil || u.wrongPasswords ? <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAct({ kind: 'unlock', user: u })}>Unlock</button> : null}
                      {owner && u.authenticator ? <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAct({ kind: 'authenticator', user: u })}>Remove authenticator</button> : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Panel title="Invitations not taken up">
        <div className="ops-invite-tools" role="search" aria-label="Open invitations">
          {(d.invitations.length > 0 || inviteStatus !== 'all' || inviteSearch) && <>
            <input type="search" className="ui-input" value={inviteSearch} aria-label="Find invitation by email"
              placeholder="Find invitation by email" onChange={e => { setInviteSearch(e.target.value); setInvitePage(0); }} />
            <select className="ui-select" aria-label="Invitation status" value={inviteStatus}
              onChange={e => { setInviteStatus(e.target.value); setInvitePage(0); }}>
              <option value="all">Waiting and expired</option>
              <option value="waiting">Waiting to join</option>
              <option value="delivery">Check email delivery ({needsCheck.length})</option>
              <option value="expired">Expired links</option>
            </select>
            {(inviteStatus !== 'all' || inviteSearch) && <button type="button" className="ws-btn ws-btn--quiet"
              onClick={() => { setInviteSearch(''); setInviteStatus('all'); setInvitePage(0); }}>Clear filters</button>}
          </>}
          <button type="button" className="ws-btn ws-btn--quiet ops-invite-refresh" onClick={load} disabled={refreshing}>
            {refreshing ? 'Refreshing invitations…' : 'Refresh invitations'}
          </button>
        </div>
        {receipt && <p role="status" className="ws-notice">{receipt}</p>}
        {error && <p role="alert">This list may be out of date. Refresh before resending.</p>}
        {checkingDelivery && needsCheck.length > 0 && <p className="ws-card-blurb">
          Check stopped emails first. Refresh before requesting another link. A reminder inside CLOR does not confirm the email arrived.
        </p>}
        {inviteMatches.length > 0 ? <>
          <p className="ws-card-blurb" role="status">{inviteMatches.length} {inviteMatches.length === 1 ? 'invitation' : 'invitations'} · {checkingDelivery ? 'Active links needing an email check.' : 'Only waiting and expired links appear here.'}</p>
          <ul className="ws-list ops-invite-rows">
            {inviteMatches.slice(shownPage * 10, (shownPage + 1) * 10).map((i) => (
              <li key={i.id}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    <span className="ws-item-title">{i.email}</span>
                    <span className="ws-item-sub">
                      {ACCOUNT_ROLE[i.accountRole] || i.accountRole} · Last request {dayTimeText(i.lastSentAt)} IST · {i.expired ? 'Link expired' : 'Expires ' + dayTimeText(i.expiresAt) + ' IST'}
                    </span>
                    <span className="ws-item-sub">{invitationDeliveryLabel(i.delivery)}
                    </span>
                  </span>
                  {support ? <button type="button" className="ws-btn ws-btn--quiet ws-btn--small ops-invite-link" disabled={refreshing || !!error} onClick={() => { setReceipt(''); setAct({ kind: 'invite', invitation: i }); }}>Resend invite</button> : null}
                </div>
              </li>
            ))}
          </ul>
          <Pager page={shownPage} pages={invitePages} onPage={setInvitePage} />
        </> : !error && <p className="ws-card-blurb" role="status">
          {checkingDelivery && !needsCheck.length ? 'No active invitations need a delivery check.'
            : d.invitations.length ? 'No matching invitations. Clear the filters or check the address.' : 'No invitation is waiting to be accepted.'}
          {' '}For joined or withdrawn invitations, ask the owner to check Admin Centre → Members → Invited.
        </p>}
      </Panel>
      <ReasonDrawer
        open={Boolean(act)}
        title={DRAWER[act?.kind]?.title || ''}
        what={act?.kind === 'invite' ? <>
          <strong className="ops-invite-confirm">{name} · {who}</strong><br />
          {invitationDeliveryLabel(act.invitation.delivery)}<br />Last request {dayTimeText(act.invitation.lastSentAt)} IST.
          {' '}Check the owner’s signed-in request and the address. The old link stops working. The new one lasts 7 days.
          The role stays the same. The customer can read your reason.
        </> : act ? DRAWER[act.kind].what(who) : ''}
        confirmLabel={DRAWER[act?.kind]?.confirm || ''}
        tone={act?.kind === 'signout' || act?.kind === 'authenticator' ? 'danger' : 'primary'}
        onClose={() => setAct(null)}
        onConfirm={run}
      />
    </>
  );
}

/* ------------------------------------------------------------ connections */
const CONNECTION_STATE = {
  unknown: ['Count unknown', 'ws-pill--warn'],
  waiting: ['Waiting', 'ws-pill--warn'],
  review: ['Check totals', 'ws-pill--warn'],
  import: ['File import', 'ws-pill--off'],
  ok: ['No issues reported', 'ws-pill--ok'],
  off: ['Off', 'ws-pill--off'],
  offline: ['Not heard from', 'ws-pill--warn'],
  error: ['Reports an error', 'ws-pill--danger'],
};
const CREDENTIAL_KIND = { API_KEY: 'API keys', SCIM: 'Directory sync tokens', AGENT: 'Site agent tokens', DEVICE_PUSH: 'Reader push keys', PAY_LINK: 'Payment links', SHARE_LINK: 'Share links' };

/**
 * What this customer has connected — attendance readers, site agents, HR
 * and sign-on connections, e-invoicing — and whether each last worked; and
 * their failed email, which Support can send again. Names and errors only.
 */
async function checkCustomer(id) {
  const data = await opsCustomerConnections(id);
  if (!Array.isArray(data?.items) || !Array.isArray(data.credentials)) throw new Error('Could not check this customer’s connections.');
  return data;
}

function emailRetryNotice(customer, count) {
  const batch = count > 50 ? 'the 50 most recent' : count === 1 ? 'it' : 'each one';
  return `${customer} had ${count} failed ${count === 1 ? 'email' : 'emails'} in the last 7 days. We’ll retry ${batch} once, with the original recipients and attachments. If the list changes, review it again before sending.`;
}

function Connections({ id, role, customer }) {
  const [retry, setRetry] = useState(false);
  const { data: d, loading, error, refresh } = useConnectionCheck(checkCustomer, id);
  const [blocked, setBlocked] = useState(false);
  const canRetry = Boolean(!blocked && d?.emailReview && d.emailsFailedThisWeek && may(role, 'SUPPORT'));
  const reload = () => { setBlocked(false); refresh(); };
  return (
    <>
      {loading && <Loading />}
      {error && <Err onRetry={reload}>{errorWords(error, 'load the connections')}</Err>}
      {d && <ConnectionList d={d} role={role} load={reload} canRetry={canRetry} onRetry={() => setRetry(true)} />}
      <ReasonDrawer
        open={retry}
        ready={canRetry}
        title="Send failed emails again"
        what={!canRetry ? 'This check is out of date or unavailable. Close this window and refresh the connections before sending.' : emailRetryNotice(customer, d.emailsFailedThisWeek)}
        confirmLabel="Send again"
        onClose={() => setRetry(false)}
        onConfirm={async (reason) => {
          let r;
          try {
            r = await opsRetryEmails(id, reason, d.emailReview);
          } catch (err) {
            if (err?.status === 403 || err?.status === 401 || err?.code === 'STEP_UP_REQUIRED') throw err;
            setBlocked(true);
            if (err?.status === 409 || err?.code === 'EMAIL_REVIEW_CHANGED') throw new Error('The list changed or the review expired. This request sent nothing.');
            throw new Error('We could not confirm delivery. Check the Email log in Platform before trying again.');
          }
          const outcome = [
            r.tried > 0 && `${r.sent} of ${r.tried} sent.`,
            r.stillFailing && `${r.stillFailing} still failing.`,
            r.skipped && `${r.skipped} skipped because another sender was handling them or the messages changed.`,
            r.unknown && `${r.unknown} unconfirmed.`,
            (r.stillFailing || r.skipped || r.unknown) && 'Check the Email log in Platform.',
          ].filter(Boolean).join(' ');
          if (r.unknown || r.stillFailing || r.skipped) notify.error(outcome);
          else notify.success(outcome);
          setRetry(false);
          refresh();
        }}
      />
    </>
  );
}

function ConnectionList({ d, role, load, canRetry, onRetry }) {
  const troubled = d.items.filter(i => ['error', 'offline', 'review', 'waiting', 'unknown'].includes(i.state)).length;
  return (
    <>
      <AttendanceAlerts alerts={d.attendanceAlerts} count={d.openReaderAlerts} />
      <Facts
        rows={[
          ['Connections', d.items.length ? `${d.items.length}${troubled ? `, ${troubled} need${troubled === 1 ? 's' : ''} a look` : d.openReaderAlerts ? ', check attendance alerts' : ', no issues reported in this list'}` : 'None set up'],
          ['Emails that failed this week', <span key="m" className="tabular-nums">{d.emailsFailedThisWeek}</span>],
          ['Failed app updates (webhooks) created in the last 7 days', <span key="w" className="tabular-nums">{d.webhooksFailedThisWeek}</span>],
        ]}
      />
      {d.emailsFailedThisWeek && may(role, 'SUPPORT') ? (
        <div>
          {canRetry
            ? <button type="button" className="ws-btn ws-btn--quiet" onClick={onRetry}>Send failed emails again</button>
            : <p role="status">Refresh connections and check the failed emails before sending again.</p>}
        </div>
      ) : null}
      <button type="button" className="ws-btn ws-btn--quiet" onClick={load}>Refresh connections</button>
      <Panel title="What they have connected">
        {d.items.length ? (
          <ul className="ws-list">
            {d.items.map((i) => {
              const [word, cls] = i.kind === 'Attendance reader' && i.state === 'ok' ? ['In contact', 'ok'] : CONNECTION_STATE[i.state] || [i.state, ''];
              return (
                <li key={`${i.kind}-${i.id}`}>
                  <div className="ws-item" style={{ flexWrap: 'wrap', alignItems: 'start' }}>
                    <span className="ws-item-text" style={{ flexBasis: '18rem' }}>
                      <span className="ws-item-title">{i.name}</span>
                      <span className="ws-item-sub">
                        {i.kind}
                        {i.lastAt ? ` · ${activityLabel(i.kind).toLowerCase()} ${ago(i.lastAt)}` : ''}
                        {i.error ? ` · ${i.error}` : ''}
                      </span>
                      <SyncReceipt reader={i.reader} queue={i.queue} />
                    </span>
                    <span className={`ws-pill ${cls}`}>{word}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>No readers, agents, HR, sign-on or e-invoice connections.</Empty>
        )}
      </Panel>
      {d.credentials.length ? (
        <Panel title="Keys and tokens they have made">
          <ul className="ws-list">
            {d.credentials.map((c) => (
              <li key={`${c.kind}-${c.status}`}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    <span className="ws-item-title">{CREDENTIAL_KIND[c.kind] || c.kind}</span>
                    <span className="ws-item-sub">{c.status.toLowerCase()}</span>
                  </span>
                  <span className="tabular-nums">{c.count}</span>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}

/* --------------------------------------------------------------- timeline */
/* The customer's story (server: services/ops/timeline.ts). Sign-ins are many and rarely the point, so they have their own view. */
const KINDS = [
  ['key', 'Everything but sign-ins'],
  ['all', 'Everything'],
  ['account', 'Account and companies'],
  ['money', 'Invoices and payments'],
  ['support', 'Help, demos and alerts'],
  ['clor', 'What CLOR did'],
  ['people', 'What their people did'],
  ['sign-in', 'Sign-ins'],
];
const TONE = { good: 'rgb(var(--ws-ok))', bad: 'rgb(var(--ws-danger))' };
const dayHead = (d) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

function TimelineRow({ l, openLink }) {
  return (
    <div className="ws-item" style={{ alignItems: 'flex-start' }}>
      <span className="ws-item-sub ui-num" style={{ flex: 'none', width: 64, paddingTop: 2 }}>
        {clock(l.at)}
      </span>
      <span className="ws-item-text">
        {l.link ? (
          <button type="button" className="ws-name-link" style={{ textAlign: 'left' }} onClick={() => openLink(l.link)}>
            {l.what}
          </button>
        ) : (
          <span className="ws-item-title">{l.what}</span>
        )}
        {l.who || l.detail ? <span className="ws-item-sub">{[l.who, l.detail].filter(Boolean).join(' · ')}</span> : null}
      </span>
      {l.amount != null ? (
        <span className="ui-num" style={{ flex: 'none', textAlign: 'right', color: TONE[l.tone] || undefined }}>
          {inr(l.amount)}
        </span>
      ) : l.tone === 'bad' ? (
        <span className="ws-pill ws-pill--danger" style={{ flex: 'none' }}>
          Problem
        </span>
      ) : null}
    </div>
  );
}

function Timeline({ id, openLink }) {
  const [d, setD] = useState(null);
  const [kind, setKind] = useState('key');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loadActivity = useCallback(() => {
    opsCustomerActivity(id).then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'load the timeline')));
  }, [id]);
  useEffect(loadActivity, [loadActivity]);
  const older = async () => {
    setBusy(true);
    setError('');
    try {
      const next = await opsCustomerActivity(id, d.older);
      setD((was) => ({ ...was, lines: [...was.lines, ...next.lines], older: next.older }));
    } catch (e) {
      setError(errorWords(e, 'load older events'));
    } finally {
      setBusy(false);
    }
  };
  if (!d) return error ? <Err onRetry={() => (setError(''), loadActivity())}>{error}</Err> : <Loading />;
  const lines = d.lines.filter((l) => kind === 'all' || (kind === 'key' ? l.kind !== 'sign-in' : l.kind === kind));
  const days = [];
  for (const l of lines) {
    const head = dayHead(l.at);
    if (days.length && days[days.length - 1].head === head) days[days.length - 1].lines.push(l);
    else days.push({ head, lines: [l] });
  }
  return (
    <>
      {d.upcoming?.length ? (
        <Panel title="Coming up">
          <ul className="ws-list">
            {d.upcoming.map((u) => (
              <li key={u.id}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    {u.link ? (
                      <button type="button" className="ws-name-link" style={{ textAlign: 'left' }} onClick={() => openLink(u.link)}>
                        {u.what}
                      </button>
                    ) : (
                      <span className="ws-item-title" style={u.tone === 'bad' ? { color: TONE.bad } : undefined}>
                        {u.what}
                      </span>
                    )}
                  </span>
                  <span className="ws-item-end">{day(u.at)}</span>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <div style={{ maxWidth: 280 }}>
        <select className="ui-select" aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Err>{error}</Err>
      {days.length ? (
        days.map((g) => (
          <section key={g.head} aria-label={g.head}>
            <h3 className="ws-item-sub" style={{ fontWeight: 600, margin: '16px 0 2px' }}>
              {g.head} · IST
            </h3>
            <ul className="ws-list">
              {g.lines.map((l) => (
                <li key={l.id}>
                  <TimelineRow l={l} openLink={openLink} />
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <Empty>{d.older ? 'Nothing of this kind on this page. Show older events to look further back.' : 'Nothing of this kind recorded yet.'}</Empty>
      )}
      {d.older ? (
        <div>
          <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={busy} onClick={older}>
            Show older events
          </Button>
        </div>
      ) : null}
    </>
  );
}


/**
 * Seats the customer added themselves from Workspace (server:
 * billing/selfServe.ts): each addition, its invoice, and where it stands.
 * Seats waiting to be paid can be taken back here; their invoice is cancelled.
 */
const SEAT_STATUS = { OPEN: ['Waiting to be paid', 'warn'], PAID: ['Paid', 'ok'], LAPSED: ['Taken off, unpaid', 'off'], CANCELLED: ['Taken back', 'off'] };
function SeatChanges({ accountId, name, role, openInvoice, reload }) {
  const [rows, setRows] = useState(null);
  const [addOns, setAddOns] = useState([]);
  const [taking, setTaking] = useState(null);
  const [ending, setEnding] = useState(null);
  const load = useCallback(() => {
    opsSeatChanges(accountId)
      .then((r) => {
        setRows(r?.changes || []);
        setAddOns(r?.addOns || []);
      })
      .catch(() => setRows([]));
  }, [accountId]);
  useEffect(load, [load]);
  if (!rows?.length && !addOns.length) return null;
  const word = (unit, n) => `${n} ${unit === 'EMPLOYEE' ? (n === 1 ? 'employee' : 'employees') : n === 1 ? 'user' : 'users'}`;
  const byHead = (unit) => unit === 'EMPLOYEE' || unit === 'USER';
  const openFor = new Set(rows.filter((c) => c.kind === 'APP' && c.status === 'OPEN').map((c) => c.appCode));
  const takingWhat = taking ? (taking.kind === 'APP' ? `${taking.appName} comes off` : `${word(taking.unit, taking.added)} come off`) : '';
  return (
    <section aria-labelledby="ops-seat-changes" className="grid gap-3" style={{ marginTop: 24 }}>
      {addOns.length ? (
        <>
          <h3 id="ops-add-ons" className="ops-h2">Apps the customer added</h3>
          <table className="ws-table" aria-labelledby="ops-add-ons">
            <thead>
              <tr>
                <th scope="col">App</th>
                <th scope="col">Plan</th>
                <th scope="col">Since</th>
                <th scope="col" className="text-right">Each period</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {addOns.map((a) => (
                <tr key={a.id}>
                  <td>{a.appName}</td>
                  <td>
                    {a.planName}
                    {byHead(a.unit) ? <span className="ws-item-sub" style={{ display: 'block' }}>{word(a.unit, a.quantity)}</span> : null}
                  </td>
                  <td>{day(a.since)}</td>
                  <td className="text-right tabular-nums">{inr(a.listAmount)}</td>
                  <td className="text-right">
                    {may(role, 'BILLING') && !openFor.has(a.appCode) ? (
                      <button type="button" className="ws-link" onClick={() => setEnding(a)}>
                        Take off
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      {rows.length ? <h3 id="ops-seat-changes" className="ops-h2">What the customer added</h3> : null}
      {rows.length ? (
      <table className="ws-table" aria-labelledby="ops-seat-changes">
        <thead>
          <tr>
            <th scope="col">Added</th>
            <th scope="col">What</th>
            <th scope="col">Invoice</th>
            <th scope="col" className="text-right">Amount</th>
            <th scope="col">Status</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const [label, tone] = SEAT_STATUS[c.status] || [c.status, 'off'];
            return (
              <tr key={c.id}>
                <td>{day(c.createdAt)}</td>
                <td>
                  {c.kind === 'APP' ? (
                    <>
                      {c.appName}
                      {byHead(c.unit) ? <span className="ws-item-sub" style={{ display: 'block' }}>{word(c.unit, c.added)}</span> : null}
                    </>
                  ) : (
                    <>
                      {word(c.unit, c.added)} more
                      <span className="ws-item-sub" style={{ display: 'block' }}>
                        {c.fromQuantity} to {c.toQuantity}
                      </span>
                    </>
                  )}
                </td>
                <td>
                  {c.invoice ? (
                    <button type="button" className="ws-name-link ui-mono" onClick={() => openInvoice(c.invoice.id)}>
                      {c.invoice.number}
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="text-right tabular-nums">{inr(c.invoice?.total ?? c.proratedAmount)}</td>
                <td>
                  <span className={`ws-pill ws-pill--${tone}`}>{label}</span>
                  {c.status === 'OPEN' ? <span className="ws-item-sub" style={{ display: 'block' }}>Comes off {day(c.dueAt)} if unpaid</span> : null}
                  {c.note && c.status !== 'OPEN' ? <span className="ws-item-sub" style={{ display: 'block' }}>{c.note}</span> : null}
                </td>
                <td className="text-right">
                  {c.status === 'OPEN' && may(role, 'BILLING') ? (
                    <button type="button" className="ws-link" onClick={() => setTaking(c)}>
                      Take back
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      ) : null}
      <ReasonDrawer
        open={Boolean(ending)}
        title={ending ? `Take ${ending.appName} off` : ''}
        what={ending ? `${ending.appName} comes off ${name}'s plan now and stops renewing. Its data stays. No refund is made here; raise a credit note for that.` : ''}
        confirmLabel="Take off"
        tone="danger"
        onClose={() => setEnding(null)}
        onConfirm={async (reason) => {
          await opsEndAddOn(ending.id, reason);
          notify.success(`${ending.appName} is off the plan.`);
          setEnding(null);
          load();
          reload();
        }}
      />
      <ReasonDrawer
        open={Boolean(taking)}
        title={taking?.kind === 'APP' ? 'Take this app back' : 'Take these seats back'}
        what={taking ? `${takingWhat} ${name}'s plan now, and invoice ${taking.invoice?.number || ''} is cancelled. The customer sees why in their activity.` : ''}
        confirmLabel="Take back"
        tone="danger"
        onClose={() => setTaking(null)}
        onConfirm={async (reason) => {
          await opsTakeBackSeats(taking.id, reason);
          notify.success('Taken back. The invoice is cancelled.');
          setTaking(null);
          load();
          reload();
        }}
      />
    </section>
  );
}
