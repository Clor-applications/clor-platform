import React from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { when } from './kit';
import { names } from './teamRequest';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const outcomes = {
  setup: ['Company created', 'overview'],
  returned: ['User signed in again', 'users'],
  active: ['Subscription became active', 'subscription'],
  paid: ['Renewal payment verified', 'subscription'],
};

export function Responsibilities({ data, edits, edit, disabled, command }) {
  const saved = data.managed;
  const selected = edits ?? saved;
  function toggle(key) {
    const next = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
    edit(next.length === saved.length && next.every(k => saved.includes(k)) ? null : next);
  }
  return <Panel title="Recurring responsibilities">
    <p className="ws-card-blurb">Let agents monitor routine cases and close internal tasks when progress is verified. They’ll bring exceptions back here. No messages, account changes or payments.</p>
    <p className="ws-item-sub">Onboarding comes back to you after 24 hours without progress. Trials and renewals come back one day before they’re due. Billing exceptions and promised follow-ups that are due appear immediately.</p>
    {Object.keys(data.grants).filter(key => data.grants[key]).map(key =>
      <label key={key} className="flex items-center gap-2">
        <input type="checkbox" disabled={disabled} checked={selected.includes(key)} onChange={() => toggle(key)} />
        Let {names[key]} handle routine cases
      </label>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={disabled || !edits} className="ws-btn ws-btn--primary ws-btn--small"
        onClick={() => command({ action: 'automate', agents: selected, switchRevision: data.switchRevision })}>
        {selected.length || !edits ? 'Save responsibilities' : 'Return all cases to me'}
      </button>
      {edits && <button type="button" disabled={disabled} className={quiet} onClick={() => edit(null)}>Cancel changes</button>}
    </div>
  </Panel>;
}

export function Escalations({ open, steps, go }) {
  const urgent = open.filter(task => task.escalatedAt);
  if (!urgent.length) return null;
  return <div>
    <h3 className="font-semibold">Escalated to you · {urgent.length}</h3>
    <ul className="ws-list">{urgent.slice(0, 3).map(t => {
      const [reason, instruction, tab] = steps[t.reason];
      return <li key={t.id} className="ws-item flex-wrap justify-between">
        <div><strong>{names[t.agent]} · {reason}</strong><p className="ws-item-sub">{instruction}</p></div>
        <button type="button" className={quiet} onClick={() => go('customers', {}, t.accountId, tab)}>{t.name || 'Open customer'}</button>
      </li>;
    })}</ul>
    {urgent.length > 3 && <p className="ws-item-sub">Open Review tasks to see all escalations.</p>}
  </div>;
}

export function AgentActivity({ data, steps, go }) {
  const { watching = [], completions = [] } = data;
  if (!watching.length && !completions.length) return null;
  return <Panel title="Agent activity">
    {watching.length > 0 && <details>
      <summary className="cursor-pointer font-semibold">Monitoring · {watching.length}</summary>
      <ul className="ws-list">{watching.map(t => <li key={t.id} className="ws-item flex-wrap justify-between">
        <div><strong>{names[t.agent]} · {steps[t.reason][0]}</strong>
          <p className="ws-item-sub">Watching since {when(t.watchingAt)} · Escalate by {when(t.escalateAt)} IST</p>
        </div>
        <button type="button" className={quiet} onClick={() => go('customers', {}, t.accountId, steps[t.reason][2])}>{t.name || 'Open customer'}</button>
      </li>)}</ul>
    </details>}
    {completions.length > 0 && <div>
      <h3 className="font-semibold">Verified outcomes</h3>
      <p className="ws-item-sub">Latest ten from the past seven days. The team verified these changes in CLOR.</p>
      <ul className="ws-list">{completions.map(t => {
        const [result, tab] = outcomes[t.outcome];
        return <li key={t.id} className="ws-item flex-wrap justify-between">
          <div><strong>{result}</strong><p className="ws-item-sub">{names[t.agent]} · {when(t.closedAt)} IST</p></div>
          <button type="button" className={quiet} onClick={() => go('customers', {}, t.accountId, tab)}>{t.name || 'Open customer'}</button>
        </li>;
      })}</ul>
    </div>}
  </Panel>;
}
