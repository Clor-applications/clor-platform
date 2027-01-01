import React, { useState } from 'react';
import { CalendarDays, ArrowUp, CalendarPlus, Megaphone, MessagesSquare, CalendarClock, ChartNoAxesCombined, ListChecks, Mail, ScanEye } from 'lucide-react';
import { businessRequest } from './businessRequest';
import { ManagerWork } from './ManagerWork';
import { Reference } from './Knowledge';
import { day, errorWords, when } from './kit';
import { agentLabels, names, schedules } from './teamRequest';
import { agentRequest, planAgent } from './agentRequest';
import { opsAssignChecks, opsReportPlan } from './api';
import { largestQueue, planReport } from './teamModel';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
const examples = [
  [ListChecks, 'Priorities', 'What needs my attention?'],
  [MessagesSquare, 'Customer queries', 'Review customer queries'],
  [CalendarPlus, 'Book demo', 'Schedule a demo'],
  [CalendarDays, 'Marketing team', 'Open the digital marketing team'],
  [Megaphone, 'Plan campaign', 'Plan a marketing campaign'],
  [CalendarClock, 'Trials & renewals', 'Check trials and renewals'],
  [Mail, 'Sales follow-up', 'Prepare a sales follow-up'],
  [ChartNoAxesCombined, 'Since morning', 'What changed since morning?'],
  [ScanEye, 'Agent activity', 'What are agents monitoring?'],
];
const reasons = {
  incidents: 'A critical alert may affect several customers. Check its impact first.',
  support: 'An urgent ticket is waiting. Check the oldest one first.',
  reviews: 'Verify payment evidence before asking for payment again.',
  onboarding: 'A setup issue can block a customer’s first sign-in.',
  trial: 'Check the trial deadline and any promised follow-up.',
  renewal: 'Check the expiry date before access is interrupted.',
  sales: 'A sales follow-up is due. Check the last contact first.',
  finance: 'Check payment status and holds before preparing a reminder.',
};
const desks = {
  incidents: ['incidents', 'alerts', 'Check alerts'],
  support: ['support', 'tickets', 'Open oldest ticket'],
  reviews: ['payments', 'invoices', 'Open payment review'],
};

function managerRow(key, { data, preview, disabled }, assignments, steps, go) {
  const { team, brief, sales, finance } = data;
  const metric = key === 'sales' ? 'leads' : key === 'finance' ? 'invoices' : key;
  const count = brief.current[metric];
  const morning = brief.morning?.[metric];
  if (desks[key]) {
    const [queue, page, action] = desks[key];
    const first = team.urgent[queue][0];
    const detail = first && (key === 'incidents' ? first.title :
      key === 'support' ? 'Ticket T-' + first.number : first.number || 'Payment needs verification');
    const ranked = key === 'support' && first?.signal;
    return { count, morning, detail, action: ranked ? 'Open priority ticket' : first && action,
      reason: ranked ? 'Review the highest priority urgent ticket first.' : undefined,
      run: () => key === 'incidents' ? go(page, {}) : go(page, {}, first.id) };
  }
  if (key === 'sales' || key === 'finance') {
    const leads = key === 'sales';
    const queue = leads ? sales : finance;
    const row = queue.find(r => !team.work.some(w => w.kind === key && w.id === r.id && w.updatedAt === r.updatedAt && w.held));
    const note = leads ? 'due enquiries' : 'overdue invoices';
    const next = row && (leads ? row.company || 'Sales enquiry' : row.number);
    return { count, morning, detail: note + (row ? ' · Next for review · ' + next :
      count ? ' · No draft available in the current queue' : ''),
      action: row && (leads ? 'Preview sales draft' : 'Preview payment reminder'),
      disabled, run: () => preview(key, row) };
  }
  if (!assignments.grants[key]) return { detail: 'Off · Enable in Delegate work to include this check.' };
  const totals = assignments.report.find(r => r.agent === key);
  const task = assignments.open.find(t => t.agent === key);
  const [reason, , tab] = task ? steps[task.reason] : [];
  const stats = (totals.escalated ? totals.escalated + ' escalated · ' : '') +
    (totals.watching ? totals.watching + ' with the agent · ' : '') +
    (totals.completed ? totals.completed + ' verified today · ' : '') + totals.created + ' created, ' + totals.reviewed + ' reviewed, ' + totals.closed + ' auto-closed today';
  return { count: totals.open, delegated: true,
    detail: task ? (task.name || 'Customer') + ' · ' + reason + ' · ' + day(task.dueAt) + ' · ' + stats : stats,
    action: task && 'Open customer', run: () => go('customers', {}, task.accountId, tab) };
}

export function TeamManager({ inbox, assignments, steps, go, locked, command }) {
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState(null);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState('');
  const [thinking, setThinking] = useState(false);
  const busy = thinking || running || locked;
  const rows = (plan?.queues || []).map(key => ({ key, ...managerRow(key, inbox, assignments, steps, go) }));
  const selected = rows.filter(r => r.delegated).map(r => r.key);
  const monitoring = rows.reduce((n, r) => n + (assignments.report.find(a => a.agent === r.key)?.watching || 0), 0);
  const first = rows.find(r => r.count > 0 && r.action) || rows.find(r => r.count > 0);
  const { brief } = inbox.data;
  const hasMetrics = rows.some(r => r.count !== undefined && !r.delegated);
  const largest = plan?.view === 'largest' && largestQueue(rows);
  async function ask(words) {
    if (busy || !words.trim()) return;
    setDone('');
    const topic = words.trim().toLowerCase().replace(/[?.]$/, '').replace(/^show (?:me )?/, '');
    if (inbox.openBrief && /^(?:(?:my|the|today[’']?s|daily|team|morning) ){0,3}(?:briefing|brief|pending decisions|pending approvals|completed work|what needs my approval|what did (?:my |the )?team complete today)$/.test(topic)) {
      setQuery('');
      setPlan(null);
      inbox.openBrief();
      return;
    }
    const request = agentRequest(words, plan);
    const next = request?.error ? request : request ? planAgent(request, assignments) :
      businessRequest(words, plan) || planReport(words, plan?.queues, inbox.data.centralEnabled && opsReportPlan);
    if (next instanceof Promise) {
      setThinking(true);
      setPlan(null);
      try { setPlan(await next); }
      catch (err) { setPlan({ error: errorWords(err, 'check this request') }); }
      finally { setThinking(false); }
    } else setPlan(next.article ? { ...next, question: words } : next);
    setQuery('');
  }
  async function confirmAssignment() {
    if (busy || query || !plan?.preview) return;
    setRunning(true);
    try {
      await opsAssignChecks(plan.agent.id, plan.preview);
      setPlan({ agent: plan.agent, message: 'Assigned · ' + plan.message });
    } catch (err) {
      setPlan({ agent: plan.agent, message: err.status === 409 ? 'Settings changed. Refresh and ask again.' :
        errorWords(err, 'assign these checks') });
    } finally { setRunning(false); }
  }

  async function dispatch() {
    if (busy || !selected.length) return;
    setRunning(true);
    setDone('');
    try {
      const result = await command({ action: 'dispatch', agents: selected, switchRevision: assignments.switchRevision });
      if (result) {
        const total = result.open.filter(t => selected.includes(t.agent)).length;
        const watched = result.watching?.filter(t => selected.includes(t.agent)).length ?? 0;
        setDone('Checked ' + selected.map(k => names[k]).join(', ') + '. ' +
          (watched ? watched + ' with agents. ' : '') + total + ' open tasks. No customer contacted.');
      }
    } finally { setRunning(false); }
  }

  return <>
    {!brief.work && inbox.data.team.followUpsDue > 0 && <button className="ops-link" type="button" onClick={() => go('agents')}>
      Follow-ups due · {inbox.data.team.followUpsDue}
    </button>}
    {!plan && !thinking && inbox.data.team.marketing && <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={quiet} disabled={busy || Boolean(query.trim())}
        onClick={() => setPlan({ work: 'weekly', channel: 'LinkedIn', monday: inbox.data.team.marketing.monday })}>
        Review this week’s campaign
      </button>
      <span className="ws-item-sub">CLOR {inbox.data.team.marketing.product} · LinkedIn, email and WhatsApp</span>
    </div>}
    <form className="ai-question" onSubmit={e => { e.preventDefault(); ask(query); }}>
      <input aria-label="Ask your AI manager" autoComplete="off" maxLength={300} disabled={busy}
        className="ui-input ai-query" placeholder="Ask a question or assign work"
        value={query} onChange={e => { setQuery(e.target.value); if (plan?.preview) setPlan(null); }} />
      <button className={primary} type="submit" disabled={!query.trim() || busy} aria-label="Ask manager"><ArrowUp size={18} aria-hidden="true" /></button>
    </form>
    {thinking && <p role="status">Checking your question…</p>}
    {plan?.work && <ManagerWork key={JSON.stringify([plan.work, plan.kind, plan.row?.id, plan.day, plan.days, plan.product, plan.city, plan.channel, plan.audience, plan.monday])}
      plan={plan} change={setPlan} inbox={inbox} go={go} disabled={busy || Boolean(query.trim())}
      running={running} setRunning={setRunning} revision={assignments.switchRevision} />}
    {!thinking && !plan?.work && !plan?.agent && !rows.length && <div className="ai-prompts">
      {examples.map(([Icon, label, words]) => <button type="button" key={words} title={words} disabled={busy} onClick={() => ask(words)}>
        <Icon size={15} aria-hidden="true" />{label}
      </button>)}
    </div>}
    {plan?.agent && <div className="grid gap-2" role="region" aria-label="Agent request">
      <div role="status">
        <strong className="break-words">{plan.agent.name}</strong>
        <span className="ws-item-sub"> · {plan.at ? when(plan.at) + ' IST' : schedules[plan.agent.schedule]}</span>
        {plan.message && <p>{plan.preview && 'Add · '}{plan.message}</p>}
        {plan.counts?.map(row => <p key={row.check}>{agentLabels[row.check]} · {row.count}</p>)}
      </div>
      <div className="flex flex-wrap gap-2">
        {plan.preview ? <button type="button" className={primary} disabled={busy} onClick={confirmAssignment}>
          {running ? 'Saving…' : 'Confirm assignment'}
        </button> : <button type="button" className={quiet} disabled={busy || Boolean(query.trim())} onClick={() => go('agents', {}, plan.agent.id)}>Open agent</button>}
        <button type="button" className={quiet} disabled={busy} onClick={() => setPlan(null)}>{plan.preview ? 'Cancel' : 'Clear'}</button>
      </div>
    </div>}
    {plan?.article && <Reference article={plan.article} question={plan.question} />}
    {plan?.error && <p role="status">{plan.error} No changes made.</p>}
    {rows.length > 0 && <div className="grid gap-2" aria-label="Manager report" role="region">
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <strong role="status">{largest || (first ? 'Start with ' + names[first.key] + ' · ' + first.count + ' open' :
          rows.every(r => r.count === undefined) ? 'These checks are off.' : selected.length && assignments.delayed ? 'Team checks overdue. Run a fresh check.' : monitoring ? monitoring + ' with agents. Nothing for you to review.' : 'No open items in the enabled queues shown.')}</strong>
        <button className={quiet} type="button" disabled={busy} onClick={() => { setPlan(null); setDone(''); setQuery(''); }}>Clear report</button>
      </div>
      {plan.source && <span className="ws-item-sub">{plan.source}</span>}
      {first && plan.view === 'reason' && <p>{first.reason || reasons[first.key]}</p>}
      {hasMetrics && <p className="ws-item-sub">Queue counts at {when(brief.current.at)} IST
        {plan.compare && (brief.morning ? ' · Compared with ' + when(brief.morning.at) : ' · Morning snapshot pending')}</p>}
      {selected.length > 0 && <p className="ws-item-sub">Task activity today · IST · {assignments.delayed ? 'Team checks overdue' : 'Last full check ' + when(assignments.lastRun)}</p>}
      <ul className="ws-list">{rows.map(row => <li key={row.key} className="ws-item flex-wrap justify-between">
        <div className="min-w-0">
          <strong>{names[row.key]}{row.count !== undefined && ' · ' + row.count}</strong>
          {plan.compare && row.morning != null && <span className="ws-item-sub"> · {row.morning === row.count ? 'No change' :
            (row.count > row.morning ? 'Up ' : 'Down ') + Math.abs(row.count - row.morning)} since morning</span>}
          {row.detail && <p className="ws-item-sub break-words">{row.detail}</p>}
        </div>
        {inbox.onEnquiries && ['sales', 'support'].includes(row.key) && <button className={quiet} type="button"
          disabled={busy || Boolean(query.trim())} onClick={() => inbox.onEnquiries(row.key)}>
          {row.key === 'support' ? 'Review support enquiries' : 'Plan sales follow-ups'}
        </button>}
        {row.action && <button className={quiet} type="button" disabled={busy || Boolean(query.trim()) || row.disabled} onClick={row.run}>{row.action}</button>}
      </li>)}</ul>
      {selected.length > 0 && <div className="flex flex-wrap gap-2 items-center">
        <button type="button" disabled={busy || Boolean(query.trim())} className={primary} onClick={dispatch}>Run selected checks</button>
        <span className="ws-item-sub">Update internal tasks for {selected.map(k => names[k]).join(', ')} only.</span>
      </div>}
      {running && <p role="status">Checking the selected queues…</p>}
      {done && <p role="status">{done}</p>}
    </div>}
  </>;
}
