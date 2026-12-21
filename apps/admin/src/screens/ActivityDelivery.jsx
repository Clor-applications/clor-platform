import React, { useEffect, useState } from 'react';
import { activityDeliveries, pauseActivity, scheduleActivity } from '@platform/admin/audit';

const choices = { daily: 'Every day', weekly: 'Every Monday', monthly: 'First day of each month' };
const intervals = { daily: 'Daily for yesterday', weekly: 'Mondays for the previous week', monthly: 'First of each month for the previous month' };
const outcomes = { delivered: 'Link posted', skipped: 'Skipped because muted or already posted', access_changed: 'Stopped because access changed' };
const date = value => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

function Settings({ report, filters, columns, disabled, describe }) {
  const { branchId, app, entity, action } = filters;
  const [data, setData] = useState(null);
  const [recipient, setRecipient] = useState('');
  const [cadence, setCadence] = useState('monthly');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [review, setReview] = useState(null);
  useEffect(() => {
    let live = true;
    activityDeliveries(branchId).then(result => {
      if (live) {
        setData(result);
        setRecipient(prev => result.recipients.some(r => r.id === prev) ? prev : result.me);
      }
    }).catch(e => {
      if (live) setError(e?.status === 403 ? 'Scheduling requires an active company membership and branch access.' : 'Could not check report delivery. Try again.');
    });
    return () => { live = false; };
  }, [branchId, version]);
  function reload() {
    setReview(null);
    setError('');
    setData(null);
    setVersion(v => v + 1);
  }
  const existing = data?.schedules.find(s => s.creatorId === data.me && s.recipientId === recipient && s.cadence === cadence);
  const period = data?.periods[cadence];
  const person = id => id === data.me ? 'You' : data.recipients.find(p => p.id === id)?.name || 'Former recipient';
  const branch = report.branches.find(b => b.id === branchId);
  const configure = () => {
    setNotice('');
    setReview({ branchId, cadence, recipientId: recipient, filters: { app, entity, action, columns },
      ...(existing ? { replace: { id: existing.id, updatedAt: existing.updatedAt } } : {}) });
  };
  async function save() {
    if (busy || !review || disabled) return;
    setBusy(true);
    setNotice('');
    try {
      if (review.pause) {
        await pauseActivity(review.pause.id, { branchId, updatedAt: review.pause.updatedAt });
        setNotice('Paused. Previous links still check access when opened.');
      } else {
        const saved = await scheduleActivity(review);
        setNotice('Saved. Next check on ' + date(saved.nextAt) + ' from 9 am IST.');
      }
      reload();
    } catch (e) {
      setReview(null);
      setData(null);
      setError(e?.status === 409 ? 'Another change came first. Reload to review the current schedule.'
        : e?.status === 403 ? 'Access changed. Reload and check who can receive this report.'
        : 'Could not confirm the change. Reload before trying again.');
    } finally { setBusy(false); }
  }
  return <div className="ws-delivery-settings">
    {notice && <p role="status">{notice}</p>}
    {error ? <div role="alert">{error} <button className="ws-btn" onClick={reload}>Reload schedules</button></div>
      : !data ? <p role="status">Checking who can receive the report…</p> : <>
        <p>From 9 am India time, look for a private link under Notifications. CLOR checks access before posting and when the link opens. No email or attachment.</p>
        <div className="ws-delivery-fields">
          <label>Who receives the link
            <select className="ui-select" disabled={busy || Boolean(review)} value={recipient} onChange={e => setRecipient(e.target.value)}>
              {data.recipients.map(r => <option key={r.id} value={r.id}>{person(r.id)}</option>)}
            </select>
          </label>
          <label>When to check
            <select className="ui-select" disabled={busy || Boolean(review)} value={cadence} onChange={e => setCadence(e.target.value)}>
              {Object.entries(choices).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        <p>{data.admin ? 'Only internal staff with branch activity access appear here.' : 'You can schedule your own reminders. A branch administrator can choose other eligible staff.'}</p>
        {filters.q || filters.userId ? <p>Clear the search and person filters to schedule this view.</p> : !review &&
          <button className="ws-btn" disabled={busy || disabled || !recipient} onClick={configure}>Review schedule</button>}
        {review && <div className="ws-delivery-review">
          {review.pause ? <p>Stop future {review.pause.cadence} links for {person(review.pause.recipientId)} at {branch?.name}? Existing notifications stay in the bell.</p> : <>
            <strong>{person(recipient)} · {branch?.name} · {intervals[cadence]}</strong>
            <p>First check {date(period.nextAt)} for {date(period.from)} to {date(period.to)}. Each check uses the last full period.</p>
            <p>{describe(review.filters)}</p>
            {existing && <p>This replaces your {cadence} schedule for this recipient and branch{existing.enabled ? '.' : ' and resumes delivery.'}</p>}
          </>}
          <div className="ws-report-buttons">
            <button className="ws-btn ws-btn--primary" disabled={busy || disabled} onClick={save}>{busy ? 'Saving…' : review.pause ? 'Confirm pause' : existing ? 'Replace schedule' : 'Confirm schedule'}</button>
            <button className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => setReview(null)}>Cancel</button>
          </div>
        </div>}
        {data.schedules.length === 0 ? <p>No scheduled links for this branch yet.</p> :
          <ul aria-label="Scheduled activity links">{data.schedules.map(s => <li key={s.id}>
            <strong>{person(s.recipientId)} · {s.cadence} · {s.enabled ? 'On' : 'Paused'}</strong>
            <p>{describe(s.filters)}</p>
            <p>{s.creatorId !== data.me && 'Scheduled for you. '}{s.enabled && 'Next check ' + date(s.nextAt) + '. '}
              {s.lastAt ? outcomes[s.outcome] + ' on ' + date(s.lastAt) + '.' : 'No checks yet.'}</p>
            {s.enabled && <button className="ws-btn ws-btn--quiet" disabled={busy || disabled || Boolean(review)}
              onClick={() => { setNotice(''); setReview({ pause: s }); }}>Pause links</button>}
          </li>)}</ul>}
      </>}
  </div>;
}

export default function ActivityDelivery(props) {
  const [open, setOpen] = useState(false);
  return <details className="ws-report-options" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Scheduled activity links</summary>
    {open && (props.filters.branchId ? <Settings key={JSON.stringify([props.filters, props.columns])} {...props} /> : <p>Choose one branch to review its schedules and recipients.</p>)}
  </details>;
}
