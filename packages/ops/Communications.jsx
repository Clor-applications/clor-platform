import React, { useState } from 'react';
import { findArticle, guides } from '../platform/clorKnowledge';
import useRequest from '@ui/components/ui/useRequest';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { confirmDialog } from '@ui/components/ui/notify';
import { opsChannelStatus, opsInbox, opsMessage, opsSetSwitch } from './api';
import { Err, Loading, errorWords, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';

const outcomes = {
  ACCEPTED: 'WhatsApp accepted this reply. Delivery is unverified.',
  REJECTED: 'WhatsApp rejected this reply. Check the provider account.',
  UNCONFIRMED: 'Send unconfirmed. Check WhatsApp before following up. No automatic retry.',
  CANCELLED: 'Reply cancelled because the channel paused or the reply window closed.',
};

export function WhatsAppDesk() {
  const { data, error, reload } = useRequest(opsChannelStatus, []);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'check WhatsApp')}</Err>;
  if (!data) return <Loading />;
  if (!data.whatsapp) return <p>WhatsApp is off. Check the connection under Communications.</p>;
  return <Inbox channel={data} />;
}

// Only reviewed public material can populate this editable draft. The
// incoming message stays in this browser during matching.
function ReplySuggestion({ text, insert, busy }) {
  if (/\b(?:stop|unsubscribe|opt out|remove me|do not contact|don['’]?t contact)\b/i.test(text)) return null;
  const article = findArticle(text);
  if (!article) return null;
  const question = guides[article.title]?.[0];
  const draft = [article.text, 'https://clor.in' + article.path, question].filter(Boolean).join('\n\n');
  return <div className="grid gap-1">
    <p className="ws-item-sub">Suggested topic · {article.title}</p>
    <button type="button" disabled={busy} className={quiet + ' justify-self-start'} onClick={() => insert(draft)}>
      Use public answer
    </button>
  </div>;
}

function WhatsAppActivity({ channel }) {
  const [current, setCurrent] = useState(channel);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function check() {
    setChecking(true);
    setFailed(false);
    try { setCurrent(await opsChannelStatus()); }
    catch { setFailed(true); }
    finally { setChecking(false); }
  }
  return <div className="flex items-center flex-wrap gap-2">
    <p className="ws-item-sub" role="status">
      {checking ? 'Checking intake…' : failed ? 'Could not verify intake.' :
        !current.configured || !current.whatsapp ? 'WhatsApp intake is unavailable. Check Communications.' :
        current.lastInboundAt ? 'Last signed text received · ' + when(current.lastInboundAt) + ' IST' :
        'No new signed text recorded for this setup in the last 30 days.'}
    </p>
    <button type="button" className={quiet} disabled={checking} onClick={check}>Check intake</button>
  </div>;
}

function Inbox({ channel }) {
  const { data, loading, refreshing, reload, error } = useRequest(opsInbox, []);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState('');
  async function reply(row) {
    const text = draft.trim();
    if (!text || busy || active?.id !== row.id || !active.replyUntil) return;
    setBusy(true);
    setProblem('');
    try {
      if (!await confirmDialog({ title: 'Send to the WhatsApp sender ending in ' + row.senderHint + '?',
        message: text, confirmLabel: 'Send WhatsApp reply' })) return;
      const result = await opsMessage(row.id, 'reply', { text, confirmed: true });
      setActive({ ...active, replyStatus: result.replyStatus, replyUntil: null });
      setDraft('');
    } catch {
      setActive(null);
      setProblem('Could not confirm the send. Read the message again to check its status before following up.');
    } finally { setBusy(false); }
  }
  async function change(id, action) {
    if (busy) return;
    if (action === 'handle' && !await confirmDialog({ title: 'Mark this message handled?', message: 'This removes its text from the inbox. No reply will be sent.', confirmLabel: 'Mark handled' })) return;
    setBusy(true);
    setProblem('');
    setActive(null);
    setDraft('');
    try {
      const result = await opsMessage(id, action);
      if (action === 'read') setActive({ id, ...result });
      else reload();
    } catch (e) {
      setProblem(errorWords(e, 'open or update the message'));
    } finally { setBusy(false); }
  }
  return <Panel title="WhatsApp inbox" action={<button type="button" className={quiet} disabled={busy || refreshing} onClick={() => { setActive(null); reload(); }}>Refresh inbox</button>}>
    <div className="grid gap-3">
      <WhatsAppActivity channel={channel} />
      <p className="ws-item-sub">Oldest 30 incoming texts shown · Contact details are partially masked. Opening a message is logged.</p>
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
          {active.replyStatus && <p role="status" className="ws-card-blurb">{outcomes[active.replyStatus]}</p>}
          {active.replyUntil && !active.replyStatus && <div className="grid gap-2">
            {!draft && <ReplySuggestion text={active.text} insert={setDraft} busy={busy} />}
            <label className="grid gap-1">Reply to sender ending in {row.senderHint}
              <textarea className="ui-input" rows={3} maxLength={1000} disabled={busy} value={draft} onChange={e => setDraft(e.target.value)} />
            </label>
            <p className="ws-item-sub">One reply before {when(active.replyUntil)}. Verify the request and leave out private account details.</p>
            <button type="button" className="ws-btn ws-btn--primary justify-self-start" disabled={busy || !draft.trim()} onClick={() => reply(row)}>Review reply</button>
          </div>}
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
          ['opsCalls', 'Calls Replay', data.calls, 'Attach or replay a consented recording on a company ticket. ' + (data.transcription ? 'Local transcription is configured.' : 'Local transcription is unavailable.')],
          ['opsWhatsApp', 'WhatsApp', data.whatsapp, data.configured ? 'Webhook credentials configured. Verify delivery before relying on the inbox.' : 'Configure the CLOR phone number ID, app secret and verification token on the server.'],
          ['opsWhatsAppReplies', 'WhatsApp replies', data.replies, data.repliesConfigured
            ? 'With the inbox on, store encrypted reply details for new texts for up to 24 hours. Support must confirm each reply.'
            : 'Configure the WhatsApp access token and Graph API version to allow replies.'],
        ].map(([key, label, open, hint]) => <div className="grid gap-1" key={key}>
          <div className="flex flex-wrap items-center gap-2">
            <strong>{label}</strong><span className="ws-pill">{open ? 'On' : 'Off'}</span>
            {owner && <button type="button" className={quiet}
              disabled={saving || refreshing || (!open && ((key === 'opsWhatsApp' && !data.configured) || (key === 'opsWhatsAppReplies' && (!data.whatsapp || !data.repliesConfigured))))}
              onClick={() => toggle(key, !open)}>{open ? 'Pause' : 'Enable'} {label}</button>}
          </div>
          <p className="ws-card-blurb">{hint}</p>
        </div>)}
        <p className="ws-item-sub">Recordings and messages expire after 30 days. Only Ops owners can switch channels on or off.</p>
      </div>
    </Panel>
    {data.whatsapp && !refreshing && !saving && <Inbox channel={data} />}
  </>;
}
