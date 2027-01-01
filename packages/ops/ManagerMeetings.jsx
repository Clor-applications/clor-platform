import { GoogleDemo } from './GoogleDemo';
import React, { useState } from 'react';
import { demoCalendar, callbackDate } from './demoCalendar';
import { plusDaysIso } from '@ui/utils/dates';
import useRequest from '@ui/components/ui/useRequest';
import { opsCalendarCheck, opsDemoAgenda, opsDemoTeam, opsSetDemoStatus } from './api';
import { countsChanged, day, Err, errorWords, Loading, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';

function CalendarLink({ item }) {
  const calendar = demoCalendar(item);
  return calendar && <a className="ws-name-link" href={'data:text/calendar;charset=utf-8,' + encodeURIComponent(calendar)}
    download="clor-demo.ics" aria-label={'Download calendar file for ' + item.company}>Download .ics</a>;
}

function CalendarCheck({ disabled }) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState('');
  async function verify() {
    setChecking(true);
    setResult('');
    try {
      const { canSync, checkedAt } = await opsCalendarCheck();
      setResult((canSync ? 'Google Calendar confirmed write access' : 'Full access to private demo events is missing') +
        ' · ' + when(checkedAt) + ' IST');
    } catch (err) { setResult(errorWords(err, 'check the calendar connection')); }
    finally { setChecking(false); }
  }
  return <div className="flex gap-2 items-center flex-wrap">
    <button type="button" className={quiet} disabled={disabled || checking} onClick={verify}>
      {checking ? 'Checking permissions…' : 'Check Google Calendar access'}
    </button>
    {result && <span role="status">{result}</span>}
  </div>;
}

export function DemoAgenda({ plan, change, go, disabled }) {
  const { data, error, reload, refreshing } = useRequest(() => opsDemoAgenda(plan.day), [plan.day]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load the demo schedule')}</Err>;
  if (!data || refreshing) return <Loading />;
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <strong>{day(data.date + 'T00:00:00+05:30')} · IST</strong>
      {['today', 'tomorrow'].map(value => <button type="button" key={value} className={quiet} aria-pressed={plan.day === value}
        disabled={disabled} onClick={() => change({ work: 'agenda', day: value })}>{value === 'today' ? 'Today' : 'Tomorrow'}</button>)}
    </div>
    {data.googleCalendar && <CalendarCheck disabled={disabled} />}
    {!data.items.length && <p>No CLOR demos scheduled for this day.</p>}
    <ul className="ws-list">{data.items.map(item => <li key={item.id} className="ws-item flex-wrap gap-2 justify-between">
      <div><strong>{item.company}</strong> {item.products}<p className="ws-item-sub">{when(item.demoAt)} IST · {item.demoMinutes} min</p></div>
      <CalendarLink item={item} />
      <button type="button" className={quiet} disabled={disabled} onClick={() => go('demos', {}, item.id)}>View demo</button>
      {data.googleCalendar && <GoogleDemo key={item.updatedAt} item={item} disabled={disabled} onPull={reload} />}
    </li>)}</ul>
    {plan.google && !data.googleCalendar && <p>Google Calendar is not connected. This schedule shows CLOR demos only.</p>}
    {data.items.length > 0 && <p className="ws-item-sub">Calendar files include a 15-minute reminder. Later changes in CLOR won’t sync.</p>}
    {data.more && <p>Showing the first 25 demos. Open Demo requests for the full schedule.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primary} disabled={disabled} onClick={() => change({ work: 'book', day: plan.day })}>Schedule a demo</button>
      <button type="button" className={quiet} disabled={disabled} onClick={() => go('demos', { view: 'scheduled' })}>All scheduled demos</button>
    </div>
  </>;
}

export function DemoBooking({ row, plan, revision, go, disabled, setRunning, refresh, back }) {
  const { data, error, reload } = useRequest(opsDemoTeam, []);
  const [calendarEnabled, setCalendarEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [date, setDate] = useState(() => plan.day ? plusDaysIso(plan.day === 'tomorrow' ? 1 : 0) : '');
  const [time, setTime] = useState(plan.clock || '');
  const [minutes, setMinutes] = useState(30);
  const [callback, setCallback] = useState(false);
  const [review, setReview] = useState(false);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load available hosts')}</Err>;
  if (!data) return <Loading />;
  const selected = data.team.find(person => person.userId === host);
  const start = Date.parse(date + 'T' + time + ':00+05:30');
  const due = callback && !row.followUpAt ? callbackDate(start, minutes) : null;
  const valid = selected && start > Date.now() && revision;
  const description = selected && Number.isFinite(start) && <p>{row.title} · {selected.name} · {when(start)} IST · {minutes} min</p>;
  async function confirm() {
    if (disabled || !valid || !review || status) return;
    setStatus('saving');
    setRunning(true);
    try {
      const { request, googleCalendar } = await opsSetDemoStatus(row.id, {
        reviewedAt: row.updatedAt, assignedToUserId: host, assistantRevision: revision,
        ...(due && { followUpAt: due }),
        appointment: { at: new Date(start).toISOString(), minutes },
      });
      if (request?.id !== row.id || request.assignedToUserId !== host || Date.parse(request.demoAt) !== start ||
          request.demoMinutes !== minutes || (due && Date.parse(request.followUpAt) !== Date.parse(due))) throw new Error();
      setCalendarEnabled(googleCalendar);
      setStatus('saved');
      countsChanged();
      refresh();
    } catch (e) {
      if (e.code === 'DEMO_OVERLAP') {
        setReview(false);
        setProblem('This host already has a demo at that time. Choose another time or host.');
        setStatus('');
      } else setStatus('unknown');
    } finally { setRunning(false); }
  }
  if (status === 'saved' || status === 'unknown') return <>
    <strong role="status">{status === 'saved' ? 'Demo saved in My work' : 'Booking unconfirmed. Check Demo requests before trying again.'}</strong>
    {description}<p>No invitation was sent.</p>
    {status === 'saved' && <>
      {calendarEnabled && <p>Open the demo request to compare times with Google Calendar.</p>}
      {due && <p>Host follow-up saved for {day(due)} IST.</p>}
      <div><CalendarLink item={{ id: row.id, company: row.title, demoAt: new Date(start).toISOString(), demoMinutes: minutes }} />
        <p className="ws-item-sub">Personal calendar copy with a 15-minute reminder. Later changes won’t sync.</p></div>
    </>}
    <button type="button" className={quiet + ' justify-self-start'} onClick={() => go('demos', {}, row.id)}>Open demo request</button>
  </>;
  return <>
    <strong>{review ? 'Review demo booking' : 'Choose a host and time for ' + row.title}</strong>
    {review ? <>
      {description}
      {due && <p>Also schedule a callback for the host on {day(due)} IST. This date stays fixed if the demo changes.</p>}
      <p>The host will own this enquiry. This reserves a slot in CLOR only. No invitation will be sent.</p>
    </> : <>
      <div className="ai-work-fields">
        <label>Host<select className="ui-select" value={host} onChange={e => setHost(e.target.value)}>
          <option value="">Choose a host</option>
          {data.team.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
        </select></label>
        <label>Demo date (IST)<input className="ui-input" type="date" min={plusDaysIso(0)} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Start time (IST)<input className="ui-input" type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
        <label>Duration<select className="ui-select" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
          {[15, 30, 45, 60, 90, 120].map(n => <option key={n} value={n}>{n} minutes</option>)}
        </select></label>
      </div>
      {!row.followUpAt && <label className="flex items-center gap-2">
        <input type="checkbox" checked={callback} onChange={e => setCallback(e.target.checked)} />
        Schedule a host follow-up the day after the demo
      </label>}
      {problem && <p role="alert">{problem}</p>}
      {!data.team.length && <p role="alert">No hosts are available.</p>}
    </>}
    {row.followUpAt && <p>Existing follow-up stays on {day(row.followUpAt)} IST with the selected host.</p>}
    {date && time && !(start > Date.now()) && <p role="alert">Choose a future time in India.</p>}
    <div className="flex flex-wrap gap-2">
      {review ? <button type="button" className={primary} disabled={disabled || !valid || !!status}
        onClick={confirm}>{status ? 'Booking…' : 'Confirm booking'}</button> :
        <button type="button" className={primary} disabled={disabled || !valid} onClick={() => setReview(true)}>Review booking</button>}
      <button type="button" className={quiet} disabled={disabled} onClick={() => review ? setReview(false) : back()}>{review ? 'Edit booking' : 'Choose another enquiry'}</button>
    </div>
  </>;
}
