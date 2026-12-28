import React, { useCallback, useEffect, useRef, useState } from 'react';
import { handoverTime, useHandoverExpiry } from '@ui/hooks/useHandoverExpiry';
import { opsSupportDraft } from './api';
import { errorWords } from './kit';

const expired = 'This preview expired. Check the latest conversation before requesting another suggestion. Nothing was sent.';

export function SupportDraft({ ticket, onUse, continueInTicket, disabled, onActive }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState('');
  const [message, setMessage] = useState('');
  const panel = useRef(null);
  const primary = useRef(null);
  const feedback = useRef(null);
  const sequence = useRef(0);
  const focusChoice = useRef(false);
  const focusResult = useRef(false);

  // Typing in the editor or changing tickets unmounts the preview. A late
  // response must not overwrite a manual reply or unlock another enquiry.
  useEffect(() => () => { sequence.current++; }, []);
  useEffect(() => {
    if (focusResult.current && message) feedback.current?.focus();
    focusResult.current = false;
  }, [message]);

  useEffect(() => {
    if (busy || !focusChoice.current) return;
    focusChoice.current = false;
    if (draft && (document.activeElement === document.body || panel.current?.contains(document.activeElement))) {
      primary.current?.focus();
    }
  }, [busy, draft]);

  const close = useCallback((notice = '') => {
    sequence.current++;
    focusResult.current = Boolean(notice && panel.current?.contains(document.activeElement));
    setBusy(false);
    setDraft(null);
    setUnconfirmed('');
    setMessage(notice);
    onActive?.(false);
  }, [onActive]);

  const expire = useCallback(() => close(expired), [close]);
  useHandoverExpiry(draft?.deadline, expire);

  async function request(decision) {
    if (busy || disabled) return;
    if (draft && draft.deadline <= Date.now()) return expire();
    const current = ++sequence.current;
    focusChoice.current = true;
    onActive?.(true);
    setBusy(true);
    setMessage('');
    try {
      const result = await opsSupportDraft(ticket.id, {
        reviewedAt: ticket.updatedAt,
        ...(decision && { decision, preview: draft.text }),
      }, draft?.runId);
      if (sequence.current !== current) return;
      if (!decision) {
        const deadline = Date.parse(result?.expiresAt);
        if (!result?.runId || !result.text || !Number.isFinite(deadline)) {
          return close('Could not confirm the preview or its expiry. Refresh the ticket before requesting another suggestion.');
        }
        if (deadline <= Date.now()) return expire();
        setDraft({ ...result, deadline });
        return;
      }
      if (draft.deadline <= Date.now()) return expire();
      if (decision === 'CHECK' && result?.decision === 'PENDING') {
        setUnconfirmed('');
        setMessage('This suggestion is still awaiting review. Nothing was sent.');
        return;
      }
      if (result?.decision === 'DISCARDED') return close('Suggestion discarded. Nothing was sent.');
      if (result?.decision !== 'USED' || result.text !== draft.text) throw new Error('Unconfirmed draft');
      if ((unconfirmed || decision) !== 'USED') return close('Already chosen for editing. Check the ticket before replying.');
      close();
      onUse(result.text);
    } catch (error) {
      if (sequence.current !== current) return;
      if (draft && draft.deadline <= Date.now()) return expire();
      if (decision && (!error?.status || error.status >= 500 || error.status === 408)) {
        setUnconfirmed(unconfirmed || decision);
        setMessage('Could not confirm your choice. Check this suggestion before requesting another. Nothing was sent.');
      } else {
        close(errorWords(error, 'review the support draft'));
      }
    } finally {
      if (sequence.current === current) setBusy(false);
    }
  }

  return <section ref={panel} aria-label="Support reply assistant" className="grid gap-2">
    {draft ? <>
      <strong>Suggested reply · {draft.topic}</strong>
      <p className="whitespace-pre-wrap">{draft.text}</p>
      <p className="ws-item-sub">Matched to the latest customer message. Review before {handoverTime(draft.deadline)}. Using a suggestion does not send it.</p>
      {continueInTicket && !unconfirmed && <p className="ws-item-sub">Check the conversation in Tickets. Select Suggest reply there to reopen this preview while it’s current.</p>}
      <div className="flex flex-wrap gap-2">
        {unconfirmed ? <>
          <button ref={primary} type="button" className="ws-btn ws-btn--primary" disabled={busy || disabled} onClick={() => request('CHECK')}>
            {busy ? 'Checking…' : unconfirmed === 'USED' ? 'Check and restore reply' : 'Check draft status'}
          </button>
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy}
            onClick={() => close('Preview closed. Check the conversation before replying.')}>Close preview</button>
        </> : <>
          {continueInTicket
            ? <button ref={primary} type="button" className="ws-btn ws-btn--primary" disabled={busy || disabled}
                onClick={() => draft.deadline <= Date.now() ? expire() : continueInTicket()}>Continue in ticket</button>
            : <button ref={primary} type="button" className="ws-btn ws-btn--primary" disabled={busy || disabled} onClick={() => request('USED')}>Use in reply</button>}
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || disabled} onClick={() => request('DISCARDED')}>Discard</button>
        </>}
      </div>
    </> : <button type="button" className="ws-btn ws-btn--quiet justify-self-start" disabled={busy || disabled} onClick={() => request()}>
      {busy ? 'Preparing…' : 'Suggest reply'}
    </button>}
    {message && <p ref={feedback} tabIndex={-1} role="alert">{message}</p>}
  </section>;
}
