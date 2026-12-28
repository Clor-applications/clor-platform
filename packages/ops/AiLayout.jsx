import React from 'react';
import { Activity, Bot, Headset, Plus, TrendingUp, Wallet } from 'lucide-react';
import { PageHead } from '../../apps/admin/src/screens/wsKit';

const roles = { sales: TrendingUp, support: Headset, finance: Wallet, operations: Activity };

export function AgentIcon({ id }) {
  const Icon = Object.hasOwn(roles, id) ? roles[id] : Bot;
  return <span aria-hidden="true" className="ai-icon" data-role={id}><Icon size={22} /></span>;
}

export function AiHeader({ title, description, children, create }) {
  return <PageHead crumbs={['AI']} title={title} description={description}
    actions={children || create ? <>
      {children}
      {create && <button type="button" className="ws-btn ws-btn--primary" onClick={create}>
        <Plus size={16} aria-hidden="true" />Create agent
      </button>}
    </> : null} />;
}
