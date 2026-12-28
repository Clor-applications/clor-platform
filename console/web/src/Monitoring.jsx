import React, { useState } from 'react';
import { Activity, ArrowRight, Check, ChevronRight, Clipboard, ExternalLink, RefreshCw } from 'lucide-react';

import { serviceCheck } from './operatorStatus';
import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import { Loading, Notice, PageHead, Pill, When, useLoad } from './kit';
import Duty from './Duty';
import CloudIncidents from './CloudIncidents';
import TicketLookup from './TicketLookup';
import RequestLookup from './RequestLookup';
import { knowledgeArticles, knowledgeHref } from './knowledgeArticles';
import useTargetFocus from './useTargetFocus';

const TOOLS = [
  { name: 'Uptime Kuma', detail: 'Check that sites and APIs respond.', url: 'https://github.com/louislam/uptime-kuma' },
  { name: 'GlitchTip', detail: 'Group application errors by release.', url: 'https://glitchtip.com/' },
  { name: 'Plane Community Edition', detail: 'Track issues, owners, and priorities.', url: 'https://github.com/makeplane/plane' },
  { name: 'Playwright Trace Viewer', detail: 'Replay a browser test to see where it failed.', url: 'https://playwright.dev/docs/trace-viewer' },
  { name: 'Grafana OSS', detail: 'See response times, error rates, and service load.', url: 'https://grafana.com/oss/grafana/', second: { label: 'Prometheus', url: 'https://prometheus.io/docs/introduction/overview/' } },
  { name: 'Grafana Loki', detail: 'Search logs across services.', url: 'https://grafana.com/oss/loki/' },
];

const SYMPTOMS = [
  { id: 'outage', option: 'Site is down', label: 'A site is down', tooling: 'Check when the site stopped responding and whether a release went out around that time.', page: '/overview', action: 'Open Overview', evidence: 'Affected URL, first observed time and time zone, current status, and latest release' },
  { id: 'error', option: 'Screen error', label: 'A screen shows an error', tooling: 'Capture the error message and note which screen and role you were using.', page: '/explore?view=map', action: 'Open platform map', evidence: 'Exact error, request ID if available, affected role, screenshot or test trace' },
  { id: 'incorrect', option: 'Wrong result', label: 'A workflow gives the wrong result', tooling: 'Write down what you did, what you expected, and what happened.', page: '/explore?view=guide', action: 'Open walkthrough', evidence: 'Product, affected role, steps to reproduce, expected result, and actual result' },
  { id: 'build', option: 'Checks failed', label: 'A change fails its checks', tooling: 'Find the change and record the name of the first failing check.', page: '/pulls', action: 'Open pull requests', evidence: 'Pull request or run link, affected revision, and first failing job' },
];

const STATUS_KEYS = new Set(['api', 'web', 'site', 'backup', 'tests']);

function ConsoleLink({ go, href, children }) {
  return (
    <a className="con-link con-external" href={href} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(href);
    }}>{children}<ArrowRight size={14} aria-hidden="true" /></a>
  );
}

function External({ url, children }) {
  return <a className="con-link con-external" href={url} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function PlatformStatus({ overview, incidents, preview }) {
  const checking = overview.loading || incidents.loading;
  const refresh = () => { overview.reload(); incidents.reload(); };
  const rows = overview.error || overview.loading ? null : overview.data?.rows
    .filter(({ key }) => STATUS_KEYS.has(key)).map(row => serviceCheck(row, incidents));
  return (
    <section className="con-monitor-panel" aria-labelledby="live-monitor-title">
      <header className="con-monitor-section-head">
        <div>
          <h2 id="live-monitor-title">Platform status</h2>
          {preview ? <span className="con-quiet">Preview data</span> : null}
        </div>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm con-monitor-refresh" onClick={refresh} disabled={checking}>
          <RefreshCw size={14} aria-hidden="true" />{checking ? 'Checking…' : 'Check status'}
        </button>
      </header>
      {overview.error ? <Notice tone={overview.expired ? 'warn' : 'bad'}>{overview.error.message}</Notice> : null}
      {rows?.length ? (
        <ul className="con-monitor-status" aria-busy={checking}>
          {rows.map(({ key, name, tone, state, checkedAt, link }) => (
            <li key={key}>
              <span className="con-monitor-service">
                <strong>{link ? <External url={link}>{name}</External> : name}</strong>
                {checkedAt ? <span className="con-quiet">Checked <When at={checkedAt} /></span> : null}
              </span>
              <Pill tone={tone}>{state}</Pill>
            </li>
          ))}
        </ul>
      ) : overview.loading ? <Loading /> : rows && !overview.error ? <p className="con-quiet">No status checks available.</p> : null}
    </section>
  );
}

function Triage({ go }) {
  const [selection, setSelection] = useState(SYMPTOMS[0].id);
  const [copy, setCopy] = useState(null);
  const symptom = SYMPTOMS.find(({ id }) => id === selection);
  const copied = copy?.id === selection && copy.ok;
  const copyFailed = copy?.id === selection && !copy.ok;
  const brief = `# CLOR issue\n\n## Symptom\n${symptom.label}\n\n## Evidence\n${symptom.evidence}\n\n## Agent request\nConfirm the affected environment and reproduce the issue with test data. Identify the cause, propose a fix, and include a regression check and the validation result.\n`;

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopy({ id: symptom.id, ok: true });
    } catch {
      setCopy({ id: symptom.id, ok: false });
    }
  }

  return (
    <section className="con-monitor-panel con-monitor-triage" aria-labelledby="triage-title">
      <header className="con-monitor-section-head"><h2 id="triage-title">Investigate an issue</h2></header>
      <fieldset className="con-monitor-symptoms">
        <legend>What happened?</legend>
        <div>
          {SYMPTOMS.map(({ id, option }) => (
            <label key={id}>
              <input type="radio" name="monitor-symptom" value={id} checked={id === selection}
                onChange={() => { setSelection(id); setCopy(null); }} aria-controls="monitor-guidance" />
              <span>{option}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div id="monitor-guidance" aria-live="polite">
        <p key={selection} className="con-monitor-guidance con-state-change">{symptom.tooling}</p>
      </div>
      <div className="con-monitor-actions">
        <button type="button" className="ui-btn ui-btn-secondary con-btn-primary" onClick={copyBrief}>
          {copied ? <Check size={15} aria-hidden="true" /> : <Clipboard size={15} aria-hidden="true" />}
          {copied ? 'Brief copied' : 'Copy issue brief'}
        </button>
        <ConsoleLink go={go} href={symptom.page}>{symptom.action}</ConsoleLink>
      </div>
      <p className={copyFailed ? 'con-quiet con-monitor-copy-status' : 'con-explore-sr'} role="status">
        {copied ? 'Issue brief copied.' : copyFailed ? 'Select and copy the brief below.' : ''}
      </p>
      {copyFailed ? <textarea className="con-monitor-copy" aria-label="Issue brief" readOnly value={brief} onFocus={(event) => event.currentTarget.select()} /> : null}
    </section>
  );
}

function ToolList({ repository }) {
  return (
    <details className="ui-card con-monitor-tools">
      <summary>
        <span className="con-explore-icon"><Activity size={18} aria-hidden="true" /></span>
        <span><strong>Open-source tools</strong><small>Availability, errors, and troubleshooting</small></span>
        <ChevronRight className="con-monitor-tool-arrow" size={17} aria-hidden="true" />
      </summary>
      <div className="con-monitor-tool-body con-state-change">
        <ul className="con-monitor-tool-list">
          {TOOLS.map(({ name, detail, url, second }) => (
            <li key={name}>
              <External url={url}>{name}</External>
              <span>{detail}{second ? <> <External url={second.url}>{second.label}</External></> : null}</span>
            </li>
          ))}
        </ul>
        {repository ? <External url={`${repository}/actions`}>CLOR test and release runs</External> : null}
      </div>
    </details>
  );
}

export default function Monitoring({ go, me }) {
  const overview = useStatusCheck(api.overview);
  const guide = useLoad(api.explore);
  const incidents = useStatusCheck(api.incidents);
  const canEdit = me.role === 'ENGINEER' || me.role === 'OWNER';
  const params = new URLSearchParams(window.location.search);
  const incident = params.get('incident') || '';
  const alarm = params.get('alarm') || '';
  useTargetFocus('monitor-request-id', canEdit && params.get('focus') === 'request');
  const quickGuides = knowledgeArticles.filter(({ id }) => ['find-a-request', 'outage', 'release-failure'].includes(id));
  return (
    <div className="con-explore con-monitor">
      <PageHead title="Monitoring & fixes" titleClassName="con-display-title">
        <ConsoleLink go={go} href="/timeline?type=alert">Change timeline</ConsoleLink>
        <ConsoleLink go={go} href="/knowledge?section=troubleshooting">Browse troubleshooting</ConsoleLink>
      </PageHead>
      <Duty owner={me.role === 'OWNER'} focus={params.get('focus') === 'duty'} />
      <TicketLookup focus={params.get('focus') === 'ticket'} incidents={incidents} />
      {canEdit ? <RequestLookup validUntil={incidents.validUntil} incidents={!incidents.loading && !incidents.error && incidents.data?.reachable ? incidents.data : null} onAttached={incidents.reload} preview={guide.data?.preview || overview.data?.preview} /> : null}
      <CloudIncidents key={incident || alarm} canEdit={canEdit} result={incidents} incidentId={incident} alarmId={alarm} />
      <div className="con-monitor-columns">
        <PlatformStatus overview={overview} incidents={incidents} preview={guide.data?.preview || overview.data?.preview} />
        <Triage go={go} />
      </div>
      <section className="con-monitor-panel con-monitor-guides" aria-labelledby="monitor-guides-title">
        <header className="con-monitor-section-head"><h2 id="monitor-guides-title">Troubleshooting guides</h2></header>
        <ul>{quickGuides.map(({ id, title }) => <li key={id}><ConsoleLink go={go} href={knowledgeHref(id)}>{title}</ConsoleLink></li>)}</ul>
      </section>
      <ToolList repository={guide.data?.repository} />
    </div>
  );
}
