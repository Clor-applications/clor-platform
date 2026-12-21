import React, { useId, useState } from 'react';
import { apiFetch } from '@platform/http';
import { SelectField } from '@ui/components/ui/SelectField';
import './setup-handover.css';

export default function SetupHandover({ orgId, member, busy, setBusy, onSaved }) {
  const field = useId();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState([]);
  const [owner, setOwner] = useState('');
  const [review, setReview] = useState(false);
  const path = '/orgs/' + encodeURIComponent(orgId) + '/setup-work';
  const fromId = member.userId;
  const eligible = data?.members.filter(m => m.id !== fromId) || [];
  const recipient = eligible.find(m => m.id === owner);
  const steps = data?.steps.filter(row => picked.includes(row.step)) || [];

  function reset() {
    setData(null);
    setOwner('');
    setPicked([]);
    setReview(false);
    setError('');
  }

  async function load() {
    reset();
    setLoading(true);
    try {
      const next = await apiFetch(path + '?assignedTo=' + encodeURIComponent(fromId), { skipWarehouseHeader: true });
      if (next.orgId !== orgId || next.assignedTo !== fromId || !Array.isArray(next.steps) || !Array.isArray(next.members)) throw new Error();
      setData(next);
    } catch (e) {
      setError(e.status === 403 ? 'Ask an account administrator with access to this company to review setup.'
        : 'Could not load setup assignments. Check again before changing access.');
    } finally {
      setLoading(false);
    }
  }

  async function transfer() {
    if (busy || !review || !recipient || !steps.length) return;
    setBusy('setup');
    try {
      const result = await apiFetch(path, { method: 'POST', skipWarehouseHeader: true, body: {
        action: 'transfer', fromId, ownerId: owner, steps: steps.map(({ step, version }) => ({ step, version })),
      } });
      if (!result?.saved || result.transferred !== steps.length) throw new Error();
      const notice = owner === data.me ? 'You can review them on Home.' : result.notified
        ? 'A notice was added in CLOR.' : 'No notice was confirmed. Let them know directly.';
      reset();
      await onSaved(`${steps.length} setup ${steps.length === 1 ? 'step' : 'steps'} transferred to ${recipient.name}. ${notice}`);
    } catch (e) {
      reset();
      setError(e.status === 409 ? 'An assignment changed. No steps moved. Reload and choose the steps again.'
        : e.status === 403 ? 'Access changed. Check this company and the new administrator before trying again.'
          : 'Could not confirm the transfer. Reload assignments before trying again.');
    } finally {
      setBusy('');
    }
  }

  const unavailable = data && (data.readOnly || (!data.steps.length ? 'No setup steps are still assigned to this person.'
    : !eligible.length ? 'Another active account administrator needs access to this company before you can transfer steps.' : ''));
  return <div className="ws-setup-handover">
    {error && <p role="alert">{error}</p>}
    {!data ? <button type="button" className="ws-btn ws-btn--small" disabled={busy || loading} onClick={load}>
      {loading ? 'Checking assignments…' : error ? 'Reload assignments' : 'Review setup steps'}
    </button> : <>
      {unavailable ? <p role="status">{unavailable}</p> : review ? <>
        <strong>Transfer to {recipient.name}?</strong>
        {steps.map(row => <span key={row.step}>{row.title}</span>)}
        <p>Only responsibility moves. Access, completed checks, saved problems and support tickets stay unchanged.
          {owner !== data.me && ' CLOR will try to notify the new administrator.'}</p>
        <button type="button" className="ws-btn ws-btn--primary" disabled={busy} onClick={transfer}>
          {busy ? 'Transferring…' : 'Confirm transfer'}
        </button>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => setReview(false)}>Edit selection</button>
      </> : <>
        <fieldset disabled={busy}>
          <legend>Choose steps to transfer</legend>
          {data.steps.map(row => <label key={row.step}>
            <input type="checkbox" checked={picked.includes(row.step)}
              onChange={e => setPicked(e.target.checked ? [...picked, row.step] : picked.filter(key => key !== row.step))} />
            <span>{row.title}{row.blocked && ' · Blocked'}{row.linked && ' · Support ticket'}</span>
          </label>)}
        </fieldset>
        <label htmlFor={field}>Who will take over?</label>
        <SelectField className="ui-select" id={field} value={owner} disabled={busy} onChange={e => setOwner(e.target.value)}>
          <option value="">Choose an administrator</option>
          {eligible.map(m => <option key={m.id} value={m.id}>{m.name}{m.id === data.me ? ' (you)' : ''}</option>)}
        </SelectField>
        <button type="button" className="ws-btn ws-btn--primary" disabled={busy || !recipient || !steps.length} onClick={() => setReview(true)}>
          Review transfer ({steps.length})
        </button>
      </>}
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={reset}>Cancel</button>
    </>}
  </div>;
}
