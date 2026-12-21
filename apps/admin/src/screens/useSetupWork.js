import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';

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
    let saved = false;
    try {
      const result = await apiFetch(path, { method: 'POST', skipWarehouseHeader: true,
        body: { step: row.step, version: row.version, ...change } });
      if (!result?.saved) throw new Error('Unconfirmed');
      saved = true;
      setData(await read());
      setNotice({ step: row.step, text: result.ticketCode ? 'Sent to CLOR as ' + result.ticketCode
        : change.action === 'assign' ? 'Assignment saved.' : change.action === 'block' ? 'Saved internally.' : 'Problem cleared.' });
    } catch (e) {
      setData(null);
      setError(saved ? 'Saved. Reload to check the current status.'
        : e.status === 409 ? 'Another person changed this step. Reload and review it again.'
          : e.status === 429 ? 'Too many requests. Use an open ticket in Support or try again later.'
          : e.status === 403 ? 'Access changed. Ask your account owner to check permissions.'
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
