import React, { useEffect, useRef, useState } from 'react';
import { opsSupportDraft } from './api';
import { errorWords } from './kit';

export function SupportDraft({ ticket, onUse, continueInTicket, disabled, onActive }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  // Typing a reply, switching to a note or refreshing the ticket unmounts this
  // preview. A late response must never overwrite the operator's work.
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function request(decision) {
    if (busy || disabled) return;
    onActive?.(true);
    setBusy(true);
    setError('');
    try {
      const result = await opsSupportDraft(ticket.id, {
        reviewedAt: ticket.updatedAt,
        ...(decision && { decision, preview: draft.text }),
      }, draft?.runId);
      if (!active.current) return;
      if (!decision) setDraft(result);
      else {
        setDraft(null);
        onActive?.(false);
        if (decision === 'USED' && result.decision === 'USED' && result.text === draft.text) onUse(result.text);
      }
    } catch (e) {
      setDraft(null);
      onActive?.(false);
      setError(errorWords(e, 'review the support draft'));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Support reply assistant" className="grid gap-2">
    {draft ? <>
      <strong>Suggested reply · {draft.topic}</strong>
      <p className="whitespace-pre-wrap">{draft.text}</p>
      <p className="ws-item-sub">Matched locally to the latest customer message. Review before use. The preview expires after 15 minutes.</p>
      {continueInTicket && <p className="ws-item-sub">Check the conversation in Tickets. Select Suggest reply there to reopen this preview while it’s current.</p>}
      <div className="flex flex-wrap gap-2">
        {continueInTicket
          ? <button type="button" className="ws-btn ws-btn--primary" disabled={busy} onClick={continueInTicket}>Continue in ticket</button>
          : <button type="button" className="ws-btn ws-btn--primary" disabled={busy} onClick={() => request('USED')}>Use in reply</button>}
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => request('DISCARDED')}>Discard</button>
      </div>
    </> : <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={busy || disabled} onClick={() => request()}>
      {busy ? 'Preparing…' : 'Suggest reply'}
    </button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
