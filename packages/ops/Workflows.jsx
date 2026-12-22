import React, { useState } from 'react';
import { Activity, BarChart3, BellRing, BookUser, CalendarCheck, CircleDollarSign, Clock3, Mail, RefreshCw, Settings2, Unplug, Users, Calculator, CalendarClock, ChevronRight, Coins, Gift, Headset, ListChecks, Monitor, Plug, ReceiptIndianRupee, Search, ShieldCheck, Wallet } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { may } from './kit';

const groups = [
  ['Daily work', [
    ['my-work', 'My work', 'Find overdue calls, assigned tasks and handovers.', CalendarCheck],
    ['customers', 'Find an account', 'Check the client’s plan, access and setup.', BookUser],
    ['insights', 'Review reports', 'Check sign-ups, collections and cancellations. Download a CSV.', BarChart3],
  ]],
  ['Sales and trials', [
    ['demos', 'Demo requests', 'Check new leads, booked demos, saved quotes and callbacks.', Monitor],
    ['demoPricing', 'Demo pricing', 'Compare plans and eligible offers.', Calculator],
    ['trials', 'Review trials', 'Check expiry dates and subscriptions.', CalendarClock],
  ]],
  ['Billing and sales', [
    ['subscriptions', 'Check subscriptions', 'Find the current plan and subscription status.', Users],
    ['renewals', 'Follow up on renewals', 'Check upcoming renewals and reminders.', Clock3],
    ['payments', 'Review payments', 'Check payment status before asking a client to pay again.', CircleDollarSign],
    ['pricing', 'Create prices', 'Compare and publish price books.', Coins, 'Review prices'],
    ['offers', 'Create offers', 'Check discounts, dates and limits.', Gift, 'Review offers'],
    ['wallet', 'Manage subscription credits', 'Review balances and adjustments.', Wallet, 'Review subscription credits'],
    ['invoices', 'Manage invoices', 'Check drafts and payments.', ReceiptIndianRupee, 'Review invoices'],
    ['approvals', 'Review approvals', 'Find changes awaiting approval.', ShieldCheck],
  ]],
  ['Support and reliability', [
    ['alerts', 'Staff automations', 'Check alerts for unanswered enquiries and delayed attendance. Only Ops owners can change these rules.', Settings2, null, { section: 'automations' }],
    ['connections', 'Check broken connections', 'Find reader or sync problems before retrying.', Unplug],
    ['emailLog', 'Track an email', 'Check delivery history before sending another message.', Mail],
    ['access', 'Check access requests', 'Review client permission for staff to help inside a company.', RefreshCw],
    ['integrations', 'Plugins and integrations', 'Review service status and setup.', Plug],
    ['alerts', 'Review alerts', 'Find the cause and responsible team.', BellRing],
    ['tickets', 'Manage tickets', 'Find requests awaiting a reply.', Headset, 'Review tickets'],
    ['platform-checks', 'Run platform checks', 'Inspect saved results and failures.', ListChecks, 'Review platform checks'],
    ['health', 'Check background jobs', 'Find late jobs and failed deliveries.', Activity],
  ]],
];

const terms = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const description = (path, detail, canManage) =>
  path === 'pricing' && !canManage ? 'Compare published and draft prices.' : detail;
const keywords = {
  'my-work': 'today queue follow up owner reassignment',
  customers: 'customer onboarding account company',
  demos: 'sales follow up appointment quotation',
  insights: 'export revenue analytics',
  connections: 'offline device integration',
  emailLog: 'mail bounce failed',
  automations: 'automatic rules first contact due leads late attendance sync',
};

export function Workflows({ go, has, me }) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const canManage = path => {
    if (!me) return false;
    if (path === 'tickets') return may(me.role, 'SUPPORT');
    if (path === 'platform-checks') return me.role !== 'READ_ONLY';
    return may(me.role, 'BILLING');
  };
  const available = groups.map(([title, items]) => [title, items.filter(([path]) => has(path))]).filter(([, items]) => items.length);
  const words = terms(search);
  const visible = available.filter(([title]) => !group || group === title).map(([title, items]) => [title,
    items.filter(([path, name, detail, , read, params]) => {
      const label = !canManage(path) && read ? read : name;
      const haystack = terms([title, label, description(path, detail, canManage(path)), keywords[params?.section || path]].join(' '));
      return words.every(word => haystack.some(term => term.startsWith(word)));
    }),
  ]).filter(([, items]) => items.length);
  const count = visible.reduce((n, [, items]) => n + items.length, 0);
  return <>
    <PageHead title="Workflows" counts={count === 1 ? '1 task' : count + ' tasks'} />
    <div className="ops-task-tools ops-workflow-tools">
      <label><Search size={17} aria-hidden="true" /><input className="ui-input" type="search" aria-label="Search workflows" placeholder="Search tasks, rules, reports…" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <select className="ui-select" aria-label="Workflow group" value={group} onChange={e => setGroup(e.target.value)}><option value="">All workflows</option>{available.map(([title]) => <option key={title}>{title}</option>)}</select>
    </div>
    {!available.length ? <div className="ws-empty" role="status">No workflows are available for your role. Ask an Ops owner to check your access.</div> : !visible.length && <div className="ws-empty" role="status">No matching workflows. <button className="ws-name-link" onClick={() => { setGroup(''); setSearch(''); }}>Clear filters</button></div>}
    {visible.map(([title, items]) => <Panel title={title} key={title}>
      <div className="ops-workflow-grid">{items.map(([path, label, detail, Icon, read, params]) => (
        <button type="button" className="ops-workflow-card" key={params?.section || path} onClick={() => params ? go(path, params) : go(path)}>
          <Icon size={19} aria-hidden="true" />
          <span><strong>{!canManage(path) && read ? read : label}</strong><small>{description(path, detail, canManage(path))}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}</div>
    </Panel>)}
  </>;
}
