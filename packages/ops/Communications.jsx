import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { confirmDialog } from '@ui/components/ui/notify';
import { opsChannelStatus, opsInbox, opsMessage, opsSetSwitch } from './api';
import { Err, Loading, errorWords, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';

function Inbox() {
  const { data, loading, refreshing, reload, error } = useRequest(opsInbox, []);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function change(id, action) {
    if (busy) return;
    if (action === 'handle' && !await confirmDialog({ title: 'Mark this message handled?', message: 'This removes its text from the inbox. No reply will be sent.', confirmLabel: 'Mark handled' })) return;
    setBusy(true);
    setProblem('');
    setActive(null);
    try {
      const result = await opsMessage(id, action);
      if (action === 'read') setActive({ id, text: result.text });
      else reload();
    } catch (e) {
      setProblem(errorWords(e, 'open or update the message'));
    } finally { setBusy(false); }
  }
  return <Panel title="WhatsApp inbox" action={<button type="button" className={quiet} disabled={busy || refreshing} onClick={() => { setActive(null); reload(); }}>Refresh inbox</button>}>
    <div className="grid gap-3">
      <p className="ws-item-sub">Incoming text only · Oldest 30 shown · Contact details are partially masked. Opening a message is logged.</p>
      {loading && <Loading />}
      <Err>{problem || (error && errorWords(error, 'load the inbox'))}</Err>
      {!error && data?.length === 0 && <p>No unhandled messages.</p>}
      {!error && data?.map(row => <div key={row.id} className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong>Ending in {row.senderHint}</strong><span className="ws-item-sub">{when(row.receivedAt)}</span>
          <button type="button" className={quiet} disabled={busy || refreshing} onClick={() => active?.id === row.id ? setActive(null) : change(row.id, 'read')}>
            {active?.id === row.id ? 'Hide' : 'Read message'}
          </button>
        </div>
        {active?.id === row.id && <>
          <p className="whitespace-pre-wrap break-words">{active.text}</p>
          <button type="button" disabled={busy} className={quiet + ' justify-self-start'} onClick={() => change(row.id, 'handle')}>Mark handled</button>
        </>}
      </div>)}
    </div>
  </Panel>;
}

export function Communications({ owner, onSaved }) {
  const { data, loading, error, reload, refreshing } = useRequest(opsChannelStatus, []);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  async function toggle(key, open) {
    if (!owner || saving) return;
    setSaving(true);
    setProblem('');
    try {
      onSaved(await opsSetSwitch(key, { open }));
      reload();
    } catch (e) { setProblem(errorWords(e, 'change the channel')); }
    finally { setSaving(false); }
  }
  if (loading) return <Loading />;
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load communication settings')}</Err>;
  if (!data) return null;
  return <>
    <Panel title="Support channels">
      <div className="grid gap-3">
        <Err>{problem}</Err>
        {[
          ['opsCalls', 'Calls Replay', data.calls, 'Open a company ticket to attach a consented recording, replay it or remove it.'],
          ['opsWhatsApp', 'WhatsApp', data.whatsapp, data.configured ? 'Webhook credentials configured. Verify delivery before relying on the inbox.' : 'Configure the CLOR phone number ID, app secret and verification token on the server.'],
        ].map(([key, label, open, hint]) => <div className="grid gap-1" key={key}>
          <div className="flex flex-wrap items-center gap-2">
            <strong>{label}</strong><span className="ws-pill">{open ? 'On' : 'Off'}</span>
            {owner && <button type="button" className={quiet}
              disabled={saving || refreshing || (key === 'opsWhatsApp' && !open && !data.configured)}
              onClick={() => toggle(key, !open)}>{open ? 'Pause' : 'Enable'} {label}</button>}
          </div>
          <p className="ws-card-blurb">{hint}</p>
        </div>)}
        <p className="ws-item-sub">Recordings and messages expire after 30 days. Only Ops owners can switch channels on or off.</p>
      </div>
    </Panel>
    {data.whatsapp && !refreshing && !saving && <Inbox />}
  </>;
}
