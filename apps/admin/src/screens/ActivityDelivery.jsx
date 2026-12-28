import React, { useEffect, useState } from 'react';
import { setMute } from '@ui/api/notifications';
import { activityUrl } from './activityReport';
import { activityDeliveries, pauseActivity, scheduleActivity } from '@platform/admin/audit';

const choices = { daily: 'Every day', weekly: 'Every Monday', monthly: 'First day of each month' };
const intervals = { daily: 'Daily for yesterday', weekly: 'Mondays for the previous week', monthly: 'First of each month for the previous month' };
const outcomes = { delivered: 'Link posted', skipped: 'No new link', unverified: 'Earlier link unconfirmed', access_changed: 'Stopped because access changed' };
const date = value => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

function checkScope(result, orgId, branchId, viewerId) {
  if (result?.orgId !== orgId || result.branchId !== branchId || result.me !== viewerId ||
      !Array.isArray(result.recipients) || !Array.isArray(result.schedules) || !result.periods) {
    throw new Error('Could not confirm the current branch.');
  }
  return result;
}

function ScheduleResult({ row, report, branchId, disabled, mine, muted }) {
  const { period } = row;
  const reminder = mine && !row.due && row.outcome === 'delivered' && row.reminderAt;
  const link = mine && period && report.orgId && !disabled && activityUrl({
    ...row.filters, org: report.orgId, branchId, span: 'custom', from: period.from, to: period.to,
  });
  return <>
    {row.enabled && (row.delayed
      ? <p><strong>Check delayed.</strong> At least 30 minutes late. Refresh schedules and contact Support if it stays late.</p>
      : row.due ? <p>The check is due. Refresh schedules in a few minutes.</p> : <p>Next check {date(row.nextAt)} from 9 am IST.</p>)}
    <p>{row.lastAt ? (outcomes[row.outcome] || 'Result unavailable') + ' on ' + date(row.lastAt) + '.' : 'No checks yet for these settings.'}</p>
    {row.due && row.lastAt && <p>The last result is for an earlier period. The current link is still due.</p>}
    {row.outcome === 'unverified' && <p>We could not match the previous link to these settings. Check the dates and filters before using an older report.</p>}
    {!row.due && row.outcome === 'skipped' && <p>Notifications were muted or the link was already posted.</p>}
    {row.outcome === 'access_changed' && !row.enabled && <p>Ask a company administrator to check branch access for both people before restarting.</p>}
    {reminder ? <p><strong>Remind me tomorrow.</strong> You set this link to return to Notifications on{' '}
      <time dateTime={reminder}>{new Date(reminder).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} IST</time>.
      {link && ' You can open the report below without waiting.'}</p>
      : mine && row.enabled && !row.due && !muted && row.outcome === 'delivered' &&
        <p>Look for “Review company activity” under Notifications. Match the report dates, even if two links arrived together.</p>}
    {link && <p><a className="ws-link" href={link}>Open report for {date(period.from)}{period.to !== period.from && ' to ' + date(period.to)}</a>
      <span className="block ui-caption">Uses the saved filters and your current access. No new notification is sent.</span></p>}
  </>;
}

const searchKey = value => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

// A read after a lost response can confirm the current state, not who
// saved it. Never issue another write or confirm just part of a group.
function matchesReview(current, draft) {
  if (draft.unmute) return current.muted === false;
  if (draft.pause) return current.schedules.some(row => row.id === draft.pause.id &&
    row.creatorId === draft.pause.creatorId && row.recipientId === draft.pause.recipientId &&
    row.enabled === false && row.updatedAt && row.updatedAt !== draft.pause.updatedAt);
  const { filters, cadence, reviewedNextAt } = draft;
  return (draft.recipients || [draft]).every(({ recipientId, replace }) => {
    const row = current.schedules.find(s => s.creatorId === current.me && s.recipientId === recipientId && s.cadence === cadence);
    return row?.enabled === true && row.nextAt === reviewedNextAt &&
      (!replace || (row.id === replace.id && row.updatedAt && row.updatedAt !== replace.updatedAt)) &&
      row.filters?.app === filters.app && row.filters.entity === filters.entity && row.filters.action === filters.action &&
      JSON.stringify(row.filters.columns) === JSON.stringify(filters.columns);
  });
}

function Settings({ report, filters, columns, disabled, describe }) {
  const { branchId, app, entity, action } = filters;
  const { orgId, viewerId } = report;
  const [data, setData] = useState(null);
  const [selection, setSelection] = useState({ recipient: viewerId, additional: [], changed: false });
  const { recipient, additional } = selection;
  const [search, setSearch] = useState('');
  const [restart, setRestart] = useState(false);
  const [cadence, setCadence] = useState('monthly');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [review, setReview] = useState(null);
  const feedback = React.useRef(null);
  // Move focus in the same render that replaces the review. A later effect
  // leaves the keyboard on the document body until after the result paints.
  React.useLayoutEffect(() => {
    if (busy || !(notice || error)) return;
    // Leave the keyboard where it is if the person moved on while waiting.
    if (document.activeElement === document.body || reviewPanel.current?.contains(document.activeElement)) {
      feedback.current?.focus();
    }
  }, [notice, error, busy]);
  const addPerson = React.useRef(null);
  const reviewPanel = React.useRef(null);
  const restoreFocus = React.useRef(null);
  React.useLayoutEffect(() => {
    if (review) reviewPanel.current?.focus();
  }, [review]);
  function updateDirectory(result) {
    const allowed = new Set(result.recipients.map(r => r.id));
    setData(result);
    setSearch('');
    setSelection(previous => {
      const recipient = allowed.has(previous.recipient) ? previous.recipient : '';
      const additional = previous.additional.filter(id => allowed.has(id));
      const changed = recipient !== previous.recipient || additional.length !== previous.additional.length;
      return { recipient, additional, changed: previous.changed || changed };
    });
  }
  useEffect(() => {
    let live = true;
    activityDeliveries(branchId).then(result => {
      if (live) updateDirectory(checkScope(result, orgId, branchId, viewerId));
    }).catch(e => {
      if (live) setError(e?.status === 403 ? 'Scheduling requires an active company membership and branch access.' : 'Could not check report delivery. Try again.');
    });
    return () => { live = false; };
  }, [branchId, orgId, viewerId, version]);
  function reload() {
    setReview(null);
    setError('');
    setData(null);
    setVersion(v => v + 1);
  }
  const scheduleFor = id => data?.schedules.find(s => s.creatorId === data.me && s.recipientId === id && s.cadence === cadence);
  const existing = scheduleFor(recipient);
  const selected = [recipient, ...additional].filter(Boolean);
  const target = recipientId => {
    const row = scheduleFor(recipientId);
    return { recipientId, ...(row ? { replace: { id: row.id, updatedAt: row.updatedAt } } : {}) };
  };
  const period = data?.periods[cadence];
  const person = id => id === data.me ? 'You' : data.recipients.find(p => p.id === id)?.name || 'Former recipient';
  const query = searchKey(search);
  const matches = data?.recipients.filter(r => !selected.includes(r.id) && searchKey(person(r.id)).includes(query));
  const paused = review?.filters ? selected.filter(id => scheduleFor(id)?.enabled === false).length : 0;
  const needsRestart = paused > 0 && !restart;
  const branch = report.branches.find(b => b.id === branchId);
  const prepare = (event, draft) => {
    restoreFocus.current = event.currentTarget;
    setNotice('');
    setRestart(false);
    setReview(draft);
  };
  const confirmLabel = review?.unmute ? 'Turn on notifications'
    : review?.resume ? 'Confirm restart'
    : review?.pause ? 'Confirm pause'
    : review?.recipients ? `Confirm ${review.recipients.length} schedules`
    : existing ? 'Replace schedule' : 'Confirm schedule';
  const configure = event => {
    prepare(event, { branchId, cadence, reviewedNextAt: period.nextAt, filters: { app, entity, action, columns },
      ...(additional.length ? { recipients: selected.map(target) } : target(recipient)) });
  };
  async function save() {
    if (busy || !review || disabled || needsRestart) return;
    setBusy(true);
    setNotice('');
    const draft = review.resume ? {
      branchId, recipientId: review.resume.recipientId, cadence: review.resume.cadence, filters: review.resume.filters,
      reviewedNextAt: review.reviewedNextAt, replace: { id: review.resume.id, updatedAt: review.resume.updatedAt },
    } : review;
    try {
      if (review.unmute) {
        await setMute('workspace.activity_report', false);
        const current = checkScope(await activityDeliveries(branchId), orgId, branchId, viewerId);
        if (current.muted !== false) throw new Error();
        setReview(null);
        updateDirectory(current);
        setNotice('Notifications are on for future activity reports in this company. Previous links were not sent again.');
        return;
      }
      if (review.pause) {
        const result = await pauseActivity(review.pause.id, { branchId, updatedAt: review.pause.updatedAt });
        if (!result?.paused) throw new Error();
        setNotice('Paused. Previous links still check access when opened.');
      } else {
        const saved = await scheduleActivity(draft);
        if (saved?.nextAt !== review.reviewedNextAt || saved?.scheduled !== true ||
            (review.recipients && saved.count !== review.recipients.length)) throw new Error();
        if (!review.resume) setSelection({ recipient, additional: [], changed: false });
        const message = review.recipients ? `Saved ${saved.count} schedules.` : 'Saved.';
        setNotice(message + ' Next check on ' + date(saved.nextAt) + ' from 9 am IST.');
      }
      reload();
    } catch (e) {
      setReview(null);
      if (!e?.status || e.status >= 500 || e.status === 408) {
        try {
          const current = checkScope(await activityDeliveries(branchId), orgId, branchId, viewerId);
          if (matchesReview(current, draft)) {
            updateDirectory(current);
            if (!review.pause && !review.resume && !review.unmute) {
              setSelection(previous => ({ ...previous, additional: [] }));
            }
            setNotice(review.unmute ? 'Notifications are on. Earlier links were not sent again.'
              : review.pause ? 'This schedule is paused. Existing links still check access.'
              : (draft.recipients ? 'All selected schedules match your review.' : 'The current schedule matches your review.') +
                ' Next check on ' + date(draft.reviewedNextAt) + ' from 9 am IST.');
            return;
          }
        } catch { /* Keep unverified schedules hidden until a fresh read. */ }
      }
      setData(null);
      setError(e?.status === 409 ? 'Another change came first or the report date moved. Reload to review the current schedule.'
        : e?.status === 403 ? 'Access changed. Reload and check who can receive this report.'
        : 'Could not confirm the change. Reload before trying again.');
    } finally { setBusy(false); }
  }
  return <div className="ws-delivery-settings">
    {notice && <p ref={feedback} tabIndex={-1} role="status">{notice}</p>}
    {error ? <div ref={feedback} tabIndex={-1} role="alert">{error} <button className="ws-btn" onClick={reload}>Reload schedules</button></div>
      : !data ? <p role="status">Checking who can receive the report…</p> : <>
        <p>From 9 am India time, look for a private link under Notifications. CLOR checks access before posting and when the link opens. No email or attachment.</p>
        <div className="ws-report-buttons">
          <button className="ws-btn ws-btn--quiet" disabled={busy || disabled || Boolean(review)}
            onClick={() => { setNotice(''); reload(); }}>Refresh schedules</button>
          {data.checkedAt && <span className="ui-caption">Checked {new Date(data.checkedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST</span>}
        </div>
        {data.muted && <div className="ws-delivery-muted">
          <p><strong>Your report notifications are muted.</strong> Active schedules still run. You won’t get new links in Notifications.</p>
          <button className="ws-btn ws-btn--quiet" disabled={busy || disabled || Boolean(review)}
            onClick={event => prepare(event, { unmute: true })}>Review notification settings</button>
        </div>}
        {selection.changed && !review && <p role="alert">The recipient list changed. We removed anyone no longer eligible. Check the remaining names before saving.</p>}
        {data.admin && data.recipients.length > 10 && !review && <>
          <label className="ws-delivery-search">Find a recipient
            <input className="ui-input" type="search" value={search} disabled={busy || disabled}
              onChange={e => setSearch(e.target.value)} />
          </label>
          {query && <p role="status">{matches.length ? 'Choose a matching person below.' : 'No matching people left to add. Clear the search to see everyone.'}</p>}
        </>}
        <div className="ws-delivery-fields">
          <label>Who receives the link
            <select className="ui-select" disabled={busy || Boolean(review)} value={recipient} onChange={e => {
              setSelection({ recipient: e.target.value, additional, changed: false });
              setSearch('');
            }}>
              {recipient ? <option value={recipient}>{person(recipient)}</option> : <option value="">Choose a person</option>}
              {matches.map(r => <option key={r.id} value={r.id}>{person(r.id)}</option>)}
            </select>
          </label>
          {data.admin && data.recipientLimit > 1 && data.recipients.length > 1 && <label>Add another recipient
            <select ref={addPerson} className="ui-select" value="" disabled={busy || disabled || Boolean(review) ||
              !recipient || selected.length >= Math.min(data.recipientLimit, data.recipients.length)}
              onChange={e => {
                if (e.target.value) setSelection({ ...selection, additional: [...additional, e.target.value] });
                setSearch('');
              }}>
              <option value="">Choose a person</option>
              {matches.map(r => <option key={r.id} value={r.id}>{person(r.id)}</option>)}
            </select>
          </label>}
          <label>When to check
            <select className="ui-select" disabled={busy || Boolean(review)} value={cadence} onChange={e => setCadence(e.target.value)}>
              {Object.entries(choices).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        {additional.length > 0 && !review && <>
          <p role="status">{selected.length} {selected.length === 1 ? 'recipient' : 'recipients'}. Each person gets a private link and can pause their own schedule.</p>
          <ul aria-label="Additional recipients">{additional.map(id => <li key={id} className="ws-delivery-recipient">
            <span>{person(id)}</span>
            <button className="ws-btn ws-btn--quiet" aria-label={`Remove ${person(id)}`} disabled={busy || disabled}
              onClick={() => {
                  setSelection({ ...selection, additional: additional.filter(other => other !== id) });
                  requestAnimationFrame(() => addPerson.current?.focus());
                }}>Remove</button>
          </li>)}</ul>
          {selected.length >= data.recipientLimit && <p>Save this group before adding more people.</p>}
        </>}
        <p>{data.admin ? 'Only internal staff with branch activity access appear here.' : 'You can schedule your own reminders. A branch administrator can choose other eligible staff.'}</p>
        {filters.q || filters.userId ? <p>Clear the search and person filters to schedule this view.</p> : !review &&
          <button className="ws-btn" disabled={busy || disabled || !recipient} onClick={configure}>Review schedule</button>}
        {review && <div className="ws-delivery-review" tabIndex={-1} ref={reviewPanel} role="group" aria-label="Review change">
          {review.unmute ? <p>Turn on your company activity notifications for all branches in this company? This affects only you. Paused schedules stay paused.</p>
            : review.resume ? <>
              <strong>Resume {review.resume.cadence} links for {person(review.resume.recipientId)} at {branch?.name}?</strong>
              <p>{describe(review.resume.filters, true)}</p>
              <p>Next check {date(review.reviewedNextAt)} from 9 am IST. This keeps the saved filters and skips missed notifications.</p>
            </> : review.pause ? <p>Stop future {review.pause.cadence} links for {person(review.pause.recipientId)} at {branch?.name}? Existing notifications stay in the bell.</p> : <>
            <strong>{review.recipients ? `${review.recipients.length} recipients` : person(recipient)} · {branch?.name} · {intervals[cadence]}</strong>
            {review.recipients && <>
              <ul aria-label="Schedules to save">{review.recipients.map(({ recipientId }) => {
                const row = scheduleFor(recipientId);
                return <li key={recipientId}>{person(recipientId)} · {row ? row.enabled ? 'Replace schedule' : 'Replace and restart paused schedule' : 'New schedule'}
                  {row && <span className="block">Current filters · {describe(row.filters, true)}</span>}
                </li>;
              })}</ul>
              <p>Everyone will use these filters. If access or a schedule changes before saving, review the group again.</p>
            </>}
            <p>First check {date(period.nextAt)} for {date(period.from)} to {date(period.to)}. Each check uses the last full period.</p>
            {!review.recipients && existing && <p>Current filters · {describe(existing.filters, true)}</p>}
            <p>Filters to save · {describe(review.filters, true)}</p>
            {!review.recipients && existing && <p>This replaces your {cadence} schedule for this recipient and branch{existing.enabled ? '.' : ' and resumes delivery.'}</p>}
          </>}
          {(review.resume || review.replace || review.recipients?.some(r => r.replace)) &&
            <p>Earlier links keep their original filters. The next check uses the settings shown here.</p>}
          {paused > 0 && <label className="ws-delivery-restart">
            <input type="checkbox" checked={restart} disabled={busy || disabled} onChange={e => setRestart(e.target.checked)} />
            Restart {paused} paused {paused === 1 ? 'schedule' : 'schedules'}
          </label>}
          {data.muted && !review.unmute && !review.pause && (review.resume ? review.resume.recipientId === data.me : selected.includes(data.me)) &&
            <p>Your report notifications will stay muted.</p>}
          <div className="ws-report-buttons">
            <button className="ws-btn ws-btn--primary" disabled={busy || disabled || needsRestart} onClick={save}>{busy ? 'Saving…' : confirmLabel}</button>
            <button className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => { setReview(null); requestAnimationFrame(() => restoreFocus.current?.focus()); }}>Cancel</button>
          </div>
        </div>}
        {data.schedules.length === 0 ? <p>No scheduled links for this branch yet.</p> :
          <ul aria-label="Scheduled activity links">{data.schedules.map(s => <li key={s.id}>
            <strong>{person(s.recipientId)} · {s.cadence} · {s.enabled ? 'On' : 'Paused'}</strong>
            <p>{describe(s.filters)}</p>
            {s.creatorId !== data.me && <p>Scheduled for you.{!s.enabled && ' Ask the person who scheduled it to restart it.'}</p>}
            <ScheduleResult row={s} report={report} branchId={branchId} mine={s.recipientId === data.me} muted={data.muted} disabled={disabled || busy || Boolean(review)} />
            {s.enabled ? <button className="ws-btn ws-btn--quiet" disabled={busy || disabled || Boolean(review)}
              onClick={event => prepare(event, { pause: s })}>Pause links</button>
              : s.creatorId === data.me && data.recipients.some(r => r.id === s.recipientId) &&
                <button className="ws-btn ws-btn--quiet" disabled={busy || disabled || Boolean(review)}
                  onClick={event => prepare(event, { resume: s, reviewedNextAt: data.periods[s.cadence].nextAt })}>Resume saved schedule</button>}
          </li>)}</ul>}
      </>}
  </div>;
}

export default function ActivityDelivery(props) {
  const [open, setOpen] = useState(false);
  return <details className="ws-report-options" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Scheduled activity links</summary>
    {open && (props.filters.branchId ? <Settings key={JSON.stringify([props.report.orgId, props.report.viewerId, props.filters, props.columns])} {...props} /> : <p>Choose one branch to review its schedules and recipients.</p>)}
  </details>;
}
