import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CreditCard, Mail, Plug, RefreshCw, Smartphone } from 'lucide-react';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { PLUGINS } from '../shell/registry';
import { opsBrokenConnections, opsEmailSenders, opsPayments, opsSms } from './api';
import { Err, errorWords, APP_NAMES } from './kit';

// Each integration is independent. Keep credentials and personal details out of the overview.
const services = [
  { path: 'payments', label: 'Payments', icon: CreditCard, load: () => opsPayments(), summary: ({ providers }) => {
    const provider = providers.find(p => p.active);
    if (!provider) return ['No active provider', 'warn'];
    if (provider.code === 'manual') return ['Manual payments', 'off'];
    return [provider.name + (provider.mode === 'LIVE' ? ' · Live' : ' · Test mode'), provider.mode === 'LIVE' ? 'ok' : 'warn'];
  } },
  { path: 'textMessages', label: 'SMS sign-in codes', icon: Smartphone, load: () => opsSms(),
    summary: ({ sms }) => sms.ready ? ['Ready', 'ok'] : sms.enabled ? ['Setup incomplete', 'warn'] : ['Off', 'off'] },
  { path: 'emailAddresses', label: 'Email senders', icon: Mail, load: () => opsEmailSenders(),
    summary: ({ senders, sending }) => !sending ? ['Delivery off', 'warn'] : [senders.filter(s => s.set).length + ' of ' + senders.length + ' customised', 'off'] },
  { path: 'connections', label: 'Customer connections', icon: Plug, load: () => opsBrokenConnections(),
    summary: ({ items }) => items.length ? [items.length + ' to review', 'warn'] : ['No reported faults', 'ok'] },
];

function Service({ item, go }) {
  const [result, setResult] = useState(null);
  const [attempt, retry] = useState(0);
  const { icon: Icon, label, path, load, summary } = item;
  useEffect(() => {
    let live = true;
    load().then(summary).then(([text, tone]) => { if (live) setResult({ text, tone }); })
      .catch(e => { if (live) setResult({ error: errorWords(e, 'check ' + label.toLowerCase()) }); });
    return () => { live = false; };
  }, [attempt, load, summary, label]);
  return <li className="ops-service">
    <Icon size={19} aria-hidden="true" />
    <strong>{label}</strong>
    {!result ? <span role="status">Checking…</span> : result.error ?
      <Err onRetry={() => { setResult(null); retry(n => n + 1); }}>{result.error}</Err> :
      <span className={'ws-pill ws-pill--' + result.tone}>{result.text}</span>}
    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" aria-label={'Open ' + label} onClick={() => go(path)}>Open <ArrowUpRight size={14} aria-hidden="true" /></button>
  </li>;
}

export function Integrations({ go, has }) {
  const [revision, refresh] = useState(0);
  return <>
    <PageHead crumbs={['Platform']} title="Plugins and integrations"
      actions={<button className="ws-btn ws-btn--quiet" onClick={() => refresh(n => n + 1)}><RefreshCw size={15} aria-hidden="true" /> Refresh status</button>} />
    <Panel title="Connected services">
      <ul className="ops-services">{services.filter(s => has(s.path)).map(s => <Service key={revision + s.path} item={s} go={go} />)}</ul>
      <div className="ops-inline-actions">
        {has('emailLog') && <button className="ws-name-link" onClick={() => go('emailLog', { status: 'FAILED' })}>Failed emails</button>}
        {has('connections') && <button className="ws-name-link" onClick={() => go('connections', { view: 'readers-offline' })}>Offline readers</button>}
        {has('payments') && <button className="ws-name-link" onClick={() => go('payments', { status: 'failed-week' })}>Failed payments this week</button>}
        {has('alerts') && <button className="ws-name-link" onClick={() => go('alerts')}>Review alerts</button>}
        {has('health') && <button className="ws-name-link" onClick={() => go('health')}>Background jobs</button>}
      </div>
    </Panel>
    <Panel title="Plugin catalogue">
      <p className="ws-card-blurb">Access depends on each company’s subscription and staff permissions.</p>
      <div className="ops-plugin-grid">{PLUGINS.map(p => <article key={p.id}>
        <h3>{p.name}</h3>
        {p.contributes.rail.map(group => <p key={group.app}>{group.app === 'admin' ? 'Admin Centre' : APP_NAMES[group.app]} · {group.items.map(i => i.label).join(', ')}</p>)}
        <p className="ws-card-blurb">Requires {p.requires.map(a => APP_NAMES[a]).join(' or ')}</p>
      </article>)}</div>
    </Panel>
  </>;
}
