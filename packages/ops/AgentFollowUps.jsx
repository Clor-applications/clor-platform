import React, { useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAgentFollowUp } from './api';
import { Err, errorWords, when } from './kit';
import { agentLabels } from './teamRequest';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
const outcomes = { clear: 'Queue clear', stopped: 'Stopped', removed: 'Check removed' };
const localTime = date => new Date(+date + 330 * 60000).toISOString().slice(0, 16);

function Progress({ task, paused }) {
  const due = task.due || task.escalatedAt;
  const state = outcomes[task.outcome] || (paused ? 'Paused' : task.escalatedAt ? 'Needs review' :
    due ? 'Check overdue' : 'Tracking');
  return <div className="min-w-0">
    <strong>{agentLabels[task.queue]}</strong>
    <span className={'ml-2 ws-pill' + (due && !task.closedAt ? ' ws-pill--warn' : '')}>{state}</span>
    <p className="ws-item-sub">{task.closedAt ? 'Closed ' + when(task.closedAt) : 'Due ' + when(task.dueAt)} IST</p>
    {task.lastCheckedAt && <p className="ws-item-sub">
      {task.firstCount} initially · {task.lastCount} at last check · {when(task.lastCheckedAt)} IST
    </p>}
  </div>;
}

export function AgentFollowUps({ team, agent, go, reload, refreshing }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const tasks = team.followUps;
  if (!team.enabled || !tasks) return null;
  const belongs = task => !agent || task.agentId === agent.id;
  const active = tasks.active.filter(belongs);
  const recent = tasks.recent.filter(belongs);
  const scheduled = agent?.schedule === 'every15m';
  const available = scheduled ? agent.checks.filter(k => tasks.allowed.includes(k) && !active.some(t => t.queue === k)) : [];
  if (!available.length && !active.length && !recent.length) return null;
  const locked = refreshing || busy;
  function edit(action, task) {
    setProblem('');
    setDraft({ action, task, queue: task?.queue ?? available[0], time: task ? localTime(new Date(task.dueAt)) : '' });
  }
  async function save(e) {
    e.preventDefault();
    if (locked) return;
    const { action, task, time, queue } = draft;
    const due = new Date(time + ':00+05:30');
    if (action !== 'stop' && !(+due > Date.now())) return setProblem('Choose a future deadline in IST.');
    setBusy(true);
    setProblem('');
    try {
      await opsAgentFollowUp(agent.id, {
        action, revision: team.revision, switchRevision: team.switchRevision, assignmentRevision: tasks.assignmentRevision,
        ...(task ? { id: task.id, version: task.version } : { queue }),
        ...(action !== 'stop' && { dueAt: due.toISOString() }),
      });
      setDraft(null);
      reload();
    } catch (err) {
      if (err.status === 409) {
        setDraft(null);
        setProblem('Follow-ups changed. Review the latest list.');
        reload();
      } else setProblem(errorWords(err, 'update this follow-up'));
    } finally { setBusy(false); }
  }
  return <Panel title="Follow-ups" action={<div className="flex flex-wrap gap-2">
    {agent && !draft && <button type="button" className={quiet} disabled={locked} onClick={reload}>Refresh</button>}
    {!draft && available.length > 0 && <button type="button" className={quiet} disabled={locked} onClick={() => edit('start')}>Set deadline</button>}
  </div>}>
    {draft && <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
      {draft.task ? <strong>{draft.action === 'stop' ? 'Stop tracking ' + agentLabels[draft.queue] + '?' : agentLabels[draft.queue]}</strong>
        : <label>Check<select className="ui-input" disabled={locked} value={draft.queue}
          onChange={e => setDraft({ ...draft, queue: e.target.value })}>
          {available.map(k => <option key={k} value={k}>{agentLabels[k]}</option>)}
        </select></label>}
      {draft.action !== 'stop' && <label>Deadline (IST)<input className="ui-input" type="datetime-local" required
        disabled={locked} value={draft.time} onChange={e => setDraft({ ...draft, time: e.target.value })} /></label>}
      <button className={primary} disabled={locked} type="submit">{draft.action === 'stop' ? 'Confirm stop' : 'Save deadline'}</button>
      <button type="button" className={quiet} disabled={locked} onClick={() => { setDraft(null); setProblem(''); }}>Cancel</button>
    </form>}
    <Err>{problem}</Err>
    {active.length > 0 && <ul className="ws-list">{active.map(task => {
      const owner = agent || team.agents.find(a => a.id === task.agentId);
      return <li className="ws-item flex-wrap justify-between gap-2" key={task.id}>
        <Progress task={task} paused={owner?.schedule !== 'every15m'} />
        {!agent ? <button className="ops-link" type="button" onClick={() => go('agents', {}, task.agentId)}>{owner?.name}</button>
          : !draft && <div className="flex flex-wrap gap-2">
            {scheduled && <button className={quiet} type="button" disabled={locked} onClick={() => edit('reschedule', task)}>Reschedule</button>}
            <button className={quiet} type="button" disabled={locked} onClick={() => edit('stop', task)}>Stop tracking</button>
          </div>}
      </li>;
    })}</ul>}
    {recent.length > 0 && <details><summary className="cursor-pointer ws-item-sub">Recent follow-ups ({recent.length})</summary>
      <ul className="ws-list">{recent.map(task => <li className="ws-item flex-wrap justify-between" key={task.id}>
        <Progress task={task} />
        {!agent && <span>{team.agents.find(a => a.id === task.agentId)?.name}</span>}
      </li>)}</ul>
    </details>}
  </Panel>;
}
