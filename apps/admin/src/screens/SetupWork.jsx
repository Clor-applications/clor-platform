import React, { useState } from 'react';
import { followUpText } from './setupFollowUp';

const ticketState = { OPEN: 'With CLOR', WAITING: 'CLOR replied', SOLVED: 'Solved', CLOSED: 'Closed' };

export function StepWork({ work, step, done, openTicket, feedback }) {
  const row = work.data?.steps.find(item => item.step === step);
  if (!row) return null;
  const owner = work.data.members.find(person => person.id === row.ownerId);
  const { ticket } = row;
  const guidance = followUpText(row, done);
  return <div className="ws-step-work">
    {work.data.readOnly ? <span>{owner ? 'Responsible · ' + owner.name : 'Unassigned'}{row.issue && ' · Blocked'}</span> : <details>
      <summary>
        <span>{owner ? 'Responsible · ' + owner.name : 'Choose someone responsible'}
          {row.issue && <strong> · Blocked</strong>}</span>
        <span className="ws-step-manage">Manage</span>
      </summary>
      <WorkControls key={row.version} row={row} work={work} />
    </details>}
    {guidance && <span>{guidance}</span>}
    {work.notice?.step === step && <span ref={feedback} tabIndex={-1} role="status">{work.notice.text}</span>}
    {ticket && (openTicket
      ? <button type="button" className="ws-btn ws-btn--small" onClick={() => openTicket(ticket.id)}>
        {ticketState[ticket.status] || 'Check support'} · {ticket.code}
      </button>
      : <span>Ask an administrator to check {ticket.code} in Support.</span>)}
  </div>;
}

function WorkControls({ row, work }) {
  const { members, issues, me } = work.data;
  const [owner, setOwner] = useState(row.ownerId || '');
  const [issue, setIssue] = useState(row.issue || '');
  const [review, setReview] = useState(false);
  const [consent, setConsent] = useState(false);
  const save = change => work.save(row, change);
  return <fieldset disabled={work.busy} aria-label="Manage this step">
    <label>Who will follow up?
      <select className="ui-select" value={owner} onChange={e => setOwner(e.target.value)}>
        {!row.ownerId && <option value="">Choose an administrator</option>}
        {members.map(person => <option key={person.id} value={person.id}>{person.name}{me === person.id ? ' (you)' : ''}</option>)}
      </select>
    </label>
    <span>CLOR will try to notify the new administrator. Their access stays the same.</span>
    <button type="button" className="ws-btn ws-btn--small" disabled={!owner || owner === row.ownerId}
      onClick={() => save({ action: 'assign', ownerId: owner })}>Assign step</button>
    <label>What is stopping you?
      <select className="ui-select" value={issue} onChange={e => { setIssue(e.target.value); setReview(false); setConsent(false); }}>
        {!row.issue && <option value="">Choose a problem</option>}
        {Object.entries(issues).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    {issue && <strong>{issues[issue]}</strong>}
    <span>Only your administrators see this here. Saving sends no support request.</span>
    {issue !== row.issue && issue && <button type="button" className="ws-btn ws-btn--small"
      onClick={() => save({ action: 'block', issue })}>Save problem</button>}
    {row.issue && issue === row.issue && <>
      <button type="button" className="ws-btn ws-btn--small" onClick={() => save({ action: 'clear' })}>Clear problem</button>
      <span>Clearing leaves setup progress and any ticket unchanged.</span>
      {row.preview && (!review
        ? <button type="button" className="ws-btn ws-btn--small" onClick={() => setReview(true)}>Review support request</button>
        : <div className="ws-step-review">
          <strong>{row.preview.subject}</strong>
          <span>{row.preview.body}</span>
          <span>CLOR staff can see your account, your name, email and phone on file. The ticket is linked to this company.
            Your account administrators can read it. CLOR will try to alert support and owners by email. This grants no access to your records.</span>
          <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I agree to share this request.</label>
          <button type="button" className="ws-btn ws-btn--primary" disabled={!consent}
            onClick={() => save({ action: 'share', subject: row.preview.subject, body: row.preview.body, consent })}>Send to CLOR</button>
          <button type="button" className="ws-btn ws-btn--small" onClick={() => { setReview(false); setConsent(false); }}>Cancel review</button>
        </div>)}
    </>}
  </fieldset>;
}
