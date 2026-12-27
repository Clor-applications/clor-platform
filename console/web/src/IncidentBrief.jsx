import React, { useState } from 'react';
import { alertImpact, contactAdvice, incidentReading, linkedTickets, supportSummary } from './operatorStatus';

export default function IncidentBrief({ alarm, incident, preview, available }) {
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
  const brief = [
    preview ? 'PRACTICE ONLY · CLOR Console' : 'CLOR Console · Internal handover',
    reference, incident ? `Service check ${id}` : null,
    time ? `First reported ${new Date(time).toUTCString()}` : 'Start time unknown',
    state === 'ALARM' ? 'Warning active' : state === 'OK' ? 'Warning cleared' : 'Current status unknown',
    impact, !preview && supportSummary(linkedTickets(incident)), contact?.available ? `Team update time ${new Date(contact.nextAt).toUTCString()}. Please confirm affected tasks and current progress.`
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
          <p>{contact ? 'Include only confirmed details about the affected task.' : opener ? <>Ask <strong>{opener}</strong> privately who is handling this. If they are unavailable, contact the engineer on duty.</>
            : 'Contact the engineer on duty through your private staff channel.'}</p>
          <p>If you cannot find the engineer or get a reply, ask your shift lead to reach them. If several clients are blocked, do this now. Keep one incident reference.</p>
          <p>Copying sends nothing. Leave out client records and sign-in codes.</p>
        </>}
      <CopyHandover brief={brief} preview={preview} />
    </details>
  </div>;
}

export function CopyHandover({ brief, preview = false, ready }) {
  const [copy, setCopy] = useState('');
  return <>
    <pre>{brief}</pre>
    <button type="button" className="ui-btn ui-btn-secondary" onClick={async () => {
      if (ready && !ready()) { setCopy('refresh'); return; }
      try { await navigator.clipboard.writeText(brief); setCopy(brief); }
      catch { setCopy('manual'); }
    }}>Copy handover</button>
    <span role="status">{copy === brief
      ? preview ? 'Practice copy only. Nothing was sent. Keep it private.' : 'Copied. Nothing was sent. Use your private staff channel.'
      : copy === 'refresh' ? 'The handover changed. Refresh before copying.' : copy === 'manual' ? 'Select and copy the text above.' : ''}</span>
  </>;
}
