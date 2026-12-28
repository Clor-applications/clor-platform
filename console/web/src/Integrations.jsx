import React, { useState } from 'react';
import { Activity, ArrowRight, Bell, ChartNoAxesCombined, Cloud, ExternalLink, GitFork, GitPullRequest, History, ListChecks, RefreshCw, Sparkles, Timer, TriangleAlert } from 'lucide-react';

import { webhookHelp } from './clientQuestions';
import AttendanceGuide from './AttendanceGuide';
import { api } from './api';
import { Loading, Notice, PageHead, Pill } from './kit';
import { useStatusCheck } from './useStatusCheck';
import './operations.css';

const CONNECTION = {
  CONNECTED: ['ok', 'Connected'], UNREACHABLE: ['warn', 'Unavailable'],
  CONFIGURED: ['none', 'Configured'], OFF: ['none', 'Set up needed'],
};

const WORKSPACE = [
  ['Platform dashboard', 'Check which apps are answering and which databases are ready.', '/control', Activity],
  ['Release health', 'Compare API errors and response times around the last release.', '/release-health', ChartNoAxesCombined],
  ['Notifications', 'See firing alarms, open incidents, and approvals waiting.', '/notifications', Bell],
  ['Monitoring & fixes', 'Find a failed request and track the fix through recovery.', '/monitoring', TriangleAlert],
  ['Change timeline', 'See releases, alerts, and verified recoveries in order.', '/timeline', History],
  ['Audit log', 'See who changed what in the Console and when.', '/log', ListChecks],
];

const PROVIDERS = [
  { key: 'cloudWatch', name: 'Amazon CloudWatch', detail: 'Shows service alarms. If unavailable, the team may miss a fault.', href: '/monitoring', action: 'Open monitoring', icon: Activity },
  { key: 'github', name: 'GitHub', detail: 'Shows code reviews and test results. If unavailable, wait for proof before approving a release.', href: '/pulls', action: 'Open pull requests', icon: GitPullRequest },
  { key: 'cloudflare', name: 'Cloudflare Pages', detail: 'Shows which web app is published. If unavailable, ask Engineering to verify the live version.', href: '/overview', action: 'Open deployment status', icon: Cloud },
  { key: 'workersAi', name: 'Cloudflare Workers AI', detail: 'Get a release explanation and suggested checks within the daily free allowance.', href: '/release-health', action: 'Open release health', icon: Sparkles },
];

const DASHBOARDS = [
  { key: 'grafana', name: 'Grafana', detail: 'Explore more detailed service metrics and trends.', icon: ChartNoAxesCombined },
  { key: 'glitchtip', name: 'GlitchTip', detail: 'Group recurring application errors and follow fixes.', icon: TriangleAlert },
  { key: 'uptimeKuma', name: 'Uptime Kuma', detail: 'Check uptime and response history from outside the application.', icon: Timer },
];

function InternalLink({ children, go, href }) {
  return <a className="con-link" href={href} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}<ArrowRight size={14} aria-hidden="true" /></a>;
}

function ToolCard({ name, detail, icon: Icon, status, children }) {
  return <article className="con-operations-card">
    <div className="con-operations-card-top"><span className="con-operations-icon"><Icon size={19} aria-hidden="true" /></span>{status}</div>
    <h3>{name}</h3>
    <p className="con-quiet">{detail}</p>
    {children}
  </article>;
}

const CHECKS = {
  start: {
    label: 'Help me find the cause',
    steps: [
      'Ask Support which task stopped, when it last worked and how many companies are affected. Use a ticket number. Keep names, files and passwords out.',
      'Check Notifications for an alert at that time. A connection here only tells you whether Console can reach a tool.',
      'Choose the closest problem above. If you cannot confirm the scope, keep the ticket open and ask the engineer on duty to investigate.',
    ],
  },
  backlog: { label: 'Delayed attendance' },
  office: {
    label: 'Missing punches',
    steps: [
      'Missing punches can affect pay. Ask Support to open the customer’s Connections in Ops and check the last read and the number waiting. An online reader can still miss punches.',
      'Check when the alert opened and whether a shift was expected. Ask the office admin to check power and internet, then refresh Integrations in Admin Centre. Keep the connector running. Do not clear its queue or import the same file.',
      'Ask the admin to match the original log and the next punch to the attendance register before payroll. Never mark anyone absent from a warning alone. If the queue stops shrinking or rows were rejected, keep the case with Support until the missing records are checked.',
    ],
  },
  webhook: { label: webhookHelp.title, steps: [webhookHelp.first, webhookHelp.contact, webhookHelp.verify] },
  access: {
    label: 'Sign-in or staff changes',
    steps: [
      'People may be unable to sign in or may still have old access. Ask the company admin to keep a working session open.',
      'Have Support check the last attempt and any access refusal. Only the company administrator should check credentials in the connected service. Never request a password or one-time code.',
      'Ask the admin to confirm one sign-in or compare one staff record in both systems. Escalate immediately if someone still has access they should have lost.',
    ],
  },
  shared: {
    label: 'Several companies',
    steps: [
      'Compare the affected task and time across reports. Look in Monitoring & fixes for an existing incident before starting another.',
      'Give the engineer on duty the time, service, number of companies and ticket references. If you only have viewing access, ask the engineer to record the incident. Leave customer settings unchanged.',
      'Ask Engineering to confirm service recovery. Ask Support to check the affected task with each company before closing its ticket. If any check fails, keep that case open.',
    ],
  },
  money: {
    label: 'Payment or Tally entry',
    steps: [
      'Stop before sending again. A missing reply can mean the bank or Tally already recorded the entry.',
      'Ask the authorised finance team to match the original reference, amount and date in both systems. Keep financial records out of Console.',
      'Leave the case open if the result is unclear or duplicated. Ask Finance to confirm the final entry and Support to record the outcome. Refresh never resends a payment.',
    ],
  },
};

function ConnectionHelp({ go, data, loading, error }) {
  const [choice, setChoice] = useState(() => new URLSearchParams(window.location.search).get('check') === 'backlog' ? 'backlog' : 'start');
  const shared = choice === 'webhook' || choice === 'shared' || choice === 'backlog';
  const alarms = loading ? 'Checking alarm access…' : error || !data || !Object.hasOwn(CONNECTION, data.cloudWatch) ? 'Alarm access is unknown. Check with Engineering.'
    : data.preview ? 'Practice data only. Use the live Console before making a decision.'
    : data.cloudWatch === 'CONNECTED' ? 'Console can read alarms. Confirm the customer’s result separately.'
    : 'Alarm checks are unavailable. Ask the engineer on duty to check service health directly.';
  return <section className="con-operations-section con-sync-help" aria-labelledby="sync-help-title">
    <h2 id="sync-help-title">Help with a connection problem</h2>
    <p role="status">{alarms}</p>
    <label htmlFor="sync-symptom">What did the customer report?</label>
    <select id="sync-symptom" className="ui-select" value={choice} onChange={event => setChoice(event.target.value)}>
      {Object.entries(CHECKS).map(([key, check]) => <option key={key} value={key}>{check.label}</option>)}
    </select>
    {choice === 'backlog' ? <AttendanceGuide key={data?.preview ? 'practice' : 'guide'} practice={data?.preview} /> :
      <ol aria-live="polite">{CHECKS[choice].steps.map(step => <li key={step}>{step}</li>)}</ol>}
    <InternalLink go={go} href={shared ? '/monitoring' : '/notifications'}>{shared ? 'Check existing incidents' : 'Check notifications'}</InternalLink>
    <p className="con-quiet">Choosing a problem only changes this guide. Refresh checks the tools below. Neither action changes customer data.</p>
  </section>;
}

export default function Integrations({ go }) {
  const { data, error, expired, loading, reload } = useStatusCheck(api.integrations);
  return <div className="con-operations">
    <PageHead title="Integrations" titleClassName="con-display-title">
      {data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
    </PageHead>
    {error && !loading ? <Notice tone="bad">{expired
      ? 'These connection results are out of date. Refresh before updating anyone.'
      : 'Connection status could not be refreshed. Try again.'}</Notice> : null}
    <ConnectionHelp go={go} data={data} loading={loading} error={error} />
    <section className="con-skill-entry" aria-labelledby="operations-skills">
      <span className="con-operations-icon"><GitFork size={19} aria-hidden="true" /></span>
      <div><h2 id="operations-skills">Agent skills</h2><p className="con-quiet">Design diagrams, visualize data, and write evidence reports with Codex.</p></div>
      <InternalLink go={go} href="/agent-skills">Open agent skills</InternalLink>
    </section>
    <section className="con-operations-section" aria-labelledby="operations-workspace">
      <h2 id="operations-workspace">Dashboards and activity</h2>
      <div className="con-operations-grid con-operations-workspace">{WORKSPACE.map(([name, detail, href, Icon]) => <ToolCard key={name} name={name} detail={detail} icon={Icon}>
        <InternalLink go={go} href={href}>Open {name.toLowerCase()}</InternalLink>
      </ToolCard>)}</div>
    </section>
    {!data && loading ? <Loading /> : null}
    {data && !error && !loading ? <>
      <section className="con-operations-section" aria-labelledby="operations-provider">
        <h2 id="operations-provider">Service connections</h2>
        <div className="con-operations-grid">{PROVIDERS.map(({ key, name, detail, href, action, icon }) => {
          const [tone, label] = Object.hasOwn(CONNECTION, data[key]) ? CONNECTION[data[key]] : ['warn', 'Status unknown'];
          return <ToolCard key={key} name={name} detail={detail} icon={icon} status={<Pill tone={tone}>{label}</Pill>}>
            <InternalLink go={go} href={href}>{action}</InternalLink>
          </ToolCard>;
        })}</div>
      </section>
      <section className="con-operations-section" aria-labelledby="operations-optional">
        <h2 id="operations-optional">Self-hosted tools</h2>
        <p className="con-quiet">Engineering can add your team’s dashboard addresses. Each tool opens with its own sign-in.</p>
        <div className="con-operations-grid">{DASHBOARDS.map(({ key, name, detail, icon }) => {
          const url = data.dashboards?.[key];
          return <ToolCard key={key} name={name} detail={detail} icon={icon} status={<Pill tone={url ? 'ok' : 'none'}>{url ? 'Dashboard linked' : data.dashboards && Object.hasOwn(data.dashboards, key) ? 'Set up needed' : 'Status unknown'}</Pill>}>
            {url ? <a className="con-link" href={url} target="_blank" rel="noreferrer">Open dashboard <ExternalLink size={14} aria-hidden="true" /></a> : null}
          </ToolCard>;
        })}</div>
      </section>
    </> : null}
  </div>;
}
