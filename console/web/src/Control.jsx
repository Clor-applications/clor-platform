import React, { useEffect, useState } from 'react';
import {
  Activity, ArrowRight, Building2, Check, Clipboard, ClipboardCheck, ExternalLink, Headset, ListChecks,
  PlugZap, RefreshCw, Rocket, ShieldCheck, SlidersHorizontal, Stethoscope,
} from 'lucide-react';

import { ClientHelp } from './ClientHandover';
import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import SavedPlatformChecks from './SavedPlatformChecks';
import { Loading, Notice, Pill, When, useAction } from './kit';
import './control.css';

const RELEASE_NEXT = {
  UNKNOWN: ['Release status unavailable', 'Try checking again before starting a release.'],
  NOTHING: ['No shared service update pending', 'Verify the app screens and website separately.'],
  TESTS_RUNNING: ['Tests are running', 'Check the results before preparing the release.'],
  TESTS: ['Run the release checks', 'Full tests must pass on the current change.'],
  STAGE: ['Prepare the release', 'Customers stay on the current service. Staging can update the live database. Ask the owner to review the changes and recovery plan first.'],
  RELEASE: ['Ready for owner review', 'Review the change and approve the release in Releases.'],
  BUSY: ['A release workflow is active', 'Follow its progress and any approval requests in Releases.'],
};

const TASKS = [
  { id: 'health', label: 'Check health', Icon: Activity },
  { id: 'checks', label: 'Saved checks', Icon: ListChecks },
  { id: 'issue', label: 'Investigate an issue', Icon: Stethoscope },
  { id: 'release', label: 'Release a change', Icon: Rocket },
  { id: 'operations', label: 'Manage operations', Icon: SlidersHorizontal },
];

const OPS = [
  { path: 'workflows', label: 'Ops workflows', detail: 'Find daily work, staff automations, reports and customer tasks.', Icon: ListChecks },
  { path: 'customers', label: 'Customer accounts', detail: 'Workspaces, access, and subscriptions.', Icon: Building2 },
  { path: 'tickets', label: 'Support tickets', detail: 'Customer issues and replies.', Icon: Headset },
  { path: 'health', label: 'Background jobs', detail: 'Job runs and failures.', Icon: Activity },
  { path: 'connections', label: 'Connections', detail: 'Integration status and repairs.', Icon: PlugZap },
  { path: 'switches', label: 'Feature switches', detail: 'Manage rollouts.', Icon: SlidersHorizontal },
  { path: 'approvals', label: 'Ops approvals', detail: 'Review actions that need approval.', Icon: ClipboardCheck },
];

const ISSUE_TYPES = [
  ['availability', 'App won’t open', 'Record the URL, when it stopped working, and the visible error.'],
  ['error', 'Screen shows an error', 'Record the screen, the role you used, and the exact message.'],
  ['result', 'Wrong result', 'Record what you did, what you expected, and what happened.'],
];

function controlHref(task, appId) {
  const params = new URLSearchParams({ task });
  if (appId) params.set('app', appId);
  return `/control?${params}`;
}

function ConsoleLink({ href, go, children, className = 'con-link', ...props }) {
  return (
    <a {...props} href={href} className={className} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(href);
    }}>{children}</a>
  );
}

function External({ href, children }) {
  return <a className="con-link con-external" href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function responseStatus(status) {
  if (status == null) return { text: 'Could not check', tone: 'none' };
  if (status >= 200 && status < 300) return { text: 'Responding', tone: 'ok' };
  if (status >= 300 && status < 400) return { text: 'Redirecting', tone: 'warn' };
  return { text: `HTTP ${status}`, tone: 'bad' };
}

function explainPage(status) {
  if (status == null) return 'No result came back. Check again and ask the engineer on duty if it stays unavailable.';
  if (status >= 200 && status < 300) return 'The public page opened. Ask Support to confirm the affected task after signing in.';
  if (status >= 300 && status < 400) return 'The page sent the visitor to another address. Ask Support to confirm where it leads.';
  if (status === 401 || status === 403) return 'This check could not enter the page. Ask Support to check access before reporting an outage.';
  if (status === 404) return 'The page was missing at this address. Check the link with Support.';
  if (status === 429) return 'The service has limited requests. Pause repeated attempts and tell the engineer on duty.';
  return 'The page did not open correctly. Ask the engineer on duty to check it now.';
}

function readinessStatus(healthy) {
  if (healthy === true) return { text: 'Ready', tone: 'ok' };
  if (healthy === false) return { text: 'Needs attention', tone: 'bad' };
  return { text: 'Could not check', tone: 'none' };
}

function Health({ data, go, filter, setFilter }) {
  const services = [{ id: 'api', name: 'Shared service (API)', healthy: data.api.healthy }, ...data.databases]
    .map(({ id, name, healthy }) => ({ id, name, ...readinessStatus(healthy) }));
  const apps = data.surfaces.map((app) => ({ ...app, ...responseStatus(app.status) }));
  const needsReview = [...services, ...apps].filter(({ tone }) => tone !== 'ok').length;
  const missing = !data.surfaces.length || !data.databases.length;
  const failed = services.filter(row => row.tone === 'bad').map(row => row.name);
  const show = ({ tone }) => filter === 'all' || tone !== 'ok';
  const serviceRows = services.filter(show);
  const appRows = apps.filter(show);

  return (
    <section aria-labelledby="control-health">
      <header className="con-control-head">
        <div>
          <h2 id="control-health">App availability</h2>
          <p className="con-lede">Checks whether public pages open and services respond. Confirm any problem after sign-in separately.</p>
        </div>
        <label className="con-control-filter">
          Show
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All checks</option>
            <option value="review">Checks to review</option>
          </select>
        </label>
      </header>
      <p className="con-control-health-count" role="status">
        <Pill tone={missing || needsReview ? 'warn' : 'ok'}>{missing ? 'Checks missing' : needsReview ? `${needsReview} to review` : 'All checks passed'}</Pill>
        {data.api.checkedAt ? <span className="con-quiet">API checked <When at={data.api.checkedAt} /></span> : null}
      </p>
      {failed.length > 0 && <Notice tone="bad">{failed.join(', ')} {failed.length === 1 ? 'needs' : 'need'} attention. Clients may have trouble opening or saving work. Contact the engineer on duty now. Ask Support to check for an existing record before anyone tries to save again.</Notice>}
      {missing && <Notice>Some checks did not come back. Check status again and ask the engineer on duty to confirm any missing results.</Notice>}
      {!missing && !needsReview && filter === 'review' && <p>No checks need review. Choose All checks to see what was tested.</p>}
      {appRows.length ? <ul className="con-control-status" aria-label="Public pages">
        {appRows.map(({ id, name, url, text, tone, checkedAt, status }) => (
          <li key={id}>
            <div><External href={url}>{name}</External>{checkedAt ? <small>Checked <When at={checkedAt} /></small> : null}</div>
            <div>{tone === 'bad' && <small>Page check failed</small>}<Pill tone={tone}>{text}</Pill></div>
            <ConsoleLink href={controlHref('issue', id)} go={go} aria-label={`Investigate ${name}`}>Investigate<ArrowRight size={14} aria-hidden="true" /></ConsoleLink>
            {tone !== 'ok' && <p className="con-control-reason">{explainPage(status)}</p>}
          </li>
        ))}
      </ul> : null}
      {serviceRows.length ? <section className="con-control-readiness" aria-labelledby="control-databases">
        <h3 id="control-databases">API and databases</h3>
        <ul className="con-control-status" aria-label="API and database checks">
          {serviceRows.map(({ id, name, text, tone }) => <li key={id}><strong>{name}</strong><Pill tone={tone}>{text}</Pill></li>)}
        </ul>
      </section> : null}
    </section>
  );
}

function IssueGuide({ apps, appId, preview, go, unavailable }) {
  const [selected, setSelected] = useState(appId);
  const [symptomId, setSymptomId] = useState(ISSUE_TYPES[0][0]);
  const [copyState, setCopyState] = useState(null);
  const app = apps.find(({ id }) => id === selected) ?? apps[0];
  const [, symptom, evidence] = ISSUE_TYPES.find(([id]) => id === symptomId);
  const status = responseStatus(unavailable ? null : app.status);
  const brief = `${preview ? 'PRACTICE ONLY · ' : ''}# CLOR issue · ${app.name}\n\nApp: ${app.url}\nSymptom: ${symptom}\n${preview ? 'Example page check' : 'Public page check'}: ${status.text}\n${app.checkedAt ? `Checked at: ${new Date(app.checkedAt).toISOString()}\n` : ''}\nEvidence to capture: ${evidence}\n\nAgent request: Reproduce with test data, identify the cause, and verify the fix.\n`;
  const copied = !unavailable && copyState?.brief === brief && copyState.ok;
  const copyFailed = !unavailable && copyState?.brief === brief && !copyState.ok;

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopyState({ brief, ok: true });
    } catch {
      setCopyState({ brief, ok: false });
    }
  }

  return (
    <section aria-labelledby="control-issue">
      <h2 id="control-issue">Investigate an issue</h2>
      <ol className="con-control-steps">
        <li>
          <label className="con-control-field">Choose the affected app
            <select value={app.id} onChange={(event) => { setSelected(event.target.value); setCopyState(null); }}>
              {apps.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {!unavailable && <>
            <p className="con-quiet">Public page check <Pill tone={status.tone}>{status.text}</Pill></p>
            <p>{explainPage(app.status)}</p>
          </>}
        </li>
        <li>
          <label className="con-control-field">Choose what went wrong
            <select value={symptomId} onChange={(event) => { setSymptomId(event.target.value); setCopyState(null); }}>
              {ISSUE_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </li>
        <li>
          <h3>Prepare a note for engineering</h3>
          <p>{preview ? 'Practice only. Keep the example here.' : 'Copying sends nothing. Share the note privately with the engineer on duty.'} Leave out passwords, sign-in codes and client records.</p>
          <p key={symptomId} className="con-state-change">{evidence}</p>
          <div className="con-control-actions">
            <button type="button" className="ui-btn con-btn-primary" disabled={unavailable} onClick={copyBrief}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Clipboard size={15} aria-hidden="true" />}
              {copied ? 'Brief copied' : 'Copy issue brief'}
            </button>
            <ConsoleLink href="/monitoring" go={go}>Open Monitoring & fixes</ConsoleLink>
          </div>
          <p role="status" className={copyFailed ? 'con-quiet' : 'con-explore-sr'}>
            {copied ? 'Issue brief copied.' : copyFailed ? 'Select and copy the brief below.' : ''}
          </p>
          {copyFailed ? <textarea className="con-monitor-copy" aria-label="Issue brief" readOnly value={brief} onFocus={(event) => event.currentTarget.select()} /> : null}
        </li>
      </ol>
    </section>
  );
}

function ReleaseGuide({ release, action, submittedStep, startStep, me, go }) {
  const state = release.error ? null : release.data;
  if (release.expired) return <Notice>{release.error.message}</Notice>;
  if (!state) return release.error ? <><Notice tone="bad">Could not confirm the latest update. Check again before starting a run.</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={release.reload} disabled={release.loading}>Try again</button></> : <Loading />;

  const [next, detail] = RELEASE_NEXT[state.next] ?? RELEASE_NEXT.UNKNOWN;
  const canPrepare = ['OWNER', 'ENGINEER'].includes(me.role) && me.github?.connected;
  const testStatus = state.tests?.status === 'completed'
    ? state.tests.conclusion === 'success' ? 'Passed' : 'Did not pass'
    : state.tests ? 'Running' : 'No result';
  const stages = [
    ['Verify the change', testStatus, testStatus === 'Passed' ? 'ok' : testStatus === 'Did not pass' ? 'bad' : 'none'],
    ['Prepare the release', state.staged ? 'Prepared' : 'Not prepared', state.staged ? 'ok' : 'none'],
    ['Review and publish', state.next === 'NOTHING' ? 'No release pending' : state.next === 'RELEASE' ? 'Owner review' : state.next === 'BUSY' ? 'Workflow active' : 'Waiting',
      state.next === 'NOTHING' ? 'ok' : state.next === 'BUSY' || state.next === 'RELEASE' ? 'warn' : 'none'],
  ];
  const activeStep = ['TESTS', 'TESTS_RUNNING'].includes(state.next) ? 0 : state.next === 'STAGE' ? 1 : state.next === 'RELEASE' ? 2 : -1;
  const canAct = state.head?.sha && state.reachable !== false && canPrepare && ['TESTS', 'STAGE'].includes(state.next);
  const tests = state.next === 'TESTS';
  const label = tests ? 'Run full tests' : 'Prepare staging';
  const step = `${state.head?.sha ?? state.head?.short}:${state.next}`;

  return (
    <section aria-labelledby="control-release">
      <header className="con-control-head">
        <div><h2 id="control-release">Release a change</h2><p className="con-lede">{next}. {detail}</p></div>
        <ConsoleLink href="/releases" go={go} className="ui-btn ui-btn-secondary">Open Releases<ArrowRight size={15} aria-hidden="true" /></ConsoleLink>
      </header>
      {action.error ? <Notice tone="bad">{action.error}</Notice> : null}
      {action.done ? <Notice tone="ok">{action.done}</Notice> : null}
      <dl className="con-control-release-facts">
        <div><dt>Live API</dt><dd>{state.serving ?? 'Could not check'}</dd></div>
        <div><dt>Current change</dt><dd>{state.head?.short ?? 'Could not check'}</dd></div>
      </dl>
      <ol className="con-control-release-flow" aria-label="Release steps">
        {stages.map(([title, status, tone], index) => (
          <li key={title} aria-current={index === activeStep ? 'step' : undefined}>
            <span className="con-control-stage-number" aria-hidden="true">{index + 1}</span>
            <strong>{title}</strong><Pill tone={tone}>{status}</Pill>
          </li>
        ))}
      </ol>
      {canAct && action.errorCode !== 'RELEASE_UNCONFIRMED' ? (
        <button type="button" className="ui-btn con-btn-primary" disabled={Boolean(action.busy || (action.done && submittedStep === step) || release.loading)}
          onClick={() => startStep(step, tests ? 'tests' : 'stage', () => tests ? api.runTests(state.head.sha) : api.stage(state.head.sha),
            tests ? 'GitHub accepted the full test run. Track it in Releases.' : 'The staging workflow has started. Track approvals in Releases.')}>
          <ClipboardCheck size={15} aria-hidden="true" />{action.busy ? 'Starting…' : label}
        </button>
      ) : null}
      {state.next === 'RELEASE' && me.role !== 'OWNER' ? <p className="con-quiet">An owner publishes this release.</p> : null}
    </section>
  );
}

function Operations({ go, me, question }) {
  return (
    <section aria-labelledby="control-ops">
      <h2 id="control-ops">Manage operations</h2>
      <p className="con-lede">For a client call, choose a question to see who can help. Console access does not grant access to Ops.</p>
      <ClientHelp key={question} initialQuestion={question} />
      <ul className="con-control-operations">
        {OPS.map(({ path, label, detail, Icon }) => (
          <li key={path}>
            <a href={`https://ops.clor.in/#/${path}`} target="_blank" rel="noreferrer">
              <span className="con-explore-icon"><Icon size={18} aria-hidden="true" /></span>
              <span><strong>{label}</strong><small>{detail}</small></span>
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      <div className="con-control-actions con-control-links">
        <ConsoleLink href="/log" go={go}><ListChecks size={15} aria-hidden="true" />Console activity</ConsoleLink>
        {me.role === 'OWNER' ? <ConsoleLink href="/members" go={go}><ShieldCheck size={15} aria-hidden="true" />Console access</ConsoleLink> : null}
      </div>
    </section>
  );
}

export default function Control({ me, go }) {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('task');
  const task = TASKS.some(({ id }) => id === requested) ? requested : 'health';
  const [filter, setFilter] = useState('all');
  const health = useStatusCheck(api.control);
  const hasChecks = health.data?.api && Array.isArray(health.data.databases) && Array.isArray(health.data.surfaces);
  const release = useStatusCheck(api.releases);
  const action = useAction(release.reload, release.validUntil);
  const [submittedStep, setSubmittedStep] = useState(null);
  function startStep(step, key, run, message) {
    setSubmittedStep(step);
    return action.run(key, run, message);
  }
  const checkingRelease = task === 'release';
  const refresh = checkingRelease ? release : health;
  const moving = checkingRelease && !release.error && !release.loading && ['BUSY', 'TESTS_RUNNING'].includes(release.data?.next);
  const reloadRelease = release.reload;
  useEffect(() => {
    if (!moving) return undefined;
    const timer = setInterval(reloadRelease, 10_000);
    return () => clearInterval(timer);
  }, [moving, reloadRelease]);

  return (
    <div className="con-explore con-control">
      <header className="con-head">
        <h1 className="con-control-title">Platform control</h1>
        {task !== 'operations' && task !== 'checks' ? <button type="button" className="ui-btn ui-btn-secondary" disabled={refresh.loading} onClick={refresh.reload}>
          <RefreshCw size={15} aria-hidden="true" />{refresh.loading ? 'Checking…' : 'Check status'}
        </button> : null}
      </header>
      <nav className="con-control-nav" aria-label="Platform tasks">
        {TASKS.map(({ id, label, Icon }) => (
          <ConsoleLink key={id} href={controlHref(id)} go={go} aria-current={task === id ? 'page' : undefined}>
            <Icon size={17} aria-hidden="true" />{label}
          </ConsoleLink>
        ))}
      </nav>
      {health.data?.preview ? <p className="con-quiet con-control-preview">Preview data</p> : null}
      <div className="con-control-panel">
        {task === 'release' ? <ReleaseGuide release={release} action={action} submittedStep={submittedStep} startStep={startStep} me={me} go={go} /> : null}
        {task === 'checks' ? <SavedPlatformChecks key={params.get('run')} runId={params.get('run')} /> : null}
        {task === 'operations' ? <Operations go={go} me={me} question={params.get('question')} /> : null}
        {task === 'health' || task === 'issue' ? <>
          {health.loading ? <Loading /> : health.error ? <Notice tone={health.expired ? 'warn' : 'bad'}>{health.error.message}</Notice>
            : !hasChecks ? <Notice>Some checks did not come back. Check status again or ask the engineer on duty for help.</Notice> : null}
          {task === 'health' && !health.loading && !health.error && hasChecks ? <Health data={health.data} go={go} filter={filter} setFilter={setFilter} /> : null}
          {task === 'issue' && hasChecks && health.data.surfaces.length
            ? <IssueGuide unavailable={Boolean(health.loading || health.error)} key={params.get('app')} apps={health.data.surfaces} appId={params.get('app')} preview={health.data.preview} go={go} />
            : task === 'issue' && hasChecks && !health.error && !health.loading ? <Notice>No app list came back. Check status again or ask the engineer on duty for help.</Notice> : null}
        </> : null}
      </div>
    </div>
  );
}
