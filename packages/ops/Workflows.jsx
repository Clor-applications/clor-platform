import React, { useState } from 'react';
import { Activity, BellRing, Calculator, CalendarClock, ChevronRight, Coins, Gift, Headset, ListChecks, Monitor, Plug, ReceiptIndianRupee, Search, ShieldCheck, Wallet } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { may } from './kit';

const groups = [
  ['Sales and trials', [
    ['demos', 'Demo requests', 'Review leads and follow-ups.', Monitor],
    ['demoPricing', 'Demo pricing', 'Compare plans and eligible offers.', Calculator],
    ['trials', 'Review trials', 'Check expiry dates and subscriptions.', CalendarClock],
  ]],
  ['Billing and sales', [
    ['pricing', 'Create prices', 'Compare and publish price books.', Coins, 'Review prices'],
    ['offers', 'Create offers', 'Check discounts, dates and limits.', Gift, 'Review offers'],
    ['wallet', 'Manage subscription credits', 'Review balances and adjustments.', Wallet, 'Review subscription credits'],
    ['invoices', 'Manage invoices', 'Check drafts and payments.', ReceiptIndianRupee, 'Review invoices'],
    ['approvals', 'Review approvals', 'Find changes awaiting approval.', ShieldCheck],
  ]],
  ['Support and reliability', [
    ['integrations', 'Plugins and integrations', 'Review service status and setup.', Plug],
    ['alerts', 'Review alerts', 'Find the cause and responsible team.', BellRing],
    ['tickets', 'Manage tickets', 'Find requests awaiting a reply.', Headset, 'Review tickets'],
    ['platform-checks', 'Run platform checks', 'Inspect saved results and failures.', ListChecks, 'Review platform checks'],
    ['health', 'Check background jobs', 'Check automations, late jobs and failed deliveries.', Activity],
  ]],
];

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
  const visible = available.filter(([title]) => !group || group === title).map(([title, items]) => [title,
    items.filter(([path, name, detail, , read]) => [title, path, name, detail, read].join(' ').toLowerCase().includes(search.trim().toLowerCase())),
  ]).filter(([, items]) => items.length);
  const count = visible.reduce((n, [, items]) => n + items.length, 0);
  return <>
    <PageHead title="Workflows" counts={count === 1 ? '1 task' : count + ' tasks'} />
    <div className="ops-task-tools">
      <label><Search size={17} aria-hidden="true" /><input className="ui-input" type="search" aria-label="Search workflows" placeholder="Search tasks, offers, integrations…" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <select className="ui-select" aria-label="Workflow group" value={group} onChange={e => setGroup(e.target.value)}><option value="">All workflows</option>{available.map(([title]) => <option key={title}>{title}</option>)}</select>
    </div>
    {!visible.length && <div className="ws-empty" role="status">No matching workflows. <button className="ws-name-link" onClick={() => { setGroup(''); setSearch(''); }}>Clear filters</button></div>}
    {visible.map(([title, items]) => <Panel title={title} key={title}>
      <div className="ops-workflow-grid">{items.map(([path, label, detail, Icon, read]) => (
        <button type="button" className="ops-workflow-card" key={path} onClick={() => go(path)}>
          <Icon size={19} aria-hidden="true" />
          <span><strong>{!canManage(path) && read ? read : label}</strong><small>{!canManage(path) && path === 'pricing' ? 'Compare published and draft prices.' : detail}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}</div>
    </Panel>)}
  </>;
}
