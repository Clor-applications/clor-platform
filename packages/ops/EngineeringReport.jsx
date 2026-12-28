import React, { useCallback, useRef, useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { handoverTime, useHandoverExpiry } from '@ui/hooks/useHandoverExpiry';
import { when } from './kit';

const problems = { SIGN_IN: 'Cannot sign in', LOAD: 'Page will not open', SAVE: 'Cannot save', RESULT: 'Wrong result', SYNC: 'Updates missing', OTHER: 'Another problem' };

export function EngineeringReport({ ticket, app, busy, prepare }) {
  const [symptom, setSymptom] = useState('');
  const [issued, setIssued] = useState(null);
  const [message, setMessage] = useState('');
  const prepareButton = useRef(null);
  const codePanel = useRef(null);
  const expire = useCallback(() => {
    if (codePanel.current?.contains(document.activeElement)) prepareButton.current?.focus();
    setIssued(null);
    setMessage('The code expired. Check with the engineer before preparing a fresh code.');
  }, []);
  useHandoverExpiry(issued?.deadline, expire);
  const current = issued && ticket.engineeringConsentAt && issued.version === ticket.updatedAt;
  // Drop the old code before rendering a different ticket version.
  if (issued && !current) {
    setIssued(null);
    setMessage('The ticket changed. Check the latest details before preparing another code.');
  }
  const copy = current && !busy ? issued.code : '';
  const generate = () => {
    setIssued(null);
    setMessage('');
    prepare(symptom, result => result.deadline > Date.now() ? setIssued(result) : expire());
  };
  const copyReport = async () => {
    if (!copy || issued.deadline <= Date.now()) return expire();
    let feedback;
    try {
      await navigator.clipboard.writeText(copy);
      feedback = 'Copied. Share only with the engineer handling this issue.';
    } catch {
      feedback = 'Select the code below and copy it manually.';
    }
    // A clipboard permission prompt can outlast the code or a refresh.
    if (issued.deadline > Date.now()) setIssued(previous => previous === issued ? { ...previous, feedback } : previous);
  };
  return <Panel title="Engineering handover">
    {!ticket.engineeringConsentAt ? <p className="ws-card-blurb">The client hasn’t agreed to share a report. If needed, ask them to open Engineering reports on this ticket in Admin Centre. Refresh the ticket after they decide.</p> :
      <div className="grid gap-3">
        <p className="ws-card-blurb">The client agreed to share {ticket.code}, {app || 'the selected app'}, the report time, problem type and any error code. The conversation and private notes stay here.</p>
        <label className="grid gap-1 text-sm">Problem type
          <select className="ui-select" value={symptom} disabled={busy} onChange={e => { setSymptom(e.target.value); setIssued(null); setMessage(''); }}>
            <option value="">Choose a problem</option>
            {Object.entries(problems).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <button type="button" ref={prepareButton} className="ws-btn ws-btn--quiet" disabled={busy || !symptom} onClick={generate}>{copy ? 'Prepare fresh code' : 'Prepare handover'}</button>
        {ticket.handoverAt && <span className="ws-item-sub">Last prepared {when(ticket.handoverAt)}. Delivery is manual.</span>}
        {copy && <div ref={codePanel} className="grid min-w-0 gap-3">
          <p className="ws-card-blurb" role="status">Code ready for {ticket.code}. Share privately with the engineer before {handoverTime(issued.deadline)}. Copying sends nothing.</p>
          <p className="ws-card-blurb">In Console, open Monitoring &amp; fixes and choose Link a support ticket. Keep this ticket active until the client checks the fix.</p>
          <button type="button" className="ws-btn ws-btn--primary" onClick={copyReport}>Copy handover code</button>
          <details><summary>View code for manual copy</summary>
            <textarea aria-label="Handover code" className="ui-input" rows={4} readOnly onFocus={e => issued.deadline > Date.now() ? e.target.select() : expire()} value={copy} />
          </details>
          {issued.feedback && <p role="status" className="ws-card-blurb">{issued.feedback}</p>}
        </div>}
        {!busy && message && <p role="status" className="ws-card-blurb">{message}</p>}
      </div>}
  </Panel>;
}
