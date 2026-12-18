import React, { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, CalendarOff, Users, UserX } from '@ui/components/ui/lineIcons';

import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import { useListSearch } from '@ui/components/ListToolbar';
import DocumentListShell from '@ui/components/list/DocumentListShell';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { SkeletonCard, EmptyState } from '@ui/components/ui/Primitives';
import { listReports, runReport, todayIst } from '../api/attendance';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { errorWords, monthText } from '@ui/utils/errorWords';
import { countItems } from '../components/countItems';
import { SelectField } from '@ui/components/ui/SelectField';
import useRequest from '@ui/components/ui/useRequest';
import { notify } from '@ui/components/ui/notify';

/**
 * The muster roll as a screen: one row per person, one mark per day, read
 * across. The same figures as Reports → Muster roll (it is that report), but
 * coloured, filterable and scrollable rather than a plain export — the view a
 * supervisor opens every morning. ClorTime's Attendance Register.
 */
const TONE = {
  P: { label: 'Present', bg: 'rgb(var(--pos) / 0.14)', fg: 'color-mix(in srgb, rgb(var(--pos)) 65%, black)' },
  HD: { label: 'Half day', bg: 'rgb(var(--warn) / 0.16)', fg: 'color-mix(in srgb, rgb(var(--warn)) 60%, black)' },
  A: { label: 'Absent', bg: 'rgb(var(--neg) / 0.14)', fg: 'color-mix(in srgb, rgb(var(--neg)) 70%, black)' },
  L: { label: 'Leave', bg: 'rgb(var(--info, var(--accent)) / 0.14)', fg: 'rgb(var(--fg))' },
  H: { label: 'Holiday', bg: 'rgb(var(--surface-sunken))', fg: 'rgb(var(--fg-muted))' },
  W: { label: 'Weekly off', bg: 'rgb(var(--surface-sunken))', fg: 'rgb(var(--fg-muted))' },
  '–': { label: 'Not employed', bg: 'transparent', fg: 'rgb(var(--fg-subtle))' },
};

const COLUMNS = { name: (r) => `${r.name} ${r.code || ''}`.trim() };

export default function AttendanceRegister({ params = {}, updateParams }) {
  const [localMonth, setLocalMonth] = useState(() => todayIst().slice(0, 7));
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params?.month || '') ? params.month : localMonth;
  const setMonth = (value) => {
    if (updateParams) updateParams({ month: value });
    else setLocalMonth(value);
  };
  const [departmentId, setDepartmentId] = useState('');
  const [departments, setDepartments] = useState([]);

  useEffect(() => {
    listReports().then((d) => setDepartments(d?.departments || [])).catch(() => {});
  }, []);
  const request = useRequest(async () => ({ month, departmentId, report: await runReport('muster', { month, ...(departmentId ? { departmentId } : {}) }) }), [month, departmentId]);
  const report = request.data?.month === month && request.data?.departmentId === departmentId ? request.data.report : null;
  const loading = !report;
  const error = request.error ? errorWords(request.error, 'load the register') : '';

  const dayCols = useMemo(() => (report ? report.columns.filter((c) => /^\d{2}$/.test(c.key)) : []), [report]);
  const search = useListSearch(report?.rows || [], ['name', 'code']);
  const filters = useColumnFilters();
  const rows = filters.applyFilters(search.filtered, COLUMNS);
  const sum = (key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0);
  const figures = { people: rows.length, present: sum('present'), absent: sum('absent'), leave: sum('leave') };
  /* Which weekday each column is, so the head can show it. */
  const dateLabelsByDay = useMemo(() => {
    const format = new Intl.DateTimeFormat('en-IN', { weekday: 'narrow', timeZone: 'UTC' });
    return Object.fromEntries(dayCols.map(({ key }) => [key, format.format(new Date(`${month}-${key}T00:00:00Z`))]));
  }, [dayCols, month]);

  return (
    <DocumentListShell
      entity="report"
      title="Daily attendance register"
      introduction="One mark per person per day. The muster roll, read across."
      compact
      tight
      search={{ value: search.query, onChange: search.setQuery, placeholder: 'Find a person…', label: 'Find a person' }}
      headerExtras={
        <>
          <input type="month" className="ui-input ui-ctl-compact !w-auto" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
          <SelectField className="ui-select ui-ctl-compact !w-auto" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </SelectField>
        </>
      }
      moreItems={[exportMenuItem('Export register')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        if (!report || !rows.length) {
          notify.info(!report && !error ? 'Wait for the register to finish loading.' : 'There are no rows to export for these filters.');
          return;
        }
        runListExport({ format, title: 'Daily attendance register', subtitle: monthText(month), fileName: `Daily attendance register ${month}`, label: 'person/people', columns: report.columns.map((c) => ({ key: c.key, label: c.label })), rows });
      }}
      countLine={countItems(loading ? null : [
        { label: figures.people === 1 ? 'Person shown' : 'People shown', value: figures.people, count: true, tone: 'all', Icon: Users },
        { label: figures.present === 1 ? 'Present day' : 'Present days', value: figures.present, count: true, tone: 'paid', Icon: CalendarCheck },
        { label: figures.absent === 1 ? 'Absent day' : 'Absent days', value: figures.absent, count: true, tone: 'overdue', Icon: UserX },
        { label: figures.leave === 1 ? 'Leave day' : 'Leave days', value: figures.leave, count: true, tone: 'sent', Icon: CalendarOff },
      ])}
    >
      {/* A failed load shows under the page header, with a retry (LoadFailed takes the words as `message`). */}
      <LoadFailed message={error} onRetry={request.reload} />
      {loading ? (error ? null : <SkeletonCard lines={8} />) : (
        <>
          <div className="ui-table-scroll daily-register-wrap">
            <table className="ui-table ui-table-sticky ui-table-register daily-register">
              <thead>
                <tr>
                  <ColumnHeader label="Employee" col="name" state={filters} className="ui-register-sticky" />
                  {dayCols.map((c) => (
                    <th key={c.key} scope="col" className="ui-col-h-center ui-register-day">
                      <span className="block">{c.label}</span>
                      <span className="block ui-caption">{dateLabelsByDay[c.key]}</span>
                    </th>
                  ))}
                  <th scope="col" className="ui-num">P</th>
                  <th scope="col" className="ui-num">A</th>
                  <th scope="col" className="ui-num">L</th>
                  <th scope="col" className="ui-num">Off</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {!rows.length ? (
                  <tr>
                    <td colSpan={dayCols.length + 5}>
                      {report.rows.length ? (
                        <EmptyState kind="filtered" totalCount={report.rows.length} title="Nobody matches" description="Nobody matches the search or the column filter." />
                      ) : (
                        <EmptyState icon={Users} title="Nobody on the register" description="No one was employed in this month." />
                      )}
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={`${r.code}-${r.name}`}>
                      <td className="ui-col-entity ui-register-sticky">
                        <span className="block truncate" style={{ maxWidth: '14rem' }}>{r.name}</span>
                        <span className="ui-caption">{r.code}</span>
                      </td>
                      {dayCols.map((c) => {
                        const m = r[c.key] || '';
                        const t = TONE[m];
                        return (
                          <td key={c.key} data-day={`${c.label} ${dateLabelsByDay[c.key]}`} className="ui-col-h-center ui-register-day" title={t ? t.label : 'Not yet'}>
                            {m ? <span className="ui-register-mark" style={{ backgroundColor: t?.bg, color: t?.fg }}>{m}</span> : null}
                          </td>
                        );
                      })}
                      <td className="ui-num" data-total="Present">{r.present}</td>
                      <td className="ui-num" data-total="Absent">{r.absent}</td>
                      <td className="ui-num" data-total="Leave">{r.leave}</td>
                      <td className="ui-num" data-total="Off">{r.off}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="ui-caption px-4 py-3 flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(TONE).filter(([k]) => k !== '–').map(([k, t]) => (
              <span key={k} className="inline-flex items-center gap-1"><span className="ui-register-mark" style={{ backgroundColor: t.bg, color: t.fg }}>{k}</span> {t.label}</span>
            ))}
            <span>– not employed that day · blank: day to come</span>
          </p>
        </>
      )}
    </DocumentListShell>
  );
}
