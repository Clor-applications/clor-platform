import { hostForApp } from '@platform/appHosts';
import { CountLine } from '@ui/components/ui/CountLine';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, UserPlus } from '@ui/components/ui/lineIcons';

import { getAccountMe, listAccountMembers, listInvitations, listTickets, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import { planSentence } from './planWords';
import { getFirmBoard, listEngagements } from '@platform/admin/engagements';
import { needWhen } from './firmBoardModel';
import { AppMark, ICON, LoadError, Meter, colourIcon, productIcon, seatState } from './wsKit';
import { rupees, seatsByApp, securityOf } from './overviewFigures';
import { orgId } from '@platform/context';
import { apiFetch } from '@platform/http';
import { getPolicy } from '@platform/admin/security';
import { SetupChecklist, setupSteps } from './SetupGuide';
import { CallMe } from './CallMe';
import './workspace.css';
import './ws-home.css';
import './ws-overview.css';
import './ws-glance.css';
import { AccessReports, HomeShortcuts, MembersByCompany, RecentActivity, SignIns } from './HomeReports';
import HomeKpis from './HomeKpis';
import HomeSetupGauge from './HomeSetupGauge';
import welcomeArt from '../assets/welcome-checkmark.svg';

/**
 * Workspace → Overview (redesign W-R4; Workspace plan 11 Nov 2026, P0).
 *
 * Answers five questions in this order: which companies do I run, who has
 * access, which apps are on, what needs me, and what is my subscription
 * doing. It is not another HR or Books screen: it shows summaries the reader
 * may see and links to the screen that owns each one.
 *
 * The starting point, not a menu: what this account runs, what needs doing,
 * what happened. The administration links moved to the sidebar where they
 * belong; this page shows information and a few contextual actions.
 *
 * Everything comes from the server and nothing is invented: the person's
 * account role and their own app access (/account/me); for owners and
 * administrators the account's companies, plan and usage (/account/overview),
 * members and pending invitations, and the account's activity. A member sees
 * their apps and help; numbers they may not read are not drawn at all.
 */

/* The account-level role, said as such: an account owner is not a company admin or an app role. */
const ROLE_LABEL = { OWNER: 'Owner', ADMIN: 'Administrator', BILLING_ADMIN: 'Billing admin', MEMBER: 'Member' };
/** What an app is to this company and this person right now (spec §18): never one universal "switched on". */
export function appState(app, tenant, myApps = null) {
  if (!app.available) return { key: 'soon', label: 'Coming soon', pill: 'ws-pill' };
  if ((tenant?.subscriptions || []).includes(app.id)) {
    /* Switched on for the company is not the same as open to this person: that takes a role. */
    if (Array.isArray(myApps) && !myApps.includes(app.id)) return { key: 'noaccess', label: 'Access not assigned', pill: 'ws-pill' };
    return { key: 'open', label: 'Active', pill: 'ws-pill ws-pill--ok' };
  }
  /* Unrestricted billing (no plan assigned) owns everything sellable; a plan names what it includes. */
  const onPlan = !tenant?.billing?.restricted || (tenant.billing.ownedApps || []).includes(app.id);
  return onPlan ? { key: 'off', label: 'Not switched on', pill: 'ws-pill ws-pill--off' } : { key: 'plan', label: 'Not in plan', pill: 'ws-pill' };
}

/** A count in the figure face (DESIGN.md: numbers are tabular); words beside it stay in the text face. */
const N = ({ children }) => <span className="ui-num">{children}</span>;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const APP_NAME = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', projects: 'Projects' };

export const hostLabel = (id) => hostForApp(id, 'app.clor.in') || `${id}.clor.in`;

const firstName = (user) => String(user?.firstName || user?.fullName || '').trim().split(/\s+/)[0] || '';

/* Where each app says how today stands (its own overview endpoint). */
const TODAY_SOURCES = [
  { app: 'attendance', path: 'attendance/overview' },
  { app: 'people', path: 'people/overview' },
  { app: 'payroll', path: 'payroll/overview' },
];
/* Whole rupees in the Indian grouping; payroll totals arrive in rupees. */
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Today's lines, one per app that answered: a figure, what it counts, and one line of detail. Pure, for the tests. */
export function todayLines(today = {}) {
  const lines = [];
  const att = today.attendance;
  if (att && att.headcount != null) {
    const out = [att.onLeave ? `${att.onLeave} on leave` : null, att.absent ? `${att.absent} absent` : null, att.notMarked ? `${att.notMarked} not marked` : null].filter(Boolean);
    lines.push({
      app: 'attendance',
      screen: 'overview',
      value: att.holiday ? 'Holiday' : `${(att.present || 0) + (att.halfDay || 0)}`,
      note: att.holiday ? null : `of ${att.headcount}`,
      label: att.holiday ? att.holiday : 'In today',
      sub: att.holiday ? null : out.length ? out.join(' · ') : att.headcount ? 'Everyone is accounted for' : 'No one is tracked yet',
    });
  }
  const ppl = today.people;
  if (ppl && ppl.headcount != null) {
    const joined = (ppl.joinedThisMonth || []).length;
    const bday = (ppl.upcomingBirthdays || [])[0];
    lines.push({
      app: 'people',
      screen: 'home',
      value: `${ppl.headcount}`,
      label: ppl.headcount === 1 ? 'Person' : 'People',
      sub: [joined ? `${joined} joined this month` : null, bday ? `${bday.name}’s birthday ${bday.days === 0 ? 'today' : bday.days === 1 ? 'tomorrow' : `in ${bday.days} days`}` : null].filter(Boolean).join(' · ') || 'No one joined this month',
    });
  }
  const pay = today.payroll?.overview;
  if (pay) {
    const run = pay.currentRun;
    lines.push({
      app: 'payroll',
      screen: 'overview',
      value: run ? inr(run.net) : '—',
      label: pay.currentPeriod ? `${pay.currentPeriod.name} payroll` : 'Payroll',
      sub: run ? `${run.stage} · ${run.employeeCount} ${run.employeeCount === 1 ? 'person' : 'people'}` : pay.currentPeriod ? 'Pay run not started' : 'No open pay period',
    });
  }
  return lines;
}

/**
 * What waits on this reader in every app of this company (Workspace plan P1):
 * People and Attendance, Books approvals, Payroll approvals. Counts and the
 * screen that owns each; the app decides, Workspace points.
 */
const getWaiting = () => apiFetch(`/orgs/${encodeURIComponent(orgId())}/workspace/waiting`, { skipWarehouseHeader: true });

const dateWords = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const DAY = 86400000;
const WEEK = 7 * DAY;
const inDays = (n) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/** What the subscription itself needs said (server: subscriptionWatch). Lapsed is the plan line's, said once. */
export function renewalNotice(renewal, planBad = false) {
  if (!renewal) return null;
  if (renewal.warn === 'trial-ending') return { tone: 'warn', title: `Your trial ends ${inDays(renewal.daysLeft)}`, sub: `On ${dateWords(renewal.endsAt)}. Choose a plan to keep your apps open.` };
  if (renewal.warn === 'ending') return { tone: 'warn', title: `Your plan stops ${inDays(renewal.daysLeft)}`, sub: `It is set to end on ${dateWords(renewal.endsAt)} and not renew.` };
  if (renewal.warn === 'lapsed' && !planBad) return { tone: 'danger', title: 'Your plan has lapsed', sub: 'Your data is safe; renew to keep working in your apps.' };
  return null;
}

export default function AdminHome({ user, tenant, catalog = [], navItems = [], openScreen, openApp, accountName = '', pageHelp }) {
  const [me, setMe] = useState(undefined);
  const [overview, setOverview] = useState(null);
  const [members, setMembers] = useState(null);
  const [pending, setPending] = useState(null);
  const [directory, setDirectory] = useState(null);
  const [waiting, setWaiting] = useState(null);
  const [tickets, setTickets] = useState(null);
  const [outside, setOutside] = useState(null);
  const [board, setBoard] = useState(null);
  const [invites, setInvites] = useState(null);
  const [setupFacts, setSetupFacts] = useState(null);
  const [today, setToday] = useState({});
  /* The queue can show one subject at a time. */
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [area, setArea] = useState(null);
  /* Who this is could not be read: the queue says so, with a retry, instead of "Nothing needs your action". */
  const [meFailed, setMeFailed] = useState(false);
  const [checks, setChecks] = useState({});
  const sources = useRef(new Map());
  const [attempt, setAttempt] = useState(0);
  /* Which apps are on here, as one string: the effect below reads it and must not re-run on a new array of the same apps. */
  const subsKey = (tenant?.subscriptions || []).join(',');

  useEffect(() => {
    let live = true;
    const reads = new Map();
    sources.current = reads;
    const read = (label, fetch, apply) => {
      const refresh = () => {
        setChecks((current) => ({ ...current, [label]: 'loading' }));
        Promise.resolve().then(fetch).then((response) => {
          if (!live) return;
          apply(response);
          setChecks((current) => ({ ...current, [label]: 'ready' }));
        }).catch(() => {
          if (live) setChecks((current) => ({ ...current, [label]: 'failed' }));
        });
      };
      reads.set(label, refresh);
      refresh();
    };
    Promise.resolve().then(() => {
      if (!live) return null;
      setMe(undefined);
      setMeFailed(false);
      setChecks({});
      return getAccountMe();
    }).then((r) => {
        if (!live) return;
        setMeFailed(false);
        setMe(r || null);
        const role = r?.role;
        if (role === 'OWNER' || role === 'ADMIN' || role === 'BILLING_ADMIN') {
          read('plan and companies', getAccountOverview, (result) => setOverview(result || null));
        }
        if (role === 'OWNER' || role === 'ADMIN') {
          read('member counts', listAccountMembers, (result) => setMembers(result?.members || []));
          read('invitations', listInvitations, (result) => {
            const next = result?.invitations || [];
            setInvites(next);
            setPending(next.filter((item) => item.status === 'PENDING').length);
          });
          const org = tenant?.id;
          read('setup checks', () => Promise.all([
            org ? apiFetch(`/orgs/${encodeURIComponent(org)}/company-profile`, { skipWarehouseHeader: true }) : null,
            getPolicy(),
          ]), ([profile, policy]) => setSetupFacts({ profile: profile?.company || null, policy: policy?.policy || null }));
          read('member access', memberDirectory, (result) => setDirectory(result?.members || []));
          read('engagements', listEngagements, (result) => setOutside(result ? { ...result, readAt: Date.now() } : null));
          read('firm board', getFirmBoard, (result) => setBoard(result || null));
        }
        read('support tickets', listTickets, (result) => setTickets(result?.tickets || []));
        if (Array.isArray(r?.apps) && r.apps.length) read('waiting work', getWaiting, (result) => setWaiting(result || null));
        /*
         * Today in each app this person can open here: the app's own overview, read as that app's
         * screen reads it, so the figures and who may see them are the app's (a refusal draws
         * nothing). Books has no summary on the server yet; it is not guessed at.
         */
        const org = tenant?.id;
        const on = new Set(subsKey.split(',').filter(Boolean));
        TODAY_SOURCES.filter((x) => org && on.has(x.app) && (r?.apps || []).includes(x.app)).forEach((x) => {
          Promise.resolve()
            .then(() => apiFetch(`/orgs/${encodeURIComponent(org)}/${x.path}`, { skipWarehouseHeader: true }))
            .then((d) => live && d && setToday((t) => ({ ...t, [x.app]: d })))
            .catch(() => {});
        });
      })
      /* No answer hides what depends on it; nothing is guessed. */
      .catch(() => {
        if (!live) return;
        setMe(null);
        setMeFailed(true);
      });
    return () => {
      live = false;
    };
  }, [tenant?.id, subsKey, attempt]);

  const loading = me === undefined;
  const role = me?.role || null;
  const myApps = Array.isArray(me?.apps) ? me.apps : null;
  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  const seesPlan = role === 'OWNER' || role === 'BILLING_ADMIN';
  const may = new Set(navItems.map((n) => n.key));
  /* `params` opens the page already filtered to what the line is about, so nobody searches twice. */
  const go = (key, params) => (may.has(key) ? () => (params ? openScreen?.(key, params) : openScreen?.(key)) : null);

  const products = catalog.filter((a) => !a.platform);
  const built = products.filter((a) => a.available);
  const states = built.map((a) => ({ app: a, state: appState(a, tenant, myApps) }));
  const notAssigned = states.filter((s) => s.state.key === 'noaccess');
  const onCount = states.filter((s) => s.state.key === 'open' || s.state.key === 'noaccess').length;
  const activeMembers = members ? members.filter((m) => m.status === 'ACTIVE').length : null;
  const plan = overview?.plan;
  const health = overview?.dataHealth || null;
  const runRate = overview ? overview.runRate : undefined;
  const renewal = overview?.renewal || null;
  const bills = renewal?.invoices || null;
  const security = directory ? securityOf(directory) : null;
  const privilegedNo2fa = security?.privilegedNo2fa || 0;
  /*
   * Seats for the apps in use: switched on in this company or another of the account's, or with
   * seats bought in a number. An app the plan merely allows is not listed: a bar for an app
   * nobody has switched on read as people working in it. Workspace itself is not a seat.
   */
  const appsOn = new Set([...(tenant?.subscriptions || []), ...(overview?.companies || []).filter((c) => !c.archived).flatMap((c) => c.apps || [])]);
  const seatApps = built.filter((a) => appsOn.has(a.id) || (overview?.seats || []).some((x) => x.app === a.id && x.bought != null)).map((a) => a.id);
  const seats = directory ? seatsByApp(directory, overview?.seats, seatApps) : null;
  const planBad = plan && plan.inGoodStanding === false;
  const renewalLine = seesPlan ? renewalNotice(renewal, planBad) : null;

  /* One line per app and kind of thing waiting, each opening the screen where it is decided; only apps this person can open. */
  const waitingLines = (waiting?.sources || [])
    .filter((x) => !myApps || myApps.includes(x.open.app))
    .map((x) => ({
      key: `waiting-${x.key}`,
      icon: productIcon(x.app) || ICON.history,
      tone: 'brand',
      tag: APP_NAME[x.app] || x.app,
      action: 'Open',
      title: <><N>{x.count}</N> {x.label}</>,
      sub: `In ${APP_NAME[x.app] || x.app}.`,
      go: openApp ? () => openApp(x.open.app, x.open.screen, x.open.params || {}) : null,
    }));

  /* An app at or past the seats bought: what is left, or how far over (seats bought from the plan, used from the directory). */
  const seatLines = (seats || [])
    .filter((x) => x.bought != null && seatState(x.used, x.bought) !== 'ok')
    .map((x) => {
      const over = seatState(x.used, x.bought) === 'over';
      const left = Number(x.bought) - Number(x.used);
      return {
        key: `seats-${x.app}`,
        tag: over ? 'Over limit' : 'Seats',
        pill: over ? 'danger' : 'warn',
        tone: 'warn',
        action: 'Add seats',
        icon: productIcon(x.app),
        title: <>{APP_NAME[x.app] || x.app} is using <N>{x.used}</N> of <N>{x.bought}</N> seats</>,
        sub: over ? `${-left} more than the plan has. Add seats to keep everyone in.` : `${plural(left, 'seat')} left before you need more.`,
        go: go('billing'),
      };
    });
  /* Engagements that end within a week: renew them or let them lapse. */
  const readAt = outside?.readAt || 0;
  const endingLines = (outside?.engagements || [])
    .filter((e) => e.status === 'ACTIVE' && e.endsAt && Date.parse(e.endsAt) - readAt < WEEK && Date.parse(e.endsAt) >= readAt)
    .slice(0, 3)
    .map((e) => {
      const days = Math.max(0, Math.ceil((Date.parse(e.endsAt) - readAt) / DAY));
      const who = e.firm?.name || 'A CA firm';
      return {
        key: `engagement-${e.id}`,
        tag: days === 0 ? 'Ends today' : `Ends in ${plural(days, 'day')}`,
        pill: 'warn',
        tone: 'warn',
        action: 'Review engagement',
        icon: ICON.person,
        title: `${who}’s engagement ends ${dateWords(e.endsAt)}`,
        sub: 'The firm can ask to renew it, or let it end.',
        go: go('engagements'),
      };
    });
  /* A CA firm's top three client jobs from its board (overdue filings and missing documents first). */
  const boardLines = (board?.needs || [])
    .filter((n) => n.kind === 'task-overdue' || n.kind === 'documents' || n.kind === 'task-due')
    .slice(0, 3)
    .map((n) => ({
      key: `board-${n.key}`,
      tag: n.kind === 'task-overdue' ? 'Overdue' : n.kind === 'documents' ? 'Documents' : 'Due soon',
      pill: n.kind === 'task-overdue' ? 'danger' : 'warn',
      tone: n.kind === 'task-overdue' ? 'danger' : 'warn',
      action: 'Open board',
      icon: ICON.person,
      title: `${n.client || 'A client'}: ${n.title}`,
      sub: needWhen(n),
      go: go('firmBoard'),
    }));
  const noGstin = isAdmin && overview ? (overview.companies || []).filter((c) => !c.gstin && !c.archived) : [];

  const localSync = health?.alerts?.find((alert) => alert.orgId === tenant?.id);
  /* Needs your attention: only what is true and actionable, the most urgent first. */
  const attention = [
    planBad ? { key: 'plan', tag: 'Plan', action: 'Open plan', icon: ICON.alert, tone: 'danger', title: 'Your plan needs attention', sub: planSentence(plan.status), go: go('billing') || go('account') } : null,
    seesPlan && bills?.overdue ? { key: 'overdue', tag: 'Overdue', action: 'Pay now', icon: ICON.plan, tone: 'danger', title: `${plural(bills.overdue, 'CLOR invoice')} overdue`, sub: <><N>{rupees(bills.due)}</N> to pay in all. Open Invoices to see how to pay.</>, go: go('invoices') || go('billing') } : null,
    renewalLine ? { key: 'renewal', tag: 'Plan', action: 'Choose plan', icon: ICON.plan, ...renewalLine, go: go('billing') || go('account') } : null,
    ...seatLines,
    ...boardLines,
    ...endingLines,
    ...waitingLines,
    health?.status === 'attention' ? { key: 'sync', tag: 'Sync', icon: ICON.data, tone: 'warn', title: `${plural(health.issues, 'sync problem')}`, sub: localSync?.title || health.alerts?.[0]?.title || health.sources.filter((x) => x.issues).map((x) => x.label).join(', '), action: 'Review integrations', go: localSync ? go('integrations') : null } : null,
    privilegedNo2fa ? { key: '2fa', tag: 'Security', action: 'Review members', icon: ICON.warning, tone: 'warn', title: `${privilegedNo2fa} administrator${privilegedNo2fa === 1 ? '' : 's'} without an authenticator`, sub: 'They can change who has access; ask them to switch it on.', go: go('members', { risk: 'no2fa' }) } : null,
    seesPlan && bills?.unpaid && !bills.overdue ? { key: 'unpaid', tag: 'Invoice', action: 'Pay', icon: ICON.plan, tone: null, title: `${plural(bills.unpaid, 'CLOR invoice')} to pay`, sub: <><N>{rupees(bills.due)}</N> due. Not overdue yet.</>, go: go('invoices') || go('billing') } : null,
    pending ? { key: 'inv', tag: 'Invited', action: 'View invitations', icon: ICON.invite, tone: null, title: `${pending} pending invitation${pending === 1 ? '' : 's'}`, sub: 'Waiting for people to accept.', go: go('invitations') } : null,
    notAssigned.length ? { key: 'na', tag: 'Access', icon: ICON.person, tone: null, title: `You can’t open ${notAssigned.map((s) => s.app.name).join(', ')} yet`, sub: 'An administrator gives access with a role.', go: null } : null,
    noGstin.length ? { key: 'gstin', tag: 'Missing', pill: 'danger', action: 'Add GSTIN', icon: ICON.company, tone: null, title: noGstin.length === 1 ? `${noGstin[0].name} has no GSTIN` : `${noGstin.length} companies have no GSTIN`, sub: noGstin.length === 1 ? 'Invoices from this company cannot be e-invoiced until it is added.' : `${noGstin.map((c) => c.name).join(', ')}: invoices cannot be e-invoiced until each is added.`, go: go('companies') } : null,
  ].filter(Boolean);
  const repliedTo = (tickets || []).filter((t) => t.status === 'WAITING');
  /* CLOR answered and waits on the customer: after the urgent items, before the routine ones. */
  const firstCalm = attention.findIndex((a) => a.tone !== 'danger' && a.tone !== 'warn');
  if (repliedTo.length) attention.splice(firstCalm < 0 ? attention.length : firstCalm, 0, { key: 'tickets', tag: 'Support', action: 'Reply', icon: ICON.chat, tone: 'brand', title: repliedTo.length === 1 ? `CLOR replied to ${repliedTo[0].code}` : `CLOR replied to ${repliedTo.length} tickets`, sub: repliedTo.length === 1 ? repliedTo[0].subject : 'They are waiting for your answer.', go: go('support') });
  const urgent = attention.filter((a) => a.tone === 'danger' || a.tone === 'warn').length;

  const name = firstName(user);
  const account = accountName || overview?.account?.name || tenant?.name || '';
  const memberCount = activeMembers ?? (security ? security.active : null);
  /* Under the greeting: the account's name and this person's role. The counts are said once, in the figures row. */
  /* An account named after its owner would read "Hello, Kavya · Kavya Raman": the company is said instead. */
  const fullName = String(user?.fullName || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || '').trim().toLowerCase();
  const sameAsPerson = account && fullName && account.trim().toLowerCase() === fullName;
  const facts = [(sameAsPerson ? tenant?.name : account) || null].filter(Boolean);


  /* Setup, from the same steps as the rail's Setup guide: owners and administrators only. */
  const steps = isAdmin && ['plan and companies', 'member access', 'setup checks'].every(key => checks[key] === 'ready') && overview && directory && setupFacts && checks.invitations === 'ready'
    ? setupSteps({ tenantId: tenant?.id, overview, profile: setupFacts.profile, directory: { members: directory }, invitations: invites || [], policy: setupFacts.policy })
    : null;
  const stepsDone = steps ? steps.filter((x) => x.done).length : 0;

  const actionChecks = Object.entries(checks);
  const settled = !loading && actionChecks.every(([, status]) => status !== 'loading');
  const failedChecks = actionChecks.filter(([, status]) => status === 'failed').map(([label]) => label);
  const retry = () => {
    if (meFailed) setAttempt((n) => n + 1);
    else failedChecks.forEach((label) => sources.current.get(label)?.());
  };

  /* The setup card opens the first unfinished step. */
  const nextStep = steps ? steps.find((x) => !x.done) : null;
  const priority = { danger: 0, warn: 1 };
  const actions = attention
    .map((a) => ({ ...a, area: areaOf(a.key) }))
    .sort((a, b) => (priority[a.tone] ?? 2) - (priority[b.tone] ?? 2));
  const areas = [...new Set(actions.map((a) => a.area))];
  const currentArea = areas.includes(area) ? area : null;
  const shownActions = currentArea ? actions.filter((action) => action.area === currentArea) : actions;

  const snapshots = new Map(todayLines(today).map((line) => [line.app, line]));
  const booksWaiting = (waiting?.sources || []).find((source) => source.key === 'books.approvals');
  if (booksWaiting) {
    snapshots.set('accounting', {
      value: booksWaiting.count,
      label: booksWaiting.label,
      sub: 'Waiting for you',
      screen: booksWaiting.open.screen,
    });
  }
  const companySnapshot = states.flatMap(({ app, state }) => {
    const snapshot = snapshots.get(app.id);
    if (!snapshot || state.key !== 'open') return [];
    return [{ ...snapshot, id: app.id, name: APP_NAME[app.id] || app.name }];
  });
  const showAccess = isAdmin && checks['member access'] === 'ready' && checks['plan and companies'] === 'ready' && seats?.length > 0;
  const hasSummary = !loading && !meFailed && ((isAdmin && memberCount != null) || built.length > 0 || plan || security);
  const workCount = actions.length + (nextStep ? 1 : 0);
  const invite = isAdmin ? go('invitations') : null;

  return (
    <div className="ws wsh">
      <div className="ws-inner wsh-inner">
        <header className="wsg-head">
          <div>
            <h1 id="wsh-hello" className="wsg-title">Home</h1>
            {settled && !meFailed && !failedChecks.length ? (
              <CountLine label="Home summary" className="wsh-count" items={[
                { key: 'actions', label: workCount === 1 ? 'thing to do' : 'things to do', value: workCount },
                { key: 'urgent', label: 'urgent', value: urgent },
              ]} />
            ) : null}
          </div>
          {invite || pageHelp ? (
            <div className="wsh-header-actions">
              {invite ? <button type="button" className="ws-btn ws-btn--primary" onClick={invite}>
                <UserPlus size={20} aria-hidden="true" /> Invite people
              </button> : null}
              {pageHelp}
            </div>
          ) : null}
        </header>

        <div className="wsh-highlights">
          <section className="wsh-welcome" aria-labelledby="wsh-welcome-title">
            <div className="wsh-welcome-copy">
              {facts.length > 0 && <span className="wsh-welcome-company">{facts.join(' · ')}</span>}
              <h2 id="wsh-welcome-title">{name ? `Welcome back, ${name}.` : 'Welcome back.'}</h2>
              {role && <span className="ws-pill" data-role={role}>{ROLE_LABEL[role] || role}</span>}
              {nextStep && <p>Next step: {nextStep.title}.</p>}
              {(steps || (isAdmin && checks.invitations === 'ready')) && (
                <div className="wsh-welcome-metrics">
                  {steps && <button type="button" className="wsh-welcome-metric" aria-haspopup="dialog" onClick={() => setChecklistOpen(true)}>
                    <span>Company setup</span><strong>{stepsDone} of {steps.length} steps <ChevronRight size={14} aria-hidden="true" /></strong>
                  </button>}
                  {isAdmin && checks.invitations === 'ready' && (invite ? (
                    <button type="button" className="wsh-welcome-metric" onClick={go('invitations', { status: 'PENDING' })}>
                      <span>Open invitations</span><strong>{pending} pending <ChevronRight size={14} aria-hidden="true" /></strong>
                    </button>
                  ) : <div className="wsh-welcome-metric"><span>Open invitations</span><strong>{pending} pending</strong></div>)}
                </div>
              )}
            </div>
            <img src={welcomeArt} alt="" width="240" height="170" />
          </section>
          {isAdmin && go('security') && <SignIns key={tenant?.id} />}
          {steps?.length > 0 && <HomeSetupGauge done={stepsDone} total={steps.length} onContinue={nextStep && go(nextStep.screen, nextStep.params)} />}
        </div>

        {steps && checklistOpen && <SetupChecklist steps={steps} open onClose={() => setChecklistOpen(false)}
          goTo={openScreen} canOpen={key => may.has(key)} />}

        {isAdmin || seesPlan ? <HomeKpis
          directory={isAdmin && checks['member access'] === 'ready' ? directory : null}
          bills={checks['plan and companies'] === 'ready' ? bills : null}
          pending={pending} seesPlan={seesPlan} go={go}
        /> : null}

        <div className="wsh-workboard">
          <div className="wsh-dashboard-main">
            <section className="wsg-band wsh-panel wsh-queue" aria-labelledby="ws-attn-title" aria-busy={!settled}>
              <div className="wsg-band-head">
                <h2 id="ws-attn-title" className="wsg-band-title">Needs attention</h2>
                {waitingLines.length && go('inbox') ? (
                  <button type="button" className="ws-link" onClick={go('inbox')}>
                    Open inbox <ChevronRight size={16} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              {settled && areas.length > 1 ? (
                <div className="wsg-chips" role="group" aria-label="Show actions about">
                  {['All', ...areas].map((x) => {
                    const n = x === 'All' ? null : actions.filter((a) => a.area === x).length;
                    return (
                      <button key={x} type="button" className="wsg-chip" aria-pressed={(currentArea || 'All') === x} onClick={() => setArea(x === 'All' ? null : x)}>
                        {x} {n !== null ? <span className="ui-num">{n}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {!settled ? (
                <ul className="wsg-acts" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <li key={i} className="wsg-act">
                      <div className="wsg-act-body">
                        <span className="ui-skel ui-skel-text" style={{ width: '40%' }} />
                        <span className="ui-skel ui-skel-text" style={{ width: '80%' }} />
                        <span className="ui-skel ui-skel-text" style={{ width: '60%' }} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : actions.length ? (
                <ul className="wsg-acts" aria-label={urgent ? `${plural(urgent, 'urgent item')}` : 'Nothing urgent'}>
                  {shownActions.map((a) => (
                    <li key={a.key} className="wsg-act" data-setup={a.key === 'setup' || undefined} data-tone={a.tone || undefined}>
                      <span className="wsh-queue-icon" aria-hidden="true">{React.createElement(colourIcon(a.icon || ICON.inbox), { size: 18 })}</span>
                      <div className="wsg-act-body">
                        <div className="wsg-act-head">
                          <span className="wsh-action-topic">{a.area}</span>
                          {/* Severity only, and only on what is urgent (DESIGN.md: tags on exceptions); the subject is said once, on the left. */}
                          {a.tone === 'danger' ? <span className="ws-pill ws-pill--danger">{a.key === 'overdue' ? 'Overdue' : 'Urgent'}</span> : a.tone === 'warn' ? <span className="ws-pill ws-pill--warn">Needs action</span> : null}
                        </div>
                        <h3 className="wsg-act-title">{a.title}</h3>
                        <p className="wsg-act-sub">{a.sub}</p>
                        {a.meter ? <Meter coverage label="Steps done" used={a.meter.used} limit={a.meter.limit} /> : null}
                      </div>
                      {a.go ? (
                        <div className="wsg-foot">
                          <button type="button" className="ws-link" onClick={a.go} aria-label={`${a.action || 'Open'}: ${typeof a.title === 'string' ? a.title : textOf(a.title)}`}>
                            {a.action || 'Open'} <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : settled && !meFailed && !failedChecks.length ? (
                <p className="wsg-calm">{nextStep ? 'No other items need your attention.' : 'Nothing needs your action right now.'}</p>
              ) : null}
              {settled && (meFailed || failedChecks.length > 0) ? (
                <LoadError onRetry={retry}>
                  {meFailed ? 'What needs your action could not be loaded.' : `Could not check ${new Intl.ListFormat('en').format(failedChecks)}.`}
                </LoadError>
              ) : null}

            </section>

            {isAdmin && go('accountActivity') && <RecentActivity key={`activity-${tenant?.id}`} open={go('accountActivity')} />}
          </div>
          {companySnapshot.length > 0 || (isAdmin && overview?.companies?.some(company => !company.archived) && checks['member access'] === 'ready') ? <div className="wsh-dashboard-aside">
            {isAdmin && checks['member access'] === 'ready' && checks['plan and companies'] === 'ready' &&
              <MembersByCompany companies={overview?.companies || []} directory={directory || []} />}
            {companySnapshot.length ? (
              <section aria-labelledby="ws-company-snapshot" className="wsh-snapshot wsh-panel">
                <h2 id="ws-company-snapshot" className="wsg-band-title">Company snapshot</h2>
                <ul className="wsh-snapshot-grid">
                  {companySnapshot.map((item) => {
                    const value = item.value === '—' ? null : item.value;
                    const label = item.id === 'people' ? 'Employee headcount' : item.label;
                    const content = (
                      <>
                        <span className="wsh-snapshot-app"><span aria-hidden="true"><AppMark app={item.id} size={20} title="" /></span>{item.name}</span>{' '}
                        {value == null ? null : <span className="wsh-snapshot-value">{value}{item.note ? <small> {item.note}</small> : null}</span>}{' '}
                        {label === item.name ? null : <span className="wsh-snapshot-label">{label}</span>}{' '}
                        {item.sub ? <span className="wsh-snapshot-note">{item.sub}</span> : null}
                      </>
                    );
                    return (
                      <li key={item.id}>
                        {openApp ? (
                          <button type="button" className="wsh-snapshot-card" onClick={() => openApp(item.id, item.screen)}>
                            {content}
                            <ChevronRight className="wsh-snapshot-arrow" size={16} aria-hidden="true" />
                          </button>
                        ) : <div className="wsh-snapshot-card">{content}</div>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div> : null}
          {isAdmin && <HomeShortcuts go={go}>{nextStep && <CallMe />}</HomeShortcuts>}
            {showAccess ? (
            <section className="wsh-panel wsh-access" aria-labelledby="wsh-access-title">
                <h2 id="wsh-access-title" className="wsg-band-title">App access</h2>
                <div className="wsh-access-layout">
                  <ul>
                    {seats.map(({ app, used }) => (
                      <li key={app} data-product={app}>
                        <span>{APP_NAME[app] || app}</span>
                        <strong>{used.toLocaleString('en-IN')}</strong>
                        <span className="wsh-access-track" aria-hidden="true">
                          <span style={{ width: `${security.active ? (100 * used) / security.active : 0}%` }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
          ) : null}
            {isAdmin && <AccessReports go={go}
              health={checks['plan and companies'] === 'ready' ? health : null}
              outside={checks['outside access'] === 'ready' ? outside : null} />}
        </div>

        {hasSummary ? (
            <div className="wsh-summary">
              <section className="wsg-band wsh-panel" aria-labelledby="wsg-glance-title">
                <h2 id="wsg-glance-title" className="wsg-band-title">At a glance</h2>
                <div className="wsh-glance-rows">
                  {isAdmin && memberCount != null ? (
                    <GlanceRow
                      id="members"
                      title="Members"
                      label={memberCount === 1 ? 'Active member' : 'Active members'}
                      figure={memberCount.toLocaleString('en-IN')}
                      note={checks.invitations === 'failed' ? 'Invitation status unavailable' : pending === null ? 'Checking invitations…' : pending > 0 ? null : 'No pending invitations'}
                      link={{ label: 'Manage members', go: go('members') }}
                    />
                  ) : null}
                  {built.length ? (
                    <GlanceRow
                      id="apps"
                      title="Apps"
                      label={onCount === 1 ? 'Active app' : 'Active apps'}
                      figure={onCount}
                      of={built.length}
                      link={{ label: 'Manage apps', go: go('apps') }}
                    />
                  ) : null}
                  {plan ? (
                    <GlanceRow
                      id="plan"
                      title="Plan"
                      label={renewal?.status === 'trialing' ? 'Each month after the trial' : 'Each month'}
                      figure={runRate?.monthly != null ? rupees(runRate.monthly) : null}
                      emptyFigure={runRate?.unpriced?.length ? `Not priced yet (${runRate.unpriced.map((a) => APP_NAME[a] || a).join(', ')})` : runRate !== undefined ? 'Not priced yet' : null}
                      note={[
                        plan.name,
                        renewal?.endsAt ? `${renewal.status === 'trialing' ? 'trial ends' : 'ends'} ${dateWords(renewal.endsAt)}` : renewal?.renewsAt ? `renews ${dateWords(renewal.renewsAt)}` : null,
                        seesPlan && bills ? (bills.unpaid ? `${rupees(bills.due)} to pay` : 'nothing to pay') : null,
                      ].filter(Boolean).join(' · ')}
                      link={{ label: 'Manage billing', go: go('billing') || go('account') }}
                    />
                  ) : null}
                  {security ? (
                    <GlanceRow
                      id="security"
                      title="Security"
                      label="Members with an authenticator"
                      figure={security.withTotp}
                      of={security.active || null}
                      note={security.active ? null : 'No active members'}
                      link={{ label: 'Open security', go: go('security') }}
                    />
                  ) : null}
                </div>
              </section>
            </div>
          ) : null}

        {myApps && myApps.length === 0 ? (
          <section className="wsg-card wsg-noaccess" role="status" aria-labelledby="ws-noaccess-title">
            <h2 id="ws-noaccess-title" className="wsg-card-title">No app access yet</h2>
            <p className="wsg-muted">You are in {tenant?.name || 'this company'}, but no app is open to you yet. An administrator gives access by giving you a role.</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/* The categories used to filter the queue. */
const AREA = { plan: 'Billing', overdue: 'Billing', renewal: 'Billing', unpaid: 'Billing', seats: 'Billing', outside: 'Members', inv: 'Members', na: 'Members', '2fa': 'Security', gstin: 'Companies', waiting: 'Apps', sync: 'Apps', tickets: 'Support', setup: 'Setup' };
export const areaOf = (key) => AREA[key] || AREA[String(key).split('-')[0]] || 'Other';

/* The words of a title written as JSX (a count in the figure face beside words), for a button's name. */
/** A seat row's second line: what is left, or that it is full. */
export function seatWords({ used, bought }) {
  if (bought == null) return 'No seat limit';
  if (used > bought) return `${used - bought} over the seats bought`;
  if (used === bought) return 'Every seat in use';
  const left = bought - used;
  return `${left} ${left === 1 ? 'seat' : 'seats'} free`;
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.props?.children);
}

/** Each figure links to the screen that owns it when the reader has access. */
function GlanceRow({ id, title, label, figure, of = null, emptyFigure = null, note = null, link }) {
  const value = (
    <span className={figure == null ? 'wsh-glance-words' : 'wsh-glance-figure ui-num'}>
      {typeof figure === 'number' && of > 0 ? (
        <svg className="wsh-share-ring" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" />
          <circle cx="18" cy="18" r="14" pathLength="100" strokeDasharray={`${Math.min(100, 100 * figure / of)} 100`} transform="rotate(-90 18 18)" />
        </svg>
      ) : null}
      {figure ?? emptyFigure}{figure != null && of != null ? <small> of {of}</small> : null}
    </span>
  );
  return (
    <section className="wsh-glance-row" aria-labelledby={`wsg-${id}-title`}>
      <div>
        <h3 id={`wsg-${id}-title`} className="wsg-card-title">{title}</h3>
        <p className="wsh-glance-label">{label}</p>
      </div>
      {link?.go ? (
        <button type="button" className="wsh-glance-link" onClick={link.go}>
          <span className="sr-only">{link.label}{figure != null || emptyFigure ? ':' : null}</span>{' '}{value}<ChevronRight size={16} aria-hidden="true" />
        </button>
      ) : <span className="wsh-glance-static">{value}</span>}
      {note ? <p className="wsh-glance-note">{note}</p> : null}
    </section>
  );
}
