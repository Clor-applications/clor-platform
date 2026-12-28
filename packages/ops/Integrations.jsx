import React, { useState } from 'react';
import { ArrowUpRight, CreditCard, Mail, Plug, RefreshCw, Smartphone } from 'lucide-react';
import { useConnectionCheck } from '@ui/hooks/useConnectionCheck';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { PLUGINS } from '../shell/registry';
import { opsBrokenConnections, opsEmailSenders, opsPayments, opsSms } from './api';
import { Err, errorWords, APP_NAMES } from './kit';

// Each integration is independent. Keep credentials and personal details out of the overview.
const services = [
  { path: 'payments', label: 'Payments', icon: CreditCard, load: () => opsPayments(),
    hint: 'Check the original payment before asking a client to pay again. For a manual payment, ask Billing to confirm receipt.',
    summary: ({ providers }) => {
      const provider = providers.find(p => p.active);
      if (!provider) return ['No active provider', 'warn'];
      if (provider.code === 'manual') return ['Manual payments', 'off'];
      if (!['LIVE', 'TEST'].includes(provider.mode)) return ['Mode unknown', 'warn'];
      return [provider.name + (provider.mode === 'LIVE' ? ' · Live' : ' · Test mode'), provider.mode === 'LIVE' ? 'ok' : 'warn'];
    } },
  { path: 'textMessages', label: 'SMS sign-in codes', icon: Smartphone, load: () => opsSms(),
    hint: 'Ask whether the code arrived. Never ask for the code itself. If sending is off, check the other sign-in options.',
    summary: ({ sms }) => sms.ready ? ['Ready', 'ok'] : sms.enabled ? ['Setup incomplete', 'warn']
      : sms.enabled === false ? ['Off', 'off'] : ['Status unknown', 'warn'] },
  { path: 'emailAddresses', label: 'Email senders', icon: Mail, load: () => opsEmailSenders(),
    hint: 'Sender settings do not confirm delivery. Check the email log before resending an invitation.',
    summary: ({ senders, sending }) => sending === false ? ['Delivery off', 'warn'] : sending === true
      ? [senders.filter(s => s.set).length + ' of ' + senders.length + ' customised', 'off'] : ['Status unknown', 'warn'] },
  { path: 'connections', label: 'Customer connections', icon: Plug, load: () => opsBrokenConnections(),
    hint: 'Check failed connections, delayed uploads and day-long outages. A recent reader outage may appear only in Offline readers.',
    summary: ({ items, truncated, attendanceAlerts }) => attendanceAlerts?.total
      ? [attendanceAlerts.total + (attendanceAlerts.total === 1 ? ' attendance alert' : ' attendance alerts') + (items.length ? ' · ' + items.length + (truncated ? ' connections shown' : ' to review') : ''), 'warn']
      : truncated ? [items.length + ' shown · Partial list', 'warn']
      : items.length ? [items.length + ' to review', 'warn'] : ['No reported faults in this list', 'ok'] },
  { path: 'connections', label: 'Attendance readers', icon: Plug, params: { view: 'readers-offline' }, load: () => opsBrokenConnections('readers-offline'),
    hint: 'Readers silent for over 30 minutes can delay payroll. Ask the office to check power and internet, then confirm the next punch.',
    summary: ({ total }) => !Number.isSafeInteger(total) || total < 0 ? ['Count unknown', 'warn']
      : total ? [total + ' offline', 'warn'] : ['None reported offline', 'ok'] },
];

async function checkService(item) {
  const [text, tone] = item.summary(await item.load());
  return { text, tone };
}

function Service({ item, go }) {
  const { icon: Icon, label, path, params, hint } = item;
  const { data, error, refresh } = useConnectionCheck(checkService, item);
  return <li className="ops-service">
    <Icon size={19} aria-hidden="true" />
    <strong>{label}</strong>
    {error ? <Err onRetry={refresh}>{errorWords(error, 'check ' + label.toLowerCase())}</Err> :
      data ? <span className={'ws-pill ws-pill--' + data.tone}>{data.text}</span> : <span role="status">Checking…</span>}
    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" aria-label={'Open ' + label} onClick={() => params ? go(path, params) : go(path)}>Open <ArrowUpRight size={14} aria-hidden="true" /></button>
    <p className="ws-card-blurb">{hint}</p>
  </li>;
}

export function Integrations({ go, has }) {
  const [revision, refresh] = useState(0);
  const visible = services.filter(s => has(s.path));
  return <>
    <PageHead crumbs={['Platform']} title="Plugins and integrations"
      actions={visible.length > 0 && <button className="ws-btn ws-btn--quiet" onClick={() => refresh(n => n + 1)}><RefreshCw size={15} aria-hidden="true" /> Refresh status</button>} />
    <Panel title="Connected services">
      {visible.length ? <ul className="ops-services">{visible.map(s => <Service key={revision + s.label} item={s} go={go} />)}</ul>
        : <p className="ws-card-blurb">Your role cannot check these services. Ask a staff member with access to review the affected service.</p>}
      <div className="ops-inline-actions">
        {has('emailLog') && <button className="ws-name-link" onClick={() => go('emailLog', { status: 'FAILED' })}>Failed emails</button>}
        {has('connections') && <button className="ws-name-link" onClick={() => go('connections', { view: 'webhooks-failed' })}>Failed app updates</button>}
        {has('connections') && <button className="ws-name-link" onClick={() => go('connections', { view: 'readers-offline' })}>Offline readers</button>}
        {has('payments') && <button className="ws-name-link" onClick={() => go('payments', { status: 'failed-week' })}>Payment updates to check this week</button>}
        {has('alerts') && <button className="ws-name-link" onClick={() => go('alerts')}>Review alerts</button>}
        {has('health') && <button className="ws-name-link" onClick={() => go('health')}>Background jobs</button>}
      </div>
    </Panel>
    <Panel title="Plugin catalogue">
      <div className="ops-plugin-grid">{PLUGINS.map(p => <article key={p.id}>
        <h3>{p.name}</h3>
        {p.contributes.rail.map(group => <p key={group.app}>{group.app === 'admin' ? 'Admin Centre' : APP_NAMES[group.app]} · {group.items.map(i => i.label).join(', ')}</p>)}
        <p className="ws-card-blurb">Requires {p.requires.map(a => APP_NAMES[a]).join(' or ')}</p>
      </article>)}</div>
    </Panel>
  </>;
}
