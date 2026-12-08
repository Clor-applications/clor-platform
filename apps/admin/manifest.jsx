import {
  BellRing,
  Boxes,
  Briefcase,
  Building,
  Building2,
  ChartBar,
  CircleX,
  Download,
  FileText,
  Headset,
  History,
  House,
  Inbox as InboxIcon,
  KeyRound,
  LayoutGrid,
  Lock,
  LockKeyhole,
  MonitorSmartphone,
  Puzzle,
  Receipt,
  ScrollText,
  Settings,
  ShieldCheck,
  Store,
  UserCheck,
  UserPlus,
  Users,
  Workflow,
} from '@ui/components/ui/navEmoji';
import { PageIconContext } from './src/screens/pageIcon.js';
import { ShieldCheck as AppShieldCheck } from 'lucide-react';

import SetupGuide from './src/screens/SetupGuide.jsx';
import { tabbedPage } from './src/screens/wsKit.jsx';

import { lazyScreens } from '@ui/utils/lazyScreens';

/* Screens load as one file the first time the workspace opens. */
const screen = lazyScreens(() => import('./src/screens.jsx'));
const AdminHome = screen('AdminHome');
const CompanyProfile = screen('CompanyProfile');
const SettingsBranches = screen('SettingsBranches');
const SettingsRoles = screen('SettingsRoles');
const RolePermissionManager = screen('RolePermissionManager');
const SecuritySettings = screen('SecuritySettings');
const SsoSettings = screen('SsoSettings');
const Credentials = screen('Credentials');
const Engagements = screen('Engagements');
const FirmEngagements = screen('FirmEngagements');
const FirmBoard = screen('FirmBoard');
const SupportAccess = screen('SupportAccess');
const Invitations = screen('Invitations');
const Members = screen('Members');
const AccountActivity = screen('AccountActivity');
const Companies = screen('Companies');
const CompanySetups = screen('CompanySetups');
const NotificationSettings = screen('NotificationSettings');
const Automations = screen('Automations');
const AuditTrail = screen('AuditTrail');
const AccountOverview = screen('AccountOverview');
const BillingPreview = screen('BillingPreview');
const DataBackup = screen('DataBackup');
const CloseCompany = screen('CloseCompany');
const Support = screen('Support');
const Inbox = screen('Inbox');
const Integrations = screen('Integrations');
const Apps = screen('Apps');
const Invoices = screen('Invoices');
const Usage = screen('Usage');

/* Navigation glyphs inherit the active product icon family from the shell. */
const RAIL = {
  home: LayoutGrid,
  access: Users,
  companies: Building2,
  apps: Boxes,
  plan: Receipt,
  security: ShieldCheck,
  settings: Settings,
};
const NAV = {
  home: House,
  activity: History,
  inbox: InboxIcon,
  support: Headset,
  companies: Building2,
  companySetups: LayoutGrid,
  branches: Store,
  company: Building,
  apps: Boxes,
  integrations: Puzzle,
  automations: Workflow,
  notifications: BellRing,
  members: Users,
  roles: KeyRound,
  outsideAccess: Briefcase,
  invitations: UserPlus,
  permissions: UserCheck,
  supportAccess: Headset,
  billing: Receipt,
  invoices: FileText,
  usage: ChartBar,
  sso: LockKeyhole,
  sessions: MonitorSmartphone,
  auditLog: ScrollText,
  credentials: Lock,
  settings: Settings,
  export: Download,
  close: CircleX,
};

/**
 * Workspace: the company's own administration, not any one app's (ADR-010).
 *
 * Who works here and what they may do, how they sign in, what the company is
 * and what it pays for are the same answer in Accounting, Payroll, People and
 * Attendance. They lived inside Accounting's settings, so a company that had
 * bought only Payroll could not manage its own users, and People and
 * Attendance borrowed Accounting's screens to fill the gap.
 *
 * Here they are one place, opened before any app — app.clor.in lands on it —
 * and reachable from every app's switcher. An app keeps the settings that are
 * genuinely its own (GST and TDS in Accounting, pay setup in Payroll, shifts
 * in Attendance) and links back here for people and roles.
 *
 * `platform: true` keeps it out of the subscription filter: administering the
 * company is not something a company buys. What a person sees is still decided
 * by the permission on each item, so somebody who manages nothing here does not
 * see it at all.
 */
export const adminApp = {
  id: 'admin',
  name: 'Admin center',
  /* The app's identity mark stays a line glyph on its colour tile; navigation draws in emoji. */
  icon: AppShieldCheck,
  blurb: 'People, roles, sign-in, billing and the audit trail, for every app.',
  available: true,
  platform: true,
  home: 'home',
  flush: true,
  /** The phone tab bar: what an administrator opens most. */
  mobileTabs: ['home', 'companies', 'members', 'security'],

  /* W-R3: a rail tap opens the module's own landing page; the content follows the sidebar, never the Overview left behind. */
  railOpensHome: true,
  /* The rail's foot: how far setup has got (owners and admins, until it is done). Help is in the bar, as in every app. */
  railFoot: { Component: SetupGuide },

  /*
   * R&D hand-off (clor-rnd/README.md §1/§4, 14 Nov 2026): six rail stops with
   * Lucide icons (redesign §7), and the panel grouped as the design draws it. Every
   * screen the Workspace had is still here, in the closest group.
   */
  /* No counts beside panel items (owner, 19 Nov 2026): the number belongs on the page it counts. */
  /* Search: people and companies by name, CLOR's invoices by number, invitations by address, and jobs by the words an administrator uses for them (src/search.js). */
  searchRecords: (q) => import('./src/search.js').then((m) => m.findInWorkspace(q)),
  searchLabel: 'Search people, companies, invoices and settings',
  searchActions: [
    { label: 'Add people', screen: 'members', params: { add: 'people' }, keywords: ['invite', 'add user', 'add member', 'new user', 'add person'] },
    { label: 'Add a company', screen: 'companies', keywords: ['add company', 'new company', 'second company', 'gstin'] },
    { label: 'Add a branch', screen: 'branches', keywords: ['branch', 'location', 'office', 'warehouse'] },
    { label: 'Change someone’s role', screen: 'members', keywords: ['change role', 'role', 'permission', 'access', 'make admin'] },
    { label: 'Remove or suspend a person', screen: 'members', keywords: ['remove user', 'suspend', 'offboard', 'left the company', 'deactivate', 'sign out'] },
    { label: 'Admins without an authenticator', screen: 'members', params: { risk: 'no2fa' }, keywords: ['two-factor', '2fa', 'authenticator', 'no 2fa'] },
    { label: 'Password and lockout rules', screen: 'security', keywords: ['password', 'password policy', 'lockout', 'two-factor', '2fa', 'session'] },
    { label: 'Create an API key', screen: 'credentials', keywords: ['api key', 'token', 'key', 'webhook secret'] },
    { label: 'Let an accountant in', screen: 'outsideAccess', keywords: ['accountant', 'ca', 'auditor', 'outside access', 'chartered'] },
    { label: 'Download CLOR invoices', screen: 'invoices', keywords: ['invoice', 'bill', 'receipt', 'download invoice', 'payment'] },
    { label: 'See unused seats', screen: 'usage', keywords: ['usage', 'unused seats', 'idle users', 'not signing in', 'seats in use', 'inactive'] },
    { label: 'Change plan or seats', screen: 'billing', keywords: ['plan', 'upgrade', 'seats', 'subscription', 'renew', 'pricing'] },
    { label: 'Export data', screen: 'export', keywords: ['export', 'backup', 'download data'] },
    { label: 'Ask CLOR support', screen: 'support', keywords: ['support', 'ticket', 'help', 'contact'] },
  ],
  /*
   * Seven modules (owner, 29 Nov 2026; docs/admin-center/structure-proposal-2026-11-29.md, step 1). Each fact has
   * one home page: Companies has its own module, the company's record history sits with the audit log under
   * Security, and the three pages that only linked elsewhere (Access overview, Security overview, Data) are gone.
   */
  modules: [
    { key: 'home', label: 'Home', icon: RAIL.home, items: ['home', 'inbox', 'support'] },
    /* "Users", not "People" (owner, 17 Nov 2026): People is the name of an app, and the two read as one thing. */
    /* Invitations are a tab of Members, Permissions a tab of Roles, and Support access a tab of Outside access. */
    { key: 'access', label: 'Users & access', short: 'Users', icon: RAIL.access, items: ['members', 'roles', 'outsideAccess'] },
    /* Company profile is a tab of Companies (step 3): the company's own details sit with the list it is in. */
    { key: 'companies', label: 'Companies', icon: RAIL.companies, items: ['companies', 'branches', 'companySetups'] },
    { key: 'apps', label: 'Apps', icon: RAIL.apps, items: ['apps', 'integrations', 'automations', 'notifications'] },
    { key: 'plan', label: 'Billing', icon: RAIL.plan, items: ['billing', 'invoices'] },
    { key: 'security', label: 'Security', icon: RAIL.security, /* Company activity is a tab of Audit log (step 4): one place for who did what, the account's or a company's. */
      items: ['security', 'sso', 'credentials', 'accountActivity'] },
    /* Closing a company is the last tab of Data & closing: it needs the export that page makes (step 2). */
    { key: 'settings', label: 'Settings', icon: RAIL.settings, items: ['account', 'export'] },
  ],
  /* `permission`: the shell shows an item only to somebody who holds it, and read-only to somebody who cannot change it. */
  nav: [
    { key: 'home', label: 'Home', icon: NAV.home },
    /* The company's audit trail: what happened in every app, record by record. */
    { key: 'audit', label: 'Company activity', short: 'Activity', parent: 'accountActivity', icon: NAV.activity, permission: 'SETTINGS::Audit trail::VIEW' },
    /* Workspace plan P1: what waits on this person in every app; the server shows each only what they may decide (routes/workspaceWaiting.ts). */
    { key: 'inbox', label: 'Inbox', icon: NAV.inbox },
    /* Everyone may ask CLOR for help; what each sees is the server's (their own tickets, or the account's). */
    { key: 'support', label: 'Support', icon: NAV.support },
    { key: 'companies', label: 'Companies', icon: NAV.companies, permission: 'SETTINGS::Company Profile::VIEW' },
    { key: 'branches', label: 'Branches', icon: NAV.branches, permission: 'MASTERS::Company/Branch setup::VIEW' },
    /* Start-from-setup U5/U6: an account's saved setups and the client companies started from them. Owners and administrators of the account only (`accountAdmin`, Shell.jsx). */
    { key: 'companySetups', label: 'Company setups', icon: NAV.companySetups, accountAdmin: true, keywords: ['setup', 'template', 'start a client', 'ca firm', 'copy setup'] },
    { key: 'company', label: 'Company profile', parent: 'companies', icon: NAV.company, permission: 'SETTINGS::Company Profile::VIEW' },
    /* Every CLOR app: what is in the plan, how many use it, and the way in. */
    { key: 'apps', label: 'Apps', icon: NAV.apps },
    /* Workspace plan P2: readers, connectors, webhooks, sign-on, keys and mail, and whether they work; the server's gate is the company profile's (routes/workspaceWaiting.ts). */
    { key: 'integrations', label: 'Integrations', icon: NAV.integrations, permission: 'SETTINGS::Company Profile::VIEW' },
    /* What Workspace sends on its own for this company; the server's gate is the company profile's (routes/automations.ts). */
    { key: 'automations', label: 'Automations', icon: NAV.automations, permission: 'SETTINGS::Company Profile::VIEW' },
    /* B5: every app's switchable emails, for the apps the company has on; the server's own gate (routes/email.ts). */
    { key: 'notifications', label: 'Email notifications', icon: NAV.notifications, permission: 'SETTINGS::Company Profile::VIEW' },
    /* Account administrators see every company; other users with this permission see the current one. */
    { key: 'members', label: 'Members', icon: NAV.members, permission: 'SETTINGS::Users::VIEW' },
    { key: 'roles', label: 'Roles', icon: NAV.roles, permission: 'SETTINGS::Roles::VIEW' },
    /* Accountants and other outside firms let into a company, for a time. */
    /* Short names, so none is cut off in the 176px screens panel (17 Nov 2026): each page keeps its full title. */
    { key: 'outsideAccess', label: 'Outside access', icon: NAV.outsideAccess, permission: 'SETTINGS::Users::VIEW', keywords: ['accountant', 'accountants', 'ca', 'auditor'] },
    /* W-3: shown with Users; the server lets only the account's owners and administrators invite. */
    { key: 'invitations', label: 'Invitations', parent: 'members', icon: NAV.invitations, permission: 'SETTINGS::Users::VIEW' },
    { key: 'permissions', label: 'Permissions', parent: 'roles', icon: NAV.permissions, permission: 'SETTINGS::Roles::VIEW' },
    /* CLOR staff asking to look, and the ones let in: approved here, never on the console (docs/workspace/SUPPORT_GRANTS.md). */
    /* CA firms' engagements: the client approves (Engagements); a firm asks from its own company (Client work). */
    { key: 'engagements', label: 'Engagements', parent: 'outsideAccess', icon: NAV.outsideAccess, permission: 'SETTINGS::Users::VIEW', keywords: ['ca firm', 'engagement', 'approve accountant'] },
    { key: 'firmBoard', label: 'Board', parent: 'outsideAccess', icon: NAV.outsideAccess, keywords: ['firm board', 'clients', 'due', 'filings', 'ca'] },
    { key: 'firmEngagements', label: 'Client work', parent: 'outsideAccess', icon: NAV.outsideAccess, keywords: ['clients', 'ca', 'engagement request', 'renew'] },
    { key: 'supportAccess', label: 'Support access', parent: 'outsideAccess', icon: NAV.supportAccess, permission: 'SETTINGS::Users::VIEW' },
    { key: 'billing', label: 'Plan & seats', icon: NAV.billing, permission: 'SETTINGS::Company Profile::VIEW' },
    /* Is the account using what it pays for: seats per app, people not signing in, each company (src/screens/Usage.jsx). */
    { key: 'usage', label: 'Usage', parent: 'billing', icon: NAV.usage, permission: 'SETTINGS::Company Profile::VIEW', keywords: ['seats in use', 'unused seats', 'idle', 'not signing in', 'inactive users'] },
    /* CLOR's tax invoices to this account (routes/billing.ts GET /billing/invoices). */
    { key: 'invoices', label: 'Invoices', icon: NAV.invoices, permission: 'SETTINGS::Company Profile::VIEW' },
    { key: 'sso', label: 'Single sign-on', icon: NAV.sso, permission: 'SETTINGS::Users::VIEW' },
    /* The page holds the password, lockout and two-factor rules as well as devices; "Sessions" hid them (17 Nov 2026). */
    { key: 'security', label: 'Sign-in rules', short: 'Sign-in', icon: NAV.sessions, permission: 'SETTINGS::Users::VIEW', keywords: ['sessions', 'devices', 'password', 'password policy', 'lockout', 'two-factor', '2fa', 'authenticator', 'otp', 'allowed domains', 'sign-in activity', 'login'] },
    /* W-7.2: the account's own audit — members, roles, plan, security; the server shows it to the account's owners and administrators. */
    { key: 'accountActivity', label: 'Audit log', icon: NAV.auditLog, permission: 'SETTINGS::Audit trail::VIEW' },
    { key: 'credentials', label: 'Keys & tokens', icon: NAV.credentials, permission: 'SETTINGS::Credentials::VIEW', keywords: ['credentials', 'api key', 'token'] },
    /* The account itself: its name, its companies and people, and the plan it is on. */
    { key: 'account', label: 'Account settings', icon: NAV.settings, permission: 'SETTINGS::Company Profile::VIEW' },
    { key: 'export', label: 'Data & closing', icon: NAV.export, permission: 'SETTINGS::Company data::EXPORT', keywords: ['data export', 'export', 'backup', 'close company'] },
    { key: 'close', label: 'Close company', parent: 'export', icon: NAV.close, permission: 'SETTINGS::Company Profile::VIEW' },
  ],

  screenAliases: {
    users(params) {
      const { user, ...rest } = params || {};
      if (user && !rest.member) rest.member = user;
      return { open: 'members', params: Object.keys(rest).length ? rest : null };
    },
  },
  screens: {
    home: AdminHome,
    companies: Companies,
    companySetups: CompanySetups,
    securityHome: SecuritySettings,
    company: CompanyProfile,
    branches: SettingsBranches,
    notifications: NotificationSettings,
    automations: Automations,
    roles: SettingsRoles,
    permissions: RolePermissionManager,
    security: SecuritySettings,
    sso: SsoSettings,
    credentials: Credentials,
    /* Every outside accountant now sits in an engagement; the old per-person list is folded into it. */
    outsideAccess: Engagements,
    engagements: Engagements,
    firmEngagements: FirmEngagements,
    firmBoard: FirmBoard,
    supportAccess: SupportAccess,
    invitations: Invitations,
    members: Members,
    accountActivity: AccountActivity,
    audit: AuditTrail,
    account: AccountOverview,
    billing: BillingPreview,
    export: DataBackup,
    close: CloseCompany,
    support: Support,
    /* The screen, not its icon: `InboxIcon` here drew a 16px icon where the Inbox should be. */
    inbox: Inbox,
    integrations: Integrations,
    apps: Apps,
    invoices: Invoices,
    usage: Usage,
  },
};

/*
 * Pages that are tabs of one page (step 2 of docs/admin-center/structure-proposal-2026-11-29.md). Every tab keeps
 * its own screen key, so old links, search and the browser's Back still land on it.
 */
const TAB_GROUPS = [
  { title: 'Companies', crumbs: ['Companies', 'All companies'], tabs: [['companies', 'All companies'], ['company', 'This company’s profile']] },
  { title: 'Audit log', crumbs: ['Security', 'Audit log'], tabs: [['accountActivity', 'Account'], ['audit', 'This company']] },
  { title: 'Roles', crumbs: ['Users & access', 'Roles'], tabs: [['roles', 'Roles'], ['permissions', 'Permissions']] },
  { title: 'Members', icon: NAV.members, crumbs: ['Users & access', 'Members'], tabs: [['members', 'Members'], ['invitations', 'Invited']] },
  { title: 'Outside access', crumbs: ['Users & access', 'Outside access'], tabs: [['outsideAccess', 'Engagements'], ['firmBoard', 'Board'], ['firmEngagements', 'Client work'], ['supportAccess', 'CLOR support']], ownCompanyOnly: ['firmBoard', 'firmEngagements'] },
  { title: 'Plan & seats', crumbs: ['Billing', 'Plan & seats'], tabs: [['billing', 'Plan'], ['usage', 'Usage']] },
  { title: 'Data & closing', crumbs: ['Settings', 'Data & closing'], tabs: [['export', 'Export'], ['close', 'Close company']] },
];
for (const group of TAB_GROUPS) {
  for (const [key] of group.tabs) adminApp.screens[key] = tabbedPage(group, key, adminApp.screens[key]);
}

/*
 * Every Workspace page wears its menu item's colour icon beside its title (owner, 17 Nov 2026:
 * "icons are missing for headings"). Done once here, so a new screen gets it by being in the menu.
 */
for (const item of adminApp.nav) {
  const Screen = adminApp.screens[item.key];
  if (!Screen || !item.icon) continue;
  const Icon = item.icon;
  const WithPageIcon = (props) => (
    <PageIconContext.Provider value={Icon}>
      <Screen {...props} />
    </PageIconContext.Provider>
  );
  WithPageIcon.displayName = `WithPageIcon(${item.key})`;
  adminApp.screens[item.key] = WithPageIcon;
}

/* Old addresses of the three pages removed in step 1 land on the page that holds their content (`securityHome` is set above). */
adminApp.screens.accessHome = adminApp.screens.members;
adminApp.screens.dataHome = adminApp.screens.export;
