import { useContactDeadline } from './useContactDeadline';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Bell, GitPullRequest, RefreshCw, Siren } from 'lucide-react';

import { api } from './api';
import { exact, Loading, Notice, PageHead, Pill } from './kit';
import { useStatusCheck } from './useStatusCheck';
import { alertImpact, checkTitle, contactAdvice, contactSummary, openedBy, supportSummary, updateTime } from './operatorStatus';
import './operations.css';

const TYPES = {
  PLATFORM_CHECK: { label: 'Platform check', icon: Siren, tone: 'warn' },
  ALARM: { label: 'Active warning', icon: Siren, tone: 'bad' },
  INCIDENT: { label: 'Open incident', icon: Bell, tone: 'warn' },
  APPROVAL: { label: 'Waiting for approval', icon: GitPullRequest, tone: 'warn' },
};

// Keep results from an older service readable during a rolling release.
function describe(event, preview) {
  const { kind, alarmId, alarmState, label } = event;
  const title = checkTitle({ id: alarmId, title: label });
  if (kind === 'ALARM' || kind === 'INCIDENT') {
    const active = kind === 'ALARM' || alarmState === 'ALARM';
    const first = kind === 'INCIDENT' ? openedBy({ owner: event.openedBy ?? event.detail }) : null;
    const next = kind === 'ALARM' ? 'Open the warning and contact the engineer on duty now.'
      : event.contact ? contactSummary(event.contact) + ' ' + contactAdvice(event.contact)
      : 'Check the latest step. Confirm who is investigating and when to check again.';
    const cleared = kind === 'INCIDENT' && alarmState === 'OK' && Number.isFinite(event.clearedAt);
    return { title, active, first, support: !preview && kind === 'INCIDENT' && supportSummary(event.supportCount), impact: preview ? null : cleared
      ? 'The warning cleared at ' + updateTime(event.clearedAt) + '. Ask support to confirm the original task works before reporting recovery.'
      : alertImpact(alarmId, active ? 'ALARM' : alarmState), next };
  }
  if (kind === 'APPROVAL') return { title: label, next: 'An update is waiting for a decision. Open it to see what would change. The designated reviewer decides whether to proceed.' };
  return { title: label, next: 'Open the check to see which work may be delayed. Ask engineering to confirm the effect on clients.' };
}

export function useNotifications(memberId) {
  const key = `clor.console.notifications.${memberId}`;
  const [seen, setSeen] = useState(() => {
    if (!memberId) return new Set();
    try {
      const saved = JSON.parse(window.localStorage.getItem(key) || '[]');
      return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string').slice(-200) : []);
    } catch {
      return new Set();
    }
  });
  const { data, error, loading, reload, expired } = useStatusCheck(api.notifications);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  const unavailable = Boolean(error || (data && !Array.isArray(data.events)));
  const events = unavailable ? [] : data?.events ?? [];
  const markSeen = (ids) => {
    const next = [...new Set([...seen, ...ids])].slice(-200);
    setSeen(new Set(next));
    if (!memberId) return;
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep read status for this session. */ }
  };
  return { data, error: unavailable, expired, loading, reload, events, seen, markSeen, unread: events.filter(({ id }) => !seen.has(id)).length };
}

export default function Notifications({ notifications, go }) {
  const { data, error, expired, loading, reload, events, seen, markSeen, unread } = notifications;
  useContactDeadline(events);
  const rows = events.map(event => ({ ...event, ...describe(event, data?.preview) }))
    .sort((a, b) => Number(!!b.active) - Number(!!a.active));
  const follow = (path, id) => event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (id) markSeen([id]);
    go(path);
  };
  return <div className="con-operations con-inbox">
    <PageHead title="Notifications" titleClassName="con-display-title">
      {data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!unread} onClick={() => markSeen(events.map(({ id }) => id))}>Mark all read</button>
    </PageHead>
    <span className="sr-only" role="status">{!error && data && !data.preview &&
      rows.filter(row => row.kind === 'INCIDENT' && row.alarmState === 'OK' && !seen.has(row.id))
        .map(row => row.title + ' · Check recovery with Support.').join(' ')}</span>
    {error ? <Notice tone="bad">{expired ? 'This inbox is at least five minutes old.' : 'Notifications could not be refreshed.'} Select Refresh. If that fails, check Monitoring &amp; fixes and ask your shift lead about urgent issues.</Notice> : null}
    {!data && loading ? <Loading /> : null}
    {!error && data ? <>
      {data.preview && <Notice>Practice only. These are examples. Do not contact clients or staff about them.</Notice>}
      {data.incomplete && <Notice>Some updates are missing. Refresh and check Monitoring &amp; fixes and Releases before giving an all-clear.</Notice>}
      {!data.preview && rows.some(row => row.active || row.kind === 'INCIDENT') &&
        <a className="con-link" href="/monitoring?focus=duty" onClick={follow('/monitoring?focus=duty')}>Who is on duty? <ArrowRight size={14} aria-hidden="true" /></a>}
      {events.length > 0 && <p className="con-quiet">Reading a notice only changes its New label on this browser. It leaves incidents open and approvals pending.</p>}
      {events.length ? <ul className="con-notification-list">{rows.map(({ id, kind, incidentId, alarmState, title, at, href, first, impact, support, next, active }) => {
        const { icon: Icon, tone, label: type } = Object.hasOwn(TYPES, kind) ? TYPES[kind] : { icon: Bell, tone: 'warn', label: 'Update' };
        // Preserve focus on Open while polling updates the unread marker.
        const status = kind !== 'INCIDENT' || data.preview ? type
          : active ? 'Open incident · Active warning' : alarmState === 'OK' ? 'Open incident · Check recovery' : type;
        return <li key={incidentId ? 'incident:' + incidentId : id}>
          <span className="con-operations-icon" data-tone={active ? 'bad' : tone}><Icon size={19} aria-hidden="true" /></span>
          <div>
            <div className="con-notification-meta"><Pill tone={active ? 'bad' : tone}>{status}</Pill>{!seen.has(id) ? <strong>New</strong> : null}
              {at ? <time dateTime={new Date(at).toISOString()}>{exact(at)}</time> : null}</div>
            <h2>{title}</h2>
            {first && <p className="con-quiet">{first}</p>}
            {impact && <p>{impact}</p>}
            {support && <p>{support}</p>}
            <p>{data.preview ? 'Open this example to practise reading the details.' : next}</p>
          </div>
          <a className="con-link" href={href} aria-label={`Open ${kind === 'INCIDENT' ? 'incident' : type.toLowerCase()} · ${title}`} onClick={follow(href, id)}>
            Open <ArrowRight size={14} aria-hidden="true" />
          </a>
        </li>;
      })}</ul> : <p className="con-operations-empty">{data.incomplete ? 'No items from the available sources.' : 'No active warnings, open incidents, checks to review or approvals waiting.'}</p>}
      <a className="con-link" href="/timeline" onClick={follow('/timeline')}>Previous updates in Change timeline <ArrowRight size={14} aria-hidden="true" /></a>
    </> : null}
  </div>;
}
