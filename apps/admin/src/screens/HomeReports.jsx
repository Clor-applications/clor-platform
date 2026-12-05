import React from 'react';
import { BooksGlyph } from '@ui/components/ui/product-icons/ProductIcons';
import { accountAudit } from '@platform/admin/account';
import { getAuthEvents } from '@platform/admin/security';
import { LineChart } from '@ui/components/charts/kit';
import useRequest from '@ui/components/ui/useRequest';
import { actionText, shortWhen } from './AccountActivity';
import { LoadError } from './wsKit';

const EVENT_LIMIT = 200;
const dayLabel = (date) => date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export function SignIns() {
  const events = useRequest(() => getAuthEvents(`?type=LOGIN_SUCCESS&limit=${EVENT_LIMIT}`), []);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(today);
    date.setDate(date.getDate() + index - 29);
    return { date, count: 0 };
  });
  const byDate = new Map(days.map(day => [day.date.getTime(), day]));
  const records = events.data?.events || [];
  for (const event of records) {
    const date = new Date(event.createdAt);
    const day = byDate.get(date.setHours(0, 0, 0, 0));
    if (day) day.count += 1;
  }
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const capped = records.length >= EVENT_LIMIT && Date.parse(records[records.length - 1].createdAt) >= days[0].date.getTime();
  return <section className="wsh-panel wsh-signin-trend" aria-label="Sign-ins">
    <h2 className="wsg-band-title">{capped ? 'Latest sign-ins' : 'Sign-ins, last 30 days'}</h2>
    {events.error ? <LoadError onRetry={events.reload}>Sign-in history could not be loaded.</LoadError>
      : events.loading ? <p role="status">Loading sign-ins…</p>
      : total ? <LineChart
        categories={days.map(day => dayLabel(day.date))}
        series={[{ name: capped ? 'Sign-ins in sample' : 'Successful sign-ins', values: days.map(day => day.count), color: 'rgb(var(--info))', area: true }]}
        label={capped ? 'Latest recorded sign-ins by day' : 'Successful sign-ins by day'}
        figure={String(total)} note={capped ? `Latest ${EVENT_LIMIT} events only` : undefined} height={115}
      />
      : <p>No successful sign-ins recorded in this period.</p>}
  </section>;
}

export function RecentActivity({ open }) {
  const audit = useRequest(() => accountAudit({ limit: 5 }), []);
  return <section className="wsh-panel" aria-label="Recent admin activity">
    <div className="wsg-band-head"><h2 className="wsg-band-title">Recent admin activity</h2><button className="ws-link" onClick={open}>View audit log</button></div>
    {audit.error ? <LoadError onRetry={audit.reload}>Recent activity could not be loaded.</LoadError>
      : audit.loading ? <p role="status">Loading activity…</p>
      : audit.data?.events?.length ? <ul className="wsh-report-list">{audit.data.events.map(event => <li key={event.id}>
        <span>{actionText(event.action)}{event.result === 'DENIED' && ' · Refused'}</span>
        <time dateTime={event.at}>{shortWhen(event.at)}</time>
      </li>)}</ul> : <p>No account changes recorded yet.</p>}
  </section>;
}

export function HomeShortcuts({ go, children }) {
  const shortcuts = [['companies', 'Manage companies', 'bank'], ['outsideAccess', 'Manage accountants', 'users'], ['invoices', 'View invoices', 'invoice'], ['export', 'Export data', 'documents'], ['support', 'Contact support', 'help']]
    .map(([key, label, icon]) => ({ label, icon, open: go(key) })).filter(item => item.open);
  if (!shortcuts.length) return children || null;
  return <section className="wsh-panel" aria-label="Shortcuts"><h2 className="wsg-band-title">Shortcuts</h2>
      <div className="wsh-shortcuts">{shortcuts.map(item => <button key={item.label} className="ws-btn" type="button" onClick={item.open}><BooksGlyph name={item.icon} size={18} />{item.label}</button>)}</div>
      {children}
    </section>;
}

export function AccessReports({ go, health, outside }) {
  return <>
    {health && go('integrations') && <section className="wsh-panel" aria-label="Connections">
      <h2 className="wsg-band-title">Connections across companies</h2>
      {health.sources?.length ? <ul className="wsh-report-list">{health.sources.map(source => <li key={source.key}>
        <span>{source.label}</span><strong>{source.issues ? `${source.issues} to review` : 'No issues reported'}</strong>
      </li>)}</ul> : <p>No connection activity recorded yet.</p>}
    </section>}
    {outside && go('outsideAccess') && <section className="wsh-panel" aria-label="Outside access">
      <h2 className="wsg-band-title">Outside access</h2>
      <p>Active accountant and auditor grants in this company <strong className="ui-num">{outside.outsideAccess.filter(grant => grant.effective === 'ACTIVE').length}</strong></p>
      <button className="ws-link" onClick={go('outsideAccess')}>View outside access</button>
    </section>}

  </>;
}

export function MembersByCompany({ companies, directory }) {
  const counts = new Map(companies.filter(company => !company.archived).map(company => [company.orgId, { orgId: company.orgId, name: company.name, count: 0 }]));
  for (const member of directory) {
    if (member.status !== 'ACTIVE') continue;
    for (const membership of member.companies) {
      const company = counts.get(membership.orgId);
      if (company) company.count += 1;
    }
  }
  const rows = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (!rows.length) return null;
  return <section className="wsh-panel wsh-access wsh-company-members" aria-label="Members by company">
    <h2 className="wsg-band-title">Members by company</h2>
    <ul>{rows.map(({ name, count, orgId }) => <li key={orgId}>
      <span>{name}</span><strong>{count}</strong>
      <span className="wsh-access-track" aria-hidden="true"><span style={{ width: (rows[0].count ? count * 100 / rows[0].count : 0) + '%' }} /></span>
    </li>)}</ul>
  </section>;
}
