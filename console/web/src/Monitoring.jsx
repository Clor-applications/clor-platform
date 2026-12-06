import React, { useState } from 'react';
import { Activity, Bug, Clipboard, ExternalLink, Gauge, ListChecks, ScrollText, Workflow } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, When, useLoad } from './kit';

const TOOLS = [
  { name: 'Uptime Kuma', use: 'Availability', icon: Activity, priority: 'Start here', detail: 'Checks that CLOR sites and APIs respond. Use it for an independent check on the public sign-in pages and API readiness.', url: 'https://github.com/louislam/uptime-kuma' },
  { name: 'GlitchTip', use: 'Application errors', icon: Bug, priority: 'Start here', detail: 'Groups repeated frontend and backend errors with stack traces and release context so you can see which failures affect a release.', url: 'https://glitchtip.com/' },
  { name: 'Plane Community Edition', use: 'Issue tracking', icon: ListChecks, priority: 'Optional', detail: 'Keep engineering bugs, reproduction steps, owners, and priorities in a self-hosted tracker. Start with the issue brief from this page.', url: 'https://github.com/makeplane/plane' },
  { name: 'Playwright Trace Viewer', use: 'Reproduce product bugs', icon: Workflow, priority: 'Already in the test suite', detail: 'Replays a browser test with its clicks, page snapshots, and network requests. Ask an agent to reproduce the issue with test data and attach the trace to the fix.', url: 'https://playwright.dev/docs/trace-viewer' },
  { name: 'Prometheus + Grafana OSS', use: 'Metrics and dashboards', icon: Gauge, priority: 'Add when you need trends', detail: 'Track request latency, error rates, and service load over time. Prometheus collects metrics and Grafana turns them into dashboards.', url: 'https://grafana.com/oss/grafana/', second: { label: 'Prometheus docs', url: 'https://prometheus.io/docs/introduction/overview/' } },
  { name: 'Grafana Loki', use: 'Searchable logs', icon: ScrollText, priority: 'Optional', detail: 'Search logs across services from Grafana. Consider it if you need a self-hosted log store alongside or in place of the existing CloudWatch view.', url: 'https://grafana.com/oss/loki/' },
];

const SYMPTOMS = [
  { id: 'outage', label: 'A site is down', tooling: 'Check Overview for API and web status. Check Releases for a recent deployment. Capture the affected URL, time, and any visible error.', page: '/', action: 'Open Overview', evidence: 'Affected URL, first observed time and time zone, current status, and latest release' },
  { id: 'error', label: 'A screen shows an error', tooling: 'Record the product, screen, role, and exact error. Ask for the matching log entry and a browser trace from a test account.', page: '/explore?view=map', action: 'Open platform map', evidence: 'Exact error, request ID if available, affected role, screenshot or test trace' },
  { id: 'incorrect', label: 'A workflow gives the wrong result', tooling: 'Write down the steps, expected result, and actual result. Use Explore to locate the flow and ask an agent to reproduce it with synthetic data.', page: '/explore?view=guide', action: 'Open walkthrough', evidence: 'Product, affected role, steps to reproduce, expected result, and actual result' },
  { id: 'build', label: 'A change fails its checks', tooling: 'Open the failing pull request or workflow run. Give the agent the first failing job and ask for a targeted regression check.', page: '/pulls', action: 'Open pull requests', evidence: 'Pull request or run link, affected revision, and first failing job' },
];

function ConsoleLink({ go, href, children }) {
  return (
    <a className="ui-btn ui-btn-secondary" href={href} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(href);
    }}>{children}</a>
  );
}

function External({ url, children }) {
  return <a className="con-link con-external" href={url} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function Stack({ overview, preview }) {
  const rows = overview.data?.rows.filter(({ key }) => ['api', 'web', 'site', 'backup', 'tests'].includes(key));
  return (
    <section className="con-monitor-panel" aria-labelledby="live-monitor-title">
      <h2 id="live-monitor-title">{preview ? 'CLOR status preview' : 'CLOR status'}</h2>
      {overview.error ? <Notice tone="bad">{overview.error.message}</Notice> : null}
      {rows ? (
        <ul className="con-monitor-status">
          {rows.map(({ key, name, tone, state, checkedAt, link }) => (
            <li key={key}>
              <span><strong>{link ? <External url={link}>{name}</External> : name}</strong>{checkedAt ? <span className="con-quiet"> · <When at={checkedAt} /></span> : null}</span>
              <Pill tone={tone}>{state}</Pill>
            </li>
          ))}
        </ul>
      ) : overview.loading ? <Loading /> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={overview.reload} disabled={overview.loading}>{overview.loading ? 'Checking…' : 'Check status'}</button>
    </section>
  );
}

function Triage({ go }) {
  const [selection, setSelection] = useState(SYMPTOMS[0].id);
  const [copy, setCopy] = useState('');
  const symptom = SYMPTOMS.find(({ id }) => id === selection);
  const brief = `# CLOR issue\n\n## Symptom\n${symptom.label}\n\n## Evidence\n${symptom.evidence}\n\n## Agent request\nConfirm the affected environment and reproduce the issue with test data. Identify the cause, propose a fix, and include a regression check and the validation result.\n`;
  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopy('Copied');
    } catch {
      setCopy('Select and copy the brief below.');
    }
  }
  return (
    <section className="con-monitor-panel" aria-labelledby="triage-title">
      <h2 id="triage-title">Investigate an issue</h2>
      <label className="con-monitor-label" htmlFor="monitor-symptom">What are you seeing?</label>
      <select id="monitor-symptom" className="con-monitor-select" value={selection} onChange={(event) => { setSelection(event.target.value); setCopy(''); }}>
        {SYMPTOMS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
      <p className="con-lede con-monitor-guidance">{symptom.tooling}</p>
      <div className="con-monitor-actions">
        <ConsoleLink go={go} href={symptom.page}>{symptom.action}</ConsoleLink>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={copyBrief}><Clipboard size={15} aria-hidden="true" />Copy issue brief</button>
      </div>
      {copy ? <p className="con-quiet" role="status">{copy}</p> : null}
      {copy && copy !== 'Copied' ? <textarea className="con-monitor-copy" aria-label="Issue brief" readOnly value={brief} /> : null}
    </section>
  );
}

export default function Monitoring({ go }) {
  const overview = useLoad(api.overview);
  const guide = useLoad(api.explore);
  const repository = guide.data?.repository;
  return (
    <div className="con-explore">
      <PageHead title="Monitoring & fixes" />
      <p className="con-lede con-explore-lede">Check platform health, gather evidence, and hand a clear issue to your agent.</p>
      <div className="con-monitor-columns">
        <Stack overview={overview} preview={guide.data?.preview} />
        <Triage go={go} />
      </div>
      <section className="con-section" aria-labelledby="tool-catalog-title">
        <div className="con-explore-section-head">
          <div>
            <h2 id="tool-catalog-title">Open-source tools</h2>
            <p className="con-lede">Start with availability and error tracking. The shortlist links to each project and explains where it fits.</p>
          </div>
          {repository ? <External url={`${repository}/actions`}>CLOR test and release runs</External> : null}
        </div>
        <ul className="con-explore-cards con-monitor-tools">
          {TOOLS.map(({ name, use, icon: Icon, priority, detail, url, second }) => (
            <li key={name}>
              <div className="con-tool-label"><span className="con-explore-icon"><Icon size={18} aria-hidden="true" /></span><span>{use}</span></div>
              <h3>{name}</h3>
              <Pill tone={priority === 'Start here' ? 'ok' : 'none'}>{priority}</Pill>
              <p>{detail}</p>
              <div className="con-tool-links"><External url={url}>Project docs</External>{second ? <External url={second.url}>{second.label}</External> : null}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
