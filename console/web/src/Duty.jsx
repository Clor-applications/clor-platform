import React, { useEffect, useState } from 'react';
import { api } from './api';
import { Notice, ReasonDialog, useGuard } from './kit';
import { updateTime } from './operatorStatus';
import { useStatusCheck } from './useStatusCheck';
import useTargetFocus from './useTargetFocus';
import './duty.css';

const minute = 60000;
const asInput = at => new Date(at + 330 * minute).toISOString().slice(0, 16);
const asTime = input => Date.parse(input + '+05:30');
const range = s => updateTime(s.start) + ' to ' + updateTime(s.end);
const label = s => (s.lead || 'Unavailable') + (s.hasBackup ? ' · Backup ' + (s.backup || 'unavailable') : ' · Shift lead as backup');

function Contacts({ data }) {
  if (data.preview) return <p>Practice only. Do not call anyone about these examples.</p>;
  const { current, nextAt } = data;
  if (!current) return <p><strong>No shift covers this time.</strong> Ask your shift lead now.
    {nextAt && ' The next shift starts at ' + updateTime(nextAt) + '.'}</p>;
  const first = current.lead || current.backup;
  if (!first) return <p><strong>No contact could be confirmed.</strong> Ask your shift lead now. An owner should check staff access and the schedule.</p>;
  return <>
    <p><strong>{first}</strong> {current.lead ? 'is on duty' : 'is the backup on duty'} until {updateTime(current.end)}.{!current.lead && ' The main contact could not be confirmed.'}</p>
    <p>Ask the person handling the incident first. If nobody responds, contact {first} privately.
      {current.lead && current.backup ? ' Try ' + current.backup + ' next.' : ''} If you still need help, call your shift lead.</p>
  </>;
}

function Schedule({ data, validUntil, reload, loading }) {
  const guard = useGuard();
  const { shifts, people, checkedAt } = data;
  const [lead, setLead] = useState('');
  const [backup, setBackup] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState(() => asInput(checkedAt + 8 * 3600000));
  const [review, setReview] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const from = start ? asTime(start) : Math.floor(checkedAt / minute) * minute;
  const until = asTime(end);
  const contact = id => people.find(p => p.id === id);
  const person = id => ({ id, revision: contact(id).revision });
  const issue = !Number.isFinite(from) || !Number.isFinite(until) || until - from < 15 * minute || until - from > 1440 * minute
    ? 'Choose a shift of 15 minutes to 24 hours.'
    : from < checkedAt - 5 * minute || from > checkedAt + 90 * 86400000 ? 'Choose a start within the next 90 days. Clear Start to begin now.'
    : shifts.some(s => s.start < until && from < s.end) ? 'Another shift covers part of this time. Check the times below.'
    : lead && lead === backup ? 'Choose a different backup.'
    : (lead && !contact(lead)) || (backup && !contact(backup)) ? 'Staff access changed. Choose the contacts again.' : '';
  const button = 'ui-btn ui-btn-secondary ui-btn-sm';
  const disabled = busy || loading;
  function prepare(event) {
    event.preventDefault();
    if (disabled || issue || !contact(lead)) return;
    setReview({ validUntil, change: { action: 'add', lead: person(lead), backup: backup ? person(backup) : null, start: from, end: until },
      shift: { start: from, end: until, lead: contact(lead).name, backup: contact(backup)?.name ?? null, hasBackup: !!backup } });
  }
  async function save(reason) {
    const { change, shift } = review;
    const remove = change.action === 'remove';
    setBusy(true);
    try {
      const result = await guard(() => api.changeDuty({ ...change, reason }), review.validUntil);
      if (result?.ok !== true || result.action !== change.action || !result.id || (remove && change.id !== result.id)
        || result.start !== shift.start || result.end !== shift.end || result.lead !== shift.lead || result.backup !== shift.backup) {
        throw new Error('Check the latest schedule.');
      }
      setMessage({ text: remove ? 'Shift removed. Confirm replacement coverage with the shift lead.' : shift.hasBackup
        ? 'Shift saved. Confirm the handover with both contacts privately.'
        : 'Shift saved. Confirm the handover with the engineer and your shift lead privately.', tone: 'ok' });
      if (!remove) { setLead(''); setBackup(''); setStart(''); }
    } catch (error) {
      if (error.cancelled) throw error;
      setMessage({ tone: 'bad', text: error.status === 409 || error.status === 400 ? error.message :
        'Change unconfirmed. Check the schedule and Audit log before trying again. Ask your shift lead to confirm coverage.' });
    } finally {
      setBusy(false);
      reload();
    }
  }
  const removing = review?.change.action === 'remove';
  return <details className="con-duty-editor">
    <summary>Manage shifts ({shifts.length})</summary>
    <p>Agree coverage first. Only owners can schedule shifts. This changes who staff should call. It leaves current incidents with their contacts and sends no messages.</p>
    {message && <Notice tone={message.tone}>{message.text}</Notice>}
    {data.ambiguous && <Notice>Some staff names are indistinguishable. Confirm coverage with your shift lead before using the schedule.</Notice>}
    {people.length ? <form onSubmit={prepare}>
      <label>Engineer on duty<select required value={lead} onChange={e => setLead(e.target.value)}>
        <option value="">Choose a contact</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Backup<select value={backup} onChange={e => setBackup(e.target.value)}>
        <option value="">Shift lead</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Start in India · blank for now<input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>End in India<input type="datetime-local" value={end} required onChange={e => setEnd(e.target.value)} /></label>
      <button type="submit" className={button} disabled={disabled || !lead || !!issue}>Review shift</button>
      {issue && (lead || start) && <p role="status">{issue}</p>}
    </form> : <p>No eligible contacts. Check Members for active engineers or owners with an authenticator.</p>}
    <p className="con-quiet">Current and upcoming shifts · India time</p>
    {shifts.length ? <ul>{shifts.map(s => <li key={s.id}>
      <div><strong>{label(s)}</strong><br />{range(s)}</div>
      <button type="button" className={button} aria-label={'Remove shift for ' + label(s) + ' from ' + updateTime(s.start)}
        disabled={disabled} onClick={() => setReview({ validUntil, change: { action: 'remove', id: s.id }, shift: s })}>Remove shift</button>
    </li>)}</ul> : <p>No shifts scheduled.</p>}
    {review && <ReasonDialog title={removing ? 'Remove this shift?' : 'Review this shift'} onClose={() => { if (!busy) setReview(null); }}
      lede={(data.preview ? 'Practice only. ' : '') + label(review.shift) + '. ' + range(review.shift) + '. ' +
        (removing ? 'Staff will lose this contact route. Arrange cover first.' : 'Staff will see these contacts during the shift.') + ' No messages will be sent.'}
      label="Reason for the audit log · leave out private details" danger={removing} confirm={removing ? 'Confirm removal' : 'Save shift'} onConfirm={save} />}
  </details>;
}

const contactName = name => name === null || (typeof name === 'string' && !!name.trim() && !name.includes('@'));
const validShift = s => Number.isSafeInteger(s?.start) && Number.isSafeInteger(s?.end) && s.start < s.end &&
  contactName(s.lead) && contactName(s.backup) && typeof s.hasBackup === 'boolean' && (s.hasBackup || s.backup === null);

async function readDuty() {
  const started = Date.now();
  const data = await api.duty();
  const { checkedAt, current, nextAt } = data;
  const valid = Number.isSafeInteger(checkedAt) && typeof data.preview === 'boolean'
    && (current === null || (validShift(current) && current.start <= checkedAt && checkedAt < current.end))
    && (nextAt === null || (Number.isSafeInteger(nextAt) && nextAt > checkedAt));
  if (!valid) throw new Error('Incomplete schedule');
  const boundary = current?.end ?? nextAt;
  // A read begun on the previous shift can arrive after its contact has gone off duty.
  if (boundary && Date.now() - started >= boundary - checkedAt) throw new Error('Shift changed');
  return data;
}

export default function Duty({ owner, focus }) {
  const { data, error, loading, reload, started, validUntil } = useStatusCheck(readDuty);
  useTargetFocus('duty-title', focus);
  const boundary = data?.current?.end ?? data?.nextAt;
  useEffect(() => {
    if (!data || error || loading) return;
    // Work from the server's clock. On return from sleep, recheck before relying on a name.
    const delay = boundary ? Math.min(minute, boundary - data.checkedAt) : minute;
    const timer = setTimeout(reload, Math.max(0, started + delay - Date.now()));
    const resume = () => { if (!document.hidden) reload(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [data, boundary, error, loading, started, reload]);
  const valid = data && (!owner || (Array.isArray(data.people) && Array.isArray(data.shifts)
    && data.shifts.every(s => s?.id && validShift(s)) && data.people.every(p => p?.id && p.name && contactName(p.name) && Number.isSafeInteger(p.revision))));
  return <section className="con-monitor-panel con-duty" aria-labelledby="duty-title">
    <header className="con-monitor-section-head">
      <h2 tabIndex={-1} id="duty-title">Engineer on duty</h2>
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={reload} disabled={loading}>Check schedule</button>
    </header>
    {loading ? <p role="status">Checking coverage…</p> : error || !valid
      ? <Notice tone="bad">Could not check coverage. Ask your shift lead now.
        {' '}Try <strong>Check schedule</strong> again. {owner
          ? 'If it still fails, ask the engineer responsible for Console to check the shift service. Review the schedule and Audit log before repeating a change.'
          : 'If it still fails, tell a Console owner the time of the failed check. Coverage is still unknown.'}</Notice>
      : <Contacts data={data} />}
    {owner && valid && !error && <Schedule data={data} validUntil={validUntil} loading={loading} reload={reload} />}
  </section>;
}
