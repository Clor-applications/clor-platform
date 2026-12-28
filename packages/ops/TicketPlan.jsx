import React, { useState, useEffect, useRef } from 'react';
import { opsTicketOwners, opsPlanTicket, opsTicket } from './api';
import { ticketActions, ticketDeadline } from './ticketActions';
import './ticket-plan.css';

// datetime-local has no offset. Always edit the same IST minute shown in My work.
const istMinute = value => new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16);

export default function TicketPlan({ ticket, me, canAct, busy, refreshing, run }) {
  const { id, updatedAt: reviewedAt, followUp, assignedTo } = ticket;
  const [review, setReview] = useState('');
  const heading = useRef(null);
  const returnTo = useRef('');
  const remove = useRef(null);
  const submit = useRef(null);
  useEffect(() => {
    if (review) heading.current?.focus();
    else if (returnTo.current === 'clear') remove.current?.focus();
    else if (returnTo.current === 'schedule') submit.current?.focus();
  }, [review]);
  const [owners, setOwners] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recheck, setRecheck] = useState(null);
  const [owner, setOwner] = useState(assignedTo?.id || '');
  const [task, setTask] = useState(followUp?.action || '');
  const [time, setTime] = useState(followUp ? istMinute(followUp.dueAt) : '');
  const selected = owners?.find(person => person.id === owner);
  const due = time ? Date.parse(time + '+05:30') : NaN;
  const valid = due > Date.now();
  const billing = ticket.category === 'BILLING';
  const load = async (callback = false) => {
    setTask(callback ? 'CALL' : followUp?.action || '');
    setLoading(true);
    setError('');
    try {
      const result = await opsTicketOwners(id);
      if (!result.owners?.length) setError('No eligible staff found. Ask an Ops owner to check Support access.');
      else setOwners(result.owners);
    } catch {
      setError('Could not load the Support team. Try again or ask an Ops owner for help.');
    } finally {
      setLoading(false);
    }
  };
  const clear = review === 'clear';
  const ask = mode => {
    returnTo.current = mode;
    setReview(mode);
  };
  const save = () => {
    if (busy || recheck || !review) return;
    if (!clear && due <= Date.now()) {
      setReview('');
      return;
    }
    const next = clear ? { action: 'clear', reviewedAt } : {
      action: 'schedule', assignedOperatorId: owner, task, dueAt: new Date(due).toISOString(), reviewedAt,
    };
    run(async () => {
      try {
        return await opsPlanTicket(id, next);
      } catch (e) {
        setReview('');
        setRecheck(next);
        setError(e.status === 409 ? 'The ticket or team changed. Refresh and review the current owner and deadline.'
          : 'The follow-up could not be confirmed. Refresh the ticket before trying again.');
        throw e;
      }
    }, clear ? 'Follow-up removed. The ticket is still open.' : 'Follow-up saved in My work for ' + selected.name + '. No message was sent.');
  };
  const checkLatest = () => run(async () => {
    const fresh = await opsTicket(id);
    if (fresh?.id !== id || fresh.account?.id !== ticket.account.id) return fresh;
    setError('');
    setRecheck(null);
    setOwners(null);
    setTask(fresh.followUp?.action || '');
    setOwner(fresh.assignedTo?.id || '');
    setTime(fresh.followUp ? istMinute(fresh.followUp.dueAt) : '');
    return fresh;
  }, fresh => {
    if (recheck.action === 'clear' && !fresh.followUp) return 'Checked the ticket. No staff follow-up is scheduled.';
    if (recheck.action === 'schedule' && fresh.assignedTo?.id === recheck.assignedOperatorId &&
      fresh.followUp?.action === recheck.task && Date.parse(fresh.followUp.dueAt) === Date.parse(recheck.dueAt)) {
      return 'The current follow-up matches the owner, action and time you selected. No message was sent by this check.';
    }
    return 'The current ticket does not match your change. Check the latest reply, owner and deadline before acting.';
  }, 'refresh');
  if (!canAct && !followUp) return null;
  if (review) return <section className="ops-ticket-plan" aria-label="Review staff follow-up">
    <h3 tabIndex={-1} ref={heading} className="ws-h3">{clear ? 'Remove' : 'Save'} follow-up for {ticket.code}?</h3>
    <strong>{ticketActions[clear ? followUp.action : task]}</strong>
    <p>{ticketDeadline(clear ? followUp.dueAt : due)}</p>
    {clear ? <p>The ticket stays open with {assignedTo?.name || 'the current owner'}. Only the follow-up is removed.</p> : <>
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
      {busy ? 'Saving…' : clear ? 'Confirm removal' : 'Save follow-up'}
    </button>
  </section>;
  return <section className="ops-ticket-plan" aria-label="Staff follow-up">
    {followUp && <div>
      <strong>{ticketActions[followUp.action]}</strong>
      <p>{Date.parse(followUp.dueAt) <= Date.now() && <strong>Overdue · </strong>}{ticketDeadline(followUp.dueAt)}</p>
      <p>{canAct ? 'Update the plan to hand it over. Remove the follow-up before releasing the ticket.' : 'Ask Support to change this follow-up.'}</p>
    </div>}
    {error && <p role="alert">{error}</p>}
    {canAct && (recheck ? <button type="button" disabled={refreshing} className="ws-btn ws-btn--quiet" onClick={checkLatest}>
      Check latest ticket
    </button> : !owners ? <>
      {billing && !followUp && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || loading} onClick={() => load(true)}>
        Plan one callback
      </button>}
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || loading} onClick={() => load()}>
        {loading ? 'Checking team…' : error ? 'Try again' : followUp ? 'Edit follow-up' : 'Plan follow-up'}
      </button>
    </> :
      <form onSubmit={event => { event.preventDefault(); ask('schedule'); }}>
        <label htmlFor="tk-owner">Who will follow up?</label>
        <select className="ui-select" id="tk-owner" disabled={busy} value={selected ? owner : ''} onChange={e => setOwner(e.target.value)}>
          <option value="">Choose a teammate</option>
          {owners.map(person => <option key={person.id} value={person.id}>{person.name}{person.id === me.user.id ? ' (you)' : ''}</option>)}
        </select>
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
        <button ref={submit} type="submit" className="ws-btn ws-btn--primary" disabled={busy || !selected || !valid || !task}>Review follow-up</button>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => {
          setOwners(null);
          setTask(followUp?.action || '');
          setTime(followUp ? istMinute(followUp.dueAt) : '');
          setOwner(assignedTo?.id || '');
        }}>Cancel</button>
      </form>)}
    {canAct && followUp && !owners && !recheck && <button type="button" disabled={busy || loading} className="ws-btn ws-btn--quiet" ref={remove} onClick={() => ask('clear')}>Remove follow-up</button>}
  </section>;
}
