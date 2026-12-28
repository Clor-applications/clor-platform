import { useContactDeadline } from './useContactDeadline';
import { platformSummary, publicationPath, webDecision } from './publicationStatus';
import React, { useState } from 'react';
import { DashboardArt } from '@ui/components/brand/DashboardArt';
import { ListSkeleton } from '@ui/components/ui/ListFeedback';
import scene from './assets/console-scene.webp';
import { Activity, ArrowRight, GitPullRequest, History, RefreshCw, Rocket, Search, Siren } from 'lucide-react';

import FirstShift from './FirstShift';
import ShiftHandover from './ShiftHandover';
import { checkTitle, contactSummary, incidentReading, linkedTickets, supportSummary, openedBy, releaseOverview, reviewNotifications, shiftAdvice, checkMeaning, serviceCheck } from './operatorStatus';
import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import { Notice, PageHead, Pill, When } from './kit';
import { incidentGuide, knowledgeHref, suggestedGuides } from './knowledgeArticles';
import './developer-home.css';

const incidentLabels = { OPEN: 'Open', INVESTIGATING: 'Investigating', FIX_IN_PROGRESS: 'Fix in progress' };

function HomeLink({ go, href, className = 'con-link', children }) {
  return <a className={className} href={href} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function StatusQueue({ alarms, overview, go, review, notifications }) {
  const [group, setGroup] = useState('all');
  const feed = alarms.data;
  const available = !alarms.error && !alarms.loading && feed?.reachable;
  const open = (feed?.incidents || []).filter(({ step }) => step !== 'VERIFIED');
  const activeById = new Map(feed?.alarms?.map((alarm) => [alarm.id, alarm]));
  const tracked = open.filter(item => !review.changed.has(item.id)).map((incident) => {
    const alarm = activeById.get(incident.alarmId);
    const reading = available && incidentReading(incident, alarm);
    const firing = reading === 'ALARM';
    const cleared = reading === 'OK' && !feed.preview;
    const evidence = incident.events.filter(({ kind }) => kind === 'REQUEST');
    const latest = evidence.at(-1)?.request;
    return {
      key: incident.id, priority: firing ? 0 : 1, title: checkTitle(alarm, incident.alarmId),
      detail: [latest?.operation, available && !feed.preview && supportSummary(linkedTickets(incident)), openedBy(incident), available && !feed.preview && contactSummary(incident.contact), firing && incidentLabels[incident.step]].filter(Boolean).join(' · '),
      time: cleared ? alarm.changedAt : incident.detectedAt,
      label: firing ? 'Action needed now' : cleared ? 'Check recovery' : incidentLabels[incident.step], tone: firing ? 'bad' : 'warn',
      guide: incidentGuide(incident.alarmId, evidence),
      href: `/monitoring?${new URLSearchParams({ incident: incident.id })}`, action: 'Open incident', icon: Siren,
    };
  });
  const untracked = available ? (feed?.alarms || []).filter((alarm) => alarm.state === 'ALARM' && !review.changedWarnings.has(alarm.id) && !open.some(item => incidentReading(item, alarm) === 'ALARM')) : [];
  const flagged = untracked.map((alarm) => ({
    key: alarm.id, priority: 0, title: checkTitle(alarm), detail: open.some(item => item.alarmId === alarm.id)
      ? 'There is a separate open incident for this service. Check both start times.' : Array.isArray(feed.incidents) ? 'No open incident' : 'Check whether someone is already investigating.',
    time: alarm.changedAt, label: 'Action needed now', tone: 'bad', guide: incidentGuide(alarm.id),
    href: `/monitoring?${new URLSearchParams({ alarm: alarm.id })}`, action: 'Open alert', icon: Siren,
  }));
  const rows = overview.error || overview.loading ? [] : overview.data?.rows || [];
  const health = rows.find(({ key }) => key === 'api');
  const missingCheck = ['api', 'tests', 'backup', 'security'].some(key => !rows.some(row => row.key === key));
  const failedPulls = overview.error || overview.loading ? null : overview.data?.failedPulls;
  const checks = (failedPulls || []).map((pull) => ({
    key: `pull-${pull.number}`, priority: 2, title: pull.title, detail: `${pull.area} · Opened by ${pull.author} · #${pull.number}`,
    time: pull.pushedAt, label: 'Checks failing', tone: 'bad', href: `/pulls?pull=${pull.number}`, action: 'Review change', icon: GitPullRequest,
  }));
  if (review.urgent || review.incident) checks.push({
    key: 'notification-incident', priority: review.urgent ? 0 : 1,
    title: review.urgent ? 'Check a service warning in Notifications' : 'Check the latest incident update',
    detail: review.ticketsDiffer
      ? 'The linked tickets differ. Refresh Daily overview and ask Support to confirm which cases need checking.'
      : 'Refresh Daily overview. Confirm the affected task, contact and next update with the engineer on duty.',
    label: 'Results differ', tone: review.urgent ? 'bad' : 'warn', href: '/notifications', action: 'Review notifications', icon: Siren,
  });
  if (review.platform) checks.push({
    key: 'notification-check', priority: 2, title: 'A saved platform check needs attention',
    detail: 'Ask engineering which work may be delayed. Check the original task before reporting recovery.',
    label: 'Review needed', tone: 'warn', href: '/notifications', action: 'Find saved check', icon: Activity,
  });
  for (const check of rows.filter(({ key, tone }) => ['tests', 'security', 'backup', 'migration'].includes(key) && tone === 'bad')) {
    const title = { tests: 'Software checks need attention', security: 'Security checks need attention', backup: 'Database backup needs attention', migration: 'A database change failed' }[check.key];
    checks.unshift({ key: check.key, priority: 2, title, detail: check.fact, time: check.since || check.checkedAt,
      label: check.state, tone: 'bad', href: '/overview', action: 'Review check status', icon: Activity });
  }
  if (health?.tone === 'bad') checks.unshift({
    key: 'api-health', priority: 0, title: 'The shared service failed a check', detail: 'Clients may have trouble loading or saving work. Ask engineering to check affected apps now.', time: health.checkedAt,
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
  const checksUnknown = !Array.isArray(failedPulls) || missingCheck || rows.some(row => !['ok', 'warn', 'bad'].includes(row.tone) || !row.checkedAt);
  const alarmsUnknown = !available || !Array.isArray(feed.incidents) || !feed.alarms?.length || feed.alarms.some(({ state }) => !['OK', 'ALARM'].includes(state));
  const inboxMissing = notifications?.error || notifications?.data?.incomplete;
  const interrupted = inboxMissing || alarms.error || alarmsUnknown || overview.error || (overview.data && checksUnknown);
  const loading = alarms.loading || overview.loading;

  return <section className="con-home-panel" aria-labelledby="home-attention">
    <header className="con-home-heading"><h2 id="home-attention">Needs attention</h2>
      {queue.length > 0 && <span className="con-home-count">{queue.length} {queue.length === 1 ? 'item' : 'items'}</span>}
    </header>
    {!loading && interrupted ? <Notice>{alarms.expired || overview.expired
      ? (tracked.length ? 'These incidents were open at the last check. Refresh to confirm their status.' : 'Current alerts and checks need a refresh.')
      : available && !Array.isArray(feed.incidents) ? 'The incident list is unavailable. Ask the engineer on duty to check existing work.'
      : inboxMissing && !alarmsUnknown ? 'Some notifications are unavailable. Ask the shift lead to check outstanding work.'
      : available && !alarmsUnknown ? 'Some checks are unavailable.' : 'Cloud alarm status is unavailable.'}</Notice> : null}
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
    </ul> : loading ? <ListSkeleton label="Checking incidents and changes…" rows={3} /> : interrupted || notifications?.loading || !health || health.tone === 'none' ? null : <p className="con-home-empty">No active alerts, open incidents or failed checks in this list.</p>}
  </section>;
}

function ReleasePanel({ releases, overview, go, review }) {
  const release = releases.error || releases.loading ? null : releases.data;
  const overviewData = overview.error || overview.loading ? null : overview.data;
  const live = overviewData?.liveApi;
  const { waiting, next } = releaseOverview(release) || {};
  const web = webDecision(release?.evidence);
  const mixed = release?.next === 'NOTHING' && release.evidence?.rows?.some(row => row.status === 'MIXED');
  return <section className="con-home-panel con-home-releases" aria-labelledby="home-release">
    <header className="con-home-heading"><h2 id="home-release">Release desk</h2><Rocket size={19} aria-hidden="true" /></header>
    <div className="con-home-live">
      <small>Shared service version (API)</small>
      {live ? <strong><code>{live.revision}</code>{live.percent < 100 ? ` · ${live.percent}% of customer requests` : ''}</strong>
        : <strong>{overview.loading ? 'Checking…' : 'Unavailable'}</strong>}
      {live?.checkedAt ? <span className="con-quiet">Checked <When at={live.checkedAt} /></span> : null}
      <small>{platformSummary(release?.evidence) || 'App screens and the website can have different versions.'}</small>
      <HomeLink go={go} href={publicationPath}>Which apps are live?<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      <HomeLink go={go} href="/release-health">Check release health<ArrowRight size={14} aria-hidden="true" /></HomeLink>
    </div>
    <div className="con-home-release-next">
      {review.approval ? <>
        <h3>Check which release is waiting</h3>
        <p>Notifications and Releases differ. Ask the designated owner to verify the run number and destination on GitHub.</p>
        <HomeLink go={go} href="/notifications">Review messages<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </> : waiting ? <><Pill tone="warn">Waiting for approval</Pill><h3>{waiting.title}</h3>
        <p>Started by {waiting.actor} · Owner approval</p>
        <HomeLink go={go} href={`/releases?run=${waiting.id}`}>Review release<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </> : web ? <>
        <h3>{web.title}</h3>
        <p>{web.detail}</p>
        <HomeLink go={go} href={publicationPath}>See web review<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </> : mixed ? <>
        <h3>Check what customers can use</h3>
        <p>Confirm the affected sites and the last task result with the web team before announcing an update.</p>
        <HomeLink go={go} href={publicationPath}>View affected sites<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </> : <>
        <h3>{next?.[0] || (releases.loading ? 'Checking releases…' : 'Release status unavailable')}</h3>
        {next?.[1] ? <p>{next[1]}</p> : null}
        <HomeLink go={go} href="/releases">Open Releases<ArrowRight size={14} aria-hidden="true" /></HomeLink>
      </>}
    </div>
    <HomeLink go={go} href="/overview" className="con-link con-home-overview">Full platform status<ArrowRight size={14} aria-hidden="true" /></HomeLink>
  </section>;
}

function CheckSummary({ overview, alarms, review, go }) {
  const checks = overview.error ? [] : (overview.data?.rows || []).filter(
    (row) => ['api', 'tests', 'security', 'backup'].includes(row.key) && row.name && row.state,
  ).map(row => serviceCheck(row, alarms, review));
  if (overview.loading) return <ListSkeleton label="Checking platform status…" rows={1} />;
  if (!checks.length) return null;
  return <ul className="con-home-health" aria-label="Recent health checks">
    {checks.map(({ key, name, state, tone, checkedAt, monitor }) => (
      <li key={key}>
        <HomeLink go={go} href={monitor?.startsWith('/monitoring') ? monitor : '/overview'} className="con-home-check">
          <strong>{name}</strong>{' '}<Pill tone={tone}>{state}</Pill>{' '}
          <span className="con-home-meaning">{checkMeaning(key)}</span>
          <small>{checkedAt ? <>Checked <When at={checkedAt} /></> : 'Not checked yet'}</small>
        </HomeLink>
      </li>
    ))}
  </ul>;
}

export default function DeveloperHome({ me, go, notifications }) {
  const overview = useStatusCheck(api.overview);
  const alarms = useStatusCheck(api.incidents);
  const releases = useStatusCheck(api.releases);
  useContactDeadline(alarms.data?.incidents);
  const review = reviewNotifications(alarms.error ? null : alarms.data, releases.error ? null : releases.data,
    notifications?.error || alarms.loading || releases.loading ? null : notifications?.data);
  const advice = shiftAdvice(overview, alarms, releases, me.role, notifications, review);
  const canLookup = me.role === 'OWNER' || me.role === 'ENGINEER';
  const checking = overview.loading || alarms.loading || releases.loading;
  const lastRead = Math.min(overview.started, alarms.started, releases.started);
  const refresh = () => { overview.reload(); alarms.reload(); releases.reload(); notifications?.reload(); };
  return <div className="con-developer-home">
    <div className="con-scene-band">
    <PageHead title="Daily overview" titleClassName="con-display-title">
      {advice.preview ? <Pill>Preview data</Pill> : null}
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
    {!checking && Number.isFinite(lastRead) && ![overview, alarms, releases].some(check => check.error) &&
      <p className="con-quiet">Page loaded at {new Date(lastRead).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} on this device. Refresh for changes.</p>}
    <div className="con-shift-tools">
      <FirstShift />
      <ShiftHandover notifications={notifications} overview={overview} alarms={alarms} releases={releases} refresh={refresh} />
    </div>
    <CheckSummary overview={overview} alarms={alarms} review={review} go={go} />
    <div className="con-home-quick">
      <div className="con-home-lookups">
        <HomeLink go={go} href="/monitoring?focus=ticket" className="con-home-quick-link"><Search size={18} aria-hidden="true" /> Find by ticket <ArrowRight size={16} aria-hidden="true" /></HomeLink>
        {canLookup ? <HomeLink go={go} href="/monitoring?focus=request" className="con-home-quick-link"><Search size={18} aria-hidden="true" /> Find request <ArrowRight size={16} aria-hidden="true" /></HomeLink> : null}
      </div>
      <form role="search" aria-label="Search the Knowledge base" onSubmit={(event) => {
        event.preventDefault();
        const query = event.currentTarget.elements.namedItem('developer-knowledge-search').value.trim();
        const matches = suggestedGuides(query);
        if (matches.length === 1) return go(knowledgeHref(matches[0]));
        go('/knowledge', { knowledgeQuery: query });
      }}>
        <label className="sr-only" htmlFor="developer-knowledge-search">Search the Knowledge base</label>
        <div><input id="developer-knowledge-search" type="search" placeholder="Try “invoice won’t save”" maxLength={120}
          autoComplete="off" spellCheck={false} aria-describedby="home-search-hint" />
          <button type="submit" className="ui-btn ui-btn-secondary ui-btn-sm">Search</button>
        </div>
        <span className="con-quiet" id="home-search-hint">Leave out names, codes and payment details.</span>
      </form>
    </div>
    <div className="con-home-grid">
      <StatusQueue review={review} notifications={notifications} alarms={alarms} overview={overview} go={go} />
      <ReleasePanel review={review} releases={releases} overview={overview} go={go} />
    </div>
  </div>;
}
