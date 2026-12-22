import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';

// A lost response does not mean the write failed. Compare a fresh read
// with the original version and describe only what can be verified now.
function confirmation(row, change, result, latest) {
  const current = latest.steps.find(item => item.step === row.step);
  if (!current || !(current.version > row.version)) return null;
  const confirmed = result?.saved && current.version === row.version + 1;
  if (change.action === 'share') {
    const ticket = current.ticket;
    if (ticket?.code && ticket.id && ticket.id !== row.ticket?.id) {
      return confirmed && ticket.code === result.ticketCode ? 'Sent to CLOR as ' + ticket.code
        : 'A new ticket is linked · ' + ticket.code + '. Read it in Support before sending anything else.';
    }
  } else if (change.action === 'assign' && current.ownerId === change.ownerId) {
    const status = confirmed ? 'Assignment saved.' : 'The selected administrator is now responsible.';
    if (current.ownerId === latest.me) return status;
    return status + (confirmed && result.notified === true
      ? ' A notice was added in CLOR.' : ' No notice was confirmed. Let them know directly.');
  } else if (change.action === 'block' && current.issue === change.issue) {
    return confirmed ? 'Saved internally.' : 'This problem is saved. Check the step before asking CLOR for help.';
  } else if (change.action === 'clear' && !current.issue) {
    return confirmed ? 'Problem cleared.' : 'There is no saved problem on this step now.';
  }
  return 'The step changed. Check the latest details before taking further action.';
}

export function useSetupWork(orgId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const path = orgId && '/orgs/' + encodeURIComponent(orgId) + '/setup-work';
  const read = useCallback(async () => {
    const result = await apiFetch(path, { skipWarehouseHeader: true });
    if (result?.orgId !== orgId || !result.me || !Array.isArray(result.steps) || !Array.isArray(result.members) || !result.issues) {
      throw new Error('Setup unavailable');
    }
    return result;
  }, [orgId, path]);

  useEffect(() => {
    if (!path) {
      setData(null);
      setError('');
      setNotice(null);
      return undefined;
    }
    let live = true;
    read().then(result => { if (live) setData(result); }, () => {
      if (live) setError('Could not check assignments. You can still follow the setup steps.');
    });
    return () => { live = false; };
  }, [read, path, attempt]);

  async function save(row, change) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    let result;
    try {
      try {
        result = await apiFetch(path, { method: 'POST', skipWarehouseHeader: true,
          body: { step: row.step, version: row.version, ...change } });
      } catch (e) {
        if (e.status >= 400 && e.status < 500) throw e;
      }
      const latest = await read();
      const text = confirmation(row, change, result, latest);
      if (!text) throw new Error('Unconfirmed');
      setData(latest);
      setNotice({ step: row.step, text });
    } catch (e) {
      setData(null);
      setError(e.status === 403 ? 'Access changed. Ask your account owner to check permissions.'
        : result?.saved ? 'Saved. Reload to check the current status.'
          : e.status === 409 ? 'Another person changed this step. Reload and review it again.'
            : e.status === 429 ? 'Too many requests. Use an open ticket in Support or try again later.'
              : 'Could not confirm the change. Reload to check before trying again.');
    } finally {
      setBusy(false);
    }
  }
  const current = path && data?.orgId === orgId ? data : null;
  return { data: current, error: path ? error : '', busy, notice, save, loading: Boolean(path && !current && !error),
    reload: () => {
      if (busy) return;
      setNotice(null);
      setData(null);
      setError('');
      setAttempt(n => n + 1);
    } };
}
