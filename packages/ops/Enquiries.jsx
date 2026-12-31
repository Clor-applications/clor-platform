import React, { useEffect, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsEnquiries, opsPlanTicket, opsSetDemoStatus } from './api';
import { Err, Loading, countsChanged, day, errorWords, when } from './kit';
import { DraftReview } from './OpsAssistants';
import { SupportDraft } from './SupportDraft';
import { ticketActions } from './ticketActions';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
const desks = {
  sales: ['Sales', 'Sales enquiries'],
  support: ['Support', 'Support follow-ups'],
  salesReview: ['Unscheduled leads', 'Unscheduled leads'],
  supportReview: ['Overdue tickets', 'Overdue tickets'],
};
const leadSteps = {
  NEW: 'Ask what time suits them for a demo.',
  CONTACTED: 'Check whether they still need a walkthrough.',
  DEMO_DONE: 'Ask what questions remain after the demo.',
};

function nextTime(row, sales) {
  const minutes = sales ? 1440 : row.priority === 'URGENT' ? 30 : row.priority === 'HIGH' ? 120 : 240;
  return new Date(Date.now() + (330 + minutes) * 60000).toISOString().slice(0, sales ? 10 : 16);
}

function FollowUp({ row, sales, operator, cancel, saved, failed, busy, setBusy }) {
  const [time, setTime] = useState(() => nextTime(row, sales));
  const [invalid, setInvalid] = useState(false);
  const task = row.task || 'REPLY';
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const due = Date.parse(time + (sales ? 'T00:00:00' : '') + '+05:30');
    if (!Number.isFinite(due) || due <= Date.now()) return setInvalid(true);
    const at = new Date(due).toISOString();
    setBusy(true);
    try {
      const result = sales ? (await opsSetDemoStatus(row.id, {
        assignedToUserId: operator, reviewedAt: row.updatedAt, followUpAt: at,
      })).request : (await opsPlanTicket(row.id, {
        action: 'schedule', assignedOperatorId: operator, reviewedAt: row.updatedAt, task, dueAt: at,
      })).ticket;
      const confirmed = sales ? result?.assignedToUserId === operator && Date.parse(result.followUpAt) === due :
        result?.assignedTo?.id === operator && result.followUp?.action === task && Date.parse(result.followUp.dueAt) === due;
      if (!confirmed || result.id !== row.id) throw new Error();
      countsChanged();
      saved(row.title + ' · Saved in My work for ' + (sales ? day(at) : when(at)) + ' IST. No contact was logged or sent.');
    } catch (e) {
      failed(e.status === 409 ? 'This record changed. Refresh and check its owner and follow-up before trying again.' :
        'Could not confirm the follow-up. Refresh and check My work before trying again.');
    } finally { setBusy(false); }
  }
  return <form className="grid gap-2" onSubmit={save}>
    <p>{row.mine ? 'Keep this with me.' : 'Assign this to me.'} {sales ? 'Schedule a sales callback.' : ticketActions[task] + '.'}
      {row.followUpAt && ' This replaces the current deadline.'} Nothing will be sent.</p>
    <div className="flex flex-wrap gap-2 items-center">
      <label>Follow-up {sales ? 'day' : 'time'} (IST)
        <input className="ui-input" required type={sales ? 'date' : 'datetime-local'} value={time} disabled={busy}
          onChange={e => { setTime(e.target.value); setInvalid(false); }} />
      </label>
      <button type="submit" className={primary} disabled={busy || !time}>{busy ? 'Saving…' : 'Save in My work'}</button>
      <button type="button" className={quiet} disabled={busy} onClick={cancel}>Cancel</button>
    </div>
    {invalid && <p role="alert">Choose a future {sales ? 'day' : 'time'} in India.</p>}
  </form>;
}

function Queue({ data, reload, go, me, page, setPage, preview, disabled, panel }) {
  const [editing, setEditing] = useState('');
  const [suggesting, setSuggesting] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const salesReview = data.kind === 'salesReview';
  const supportReview = data.kind === 'supportReview';
  const sales = salesReview || data.kind === 'sales';
  const locked = Boolean(disabled || busy || editing || suggesting);
  useEffect(() => {
    if (locked || problem) return;
    const timer = setInterval(reload, 60_000);
    return () => clearInterval(timer);
  }, [locked, problem, reload]);
  const refresh = () => { setProblem(''); setNotice(''); reload(); };
  return <>
    {panel}
    <Panel title={desks[data.kind][1]} action={
      <button type="button" className={quiet} onClick={refresh} disabled={locked}>Refresh queue</button>}>
      <p className="ws-card-blurb">
        {salesReview ? 'No next step after 24 hours.' : supportReview ? 'Late replies and overdue tasks across Support.' :
          'Your work and unassigned enquiries.'} Updated {when(data.at)} IST.
        {data.kind === 'sales' && ' Drafts omit prices.'}
        {data.kind === 'support' && ' Suggestions use the company’s draft allowance.'}
      </p>
      {notice && <p role="status">{notice}</p>}
      <Err>{problem}</Err>
      {!data.items.length && <p className="ws-item-sub">{data.unavailable ? 'No current check. See the agent schedule.' :
        page ? 'No more items on this page.' : 'Nothing due in this queue.'}</p>}
      <ul className="ws-list">{data.items.map(row => {
        const open = () => go(sales ? 'demos' : 'tickets', {}, row.id);
        const blocked = Boolean(locked || problem);
        const timing = salesReview ? 'Last updated ' + when(row.updatedAt) :
          supportReview ? 'Due ' + when(row.deadline) : row.followUpAt ? 'Due ' + (sales ? day(row.followUpAt) : when(row.followUpAt)) :
          'Received ' + when(row.receivedAt);
        return <li key={row.id} className="grid gap-2 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="ws-name-link" onClick={open}>{row.title || 'Open enquiry'}</button>
            {row.priority && <span className={row.priority === 'URGENT' ? 'ws-pill ws-pill--warn' : 'ws-pill'}>{row.priority}</span>}
            <span className="ws-item-sub">{[row.products, row.delegated ? 'Assigned to staff' : row.mine ? 'Mine' : 'Unassigned', timing + ' IST'].filter(Boolean).join(' · ')}</span>
          </div>
          <p>{salesReview ? (row.status === 'DEMO_DONE' ? 'Demo completed' : 'Contacted') :
            sales ? leadSteps[row.status] : ticketActions[row.task] || (supportReview ? 'Reply overdue' : 'Review the latest customer message.')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {sales && !salesReview && (row.held ? <span className="ws-item-sub">Check contact preferences</span> : row.reviewed ? <span className="ws-item-sub">Draft reviewed today · Check follow-up</span> :
              <button type="button" className={quiet} disabled={blocked} onClick={() => preview('sales', { ...row, company: row.title })}>Preview sales draft</button>)}
            <button type="button" className={quiet} onClick={open}>{sales ? 'View enquiry' : 'Open ticket'}</button>
            {me.user?.id && !row.delegated && <button type="button" className={quiet} disabled={blocked}
              onClick={() => { setNotice(''); setEditing(row.id); }}>{row.followUpAt ? 'Reschedule' : 'Plan follow-up'}</button>}
          </div>
          {!sales && row.canDraft && <SupportDraft key={row.updatedAt} ticket={row} continueInTicket={open}
            disabled={blocked && suggesting !== row.id} onActive={yes => setSuggesting(yes ? row.id : '')} />}
          {editing === row.id && <FollowUp row={row} sales={sales} operator={me.user.id} busy={busy} setBusy={setBusy}
            cancel={() => setEditing('')} failed={message => { setEditing(''); setProblem(message); }}
            saved={message => { setEditing(''); setNotice(message); reload(); }} />}
        </li>;
      })}</ul>
      {(page > 0 || data.more) && <div className="flex gap-2">
        <button type="button" className={quiet} disabled={locked || !page} onClick={() => setPage(page - 1)}>Previous</button>
        <button type="button" className={quiet} disabled={locked || !data.more} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </Panel>
  </>;
}

export function EnquiryDesk({ kind, go, me }) {
  const [page, setPage] = useState(0);
  const { data, refreshing, reload, error } = useRequest(() => opsEnquiries(kind, page), [kind, page]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load enquiries')}</Err>;
  if (!data || data.page !== page || data.kind !== kind) return <Loading />;
  const props = { data, reload, go, me, page, setPage };
  return kind === 'sales' ? <DraftReview data={data} refreshing={refreshing} reload={reload}>
    {review => <Queue {...props} {...review} />}
  </DraftReview> : <Queue {...props} disabled={refreshing} />;
}

export function Enquiries({ me, go, initial = 'sales' }) {
  const [kind, setKind] = useState(me.role === 'SUPER_ADMIN' ? initial : me.role.toLowerCase());
  return <>
    {me.role === 'SUPER_ADMIN' && <div className="flex flex-wrap gap-2" role="group" aria-label="Enquiry team">
      {Object.keys(desks).map(k => <button key={k} type="button" className={kind === k ? primary : quiet}
        aria-pressed={kind === k} onClick={() => setKind(k)}>{desks[k][0]}</button>)}
    </div>}
    <EnquiryDesk key={kind} kind={kind} me={me} go={go} />
  </>;
}
