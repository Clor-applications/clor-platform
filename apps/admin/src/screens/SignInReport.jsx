import React from 'react';
import { getSignInReport } from '@platform/admin/security';
import { BarChart, LineChart } from '@ui/components/charts/kit';
import useRequest from '@ui/components/ui/useRequest';
import { LoadError } from './wsKit';

const DAY = 86_400_000;
const dayLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const updated = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

async function loadReport() {
  const report = await getSignInReport();
  const stamp = Date.parse(report?.asOf);
  const today = Math.floor((stamp + 330 * 60_000) / DAY);
  const valid = (rows, length, step) => Array.isArray(rows) && rows.length === length &&
    rows.every((row, i) => Number.isSafeInteger(row?.count) && row.count >= 0 &&
      row.date === new Date((today + 1 - (length - i) * step) * DAY).toISOString().slice(0, 10));
  if (report?.timeZone !== 'Asia/Kolkata' || !Number.isFinite(stamp) ||
      !valid(report.days, 30, 1) || !valid(report.weeks, 4, 7)) {
    throw new Error('Incomplete sign-in report');
  }
  return report;
}

export default function SignInReport({ weekly = false }) {
  const { data, error, loading, reload } = useRequest(loadReport, []);
  const rows = (weekly ? data?.weeks : data?.days) || [];
  const categories = rows.map(row => dayLabel.format(Date.parse(row.date)));
  const values = rows.map(row => row.count);
  const total = values.reduce((sum, count) => sum + count, 0);
  const title = weekly ? 'People signed in each week' : 'Sign-ins, last 30 days';
  return <section className={weekly ? 'ws-usage-chart' : 'wsh-panel wsh-signin-trend'} aria-label={weekly ? title : 'Sign-ins'}>
    <h2 className={weekly ? 'ws-h2' : 'wsg-band-title'}>{title}</h2>
    {error ? <LoadError onRetry={reload}>Sign-in history could not be loaded.</LoadError>
      : loading ? <p role="status">Loading sign-ins…</p>
      : <>
        <p>Across this account · <time dateTime={data.asOf}>{updated.format(Date.parse(data.asOf))}</time> India time</p>
        {weekly && <p>Each person counts once per seven days, starting on the dates shown.</p>}
        {!total ? <p>{weekly ? 'No members signed in during the last four weeks.' : 'No successful sign-ins recorded in this period.'}</p>
          : weekly ? <BarChart label="Distinct members by week starting" height={170} categories={categories}
              series={[{ name: 'Members signed in', values, focus: true }]} />
          : <LineChart categories={categories} label="Successful sign-ins by day" figure={String(total)} height={115}
              series={[{ name: 'Successful sign-ins', values, color: 'rgb(var(--info))', area: true }]} />}
      </>}
  </section>;
}
