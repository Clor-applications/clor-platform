import React, { useState } from 'react';
import { updateTime } from './operatorStatus';

export default function IncidentContact({ incident, editable, busy, preview, confirm }) {
  const [minutes, setMinutes] = useState(30);
  const { contact, events } = incident;
  const history = events.filter(event => event.kind === 'CONTACT');
  const takeover = contact && !contact.mine;
  if (!editable && !history.length) return null;
  return <div className="con-contact">
    {editable && <details>
      <summary>{contact?.mine ? 'Set my next update' : takeover ? 'Take over this incident' : 'I’ll handle this incident'}</summary>
      <form onSubmit={event => { event.preventDefault(); confirm(minutes); }}>
        {preview && <p>Practice only. Keep this example here.</p>}
        <p>{takeover ? 'Agree the handover with the current contact or shift lead first. ' : ''}
          Your name and update time will appear in Console. This leaves the incident stage unchanged and sends no messages.</p>
        <label>When will you update the team?
          <select value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
            {[15, 30, 60].map(value => <option key={value} value={value}>In {value} minutes</option>)}
          </select>
        </label>
        <p>Share progress even if the problem continues. Avoid promising a fix by this time.</p>
        <button type="submit" disabled={busy} className="ui-btn ui-btn-secondary con-btn-primary">
          {contact?.mine ? 'Save update time' : takeover ? 'Confirm handover' : 'Confirm I’ll handle it'}
        </button>
      </form>
    </details>}
    {history.length > 0 && <details>
      <summary>Contact history ({history.length})</summary>
      <ol>{history.map(({ actor, at, nextAt }, index) => <li key={index}>
        <strong>{actor}</strong> confirmed at {updateTime(at)} · Update due {updateTime(nextAt)}
      </li>)}</ol>
    </details>}
  </div>;
}
