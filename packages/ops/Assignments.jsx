import React, { useEffect, useState } from 'react';
import { istDay } from '@ui/utils/dates';
import { useBeforeDeadline } from './useBeforeDeadline';
import useRequest from '@ui/components/ui/useRequest';
import { AgentActivity, Escalations, Responsibilities } from './Responsibilities';
import { TeamManager } from './TeamManager';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAssignments, opsAssignmentCommand } from './api';
import { Err, Loading, errorWords, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
const agents = {
  onboarding: ['Onboarding', 'Find trials opened 7–30 days ago with incomplete company setup or no return after day one.'],
  trial: ['Trial follow-up', 'Track trials ending within seven days, recently ended trials and promised follow-ups.'],
  renewal: ['Renewals', 'Check upcoming or overdue renewals and flag exceptions for your review.'],
};
const steps = {
  setup: ['Company setup is incomplete', 'Check whether the owner needs help creating the first company.', 'overview'],
  access: ['No return after day one', 'Review sign-in access and check whether the owner needs a walkthrough.', 'users'],
  ending: ['Trial ending', 'Check activation and open questions before discussing a plan.', 'subscription'],
  ended: ['Trial ended', 'Review the trial outcome and decide whether to follow up.', 'subscription'],
  renewal: ['Renewal due', 'Check the renewal date and payment status before following up.', 'subscription'],
  exception: ['Renewal needs a decision', 'Resolve billing or offer changes before requesting payment.', 'subscription'],
};
const date = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const pageSize = 6;
const interval = 15 * 60_000;
// Match the server's assignmentCounts cut-off, including the start of a new day in India.
function fullCheckDeadline(lastRun) {
  const at = Date.parse(lastRun);
  if (!Number.isFinite(at) || at > Date.now()) return 0;
  const midnight = Date.parse(istDay(at) + 'T00:00:00+05:30') + 86400000;
  return Math.min(at + 2 * interval, midnight);
}

export function Assignments({ go, expanded, expand, inbox }) {
  const { data, setData, error, reload, refreshing } = useRequest(opsAssignments, []);
  const current = useBeforeDeadline(fullCheckDeadline(data?.lastRun));
  const [automation, setAutomation] = useState(null);
  const [edits, setEdits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [conflict, setConflict] = useState(false);
  const locked = busy || refreshing || conflict;
  useEffect(() => {
    if (locked || edits || automation || error) return;
    const timer = setInterval(() => { setNotice(''); reload(); }, interval);
    return () => clearInterval(timer);
  }, [locked, edits, automation, error, reload]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'check delegated work')}</Err>;
  if (!data) return <Loading />;
  const active = Object.values(data.grants).some(Boolean);
  const grants = edits || data.grants;
  const dirty = edits !== null || automation !== null;
  const tasks = data.open.filter(t => filter === 'all' || filter === t.agent);
  const start = Math.min(page, Math.max(0, Math.ceil(tasks.length / pageSize) - 1)) * pageSize;

  async function command(body) {
    if (locked || (edits && body.action !== 'delegate') || (automation && body.action !== 'automate')) return;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const result = await opsAssignmentCommand({ ...body, revision: data.revision });
      setData(result);
      setEdits(null);
      setAutomation(null);
      if (body.action === 'dispatch') return result;
      setNotice(body.action === 'automate' ? 'Responsibilities saved. The team has checked the current cases.' :
        body.action === 'review' ? 'Review recorded. No contact was logged.' :
        body.action === 'delegate' ? 'Assignments saved. The task list is up to date.' : 'Checks complete. ' + result.open.length + ' open tasks.');
    } catch (e) {
      setProblem(errorWords(e, 'update delegated work'));
      if (e?.status === 409) setConflict(true);
      if (e?.status === 403) { setData(null); reload(); }
    } finally { setBusy(false); }
  }

  function select(agent) {
    setFilter(agent);
    setPage(0);
    setNotice('');
  }

  function ask(event) {
    event.preventDefault();
    const words = query.trim().toLowerCase().replace(/[?.!]+$/, '');
    if (!words || locked || dirty) return;
    setQuery('');
    if (words === 'run checks' && active) return command({ action: 'run' });
    const view = /^(?:show |list )?(onboarding|trials?|renewals?|all tasks|daily report)$/.exec(words)?.[1];
    if (!view) return setNotice('Try “show trials”, “show renewals”, “onboarding” or “daily report”. No changes made.');
    const agent = view.startsWith('trial') ? 'trial' : view.startsWith('renewal') ? 'renewal' : view === 'onboarding' ? view : 'all';
    select(agent);
    const rows = data.report.filter(r => agent === 'all' || agent === r.agent);
    const sum = field => rows.reduce((total, r) => total + (r[field] || 0), 0);
    setNotice(sum('open') + ' open. ' + (sum('watching') ? sum('watching') + ' with agents. ' : '') + 'Today the team created ' + sum('created') + ' and closed ' + sum('closed') + '. You and other owners reviewed ' + sum('reviewed') + '.');
  }

  const delayed = active && !current;
  const retry = conflict && <button type="button" className={quiet} onClick={() => {
    setEdits(null); setAutomation(null); setProblem(''); setConflict(false); reload();
  }}>Discard edits and reload</button>;
  if (!expanded) return <div className="ai-manager"><Panel title="AI manager">
    <Escalations open={data.open} go={go} steps={steps} />
    {inbox?.data.team && <TeamManager key={data.switchRevision + ':' + data.revision}
      inbox={inbox} assignments={{ ...data, delayed }} steps={steps} go={go} locked={locked} command={command} />}
    <Err>{problem}</Err>
    {retry}
    <div className="ai-task-summary">
      <span>{delayed ? 'Team checks are overdue. Review tasks to run a fresh check.' : active ? data.open.length + ' for your review · ' + (data.watching?.length || 0) + ' with agents' : 'Delegate onboarding, trial and renewal checks to your team.'}</span>
      <button type="button" className={quiet} onClick={expand}>{active ? 'Review tasks' : 'Choose assignments'}</button>
    </div>
  </Panel></div>;

  return <>
    <Panel title="Delegate work">
      <p className="ws-card-blurb">Choose what the team checks every 15 minutes while the server is awake. It creates and clears internal tasks. Only you decide whether to contact a customer or change a plan.</p>
      {Object.entries(agents).map(([key, [name, help]]) => <label key={key} className="flex items-start gap-2">
        <input type="checkbox" aria-label={name} checked={grants[key]} disabled={locked || Boolean(automation)}
          onChange={e => {
            const next = { ...grants, [key]: e.target.checked };
            setEdits(Object.keys(agents).some(a => next[a] !== data.grants[a]) ? next : null);
            setNotice('');
          }} />
        <span><strong>{name}</strong><span className="block ws-item-sub">{help}</span></span>
      </label>)}
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className={primary} disabled={!edits || locked} onClick={() => command({ action: 'delegate', grants })}>Save assignments</button>
        {edits && <button type="button" className={quiet} disabled={locked} onClick={() => setEdits(null)}>Cancel</button>}
        {active && <button type="button" className={quiet} disabled={dirty || locked} onClick={() => command({ action: 'run' })}>Run checks now</button>}
        {data.lastRun && <span className="ws-item-sub">Last check · {when(data.lastRun)}</span>}
      </div>
      {delayed && <p role="alert">No successful check in the last 30 minutes. Run checks now to find new tasks.</p>}
      <Err>{problem}</Err>
      {retry}
      {busy && <p role="status">Checking current records…</p>}
      {notice && !active && <p role="status">{notice}</p>}
    </Panel>
    {active && data.managed && <Responsibilities data={data} edits={automation} edit={next => {
      setAutomation(next); setNotice('');
    }} disabled={locked || Boolean(edits)} command={command} />}
    <AgentActivity data={data} steps={steps} go={go} />
    {active && <>
      <Panel title="Daily report · IST">
        <form onSubmit={ask} className="flex gap-2">
          <input aria-label="Ask the team" placeholder="Show trials, show renewals, onboarding, daily report or run checks" className="ui-input min-w-0 flex-1"
            value={query} maxLength={100} disabled={dirty || locked} onChange={e => setQuery(e.target.value)} />
          <button type="submit" className={quiet} disabled={!query.trim() || dirty || locked}>Ask</button>
        </form>
        {notice && <p role="status">{notice}</p>}
        <div className="ws-table-wrap"><table className="ws-table ops-stack">
          <thead><tr>{['Agent', 'For review', 'Monitoring', 'Created', 'Reviewed', 'Auto-closed', 'Verified'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{data.report.map(r => <tr key={r.agent}>
            <th scope="row">{agents[r.agent][0]}</th>
            <td data-label="For review">{r.open}</td><td data-label="Monitoring">{r.watching ?? 0}</td>
            <td data-label="Created">{r.created}</td>
            <td data-label="Reviewed">{r.reviewed}</td><td data-label="Auto-closed">{r.closed}</td><td data-label="Verified">{r.completed ?? 0}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="ws-item-sub">Verified outcomes are included in auto-closures. Other closures can include holds or cancellations.</p>
      </Panel>
      <Panel title="For your review">
        <div className="flex flex-wrap gap-2">
          {['all', ...Object.keys(agents)].map(key => <button key={key} type="button" aria-pressed={filter === key}
            className={filter === key ? primary : quiet} onClick={() => select(key)}>{key === 'all' ? 'All tasks' : agents[key][0]}</button>)}
        </div>
        {tasks.length ? <ul className="ws-list">{tasks.slice(start, start + pageSize).map(t => {
          const [reason, instruction, tab] = steps[t.reason];
          return <li key={t.id} className="ws-item flex-wrap justify-between">
            <div><button className="ws-name-link" type="button" onClick={() => go('customers', {}, t.accountId, tab)}>{t.name || 'Open customer'}</button>
              {t.escalatedAt && <p className="font-semibold">Escalated · {when(t.escalatedAt)} IST</p>}
              <p>{reason} · {date(t.dueAt)}</p><p className="ws-item-sub">{instruction}</p>
            </div>
            <button type="button" className={quiet} disabled={dirty || locked} onClick={() => command({
              action: 'review', id: t.id, updatedAt: t.updatedAt,
            })}>Mark reviewed</button>
          </li>;
        })}</ul> : <p className="ws-card-blurb">No open tasks in this view.</p>}
        {tasks.length > pageSize && <div className="flex gap-2">
          <button type="button" className={quiet} disabled={!start} onClick={() => setPage(start / pageSize - 1)}>Previous</button>
          <button type="button" className={quiet} disabled={start + pageSize >= tasks.length} onClick={() => setPage(start / pageSize + 1)}>Next</button>
        </div>}
      </Panel>
    </>}
  </>;
}
