import React, { useState } from 'react';
import { opsGoogleCalendar } from './api';
import { countsChanged, Err, errorWords, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const describe = slot => when(slot.at) + ' IST · ' + slot.minutes + ' min';

export function GoogleDemo({ item, disabled, onPull, onBusy }) {
  const [busy, setBusy] = useState(false);
  const [comparison, setComparison] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  if (!(Date.parse(item.demoAt) > Date.now()) || !item.updatedAt) return null;
  async function run(action) {
    if (busy || disabled) return;
    setBusy(true);
    onBusy?.(true);
    setError('');
    setMessage('');
    setComparison(null);
    try {
      const result = await opsGoogleCalendar(item.id, {
        action, updatedAt: item.updatedAt, ...(action !== 'compare' && { review: comparison.review }),
      });
      if (action === 'compare') {
        if (!result?.review || !result.local) throw new Error();
        setComparison(result);
      } else {
        if (result?.synced !== action) throw new Error();
        if (action === 'pull') {
          countsChanged();
          onPull();
        } else setMessage('Google Calendar now matches CLOR. No invitations sent.');
      }
    } catch (e) {
      setError(errorWords(e, 'check Google Calendar') + (action === 'compare' ? '' : ' Check both times before trying again.'));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }
  return <div className="grid gap-2 w-full justify-items-start">
    <button type="button" className={quiet} disabled={disabled || busy} onClick={() => run('compare')}>
      {busy ? 'Checking calendar…' : 'Compare Google Calendar'}
    </button>
    <Err>{error}</Err>
    {message && <p role="status">{message}</p>}
    {comparison && <>
      <p>CLOR · {describe(comparison.local)}</p>
      <p>{comparison.google ? 'Google · ' + describe(comparison.google) : 'No linked Google event'}</p>
      {comparison.matches ? <strong role="status">Times match</strong> : <>
        <p className="ws-item-sub">Only the demo time and duration sync. The host and follow-up stay the same. No invitations will be sent.</p>
        <div className="flex gap-2 flex-wrap">
          <button type="button" className={quiet} disabled={disabled} onClick={() => run('push')}>
            {comparison.google ? 'Use CLOR time in Google' : 'Create Google event'}
          </button>
          {comparison.google && <button type="button" className={quiet} disabled={disabled || Date.parse(comparison.google.at) <= Date.now()}
            onClick={() => run('pull')}>Use Google time in CLOR</button>}
        </div>
      </>}
    </>}
  </div>;
}
