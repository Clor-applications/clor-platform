import React from 'react';
import { accountAudit } from '@platform/admin/account';
import { getAuthEvents } from '@platform/admin/security';
import BarChart from '@ui/components/charts/kit/BarChart';
import useRequest from '@ui/components/ui/useRequest';
import { actionText, shortWhen } from './AccountActivity';
import { LoadError } from './wsKit';

const EVENT_LIMIT = 200;
const dayLabel = (date) => date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function SignIns({ directory }) {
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
  const weekly = directory?.filter(member => member.status === 'ACTIVE' && Date.parse(member.lastSignInAt) >= days[23].date.getTime()).length;
  return <section className="wsh-panel" aria-label="Sign-ins">
    <h2 className="wsg-band-title">Sign-ins, last 30 days</h2>
    {weekly != null && <p>{weekly} active {weekly === 1 ? 'member has' : 'members have'} signed in over the last 7 days.</p>}
    {events.error ? <LoadError onRetry={events.reload}>Sign-in history could not be loaded.</LoadError>
      : events.loading ? <p role="status">Loading sign-ins…</p>
      : capped ? <p>At least {total} successful sign-ins. The latest {EVENT_LIMIT} records cover only part of this period.</p>
      : total ? <BarChart categories={days.map(day => dayLabel(day.date))} series={[{ name: 'Successful sign-ins', values: days.map(day => day.count), focus: true }]} label="Successful sign-ins by day" figure={String(total)} height={140} />
      : <p>No successful sign-ins recorded in this period.</p>}
  </section>;
}

function RecentActivity({ open }) {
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

export default function HomeReports({ go, directory, health, outside }) {
  const shortcuts = [['companies', 'Manage companies'], ['outsideAccess', 'Manage accountants'], ['invoices', 'View invoices'], ['export', 'Export data'], ['support', 'Contact support']]
    .map(([key, label]) => ({ label, open: go(key) })).filter(item => item.open);
  return <div className="wsh-report-grid">
    {go('security') && <SignIns directory={directory} />}
    {go('accountActivity') && <RecentActivity open={go('accountActivity')} />}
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
    {shortcuts.length > 0 && <section className="wsh-panel" aria-label="Shortcuts"><h2 className="wsg-band-title">Shortcuts</h2>
      <div className="wsh-shortcuts">{shortcuts.map(item => <button key={item.label} className="ws-btn" type="button" onClick={item.open}>{item.label}</button>)}</div>
    </section>}
  </div>;
}
