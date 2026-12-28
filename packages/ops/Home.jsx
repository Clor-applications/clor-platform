import { quotePricingAdvice } from './quotePricingAdvice';
import { signupViews, n } from './signupFigures';
import '@ui/components/ui/DashboardBoard.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '@ui/components/ui/notify';

import { PageHead, ago } from '../../apps/admin/src/screens/wsKit';
import { DashboardArt } from '@ui/components/brand/DashboardArt';
import welcomeScene from './assets/ops-scene.webp';
import { ChevronRight } from '@ui/components/ui/lineIcons';
import { Err, Loading, ROLE, Tabs, day, when, may, useRowBusy, errorWords } from './kit';
import { workerName } from './Health';
import { daysLeft } from './trialDays';
import { daysLate, paymentCheck } from './invoiceFollowUp';
import { inr } from './money';
import { opsAudit, opsHandover, opsHealth, opsHome, opsMarkQueue, opsOverview, opsUnmarkQueue, opsWriteHandover } from './api';
import { useStaffAttention } from './useStaffAttention';
import { Button } from '@ui/components/ui/Primitives';
import { FigureLedger, PartsRing, ViewSwitch } from '@ui/components/ui/FigureViews';

const nf = (count, one, many) => `${Number(count).toLocaleString('en-IN')} ${count === 1 ? one : many}`;
const WORKER = { ok: ['Healthy', 'ws-pill ws-pill--ok'], late: ['Slow', 'ws-pill ws-pill--warn'], failing: ['Failing', 'ws-pill ws-pill--danger'] };
const initials = (s) =>
  String(s || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** One part of the page: its data, or the reason it could not load. */
function usePart(fetch) {
  const [state, setState] = useState({ d: null, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fetch()
      .then((d) => live && setState({ d, error: '' }))
      .catch((e) => live && setState({ d: null, error: errorWords(e, 'load this part of Overview') }));
    return () => {
      live = false;
    };
  }, [fetch, tick]);
  const reload = useCallback(() => {
    setState({ d: null, error: '' });
    setTick((t) => t + 1);
  }, []);
  return { ...state, reload };
}
const getOverview = () => opsOverview();
const getHome = async () => ({ ...await opsHome(), checkedAt: Date.now() });
const getHealth = () => opsHealth();
const getAudit = () => opsAudit({});
const openEndingTrials = (go, has) => has('trials') ? go('trials', { ending: '7' }) : go('customers', { status: 'ending' });

export function Home({ go, has, me }) {
  const ov = usePart(getOverview);
  const today = usePart(getHome);
  const health = usePart(getHealth);
  const audit = usePart(getAudit);
  const queueHeading = useRef(null);
  const roleAction = {
    SUPER_ADMIN: ['approvals', 'Review approvals'],
    SUPPORT: ['tickets', 'Open support tickets'],
    SALES: ['demos', 'Open demo requests'],
    BILLING: ['invoices', 'Open invoices'],
  }[me?.role];
  const canTriage = may(me?.role, 'SUPPORT', 'SALES', 'BILLING');
  const openWork = () => {
    if (roleAction && has(roleAction[0])) go(roleAction[0]);
    else queueHeading.current?.focus();
  };
  const queues = [
    ['tickets', 'Open tickets', today.d?.ticketsOpen],
    ['approvals', 'Approvals waiting', today.d?.approvalsWaiting],
    ['alerts', 'Open alerts', today.d?.alertsOpen],
  ].filter(([page, , count]) => has(page) && count != null);
  const name = me?.user?.fullName?.trim().split(/\s+/)[0];
  const views = signupViews(ov.d?.signups);
  return (
    <>
      <PageHead
        title="Overview"
        actions={
          <>
            {canTriage ? (
              <button type="button" className="ws-btn ws-btn--primary" onClick={openWork}>
                {roleAction && has(roleAction[0]) ? roleAction[1] : 'Go to today’s queue'}
              </button>
            ) : null}
            {has('health') ? (
              <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('health')}>
                Jobs &amp; workers
              </button>
            ) : null}
            {has('announcements') ? (
              <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('announcements')}>
                Post an announcement
              </button>
            ) : null}
          </>
        }
      />
      <div className="dashboard-board ops-home-board">
        <div className="ops-home-highlights">
          <section className="wsh-welcome" aria-labelledby="ops-welcome-title">
            <div className="wsh-welcome-copy">
              <div className="wsh-identity">
                <span className="wsh-welcome-company">CLOR Ops</span>
                {ROLE[me?.role] && <span className="ws-pill">{ROLE[me.role]}</span>}
              </div>
              <h2 id="ops-welcome-title">{name ? `Welcome back, ${name}.` : 'Welcome back.'}</h2>
            </div>
            {queues.length > 0 && <div className="wsh-welcome-metrics">
              {queues.map(([page, label, count]) => (
                <button key={page} type="button" className="wsh-welcome-metric" onClick={() => go(page)}>
                  <span>{label}</span>{' '}<strong>{count.toLocaleString('en-IN')} <ChevronRight size={14} aria-hidden="true" /></strong>
                </button>
              ))}
            </div>}
            <DashboardArt src={welcomeScene} />
          </section>
        </div>
        <div className="dashboard-panel ops-home-wide"><NeedsAction role={me?.role} d={today.d} error={today.error} onRetry={today.reload} go={go} has={has} canMark={canTriage} headingRef={queueHeading} /></div>
        <div className="dashboard-panel"><Handover canWrite={canTriage} /></div>
        {views.length > 0 && views[0].points.some(point => point.value > 0) && (
          <section className="dashboard-panel ops-signups ops-section" aria-labelledby="ops-signups">
            <h2 id="ops-signups" className="ops-h2">New accounts</h2>
            <p className="ws-card-blurb">Weekly Support review · Who still needs help with setup?</p>
            <ViewSwitch views={views} initial="weeks" label="Sign-up period" />
            {has('customers') && ov.d.newThisWeek > 0 && (
              <div><button type="button" className="ops-link" onClick={() => go('customers', { status: 'new-week' })}>
                Review {nf(ov.d.newThisWeek, 'account', 'accounts')} from the past 7 full days
              </button></div>
            )}
          </section>
        )}
        <div className="dashboard-panel"><RecentActions d={audit.d} error={audit.error} onRetry={audit.reload} go={go} has={has} /></div>
        <Figures d={ov.d} error={ov.error} onRetry={ov.reload} go={go} has={has} />
        <div className="dashboard-panel"><Services d={health.d} error={health.error} onRetry={health.reload} go={go} has={has} /></div>
      </div>
    </>
  );
}

/**
 * The customer base as one big figure and a ledger (owner, 22 Nov 2026, style G,
 * replacing the four tiles): accounts in all, and under it the shares that need
 * reading. Each row opens its list; a row at nought is left out.
 */
function Figures({ d, error, onRetry, go, has }) {
  if (error) return <Err onRetry={onRetry}>{error}</Err>;
  if (!d) return <Loading />;
  const all = d.accounts || 0;
  if (!all) return null;
  const paying = d.paying ?? 0;
  const share = (v) => (all ? (v || 0) / all : 0);
  const pct = Math.round(share(paying) * 100);
  const people = [d.companies ? nf(d.companies, 'company', 'companies') : null, d.users ? nf(d.users, 'person', 'people') : null].filter(Boolean).join(', ');
  const hero = {
    label: 'Customer accounts',
    value: all.toLocaleString('en-IN'),
    words: people ? `${people} signed up` : 'Accounts on CLOR',
  };
  const accountList = status => has('customers') ? () => go('customers', { status }) : undefined;
  const rows = [
    { key: 'paying', label: 'Active subscriptions', sub: `${pct}% of accounts`, value: paying, share: share(paying), tone: 'pos', onClick: accountList('subscribed') },
    {
      key: 'trials',
      label: 'Trials ending in the next 7 days',
      sub: 'Check contact preferences before following up',
      value: d.trialsEndingIn7d,
      share: share(d.trialsEndingIn7d),
      tone: 'warn',
      onClick: has('trials') || has('customers') ? () => openEndingTrials(go, has) : undefined,
    },
    { key: 'legacy', label: 'Older accounts with no plan', sub: 'Review unrestricted access with the account owner', value: d.legacy ?? 0, share: share(d.legacy), tone: 'neg', onClick: accountList('legacy') },
    { key: 'suspended', label: 'Suspended', sub: 'Signed out until staff bring them back', value: d.suspended ?? 0, share: share(d.suspended), onClick: accountList('suspended') },
  ];
  return <div className="dashboard-panel"><FigureLedger label="Customers in numbers" hero={hero} rows={rows} /></div>;
}

/* -------------------------------------------------------------- services */
function Services({ d, error, onRetry, go, has }) {
  return (
    <section className="ops-section" aria-labelledby="ops-services">
      <div className="ops-section-head">
        <h2 id="ops-services" className="ops-h2">Services</h2>
        {has('health') ? (
          <button type="button" className="ops-link" onClick={() => go('health')}>
            Background jobs →
          </button>
        ) : null}
      </div>
      {error ? (
        <Err onRetry={onRetry}>{error}</Err>
      ) : !d ? (
        <Loading />
      ) : !d.workers.length ? (
        <p className="ws-card-blurb">No background job has run in the last week.</p>
      ) : (
        <>
        <PartsRing
          label="Background services now"
          showShares
          middle={d.workers.length}
          middleWords={d.workers.length === 1 ? 'service' : 'services'}
          parts={[
            { key: 'failing', label: 'Failing now', value: d.workers.filter((w) => w.state === 'failing').length, tone: 'neg' },
            { key: 'late', label: 'Running late', value: d.workers.filter((w) => w.state === 'late').length, tone: 'warn' },
            { key: 'ok', label: 'Running well', value: d.workers.filter((w) => w.state === 'ok').length, tone: 'pos' },
          ]}
        />
        <div className="ws-table-wrap">
          <table className="ws-table">
            <caption className="sr-only">Background services</caption>
            <thead>
              <tr>
                <th>Service</th>
                <th>Now</th>
                <th className="num">Failed, last 24 hours</th>
                <th className="hidden md:table-cell">Last ran</th>
                <th className="hidden lg:table-cell">Last error</th>
              </tr>
            </thead>
            <tbody>
              {d.workers.slice(0, 6).map((w) => {
                const [word, cls] = WORKER[w.state] || [w.state, 'ws-pill'];
                return (
                  <tr key={w.worker}>
                    <td className="ops-strong">{workerName(w.worker)}</td>
                    <td>
                      <span className={cls}>{word}</span>
                    </td>
                    <td className="num">{w.failedToday}</td>
                    <td className="hidden md:table-cell">{ago(w.lastStartedAt)}</td>
                    <td className="hidden lg:table-cell ops-clip">{w.state === 'ok' ? '—' : w.lastError || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------- needs you today */
const DAY = 86_400_000;
const renewIn = (at, now) => {
  const d = Math.ceil((new Date(at).getTime() - now) / DAY);
  return d <= 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`;
};
const daysOverdue = (due, now) => {
  const d = daysLate(due, now);
  return d < 1 ? 'Due time passed today' : n(d, 'day overdue', 'days overdue');
};

/**
 * The work itself, in groups, most pressing first (server: /ops/home `work`).
 * Each row opens the thing: the account's Subscription tab, the invoice, the
 * ticket. A group shows five; "See all" opens its list already filtered to the
 * same rows, and is left out where the list has no such filter yet.
 */
function workGroups(d, go, has, now, role) {
  const w = d.work || {};
  const items = (k) => w[k]?.items || [];
  const total = (k) => Math.max(w[k]?.total || 0, items(k).length);
  const seeAll = (k, open) => (total(k) > items(k).length ? { label: `See all ${total(k)}`, open } : null);
  return [
    {
      k: 'trials',
      title: 'Trials ending in the next 7 days',
      more: seeAll('trials', () => openEndingTrials(go, has)),
      rows: items('trials').map((t) => ({
        id: t.accountId,
        pill: [daysLeft(t.trialEndsAt, now).replace(/^./, (c) => c.toUpperCase()), 'warn'],
        title: t.customer || 'A customer',
        sub: `Trial ends ${day(t.trialEndsAt)}${t.trialDeclined ? ' · Follow-ups stopped' : ''}`,
        open: () => go('customers', {}, t.accountId, 'subscription'),
      })),
    },
    {
      k: 'invoices',
      title: 'Overdue invoices',
      more: seeAll('invoices', () => go('invoices', { status: 'OVERDUE' })),
      rows: items('invoices').map((i) => ({
        id: i.id,
        reference: i.number,
        pill: i.paymentStarted ? ['Check payment', 'warn'] : ['Overdue', 'danger'],
        title: i.customer || 'A customer',
        sub: (
          <>
            <span className="ui-mono">{i.number || 'No number'}</span> · {daysOverdue(i.dueDate, now)}
            {i.paymentStarted && <span className="ws-item-sub">{paymentCheck}</span>}
          </>
        ),
        money: i.total,
        open: () => go('invoices', {}, i.id),
      })),
    },
    {
      k: 'tickets',
      title: d.ticketsOverADay ? `Tickets: urgent or not taken · ${n(d.ticketsOverADay, 'has', 'have')} waited over a day` : 'Tickets: urgent or not taken',
      /* Tickets has no filter for these yet, so the link says what it opens and carries no number. */
      more: total('tickets') > items('tickets').length ? { label: 'All tickets', open: () => go('tickets', { status: 'attention' }) } : null,
      rows: items('tickets').map((t) => ({
        id: t.id,
        reference: t.code,
        pill: t.priority === 'URGENT' ? ['Urgent', 'danger'] : ['Not taken', 'warn'],
        title: t.subject,
        sub: (
          <>
            <span className="ui-mono">{t.code}</span> · {t.customer || 'A customer'}
            {t.priority === 'URGENT' && !t.assigned ? ' · not taken' : ''}
          </>
        ),
        end: `Opened ${ago(t.createdAt)}`,
        open: () => go('tickets', {}, t.id),
      })),
    },
    {
      k: 'approvals',
      title: 'Approvals waiting',
      more: seeAll('approvals', () => go('approvals')),
      rows: has('approvals') ? items('approvals').map((a) => {
        const canReview = a.canDecide === true && !a.mine && may(role, 'BILLING');
        return {
          id: a.id,
          pill: ['Waiting', 'warn'],
          title: a.summary,
          label: a.customer ? a.summary + ' for ' + a.customer : a.summary,
          sub: [a.kindWord, a.customer, a.mine ? 'asked by you' : a.askedBy && 'asked by ' + a.askedBy].filter(Boolean).join(' · '),
          advice: a.mine ? 'Your request needs another reviewer.' : canReview
            ? 'Review the terms before deciding.' : 'Finance or an Ops owner can review this request.',
          deadline: a.expiresAt,
          canTake: canReview,
          open: () => go('approvals', { from: 'home' }, a.id),
        };
      }) : [],
    },
    {
      k: 'payments',
      title: 'Payment updates to check',
      more: has('payments') && total('payments') > items('payments').length ? { label: 'Open Payments', open: () => go('payments', { status: 'failed-week' }) } : null,
      rows: items('payments').map((p) => ({
        id: p.id,
        pill: ['Check update', 'danger'],
        title: p.customer || 'Unmatched payment update',
        sub: p.detail || 'Check with Billing before contacting the client.',
        money: p.amount,
        open: has('payments') ? () => go('payments', { status: 'failed-week', ...(p.accountId && { account: p.accountId }) })
          : p.accountId ? () => go('customers', {}, p.accountId, 'money') : null,
        advice: has('payments') ? undefined : 'Ask Billing to check the Payments log before contacting anyone.',
      })),
    },
    {
      /* Round 55 (renewals B): paid plans renewing in the next 30 days, with the amount and when the customer last signed in. */
      k: 'renewals',
      title: 'Renewals in the next 30 days',
      more: total('renewals') > items('renewals').length ? { label: `See all ${total('renewals')}`, open: () => go('subscriptions', { status: 'renewing' }) } : null,
      rows: items('renewals').map((r) => ({
        id: r.accountId,
        pill: [renewIn(r.renewsAt, now), 'info'],
        title: r.customer || 'A customer',
        sub: `Plan review ${day(r.renewsAt)} · ${r.amount == null ? 'check with Billing' : 'plan only, before GST'}${r.interval ? ` · ${r.interval === 'year' ? 'yearly' : 'monthly'}` : ''} · ${r.lastActiveAt ? `last active ${ago(r.lastActiveAt)}` : 'nobody has signed in'}`,
        money: r.amount != null ? r.amount : undefined,
        open: () => go('customers', {}, r.accountId, 'subscription'),
      })),
    },
    {
      /* An active plan can be granted manually. Its price is not a payment record. */
      k: 'quiet',
      title: 'Quiet accounts',
      note: 'Active plans with no sign-in for 14 days. Check the contact choice before calling.',
      more: total('quiet') > items('quiet').length ? { label: `See all ${total('quiet')}`, open: () => go('customers', { status: 'quiet' }) } : null,
      rows: items('quiet').map((q) => ({
        id: q.accountId,
        pill: ['Quiet', 'warn'],
        title: q.customer || 'A customer',
        sub: q.lastActiveAt ? `Nobody has signed in since ${day(q.lastActiveAt)}` : 'Nobody has ever signed in',
        money: q.monthly != null ? q.monthly : undefined,
        end: 'monthly plan value',
        open: () => go('customers', {}, q.accountId),
      })),
    },
    {
      /* A trial opened a week or more ago that nobody came back to after the first day. */
      k: 'stalled',
      title: 'Trials nobody came back to',
      more: total('stalled') > items('stalled').length ? { label: `See all ${total('stalled')}`, open: () => (has('trials') ? go('trials', { activity: 'stalled' }) : go('customers', { status: 'stalled' })) } : null,
      rows: items('stalled').map((t) => ({
        id: t.accountId,
        pill: ['Stalled', 'warn'],
        title: t.customer || 'A customer',
        sub: `Signed up ${day(t.signedUpAt)} · ${t.lastActiveAt ? 'not seen since that day' : 'never signed in'}${t.trialDeclined ? ' · Follow-ups stopped' : ''}`,
        end: `Trial ends ${day(t.trialEndsAt)}`,
        open: () => go('customers', {}, t.accountId),
      })),
    },
  ].filter((g) => g.rows.length);
}

/** What Home still knows only as a number: each opens its list. */
function countRows(d, go, has, role, attention) {
  const pricing = may(role, 'SALES', 'BILLING') && quotePricingAdvice(d.demoPricingStatus, role);
  const reviewBook = d.demoPricingStatus !== 'UNAVAILABLE' && may(role, 'BILLING');
  const pricePage = reviewBook ? 'pricing' : 'demoPricing';
  const listed = (k) => Boolean(d.work?.[k]?.items?.length);
  const problem = attention[0];
  const checksUnavailable = d.staffChecks === null;
  return [
    has('alerts') && (checksUnavailable || problem) ? {
      k: 'staffChecks', tag: 'Platform', tone: 'warn', action: 'Review staff checks',
      title: checksUnavailable ? 'Staff checks could not be verified'
        : attention.length > 1 ? 'Two staff checks need review' : problem.title,
      note: checksUnavailable || attention.length > 1
        ? 'Check new enquiries and attendance manually. Ask an Ops owner to verify both rules.'
        : problem.team + (problem.key === 'sync' ? ' · Check attendance before payroll.' : ' · Check new enquiries before calling.'),
      open: () => go('alerts', { section: 'automations' }),
    } : null,
    d.alertsOpen
      ? { k: 'alerts', tag: 'Platform', tone: d.alertsCritical ? 'danger' : 'warn', label: 'Alerts', title: n(d.alertsOpen, 'alert is open', 'alerts are open'), note: d.alertsCritical ? `${n(d.alertsCritical, 'is urgent', 'are urgent')}` : 'Nothing urgent', open: () => go('alerts') }
      : null,
    /* Open tickets that are all taken and none urgent are not listed above, but customers still wait. */
    d.ticketsOpen && !listed('tickets')
      ? { k: 'tickets', tag: 'Support', tone: 'warn', label: 'Tickets', title: n(d.ticketsOpen, 'ticket needs an answer', 'tickets need an answer'), note: `${n(d.ticketsOpen, 'customer waits', 'customers wait')} for an answer`, open: () => go('tickets', { status: 'OPEN' }) }
      : null,
    pricing && has(pricePage)
      ? { k: 'pricing', tag: 'Pricing', tone: 'warn', action: reviewBook ? 'Open price books' : 'Open demo pricing', ...pricing, open: () => go(pricePage) }
      : null,
    d.newDemos
      ? {
          k: 'demos',
          tag: 'Sales',
          tone: 'warn',
          label: 'Demo requests',
          title: n(d.newDemos, 'new demo request', 'new demo requests'),
          note: [`${n(d.newDemos, 'new request waits', 'new requests wait')} for a call`, d.demosToday ? `${d.demosToday} came in today` : null]
            .filter(Boolean).join(' · '),
          open: () => go('demos', { status: 'NEW' }),
        }
      : null,
    d.followUpsDue
      ? {
          k: 'demo-calls',
          tag: 'Sales',
          tone: 'warn',
          label: 'Demo callbacks',
          title: n(d.followUpsDue, 'follow-up due', 'follow-ups due'),
          note: 'Includes overdue calls and linked accounts. Check the latest contact first.',
          open: () => go('demos', { view: 'due' }),
        }
      : null,
    d.trialsEnding && !listed('trials')
      ? { k: 'trials', tag: 'Trials', tone: 'warn', label: 'Trials ending in the next 7 days', title: `${n(d.trialsEnding, 'trial ends', 'trials end')} in the next 7 days`, note: 'Check the latest contact before calling.', open: () => openEndingTrials(go, has) }
      : null,
    d.failedPayments && !listed('payments')
      ? { k: 'payments', tag: 'Billing', tone: 'danger', label: 'Payment updates to check', title: n(d.failedPayments, 'payment update needs checking', 'payment updates need checking'), note: 'Check with Billing before contacting the client. Money may already have moved.', open: has('payments') ? () => go('payments', { status: 'failed-week' }) : null }
      : null,
    d.failedEmails
      ? { k: 'emails', tag: 'Email', tone: 'warn', label: 'Failed emails', title: n(d.failedEmails, 'email failed', 'emails failed'), note: `${n(d.failedEmails, 'email', 'emails')} this week did not go`, open: () => go('emailLog', { status: 'failed-week' }) }
      : null,
    d.overdue
      ? { k: 'overdue', tag: 'Billing', tone: 'danger', label: 'Overdue', title: n(d.overdue, 'account is overdue', 'accounts are overdue'), note: `${n(d.overdue, 'customer is', 'customers are')} past their trial or payment`, open: () => go('customers', { status: 'overdue' }) }
      : null,
    d.suspended
      ? { k: 'suspended', tag: 'Access', tone: 'off', label: 'Suspended', title: n(d.suspended, 'account is suspended', 'accounts are suspended'), note: `${n(d.suspended, 'customer is', 'customers are')} shut out until resumed`, open: () => go('customers', { status: 'suspended' }) }
      : null,
  ].filter(Boolean);
}

/*
 * The queue by whose work it is (20 Nov 2026): Sales looks at customers, Finance at money, Support at
 * tickets, whoever is on call at the platform. Every group and every count row belongs to one; one
 * not named here is a customer matter.
 */
const QUEUE_PART = {
  trials: 'customers', quiet: 'customers', stalled: 'customers', suspended: 'customers',
  pricing: 'money', invoices: 'money', payments: 'money', renewals: 'money', approvals: 'money', overdue: 'money',
  tickets: 'support',
  alerts: 'platform', staffChecks: 'platform', emails: 'platform',
};
const partOf = (k) => QUEUE_PART[k] || 'customers';
const QUEUE_FILTERS = [['all', 'All'], ['mine', 'Mine'], ['customers', 'Customers'], ['money', 'Money'], ['support', 'Support'], ['platform', 'Platform']];

const rowName = row => [row.label || row.title, row.reference].filter(Boolean).join(' · ');

function NeedsAction({ role, d, error, onRetry, go, has, canMark = false, headingRef }) {
  const now = d?.checkedAt;
  /*
   * Marks on a row (server: /ops/home/marks). "Mine" says who is on it, for everybody; "Not today" puts
   * the row away for this staff member until tomorrow. The page's own copy after a change, else what it loaded with.
   */
  const [changed, setChanged] = useState(null);
  const [showLater, setShowLater] = useState(false);
  const [message, setMessage] = useState('');
  const feedback = useRef(null);
  const marks = changed || d?.marks || { mine: {}, later: [] };
  const later = new Set(marks.later || []);
  // Every write returns the entire set of marks. Keep snapshots in order.
  const saving = useRowBusy();
  const pending = saving.busy('queue');
  const refresh = (notice = '') => {
    setChanged(null);
    setMessage(notice);
    onRetry();
  };
  useEffect(() => {
    if (message && document.activeElement === document.body) feedback.current?.focus();
  }, [message, error, d]);
  const mark = (fn, key, kind, row, holder) => saving.run('queue', async () => {
    setMessage('');
    if (holder && !holder.markId) {
      refresh('Refresh the page to check who is reviewing this row before changing it.');
      return;
    }
    try {
      const result = holder ? await fn(key, kind, holder.markId) : await fn(key, kind);
      if (!result?.marks?.mine || !Array.isArray(result.marks.later)) throw new Error();
      setChanged(result.marks);
      if (kind === 'MINE') {
        const current = result.marks.mine[key];
        setMessage(rowName(row) + ' — ' + (current?.me ? 'You are reviewing this row. The original assignment stays the same.'
          : current ? `${current.name} is reviewing this row. Check with them before contacting the client.`
            : 'No one is marked as reviewing this row. The original assignment stays the same.'));
      }
    } catch (e) {
      const reason = e.status === 409 ? 'This row changed.' : e.status === 403
        ? 'You cannot change this row.' : 'We could not confirm the change.';
      refresh(rowName(row) + ' — ' + reason + ' Check with the person shown and review the original record before contacting the client.');
    }
  });
  const takeOver = async (key, r, holder) => {
    if (pending) return;
    const subject = [rowName(r), typeof r.sub === 'string' ? r.sub : ''].filter(Boolean).join(' · ');
    const ok = await confirmDialog({
      title: `Take over from ${holder.name}?`,
      message: `${subject}. You will be shown as reviewing this row. The original assignment stays the same. Check with ${holder.name} before contacting the client.`,
      confirmLabel: 'Take over',
      cancelLabel: 'Leave it with them',
      tone: 'primary',
    });
    if (ok) mark(opsMarkQueue, key, 'MINE', r, holder);
  };
  const all = d ? workGroups(d, go, has, now, role) : [];
  const putAway = all.reduce((sum, g) => sum + g.rows.filter((r) => later.has(`${g.k}:${r.id}`)).length, 0);
  const [filter, setFilter] = useState('all');
  const visible = all.map((g) => ({ ...g, rows: showLater ? g.rows : g.rows.filter((r) => !later.has(`${g.k}:${r.id}`)) })).filter((g) => g.rows.length || g.more);
  const attention = useStaffAttention(d?.staffChecks);
  const allCounts = d ? countRows(d, go, has, role, attention) : [];
  const isMine = (g, r) => Boolean(marks.mine?.[`${g.k}:${r.id}`]?.me);
  /* How many rows each filter holds, so an empty one is not offered. "Mine" counts rows taken; a count row cannot be taken. */
  const size = {
    all: visible.reduce((n0, g) => n0 + g.rows.length, 0) + allCounts.length,
    mine: visible.reduce((n0, g) => n0 + g.rows.filter((r) => isMine(g, r)).length, 0),
  };
  for (const g of visible) size[partOf(g.k)] = (size[partOf(g.k)] || 0) + (g.rows.length || 1);
  for (const c of allCounts) size[partOf(c.k)] = (size[partOf(c.k)] || 0) + 1;
  const offered = QUEUE_FILTERS.filter(([k]) => k === 'all' || size[k]);
  /* A filter that emptied (its last row was let go, or put away) falls back to everything. */
  const on = offered.some(([k]) => k === filter) ? filter : 'all';
  const groups = on === 'all' ? visible : on === 'mine' ? visible.map((g) => ({ ...g, rows: g.rows.filter((r) => isMine(g, r)) })).filter((g) => g.rows.length) : visible.filter((g) => partOf(g.k) === on);
  const counts = on === 'all' ? allCounts : on === 'mine' ? [] : allCounts.filter((c) => partOf(c.k) === on);
  return (
    <section className="ops-section ops-home-queue" aria-labelledby="ops-needs">
      <div className="ops-section-head">
        <h2 id="ops-needs" className="ops-h2" ref={headingRef} tabIndex={-1}>Needs you today</h2>
        {d && <button type="button" className="ops-link" disabled={pending} onClick={() => refresh('Queue refreshed. Check the original assignment before contacting the client.')}>Refresh queue</button>}
      </div>
      {message && <p tabIndex={-1} ref={feedback} role="status" className="ws-notice">
        {error ? 'Could not verify who is reviewing this work. Retry before contacting the client.' : !d ? 'Checking the latest work…' : message}
      </p>}
      {!message && canMark && groups.some(g => g.rows.length) && <p className="ops-quiet-line">Mine shows who is reviewing a row. Open the record to check its owner and last contact.</p>}
      {error ? (
        <Err onRetry={onRetry}>{error}</Err>
      ) : !d ? (
        <Loading />
      ) : !groups.length && !counts.length ? (
        <p className="ops-quiet-line">{putAway ? 'All preview rows are put away for today.' : 'Nothing needs you today.'}</p>
      ) : (
        <>
          {offered.length > 2 ? <Tabs label="Whose work" value={on} onChange={setFilter} tabs={offered.map(([k, name]) => [k, k === 'all' ? name : `${name} (${size[k]})`])} /> : null}
          {groups.map((g) => (
            <div key={g.k} className="ops-section">
              <div className="ops-section-head">
                <h3 id={`ops-needs-${g.k}`} className="ws-item-title">{g.title}</h3>
                {g.more ? (
                  <button type="button" className="ops-link" aria-label={`${g.more.label}: ${g.title}`} onClick={g.more.open}>
                    {g.more.label} →
                  </button>
                ) : null}
              </div>
              {g.note && <p className="ws-item-sub">{g.note}</p>}
              {!g.rows.length ? <p className="ops-quiet-line">Preview put away. Open the full list to check the remaining work.</p> : (
              <ul className="ws-list ws-list--ground" aria-labelledby={`ops-needs-${g.k}`}>
                {g.rows.map((r) => {
                  const key = `${g.k}:${r.id}`;
                  const holder = marks.mine?.[key];
                  const away = later.has(key);
                  return (
                  <li key={r.id}>
                    <div className={`ops-need${canMark || holder ? ' ops-need--marks' : ''}`}>
                      <span className={`ws-pill ws-pill--${r.pill[1]}`}>{r.pill[0]}</span>
                      <span className="ws-item-text">
                        {r.open ? <button type="button" className="ws-name-link justify-self-start text-left" aria-label={r.label} aria-describedby={`ops-row-${key}`} onClick={r.open}>{r.title}</button> : <strong>{r.title}</strong>}
                        <span className="ws-item-sub" id={`ops-row-${key}`}>{r.sub}</span>
                        {r.advice && <span className="ws-item-sub">{r.advice}</span>}
                        {r.deadline && <time className="ws-item-sub" dateTime={r.deadline}>Expires {when(r.deadline)} IST</time>}
                      </span>
                      {r.money != null ? (
                        <span className="ops-need-detail ops-ink text-right tabular-nums">{inr(r.money)}{r.end ? <span className="ws-item-end"> {r.end}</span> : null}</span>
                      ) : r.end ? (
                        <span className="ops-need-detail ws-item-end">{r.end}</span>
                      ) : null}
                      {canMark || holder ? (
                        <span className="ops-need-marks">
                          {holder ? <span className="ws-item-sub">{holder.me ? 'Yours' : `${holder.name} is on it`}</span> : null}
                          {canMark ? (
                            <>
                              {holder?.me ? (
                                <button type="button" className="ops-link" aria-describedby={`ops-row-${key}`} disabled={pending} aria-label={`Let go: ${r.label || r.title}`} onClick={() => mark(opsUnmarkQueue, key, 'MINE', r, holder)}>Let go</button>
                              ) : r.canTake === false ? null : (
                                <button type="button" className="ops-link" aria-describedby={`ops-row-${key}`} disabled={pending} aria-label={`${holder ? 'Take over' : 'Mine'}: ${r.label || r.title}`} onClick={() => (holder ? takeOver(key, r, holder) : mark(opsMarkQueue, key, 'MINE', r))}>{holder ? 'Take over' : 'Mine'}</button>
                              )}
                              {away ? (
                                <button type="button" className="ops-link" aria-describedby={`ops-row-${key}`} disabled={pending} aria-label={`Bring back: ${r.label || r.title}`} onClick={() => mark(opsUnmarkQueue, key, 'LATER', r)}>Bring back</button>
                              ) : (
                                <button type="button" className="ops-link" aria-describedby={`ops-row-${key}`} disabled={pending} aria-label={`Not today: ${r.label || r.title}`} onClick={() => mark(opsMarkQueue, key, 'LATER', r)}>Not today</button>
                              )}
                            </>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                  </li>
                  );
                })}
              </ul>)}
            </div>
          ))}
          {counts.length ? (
            <div className="ops-section">
              {groups.length ? <h3 id="ops-needs-also" className="ws-item-title">Also waiting</h3> : null}
              <ul className="ws-list ws-list--ground" aria-label="Also waiting">
                {counts.map((r) => (
                  <li key={r.k}>
                    <div className={r.action ? "ops-need ops-need--action" : "ops-need"}>
                      <span className={`ws-pill ws-pill--${r.tone}`}>{r.tag}</span>
                      <span className="ws-item-text">
                        <span className="ws-item-title">{r.title}</span>
                        <span className="ws-item-sub">{r.note}</span>
                      </span>
                      {r.open && <button type="button" className="ops-need-detail ops-link" aria-label={r.action || `Open ${r.label}`} onClick={r.open}>
                        {r.action || 'Open'} →
                      </button>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
      {pending && <p role="status" className="ops-quiet-line">Saving your queue change…</p>}
      {putAway ? (
        <p className="ops-quiet-line" role="status">
          {n(putAway, 'row', 'rows')} put away until tomorrow at midnight India time. Deadlines stay the same.{' '}
          <button type="button" className="ops-link" onClick={() => { setFilter('all'); setShowLater((v) => !v); }}>{showLater ? 'Hide them' : 'Show them'}</button>
        </p>
      ) : null}
      {d?.yesterday ? (
        <p className="ops-quiet-line" aria-label="Yesterday">
          Yesterday: {n(d.yesterday.signUps, 'sign-up', 'sign-ups')} · {n(d.yesterday.demos, 'demo request', 'demo requests')} · <span className="tabular-nums">{inr(d.yesterday.collected)}</span> collected
          {d.yesterday.invoicesPaid ? ` on ${n(d.yesterday.invoicesPaid, 'invoice', 'invoices')}` : ''} · {n(d.yesterday.lost, 'customer left', 'customers left')}
        </p>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------- recent actions */
function RecentActions({ d, error, onRetry, go, has }) {
  const events = (d?.events || []).slice(0, 4);
  return (
    <section className="ops-section" aria-labelledby="ops-recent">
      <div className="ops-section-head">
        <h2 id="ops-recent" className="ops-h2">Recent staff actions</h2>
        {has('audit') ? (
          <button type="button" className="ops-link" onClick={() => go('audit')}>
            Staff audit log →
          </button>
        ) : null}
      </div>
      {error ? (
        <Err onRetry={onRetry}>{error}</Err>
      ) : !d ? (
        <Loading />
      ) : !events.length ? (
        <p className="ops-quiet-line">No staff action yet.</p>
      ) : (
        <ul className="ws-list ws-list--ground" aria-label="Recent staff actions">
          {events.map((e) => {
            const who = e.operator?.fullName || e.operator?.email || 'Staff';
            return (
              <li key={e.id}>
                <div className="ops-recent">
                  <span className="ops-initials ops-initials--sm" aria-hidden="true">{initials(who)}</span>
                  <span className="ws-item-text">
                    <span className="ws-item-sub ops-ink">
                      <strong>{who}</strong> {String(e.label || e.action || '').replace(/^./, (c) => c.toLowerCase())}
                      {e.accountName ? ` · ${e.accountName}` : ''}
                    </span>
                    {e.summary ? <span className="ws-item-sub">Reason: {e.summary}</span> : null}
                    {/* The field-by-field detail stays in the Audit log; here it read as raw fields (QA, 19 Nov 2026). */}
                  </span>
                  <time className="ws-item-end" dateTime={e.at} title={day(e.at)}>{ago(e.at)}</time>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------------- handover */
/**
 * Round 55 (handover A): what one shift leaves for the next, the newest note,
 * with who wrote it and when. Writing a new one keeps the old ones on record.
 */
function Handover({ canWrite }) {
  const [state, setState] = useState({ note: undefined, error: '' });
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    opsHandover()
      .then((r) => live && setState({ note: r.note || null, error: '' }))
      .catch((e) => live && setState({ note: null, error: errorWords(e, 'load the handover note') }));
    return () => {
      live = false;
    };
  }, [tick]);
  const retry = () => {
    setState({ note: undefined, error: '' });
    setTick((t) => t + 1);
  };
  const save = async () => {
    setBusy(true);
    setSaveError('');
    try {
      const r = await opsWriteHandover(draft.trim());
      setState({ note: r.note, error: '' });
      setDraft(null);
    } catch (e) {
      setSaveError(errorWords(e, 'save the handover note'));
    } finally {
      setBusy(false);
    }
  };
  const { note, error } = state;
  return (
    <section className="ops-section" aria-labelledby="ops-handover">
      <div className="ops-section-head">
        <h2 id="ops-handover" className="ops-h2">Handover</h2>
        {canWrite && draft === null && note !== undefined ? (
          <button type="button" className="ops-link" onClick={() => setDraft('')}>
            {note ? 'Write a new note' : 'Write a note'}
          </button>
        ) : null}
      </div>
      {error ? (
        <Err onRetry={retry}>{error}</Err>
      ) : note === undefined ? (
        <Loading />
      ) : draft !== null ? (
        <div className="grid gap-2">
          <label className="grid gap-1">
            <span className="sr-only">Handover note</span>
            <textarea className="ui-input" rows={4} maxLength={2000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="What the next person should pick up: customers waiting, calls promised, anything half done." />
          </label>
          <Err>{saveError}</Err>
          <div className="flex gap-2">
            <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={draft.trim().length < 3} onClick={save}>
              Save note
            </Button>
            <button type="button" className="ws-btn ws-btn--quiet" onClick={() => (setDraft(null), setSaveError(''))}>Cancel</button>
          </div>
        </div>
      ) : note ? (
        <div className="grid gap-1">
          <p className="ops-ink" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{note.body}</p>
          <span className="ws-item-sub">{note.mine ? 'You' : note.by} · {ago(note.at)}</span>
        </div>
      ) : (
        <p className="ops-quiet-line">No handover note yet.</p>
      )}
    </section>
  );
}
