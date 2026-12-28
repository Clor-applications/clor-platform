import React, { useRef, useState } from 'react';
import { alertImpact, contactAdvice, incidentReading, linkedTickets, supportSummary, serviceName, updateTime } from './operatorStatus';
import { api } from './api';
import { readStatus } from './useStatusCheck';

// Only compare the record being handed over. Checks for other services and
// private ticket content must never enter the text on the clipboard.
function version(alarm, incident) {
  const contact = incident?.contact;
  return JSON.stringify([
    alarm?.id, alarm?.state, alarm?.changedAt,
    incident?.id, incident?.alarmId, incident?.detectedAt, incident?.step,
    contact?.name, contact?.at, contact?.nextAt, contact?.available, contact?.overdue,
    incident?.events?.map(event => [event.kind, event.at, event.step, event.code]),
  ]);
}

function due(contact) {
  return contact?.available && (contact.overdue || Date.now() >= contact.nextAt);
}

// A closed panel or a hidden tab ends the request, even if the operator
// comes back before the response arrives. A queued toggle event can refer
// to opening the panel, so watch only changes made after the click.
async function checkWhileOpen(panel, verify) {
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  const changes = new MutationObserver(cancel);
  // Shift handovers unmount when closed. Incident panels stay in the page.
  if (panel) changes.observe(panel, { attributeFilter: ['open'] });
  document.addEventListener('visibilitychange', cancel);
  let outcome;
  try { outcome = await verify(); }
  catch { outcome = 'failed'; }
  finally {
    if (changes.takeRecords().length) cancelled = true;
    changes.disconnect();
    document.removeEventListener('visibilitychange', cancel);
  }
  return cancelled || (panel && !panel.open) || document.hidden ? '' : outcome;
}

function RefreshAdvice({ changed, refresh, focusRef }) {
  return <div className="con-brief-refresh" role="status">
    <strong>{changed ? 'The incident or warning changed.' : 'Console could not confirm the current details.'}</strong>{' '}
    Refresh alerts and review the latest details. If the check fails again, ask the engineer on duty.
    {refresh && <button type="button" className="ui-btn ui-btn-secondary" ref={button => {
      if (button && focusRef?.current) {
        focusRef.current = false;
        button.focus();
      }
    }} onClick={event => {
      event.currentTarget.closest('details').querySelector('summary').focus();
      refresh();
    }}>Check again</button>}
  </div>;
}

export default function IncidentBrief({ alarm, incident, preview, available, validUntil, refresh, loading }) {
  const id = incident?.alarmId || alarm.id;
  const time = incident ? incident.detectedAt : alarm?.changedAt;
  const state = !available ? null : incident ? incidentReading(incident, alarm) : alarm?.state;
  const impact = available && incident && alarm?.state === 'ALARM' && !state
    ? 'A separate warning is active for this service. Ask the engineer on duty whether the same task is affected.'
    : alertImpact(id, state);
  const opener = incident?.owner?.trim();
  const contact = available && incident?.contact;
  const progress = incident?.events?.filter(event =>
    event.kind !== 'REQUEST' && ['INVESTIGATING', 'FIX_IN_PROGRESS'].includes(event.step) && event.actor?.trim()).at(-1);
  const reference = incident ? `Incident ${incident.id}` : `Alert ${id}`;
  // Use only service references, never request details, staff notes or client identifiers.
  const reviewed = version(alarm, incident);
  const overdue = due(contact);
  async function verify() {
    if (Date.now() >= validUntil) return 'changed';
    const { value } = await readStatus(api.incidents);
    if (value.preview !== false || value.reachable !== true || !Array.isArray(value.alarms) || !Array.isArray(value.incidents)) {
      throw new Error('Missing incident information');
    }
    const latest = value.alarms.find(item => item.id === id);
    const record = value.incidents.find(item => incident ? item.id === incident.id
      : incidentReading(item, latest) === 'ALARM' && item.step !== 'VERIFIED');
    return Date.now() < validUntil && reviewed === version(latest, record) && overdue === due(record?.contact)
      ? 'ready' : 'changed';
  }
  const brief = [
    preview ? 'PRACTICE ONLY · CLOR Console' : 'CLOR Console · Internal handover',
    reference, serviceName(id),
    time ? `First reported ${updateTime(time)}` : 'Start time unknown',
    state === 'ALARM' ? 'Warning active' : state === 'OK' ? 'Warning cleared' : 'Current status unknown',
    impact, !preview && supportSummary(linkedTickets(incident)), contact?.available
      ? overdue ? `Update overdue since ${updateTime(contact.nextAt)}. Ask for progress now. Contact the shift lead if nobody replies.`
        : `Team update by ${updateTime(contact.nextAt)}. Please confirm affected tasks and current progress.`
      : 'Please confirm affected tasks, who is investigating and when to check again.',
  ].filter(Boolean).join('\n');
  return <div className="con-handover">
    <p>{impact}</p>
    {incident && <p>{progress
      ? <><strong>{progress.actor}</strong> recorded the latest progress. </> : 'No investigation update is recorded here. '}
      {preview ? 'Practice only. The person who opened the incident may have asked someone else to investigate.'
        : contact ? <>{contact.available && !contact.mine && <><strong>{contact.name}</strong> is handling this. </>}{contactAdvice(contact)}</>
        : 'Confirm who is investigating and when to check again before updating Support.'}</p>}
    <details>
      <summary>Prepare an internal handover</summary>
      {preview ? <p>Practice only. Keep this example here. Do not send it to staff or clients.</p>
        : <>
          <p>{contact ? 'Include only confirmed details about the affected task.' : opener ? <>Ask <strong>{opener}</strong> who is handling this. If unavailable, contact the engineer on duty.</>
            : 'Contact the engineer on duty through your private staff channel.'}</p>
          <p>If several clients are blocked or nobody replies, ask your shift lead for help now.</p>
          <p>Copy handover rechecks the record. Share privately. Leave out client records and sign-in codes.</p>
        </>}
      {preview ? <CopyHandover brief={brief} preview />
        : loading ? <span role="status">Checking the latest alert and linked tickets…</span>
        : available && preview === false && Number.isFinite(validUntil)
          ? <CopyHandover key={reviewed + brief} brief={brief} verify={verify} refresh={refresh} />
          : <RefreshAdvice refresh={refresh} />}
    </details>
  </div>;
}

export function CopyHandover({ brief, preview = false, verify, refresh, onInvalid, checking = 'Checking the latest alert and linked tickets…' }) {
  const [copy, setCopy] = useState('');
  const trigger = useRef(null);
  const focus = useRef(false);
  if (copy === 'changed' || copy === 'failed') return <RefreshAdvice changed={copy === 'changed'} refresh={refresh} focusRef={focus} />;
  return <>
    <pre>{brief}</pre>
    <button type="button" ref={trigger} className="ui-btn ui-btn-secondary" aria-disabled={copy === 'checking'} onClick={async () => {
      if (copy === 'checking') return;
      if (verify) {
        const panel = trigger.current.closest('details');
        setCopy('checking');
        const outcome = await checkWhileOpen(panel, verify);
        if (!trigger.current) return;
        if (outcome !== 'ready') {
          focus.current = Boolean(outcome) && document.activeElement === trigger.current;
          if (outcome && onInvalid) onInvalid(outcome, focus.current);
          else setCopy(outcome);
          return;
        }
      }
      try { await navigator.clipboard.writeText(brief); setCopy(brief); }
      catch { setCopy('manual'); }
    }}>Copy handover</button>
    <span role="status">{copy === brief
      ? preview ? 'Practice copy only. Nothing was sent. Keep it private.' : 'Copied. Nothing was sent. Use your private staff channel.'
      : copy === 'checking' ? checking
      : copy === 'manual' ? 'Select and copy the text above.' : ''}</span>
  </>;
}
