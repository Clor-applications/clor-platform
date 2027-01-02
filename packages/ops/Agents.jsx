import React, { useEffect, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { ArrowLeft, ArrowRight, Clock3, Pencil, RefreshCw, ShieldCheck, WandSparkles } from 'lucide-react';
import { Reference } from './Knowledge';
import { AgentFollowUps } from './AgentFollowUps';
import { AgentIcon, AiHeader } from './AiLayout';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAgents, opsAgentReport, opsReportPlan, opsSaveAgent } from './api';
import { Err, Loading, errorWords, when } from './kit';
import { EnquiryDesk } from './Enquiries';
import { FinanceDesk } from './OpsAssistants';
import { interpretRequest, agentLabels as labels, schedules } from './teamRequest';
import { largestQueue, planReport } from './teamModel';

const primary = 'ws-btn ws-btn--primary';
const quiet = 'ws-btn ws-btn--quiet';
const empty = { name: '', description: '', instructions: '', checks: [], threshold: 1,
  starter: 'What needs my attention?', schedule: 'manual' };
const links = { sales: 'demos', finance: 'invoices', support: 'tickets', incidents: 'alerts', reviews: 'payments' };
const hints = {
  sales: 'Address the customer’s question first. Offer a demo only when requested.', support: 'Start with the oldest urgent ticket.',
  reviews: 'Check payment evidence before considering a reminder.', finance: 'Check holds and payment status.',
  incidents: 'Review critical alerts first.', trial: 'Check trial deadlines and promised calls.',
  renewal: 'Review the renewal date and billing exceptions.', onboarding: 'Check setup and first sign-in progress.',
};
const list = Object.keys(labels);
const defaultQuestion = empty.starter;

function match(intent, checks) {
  if (!intent.queues) return { error: intent.error || 'Ask about the work assigned to this agent.' };
  const selected = checks.filter(k => intent.queues.includes(k));
  if (!selected.length || (intent.queues.length !== list.length && selected.length !== intent.queues.length)) {
    return { error: 'Choose a check assigned to this agent.' };
  }
  return { selected };
}

function Schedule({ agent }) {
  return <span className="ai-time"><Clock3 size={14} aria-hidden="true" />{schedules[agent.schedule]}</span>;
}

function AgentCard({ agent, latest, go }) {
  const report = latest?.results.find(r => r.id === agent.id);
  return <section className="ai-agent" aria-labelledby={'agent-' + agent.id}>
    <div className="ai-identity">
      <AgentIcon id={agent.id} />
      <div>
        <h2 id={'agent-' + agent.id}>{agent.name}</h2>
        <Schedule agent={agent} />
      </div>
      <button type="button" className="ai-edit" onClick={() => go('agents', {}, agent.id, 'edit')}>
        <Pencil size={15} aria-hidden="true" />Edit
      </button>
    </div>
    <p>{agent.description}</p>
    <ul className="ai-checks">{agent.checks.map(key => {
      const row = report?.rows.find(r => r.check === key);
      return <li key={key}>
        {labels[key]}
        {row && <span className={row.count >= agent.threshold ? 'ws-pill ws-pill--warn' : ''}>
          {row.count >= agent.threshold && <span className="sr-only">Flagged </span>}
          {row.count ?? 'Not delegated'}
        </span>}
      </li>;
    })}</ul>
    <footer>
      {report && <span className="ai-time">{when(latest.at)}</span>}
      <button type="button" onClick={() => go('agents', {}, agent.id)}>Open agent<ArrowRight size={16} aria-hidden="true" /></button>
    </footer>
  </section>;
}

function Report({ agent, rows, go, view }) {
  const largest = view === 'largest' && largestQueue(rows.map(row => ({ key: row.check, count: row.count })));
  const focus = rows.find(r => r.count >= agent.threshold);
  return <div className="grid gap-3">
    <p className="ws-card-blurb" role="status">{largest || (focus ? hints[focus.check] :
      rows.every(r => r.count === null) ? 'Enable these checks in Delegate work.' : 'No active check reached your review threshold.')}</p>
    <ul className="ws-list">{rows.map(({ check, count }) =>
      <li className="ws-item flex-wrap justify-between gap-2" key={check}>
        <span>{labels[check]}</span>
        <strong className={count >= agent.threshold ? 'ws-pill ws-pill--warn' : 'ws-pill'}>{count ?? 'Not delegated'}</strong>
        {go && <button type="button" className="ops-link" onClick={() => links[check]
          ? go(links[check], check === 'reviews' ? { status: 'REVIEW' } : {})
          : go('aiWorkspace', { section: 'Delegate work' })}>{links[check] ? 'Open queue' : 'Delegate work'}</button>}
      </li>)}</ul>
    <div className="ws-item-sub whitespace-pre-wrap break-words">{agent.id === 'sales' && agent.instructions === 'Review new enquiries first. Check the demo stage before preparing a follow-up for approval.'
      ? hints.sales : agent.instructions}</div>
  </div>;
}

function Builder({ team, original, go }) {
  const [draft, setDraft] = useState(() => original ? { ...original, id: undefined } : empty);
  const [brief, setBrief] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [preview, setPreview] = useState(false);
  useUnsavedChanges(dirty && !saved);
  useEffect(() => { if (saved) go('agents', {}, saved); }, [saved, go]);
  function update(patch) {
    setDirty(true);
    setProblem('');
    setPreview(false);
    setDraft(prev => ({ ...prev, ...patch }));
  }
  function propose() {
    const intent = interpretRequest(brief);
    if (!intent.queues) return setProblem(intent.error || 'Describe a queue such as sales, support or finance.');
    const checks = [...intent.queues].sort((a, b) => {
      const index = key => {
        const pos = brief.toLowerCase().indexOf(key);
        return pos === -1 ? Infinity : pos;
      };
      return index(a) - index(b);
    });
    update({ checks, description: brief.trim().slice(0, 180), instructions: checks.map(k => hints[k]).join(' '),
      name: draft.name || labels[checks[0]] + ' assistant' });
  }
  function toggle(check) {
    update({ checks: draft.checks.includes(check) ? draft.checks.filter(k => k !== check) : [...draft.checks, check] });
  }
  const prompt = draft.starter.trim() || defaultQuestion;
  const plan = match(interpretRequest(prompt), draft.checks);
  async function save(e) {
    e.preventDefault();
    if (busy || saved || conflict) return;
    if (!draft.checks.length) return setProblem('Assign at least one check.');
    if (plan.error) return setProblem('Conversation starter could not run. ' + plan.error);
    setBusy(true);
    setProblem('');
    try {
      const result = await opsSaveAgent({ id: original?.id, revision: team.revision, agent: { ...draft, threshold: Number(draft.threshold) } });
      setSaved(result.id);
    } catch (err) {
      setProblem(errorWords(err, 'save this agent'));
      setConflict(err.status === 409);
    } finally { setBusy(false); }
  }
  return <>
    <AiHeader title={original ? 'Edit agent' : 'Create agent'}>
      <button className={quiet} type="button" onClick={() => go('agents')}><ArrowLeft size={15} aria-hidden="true" />All agents</button>
    </AiHeader>
    <div className="ops-agent-builder">
      <form className="ai-form" onSubmit={save}>
        <Panel title="Agent details">
          <fieldset className="grid min-w-0 gap-4" disabled={busy || Boolean(saved) || conflict}>
            {!original && <div className="ops-agent-intro">
              <label className="grid gap-1">Describe the job
                <textarea className="ui-input" rows={2} maxLength={300} value={brief} onChange={e => setBrief(e.target.value)}
                  placeholder="Watch urgent tickets and critical alerts" /></label>
              <button type="button" className={quiet + ' justify-self-start'} disabled={!brief.trim()} onClick={propose}><WandSparkles size={15} aria-hidden="true" />Suggest setup</button>
            </div>}
            <div className="ai-fields">
              <label className="grid gap-1">Name<input className="ui-input" required minLength={2} maxLength={60}
                value={draft.name} onChange={e => update({ name: e.target.value })} placeholder="Customer care lead" /></label>
              <label className="grid gap-1">Description<input className="ui-input" required minLength={3} maxLength={180}
                value={draft.description} onChange={e => update({ description: e.target.value })} placeholder="What does this agent look after?" /></label>
            </div>
            <label className="grid gap-1">Review instructions<textarea rows={3} required minLength={3} maxLength={1500}
              className="ui-input" value={draft.instructions} onChange={e => update({ instructions: e.target.value })} placeholder="How should the team handle flagged items?" />
              <span className="ws-item-sub">Shown in reports. Omit customer details and passwords.</span></label>
            <fieldset className="ai-choices"><legend>Assigned checks</legend>
              <div className="ai-options">{list.map(key =>
                <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={draft.checks.includes(key)}
                  onChange={() => toggle(key)} />{labels[key]}</label>)}</div>
            </fieldset>
            {draft.checks.length > 1 && <label className="grid gap-1">Check first
              <select className="ui-input" value={draft.checks[0]} onChange={e => update({ checks: [e.target.value, ...draft.checks.filter(k => k !== e.target.value)] })}>
                {draft.checks.map(k => <option key={k} value={k}>{labels[k]}</option>)}</select></label>}
            <div className="ai-fields">
              <label className="grid gap-1">Report schedule<select className="ui-input" value={draft.schedule} onChange={e => update({ schedule: e.target.value })}>
                {Object.entries(schedules).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
              <label className="grid gap-1">Flag at this many items<input type="number" required min={1} max={999} className="ui-input"
                value={draft.threshold} onChange={e => update({ threshold: e.target.value })} /></label>
            </div>
            <label className="grid gap-1">Conversation starter<input className="ui-input" maxLength={160}
              value={draft.starter} placeholder={defaultQuestion} onChange={e => update({ starter: e.target.value })} /></label>
          </fieldset>
          <Err>{problem}</Err>
          {conflict && <button type="button" className={quiet} onClick={() => go('agents')}>Reload agents</button>}
          <div className="ai-save">
            <button type="submit" className={primary} disabled={busy || conflict || !dirty || Boolean(saved)}>{busy ? 'Saving…' : original ? 'Save changes' : 'Create agent'}</button>
            <button type="button" className={quiet} onClick={() => go('agents')}>Cancel</button>
          </div>
        </Panel>
      </form>
      <aside className="ai-preview">
        <Panel title="Preview" action={<span className="ai-time">Sample data</span>}>
          <div className="ai-identity">
            <AgentIcon id={original?.id} />
            <div>
              <h3>{draft.name || 'New agent'}</h3>
              <Schedule agent={draft} />
            </div>
          </div>
          {draft.description && <p>{draft.description}</p>}
          {draft.checks.length > 0 && !preview && <ul className="ai-checks">
            {draft.checks.map(key => <li key={key}>{labels[key]}</li>)}
          </ul>}
          {!draft.checks.length && <p className="ai-empty">Select a check to try this agent.</p>}
          <button type="button" className={quiet} disabled={!draft.checks.length} onClick={() => setPreview(true)}>
            {prompt}<ArrowRight size={16} aria-hidden="true" />
          </button>
          {preview && (plan.error ? <p role="alert">{plan.error}</p> : <Report agent={draft}
            rows={plan.selected.map((check, i) => ({ check, count: i ? 0 : 3 }))} />)}
        </Panel>
        <div className="ai-approval">
          <ShieldCheck size={18} aria-hidden="true" />
          <div><strong>Approval controls</strong>
            <p>You approve follow-ups. Agents cannot send messages, change accounts or process payments.</p>
            {!team.enabled && <p>Internal assistants are off.</p>}
          </div>
        </div>
      </aside>
    </div>
  </>;
}

function AgentChat({ team, agent, go, me, reload, refreshing }) {
  const [work, setWork] = useState('');
  const tools = { sales: 'Prepare sales follow-ups', support: 'Review support enquiries', finance: 'Prepare reminders' };
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const scheduled = team.latest?.results.find(r => r.id === agent.id);
  const enabled = team.enabled && agent.schedule !== 'paused';
  async function ask(text) {
    if (!enabled || busy) return;
    const next = planReport(text, reply?.rows?.map(row => row.check), team.centralEnabled && opsReportPlan);
    setReply(null);
    setProblem('');
    try {
      if (next instanceof Promise) setBusy(true);
      const intent = next instanceof Promise ? await next : next;
      if (intent.article) {
        setReply({ article: intent.article, text });
        setQuestion('');
        return;
      }
      const plan = match(intent, agent.checks);
      if (plan.error) return setProblem(plan.error);
      if (intent.compare) return setProblem('Use My AI team to compare with this morning.');
      setBusy(true);
      const result = await opsAgentReport(agent.id);
      if (team.revision !== result.revision) return setProblem('Settings changed. Reopen the agent for the latest instructions.');
      setReply({ text, view: intent.view, source: intent.source, at: result.at, rows: result.results[0].rows.filter(r => plan.selected.includes(r.check)) });
      setQuestion('');
    } catch (e) { setProblem(errorWords(e, 'check this queue')); }
    finally { setBusy(false); }
  }
  return <>
    <AiHeader title={agent.name} description={agent.description}>
      <button className={quiet} onClick={() => go('agents')}><ArrowLeft size={15} aria-hidden="true" />All agents</button>
      <button className={quiet} onClick={() => go('agents', {}, agent.id, 'edit')}>Edit agent</button>
    </AiHeader>
    <Panel title="Ask this agent" action={<span className="ws-pill">{schedules[agent.schedule]}</span>}>
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2">{agent.checks.map(k => <span className="ws-pill" key={k}>{labels[k]}</span>)}</div>
        {enabled ? <>
          <button className={quiet + ' justify-self-start'} disabled={busy} onClick={() => ask(agent.starter || defaultQuestion)}>{agent.starter || defaultQuestion}</button>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); ask(question); }}>
            <input className="ui-input min-w-0 flex-1" aria-label="Agent question" disabled={busy} value={question} maxLength={300}
              onChange={e => setQuestion(e.target.value)} placeholder="Ask about work, products or policies" />
            <button className={primary} disabled={busy || !question.trim()}>{busy ? 'Checking…' : 'Ask'}</button>
          </form>
        </> : <p>{team.enabled ? 'This report is paused. Edit the agent to resume.' : 'Enable internal assistants in My AI team to run checks.'}</p>}
        <Err>{problem}</Err>
        {enabled && reply?.article && <Reference article={reply.article} question={reply.text} />}
      </div>
    </Panel>
    <AgentFollowUps team={team} agent={agent} reload={reload} refreshing={refreshing} />
    {enabled && agent.checks.some(k => tools[k]) && <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Review work">
        {agent.checks.filter(k => tools[k]).map(k => <button type="button" key={k} className={quiet}
          disabled={Boolean(work) && work !== k} aria-expanded={work === k}
          onClick={() => setWork(work ? '' : k)}>{work === k ? 'Close work' : tools[k]}</button>)}
      </div>
      {work === 'finance' && <FinanceDesk go={go} />}
      {(work === 'support' || work === 'sales') && <EnquiryDesk kind={work} go={go} me={me} />}
    </>}
    {enabled && reply?.rows && <Panel title={reply.text} action={<span className="ws-item-sub">{reply.source && reply.source + ' · '}{when(reply.at)}</span>}><Report agent={agent} view={reply.view} rows={reply.rows} go={go} /></Panel>}
    {enabled && !reply && scheduled && <Panel title="Last scheduled report" action={<span className="ws-item-sub">{when(team.latest.at)}</span>}>
      <Report agent={agent} rows={scheduled.rows} go={go} />
    </Panel>}
  </>;
}

export function Agents(props) {
  return <div className="ops-ai"><AgentPage {...props} /></div>;
}

function AgentPage({ go, id, create, editing, me }) {
  const { data, error, reload, refreshing } = useRequest(opsAgents, []);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load agents')}</Err>;
  if (!data) return <Loading />;
  const selected = data.agents.find(a => a.id === id);
  if (id && !selected) return <p role="alert">Agent unavailable. <button className="ops-link" onClick={() => go('agents')}><ArrowLeft size={15} aria-hidden="true" />All agents</button></p>;
  if (create || editing) return <Builder team={data} original={selected} go={go} />;
  if (selected) return <AgentChat key={selected.id} team={data} agent={selected} go={go} me={me} reload={reload} refreshing={refreshing} />;
  return <>
    <AiHeader title="Agents" create={() => go('createAgent')}>
      <button type="button" className={quiet} disabled={refreshing} onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />Refresh
      </button>
    </AiHeader>
    {!data.enabled && <p className="ws-notice">Internal assistants are off. <button className="ops-link" onClick={() => go('aiWorkspace')}>Open My AI team</button></p>}
    <AgentFollowUps team={data} go={go} />
    <div className="ops-agent-grid">{data.agents.map(agent =>
      <AgentCard key={agent.id} agent={agent} latest={data.latest} go={go} />
    )}</div>
  </>;
}
