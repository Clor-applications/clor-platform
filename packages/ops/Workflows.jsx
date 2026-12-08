import React from 'react';
import { Activity, BellRing, Coins, Gift, Headset, ListChecks, ReceiptIndianRupee, Wallet } from 'lucide-react';

import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';

const groups = [
  ['Support and reliability', [
    ['alerts', 'Review alerts', 'See the problem, the team responsible, and where to investigate.', BellRing],
    ['tickets', 'Manage tickets', 'Assign requests, reply to customers, and track what is still waiting.', Headset],
    ['platform-checks', 'Run platform checks', 'Save a diagnostic run and open the same result in Console.', ListChecks],
    ['health', 'Check background jobs', 'Find late jobs and recent delivery failures.', Activity],
  ]],
  ['Billing and sales', [
    ['pricing', 'Create prices', 'Draft a price book, compare changes, and publish the approved version.', Coins],
    ['offers', 'Create offers', 'Set the offer amount, dates, and redemption limits.', Gift],
    ['wallet', 'Manage subscription credits', 'Review customer credit balances and the record of each adjustment.', Wallet],
    ['invoices', 'Manage invoices', 'Prepare drafts, issue subscription invoices, and review payment status.', ReceiptIndianRupee],
  ]],
];

export function Workflows({ go, has }) {
  return <>
    <PageHead title="Workflows" description="Start an Ops task and see where to follow it through." />
    {groups.map(([title, items]) => {
      const available = items.filter(([path]) => has(path));
      return available.length ? <Panel title={title} key={title}>
        <div className="ops-workflow-grid">
          {available.map(([path, label, detail, Icon]) => (
            <button type="button" className="ops-workflow-card" key={path} onClick={() => go(path)}>
              <Icon size={20} aria-hidden="true" />
              <span><strong>{label}</strong><small>{detail}</small></span>
            </button>
          ))}
        </div>
      </Panel> : null;
    })}
  </>;
}
