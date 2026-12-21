import React, { useEffect, useState } from 'react';
import { ArrowRight, Bell, GitPullRequest, RefreshCw, Siren } from 'lucide-react';

import { api } from './api';
import { exact, Loading, Notice, PageHead, Pill, useLoad } from './kit';
import './operations.css';

const TYPES = {
  PLATFORM_CHECK: { label: 'Platform check', icon: Siren, tone: 'warn' },
  ALARM: { label: 'Firing alarm', icon: Siren, tone: 'bad' },
  INCIDENT: { label: 'Open incident', icon: Bell, tone: 'warn' },
  APPROVAL: { label: 'Waiting for approval', icon: GitPullRequest, tone: 'warn' },
};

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
  const { data, error, loading, reload } = useLoad(api.notifications);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  const events = error ? [] : data?.events ?? [];
  const markSeen = (ids) => {
    const next = [...new Set([...seen, ...ids])].slice(-200);
    setSeen(new Set(next));
    if (!memberId) return;
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep read status for this session. */ }
  };
  return { data, error, loading, reload, events, seen, markSeen, unread: events.filter(({ id }) => !seen.has(id)).length };
}

export default function Notifications({ notifications, go }) {
  const { data, error, loading, reload, events, seen, markSeen, unread } = notifications;
  return <div className="con-operations">
    <PageHead title="Notifications" titleClassName="con-display-title">
      {data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!unread} onClick={() => markSeen(events.map(({ id }) => id))}>Mark all read</button>
    </PageHead>
    {error ? <Notice tone="bad">Notifications could not be refreshed. Try again.</Notice> : null}
    {!data && loading ? <Loading /> : null}
    {!error && data ? <>
      {data.incomplete ? <Notice>Some notification sources are unavailable. The inbox may be incomplete.</Notice> : null}
      {events.length ? <ul className="con-notification-list">{events.map(({ id, kind, label, at, href, detail }) => {
        const { icon: Icon, tone, label: type } = TYPES[kind];
        return <li key={id}>
          <span className="con-operations-icon" data-tone={tone}><Icon size={19} aria-hidden="true" /></span>
          <div>
            <div className="con-notification-meta"><Pill tone={tone}>{type}</Pill>{!seen.has(id) ? <strong>New</strong> : null}
              {at ? <time dateTime={new Date(at).toISOString()}>{exact(at)}</time> : null}</div>
            <h2>{label}</h2>
            {detail ? <p className="con-quiet">Assigned to {detail}</p> : null}
          </div>
          <a className="con-link" href={href} aria-label={`Open ${label}`} onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            markSeen([id]);
            go(href);
          }}>Open <ArrowRight size={14} aria-hidden="true" /></a>
        </li>;
      })}</ul> : <p className="con-operations-empty">{data.incomplete ? 'No items from the available sources.' : 'No firing alarms, open incidents, checks to review, or approvals waiting.'}</p>}
      <p className="con-quiet">Read status is saved on this browser. Resolved items are available in the change timeline.</p>
    </> : null}
  </div>;
}
