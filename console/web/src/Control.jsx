import React from 'react';
import { Activity, ArrowRight, Building2, ClipboardCheck, ExternalLink, Headset, ListChecks, PlugZap, RefreshCw, Rocket, ShieldCheck, SlidersHorizontal } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, When, useAction, useLoad } from './kit';

const RELEASE_NEXT = {
  UNKNOWN: 'Release state unavailable',
  NOTHING: 'Nothing waiting to release',
  TESTS_RUNNING: 'Full tests running',
  TESTS: 'Full tests needed',
  STAGE: 'Ready to stage',
  RELEASE: 'Ready for owner release',
  BUSY: 'Release running',
};

const OPS = [
  { path: 'customers', label: 'Customer accounts', detail: 'Manage workspaces, access, and subscriptions.', Icon: Building2 },
  { path: 'tickets', label: 'Support tickets', detail: 'Investigate customer issues and track replies.', Icon: Headset },
  { path: 'health', label: 'Background jobs', detail: 'Review job runs and failures.', Icon: Activity },
  { path: 'connections', label: 'Broken connections', detail: 'Check failed integrations and repair connections.', Icon: PlugZap },
  { path: 'switches', label: 'Feature switches', detail: 'Review and manage rollout settings.', Icon: SlidersHorizontal },
  { path: 'approvals', label: 'Ops approvals', detail: 'Review actions that need a second staff member.', Icon: ClipboardCheck },
];

function ConsoleLink({ href, go, children, className = 'con-link' }) {
  return (
    <a href={href} className={className} onClick={(event) => {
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

function DatabaseStatus({ data }) {
  return (
    <section aria-labelledby="control-databases" className="con-control-section">
      <h2 id="control-databases">Platform API and databases</h2>
      <ul className="con-control-summary">
        {[{ id: 'api', name: 'Platform API', healthy: data.api.healthy }, ...data.databases].map(({ id, name, healthy }) => (
          <li key={id}>
            <strong>{name}</strong>
            <Pill tone={healthy === true ? 'ok' : healthy === false ? 'bad' : 'none'}>{healthy === true ? 'Ready' : healthy === false ? 'Needs attention' : 'Could not check'}</Pill>
          </li>
        ))}
      </ul>
      {data.api.checkedAt ? <p className="con-quiet">Readiness last checked <When at={data.api.checkedAt} />.</p> : null}
    </section>
  );
}

function AppAvailability({ data }) {
  return (
    <section aria-labelledby="control-apps" className="con-control-section">
      <h2 id="control-apps">App availability</h2>
      <p className="con-lede">Checks the sign-in pages and the main website.</p>
      <ul className="con-control-surfaces">
        {data.surfaces.map(({ id, name, url, status, checkedAt }) => {
          const state = responseStatus(status);
          return (
            <li key={id}>
              <External href={url}>{name}</External>
              <Pill tone={state.tone}>{state.text}</Pill>
              {checkedAt ? <span className="con-quiet">Checked <When at={checkedAt} /></span> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReleaseControl({ release, me, go }) {
  const action = useAction(release.reload);
  const state = release.data;
  const canRunTests = state?.next === 'TESTS' && ['OWNER', 'ENGINEER'].includes(me.role) && me.github?.connected;
  return (
    <section aria-labelledby="control-release" className="con-control-section">
      <div className="con-control-head">
        <div><h2 id="control-release">Release control</h2><p className="con-lede">See what’s live and what must happen before the next release.</p></div>
        <ConsoleLink href="/releases" go={go} className="ui-btn ui-btn-secondary"><Rocket size={15} aria-hidden="true" />Open Releases</ConsoleLink>
      </div>
      {release.error ? <Notice tone="bad">{release.error.message}</Notice> : null}
      {action.error ? <Notice tone="bad">{action.error}</Notice> : null}
      {action.done ? <Notice tone="ok">{action.done}</Notice> : null}
      {state ? (
        <dl className="con-control-release-facts">
          <div><dt>Live API release</dt><dd>{state.serving ?? 'Could not check'}</dd></div>
          <div><dt>Change on main</dt><dd>{state.head?.short ?? 'Could not check'}</dd></div>
          <div><dt>Next step</dt><dd>{RELEASE_NEXT[state.next] ?? RELEASE_NEXT.UNKNOWN}</dd></div>
        </dl>
      ) : release.loading ? <Loading /> : null}
      {canRunTests ? (
        <button type="button" className="ui-btn ui-btn-secondary" disabled={Boolean(action.busy || action.done)} onClick={() => action.run('tests', api.runTests, 'GitHub accepted the full test run. Track it in Releases.')}>
          <ClipboardCheck size={15} aria-hidden="true" />{action.busy ? 'Starting tests…' : 'Run full tests'}
        </button>
      ) : null}
    </section>
  );
}

function Operations({ go, me }) {
  return (
    <section aria-labelledby="control-ops" className="con-control-section">
      <h2 id="control-ops">Platform operations</h2>
      <p className="con-lede">Open the area you need. Each area uses your existing staff permissions.</p>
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
      <div className="con-control-links">
        <ConsoleLink href="/log" go={go}><ListChecks size={15} aria-hidden="true" />Console activity <ArrowRight size={14} aria-hidden="true" /></ConsoleLink>
        {me.role === 'OWNER' ? <ConsoleLink href="/members" go={go}><ShieldCheck size={15} aria-hidden="true" />Console access <ArrowRight size={14} aria-hidden="true" /></ConsoleLink> : null}
        <ConsoleLink href="/monitoring" go={go}><Activity size={15} aria-hidden="true" />Monitoring & fixes <ArrowRight size={14} aria-hidden="true" /></ConsoleLink>
      </div>
    </section>
  );
}

export default function Control({ me, go }) {
  const health = useLoad(api.control);
  const release = useLoad(api.releases);
  const refreshing = health.loading || release.loading;
  return (
    <div className="con-control">
      <PageHead title="Platform control">
        <button type="button" className="ui-btn ui-btn-secondary" disabled={refreshing} onClick={() => { health.reload(); release.reload(); }}>
          <RefreshCw size={15} aria-hidden="true" />{refreshing ? 'Checking…' : 'Check status'}
        </button>
      </PageHead>
      {health.data?.preview ? <Notice>Preview using example status data.</Notice> : null}
      {health.error ? <Notice tone="bad">{health.error.message}</Notice> : null}
      {!health.data && health.loading ? <Loading /> : null}
      {health.data ? <><DatabaseStatus data={health.data} /><AppAvailability data={health.data} /></> : null}
      <ReleaseControl release={release} me={me} go={go} />
      <Operations go={go} me={me} />
    </div>
  );
}
