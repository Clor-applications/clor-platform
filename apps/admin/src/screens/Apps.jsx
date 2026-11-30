import React, { useEffect, useState } from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';

import { getAccountMe, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import { AppMark, Empty, LoadError, Loading, PageHead } from './wsKit';
import { appState, hostLabel } from './AdminHome';
import { seatsByApp } from './overviewFigures';
import './workspace.css';
import './ws-home.css';
import './ws-security.css';

const PAGE_ICON = emoji('package');

function AppIdentity({ app, level = 'h3' }) {
  const Heading = level;
  return (
    <div className="ws-app-identity">
      <AppMark app={app.id} size={36} title="" />
      <div>
        <Heading>{app.name}</Heading>
        {app.blurb ? <p className="ws-cell-sub">{app.blurb}</p> : null}
      </div>
    </div>
  );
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
  const current = read?.companyId === companyId && read.tries === tries ? read : null;

  useEffect(() => {
    let live = true;
    getAccountMe()
      .then((me) => {
        if (!live) return;
        if (!Array.isArray(me?.apps)) {
          setRead({ companyId, tries, me: null });
          return;
        }
        setRead({ companyId, tries, me });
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
      .catch(() => { if (live) setRead({ companyId, tries, me: null }); });
    return () => { live = false; };
  }, [companyId, tries]);

  const may = new Set(navItems.map((item) => item.key));
  const toBilling = may.has('billing') && openScreen ? () => openScreen('billing') : null;
  const products = catalog.filter((app) => !app.platform);
  const built = products.filter((app) => app.available);
  const planned = products.filter((app) => !app.available);
  const rows = current?.me ? built.map((app) => ({ app, state: appState(app, tenant, current.me.apps) })) : [];
  const inPlan = rows.filter(({ state }) => state.key !== 'plan').length;
  const seats = current?.directory ? seatsByApp(current.directory, current.overview?.seats, built.map((app) => app.id)) : null;
  const planName = current?.overview?.plan?.name;

  return (
    <div className="ws ws-apps-page">
      <div className="ws-inner">
        <PageHead
          icon={PAGE_ICON}
          title="Apps"
          counts={current?.me && built.length ? [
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
                <div className="ws-table-wrap">
                  <table className="ws-table ws-app-directory" role="table">
                    <caption className="sr-only">Available CLOR apps</caption>
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader" data-app-column="name">App</th>
                        <th scope="col" role="columnheader" data-app-column="status">Status</th>
                        {seats ? <th scope="col" role="columnheader" data-app-column="usage">Account seats</th> : null}
                        <th scope="col" role="columnheader" data-app-column="action"><span className="sr-only">Action</span></th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {rows.map(({ app, state }, index) => {
                        const seat = seats?.[index];
                        return (
                          <tr key={app.id} role="row">
                            <td role="cell" data-app-column="name"><AppIdentity app={app} level="h2" /></td>
                            <td role="cell" data-app-column="status">
                              <span className="ws-app-field" aria-hidden="true">Status</span>
                              {state.key === 'open' ? <span className="ws-cell-sub">Active</span> : <span className="ws-state" data-tone="off">{state.label}</span>}
                            </td>
                            {seat ? (
                              <td role="cell" data-app-column="usage">
                                <span className="ws-app-field" aria-hidden="true">Account seats</span>
                                <span className="ui-num">{seat.used.toLocaleString('en-IN')}</span>
                                {seat.bought == null ? ` ${seat.used === 1 ? 'person' : 'people'}` : ` of ${seat.bought.toLocaleString('en-IN')}`}
                              </td>
                            ) : null}
                            <td role="cell" data-app-column="action">
                              <AppAction app={app} state={state.key} openApp={openApp} openMoreApps={openMoreApps} toBilling={toBilling} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {seats ? (
                  <div className="ws-app-usage-note">
                    <p className="ws-cell-sub">Usage counts people with access across all companies in this account.</p>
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
