import React, { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CopyHandover } from './IncidentBrief';
import { shiftNote } from './shiftNote';
import { useContactDeadline } from './useContactDeadline';

// Notifications can update between the operator's manual checks. Never
// replace the text they are reviewing silently or mark any messages read.
function Prepared({ resultStart, results, overview, alarms, releases, notifications }) {
  const inbox = notifications?.error ? null : notifications?.data;
  const version = JSON.stringify([inbox?.incomplete, inbox?.events?.map(event =>
    [event.id, event.kind, event.alarmState, event.step, event.supportCount, event.contact?.at, event.contact?.nextAt, event.contact?.available])]);
  const [reviewed] = useState(version);
  const changed = reviewed !== version;
  const current = results.filter(result => !result.error && result.data);
  const expired = results.some(result => result.expired);
  const preview = inbox?.preview || current.some(({ data }) => data.preview || data.evidence?.preview);
  const unconfirmed = current.some(({ data }) => data.preview !== false);
  const read = result => result.error ? null : result.data;
  const started = Math.min(...current.map(result => result.started));
  const prepare = now => shiftNote(read(alarms), read(overview), read(releases), started, now, inbox);
  const checkedAt = useContactDeadline(read(alarms)?.incidents);
  const note = !expired && current.length && !preview && !unconfirmed && !changed ? prepare(checkedAt) : null;
  const ready = () => {
    const now = Date.now();
    return now >= started && current.every(result => now < result.validUntil)
      && note === prepare(now);
  };

  return <>
    {note ? <>
      <p ref={resultStart} tabIndex={-1}>This note includes work hidden by filters. Incident links require Console access. Share privately and wait for confirmation. Copying sends nothing and leaves responsibility unchanged.</p>
      <CopyHandover key={note} brief={note} ready={ready} />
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
    {busy ? <p role="status">Checking warnings, open work and release decisions…</p> : <Prepared {...props} results={results} resultStart={resultStart} />}
    <button type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={event => {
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
