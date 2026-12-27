import React, { useLayoutEffect, useRef, useState } from 'react';
import { api } from './api';
import { readStatus } from './useStatusCheck';
import { Notice } from './kit';

export function IncidentLinkSuccess({ incidentId, children }) {
  const link = useRef(null);
  useLayoutEffect(() => { link.current?.focus(); }, []);
  return <Notice tone="ok">{children} <a ref={link} className="con-link" href={'/monitoring?incident=' + encodeURIComponent(incidentId)}>Open incident</a></Notice>;
}

// A missing receipt is not a failed write. Only read the original incident.
// Match the same fields the incident store uses to identify duplicate links.
export default function IncidentLinkCheck({ incidentId, ticket, requestId, at, onFound, onLeave }) {
  const [status, setStatus] = useState('');
  const button = useRef(null);
  useLayoutEffect(() => { button.current?.focus(); }, []);
  async function check() {
    if (status === 'checking') return;
    setStatus('checking');
    let incident;
    try {
      const { value: result } = await readStatus(api.incidents);
      incident = result?.incidents?.find(item => item.id === incidentId);
      if (!Array.isArray(incident?.events)) throw new Error();
    } catch {
      setStatus('unavailable');
      return;
    }
    const found = incident.events.some(event => ticket
      ? event.kind === 'SUPPORT' && event.code === ticket
      : event.kind === 'REQUEST' && event.requestId === requestId && event.request?.at === at);
    if (found) onFound();
    else setStatus('missing');
  }
  return <div className="con-incident-link-check">
    <Notice>{status === 'checking' ? 'Checking the incident…'
      : status === 'missing' ? 'The incident does not show this link yet. Check again or ask the engineer on duty to confirm before trying again.'
      : status === 'unavailable' ? 'Could not check the incident. Check again or ask the engineer on duty before repeating the link.'
      : 'The link is unconfirmed. Check the incident before trying again. This check only reads the record.'}</Notice>
    <p>{ticket || requestId} · <a className="con-link" href={'/monitoring?incident=' + encodeURIComponent(incidentId)}>Open incident</a></p>
    <button ref={button} type="button" aria-disabled={status === 'checking'} className="ui-btn ui-btn-secondary" onClick={check}>Check incident</button>
    {['missing', 'unavailable'].includes(status) && <button type="button" className="con-link con-request-example" onClick={onLeave}>Leave unconfirmed</button>}
  </div>;
}
