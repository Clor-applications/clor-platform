import React from 'react';
import { Activity, ArrowRight, Bell, ChartNoAxesCombined, Cloud, ExternalLink, GitFork, GitPullRequest, History, ListChecks, RefreshCw, Sparkles, Timer, TriangleAlert } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, useLoad } from './kit';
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
  { key: 'cloudWatch', name: 'Amazon CloudWatch', detail: 'API alarms, request lookup, and release comparisons.', href: '/monitoring', action: 'Open monitoring', icon: Activity },
  { key: 'github', name: 'GitHub', detail: 'Code reviews, test results, releases, and rollback history.', href: '/pulls', action: 'Open pull requests', icon: GitPullRequest },
  { key: 'cloudflare', name: 'Cloudflare Pages', detail: 'Published web app and website versions.', href: '/overview', action: 'Open deployment status', icon: Cloud },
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

export default function Integrations({ go }) {
  const { data, error, loading, reload } = useLoad(api.integrations);
  return <div className="con-operations">
    <PageHead title="Integrations" titleClassName="con-display-title">
      {data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
    </PageHead>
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
    {error ? <Notice tone="bad">Connection status could not be refreshed. Try again.</Notice> : null}
    {!data && loading ? <Loading /> : null}
    {data && !error ? <>
      <section className="con-operations-section" aria-labelledby="operations-provider">
        <h2 id="operations-provider">Service connections</h2>
        <div className="con-operations-grid">{PROVIDERS.map(({ key, name, detail, href, action, icon }) => {
          const [tone, label] = CONNECTION[data[key]] || CONNECTION.OFF;
          return <ToolCard key={key} name={name} detail={detail} icon={icon} status={<Pill tone={tone}>{label}</Pill>}>
            <InternalLink go={go} href={href}>{action}</InternalLink>
          </ToolCard>;
        })}</div>
      </section>
      <section className="con-operations-section" aria-labelledby="operations-optional">
        <h2 id="operations-optional">Self-hosted tools</h2>
        <p className="con-quiet">Engineering can add your team’s dashboard addresses. Each tool opens with its own sign-in.</p>
        <div className="con-operations-grid">{DASHBOARDS.map(({ key, name, detail, icon }) => {
          const url = data.dashboards[key];
          return <ToolCard key={key} name={name} detail={detail} icon={icon} status={<Pill tone={url ? 'ok' : 'none'}>{url ? 'Dashboard linked' : 'Set up needed'}</Pill>}>
            {url ? <a className="con-link" href={url} target="_blank" rel="noreferrer">Open dashboard <ExternalLink size={14} aria-hidden="true" /></a> : null}
          </ToolCard>;
        })}</div>
      </section>
    </> : null}
  </div>;
}
