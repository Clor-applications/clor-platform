import React from 'react';
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink } from 'lucide-react';

import AppLogo from '@ui/components/brand/AppLogo';

import { api } from './api';
import { serviceCheck } from './operatorStatus';
import { useStatusCheck } from './useStatusCheck';
import { Pill } from './kit';
import { PLATFORM_APPS } from './platformApps';

function PlatformLink({ href, go, children, ...props }) {
  return (
    <a {...props} href={href} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(href);
    }}>{children}</a>
  );
}

const platformAppHref = (id) => `/explore?view=map&app=${encodeURIComponent(id)}`;

function PlatformStatus({ go }) {
  const overview = useStatusCheck(api.overview);
  const alerts = useStatusCheck(api.incidents);
  const preview = overview.data?.preview || alerts.data?.preview;
  const loading = overview.loading || alerts.loading;
  const expired = overview.expired || alerts.expired;
  const refresh = () => { overview.reload(); alerts.reload(); };
  const rows = overview.data?.rows?.filter(({ key }) => ['api', 'web'].includes(key));
  const unavailable = overview.error || !rows?.length;
  const signals = loading || unavailable ? [] : rows.map(row => serviceCheck(row, alerts));
  const monitor = signals.find(row => row.monitor)?.monitor || '/monitoring';
  const missingAlerts = alerts.error || !alerts.data?.reachable;

  return (
    <section className="con-platform-status" aria-label={preview ? 'Preview status' : 'Platform status'}>
      {preview ? <span className="con-quiet">Preview status</span> : null}
      {loading ? <span role="status">Checking platform status…</span>
        : unavailable ? <span role="status">{expired ? 'Results are out of date' : 'Platform status unavailable'}</span>
        : <>
          {signals.map(({ key, name, tone, state }) => (
            <div key={key}><span>{key === 'api' ? 'Shared service' : name}</span><Pill tone={tone}>{state}</Pill></div>
          ))}
          {missingAlerts ? <span role="status">Alerts unavailable</span> : null}
        </>}
      <button type="button" className="con-link" aria-disabled={loading} onClick={loading ? undefined : refresh}>
        {expired ? 'Refresh old results' : !loading && (unavailable || missingAlerts) ? 'Try again' : 'Refresh'}
      </button>
      <PlatformLink href={monitor} go={go} className="con-link">Monitoring<ChevronRight size={14} aria-hidden="true" /></PlatformLink>
    </section>
  );
}

function AppChain({ apps, go }) {
  return (
    <section className="con-platform-chain" aria-labelledby="platform-chain-title">
      <div className="con-platform-chain-head">
        <h3 id="platform-chain-title">From employee records to accounts</h3>
        <p className="con-quiet">An example when time inputs and payroll posting are enabled.</p>
      </div>
      <ol aria-label="Example handoff across CLOR apps">
        {apps.map((app, index) => {
          const Icon = app.icon;
          return (
            <li key={app.id}>
              <PlatformLink data-explore-app={app.id} href={platformAppHref(app.id)} go={go} aria-label={`Explore ${app.name} in this workflow`}>
                <Icon size={19} aria-hidden="true" />
                <span><strong>{app.name}</strong><small>{app.handoff}</small></span>
              </PlatformLink>
              {index < apps.length - 1 ? <ArrowRight className="con-platform-chain-arrow" size={17} aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Apps({ apps, go }) {
  return (
    <section className="con-platform-group" aria-labelledby="platform-apps-title">
      <h3 id="platform-apps-title">Business apps</h3>
      <ul className="con-platform-apps">
        {apps.map((app) => (
          <li key={app.id}>
            <PlatformLink data-explore-app={app.id} href={platformAppHref(app.id)} go={go} className={`con-platform-card con-platform-card--${app.id}`} aria-label={`Explore ${app.name}`}>
              <img className="con-platform-cover" src={app.cover} alt="" />
              <span className="con-platform-card-copy">
                <AppLogo appId={app.logoId ?? app.id} name={app.name} height={34} decorative />
                <span>{app.summary}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </span>
            </PlatformLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Portals({ apps, go }) {
  return (
    <section className="con-platform-group" aria-labelledby="platform-portals-title">
      <h3 id="platform-portals-title">Management portals</h3>
      <ul className="con-platform-portals">
        {apps.map((app) => {
          const Icon = app.icon;
          return (
            <li key={app.id}>
              <PlatformLink data-explore-app={app.id} href={platformAppHref(app.id)} go={go} className="con-platform-portal" aria-label={`Explore ${app.name}`}>
                <span className="con-explore-icon"><Icon size={19} aria-hidden="true" /></span>
                <span><strong>{app.name}</strong><small>{app.summary}</small></span>
                <ChevronRight size={17} aria-hidden="true" />
              </PlatformLink>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function PlatformGallery({ go }) {
  const apps = PLATFORM_APPS.filter(({ cover }) => cover);
  const portals = PLATFORM_APPS.filter(({ cover }) => !cover);

  return (
    <div className="con-platform-gallery">
      <header className="con-platform-intro">
        <div>
          <h2>Your CLOR platform</h2>
          <p className="con-lede">Pick an app or portal to see what happens inside it.</p>
        </div>
        <PlatformStatus go={go} />
      </header>
      <Apps apps={apps} go={go} />
      <AppChain apps={apps} go={go} />
      <Portals apps={portals} go={go} />
    </div>
  );
}

export function PlatformAppPreview({ app, go }) {
  const Icon = app.icon;
  return (
    <section className="con-platform-detail" data-explore-app={app.id} aria-labelledby="app-preview-title">
      <div className="con-platform-detail-head">
        <PlatformLink href="/explore" go={go} className="con-link con-platform-back"><ArrowLeft size={15} aria-hidden="true" />All apps and portals</PlatformLink>
        <div className="con-platform-detail-title">
          <span className="con-explore-icon"><Icon size={20} aria-hidden="true" /></span>
          <h2 id="app-preview-title">{app.name}</h2>
        </div>
        <p className="con-lede">{app.summary}</p>
      </div>
      <div className="con-platform-detail-body">
        <div>
          <h3>What people do</h3>
          <ol className="con-platform-actions">
            {app.workflow.map((step, index) => {
              const StepIcon = app.workflowIcons?.[index];
              return <li key={step}><span aria-hidden="true">{StepIcon ? <StepIcon size={16} /> : index + 1}</span>{step}</li>;
            })}
          </ol>
          <div className="con-platform-detail-links">
            {app.id === 'console' ? <PlatformLink href="/" go={go} className="ui-btn ui-btn-secondary">Open Daily overview</PlatformLink> :
              <a className="ui-btn ui-btn-secondary con-external" href={app.url} target="_blank" rel="noreferrer">Open {app.name}<ExternalLink size={14} aria-hidden="true" /></a>}
            {app.id === 'people' ? <PlatformLink href="/explore?view=guide" go={go} className="con-link">Walk through a leave request</PlatformLink> : null}
          </div>
        </div>
        {app.example ? (
          <figure className={`con-platform-example con-platform-example--${app.id}`}>
            <figcaption><strong>{app.exampleLabel}</strong><a href={app.example} className="con-link con-external" target="_blank" rel="noreferrer">Open full example<ExternalLink size={13} aria-hidden="true" /></a></figcaption>
            <img src={app.example} alt={app.exampleLabel} />
          </figure>
        ) : null}
      </div>
    </section>
  );
}
