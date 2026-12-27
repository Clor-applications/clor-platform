import React, { useEffect, useRef, useState } from 'react';

import { getAccountMe, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import SignInReport from './SignInReport';
import { BarChart } from '@ui/components/charts/kit';
import { LoadError, Loading, PageHead } from './wsKit';
import { IDLE_DAYS, allowances, checkedDirectory, idleMembers, seatHolders, seatRows } from './usageModel';
import './workspace.css';

/**
 * Workspace → Plan → Usage: is the account using what it pays for?
 *
 * Seats per app (bought, in use, left), the people who hold a seat and are
 * not signing in, what each company uses, and the plan's own caps. Every
 * figure is read from the server (/account/overview, /account/members/directory);
 * nothing is estimated. Owners and administrators see all of it; a billing
 * admin sees the plan's side without the list of people.
 */
const APP_NAME = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', projects: 'Projects' };
const appNames = (ids) => ids.map((a) => APP_NAME[a] || a).join(', ');
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export default function Usage(props) {
  const { tenant, user } = props;
  return <CompanyUsage key={JSON.stringify([tenant?.id, tenant?.branchId, user?.id])} {...props} />;
}

function CompanyUsage({ params, catalog = [], navItems = [], openScreen }) {
  const [me, setMe] = useState(undefined);
  const [overview, setOverview] = useState(undefined);
  const [directory, setDirectory] = useState(undefined);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    getAccountMe()
      .then((r) => {
        if (!live) return;
        setMe(r || null);
        const role = r?.role;
        const seesPlan = role === 'OWNER' || role === 'ADMIN' || role === 'BILLING_ADMIN';
        const seesPeople = role === 'OWNER' || role === 'ADMIN';
        if (seesPlan) getAccountOverview().then((o) => live && setOverview(o || null)).catch(() => live && setOverview(null));
        else setOverview(null);
        if (seesPeople) memberDirectory().then((d) => live && setDirectory(checkedDirectory(d))).catch(() => live && setDirectory(null));
        else setDirectory(null);
      })
      .catch(() => live && setMe(null));
    return () => {
      live = false;
    };
  }, [tries]);

  const may = new Set(navItems.map((n) => n.key));
  const role = me?.role;
  const allowed = role === 'OWNER' || role === 'ADMIN' || role === 'BILLING_ADMIN';
  const loading = me === undefined || (allowed && (overview === undefined || directory === undefined));
  /* Back to "loading" before reading again, so the old error does not sit beside the new attempt. */
  const retry = () => {
    setMe(undefined);
    setOverview(undefined);
    setDirectory(undefined);
    setTries((n) => n + 1);
  };

  const built = catalog.filter((a) => !a.platform && a.available).map((a) => a.id);
  const metered = (overview?.seats || []).filter((s) => s.bought != null).map((s) => s.app);
  const usedIn = new Set((overview?.companies || []).filter((c) => !c.archived).flatMap((c) => c.apps || []));
  /* An app is listed when the account has it on somewhere or has bought seats for it; one the plan merely allows is not. */
  // Navigation groups Attendance under People. Usage still reports Attendance's own seats and access.
  const appIds = (built.length ? [...new Set([...built, 'attendance'])] : [...new Set([...usedIn, ...metered])]).filter((a) => usedIn.has(a) || metered.includes(a));
  const seats = directory ? seatRows(directory, overview?.seats, appIds) : null;
  const idle = directory ? idleMembers(directory) : null;
  const holders = directory ? seatHolders(directory) : null;
  const reviewHeading = useRef(null);
  useEffect(() => {
    if (params?.review === 'access' && !loading) reviewHeading.current?.focus();
  }, [params?.review, loading]);
  const caps = allowances(overview);
  const companies = (overview?.companies || []).filter((c) => !c.archived);
  const short = (seats || []).filter((s) => s.state === 'over' || s.state === 'full').length;

  return (
    <div className="ws ws-usage">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Billing', 'Usage']}
          scope="account"
          title="Usage"
          description="What the plan gives you, and how much of it is used."
          actions={
            allowed && may.has('billing') ? (
              <button type="button" className="ws-btn ws-btn--primary" onClick={() => openScreen?.('billing')}>Change plan or seats</button>
            ) : null
          }
        />

        {loading ? <Loading shape="rows" rows={4} label="Loading usage…" /> : null}
        {me === null ? <LoadError onRetry={retry}>Your access could not be read. Try again in a minute.</LoadError> : null}
        {!loading && me && !allowed ? <p className="ws-notice" role="status">Only the account’s owners, administrators and billing admins see usage.</p> : null}
        {!loading && allowed && overview === null ? <LoadError onRetry={retry}>The plan could not be read. Try again in a minute.</LoadError> : null}

        {!loading && allowed && overview ? (
          <>
            <div className="ws-usage-kpis" role="group" aria-label="Usage figures">
              {[
                [holders, holders === 1 ? 'person with a seat' : 'people with a seat'],
                [companies.length, companies.length === 1 ? 'company' : 'companies'],
                [seats && short, short === 1 ? 'app out of seats' : 'apps out of seats'],
                [idle?.length, 'not signing in'],
              ].filter(([value]) => value != null).map(([value, label]) => (
                <div className="ws-usage-kpi" key={label}><strong>{value}</strong>{' '}<span>{label}</span></div>
              ))}
            </div>
            <div className="ws-usage-charts">
            {role !== 'BILLING_ADMIN' && may.has('security') && <SignInReport weekly />}
            {seats?.length > 0 && <section className="ws-usage-chart" aria-labelledby="us-app-access">
              <h2 className="ws-h2" id="us-app-access">People with access by app</h2>
              <BarChart categories={seats.map(s => APP_NAME[s.app] || s.app)} series={[{ name: 'People with access', values: seats.map(s => s.used), focus: true }]} height={170} label="People with access by app" />
            </section>}
            </div>

            <section aria-labelledby="us-seats" className="grid gap-2">
              <h2 id="us-seats" className="ws-h2">Seats by app</h2>
              {seats === null ? (
                role === 'OWNER' || role === 'ADMIN'
                  ? <LoadError onRetry={retry}>Seat counts could not be loaded.</LoadError>
                  : <p className="ws-item-sub">Seats in use are shown to owners and administrators.</p>
              ) : !seats.length ? (
                <p className="ws-item-sub">No app is switched on yet.</p>
              ) : (
                <div className="ws-table-wrap">
                  <table className="ws-table ws-usage-table">
                    <caption className="sr-only">Seats bought and in use, by app</caption>
                    <thead>
                      <tr>
                        <th>App</th>
                        <th className="num">In use</th>
                        <th className="num ws-usage-wide">Bought</th>
                        <th className="num ws-usage-wide">Left</th>
                      </tr>
                    </thead>
                    <tbody>
                      {seats.map((s) => (
                        <tr key={s.app}>
                          <td>
                            <strong>{APP_NAME[s.app] || s.app}</strong>
                            <span className="ws-usage-compact">{s.bought == null ? 'No limit' : `${s.bought} bought · ${Math.max(0, s.left)} left`}</span>
                            {s.state === 'over' ? <div className="ws-usage-state"><span className="ws-pill ws-pill--danger">{-s.left} over</span></div> : s.state === 'full' ? <div className="ws-usage-state"><span className="ws-pill ws-pill--warn">Full</span></div> : null}
                          </td>
                          <td className="num">
                            {s.used}
                            {s.bought > 0 ? (
                              <span className="ws-meter-bar ws-usage-meter" data-state={s.state} aria-hidden="true">
                                <span style={{ width: `${Math.min(100, s.used / s.bought * 100)}%` }} />
                              </span>
                            ) : null}
                          </td>
                          <td className="num ws-usage-wide">{s.bought == null ? 'No limit' : s.bought}</td>
                          <td className="num ws-usage-wide">{s.left == null ? '—' : Math.max(0, s.left)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {companies.length ? (
              <section aria-labelledby="us-companies" className="grid gap-2">
                <h2 id="us-companies" className="ws-h2">By company</h2>
                <div className="ws-table-wrap">
                  <table className="ws-table ws-usage-table">
                    <caption className="sr-only">People and apps in each company</caption>
                    <thead>
                      <tr>
                        <th>Company</th>
                        <th className="num">People</th>
                        <th className="ws-usage-wide">Apps switched on</th>
                      </tr>
                    </thead>
                    <tbody>
                      {companies.map((c) => (
                        <tr key={c.orgId}>
                          <td>
                            <strong>{c.name}</strong>
                            <span className="ws-usage-compact">{c.apps?.length ? appNames(c.apps) : 'No apps switched on'}</span>
                          </td>
                          <td className="num">{c.people}</td>
                          <td className="ws-usage-wide">{appNames(c.apps || []) || 'None'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {caps.length ? (
              <section aria-labelledby="us-caps" className="grid gap-2">
                <h2 id="us-caps" className="ws-h2">Plan allowance</h2>
                <div className="ws-table-wrap">
                  <table className="ws-table ws-usage-table">
                    <caption className="sr-only">What the {overview.plan?.name || ''} plan allows and what is used</caption>
                    <thead>
                      <tr>
                        <th>What</th>
                        <th className="num">Used</th>
                        <th className="num">Allowed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {caps.map((c) => (
                        <tr key={c.key}>
                          <td>
                            <strong>{c.label}</strong>
                            {c.used == null ? <div className="ws-item-sub">Usage unavailable</div> : c.used >= c.limit ? (
                              <div className="ws-usage-state">
                                <span className={c.used > c.limit ? 'ws-pill ws-pill--danger' : 'ws-pill ws-pill--warn'}>{c.used > c.limit ? `${c.used - c.limit} over` : 'At the limit'}</span>
                              </div>
                            ) : null}
                          </td>
                          <td className="num">{c.used ?? '—'}</td>
                          <td className="num">{c.limit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {idle ? (
              <section aria-labelledby="us-idle" className="grid gap-2">
                <h2 id="us-idle" ref={reviewHeading} tabIndex={-1} className="ws-h2">Not signing in</h2>
                {idle.length ? (
                  <>
                    <p className="ws-item-sub ws-usage-note">
                      These members have app access and either never signed in or last signed in at least {IDLE_DAYS} days ago. Check with each person before changing access. New members may need setup help. Removing an app may leave the plan cost unchanged.{' '}
                      {may.has('members') ? <button type="button" className="ws-row-link" onClick={() => openScreen?.('members')}>Open Members</button> : 'Ask an account owner to review access.'}
                    </p>
                    <div className="ws-table-wrap">
                      <table className="ws-table ws-usage-table">
                        <caption className="sr-only">People with a seat who are not signing in</caption>
                        <thead>
                          <tr>
                            <th>Person</th>
                            <th className="ws-usage-wide">Apps they can open</th>
                            <th>Last sign-in</th>
                          </tr>
                        </thead>
                        <tbody>
                          {idle.map((m) => (
                            <tr key={m.userId}>
                              <td>
                                {may.has('members') && m.userId ? (
                                  <button type="button" className="ws-row-link" aria-label={`Review access for ${m.name}`}
                                    onClick={() => openScreen?.('members', { member: m.userId })}>{m.name}</button>
                                ) : <strong>{m.name}</strong>}
                                {m.email && m.email !== m.name ? <div className="ws-item-sub">{m.email}</div> : null}
                                <span className="ws-usage-compact">{appNames(m.apps)}</span>
                              </td>
                              <td className="ws-usage-wide">{appNames(m.apps)}</td>
                              <td className="tabular-nums">{m.days == null ? 'Never signed in' : `${day(m.lastSignInAt)} · ${m.days} days ago`}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <p className="ws-item-sub">{holders ? `Everyone with a seat has signed in during the last ${IDLE_DAYS} days.` : 'No one has a seat yet.'}</p>
                )}
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
