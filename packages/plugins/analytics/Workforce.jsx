import React, { useCallback, useEffect, useState } from 'react';

import { BarChart, LineChart } from '@ui/components/charts/kit';
import { Button, EmptyState, PageHeader, SkeletonCard } from '@ui/components/ui/Primitives';
import { errorWords } from '@ui/utils/errorWords';
import { getWorkforce, workforceCsv } from './api';

/**
 * Analytics → Workforce (server: routes/analytics.ts).
 *
 * Headcount at each month's end, who joined and who left, and attrition over
 * the months chosen; then the same by department. Lines for the trend, bars
 * for joiners against leavers (DESIGN.md: charts).
 */

const WINDOWS = [6, 12, 24];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (m) => MONTHS[Number(m.slice(5, 7)) - 1];
const long = (m) => `${short(m)} ${m.slice(0, 4)}`;
const pct = (v) => (v == null ? '—' : `${v.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
const num = (v) => Number(v || 0).toLocaleString('en-IN');

/** The count line under the title. */
export const countLine = (d, months) =>
  d ? `${num(d.totals.headcount)} ${d.totals.headcount === 1 ? 'person' : 'people'} · ${months} months · ${d.departments.length} ${d.departments.length === 1 ? 'department' : 'departments'}` : null;

function Figure({ label, value, note }) {
  return (
    <div className="ui-card" style={{ padding: 28 }}>
      <dt className="text-sm" style={{ color: 'rgb(var(--muted, 111 110 105))' }}>{label}</dt>
      <dd className="tabular-nums" style={{ fontFamily: 'var(--font-brand)', fontWeight: 400, fontSize: '2rem', lineHeight: 1.2, margin: '6px 0 0' }}>{value}</dd>
      {note ? <dd className="text-sm" style={{ color: 'rgb(var(--muted, 111 110 105))', margin: '4px 0 0' }}>{note}</dd> : null}
    </div>
  );
}

export function Workforce() {
  const [months, setMonths] = useState(12);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    getWorkforce(months).then(setD).catch((e) => setError(errorWords(e, 'load the workforce figures')));
  }, [months]);
  useEffect(load, [load]);

  const exportCsv = async () => {
    setBusy(true);
    try {
      const text = await workforceCsv(months);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `workforce-${months}-months.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorWords(e, 'export the figures'));
    } finally {
      setBusy(false);
    }
  };

  const rows = d?.months || [];
  const t = d?.totals;
  const empty = d && !t.headcount && !t.joiners && !t.leavers;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Workforce"
        counts={countLine(d, months)}
        actions={<Button onClick={exportCsv} loading={busy} disabled={!d || empty}>Export CSV</Button>}
      />
      <div role="group" aria-label="Months shown" className="flex flex-wrap gap-2">
        {WINDOWS.map((n) => (
          <button key={n} type="button" className="ui-choice-chip" aria-pressed={months === n} onClick={() => setMonths(n)}>{`${n} months`}</button>
        ))}
      </div>

      {error ? <p role="alert" className="text-sm">{error} <button type="button" className="ui-link" onClick={load}>Try again</button></p> : null}
      {!d && !error ? <SkeletonCard lines={8} /> : null}
      {empty ? <EmptyState describe title="Nobody to count yet" description="Add employees with their joining dates in People; their months show here." /> : null}

      {d && !empty ? (
        <>
          <dl className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <Figure label="Headcount now" value={num(t.headcount)} note={`End of ${long(rows[rows.length - 1].month)}`} />
            <Figure label="Joiners" value={num(t.joiners)} note={`Last ${months} months`} />
            <Figure label="Leavers" value={num(t.leavers)} note={`Last ${months} months`} />
            <Figure label="Attrition" value={pct(t.attritionPct)} note={`Leavers over average headcount (${t.averageHeadcount})`} />
          </dl>

          <section className="ui-card" style={{ padding: 28 }} aria-labelledby="wf-trend">
            <h2 id="wf-trend" className="ui-t-sec">Headcount, end of month</h2>
            <LineChart label="Headcount at the end of each month" categories={rows.map((r) => short(r.month))} series={[{ name: 'Headcount', values: rows.map((r) => r.headcount), focus: true }]} height={220} />
          </section>

          <section className="ui-card" style={{ padding: 28 }} aria-labelledby="wf-moves">
            <h2 id="wf-moves" className="ui-t-sec">Joiners and leavers</h2>
            <BarChart label="Joiners and leavers each month" categories={rows.map((r) => short(r.month))} series={[{ name: 'Joiners', values: rows.map((r) => r.joiners) }, { name: 'Leavers', values: rows.map((r) => r.leavers) }]} height={220} />
          </section>

          <section className="ui-card" style={{ padding: 28 }} aria-labelledby="wf-depts">
            <h2 id="wf-depts" className="ui-t-sec">By department</h2>
            <div className="ui-table-scroll">
              <table className="ui-table w-full">
                <thead>
                  <tr>
                    <th scope="col" className="text-left">Department</th>
                    <th scope="col" className="text-right">Headcount now</th>
                    <th scope="col" className="text-right">Joiners</th>
                    <th scope="col" className="text-right">Leavers</th>
                  </tr>
                </thead>
                <tbody>
                  {d.departments.map((r) => (
                    <tr key={r.department} style={{ height: 56 }}>
                      <th scope="row" className="font-normal text-left">{r.department}</th>
                      <td className="text-right tabular-nums">{num(r.headcount)}</td>
                      <td className="text-right tabular-nums">{r.joiners ? num(r.joiners) : '—'}</td>
                      <td className="text-right tabular-nums">{r.leavers ? num(r.leavers) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

export default Workforce;
