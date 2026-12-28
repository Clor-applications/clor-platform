import React, { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CopyHandover } from './IncidentBrief';
import { api } from './api';
import { readStatus } from './useStatusCheck';
import { shiftNote } from './shiftNote';
import { useContactDeadline } from './useContactDeadline';

// Compare internal references as well as the public wording. Two contacts,
// ticket sets or release targets can have the same anonymous description.
function inboxVersion(inbox) {
  return JSON.stringify([inbox?.preview, inbox?.incomplete, inbox?.events?.map(event =>
    [event.id, event.kind, event.alarmState, event.clearedAt, event.step, event.supportCount,
      event.contact?.at, event.contact?.nextAt, event.contact?.available, event.contact?.name])]);
}

function incidentVersion(feed) {
  return JSON.stringify([feed?.reachable, feed?.alarms?.map(row => [row.id, row.state, row.changedAt]),
    feed?.incidents?.filter(row => row.step !== 'VERIFIED').map(row => [
      row.id, row.step, row.contact?.name, row.contact?.at, row.contact?.nextAt, row.contact?.available,
      row.events?.filter(event => event.kind === 'SUPPORT').map(event => event.code),
    ])]);
}

function releaseVersion(release) {
  return JSON.stringify([release?.head?.sha, release?.evidence?.target, release?.next,
    release?.evidence?.rows?.map(row => [row.id, row.status, row.observation, row.review?.url, row.review?.status, row.review?.conclusion, row.review?.at]),
    release?.runs?.filter(run => run.status !== 'completed').map(run => [run.id, run.status])]);
}

const guidance = {
  expired: 'This note is out of date. Refresh before copying.',
  incident: 'A warning or incident changed. Check the affected task, linked tickets and who is handling it.',
  release: 'The release changed. Check which decisions still need the owner.',
  inbox: 'Notifications changed. Check for new work before handing over.',
  checks: 'The handover changed. Review the latest checks and deadlines.',
  failed: 'Console could not confirm the latest work. If the check fails again, ask your shift lead for help.',
};

// A partial note can still say a check is missing during an outage. If it
// recovers, review the returned information first. Never ignore lost access.
async function recheck(previous, read) {
  if (previous === undefined) return undefined;
  let result;
  try {
    result = await readStatus(read);
  } catch (error) {
    if (previous === null && (!error.status || error.status >= 500)) return null;
    throw error;
  }
  const { value } = result;
  if (value.preview !== false || value.evidence?.preview) throw new Error('Unconfirmed result');
  return value;
}

function Prepared({ resultStart, results, overview, alarms, releases, notifications, refreshButton }) {
  const inbox = notifications?.error ? null : notifications?.data;
  const version = inboxVersion(inbox);
  const [invalid, setInvalid] = useState('');
  const [reviewed] = useState(version);
  const changed = reviewed !== version;
  const current = results.filter(result => !result.error && result.data);
  const expired = results.some(result => result.expired);
  const preview = inbox?.preview || current.some(({ data }) => data.preview || data.evidence?.preview);
  const unconfirmed = (inbox && (inbox.preview !== false || !Array.isArray(inbox.events))) || current.some(({ data }) => data.preview !== false);
  const read = result => result.error ? null : result.data;
  const started = Math.min(...current.map(result => result.started));
  const prepare = now => shiftNote(read(alarms), read(overview), read(releases), started, now, inbox);
  const checkedAt = useContactDeadline(read(alarms)?.incidents);
  const note = !expired && current.length && !preview && !unconfirmed && !changed ? prepare(checkedAt) : null;
  const withinReview = now => now >= started && current.every(result => now < result.validUntil);
  async function verify() {
    if (!withinReview(Date.now())) return 'expired';
    const [feed, checks, release, messages] = await Promise.all([
      recheck(read(alarms), api.incidents), recheck(read(overview), api.overview),
      recheck(read(releases), () => api.releases({ handover: true })), recheck(inbox, api.notifications),
    ]);
    const now = Date.now();
    if (!withinReview(now)) return 'expired';
    if (incidentVersion(feed) !== incidentVersion(read(alarms))) return 'incident';
    if (releaseVersion(release) !== releaseVersion(read(releases))) return 'release';
    if (inboxVersion(messages) !== reviewed) return 'inbox';
    return note === shiftNote(feed, checks, release, started, now, messages) ? 'ready' : 'checks';
  }

  if (invalid) return <p role="status">
    {guidance[invalid]} Choose <strong>Refresh handover</strong> to review the latest note. Nothing was copied.
  </p>;

  return <>
    {note ? <>
      <p ref={resultStart} tabIndex={-1}>This note includes work hidden by filters. Copy handover checks it again. Share privately with a Console colleague and wait for confirmation. Copying sends nothing and leaves responsibility unchanged.</p>
      <CopyHandover key={note} brief={note} verify={verify} checking="Checking the latest work before copying…"
        onInvalid={(reason, focus) => {
          setInvalid(reason);
          if (focus) refreshButton.current?.focus();
        }} />
    </> : <p ref={resultStart} tabIndex={-1} role="status">{expired ? 'This handover is out of date. Refresh before copying a note.'
      : preview ? 'Practice only. Keep these examples here. Use the live Console before handing over your shift.'
      : changed ? 'Notifications changed. Refresh the handover and check the latest work before copying.'
      : 'A current handover could not be prepared. Refresh and ask the shift lead to confirm any missing results.'}</p>}
  </>;
}

function Review(props) {
  const results = [props.overview, props.alarms, props.releases];
  const checking = results.some(result => result.loading);
  // Wait for the matching inbox refresh on opening. Later polling only
  // invalidates the note when something changed.
  const [waiting, setWaiting] = useState(true);
  React.useEffect(() => {
    if (checking) setWaiting(true);
    else if (!props.notifications?.loading) setWaiting(false);
  }, [checking, props.notifications?.loading]);
  const busy = checking || waiting;
  const resultStart = useRef(null);
  const requested = useRef(null);
  const refreshButton = useRef(null);
  React.useEffect(() => {
    if (busy || !requested.current) return;
    // Only an explicit refresh should move focus. Leave the operator alone
    // if they have already moved to another control while the check ran.
    if (document.activeElement === document.body || document.activeElement === requested.current) {
      resultStart.current?.focus();
    }
    requested.current = null;
  }, [busy]);
  return <>
    {busy ? <p role="status">Checking warnings, open work and release decisions…</p> : <Prepared {...props} results={results} resultStart={resultStart} refreshButton={refreshButton} />}
    <button ref={refreshButton} type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={event => {
      requested.current = event.currentTarget;
      props.refresh();
    }}>Refresh handover</button>
  </>;
}

export default function ShiftHandover(props) {
  const [open, setOpen] = useState(false);
  return <section className="con-practice con-shift-note" aria-label="Shift handover">
    <button type="button" aria-expanded={open} onClick={() => {
      if (!open) props.refresh();
      setOpen(value => !value);
    }}>
      <span>Prepare shift handover</span><ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && <div className="con-practice-body con-handover"><Review {...props} /></div>}
  </section>;
}
