import React, { useState } from 'react';
import { ArrowRight, CircleCheck, RefreshCw, Rocket, Siren } from 'lucide-react';

import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import { Loading, Notice, PageHead, Pill, exact } from './kit';
import './change-timeline.css';

const TYPES = {
  all: { label: 'All events' },
  release: { label: 'Releases', icon: Rocket },
  alert: { label: 'Alerts', icon: Siren },
  recovery: { label: 'Recoveries', icon: CircleCheck },
};
const RANGES = { '24h': 24, '7d': 168, '30d': 720 };
const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function timelineEvents(releases, incidents, currentAlarms) {
  const live = releases?.activeDeployment;
  const entries = (releases?.history || []).filter(({ tag }) => tag !== live?.tag).map(({ tag, by, at }) => ({
    key: tag, type: 'release', label: 'Release recorded', title: tag, at, detail: by ? `Recorded by ${by}` : '',
    href: `/releases?${new URLSearchParams({ release: tag })}`, action: 'Open release record',
  }));
  if (live) entries.push({
    key: `live-${live.revision}`, type: 'release', label: 'API went live', title: live.tag || live.revision, at: live.at,
    href: '/releases?live=1', action: 'Open live release',
  });

  const byAlarm = new Map(incidents?.alarms?.map((alarm) => [alarm.id, alarm]));
  const tracked = incidents?.incidents || [];
  const episodes = new Set(tracked.map(({ alarmId, detectedAt }) => `${alarmId}:${detectedAt}`));
  for (const item of tracked) {
    const alarm = byAlarm.get(item.alarmId);
    const title = alarm?.title || item.alarmId;
    const href = `/monitoring?${new URLSearchParams({ incident: item.id })}`;
    entries.push({ key: `${item.id}-alert`, type: 'alert', label: 'Alert started', title, at: item.detectedAt,
      detail: [alarm?.area, `Owner ${item.owner}`].filter(Boolean).join(' · '), href, action: 'Open incident' });
    const verified = item.events.find(({ step }) => step === 'VERIFIED');
    if (verified) entries.push({ key: `${item.id}-recovery`, type: 'recovery', label: 'Recovery verified', title, at: verified.at,
      detail: verified.recoveredAt ? `CloudWatch returned to normal ${exact(verified.recoveredAt)} · Checked by ${verified.actor}` : `Checked by ${verified.actor}`,
      href, action: 'Open recovery evidence' });
  }
  for (const alarm of currentAlarms) {
    if (alarm.state !== 'ALARM' || episodes.has(`${alarm.id}:${alarm.changedAt}`)) continue;
    const open = tracked.find(({ alarmId, step }) => alarmId === alarm.id && step !== 'VERIFIED');
    entries.push({ key: `${alarm.id}:${alarm.changedAt}`, type: 'alert', label: 'Firing alert', title: alarm.title, at: alarm.changedAt,
      detail: `${alarm.area} · ${open ? `Owner ${open.owner}` : 'Unassigned'}`,
      href: `/monitoring?${new URLSearchParams(open ? { incident: open.id } : { alarm: alarm.id })}`, action: open ? 'Open incident' : 'Open alert' });
  }
  return entries.map((entry) => ({ ...entry, at: entry.at ? new Date(entry.at).getTime() : Number.NaN }))
    .filter(({ at }) => Number.isFinite(at)).sort((a, b) => b.at - a.at);
}

function TimelineLink({ go, href, children }) {
  return <a className="con-link con-timeline-link" href={href} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

export default function ChangeTimeline({ go }) {
  const releases = useStatusCheck(api.releases);
  const alarms = useStatusCheck(api.incidents);
  const [type, setType] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('type');
    return Object.hasOwn(TYPES, requested) ? requested : 'all';
  });
  const [range, setRange] = useState('7d');
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const loading = releases.loading || alarms.loading;
  const cloudReachable = !alarms.loading && !alarms.error && alarms.data?.reachable;
  const releaseHistoryReachable = !releases.error && releases.data?.historyReachable;
  const incomplete = !loading && (!cloudReachable || !releaseHistoryReachable);
  const earliest = checkedAt - RANGES[range] * 3600_000;
  const events = timelineEvents(releases.error || releases.loading ? { history: releases.data?.history } : releases.data, alarms.data,
    cloudReachable ? alarms.data.alarms || [] : []).filter((entry) => entry.at >= earliest && (type === 'all' || entry.type === type));
  const groups = new Map();
  for (const entry of events) {
    const day = dayFormat.format(entry.at);
    const group = groups.get(day) || [];
    group.push(entry);
    groups.set(day, group);
  }

  return <div className="con-change-timeline">
    <PageHead title="Change timeline" titleClassName="con-display-title">
      {alarms.data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={() => { setCheckedAt(Date.now()); releases.reload(); alarms.reload(); }}>
        <RefreshCw size={15} aria-hidden="true" /> {loading ? 'Checking…' : 'Refresh'}
      </button>
    </PageHead>
    <div className="con-timeline-toolbar">
      <fieldset>
        <legend className="con-explore-sr">Event type</legend>
        {Object.entries(TYPES).map(([id, { label }]) => <button key={id} type="button" aria-pressed={type === id} onClick={() => setType(id)}>{label}</button>)}
      </fieldset>
      <label>Time range <select value={range} onChange={(event) => { setCheckedAt(Date.now()); setRange(event.target.value); }}>
        <option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option>
      </select></label>
    </div>
    <p className="con-quiet con-timeline-sources">Recorded API releases, firing CloudWatch alarms, and tracked incidents. Times are shown in your local time.</p>
    {!loading && (alarms.expired || releases.expired) ? <Notice>Showing earlier records. Refresh before using the timeline to report an active warning or a live release.</Notice>
      : incomplete ? <Notice>{!cloudReachable && !releaseHistoryReachable ? 'CloudWatch and release history could not be refreshed.' : !cloudReachable ? 'CloudWatch could not be refreshed.' : 'Release history could not be refreshed.'} Showing available records.</Notice> : null}
    {events.length ? [...groups].map(([day, group]) => <section key={day} className="con-timeline-day">
      <h2>{day}</h2>
      <ol>{group.map((entry) => {
        const Icon = TYPES[entry.type].icon;
        const tone = { release: 'none', alert: 'bad', recovery: 'ok' }[entry.type];
        return <li key={entry.key} data-timeline-type={entry.type}>
          <span className="con-timeline-icon"><Icon size={18} aria-hidden="true" /></span>
          <div className="con-timeline-event">
            <div className="con-timeline-event-meta"><Pill tone={tone}>{entry.label}</Pill>
              <time dateTime={new Date(entry.at).toISOString()}>{exact(entry.at)}</time></div>
            <h3>{entry.title}</h3>
            {entry.detail ? <p>{entry.detail}</p> : null}
            <TimelineLink go={go} href={entry.href}>{entry.action}<ArrowRight size={14} aria-hidden="true" /></TimelineLink>
          </div>
        </li>;
      })}</ol>
    </section>) : loading ? <Loading /> : <p className="con-timeline-empty" role="status">No matching events in the available records.</p>}
  </div>;
}
