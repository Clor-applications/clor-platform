import {
  Banknote,
  Bot,
  UserPlus,
  BadgeCheck,
  BarChart3,
  BellRing,
  Boxes,
  Building,
  Building2,
  CalendarClock,
  CalendarOff,
  ClipboardList,
  Coins,
  FileCode,
  FilePen,
  FolderOpen,
  FileSignature,
  FileText,
  Gift,
  Globe,
  HandCoins,
  Headset,
  History,
  House,
  Inbox,
  KeyRound as KeyEmoji,
  Landmark,
  Link2,
  Mail,
  Megaphone,
  MonitorSmartphone,
  Notebook,
  Receipt,
  ScrollText,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Store,
  UserCog,
  Users as UsersIcon,
} from '@ui/components/ui/navEmoji';
import { lazy } from 'react';
import { quoteBack, quoteOrigin } from './trialQuoteRoute';
import { Home } from './Home';

// Keep Overview ready. Load other workspaces only when the operator opens them.
const MyWork = lazy(() => import('./MyWork').then(m => ({ default: m.MyWork })));
const DemoRequestDetail = lazy(() => import('./DemoRequests').then(m => ({ default: m.DemoRequestDetail })));
const DemoRequests = lazy(() => import('./DemoRequests').then(m => ({ default: m.DemoRequests })));
const CreditWallet = lazy(() => import('./CreditWallet').then(m => ({ default: m.CreditWallet })));
const Payments = lazy(() => import('./Payments').then(m => ({ default: m.Payments })));
const InvoicePage = lazy(() => import('./Invoices').then(m => ({ default: m.InvoicePage })));
const Invoices = lazy(() => import('./Invoices').then(m => ({ default: m.Invoices })));
const InvoiceSettings = lazy(() => import('./InvoiceSettings').then(m => ({ default: m.InvoiceSettings })));
const Trials = lazy(() => import('./Trials').then(m => ({ default: m.Trials })));
const Pricing = lazy(() => import('./Pricing').then(m => ({ default: m.Pricing })));
const TaxSettings = lazy(() => import('./Settings').then(m => ({ default: m.Settings })));
const Insights = lazy(() => import('./Insights').then(m => ({ default: m.Insights })));
const SavedReplies = lazy(() => import('./SavedReplies').then(m => ({ default: m.SavedReplies })));
const StatusPage = lazy(() => import('./StatusPage').then(m => ({ default: m.StatusPage })));
const Agents = lazy(() => import('./Agents').then(m => ({ default: m.Agents })));
const AiWorkspace = lazy(() => import('./AiWorkspace').then(m => ({ default: m.AiWorkspace })));
const Switches = lazy(() => import('./Switches').then(m => ({ default: m.Switches })));
const ExploreLinks = lazy(() => import('./Explore').then(m => ({ default: m.ExploreLinks })));
const SampleCompany = lazy(() => import('./Explore').then(m => ({ default: m.SampleCompany })));
const CustomerPage = lazy(() => import('./Customers').then(m => ({ default: m.CustomerPage })));
const Customers = lazy(() => import('./Customers').then(m => ({ default: m.Customers })));
const Staff = lazy(() => import('./Staff').then(m => ({ default: m.Staff })));
const EmailAddresses = lazy(() => import('./Email').then(m => ({ default: m.EmailAddresses })));
const EmailLog = lazy(() => import('./Email').then(m => ({ default: m.EmailLog })));
const EmailTemplates = lazy(() => import('./Email').then(m => ({ default: m.EmailTemplates })));
const TextMessages = lazy(() => import('./TextMessages').then(m => ({ default: m.TextMessages })));
const AppCatalogue = lazy(() => import('./AppCatalogue').then(m => ({ default: m.AppCatalogue })));
const AuditLog = lazy(() => import('./AuditLog').then(m => ({ default: m.AuditLog })));
const Health = lazy(() => import('./Health').then(m => ({ default: m.Health })));
const BrokenConnections = lazy(() => import('./Connections').then(m => ({ default: m.BrokenConnections })));
const NewOpsTicket = lazy(() => import('./Tickets').then(m => ({ default: m.NewOpsTicket })));
const TicketPage = lazy(() => import('./Tickets').then(m => ({ default: m.TicketPage })));
const Tickets = lazy(() => import('./Tickets').then(m => ({ default: m.Tickets })));
const Alerts = lazy(() => import('./Alerts').then(m => ({ default: m.Alerts })));
const Announcements = lazy(() => import('./Announcements').then(m => ({ default: m.Announcements })));
const Proformas = lazy(() => import('./Procurement').then(m => ({ default: m.Proformas })));
const TdsCertificates = lazy(() => import('./Procurement').then(m => ({ default: m.TdsCertificates })));
const VendorDocuments = lazy(() => import('./Procurement').then(m => ({ default: m.VendorDocuments })));
const Breaches = lazy(() => import('./Breaches').then(m => ({ default: m.Breaches })));
const CustomPlans = lazy(() => import('./CustomPlans').then(m => ({ default: m.CustomPlans })));
const Offers = lazy(() => import('./Offers').then(m => ({ default: m.Offers })));
const RenewalWork = lazy(() => import('./RenewalWork').then(m => ({ default: m.RenewalWork })));
const Subscriptions = lazy(() => import('./Deals').then(m => ({ default: m.Subscriptions })));
const Approvals = lazy(() => import('./Approvals').then(m => ({ default: m.Approvals })));
const AccessRequests = lazy(() => import('./AccessRequests').then(m => ({ default: m.AccessRequests })));
const Denials = lazy(() => import('./Lists').then(m => ({ default: m.Denials })));
const FeatureSwitches = lazy(() => import('./Lists').then(m => ({ default: m.FeatureSwitches })));
const Organisations = lazy(() => import('./Lists').then(m => ({ default: m.Organisations })));
const Users = lazy(() => import('./Lists').then(m => ({ default: m.Users })));
const PlatformChecks = lazy(() => import('./PlatformChecks').then(m => ({ default: m.PlatformChecks })));
const Integrations = lazy(() => import('./Integrations').then(m => ({ default: m.Integrations })));
const DemoPricing = lazy(() => import('./DemoPricing').then(m => ({ default: m.DemoPricing })));
const Workflows = lazy(() => import('./Workflows').then(m => ({ default: m.Workflows })));

/* ------------------------------------------------------------- navigation */
/* The Ops icon provider supplies Books artwork for destinations. */
const NI = {
  overview: House,
  insights: BarChart3,
  savedReplies: Notebook,
  status: Globe,
  forms: ClipboardList,
  accounts: Building2,
  orgs: Building,
  users: UsersIcon,
  denials: CalendarOff,
  switches: SlidersHorizontal,
  subscriptions: Receipt,
  tickets: Headset,
  trials: CalendarClock,
  demos: MonitorSmartphone,
  links: Link2,
  jobs: RefreshCw,
  connections: Link2,
  alerts: BellRing,
  pricing: Coins,
  customPlans: FilePen,
  offers: Gift,
  invoices: FileText,
  proformas: ScrollText,
  tds: Receipt,
  vendorDocs: FolderOpen,
  breaches: ShieldAlert,
  payments: Banknote,
  tax: Landmark,
  invoicing: FileSignature,
  catalogue: Boxes,
  sample: Store,
  announcements: Megaphone,
  emailAddresses: Mail,
  emailTemplates: FileCode,
  emailLog: Inbox,
  textMessages: Smartphone,
  audit: History,
  access: KeyEmoji,
  approvals: BadgeCheck,
  staff: UserCog,
  trust: ShieldCheck,
  platform: Settings,
  setup: HandCoins,
};

/*
 * Each rail section has its own icon and label. A section opens its first
 * page and stays lit while you are on any of its pages; the panel beside it
 * lists that section's pages only, so the menu is one screen, not a scroll of
 * thirty-odd. On a phone there is no rail, and the sheet lists every page.
 */
export const RAIL = [
  ['overview', 'Overview', NI.overview],
  ['customers', 'Customers and sales', NI.users, 'Customers'],
  ['ai', 'AI', Bot],
  ['platform', 'Platform', NI.platform],
  ['trust', 'Trust', NI.trust],
  ['setup', 'Billing and setup', NI.setup, 'Billing'],
];

/*
 * The menu, in groups. A screen is listed only when this console has it
 * (SCREENS below). Keys are the addresses (#/customers), kept from before the
 * R&D names so old links still open: Accounts is #/customers, Jobs & workers
 * is #/health, Staff audit log is #/audit.
 */
export const NAV = [
  { rail: 'overview', items: [['home', 'Overview', NI.overview], ['my-work', 'My work', ClipboardList], ['workflows', 'Workflows', NI.jobs], ['insights', 'Insights', NI.insights]] },
  {
    label: 'Customers',
    rail: 'customers',
    items: [
      ['customers', 'Accounts', NI.accounts],
      ['orgs', 'Companies', NI.orgs],
      ['users', 'Users', NI.users],
      ['subscriptions', 'Subscriptions', NI.subscriptions],
      ['renewals', 'Renewals', NI.trials],
      ['tickets', 'Tickets', NI.tickets],
      ['savedReplies', 'Saved replies', NI.savedReplies],
    ],
  },
  {
    label: 'Sales',
    rail: 'customers',
    items: [
      ['trials', 'Trials', NI.trials],
      ['demos', 'Demo requests', NI.demos],
      ['demoPricing', 'Demo pricing', NI.pricing],
      ['links', 'Explore links', NI.links],
    ],
  },
  {
    label: 'AI',
    rail: 'ai',
    items: [
      ['aiWorkspace', 'My AI team', Bot],
      ['agents', 'Agents', UsersIcon, 'SUPER_ADMIN'],
      ['createAgent', 'Create agent', UserPlus, 'SUPER_ADMIN'],
    ],
  },
  {
    label: 'Platform',
    rail: 'platform',
    items: [
      ['platform-checks', 'Platform checks', NI.jobs],
      ['health', 'Background jobs', NI.jobs],
      ['integrations', 'Plugins and integrations', NI.catalogue],
      ['connections', 'Broken connections', NI.connections],
      ['denials', 'Access refused', NI.denials],
      ['switches', 'Feature switches', NI.switches],
      ['alerts', 'Alerts', NI.alerts],
      ['status', 'Status page', NI.status],
    ],
  },
  {
    label: 'Messages',
    rail: 'platform',
    items: [
      ['announcements', 'Announcements', NI.announcements],
      ['emailAddresses', 'Email addresses', NI.emailAddresses],
      ['emailTemplates', 'Email templates', NI.emailTemplates],
      ['emailLog', 'Email log', NI.emailLog],
      ['textMessages', 'Text messages', NI.textMessages],
    ],
  },
  {
    label: 'Trust',
    rail: 'trust',
    items: [
      ['audit', 'Staff audit log', NI.audit],
      ['access', 'Access requests', NI.access],
      ['approvals', 'Approvals', NI.approvals],
      ['breaches', 'Data breaches', NI.breaches],
      ['staff', 'Staff and roles', NI.staff, 'SUPER_ADMIN'],
    ],
  },
  {
    label: 'Billing',
    rail: 'setup',
    items: [
      ['pricing', 'Pricing', NI.pricing],
      ['customPlans', 'Custom plans', NI.customPlans],
      ['offers', 'Offers', NI.offers],
      ['invoices', 'Invoices', NI.invoices],
      ['proformas', 'Proformas', NI.proformas],
      ['tds', 'TDS certificates', NI.tds],
      ['vendorDocs', 'Vendor documents', NI.vendorDocs],
      ['payments', 'Payments', NI.payments],
      ['wallet', 'Subscription credits', NI.pricing],
      ['tax', 'Tax', NI.tax],
      ['invoicing', 'Invoice settings', NI.invoicing],
    ],
  },
  {
    label: 'Product',
    rail: 'setup',
    items: [
      ['catalogue', 'App catalogue', NI.catalogue],
      ['sample', 'Sample company', NI.sample],
      ['forms', 'Forms on clor.in', NI.forms],
    ],
  },
];

/**
 * Every screen the console has, by its menu key. `route` is the address
 * (#/page/id/tab?filters); `go(page, params, id, tab)` moves to another.
 */
function workReturn(route, go, fallback) {
  const { from, account, via } = route.params;
  if (from === 'home') return { backLabel: 'Overview', back: () => go('home') };
  if (from === 'my-work') return { backLabel: 'My work', back: () => go('my-work') };
  if (from === 'account' && account) return { backLabel: 'Customer account', back: () => go('customers', via === 'my-work' ? { from: via } : {}, account) };
  return { back: fallback };
}

export const SCREENS = {
  'my-work': ({ go, me, views }) => <MyWork go={go} me={me} views={views} />,
  workflows: ({ go, has, me }) => <Workflows go={go} has={has} me={me} />,
  integrations: ({ go, has }) => <Integrations go={go} has={has} />,
  demoPricing: ({ go, route, me }) => <DemoPricing role={me.role} key={JSON.stringify(route.params)} go={go} initial={route.params} />,
  home: ({ go, has, me }) => <Home go={go} has={has} me={me} />,
  customers: ({ route, go, me, views }) =>
    route.id ? (
      <CustomerPage key={route.id}
        id={route.id}
        tab={route.tab || 'overview'}
        role={me.role}
        {...quoteBack(route.params, go, workReturn(route, go, () => go('customers', route.params)))}
        work={<MyWork accountId={route.id} go={go} me={me} views={views} fromWork={route.params.from === 'my-work'} />}
        setTab={(tab) => go('customers', route.params, route.id, tab, true)}
        openDemo={(id) => go('demos', route.tab === 'subscription' ? { from: 'subscription', account: route.id } : {}, id)}
        openLink={(l) => go(l.page, {}, l.id || '')}
        openDenials={(account) => go('denials', { account })}
        openOrgs={(account) => go('orgs', { account })}
      />
    ) : (
      <Customers views={views} key={`${route.params.status || 'all'}|${route.params.tag || ''}`} initialStatus={route.params.status || 'all'} initialTag={route.params.tag || ''} openCustomer={(id) => go('customers', route.params, id)} />
    ),
  demos: ({ route, go, me }) =>
    route.id ? (
      <DemoRequestDetail key={route.id} id={route.id} role={me.role}
        {...quoteBack(route.params, go, workReturn(route, go, () => go('demos', route.params)))}
        quote={(params) => go('demoPricing', { ...params, ...quoteOrigin(route.params) })}
        openAccount={(id) => go('customers', {}, id)} />
    ) : (
      <DemoRequests role={me.role} initial={route.params} onFilters={(params) => go('demos', params, '', '', true)}
        openRequest={(id) => go('demos', route.params, id)} />
    ),
  /* `ending`: Overview's "See all" opens the trials ending within that many days, not the whole list. */
  trials: ({ route, go, me, views }) => {
    const origin = quoteOrigin({ ...route.params, from: 'trials' });
    return <Trials views={views} go={go} key={origin.activity || origin.ending || 'all'} role={me.role}
      ending={origin.ending} activity={origin.activity}
      openAccount={(id) => go('customers', origin, id)}
      openSubscription={(id) => go('customers', origin, id, 'subscription')} />;
  },
  links: ({ go, me }) => <ExploreLinks role={me.role} openRequest={(id) => go('demos', {}, id)} />,
  pricing: ({ me }) => <Pricing role={me.role} />,
  customPlans: ({ go, me }) => <CustomPlans role={me.role} openCustomer={(id) => go('customers', {}, id)} />,
  offers: ({ me, go }) => <Offers role={me.role} quote={(offer) => go('demoPricing', { offer })} />,
  renewals: ({ go, me }) => <RenewalWork role={me.role} openCustomer={id => go('customers', {}, id, 'subscription')} openInvoice={id => go('invoices', {}, id)} />,
  subscriptions: ({ go, route, views }) => <Subscriptions openRenewals={() => go('renewals')} views={views} key={route.params.status || 'active'} initialStatus={route.params.status} openCustomer={(id) => go('customers', {}, id, 'subscription')} />,
  /* Lists across every account (R&D OPS-05, 06, 08, 09): read-only; changes stay on the account's own page. */
  orgs: ({ route, go }) => <Organisations account={route.params.account || ''} openAccount={(id) => go('customers', {}, id)} clearAccount={() => go('orgs', {}, '', '', true)} />,
  users: ({ go }) => <Users openAccount={(id) => go('customers', {}, id, 'users')} />,
  denials: ({ route, go }) => <Denials account={route.params.account || ''} openAccount={(id) => go('customers', {}, id)} clearAccount={() => go('denials', {}, '', '', true)} />,
  switches: ({ go }) => <FeatureSwitches openAccount={(id) => go('customers', {}, id, 'limits')} />,
  approvals: ({ route, go, views }) => <Approvals key={route.id || 'list'} id={route.id} {...workReturn(route, go, () => go('approvals'))} views={views} openCustomer={(id) => go('customers', {}, id, 'subscription')} />,
  /* Payments holds the gateways too (keys, test and live) on its Providers tab, so the menu has no Gateways entry of its own. */
  wallet: ({ route, go, me }) => <CreditWallet key={route.id} me={me} go={go} accountId={route.id} />,
  payments: ({ go, me, route, views }) => <Payments openInvoice={id => go('invoices', {}, id)} key={route.params.status || 'providers'} views={views} initialStatus={route.params.status} role={me.role} openCustomer={(id) => go('customers', {}, id)} />,
  tax: ({ me }) => <TaxSettings role={me.role} />,
  invoices: ({ route, go, me }) =>
    route.id ? (
      <InvoicePage openReviews={() => go('payments', { status: 'REVIEW' })} key={route.id} id={route.id} role={me.role} {...workReturn(route, go, () => go('invoices'))} openCustomer={(id) => go('customers', {}, id)} />
    ) : (
      <Invoices key={route.params.status || 'all'} role={me.role} initialStatus={route.params.status || 'all'} openInvoice={(id) => go('invoices', {}, id)} />
    ),
  proformas: ({ go, me }) => <Proformas role={me.role} openInvoice={(id) => go('invoices', {}, id)} />,
  tds: ({ go, me }) => <TdsCertificates role={me.role} openInvoice={(id) => go('invoices', {}, id)} />,
  vendorDocs: ({ me }) => <VendorDocuments role={me.role} />,
  breaches: ({ go, me }) => <Breaches me={me} openCustomer={(id) => go('customers', {}, id)} />,
  invoicing: ({ go, me }) => <InvoiceSettings role={me.role} openTax={() => go('tax')} openPayments={() => go('payments')} openTemplates={() => go('emailTemplates')} />,
  catalogue: ({ me }) => <AppCatalogue role={me.role} />,
  sample: ({ go, me }) => <SampleCompany role={me.role} openLinks={() => go('links')} />,
  emailAddresses: ({ me }) => <EmailAddresses role={me.role} />,
  emailTemplates: ({ me }) => <EmailTemplates role={me.role} />,
  emailLog: ({ route, go, me, views }) => <EmailLog views={views} key={route.params.status || 'all'} role={me.role} initialStatus={route.params.status || 'all'} openCustomer={(id) => go('customers', {}, id)} />,
  textMessages: ({ me }) => <TextMessages role={me.role} />,
  staff: ({ me, go, views }) => <Staff me={me} go={go} onHandover={() => {
    views.set('my-work', { entry: 'queue', view: { view: 'handover', kind: 'all', page: 0, q: '' } });
    go('my-work');
  }} />,
  tickets: ({ route, go, me, views }) =>
    route.id === 'new' && ['SUPER_ADMIN', 'SUPPORT'].includes(me.role) ? (
      <NewOpsTicket key={route.params.account || 'choose'} accountId={route.params.account} go={go} />
    ) : route.id && route.id !== 'new' ? (
      <TicketPage key={route.id} id={route.id} me={me} {...workReturn(route, go, () => go('tickets', route.params))} openCustomer={(id) => go('customers', {}, id)} openTicket={(id) => go('tickets', {}, id)} lookUp={(request) => go('health', { request })} />
    ) : (
      <Tickets views={views} key={route.params.status || 'active'} me={me} initialStatus={route.params.status || 'active'} newTicket={() => go('tickets', {}, 'new')} openTicket={(id) => go('tickets', route.params, id)} />
    ),
  alerts: ({ go, me, views, route }) => <Alerts showChecks={route.params.section === 'automations'} go={go} me={me} views={views} />,
  announcements: ({ me }) => <Announcements me={me} />,
  insights: ({ views, go }) => <Insights views={views} go={go} />,
  savedReplies: ({ me }) => <SavedReplies me={me} />,
  status: ({ me, go }) => <StatusPage me={me} openCustomer={(id) => go('customers', {}, id)} />,
  aiWorkspace: ({ me, go, route }) => <AiWorkspace key={route.params.section} me={me} go={go} initial={route.params.section} />,
  agents: ({ route, go, me }) => <Agents me={me} key={route.id + '/' + route.tab} id={route.id} editing={route.tab === 'edit'} go={go} />,
  createAgent: ({ go }) => <Agents create go={go} />,
  forms: ({ me }) => <Switches me={me} />,
  connections: ({ go, route }) => <BrokenConnections key={route.params.view || 'all'} readers={route.params.view === 'readers-offline'} go={go} openCustomer={(id) => go('customers', {}, id, 'connections')} />,
  'platform-checks': ({ me }) => <PlatformChecks me={me} />,
  health: ({ route, go, me }) => <Health role={me.role} key={route.params.request || ''} go={go} request={route.params.request || ''} />,
  audit: ({ go, route, views }) => <AuditLog views={views} key={route.params.operator || 'all'} initialOperator={route.params.operator} openCustomer={(id) => go('customers', {}, id)} />,
  access: ({ go }) => <AccessRequests openCustomer={(id) => go('customers', {}, id, 'access')} />,
};

/* The address is the place: #/customers/<id>/users. Back and reload keep it. */
export function parseRoute(hash) {
  const [path, query = ''] = String(hash || '').replace(/^#\/?/, '').split('?');
  let parts;
  try { parts = path.split('/').map(decodeURIComponent); }
  catch { return { page: 'home', id: '', tab: '', params: {} }; }
  const [page, id, tab] = parts;
  return { page: page || 'home', id: id || '', tab: tab || '', params: Object.fromEntries(new URLSearchParams(query)) };
}
export function routeHash({ page, id, tab, params }) {
  const qs = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v)).toString();
  return `#/${[page, id, tab].filter(Boolean).map(encodeURIComponent).join('/')}${qs ? `?${qs}` : ''}`;
}
