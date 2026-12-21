import React, { useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { when } from './kit';

const problems = { SIGN_IN: 'Cannot sign in', LOAD: 'Page will not open', SAVE: 'Cannot save', RESULT: 'Wrong result', SYNC: 'Updates missing', OTHER: 'Another problem' };

export function EngineeringReport({ ticket, app, busy, prepare }) {
  const [symptom, setSymptom] = useState('');
  const [copy, setCopy] = useState('');
  const [message, setMessage] = useState('');
  const generate = () => {
    setCopy('');
    setMessage('');
    prepare(symptom, setCopy);
  };
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(copy);
      setMessage('Copied. Share only with the engineer handling this issue.');
    } catch {
      setMessage('Select the code below and copy it manually.');
    }
  };
  return <Panel title="Engineering handover">
    {!ticket.engineeringConsentAt ? <p className="ws-card-blurb">The client hasn’t agreed to share a report. If needed, ask them to open Engineering reports on this ticket in Admin Centre. Refresh the ticket after they decide.</p> :
      <div className="grid gap-3">
        <p className="ws-card-blurb">The client agreed to share {ticket.code}, {app || 'the selected app'}, the report time, problem type and any error code. The conversation and private notes stay here.</p>
        <label className="grid gap-1 text-sm">Problem type
          <select className="ui-select" value={symptom} disabled={busy} onChange={e => { setSymptom(e.target.value); setCopy(''); setMessage(''); }}>
            <option value="">Choose a problem</option>
            {Object.entries(problems).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || !symptom} onClick={generate}>{copy ? 'Prepare fresh code' : 'Prepare handover'}</button>
        {ticket.handoverAt && <span className="ws-item-sub">Last prepared {when(ticket.handoverAt)}. Delivery is manual.</span>}
        {copy && <>
          <p className="ws-card-blurb">Send this code privately to the engineer on duty within 10 minutes. In Console, open Monitoring &amp; fixes and choose Link a support ticket. Keep this ticket active until the client checks the fix.</p>
          <button type="button" className="ws-btn ws-btn--primary" onClick={copyReport}>Copy handover code</button>
          {message && <p role="status" className="ws-card-blurb">{message}</p>}
          <details><summary>View code for manual copy</summary>
            <textarea aria-label="Handover code" className="ui-input" rows={4} readOnly onFocus={e => e.target.select()} value={copy} />
          </details>
        </>}
      </div>}
  </Panel>;
}
