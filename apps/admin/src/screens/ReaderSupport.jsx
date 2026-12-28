import React, { useLayoutEffect, useRef, useState } from 'react';
import { apiFetch } from '@platform/http';
import { ReaderReport } from '@ui/components/ui/SyncReceipt';
import { closeTicketPrompt, useTicketSend } from '@ui/components/ui/useTicketSend';
import { WsDrawer } from './wsKit';

const initial = 'Please check why attendance punches are missing from the register.';
async function submit(fields) {
  const result = await apiFetch('/support/reader-ticket', { method: 'POST', body: fields, skipWarehouseHeader: true });
  if (!result?.ticket?.id || !/^T-\d+$/.test(result.ticket.code)) throw new Error('Missing ticket confirmation.');
  return result.ticket;
}

export default function ReaderSupport({ companyId, help: initialHelp, onClose, openScreen, read }) {
  const [help, setHelp] = useState(initialHelp);
  const [updated, setUpdated] = useState(false);
  const [message, setMessage] = useState(initial);
  const [share, setShare] = useState(false);
  const [engineering, setEngineering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState(null);
  const delivery = useTicketSend();
  const action = useRef(null);
  useLayoutEffect(() => { if (saved || changed) action.current?.focus(); }, [saved, changed]);
  const ready = share && message.trim().length >= 10;
  async function refresh() {
    if (busy) return;
    setBusy(true);
    setError('');
    let timer;
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 30000); });
      const rows = await Promise.race([read(companyId), timeout]);
      const latest = rows.find(row => row.key === 'readers')?.parts?.find(p => p.help?.deviceId === help.deviceId)?.help;
      if (!latest?.report) throw new Error();
      setHelp(latest);
      setEngineering(false);
      setChanged(false);
      setUpdated(true);
    } catch {
      setError('Could not check this reader. Ask your administrator to check the connection and your access.');
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }
  async function send(e) {
    e.preventDefault();
    if (busy || saved || changed || !ready) return;
    setUpdated(false);
    setBusy(true);
    setError('');
    try {
      const ticket = await delivery.send({ orgId: companyId, deviceId: help.deviceId, version: help.version,
        share, engineeringConsent: engineering, body: message.trim() }, submit);
      setSaved({ ticket });
    } catch (e) {
      if (e.code === 'READER_TICKET_EXISTS' && e.data?.ticket?.id && e.data.ticket.code) {
        setSaved({ ticket: e.data.ticket, existing: true });
      } else if (e.status === 409 || e.status === 403) {
        setShare(false);
        setChanged(true);
      } else {
        setError(e.status === 429 ? 'You have sent several requests. Check your existing tickets in Support.' :
          'We could not confirm your request. Check Support before starting another ticket.');
      }
    } finally {
      setBusy(false);
    }
  }
  return <WsDrawer open title="Missing attendance punches" onClose={onClose} busy={busy}
    dirty={!saved && (message !== initial || share || engineering || !!delivery.retry)}
    discardPrompt={delivery.retry ? closeTicketPrompt : undefined}
    widthClass="w-[min(36rem,100vw)]"
    footer={!saved && !changed ? <div className="ws grid gap-2">
      {!ready && <p className="ui-caption">{message.trim().length < 10 ? 'Enter at least 10 characters.' : 'Confirm sharing to send this report.'}</p>}
      <button type="submit" form="reader-question" className="ws-btn ws-btn--primary" disabled={!ready || busy}>
        {busy ? 'Checking…' : delivery.retry ? 'Retry same request' : 'Send to Support'}
      </button>
    </div> : null}>
    {saved ? <div className="grid gap-3">
      <p role="status">{saved.existing
        ? 'You already have a ticket for this reader. No new message or report was sent.'
        : 'Support received the report. Check the reply here before making another request.'}</p>
      {saved.existing && message !== initial && <p className="ws-card-blurb">Keep a copy of your unsent note before leaving. {message}</p>}
      <button type="button" ref={action} className="ws-btn ws-btn--primary" onClick={() => openScreen('support', { ticket: saved.ticket.id })}>Open ticket {saved.ticket.code}</button>
    </div> : <form id="reader-question" className="grid gap-3" onSubmit={send}>
      {updated && <p role="status">Latest details loaded. Check them and choose what to share again.</p>}
      {changed && <div className="grid gap-2">
        <p role="alert">The reader, branch or your access may have changed. Check Support for an existing ticket first. Review the latest figures before sharing again.</p>
        <button ref={action} disabled={busy} type="button" className="ws-btn ws-btn--quiet" onClick={refresh}>Refresh reader details</button>
      </div>}
      {error && <p role="alert">{error} {delivery.retry && 'Retry here to look for the original ticket without sending it twice.'}</p>}
      <fieldset hidden={changed} disabled={busy || !!delivery.retry || changed} className="grid min-w-0 gap-3">
        <legend className="font-semibold">What Support will see</legend>
        {!changed && <ReaderReport report={help.report} />}
        <label className="grid gap-1">What happened
          <textarea className="ui-input" rows={3} required value={message} onChange={e => setMessage(e.target.value)} maxLength={2000} />
        </label>
        <p className="ws-card-blurb">Leave out staff names, IDs, passwords and punch logs. This does not restart the reader or change attendance.</p>
        <label className="flex items-start gap-2"><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} />
          Share the reader details shown above with CLOR Support on this ticket.</label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={engineering} onChange={e => setEngineering(e.target.checked)} />
          Also allow Support to share the ticket number, app, time and problem type with Engineering. Optional. Reader details and messages stay out of that report.</label>
      </fieldset>
    </form>}
  </WsDrawer>;
}
