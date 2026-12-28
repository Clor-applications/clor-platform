import React, { useState, useLayoutEffect, useRef } from 'react';
import { opsTicketOwners, opsPlanTicket, opsTicket } from './api';
import { ticketActions, ticketDeadline } from './ticketActions';
import './ticket-plan.css';

// datetime-local has no offset. Always edit the same IST minute shown in My work.
const istMinute = value => new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16);

function matchesTransfer(fresh, request, ticket) {
  return fresh?.id === ticket.id && fresh.account?.id === ticket.account.id && Date.parse(fresh.updatedAt) > Date.parse(ticket.updatedAt) &&
    fresh.assignedTo?.id === request.assignedOperatorId && fresh.status === ticket.status &&
    (ticket.followUp ? fresh.followUp?.action === ticket.followUp.action &&
      Date.parse(fresh.followUp.dueAt) === Date.parse(ticket.followUp.dueAt) : fresh.followUp === null);
}

export default function TicketPlan({ ticket, me, canAct, busy, refreshing, run }) {
  const { id, updatedAt: reviewedAt, followUp, assignedTo } = ticket;
  const [review, setReview] = useState('');
  const heading = useRef(null);
  const returnTo = useRef('');
  const remove = useRef(null);
  const submit = useRef(null);
  useLayoutEffect(() => {
    if (review) heading.current?.focus();
    else if (returnTo.current === 'clear') remove.current?.focus();
    else if (returnTo.current === 'schedule' || returnTo.current === 'transfer') submit.current?.focus();
  }, [review]);
  const [owners, setOwners] = useState(null);
  const [loading, setLoading] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [error, setError] = useState('');
  const [recheck, setRecheck] = useState(null);
  const picker = useRef(null);
  const checkButton = useRef(null);
  // The action button disappears while the team lookup completes. Give
  // focus to its replacement before paint unless staff have moved on.
  useLayoutEffect(() => {
    if (refreshing || document.activeElement !== document.body) return;
    if (recheck) checkButton.current?.focus();
    else if (owners && !review) picker.current?.focus();
  }, [owners, recheck, refreshing, review]);
  const [owner, setOwner] = useState(assignedTo?.id || '');
  const [task, setTask] = useState(followUp?.action || '');
  const [time, setTime] = useState(followUp ? istMinute(followUp.dueAt) : '');
  const selected = owners?.find(person => person.id === owner);
  const due = time ? Date.parse(time + '+05:30') : NaN;
  const valid = due > Date.now();
  const billing = ticket.category === 'BILLING';
  const load = async mode => {
    const handover = mode === 'transfer';
    setTransfer(handover);
    setOwner(handover ? '' : assignedTo?.id || '');
    setTask(mode === 'callback' ? 'CALL' : followUp?.action || '');
    setLoading(true);
    setError('');
    try {
      const result = await opsTicketOwners(id);
      const eligible = result.owners?.filter(person => !handover || person.id !== assignedTo?.id);
      if (!eligible?.length) setError('No eligible staff found. Ask an Ops owner to check Support access.');
      else setOwners(eligible);
    } catch {
      setError('Could not load the Support team. Try again or ask an Ops owner for help.');
    } finally {
      setLoading(false);
    }
  };
  const clear = review === 'clear';
  const ask = mode => {
    if (mode === 'clear') setTransfer(false);
    returnTo.current = mode;
    setReview(mode);
  };
  const save = () => {
    if (busy || recheck || !review) return;
    if (!clear && !selected) return;
    if (review === 'schedule' && !(due > Date.now())) {
      setReview('');
      return;
    }
    const next = clear ? { action: 'clear', reviewedAt } : transfer ? {
      action: 'transfer', assignedOperatorId: owner, previousOwnerId: assignedTo?.id ?? null, reviewedAt,
    } : {
      action: 'schedule', assignedOperatorId: owner, task, dueAt: new Date(due).toISOString(), reviewedAt,
    };
    run(async () => {
      try {
        const result = await opsPlanTicket(id, next);
        if (transfer && !matchesTransfer(result?.ticket, next, ticket)) throw new Error('Unconfirmed owner');
        return result;
      } catch (e) {
        setReview('');
        setRecheck(next);
        setError(e.status === 409 ? 'The ticket or team changed. Refresh and review the current owner and deadline.'
          : transfer ? 'Owner change unconfirmed. Choose Check latest ticket before trying again.'
            : 'The follow-up could not be confirmed. Refresh the ticket before trying again.');
        throw e;
      }
    }, clear ? 'Follow-up removed. The ticket is still open.'
      : transfer ? selected.name + ' now owns ' + ticket.code + '. ' + (followUp ? 'The original deadline still applies.' : 'No deadline was added.') + ' No message was sent.'
        : 'Follow-up saved in My work for ' + selected.name + '. No message was sent.');
  };
  const checkLatest = () => run(async () => {
    const fresh = await opsTicket(id);
    if (fresh?.id !== id || fresh.account?.id !== ticket.account.id) return fresh;
    setError('');
    setRecheck(null);
    setTransfer(false);
    setOwners(null);
    setTask(fresh.followUp?.action || '');
    setOwner(fresh.assignedTo?.id || '');
    setTime(fresh.followUp ? istMinute(fresh.followUp.dueAt) : '');
    return fresh;
  }, fresh => {
    if (recheck.action === 'transfer' && matchesTransfer(fresh, recheck, ticket)) {
      return 'Checked ' + ticket.code + '. ' + fresh.assignedTo.name + ' is the owner. The status and follow-up are unchanged. No message was sent by this check.';
    }
    if (recheck.action === 'clear' && !fresh.followUp) return 'Checked the ticket. No staff follow-up is scheduled.';
    if (recheck.action === 'schedule' && fresh.assignedTo?.id === recheck.assignedOperatorId &&
      fresh.followUp?.action === recheck.task && Date.parse(fresh.followUp.dueAt) === Date.parse(recheck.dueAt)) {
      return 'The current follow-up matches the owner, action and time you selected. No message was sent by this check.';
    }
    return 'The current ticket does not match your change. Check the latest reply, owner and deadline before acting.';
  }, 'refresh');
  if (!canAct && !followUp) return null;
  const obligation = followUp ? <>
    <strong>{ticketActions[followUp.action]}</strong>
    <p>{Date.parse(followUp.dueAt) <= Date.now() && <strong>Overdue · </strong>}{ticketDeadline(followUp.dueAt)}</p>
  </> : null;
  if (review) return <section className="ops-ticket-plan" aria-label="Review staff follow-up">
    <h3 tabIndex={-1} ref={heading} className="ws-h3">{transfer ? 'Change owner for ' : clear ? 'Remove follow-up for ' : 'Save follow-up for '}{ticket.code}?</h3>
    {transfer || clear ? obligation : <>
      <strong>{ticketActions[task]}</strong>
      <p>{ticketDeadline(due)}</p>
    </>}
    {transfer ? <>
      <p>Current owner · {assignedTo?.name || 'Unassigned'}</p>
      <p>Next owner · <strong>{selected.name}</strong></p>
      <p>{followUp ? 'The action and deadline stay the same.' : 'No follow-up will be added.'} The ticket stays {ticket.status === 'WAITING' ? 'with the client for a reply' : 'with Support'}.</p>
      <p>No message is sent. {owner !== me.user.id && 'Tell the new owner directly and ask them to check My work.'}</p>
    </> : clear ? <p>The ticket stays open with {assignedTo?.name || 'the current owner'}. Only the follow-up is removed.</p> : <>
      {task === 'CALL' && <p>Use Send reply to confirm the agreed time with the client. Marking the ticket solved removes the call from My work.</p>}
      {owner === assignedTo?.id ? <p>Stays with <strong>{selected.name}</strong></p> : <>
        <p>Current owner · {assignedTo?.name || 'Unassigned'}</p>
        <p>Next owner · <strong>{selected.name}</strong></p>
      </>}
      <p>This {followUp ? 'replaces the previous follow-up' : 'adds the deadline'} in My work. No message is sent.
        {owner !== me.user.id && owner !== assignedTo?.id && ' Tell the new owner directly.'}</p>
    </>}
    <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => setReview('')}>Keep editing</button>
    <button type="button" className="ws-btn ws-btn--primary" disabled={busy} onClick={save}>
      {busy ? 'Saving…' : transfer ? 'Confirm owner' : clear ? 'Confirm removal' : 'Save follow-up'}
    </button>
  </section>;
  return <section className="ops-ticket-plan" aria-label="Staff follow-up">
    {followUp && <div>
      {obligation}
      {!owners && !recheck && <p>{canAct ? 'Hand over the ticket to keep this deadline. Remove the follow-up before releasing the ticket.' : 'Ask Support to change this follow-up.'}</p>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {canAct && (recheck ? <button type="button" ref={checkButton} disabled={refreshing} className="ws-btn ws-btn--quiet" onClick={checkLatest}>
      Check latest ticket
    </button> : !owners ? <>
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || loading} onClick={() => load('transfer')}>
        {loading && transfer ? 'Checking team…' : error && transfer ? 'Retry owner list' : assignedTo ? 'Hand over ticket' : 'Assign ticket'}
      </button>
      {billing && !followUp && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || loading} onClick={() => load('callback')}>
        Plan one callback
      </button>}
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || loading} onClick={() => load()}>
        {loading && !transfer ? 'Checking team…' : error && !transfer ? 'Try again' : followUp ? 'Edit follow-up' : 'Plan follow-up'}
      </button>
    </> :
      <form onSubmit={event => {
        event.preventDefault();
        if (!busy && selected && (transfer || (valid && task))) ask(transfer ? 'transfer' : 'schedule');
      }}>
        <label htmlFor="tk-owner">{transfer ? 'Who will take this ticket?' : 'Who will follow up?'}</label>
        <select ref={picker} className="ui-select" id="tk-owner" disabled={busy} value={selected ? owner : ''} onChange={e => setOwner(e.target.value)}>
          <option value="">Choose a teammate</option>
          {owners.map(person => <option key={person.id} value={person.id}>{person.name}{person.id === me.user.id ? ' (you)' : ''}</option>)}
        </select>
        {transfer ? <p>{followUp ? 'Keep the current action and deadline, even if overdue.' : 'Only the owner changes. No deadline is needed.'}</p> : <>
          <label htmlFor="tk-task">Next action</label>
          <select className="ui-select" id="tk-task" disabled={busy} value={task} onChange={e => setTask(e.target.value)}>
            <option value="">Choose an action</option>
            {Object.entries(ticketActions).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
          {billing && task === 'CALL' && <p>Check the client asked for this call and agree a time. Leave regular follow-ups stopped if they asked for one call. This task leaves renewal and email settings unchanged.</p>}
          <label htmlFor="tk-due">Due in India (IST)</label>
          <input type="datetime-local" className="ui-input" id="tk-due" disabled={busy} value={time} onChange={e => setTime(e.target.value)} />
          {time && !valid && <p role="alert">Choose a future time in India.</p>}
          <p>Staff only. Saving puts this ticket in My work. No message is sent.</p>
        </>}
        <button ref={submit} type="submit" className="ws-btn ws-btn--primary" disabled={busy || !selected || (!transfer && (!valid || !task))}>
          {transfer ? 'Review owner' : 'Review follow-up'}
        </button>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => {
          setTransfer(false);
          setOwners(null);
          setTask(followUp?.action || '');
          setTime(followUp ? istMinute(followUp.dueAt) : '');
          setOwner(assignedTo?.id || '');
        }}>Cancel</button>
      </form>)}
    {canAct && followUp && !owners && !recheck && <button type="button" disabled={busy || loading} className="ws-btn ws-btn--quiet" ref={remove} onClick={() => ask('clear')}>Remove follow-up</button>}
  </section>;
}
