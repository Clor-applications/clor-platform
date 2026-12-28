import React, { useCallback, useRef, useState } from 'react';
import { api } from './api';
import { Notice } from './kit';
import { contactAdvice, contactSummary, serviceName, updateTime } from './operatorStatus';
import { useContactDeadline } from './useContactDeadline';
import { useStatusCheck } from './useStatusCheck';
import useTargetFocus from './useTargetFocus';

const steps = { OPEN: 'Reported', INVESTIGATING: 'Investigating', FIX_IN_PROGRESS: 'Trying a fix', VERIFIED: 'Service check complete' };

function validMatch(row) {
  const contact = row?.contact;
  return typeof row?.id === 'string' && row.id && typeof row.alarmId === 'string'
    && Object.hasOwn(steps, row.step) && Number.isFinite(row.detectedAt) && row.detectedAt > 0
    && typeof row.tested === 'boolean' && (contact === null ||
      (contact?.available === true && typeof contact.name === 'string' && Number.isFinite(contact.nextAt)));
}

function TicketResults({ code, incidents }) {
  const lookup = useCallback(() => api.findTicket(code), [code]);
  const result = useStatusCheck(lookup);
  const { data, loading, error, expired } = result;
  const ok = data?.code === code && typeof data.preview === 'boolean'
    && Array.isArray(data.matches) && data.matches.every(validMatch);
  useContactDeadline(ok ? data.matches : null);
  if (loading) return <p role="status">Checking linked incidents…</p>;
  if (expired || (result.started && incidents.started > result.started)) {
    return <Notice>Check the ticket again before giving an update. The earlier result may be out of date.</Notice>;
  }
  if (error || !ok) return <Notice tone="bad">Could not check this ticket. Try Find incidents again. If the check still fails, ask the engineer on duty.</Notice>;
  const { matches, preview } = data;
  if (typeof incidents.data?.preview === 'boolean' && incidents.data.preview !== preview) {
    return <Notice tone="bad">The incident list and ticket search disagree about practice mode. Refresh alerts and check again before contacting anyone.</Notice>;
  }
  const active = matches.some(row => row.step !== 'VERIFIED');
  return <div className="con-ticket-results">
    <p role="status"><strong>{preview && 'Practice only · '}{code} · {matches.length
      ? matches.length + (data.limited ? '+' : '') + (matches.length === 1 ? ' linked incident' : ' linked incidents')
      : 'No linked incident found'}</strong> · Checked {updateTime(result.started)}</p>
    {preview && <p>These are examples. Keep them here. Do not contact anyone.</p>}
    {!matches.length && !preview && <p>The ticket may still be open. Ask Support to check the number and status in Ops → Tickets → All statuses. Keep the same ticket.</p>}
    {matches.length > 1 && <p>Compare start times. {active ? 'An investigation is still open. Check it first.' : 'An earlier test cannot confirm a later fix.'}</p>}
    {data.limited && <p>Showing up to 50 matches, with open incidents first.</p>}
    {matches.length > 0 && <ul>{matches.map(row => {
      const closed = row.step === 'VERIFIED';
      const listed = !incidents.error && !incidents.loading && incidents.data?.preview === preview
        && incidents.data?.incidents?.some(item => item.id === row.id && item.step === row.step &&
          item.events?.some(event => event.kind === 'SUPPORT' && event.code === code));
      return <li key={row.id}>
        <strong>{serviceName(row.alarmId)} · {steps[row.step]}</strong>
        <p>Started {new Date(row.detectedAt).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        })} IST</p>
        {closed ? <p>{row.tested ? 'Engineering tested this task with sample data.' : 'No test for this ticket was recorded.'}</p>
          : !preview && <p>{row.contact ? contactSummary(row.contact) + ' ' + contactAdvice(row.contact)
            : 'No confirmed contact. Ask the engineer on duty who is investigating and when to check back. If nobody replies, tell your shift lead.'}</p>}
        {listed && <a className="con-link" target="_blank" rel="noreferrer" href={'/monitoring?incident=' + encodeURIComponent(row.id)}>Open incident in a new tab</a>}
        {!listed && !closed && <p>Refresh alerts below to check the current incident list, then search again.</p>}
      </li>;
    })}</ul>}
    {matches.length > 0 && !preview && <p>Console does not show client replies. {active
      ? 'Keep the ticket with Support. Do not promise a fix time.'
      : 'Ask Support whether the original task worked. If it failed, keep the ticket open and tell the engineer which step failed.'}</p>}
  </div>;
}

export default function TicketLookup({ focus, incidents }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState(null);
  const attempt = useRef(0);
  const code = input.trim().toUpperCase();
  const valid = /^T-[1-9][0-9]{0,9}$/.test(code);
  useTargetFocus('monitor-ticket', focus);
  return <section className="con-monitor-panel con-ticket-lookup" aria-labelledby="ticket-lookup-title">
    <h2 id="ticket-lookup-title">Find a linked incident</h2>
    <p id="ticket-hint">Use the Support ticket number only. This checks engineering records without opening customer messages or sending anything.</p>
    <form className="con-request-form" onSubmit={event => {
      event.preventDefault();
      if (valid) setSearch({ code, attempt: ++attempt.current });
    }}>
      <label>Ticket number
        <input id="monitor-ticket" value={input} placeholder="T-123" autoComplete="off" spellCheck={false} aria-describedby="ticket-hint"
          onChange={event => { setSearch(null); setInput(event.target.value); }} />
      </label>
      <button type="submit" className="ui-btn ui-btn-secondary" disabled={!valid}>Find incidents</button>
    </form>
    {input.trim() && !valid && <p role="status">Enter T- followed by the full number, for example T-123. Leave out messages and handover codes.</p>}
    {search && <TicketResults key={search.attempt} code={search.code} incidents={incidents} />}
  </section>;
}
