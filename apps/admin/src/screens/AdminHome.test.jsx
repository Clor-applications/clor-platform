import SetupGuide from './SetupGuide';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookOpen, Briefcase, Users, Wallet } from 'lucide-react';

const api = vi.hoisted(() => ({
  getAccountMe: vi.fn(),
  listOutsideAccess: vi.fn(),
  listAccountMembers: vi.fn(),
  listInvitations: vi.fn(),
  accountAudit: vi.fn(),
  memberDirectory: vi.fn(),
  getAccountOverview: vi.fn(),
  listTickets: vi.fn(),
}));
vi.mock('@platform/admin/account', () => ({
  getAccountMe: (...a) => api.getAccountMe(...a),
  listAccountMembers: (...a) => api.listAccountMembers(...a),
  listInvitations: (...a) => api.listInvitations(...a),
  accountAudit: (...a) => api.accountAudit(...a),
  memberDirectory: (...a) => api.memberDirectory(...a),
  listTickets: (...a) => api.listTickets(...a),
}));
vi.mock('@platform/admin/security', () => ({ getPolicy: async () => ({}), getSignInReport: async () => null }));
vi.mock('@platform/admin/outsideAccess', () => ({ listOutsideAccess: () => api.listOutsideAccess() }));
vi.mock('@platform/admin/admin', () => ({ getAccountOverview: (...a) => api.getAccountOverview(...a) }));
vi.mock('@platform/operator', () => ({ operator: { contactEmail: 'info@clor.in' } }));
const http = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => http.apiFetch(...a) }));

import AdminHome from './AdminHome';
import { appState, renewalNotice, seatWords, todayLines } from './adminHomeData';
import { rupees, seatsByApp, securityOf } from './overviewFigures';

const CATALOG = [
  { id: 'admin', name: 'Workspace', icon: Users, blurb: '', available: true, platform: true },
  { id: 'accounting', name: 'Accounting', icon: BookOpen, blurb: 'Books.', available: true },
  { id: 'payroll', name: 'Payroll', icon: Wallet, blurb: 'Pay.', available: true },
  { id: 'people', name: 'People', icon: Users, blurb: 'HR.', available: true },
  { id: 'projects', name: 'Projects', icon: Briefcase, blurb: 'Later.', available: false },
];
const tenant = { id: 'c1', name: 'Neev Steels', subscriptions: ['accounting', 'payroll'], billing: { restricted: true, ownedApps: ['accounting', 'payroll'] } };
const NAV = ['home', 'companies', 'members', 'invitations', 'account', 'billing', 'accountActivity', 'security', 'roles'].map((key) => ({ key, label: key }));

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  http.apiFetch.mockReset();
  api.listOutsideAccess.mockResolvedValue({ outsideAccess: [] });
  api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['accounting', 'payroll'] });
  api.listTickets.mockResolvedValue({ tickets: [] });
  api.getAccountOverview.mockResolvedValue({ account: { name: 'Neev Group' }, plan: { name: 'Growth', inGoodStanding: true, limits: { maxCompanies: 3, maxUsers: 10 } }, usage: { companies: 1, users: 4 }, companies: [{ orgId: 'c1', name: 'Neev Steels', gstin: '' }],
    entities: { companies: 1, branches: 3, taxProfiles: 2, companiesWithoutGstin: 0, costCentres: 0 },
    seats: [{ app: 'accounting', bought: null }, { app: 'payroll', bought: 5 }, { app: 'people', bought: null }],
    runRate: { monthly: 249900, currency: 'INR', interval: 'month', status: 'active', unpriced: [] },
    renewal: { status: 'active', warn: null, endsAt: null, daysLeft: null, renewsAt: '2026-12-01T00:00:00Z', invoices: { unpaid: 0, overdue: 0, due: 0 } },
    dataHealth: { status: 'attention', issues: 1, sources: [{ key: 'readers', label: 'Attendance readers', total: 2, issues: 1 }], alerts: [{ title: 'Gate is offline', severity: 'high' }] },
  });
  api.listAccountMembers.mockResolvedValue({ members: [{ status: 'ACTIVE' }, { status: 'ACTIVE' }, { status: 'SUSPENDED' }] });
  api.listInvitations.mockResolvedValue({ invitations: [{ status: 'PENDING' }, { status: 'ACCEPTED' }] });
  api.accountAudit.mockResolvedValue({ events: [{ id: 'e1', at: new Date().toISOString(), action: 'INVITATION_SENT', result: 'OK', actor: { name: 'Rohit' } }] });
  api.memberDirectory.mockResolvedValue({
    members: [
      { status: 'ACTIVE', authenticator: false, accountRole: 'OWNER', companies: [{ isAdmin: true, apps: ['accounting', 'payroll', 'people', 'attendance'] }] },
      { status: 'ACTIVE', authenticator: true, accountRole: 'MEMBER', companies: [{ isAdmin: false, apps: ['payroll'] }] },
      { status: 'SUSPENDED', authenticator: false, accountRole: 'MEMBER', companies: [{ isAdmin: false, apps: ['accounting'] }] },
    ],
  });
});

/*
 * Redesign W-R4: the Overview is information and a few actions, not a menu.
 * Every state and figure comes from the server; a member is not shown numbers
 * they may not read.
 */
describe('Home', () => {
  it('names each app’s state from the subscription, the plan and the person’s own access', () => {
    const me = ['accounting'];
    expect(appState(CATALOG[1], tenant, me).label).toBe('Active');
    expect(appState(CATALOG[2], tenant, me).label).toBe('Access not assigned');
    expect(appState(CATALOG[3], tenant, me).label).toBe('Not in plan');
    expect(appState(CATALOG[4], tenant, me).label).toBe('Coming soon');
    expect(appState(CATALOG[3], { subscriptions: [], billing: null }).label).toBe('Not switched on');
  });

  it('shows the owner the queue first and links the account figures to their screens', async () => {
    const openScreen = vi.fn();
    render(<AdminHome user={{ firstName: 'Kavya' }} tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={openScreen} openApp={() => {}} accountName="Neev Group" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Home$/);
    expect(screen.getByRole('heading', { name: 'Welcome back, Kavya.' })).toBeInTheDocument();
    const scene = screen.getByRole('region', { name: 'Welcome back, Kavya.' }).querySelector('img');
    expect(scene).toHaveAttribute('src', expect.stringContaining('admin-scene'));
    expect(scene).toHaveAttribute('alt', '');
    expect(await screen.findByText('Owner')).toBeInTheDocument();
    expect(await screen.findByText('Neev Group')).toBeInTheDocument();
    /* One primary action, top right. */
    fireEvent.click(screen.getByRole('button', { name: /Invite people/ }));
    expect(openScreen).toHaveBeenCalledWith('invitations');

    const access = within(await screen.findByRole('region', { name: 'App access' }));
    const accessRows = access.getAllByRole('listitem');
    expect(accessRows.map((row) => row.textContent)).toEqual(['Books1', 'Payroll2']);
    const queue = screen.getByRole('region', { name: 'Needs attention' });
    const summary = await screen.findByRole('region', { name: 'At a glance' });
    expect(queue.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    /* Each subject has one figure and a link to its page. */
    const members = within(await screen.findByRole('region', { name: 'Members' }));
    expect(await members.findByText('2')).toBeInTheDocument();
    expect(members.queryByText(/invitation not accepted/)).toBeNull();
    /* Seats by app live on Plan & seats, not here. */
    expect(members.queryByText('2 / 5')).toBeNull();
    fireEvent.click(members.getByRole('button', { name: 'Manage members: 2' }));
    expect(openScreen).toHaveBeenCalledWith('members');
    const apps = within(screen.getByRole('region', { name: 'Apps' }));
    expect(apps.getByText('Active apps')).toBeInTheDocument();
    /* No Apps screen in this person's menu: no button to it. */
    expect(apps.queryByRole('button')).toBeNull();
    const plan = within(screen.getByRole('region', { name: 'Plan' }));
    expect(plan.getByText('₹2,499.00')).toBeInTheDocument();
    expect(plan.getByText(/renews .* · nothing to pay$/)).toBeInTheDocument();
    const security = within(screen.getByRole('region', { name: 'Security' }));
    expect(await security.findByText('Members with an authenticator')).toBeInTheDocument();
    expect(security.queryByText(/administrator without one/)).toBeNull();
    /* Connections are on Integrations, not here. */
    expect(security.queryByText('Needs a look')).toBeNull();

    /* The urgent rows are tagged and actions open their owning screen. */
    const top = within(screen.getByRole('region', { name: 'Needs attention' }));
    expect(await top.findByText('1 pending invitation')).toBeInTheDocument();
    expect(await top.findByText('1 administrator without an authenticator')).toBeInTheDocument();
    fireEvent.click(top.getByRole('button', { name: /Review members: 1 administrator without an authenticator/ }));
    expect(openScreen).toHaveBeenCalledWith('members', { risk: 'no2fa' });
    expect(top.getByText('Neev Steels has no GSTIN')).toBeInTheDocument();
    expect(top.getByText('Gate is offline')).toBeInTheDocument();
    const titles = top.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    const allLabel = `${titles.length} items to review`;
    expect(top.getByRole('list', { name: allLabel })).toBeVisible();
    expect(top.getAllByText('Needs action')).toHaveLength(2);
    const invitationIndex = titles.findIndex((title) => title.includes('pending invitation'));
    expect(invitationIndex).toBeGreaterThan(titles.findIndex((title) => title.includes('sync problem')));
    expect(invitationIndex).toBeGreaterThan(titles.findIndex((title) => title.includes('without an authenticator')));
    /* The chips show one subject at a time. */
    fireEvent.click(top.getByRole('button', { name: /^Companies/ }));
    expect(top.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Neev Steels has no GSTIN']);
    expect(top.getByRole('list', { name: 'Companies, 1 item to review' })).toBeVisible();
    fireEvent.click(top.getByRole('button', { name: /^All/ }));
    expect(top.getByRole('list', { name: allLabel })).toBeVisible();
    expect(top.getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(1);

    /* One company: no Companies table repeating it. */
    expect(screen.queryByRole('region', { name: 'Companies' })).toBeNull();
    const recent = within(await screen.findByRole('region', { name: 'Recent admin activity' }));
    expect(await recent.findByText('Invitation sent')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Help and support' })).toBeNull();

  });

  it('puts the action queue before account metrics and counts each seat holder once across apps', async () => {
    api.memberDirectory.mockResolvedValue({ members: [
      { status: 'ACTIVE', canSignIn: true, authenticator: true, lastSignInAt: new Date().toISOString(), companies: [{ apps: ['accounting', 'payroll'] }] },
      { status: 'ACTIVE', canSignIn: true, authenticator: false, companies: [] },
      { status: 'SUSPENDED', canSignIn: false, lastSignInAt: new Date().toISOString(), companies: [{ apps: ['people'] }] },
    ] });
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} />);
    const seats = await screen.findByRole('region', { name: 'Seats in use' });
    expect(within(seats).getByText('1')).toBeVisible();
    const week = await screen.findByRole('region', { name: 'Signed in · last 7 days' });
    expect(week.querySelector('strong')).toHaveTextContent('1 of 2');
    const security = within(screen.getByRole('region', { name: 'Two-step sign-in' }));
    expect(security.getByRole('img', { name: '50% of active members have an authenticator' })).toBeVisible();
    const balance = await screen.findByRole('region', { name: 'Invoice balance' });
    expect(within(balance).getByText('₹0.00')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Needs attention' }).compareDocumentPosition(seats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows current company figures for available apps and opens the related app', async () => {
    api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['accounting', 'payroll', 'people'] });
    http.apiFetch.mockImplementation(async (path) => {
      if (path.endsWith('/workspace/waiting')) return { sources: [{ key: 'books.approvals', app: 'accounting', label: 'documents to approve', count: 8, open: { app: 'accounting', screen: 'approvals' } }] };
      if (path.endsWith('/payroll/overview')) return { overview: { currentPeriod: { name: 'November 2026' }, currentRun: { net: 250000, stage: 'Approved', employeeCount: 16 } } };
      if (path.endsWith('/people/overview')) return { headcount: 16, joinedThisMonth: [{ name: 'Example employee' }] };
      return {};
    });
    const openApp = vi.fn();
    render(<AdminHome tenant={{ ...tenant, subscriptions: ['accounting', 'payroll', 'people'] }} catalog={CATALOG} navItems={NAV} openApp={openApp} />);
    const snapshot = within(await screen.findByRole('region', { name: 'Company snapshot' }));
    const payroll = await snapshot.findByRole('button', { name: /November 2026 payroll/ });
    expect(payroll).toHaveTextContent('Approved · 16 people');
    expect(snapshot.getByText('1 joined this month')).toBeVisible();
    expect(snapshot.getByRole('button', { name: /Books.*8 documents to approve/ })).toBeVisible();
    fireEvent.click(payroll);
    expect(openApp).toHaveBeenCalledWith('payroll', 'overview');
  });

  it('charts active members per company, including shared members and zero counts', async () => {
    const one = await api.getAccountOverview();
    api.getAccountOverview.mockResolvedValue({ ...one, companies: [...one.companies, { orgId: 'c2', name: 'Neev Exports', gstin: '29ABCDE1234F1Z5' }, { orgId: 'c3', name: 'Empty Co' }] });
    const { members } = await api.memberDirectory();
    const place = (orgId) => ({ orgId, apps: [] });
    api.memberDirectory.mockResolvedValue({ members: [
      { ...members[0], companies: [place('c1'), place('c2')] },
      { ...members[1], companies: [place('c1')] },
      { ...members[2], companies: [place('c3')] },
    ] });
    render(<AdminHome user={{ firstName: 'Kavya' }} tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={() => {}} openApp={() => {}} />);
    await screen.findByRole('region', { name: 'Needs attention' });
    await screen.findByRole('region', { name: 'Plan' });
    expect(screen.queryByRole('region', { name: 'Companies' })).toBeNull();
    const chart = within(await screen.findByRole('region', { name: 'Members by company' }));
    expect(chart.getAllByRole('listitem').map(row => row.textContent)).toEqual(['Neev Steels2', 'Neev Exports1', 'Empty Co0']);
  });

  it.each([
    [{ unpaid: 0, overdue: 0, due: 0, underReview: 1 }, 'Finance is checking 1 payment'],
    [{ unpaid: 1, overdue: 1, due: 50000, paymentStarted: 1 }, 'Check payment status'],
  ])('asks the owner to check an unresolved payment before paying again (%j)', async (invoices, title) => {
    const data = await api.getAccountOverview();
    api.getAccountOverview.mockResolvedValue({ ...data, renewal: { ...data.renewal, invoices } });
    const openScreen = vi.fn();
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={openScreen} openApp={() => {}} />);
    const item = await screen.findByRole('heading', { name: title });
    expect(screen.queryByText(/nothing to pay|no outstanding CLOR invoices|pay now/i)).toBeNull();
    fireEvent.click(within(item.closest('li')).getByRole('button'));
    expect(openScreen).toHaveBeenCalledWith('billing');
  });

  it('does not quote a free trial as a zero price after the trial', async () => {
    api.getAccountOverview.mockResolvedValue({ plan: { name: 'Trial', inGoodStanding: true, limits: {} },
      usage: {}, companies: [], runRate: { monthly: 0, unpriced: [] }, renewal: { status: 'trialing' } });
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={vi.fn()} openApp={() => {}} />);
    const sub = within(await screen.findByRole('region', { name: 'Plan' }));
    expect(sub.getByText('Not priced yet')).toBeInTheDocument();
    expect(sub.queryByText(/₹0/)).toBeNull();
  });

  it('puts a trial about to end and an overdue CLOR invoice at the top', async () => {
    api.getAccountOverview.mockResolvedValue({ plan: { name: 'Growth', inGoodStanding: true, limits: {} }, usage: {}, companies: [], dataHealth: { status: 'none', issues: 0, sources: [], alerts: [] },
      runRate: { monthly: null, unpriced: ['payroll'] },
      renewal: { status: 'trialing', warn: 'trial-ending', endsAt: '2026-11-16T00:00:00Z', daysLeft: 5, renewsAt: null, invoices: { unpaid: 1, overdue: 1, due: 118000 } } });
    const openScreen = vi.fn();
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={openScreen} openApp={() => {}} />);
    const attention = within(await screen.findByRole('region', { name: 'Needs attention' }));
    const first = (await attention.findAllByRole('listitem'))[0];
    expect(first).toHaveTextContent('1 CLOR invoice overdue');
    expect(first).toHaveTextContent('₹1,180');
    expect(within(first).getByText('Overdue', { exact: true })).toHaveClass('ws-pill--danger');
    expect(attention.getByText('Your trial ends in 5 days')).toBeInTheDocument();
    fireEvent.click(attention.getByRole('button', { name: /CLOR invoice overdue/ }));
    expect(openScreen).toHaveBeenCalledWith('billing');
    const sub = within(screen.getByRole('region', { name: 'Plan' }));
    expect(sub.getByText(/^Growth · trial ends /)).toBeInTheDocument();
    expect(sub.getByText('Not priced yet (Payroll)')).toBeInTheDocument();
  });

  it('shows what waits for this person in each app they can open, and opens the screen where it is decided', async () => {
    api.getAccountMe.mockResolvedValue({ role: 'MEMBER', apps: ['people', 'accounting'] });
    http.apiFetch.mockResolvedValue({
      total: 7,
      sources: [
        { app: 'people', key: 'people.approvals', label: 'requests to approve', count: 3, open: { app: 'people', screen: 'approvals' } },
        { app: 'accounting', key: 'books.approvals', label: 'documents to approve', count: 2, open: { app: 'accounting', screen: 'approvals' } },
        /* Payroll is not open to this member: not shown. */
        { app: 'payroll', key: 'payroll.runs', label: 'payrolls to approve', count: 2, open: { app: 'payroll', screen: 'runs' } },
      ],
      unanswered: [],
    });
    const openApp = vi.fn();
    render(<AdminHome tenant={{ ...tenant, subscriptions: ['people', 'accounting', 'payroll'] }} catalog={CATALOG} navItems={[{ key: 'home' }]} openApp={openApp} />);
    const waitingList = within(await screen.findByRole('region', { name: 'Needs attention' }));
    expect(await waitingList.findByRole('list', { name: '3 items to review' })).toBeVisible();
    expect(waitingList.getByText('You can’t open Payroll yet')).toBeVisible();
    expect(screen.queryByText(/payrolls to approve/)).toBeNull();
    fireEvent.click(waitingList.getByRole('button', { name: /^Apps 2/ }));
    expect(waitingList.getByRole('list', { name: 'Apps, 2 items to review' })).toBeVisible();
    const people = waitingList.getByRole('button', { name: /3 requests to approve/ });
    expect(people.closest('li')).toHaveTextContent('In People.');
    expect(http.apiFetch.mock.calls[0][0]).toMatch(/\/workspace\/waiting$/);
    expect(waitingList.getByRole('button', { name: /2 documents to approve/ }).closest('li')).toHaveTextContent('In Books.');
    expect(screen.queryByText(/payrolls to approve/)).toBeNull();
    fireEvent.click(people);
    expect(openApp).toHaveBeenCalledWith('people', 'approvals', {});
  });

  it('shows a member their apps, and no account figures', async () => {
    api.getAccountMe.mockResolvedValue({ role: 'MEMBER', apps: [] });
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={[{ key: 'home' }]} openApp={() => {}} />);
    expect(await screen.findByText('No app access yet')).toBeInTheDocument();
    expect(screen.getByText('Member', { selector: '.ws-pill' })).toBeInTheDocument();
    expect(screen.queryByText('Owner')).toBeNull();
    expect(screen.queryByText('Companies')).toBeNull();
    expect(screen.queryByText('Team')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Plan' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Quick actions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Company overview' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Team and access' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Invite people/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Help and support' })).toBeNull();
    expect(api.getAccountOverview).not.toHaveBeenCalled();
    expect(http.apiFetch).not.toHaveBeenCalled();
  });

  it('a billing administrator sees the subscription, not the team', async () => {
    api.getAccountMe.mockResolvedValue({ role: 'BILLING_ADMIN', apps: [] });
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} openApp={() => {}} />);
    expect(await screen.findByRole('region', { name: 'Plan' })).toBeInTheDocument();
    expect(screen.queryByText('Team')).toBeNull();
    expect(screen.queryByRole('button', { name: /Invite people/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'App access' })).toBeNull();
    expect(api.memberDirectory).not.toHaveBeenCalled();
    expect(http.apiFetch.mock.calls.some(([path]) => path.endsWith('/setup-work'))).toBe(false);
  });

  it('says plainly when the subscription is about to end', () => {
    expect(renewalNotice({ warn: 'trial-ending', daysLeft: 1, endsAt: '2026-11-12' }).title).toBe('Your trial ends within 24 hours');
    expect(renewalNotice({ warn: 'ending', daysLeft: 0, endsAt: '2026-11-11' }).title).toBe('Your plan stops today');
    expect(renewalNotice({ warn: 'lapsed' }, true)).toBeNull();
    expect(renewalNotice({ warn: null })).toBeNull();
  });
});

describe('the overview’s figures', () => {
  const dir = [
    { status: 'ACTIVE', authenticator: true, accountRole: 'OWNER', companies: [{ isAdmin: true, apps: ['accounting'] }, { isAdmin: false, apps: ['payroll'] }] },
    { status: 'ACTIVE', authenticator: false, accountRole: 'MEMBER', companies: [{ isAdmin: true, apps: ['accounting'] }] },
    { status: 'INVITED', authenticator: false, accountRole: 'MEMBER', companies: [{ isAdmin: false, apps: ['accounting'] }] },
  ];

  it('counts a seat once per person per app, however many companies open it', () => {
    expect(seatsByApp(dir, [{ app: 'payroll', bought: 2 }], ['accounting', 'payroll', 'people'])).toEqual([
      { app: 'accounting', used: 2, bought: null },
      { app: 'payroll', used: 1, bought: 2 },
      { app: 'people', used: 0, bought: null },
    ]);
  });

  it('counts a company administrator without an authenticator as privileged', () => {
    expect(securityOf(dir)).toEqual({ active: 2, withTotp: 1, pct: 50, privilegedNo2fa: 1 });
    expect(securityOf([]).pct).toBeNull();
  });

  it('writes the run rate with two decimals, like every amount', () => {
    expect(rupees(249950)).toBe('₹2,499.50');
  });

  /* The hero's Today card: one line per app that reported a day, in the app's own figures. */
  it('writes today in each app from its own overview, and nothing for an app that did not answer', () => {
    expect(todayLines({})).toEqual([]);
    const lines = todayLines({
      attendance: { headcount: 50, present: 41, halfDay: 1, absent: 2, onLeave: 3, notMarked: 3, holiday: null },
      people: { headcount: 52, joinedThisMonth: [{ id: 'e1' }, { id: 'e2' }], upcomingBirthdays: [{ name: 'Asha', days: 1 }] },
      payroll: { overview: { currentPeriod: { name: 'November 2026' }, currentRun: { net: 1234567.4, stage: 'Approved', employeeCount: 48 } } },
    });
    expect(lines.map((x) => x.app)).toEqual(['attendance', 'people', 'payroll']);
    expect(lines[0]).toMatchObject({ value: '42', note: 'of 50', label: 'In today', sub: '3 on leave · 2 absent · 3 not marked' });
    expect(lines[1]).toMatchObject({ value: '52', label: 'People', sub: '2 joined this month · Asha’s birthday tomorrow' });
    expect(lines[2]).toMatchObject({ value: '₹12,34,567', label: 'November 2026 payroll', sub: 'Approved · 48 people' });
    /* A holiday is said as one, not as an empty office; a period with no run says so. */
    expect(todayLines({ attendance: { headcount: 50, holiday: 'Diwali' } })[0]).toMatchObject({ value: 'Holiday', label: 'Diwali', sub: null });
    expect(todayLines({ payroll: { overview: { currentPeriod: { name: 'November 2026' }, currentRun: null } } })[0]).toMatchObject({ value: '—', sub: 'Pay run not started' });
  });

  /* Audit 21 Nov 2026: an outage read as "Nothing needs your action". */
  it('says the queue could not be loaded, with a retry, when who you are cannot be read', async () => {
    api.getAccountMe.mockRejectedValueOnce(new Error('down'));
    render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={NAV} openScreen={() => {}} />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('What needs your action could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing needs your action right now.')).toBeNull();
    fireEvent.click(retry);
    expect((await screen.findAllByText('Members')).length).toBeGreaterThan(0);
    expect(screen.queryByText('What needs your action could not be loaded.')).toBeNull();
    expect(api.getAccountMe).toHaveBeenCalledTimes(2);
  });
});

describe('seatWords', () => {
  it('says what is left of the seats, or that they are full or over', () => {
    expect(seatWords({ used: 2, bought: 5 })).toBe('3 seats free');
    expect(seatWords({ used: 4, bought: 5 })).toBe('1 seat free');
    expect(seatWords({ used: 5, bought: 5 })).toBe('Every seat in use');
    expect(seatWords({ used: 7, bought: 5 })).toBe('2 over the seats bought');
    expect(seatWords({ used: 3, bought: null })).toBe('No seat limit');
  });
});

it('reports an unavailable invitation check and retries just that source', async () => {
  http.apiFetch.mockResolvedValue({});
  api.listInvitations.mockRejectedValueOnce(new Error('Service unavailable')).mockResolvedValueOnce({ invitations: [] });
  render(<AdminHome user={{ firstName: 'Kavya' }} tenant={tenant} catalog={CATALOG} navItems={NAV} />);
  const actions = within(screen.getByRole('region', { name: 'Needs attention' }));
  expect(await actions.findByText('Could not check invitations.')).toBeInTheDocument();
  expect(screen.getByText('Invitation status unavailable')).toBeInTheDocument();
  expect(screen.queryByText('No pending invitations')).toBeNull();
  fireEvent.click(actions.getByRole('button', { name: /try again/i }));
  expect(await screen.findByText('No pending invitations')).toBeInTheDocument();
  expect(api.getAccountMe).toHaveBeenCalledTimes(1);
  expect(api.listInvitations).toHaveBeenCalledTimes(2);
});

it('resumes only a permitted company setup task on a Books-only account', async () => {
  const openScreen = vi.fn();
  api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['accounting'] });
  http.apiFetch.mockImplementation(async path => path.endsWith('/setup-work')
    ? { orgId: 'c1', me: 'owner', members: [{ id: 'owner', name: 'Owner' }], issues: {}, steps: [{ step: 'invite', ownerId: 'owner' }] } : {});
  api.listInvitations.mockResolvedValue({ invitations: [{ status: 'PENDING', grants: [{ orgId: 'c2' }] }] });
  render(<AdminHome tenant={{ ...tenant, subscriptions: ['accounting'] }} catalog={CATALOG}
    navItems={[{ key: 'home' }, { key: 'members' }]} openScreen={openScreen} />);
  const panel = await screen.findByRole('region', { name: 'Workspace setup' });
  fireEvent.click(await within(panel).findByRole('button', { name: 'Invite your team' }));
  expect(openScreen).toHaveBeenCalledWith('members', { add: 'people' });
  fireEvent.click(screen.getByRole('button', { name: /Company setup/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(drawer.queryByRole('button', { name: /Add company details/ })).toBeNull();
  expect(drawer.queryByText(/Attendance/i)).toBeNull();
  expect(await drawer.findByRole('button', { name: /Continue · Invite your team/ })).toBeEnabled();
});

it('does not treat a failed setup check as an invitation to add members again', async () => {
  http.apiFetch.mockResolvedValue({ company: { pan: 'ABCDX1234A', addressLine: 'Main Road' } });
  api.listInvitations.mockRejectedValueOnce(Error()).mockResolvedValue({ invitations: [{ status: 'PENDING', delivery: 'sent', grants: [{ orgId: 'c1' }] }] });
  const view = render(<SetupGuide tenant={tenant} screen="members" navItems={[{ key: 'members' }]} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry setup check' }));
  fireEvent.click(await screen.findByRole('button', { name: /Setup.*of.*done/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(drawer.getByText(/email service.*Check Invitations/)).toBeVisible();
  expect(drawer.queryByRole('button', { name: /Invite your team/ })).toBeNull();
  api.getAccountMe.mockResolvedValue({ role: 'MEMBER' });
  view.rerender(<SetupGuide tenant={{ ...tenant, id: 'c2' }} screen="members" navItems={[]} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: /Setup.*of.*done/ })).toBeNull();
});

it('checks People independently of invitations and opens the permitted employee directory', async () => {
  const openApp = vi.fn();
  api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['people'] });
  http.apiFetch.mockImplementation(async path => path.endsWith('/people/overview') ? { headcount: 0 } : {});
  render(<AdminHome tenant={{ ...tenant, subscriptions: ['people'] }} navItems={NAV} catalog={CATALOG} openApp={openApp} />);
  fireEvent.click(await screen.findByRole('button', { name: /Company setup/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(await drawer.findByText(/No current employees/)).toBeVisible();
  fireEvent.click(drawer.getByRole('button', { name: /Check employees in People/ }));
  expect(openApp).toHaveBeenCalledWith('people', 'employees');
  expect(http.apiFetch.mock.calls.filter(([path]) => path.endsWith('/people/overview'))).toHaveLength(1);
});

it('keeps restricted employee counts unknown and retries an unavailable People check', async () => {
  const openApp = vi.fn();
  const company = { ...tenant, subscriptions: ['people'] };
  api.getAccountMe.mockResolvedValue({ role: 'ADMIN', apps: [] });
  http.apiFetch.mockResolvedValue({});
  const view = render(<SetupGuide tenant={company} screen="company" openApp={openApp} />);
  fireEvent.click(await screen.findByRole('button', { name: /Setup.*of.*done/ }));
  expect(await screen.findByText(/Ask someone with access to Employees/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Check employees in People/ })).toBeNull();
  expect(http.apiFetch.mock.calls.some(([path]) => path.endsWith('/people/overview'))).toBe(false);
  api.getAccountMe.mockResolvedValue({ role: 'ADMIN', apps: ['people'] });
  let count = 0;
  http.apiFetch.mockImplementation(async path => {
    if (!path.endsWith('/people/overview')) return {};
    if (!count++) throw new Error('Offline');
    return { headcount: 2 };
  });
  view.rerender(<SetupGuide tenant={company} screen="members" openApp={openApp} />);
  fireEvent.click(await screen.findByRole('button', { name: /Setup.*of.*done/ }));
  expect(screen.queryByText(/No current employees/)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry People check' }));
  expect(await screen.findByText('People shows 2 current employees in your view.')).toBeVisible();
  expect(openApp).not.toHaveBeenCalled();
});

it('checks only the chosen apps, shares overview requests on Home and opens the right empty list', async () => {
  const openApp = vi.fn();
  const subscriptions = ['accounting', 'people', 'attendance', 'payroll'];
  api.getAccountMe.mockResolvedValue({ role: 'ADMIN', apps: subscriptions });
  http.apiFetch.mockImplementation(async path => {
    if (path.endsWith('/payroll/overview')) return { overview: { people: { inPayroll: 1 } } };
    if (path.endsWith('/attendance/overview')) return { headcount: 2 };
    if (path.endsWith('/attendance/setup-check')) return { hasRecord: true };
    if (path.endsWith('/customers/setup-check')) return { hasCustomer: false };
    if (path.endsWith('/people/overview')) return { headcount: 2 };
    return {};
  });
  render(<>
    <AdminHome tenant={{ ...tenant, subscriptions }} catalog={CATALOG} navItems={NAV} openApp={openApp} />
    <SetupGuide tenant={{ ...tenant, subscriptions }} screen="home" navItems={NAV} openApp={openApp} />
  </>);
  fireEvent.click(await screen.findByRole('button', { name: /Company setup/ }));
  const guide = within(await screen.findByRole('dialog'));
  expect(await guide.findByText(/1 person is in payroll/)).toBeVisible();
  expect(guide.getByText(/at least one attendance record/)).toBeVisible();
  expect(guide.getByText(/No active customer is visible online/)).toBeVisible();
  for (const app of ['payroll', 'people', 'attendance']) {
    expect(http.apiFetch.mock.calls.filter(([path]) => path.endsWith('/' + app + '/overview'))).toHaveLength(1);
  }
  fireEvent.click(guide.getByRole('button', { name: /Check customers in Books/ }));
  expect(openApp).toHaveBeenCalledWith('accounting', 'customers');
});

it('keeps disabled, restricted, failed and missing app data separate in the setup guide', async () => {
  api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['payroll', 'attendance'] });
  http.apiFetch.mockImplementation(async path => {
    if (path.endsWith('/attendance/setup-check')) throw { status: 403 };
    if (path.endsWith('/payroll/overview')) return { overview: { people: { inPayroll: null } } };
    return {};
  });
  const openApp = vi.fn();
  const subscriptions = ['accounting', 'attendance', 'payroll'];
  render(<SetupGuide tenant={{ ...tenant, subscriptions }} screen="company" openApp={openApp} />);
  fireEvent.click(await screen.findByRole('button', { name: /Setup.*of.*done/ }));
  const guide = within(await screen.findByRole('dialog'));
  expect(guide.queryByText('Check employees in People')).toBeNull();
  expect(guide.getByText(/Ask someone with access to Customers/)).toBeVisible();
  expect(guide.getByText(/Ask someone with access to Attendance/)).toBeVisible();
  expect(guide.getByRole('button', { name: 'Retry Payroll check' })).toBeVisible();
  expect(guide.queryByText(/No employee is in payroll/)).toBeNull();
  expect(http.apiFetch.mock.calls.some(([path]) => /customers|people/.test(path))).toBe(false);
  expect(openApp).not.toHaveBeenCalled();
});

it('suggests my available step and counts each setup reply only once', async () => {
  const ticket = { id: 't4', status: 'WAITING', code: 'T4' };
  const setup = {
    orgId: 'c1', me: 'one', issues: { information: 'Missing details' },
    members: [{ id: 'one', name: 'Kavi' }, { id: 'two', name: 'Anu' }],
    steps: [
      { step: 'company', ownerId: 'two' }, { step: 'invite', ownerId: 'one', issue: 'information', ticket },
      { step: 'access', ownerId: 'two' }, { step: 'secure', ownerId: 'one' },
    ],
  };
  http.apiFetch.mockImplementation(async path => path.endsWith('/setup-work') ? setup : {});
  api.listTickets.mockResolvedValue({ tickets: [ticket, { id: 'other', code: 'T99', status: 'WAITING' }] });
  const openScreen = vi.fn();
  const props = { tenant: { ...tenant, subscriptions: [] }, navItems: [...NAV, { key: 'company' }, { key: 'support' }], openScreen };
  const page = render(<AdminHome {...props} />);
  const gauge = within(await screen.findByRole('region', { name: 'Workspace setup' }));
  expect(await gauge.findByRole('button', { name: 'Protect admin sign-in' })).toBeVisible();
  expect(gauge.getByRole('button', { name: 'My open steps (2)' })).toBeVisible();
  expect(screen.getByText('CLOR replied to T99')).toBeVisible();
  expect(api.listTickets).toHaveBeenCalledWith({ view: 'waiting' });
  fireEvent.click(screen.getByRole('button', { name: /CLOR replied to T99/ }));
  expect(openScreen).toHaveBeenCalledWith('support', { ticket: 'other' });
  fireEvent.click(screen.getByRole('button', { name: /Review steps.*needs follow-up/ }));
  const drawer = within(screen.getByRole('dialog'));
  await drawer.findByRole('button', { name: /CLOR replied · T4/ });
  expect(drawer.queryByText('Add company details')).toBeNull();
  expect(drawer.getByRole('button', { name: 'Follow-up (1)' })).toHaveAttribute('aria-pressed', 'true');
  page.rerender(<AdminHome {...props} tenant={{ ...props.tenant, id: 'c2' }} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByText(/Could not check assignments/);
  expect(screen.queryByText(/My open steps/)).toBeNull();
  expect(screen.queryByText(/setup step needs follow-up/)).toBeNull();
});

it('keeps the assignment visible without recommending a restricted company profile', async () => {
  api.getAccountMe.mockResolvedValue({ role: 'ADMIN', apps: [] });
  http.apiFetch.mockImplementation(async path => {
    if (path.endsWith('/company-profile')) throw Object.assign(new Error(), { status: 403 });
    if (path.endsWith('/setup-work')) return {
      orgId: 'c1', me: 'one', issues: {}, members: [{ id: 'one', name: 'Kavi' }],
      steps: [{ step: 'company', ownerId: 'one' }],
    };
    return {};
  });
  render(<AdminHome tenant={tenant} navItems={[...NAV, { key: 'company' }]} openScreen={vi.fn()} />);
  const gauge = within(await screen.findByRole('region', { name: 'Workspace setup' }));
  fireEvent.click(await gauge.findByRole('button', { name: 'My open steps (1)' }));
  const drawer = within(screen.getByRole('dialog'));
  expect(await drawer.findByText(/Ask a company administrator to check the PAN/)).toBeVisible();
  expect(drawer.queryByRole('button', { name: /Add company details/ })).toBeNull();
  expect(gauge.queryByRole('button', { name: /Add company details/ })).toBeNull();
});

describe('Company setup links', () => {
  const code = '4831920657';
  const open = (setup, updateParams) => render(<AdminHome tenant={{ ...tenant, code }} params={{ setup }}
    updateParams={updateParams} navItems={NAV} catalog={CATALOG} />);

  it('opens the matching checklist for an owner and removes the request on close', async () => {
    const update = vi.fn();
    http.apiFetch.mockResolvedValue({ company: {} });
    open(code, update);
    const drawer = await screen.findByRole('dialog', { name: 'Set up your workspace' });
    fireEvent.click(within(drawer).getByRole('button', { name: /close/i }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ setup: null }));
  });

  it('does not open setup in another company', async () => {
    open('1234567890');
    await screen.findByText(/Check the company code with the account owner/);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains who can help members without opening privileged information', async () => {
    api.getAccountMe.mockResolvedValue({ role: 'MEMBER', apps: [] });
    open(code);
    await screen.findByText(/Your access stays the same/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.memberDirectory).not.toHaveBeenCalled();
  });
});

it.each([0, -2])('explains an ended trial and the next step in India time (%i days left)', daysLeft => {
  expect(renewalNotice({ warn: 'trial-ending', daysLeft, endsAt: '2026-11-12T20:00:00Z' })).toMatchObject({
    tone: 'danger', title: 'Your trial has ended', sub: expect.stringMatching(/13 Nov 2026.*IST.*Open Billing/),
  });
});

it('shows the full number waiting even when there are more than 200 invitations', async () => {
  http.apiFetch.mockResolvedValue({});
  api.listInvitations.mockResolvedValue({ pendingCount: 211, pendingHere: false });
  render(<AdminHome user={{ firstName: 'Kavya' }} tenant={tenant} catalog={CATALOG} navItems={NAV} />);
  const actions = within(screen.getByRole('region', { name: 'Needs attention' }));
  expect(await actions.findByText('211 pending invitations')).toBeVisible();
  expect(api.listInvitations).toHaveBeenCalledWith({ view: 'summary' });
});

it('opens the waiting queue with the complete count across ticket pages', async () => {
  api.listTickets.mockResolvedValue({ tickets: Array.from({ length: 25 }, (_, i) => ({ id: 'w' + i, status: 'WAITING' })), total: 103 });
  const openScreen = vi.fn();
  render(<AdminHome tenant={{ ...tenant, subscriptions: [] }} navItems={[...NAV, { key: 'support' }]} openScreen={openScreen} />);
  fireEvent.click(await screen.findByRole('button', { name: /CLOR replied to 103 tickets/ }));
  expect(openScreen).toHaveBeenCalledWith('support', { waiting: true });
});

it('opens the particular grant that is ending soon, without putting the email in the link', async () => {
  api.listOutsideAccess.mockResolvedValue({ outsideAccess: [
    { id: 'first', effective: 'ACTIVE', expiresAt: new Date(Date.now() + 3600000).toISOString(), person: { name: 'Priya', email: 'p@example.com' } },
  ] });
  const openScreen = vi.fn();
  render(<AdminHome tenant={tenant} catalog={CATALOG} navItems={[...NAV, { key: 'outsideAccess', label: 'Outside access' }]} openScreen={openScreen} />);
  const item = await screen.findByText(/Priya’s access ends/);
  expect(item.textContent).toContain('IST');
  fireEvent.click(item.closest('button') || screen.getByText('Review access'));
  expect(openScreen).toHaveBeenCalledWith('outsideAccess', { grant: 'first' });
});

it('reviews an existing disabled sign-in from Home and the setup drawer without inviting again', async () => {
  const openScreen = vi.fn();
  api.getAccountMe.mockResolvedValue({ role: 'OWNER', apps: ['accounting'] });
  api.memberDirectory.mockResolvedValue({ members: [
    { userId: 'owner', status: 'ACTIVE', canSignIn: true, companies: [{ orgId: 'c1', isAdmin: true, apps: ['accounting'] }] },
    { userId: 'existing', status: 'ACTIVE', canSignIn: false, companies: [{ orgId: 'c1', apps: ['accounting'] }] },
    { userId: 'elsewhere', status: 'ACTIVE', canSignIn: false, companies: [{ orgId: 'c2', apps: [] }] },
  ] });
  http.apiFetch.mockImplementation(async path => path.endsWith('/setup-work')
    ? { orgId: 'c1', me: 'owner', members: [{ id: 'owner', name: 'Owner' }], issues: {}, steps: [{ step: 'access', ownerId: 'owner' }] } : {});
  render(<AdminHome tenant={{ ...tenant, subscriptions: ['accounting'] }} catalog={CATALOG}
    navItems={[{ key: 'home' }, { key: 'members' }]} openScreen={openScreen} />);
  const panel = await screen.findByRole('region', { name: 'Workspace setup' });
  fireEvent.click(await within(panel).findByRole('button', { name: 'Check app access for active members' }));
  expect(openScreen).toHaveBeenCalledWith('members', { member: 'existing' });
  fireEvent.click(screen.getByRole('button', { name: /Company setup/ }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(drawer.getByText(/Sign-in is off for 1 member/)).toBeVisible();
  expect(drawer.queryByText(/Active members have access/)).toBeNull();
  expect(drawer.queryByRole('button', { name: /Invite your team/ })).toBeNull();
  fireEvent.click(drawer.getByRole('button', { name: /Continue · Check app access/ }));
  expect(openScreen.mock.calls).toEqual([['members', { member: 'existing' }], ['members', { member: 'existing' }]]);
});

it('takes an admin from weekly seat exceptions to the matching Usage review', async () => {
  const person = { status: 'ACTIVE', canSignIn: true, lastSignInAt: null, companies: [{ apps: ['people', 'payroll'] }] };
  api.memberDirectory.mockResolvedValue({ members: [
    { ...person, userId: 'new' },
    { ...person, userId: 'away', lastSignInAt: new Date(Date.now() - 31 * 86400000).toISOString() },
    { ...person, userId: 'blocked', canSignIn: false },
    { ...person, userId: 'none', companies: [] },
  ] });
  const openScreen = vi.fn();
  render(<AdminHome tenant={tenant} navItems={[...NAV, { key: 'usage' }]} openScreen={openScreen} />);
  const seats = within(await screen.findByRole('region', { name: 'Seats in use' }));
  expect(seats.getByText('2')).toBeVisible();
  expect(seats.getByText(/1 never signed in.*1 away for 30\+ days/)).toBeVisible();
  fireEvent.click(seats.getByRole('button', { name: 'Review access' }));
  expect(openScreen).toHaveBeenCalledWith('usage', { review: 'access' });
});

it('groups the last seven dates in India even on a device abroad', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-12-27T18:40:00Z'));
    const member = { status: 'ACTIVE', canSignIn: true, companies: [] };
    api.memberDirectory.mockResolvedValue({ members: [
      { ...member, userId: 'before', lastSignInAt: '2026-12-21T18:29:59Z' },
      { ...member, userId: 'start', lastSignInAt: '2026-12-21T18:30:00Z' },
      { ...member, userId: 'today', lastSignInAt: '2026-12-27T18:30:00Z' },
    ] });
    render(<AdminHome tenant={tenant} navItems={NAV} />);
    const report = await screen.findByRole('region', { name: 'Signed in · last 7 days' });
    expect(report.querySelector('strong')).toHaveTextContent('2 of 3');
    expect(within(report).getByRole('img', { name: /22 Dec, 1.*28 Dec, 1/ })).toBeVisible();
    expect(within(report).queryByRole('button')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('opens the company delivery problems from Home and from the new administrator’s setup task', async () => {
  const openScreen = vi.fn();
  http.apiFetch.mockImplementation(async path => path.endsWith('/setup-work')
    ? { orgId: 'c1', me: 'next', members: [{ id: 'next', name: 'Next' }], issues: {}, steps: [{ step: 'invite', ownerId: 'next' }] } : {});
  api.listInvitations.mockResolvedValue({ pendingCount: 20, pendingHere: true, pendingDeliveryHere: { sent: 1, stopped: 2, waiting: 1, unknown: 0 } });
  render(<AdminHome tenant={tenant} navItems={NAV} catalog={CATALOG} openScreen={openScreen} />);
  const panel = within(await screen.findByRole('region', { name: 'Workspace setup' }));
  fireEvent.click(await panel.findByRole('button', { name: 'Check invitation emails' }));
  const queue = within(screen.getByRole('region', { name: 'Needs attention' }));
  fireEvent.click(await queue.findByRole('button', { name: /2 invitation emails stopped/ }));
  expect(openScreen.mock.calls).toEqual(Array(2).fill(['invitations', { status: 'DELIVERY' }]));
  expect(screen.getByText('20 pending')).toBeVisible();
});

describe('finished setup with a problem or support reply', () => {
  const ready = { ...tenant, subscriptions: ['accounting'] };
  const linked = { id: 's9', code: 'T-9', status: 'WAITING' };
  const work = (step = {}) => ({
    orgId: 'c1', me: 'o', members: [{ id: 'o', name: 'Neha' }], issues: { result: 'Check this result' },
    steps: ['invite', 'company', 'access', 'accounting', 'secure'].map(key => ({
      step: key, ownerId: 'o', version: 0, ...(key === 'accounting' && step),
    })),
  });
  let read;
  beforeEach(() => {
    api.getAccountOverview.mockResolvedValue({ companies: [{ orgId: 'c1' }] });
    api.memberDirectory.mockResolvedValue({ members: ['OWNER', 'MEMBER'].map(accountRole => ({
      accountRole, authenticator: true, status: 'ACTIVE', companies: [{ orgId: 'c1', apps: ['accounting'] }],
    })) });
    api.listInvitations.mockResolvedValue({ invitations: [] });
    read = vi.fn().mockResolvedValue(work());
    http.apiFetch.mockImplementation(async (path, opts) => {
      if (path.endsWith('/company-profile')) return { company: { pan: 'present', addressLine: 'Main Road' } };
      if (path.endsWith('/customers/setup-check')) return { hasCustomer: true };
      if (path.endsWith('/setup-work')) return read(opts);
      throw Error('Unexpected request');
    });
  });

  it('opens the exact reply even after all five checks pass without repeating an app action', async () => {
    read.mockResolvedValue(work({ ticket: linked }));
    const goTo = vi.fn(), openApp = vi.fn();
    render(<SetupGuide tenant={ready} goTo={goTo} screen="members" openApp={openApp} />);
    const shortcut = await screen.findByRole('button', { name: /Follow-up.*5 of 5 done/ });
    fireEvent.click(shortcut);
    expect(await screen.findByRole('button', { name: /Follow-up \(1\)/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Invite your team')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'CLOR replied · T-9' }));
    expect(goTo).toHaveBeenCalledWith('support', { ticket: 's9' });
    expect(openApp).not.toHaveBeenCalled();
    expect(read.mock.calls.every(([opts]) => !opts.method)).toBe(true);
  });

  it('keeps the final confirmation and keyboard focus when a completed step leaves follow-up', async () => {
    let cleared = false;
    read.mockImplementation(({ method, body }) => {
      if (method === 'POST') {
        expect(body).toEqual({ action: 'clear', step: 'accounting', version: 0 });
        cleared = true;
        return { saved: true };
      }
      return work(cleared ? { version: 1 } : { issue: 'result' });
    });
    render(<SetupGuide tenant={ready} screen="members" />);
    const shortcut = await screen.findByRole('button', { name: /Follow-up.*5 of 5 done/ });
    shortcut.focus();
    fireEvent.click(shortcut);
    fireEvent.click(await screen.findByText(/Responsible · Neha/));
    fireEvent.click(screen.getByText('Clear problem'));
    expect(await screen.findByText('Problem cleared.')).toHaveFocus();
    expect(screen.getByText(/No setup steps need follow-up/)).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: /Follow-up/ })).toBeNull();
    await waitFor(() => expect(shortcut).toHaveFocus());
    expect(read.mock.calls.filter(([opts]) => opts.method === 'POST')).toHaveLength(1);
  });

  it('offers recovery on a failed assignment read and removes company details on a switch', async () => {
    read.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(work({ ticket: linked }));
    const ui = render(<SetupGuide tenant={ready} navItems={[]} screen="members" />);
    fireEvent.click(await screen.findByRole('button', { name: /Check setup/ }));
    expect(await screen.findByText(/Ask an administrator to check T-9/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /CLOR replied/ })).toBeNull();
    api.getAccountMe.mockResolvedValue({ role: 'MEMBER' });
    ui.rerender(<SetupGuide tenant={{ ...ready, id: 'c2' }} screen="members" />);
    expect(screen.queryByText(/Neha|T-9/)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hides the shortcut when a fresh check confirms no follow-up remains', async () => {
    read.mockResolvedValue(work({ ticket: { ...linked, status: 'SOLVED' } }));
    render(<SetupGuide tenant={ready} screen="members" />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
