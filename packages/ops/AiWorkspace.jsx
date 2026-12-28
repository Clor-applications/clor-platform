import React, { useCallback, useEffect, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { Knowledge } from './Knowledge';
import { Enquiries } from './Enquiries';
import { Assignments } from './Assignments';
import { Monitoring, MonitorNotice } from './Monitoring';
import { CustomerSuccess } from './CustomerSuccess';
import { Communications } from './Communications';
import { OpsAssistants } from './OpsAssistants';
import { opsDraftActivity, opsSetSwitch, opsSwitches } from './api';
import { Err, Loading, when, errorWords } from './kit';

function workspace(result) {
  const setting = result.switches.find(item => item.name === 'aiWorkspace');
  if (!setting) throw new Error('AI Workspace is unavailable on this server.');
  return { support: setting, internal: result.switches.find(item => item.name === 'opsCopilots') };
}

function DraftActivity() {
  const { data: totals, error, loading, refreshing, reload } = useRequest(opsDraftActivity, []);
  return <Panel title="Support drafts today · IST" action={<button type="button" className="ws-btn ws-btn--quiet" disabled={loading || refreshing} onClick={reload}>Refresh</button>}>
    <Err>{error && errorWords(error, 'load draft activity')}</Err>
    {loading && !totals && <Loading />}
    {totals && <dl className="grid gap-3 sm:grid-cols-3">
      {Object.entries({ created: 'Drafts created', used: 'Chosen for editing', discarded: 'Discarded' }).map(([key, label]) =>
        <div key={key}><dt className="ws-item-sub">{label}</dt><dd className="text-xl font-semibold tabular-nums">{totals[key]}</dd></div>)}
    </dl>}
  </Panel>;
}

export function AiWorkspace({ me, go, initial }) {
  const [settings, setSetting] = useState(null);
  const setting = settings?.support;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = me?.role === 'SUPER_ADMIN';
  const [desk, setDesk] = useState('sales');
  const [section, setSection] = useState(initial || 'Assistants');
  const support = owner || me?.role === 'SUPPORT';
  const success = support || me?.role === 'SALES';
  const delegate = owner && settings?.internal?.open;
  const sections = ['Assistants', ...(success && settings?.internal?.open ? ['Enquiries', 'Knowledge'] : []), ...(delegate ? ['Delegate work'] : []), ...(success ? ['Customer success'] : []), ...(support ? ['Communications'] : []), ...(owner ? ['Monitoring'] : [])];
  const active = sections.includes(section) ? section : 'Assistants';
  const load = useCallback(() => {
    setError('');
    opsSwitches().then(result => setSetting(workspace(result))).catch(e => setError(errorWords(e, 'load AI Workspace')));
  }, []);
  useEffect(load, [load]);

  async function toggle() {
    if (!owner || busy || !setting) return;
    setBusy(true);
    setError('');
    try {
      setSetting(workspace(await opsSetSwitch('aiWorkspace', { open: !setting.open })));
    } catch (e) {
      setSetting(null);
      setError(errorWords(e, 'change AI Workspace'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="ws"><div className="ws-inner ws-board">
    <PageHead crumbs={['AI Workspace']} title="My AI team" description="Review daily priorities, follow-ups and support suggestions." />
    {owner && <div className="flex flex-wrap gap-2">
      <button type="button" className="ws-btn ws-btn--primary" onClick={() => go('createAgent')}>Create agent</button>
      <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('agents')}>Manage agents</button>
    </div>}
    <Err onRetry={load}>{error}</Err>
    {!setting && !error && <Loading />}
    {sections.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label="Workspace sections">
      {sections.map(name => <button key={name} type="button" aria-pressed={active === name}
        className={'ws-btn ws-btn--small ' + (active === name ? 'ws-btn--primary' : 'ws-btn--quiet')}
        disabled={busy} onClick={() => setSection(name)}>{owner && name === 'Assistants' ? 'My AI team' : name}</button>)}
    </div>}
    {owner && active === 'Monitoring' && <Monitoring />}
    {owner && active === 'Assistants' && <MonitorNotice open={() => setSection('Monitoring')} />}
    {active === 'Knowledge' && <Knowledge />}
    {active === 'Enquiries' && <Enquiries initial={desk} key={me.role + ':' + me.user?.id} me={me} go={go} />}
    {active === 'Delegate work' && <Assignments key={settings.internal.updatedAt} go={go} expanded />}
    {active === 'Communications' && <Communications owner={owner} onSaved={result => setSetting(workspace(result))} />}
    {active === 'Customer success' && settings && (settings.internal?.open
      ? <CustomerSuccess go={go} />
      : <Panel title="Customer success"><p className="ws-card-blurb">Internal assistants are off. An Ops owner can enable internal assistants in My AI team. Check who is following up before contacting a client.</p>
        <button type="button" className="ops-link" onClick={() => go('customers')}>Review Accounts</button></Panel>)}
    {active === 'Assistants' && <>
    <OpsAssistants me={me} setting={settings?.internal} go={go}
      onEnquiries={kind => { setDesk(kind); setSection('Enquiries'); }} expand={delegate ? () => setSection('Delegate work') : undefined} onSaved={result => setSetting(workspace(result))} />
    {setting && <Panel title="Support reply assistant">
      <div className="grid gap-3">
        <div role="status">
          <span className={setting.open ? 'ws-pill ws-pill--ok' : 'ws-pill'}>{setting.open ? 'On for opted-in companies' : 'Off for all companies'}</span>
          {setting.updatedAt && <span className="ws-item-sub"> · Changed {when(setting.updatedAt)}</span>}
        </div>
        <p className="ws-card-blurb">In Tickets, support staff can review a suggested reply before copying it into the editor. Sending is always a separate step.</p>
        <p className="ws-card-blurb">Record verified consent and set limits in Ops → Customers → Accounts → Overview → Support draft settings. Turning this off blocks new suggestions and invalidates pending previews.</p>
        {owner ? <button type="button" className={'ws-btn justify-self-start ' + (setting.open ? 'ws-btn--danger' : 'ws-btn--primary')}
          disabled={busy} onClick={toggle}>{busy ? 'Saving…' : setting.open ? 'Turn off support drafts' : 'Allow support drafts'}</button>
          : <p className="ws-item-sub">Only an Ops owner can change this setting.</p>}
      </div>
    </Panel>}
    <DraftActivity />
    </>}
  </div></div>;
}
