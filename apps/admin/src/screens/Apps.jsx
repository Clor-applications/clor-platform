import React, { useEffect, useState } from 'react';
import { preconnect } from 'react-dom';
import { hostForApp } from '@platform/appHosts';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { AppLogo } from '@ui/components/brand';
import { emoji } from '@ui/components/ui/emoji';

import { getAccountMe, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import { Empty, LoadError, Loading, PageHead } from './wsKit';
import { appState, hostLabel } from './adminHomeData';
import { seatsByApp } from './overviewFigures';
import './workspace.css';
import './ws-home.css';
import './ws-security.css';

const PAGE_ICON = emoji('package');

function AppIdentity({ app, level = 'h3' }) {
  const Heading = level;
  return (
    <div className="ws-app-identity">
      <div>
        <Heading><AppLogo appId={app.id} name={app.name} decorative /><span className="sr-only">{app.name}</span></Heading>
        {app.blurb ? <p className="ws-cell-sub">{app.blurb}</p> : null}
      </div>
    </div>
  );
}

function warmApp(id) {
  const host = hostForApp(id);
  if (host && window.location.protocol === 'https:') preconnect(`https://${host}`);
}

function AppAction({ app, state, openApp, openMoreApps, toBilling }) {
  if (state === 'noaccess') return <span className="ws-cell-sub">Ask an administrator for a role</span>;
  if (state === 'off' && !openMoreApps) return <span className="ws-cell-sub">Ask an administrator to switch it on</span>;
  if (state === 'plan' && !toBilling) return <span className="ws-cell-sub">An owner can add it to the plan</span>;

  const action = {
    open: { label: 'Open', name: `Open ${app.name} at ${hostLabel(app.id)}`, run: openApp ? () => openApp(app.id) : null },
    off: { label: 'Switch on', name: `Switch on ${app.name}`, run: openMoreApps },
    plan: { label: 'Add to plan', name: `Add ${app.name} to the plan`, run: toBilling },
  }[state];
  if (!action?.run) return null;
  return (
    <button type="button" className="ws-row-link" onClick={() => action.run()} aria-label={action.name}>
      {action.label} <ArrowRight size={14} aria-hidden="true" />
    </button>
  );
}

export default function Apps({ tenant, catalog = [], navItems = [], openScreen, openApp, openMoreApps }) {
  const [read, setRead] = useState(null);
  const [tries, setTries] = useState(0);
  const companyId = tenant?.id ?? null;
  const branchId = tenant?.branchId ?? null;
  const current = read?.companyId === companyId && read.branchId === branchId && read.tries === tries ? read : null;

  useEffect(() => {
    let live = true;
    getAccountMe()
      .then((me) => {
        if (!live) return;
        if (!Array.isArray(me?.apps)) {
          setRead({ companyId, branchId, tries, me: null });
          return;
        }
        setRead({ companyId, branchId, tries, me });
        if (['OWNER', 'ADMIN', 'BILLING_ADMIN'].includes(me.role)) {
          getAccountOverview().then((overview) => {
            if (live) setRead((previous) => ({ ...previous, overview }));
          }).catch(() => {});
        }
        if (['OWNER', 'ADMIN'].includes(me.role)) {
          memberDirectory().then((directory) => {
            if (live && Array.isArray(directory?.members)) setRead((previous) => ({ ...previous, directory: directory.members }));
          }).catch(() => {});
        }
      })
      .catch(() => { if (live) setRead({ companyId, branchId, tries, me: null }); });
    return () => { live = false; };
  }, [companyId, branchId, tries]);

  const may = new Set(navItems.map((item) => item.key));
  const toBilling = may.has('billing') && openScreen ? () => openScreen('billing') : null;
  const products = catalog.filter((app) => !app.platform);
  const built = products.filter((app) => app.available);
  const planned = products.filter((app) => !app.available);
  const rows = current?.me ? built.map((app) => ({ app, state: appState(app, tenant, current.me.apps) }))
    .sort((a, b) => Number(b.state.key === 'open') - Number(a.state.key === 'open')) : [];
  const accessible = rows.filter(({ state }) => state.key === 'open').length;
  const inPlan = rows.filter(({ state }) => state.key !== 'plan').length;
  const seats = current?.directory ? seatsByApp(current.directory, current.overview?.seats, rows.map(({ app }) => app.id)) : null;
  const planName = current?.overview?.plan?.name;

  return (
    <div className="ws ws-apps-page">
      <div className="ws-inner ws-board">
        <PageHead
          icon={PAGE_ICON}
          title="Apps"
          counts={current?.me && built.length ? current.me.role === 'MEMBER'
            ? (accessible ? `${accessible} ${accessible === 1 ? 'app' : 'apps'} ready to open` : 'Ask your administrator for app access')
            : [
            `${inPlan} of ${built.length} ${built.length === 1 ? 'app' : 'apps'} in plan`,
            planName ? `${planName} plan` : '',
          ].filter(Boolean).join(' · ') : null}
          actions={toBilling ? <button type="button" className="ws-btn ws-btn--quiet" onClick={toBilling}>Compare plans</button> : null}
        />

        {!current ? <Loading shape="rows" rows={3} label="Loading your apps…" /> : null}
        {current?.me === null ? (
          <LoadError onRetry={() => setTries((n) => n + 1)}>Your app access could not be loaded.</LoadError>
        ) : null}

        {current?.me ? (
          <>
            {rows.length ? (
              <section aria-label="Available apps">
                <ul className="ws-product-cards" aria-label="Available CLOR apps">
                  {rows.map(({ app, state }, index) => {
                    const seat = seats?.[index];
                    const launchable = state.key === 'open' && Boolean(openApp);
                    const warm = launchable ? () => warmApp(app.id) : undefined;
                    return (
                      <li key={app.id} className="ws-product-card" data-launchable={launchable || undefined}
                        onPointerEnter={warm} onFocus={warm}>
                        <AppIdentity app={app} level="h2" />
                        <span className="ws-state" data-tone={state.key === 'open' ? 'ok' : 'off'}>{state.key === 'open' ? 'Active' : state.label}</span>
                        {seat && <div className="ws-product-seats">
                          <span>Account seats</span>
                          <strong>{seat.used.toLocaleString('en-IN')}{seat.bought == null ? '' : ' of ' + seat.bought.toLocaleString('en-IN')}</strong>
                          {seat.bought > 0 && <meter min="0" max={seat.bought} value={Math.min(seat.bought, seat.used)} aria-label={app.name + ' seats in use'} />}
                        </div>}
                        <div className="ws-product-actions"><AppAction app={app} state={state.key} openApp={openApp} openMoreApps={openMoreApps} toBilling={toBilling} /></div>
                      </li>
                    );
                  })}
                </ul>
                {seats ? (
                  <div className="ws-app-usage-note">
                    {may.has('members') && openScreen ? (
                      <button type="button" className="ws-row-link" onClick={() => openScreen('members')}>
                        See members <ArrowRight size={14} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : <Empty icon={PAGE_ICON} compact>No apps are available yet.</Empty>}

            {planned.length ? (
              <section className="ws-app-upcoming" aria-labelledby="ws-app-upcoming-title">
                <h2 id="ws-app-upcoming-title">Coming soon</h2>
                <ul role="list">
                  {planned.map((app) => <li key={app.id}><AppIdentity app={app} /></li>)}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
