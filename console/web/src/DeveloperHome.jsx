import React, { useState } from 'react';
import { DashboardArt } from '@ui/components/brand/DashboardArt';
import { ListSkeleton } from '@ui/components/ui/ListFeedback';
import scene from './assets/console-scene.webp';
import { Activity, ArrowRight, GitPullRequest, History, RefreshCw, Rocket, Search, Siren } from 'lucide-react';

import { shiftAdvice, checkMeaning } from './operatorStatus';
import { api } from './api';
import { Notice, PageHead, Pill, When, useLoad } from './kit';
import { incidentGuide, knowledgeHref } from './knowledgeArticles';
import './developer-home.css';

const incidentLabels = { OPEN: 'Open', INVESTIGATING: 'Investigating', FIX_IN_PROGRESS: 'Fix in progress' };

function HomeLink({ go, href, className = 'con-link', children }) {
  return <a className={className} href={href} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function StatusQueue({ alarms, overview, go }) {
  const [group, setGroup] = useState('all');
  const feed = alarms.data;
  const available = !alarms.error && feed?.reachable;
  const open = (feed?.incidents || []).filter(({ step }) => step !== 'VERIFIED');
  const activeById = new Map(feed?.alarms?.map((alarm) => [alarm.id, alarm]));
  const tracked = open.map((incident) => {
    const alarm = activeById.get(incident.alarmId);
    const firing = available && alarm?.state === 'ALARM';
    const evidence = incident.events.filter(({ kind }) => kind === 'REQUEST');
    const latest = evidence.at(-1)?.request;
    return {
      key: incident.id, priority: firing ? 0 : 1, title: alarm?.title || incident.alarmId,
      detail: [latest?.operation, alarm?.area, `Owner ${incident.owner}`, firing && incidentLabels[incident.step]].filter(Boolean).join(' · '),
      time: incident.detectedAt, label: firing ? 'Action needed now' : incidentLabels[incident.step], tone: firing ? 'bad' : 'warn',
      guide: incidentGuide(incident.alarmId, evidence),
      href: `/monitoring?${new URLSearchParams({ incident: incident.id })}`, action: 'Open incident', icon: Siren,
    };
  });
  const untracked = available ? (feed?.alarms || []).filter((alarm) => alarm.state === 'ALARM' && !open.some(({ alarmId }) => alarmId === alarm.id)) : [];
  const flagged = untracked.map((alarm) => ({
    key: alarm.id, priority: 0, title: alarm.title, detail: `${alarm.area} · Unassigned`,
    time: alarm.changedAt, label: 'Action needed now', tone: 'bad', guide: incidentGuide(alarm.id),
    href: `/monitoring?${new URLSearchParams({ alarm: alarm.id })}`, action: 'Open alert', icon: Siren,
  }));
  const rows = overview.error ? [] : overview.data?.rows || [];
  const health = rows.find(({ key }) => key === 'api');
  const missingCheck = ['api', 'tests', 'backup', 'security'].some(key => !rows.some(row => row.key === key));
  const failedPulls = overview.error ? null : overview.data?.failedPulls;
  const checks = (failedPulls || []).map((pull) => ({
    key: `pull-${pull.number}`, priority: 2, title: pull.title, detail: `${pull.area} · Opened by ${pull.author} · #${pull.number}`,
    time: pull.pushedAt, label: 'Checks failing', tone: 'bad', href: `/pulls?pull=${pull.number}`, action: 'Review change', icon: GitPullRequest,
  }));
  for (const check of rows.filter(({ key, tone }) => ['tests', 'security', 'backup'].includes(key) && tone === 'bad')) {
    const title = { tests: 'Main branch checks are failing', security: 'Security checks need attention', backup: 'Database backup needs attention' }[check.key];
    checks.unshift({ key: check.key, priority: 2, title, detail: check.fact, time: check.since || check.checkedAt,
      label: check.state, tone: 'bad', href: '/overview', action: 'Review check status', icon: Activity });
  }
  if (health?.tone === 'bad' && !tracked.some(({ priority }) => priority === 0) && !flagged.length) checks.unshift({
    key: 'api-health', priority: 0, title: 'API health check failed', detail: 'Shared API · Check affected apps', time: health.checkedAt,
    label: 'Action needed now', tone: 'bad', href: '/control?task=health', action: 'Check health', icon: Activity,
  });
  const queue = [...tracked, ...flagged, ...checks].sort((a, b) => a.priority - b.priority || new Date(b.time || 0) - new Date(a.time || 0));
  const groups = [
    ['all', 'All', queue],
    ['alerts', 'Incidents and alerts', queue.filter(row => row.priority < 2)],
    ['checks', 'Checks', queue.filter(row => row.priority === 2)],
  ];
  // A new urgent alert must remain visible even when someone is reviewing checks.
  const urgent = queue.filter(row => row.priority === 0);
  const visible = groups.find(([key]) => key === group)[2];
  const checksUnknown = !Array.isArray(failedPulls) || missingCheck || rows.some(row => row.tone === 'none' || !row.checkedAt);
  const alarmsUnknown = feed && (!available || !feed.alarms?.length || feed.alarms.some(({ state }) => !state || state === 'INSUFFICIENT_DATA'));
  const interrupted = alarms.error || alarmsUnknown || overview.error || (overview.data && checksUnknown);
  const loading = (!feed && alarms.loading) || (!overview.data && overview.loading);

  return <section className="con-home-panel" aria-labelledby="home-attention">
    <header className="con-home-heading"><h2 id="home-attention">Needs attention</h2>
      {queue.length > 0 && <span className="con-home-count">{queue.length} {queue.length === 1 ? 'item' : 'items'}</span>}
    </header>
    {interrupted ? <Notice>{available ? 'Some checks are unavailable.' : 'Cloud alarm status is unavailable.'}</Notice> : null}
    {queue.length > 0 && <div className="con-queue-filters" role="group" aria-label="Filter attention items">
      {groups.map(([key, label, items]) => <button key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)}>
        {label} <span>{items.length}</span>
      </button>)}
    </div>}
    {group === 'checks' && urgent.length > 0 && <button type="button" className="con-queue-alert" onClick={() => setGroup('alerts')}>
      <Siren size={16} aria-hidden="true" /> {urgent.length} urgent {urgent.length === 1 ? 'alert' : 'alerts'} · Show alerts
    </button>}
    {queue.length && !visible.length ? <p className="con-quiet">No matching items. <button type="button" className="con-link" onClick={() => setGroup('all')}>Show all</button></p>
      : queue.length ? <ul className="con-home-queue">
      {visible.map(({ key, title, detail, time, label, tone, priority, guide, href, action, icon: Icon }) => <li key={key} data-urgent={priority === 0 || undefined}>
        <span className="con-home-icon" data-tone={tone}><Icon size={17} aria-hidden="true" /></span>
        <div className="con-home-task">
          <div><strong>{title}</strong><Pill tone={tone}>{label}</Pill></div>
          <p>{detail}{time ? <> · <When at={time} /></> : null}</p>
          <div className="con-home-task-actions">
            <HomeLink go={go} href={href}>{action}<ArrowRight size={14} aria-hidden="true" /></HomeLink>
            {guide ? <HomeLink go={go} href={knowledgeHref(guide.id)}>{guide.title}</HomeLink> : null}
          </div>
        </div>
      </li>)}
    </ul> : loading ? <ListSkeleton label="Checking incidents and changes…" rows={3} /> : interrupted || !health || health.tone === 'none' ? <p className="con-quiet">Some sources still need to be checked.</p> : <p className="con-home-empty">No active alerts, open incidents or failed checks in this list.</p>}
  </section>;
}

const releaseSteps = {
  NOTHING: ['No release waiting', 'No shared service update is waiting. Check each changed site separately.'],
  TESTS: ['Tests needed', 'An engineer needs to test the proposed update.'],
  TESTS_RUNNING: ['Tests running', 'Wait for the results before preparing a test copy.'],
  STAGE: ['Ready to prepare', 'An engineer can prepare a test copy without moving customers.'],
  RELEASE: ['Ready for owner review', 'The test copy is ready. An owner decides when to move customers.'],
  BUSY: ['Release in progress', 'Open Releases for the current step.'],
};

function ReleasePanel({ releases, overview, go }) {
  const release = releases.error ? null : releases.data;
  const overviewData = overview.error ? null : overview.data;
  const live = overviewData?.liveApi;
  const currentRun = release?.reachable ? release.runs?.find(({ status }) => status !== 'completed') : null;
  const waiting = currentRun?.status === 'waiting' ? currentRun : null;
  const next = release?.reachable ? releaseSteps[release.next] : null;
  return <section className="con-home-panel con-home-releases" aria-labelledby="home-release">
    <header className="con-home-heading"><h2 id="home-release">Release desk</h2><Rocket size={19} aria-hidden="true" /></header>
    <div className="con-home-live">
      <small>Shared service version (API)</small>
      {live ? <strong><code>{live.revision}</code>{live.percent < 100 ? ` · ${live.percent}% of customer requests` : ''}</strong>
        : <strong>{overview.loading && !overview.data ? 'Checking…' : 'Unavailable'}</strong>}
      {live?.checkedAt ? <span className="con-quiet">Checked <When at={live.checkedAt} /></span> : null}
      <small>App screens and the website can have different versions.</small>
      <HomeLink go={go} href="/release-health">Check release health<ArrowRight size={14} aria-hidden="true" /></HomeLink>
    </div>
    <div className="con-home-release-next">
      {waiting ? <><Pill tone="warn">Waiting for approval</Pill><h3>{waiting.title}</h3>
        <p>Started by {waiting.actor} · Owner approval</p>
        <HomeLink go={go} href={`/releases?run=${waiting.id}`}>Review release<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </> : <>
        <h3>{next?.[0] || (releases.loading && !releases.data ? 'Checking releases…' : 'Release status unavailable')}</h3>
        {next?.[1] ? <p>{next[1]}</p> : null}
        <HomeLink go={go} href="/releases">Open Releases<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </>}
    </div>
    <HomeLink go={go} href="/overview" className="con-link con-home-overview">Full platform status<ArrowRight size={14} aria-hidden="true" /></HomeLink>
  </section>;
}

function CheckSummary({ overview, go }) {
  const checks = overview.error ? [] : (overview.data?.rows || []).filter(
    (row) => ['api', 'tests', 'security', 'backup'].includes(row.key) && row.name && row.state,
  );
  if (overview.loading && !overview.data) return <ListSkeleton label="Checking platform status…" rows={1} />;
  if (!checks.length) return null;
  return <ul className="con-home-health" aria-label="Recent health checks">
    {checks.map(({ key, name, state, tone, checkedAt }) => (
      <li key={key}>
        <HomeLink go={go} href="/overview" className="con-home-check">
          <strong>{name}</strong>{' '}<Pill tone={tone}>{state}</Pill>{' '}
          <span className="con-home-meaning">{checkMeaning(key)}</span>
          <small>{checkedAt ? <>Checked <When at={checkedAt} /></> : 'Not checked yet'}</small>
        </HomeLink>
      </li>
    ))}
  </ul>;
}

export default function DeveloperHome({ me, go }) {
  const overview = useLoad(api.overview);
  const alarms = useLoad(api.incidents);
  const releases = useLoad(api.releases);
  const advice = shiftAdvice(overview, alarms, releases, me.role);
  const canLookup = me.role === 'OWNER' || me.role === 'ENGINEER';
  const checking = overview.loading || alarms.loading || releases.loading;
  const refresh = () => { overview.reload(); alarms.reload(); releases.reload(); };
  return <div className="con-developer-home">
    <div className="con-scene-band">
    <PageHead title="Daily overview" titleClassName="con-display-title">
      {overview.data?.preview || alarms.data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={checking} onClick={refresh}>
        <RefreshCw size={15} aria-hidden="true" /> {checking ? 'Checking…' : 'Refresh'}
      </button>
      <HomeLink go={go} href="/timeline" className="ui-btn ui-btn-secondary ui-btn-sm"><History size={15} aria-hidden="true" /> Change timeline</HomeLink>
    </PageHead>
      <DashboardArt src={scene} />
    </div>
    <section className="con-shift" data-tone={advice.preview ? 'none' : advice.tone} aria-label="What to do first">
      <div aria-live="polite">
        <h2>{advice.preview ? 'Practice only · ' : ''}{advice.title}</h2>
        <p>{advice.preview ? 'These are sample results. Do not contact clients or report an outage. ' : ''}{advice.detail}</p>
      </div>
      {advice.href && <HomeLink go={go} href={advice.href} className="ui-btn ui-btn-secondary">{advice.action}<ArrowRight size={15} aria-hidden="true" /></HomeLink>}
    </section>
    <CheckSummary overview={overview} go={go} />
    <div className="con-home-quick">
      {canLookup ? <HomeLink go={go} href="/monitoring?focus=request" className="con-home-quick-link"><Search size={18} aria-hidden="true" /> Find request <ArrowRight size={16} aria-hidden="true" /></HomeLink> : null}
      <form role="search" aria-label="Search the Knowledge base" onSubmit={(event) => {
        event.preventDefault();
        const query = String(new FormData(event.currentTarget).get('q') || '').trim();
        go(query ? `/knowledge?${new URLSearchParams({ q: query })}` : '/knowledge');
      }}>
        <label className="sr-only" htmlFor="developer-knowledge-search">Search the Knowledge base</label>
        <div><input name="q" id="developer-knowledge-search" type="search" placeholder="Search guides, for example “invoice won’t save”" maxLength={120} />
          <button type="submit" className="ui-btn ui-btn-secondary ui-btn-sm">Search</button>
        </div>
      </form>
    </div>
    <div className="con-home-grid">
      <StatusQueue alarms={alarms} overview={overview} go={go} />
      <ReleasePanel releases={releases} overview={overview} go={go} />
    </div>
  </div>;
}
