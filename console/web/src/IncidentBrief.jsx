import React, { useState } from 'react';
import { alertImpact } from './operatorStatus';

export default function IncidentBrief({ alarm, incident, preview, available }) {
  const id = incident?.alarmId || alarm.id;
  const time = incident?.detectedAt || alarm?.changedAt;
  const state = available ? alarm?.state : null;
  const impact = alertImpact(id, state);
  const reference = incident ? `Incident ${incident.id}` : `Alert ${id}`;
  // Use only service references, never request details, staff notes or client identifiers.
  const brief = [
    preview ? 'PRACTICE ONLY · CLOR Console' : 'CLOR Console · Internal handover',
    reference, incident ? `Service check ${id}` : null,
    time ? `First reported ${new Date(time).toUTCString()}` : 'Start time unknown',
    state === 'ALARM' ? 'Warning active' : state === 'OK' ? 'Warning cleared' : 'Current status unknown',
    impact, 'Please confirm affected tasks, who is investigating and when to check again.',
  ].filter(Boolean).join('\n');
  return <div className="con-handover">
    <p>{impact}</p>
    <details>
      <summary>Prepare an internal handover</summary>
      {preview ? <p>Practice only. Keep this example here. Do not send it to staff or clients.</p>
        : <p>Share this with {incident?.owner || 'the engineer on duty'} through your staff channel. Copying sends nothing. Leave out client records and sign-in codes.</p>}
      <CopyHandover brief={brief} preview={preview} />
    </details>
  </div>;
}

export function CopyHandover({ brief, preview = false }) {
  const [copy, setCopy] = useState('');
  return <>
    <pre>{brief}</pre>
    <button type="button" className="ui-btn ui-btn-secondary" onClick={async () => {
      try { await navigator.clipboard.writeText(brief); setCopy(brief); }
      catch { setCopy('manual'); }
    }}>Copy handover</button>
    <span role="status">{copy === brief
      ? preview ? 'Practice copy only. Nothing was sent. Keep it private.' : 'Copied. Send it privately to the person on duty.'
      : copy === 'manual' ? 'Select and copy the text above.' : ''}</span>
  </>;
}
