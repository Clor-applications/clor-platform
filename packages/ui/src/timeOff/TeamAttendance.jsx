import { CountLine } from '@ui/components/ui/CountLine';
import React, { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Download } from '@ui/components/ui/lineIcons';

import { useListSearch } from '@ui/components/ListToolbar';
import { usePaged, useResetPage } from '@ui/components/list/ListPageParts';
import { SkeletonCard } from '@ui/components/ui/Primitives';
import ListHeader, { ListEmpty as EmptyState, SegmentedControl } from '@ui/components/list/ListHeader';
import DataTable from '@ui/components/ui/DataTable';
import ReviewTable from '@ui/components/ui/ReviewTable';
import SearchField from '@ui/components/ui/SearchField';
import ErrorState from '@ui/components/ui/ErrorState';
import DatePicker from '@ui/components/ui/DatePicker';
import useRequest from '@ui/components/ui/useRequest';
import { getPayableDays, listPeople } from './api';
import { runListExport } from '@ui/components/list/exportMenu';
import { notify } from '@ui/components/ui/notify';
import { formatDate } from '@ui/components/ui/DatePicker';
import { DAY_LABEL, DAY_PILL, attendanceIsOn, listRecords, markDay, todayIst } from './api';
import { homeCrumbs } from './shared';
import { BarList, ChartPanel, Columns, StatTiles, TILE_ICON } from './Figures';
import { addDaysIso } from '@ui/utils/dates';
import { errorWords } from '@ui/utils/errorWords.js';

/**
 * Time & Leave → Attendance: everyone's days, read only — the day record leave
 * and holidays write, people's own check-ins, and readers' and phones' when
 * the company has Attendance. Corrections, shifts and readers are
 * Attendance's own work. Workflows carry no subscription promotion (brief):
 * without Attendance the page says only where its days come from.
 *
 * A day's note is not shown for a leave day: approval writes the leave's
 * reason into it, and a private leave's reason is not for every reader.
 *
 * The month view carries each person's unpaid leave, loss-of-pay and payable
 * days, from the calculation Payroll takes them with (server:
 * services/attendance/payableDays.ts), so HR checks the month before payroll
 * against the very numbers payroll will use, and can export them.
 */
const fig = (n) => (n == null ? '—' : String(Math.round(Number(n) * 100) / 100));
const pad = (n) => String(n).padStart(2, '0');
const daysIn = (month) => {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${pad(i + 1)}`);
};
const shiftMonth = (month, by) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const monthTitle = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const LETTER = { PRESENT: 'P', HALF_DAY: '½', ABSENT: 'A', ON_LEAVE: 'L', HOLIDAY: 'H', WEEKLY_OFF: 'W' };
const hours = (m) => (m ? `${Math.floor(m / 60)}h ${pad(m % 60)}m` : '—');
const TABS = [['', 'All'], ['PRESENT', DAY_LABEL.PRESENT], ['ABSENT', DAY_LABEL.ABSENT], ['ON_LEAVE', DAY_LABEL.ON_LEAVE], ['NONE', 'Not marked']];
/* The day as a line: 07:00 to 21:00, the usual shift shaded, the time actually in drawn over it. */
const AXIS_FROM = 7 * 60;
const AXIS_TO = 21 * 60;
const SHIFT = [9 * 60, 18 * 60];
const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const pct = (min) => `${Math.max(0, Math.min(100, ((min - AXIS_FROM) / (AXIS_TO - AXIS_FROM)) * 100))}%`;
const nowHHMM = () => {
  const d = new Date(Date.now() + 330 * 60_000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
function DayLine({ day, isToday }) {
  const inMin = toMin(day?.checkInTime);
  const outMin = toMin(day?.checkOutTime) ?? (isToday && inMin != null ? toMin(nowHHMM()) : null);
  const open = inMin != null && !day?.checkOutTime;
  return (
    <span className="att-line" role="img" aria-label={inMin != null ? `In ${day.checkInTime}${day.checkOutTime ? `, out ${day.checkOutTime}` : ', still in'}` : 'No time recorded'}>
      <span className="att-line-shift" style={{ left: pct(SHIFT[0]), right: `calc(100% - ${pct(SHIFT[1])})` }} />
      {inMin != null && outMin != null ? (
        <span className="att-line-span" data-late={day?.lateMinutes ? '' : undefined} data-open={open ? '' : undefined} style={{ left: pct(inMin), right: `calc(100% - ${pct(Math.max(outMin, inMin + 10))})` }} />
      ) : null}
    </span>
  );
}

const noteOf = (day) => (day && !day.leaveRequestId && day.status !== 'ON_LEAVE' ? day.note || '' : '');

export default function TeamAttendance({ peopleTimePage } = {}) {
  const today = todayIst();
  const [view, setView] = useState('day');
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const hasAttendance = useRequest(() => attendanceIsOn(), []);
  const people = useRequest(() => listPeople(), []);
  const range = view === 'day' ? { from: date, to: date } : { from: `${month}-01`, to: daysIn(month).at(-1) };
  const records = useRequest(async () => ({ ...range, rows: await listRecords(range) }), [range.from, range.to]);
  const activeRecords = records.data?.from === range.from && records.data?.to === range.to ? records.data.rows : null;
  const payable = useRequest(() => getPayableDays(month, { basis: 'earned' }), [view, month], { enabled: view === 'month' });
  const monthPay = payable.data?.month === month ? payable.data : null;
  /* The week to the chosen day, for the "present, last 7 days" chart (R&D PEOPLE-15). */
  const weekFrom = addDaysIso(date, -6);
  const week = useRequest(() => (view === 'day' ? listRecords({ from: weekFrom, to: date }).catch(() => null) : Promise.resolve(null)), [view, weekFrom, date]);
  const payOf = useMemo(() => new Map((monthPay?.rows || []).map((r) => [r.employeeId, r])), [monthPay]);
  const [busy, setBusy] = useState('');

  const byPerson = useMemo(() => {
    const m = new Map();
    for (const r of activeRecords || []) {
      if (!m.has(r.employeeId)) m.set(r.employeeId, new Map());
      m.get(r.employeeId).set(r.date, r);
    }
    return m;
  }, [activeRecords]);
  const rows = useMemo(() => (people.data || []).map((p) => ({ ...p, day: byPerson.get(p.id)?.get(date) || null })), [people.data, byPerson, date]);
  const counts = useMemo(() => {
    const c = { '': rows.length, NONE: 0 };
    for (const r of rows) {
      const k = r.day?.status || 'NONE';
      c[k] = (c[k] || 0) + 1;
    }
    return c;
  }, [rows]);
  const inTab = view === 'day' ? rows.filter((r) => !status || (r.day?.status || 'NONE') === status) : rows;
  const search = useListSearch(inTab, ['name', 'code', 'departmentName', 'department']);
  useResetPage(setPage, [search.query, size, status, view, date, month]);
  const { pageRows, safePage } = usePaged(search.filtered, size, page);
  const error = people.error || records.error;
  const loading = !people.data || !activeRecords;
  const isToday = date === today;
  const mark = async (p, body, done) => {
    setBusy(p.id);
    try {
      await markDay({ employeeId: p.id, date, ...body });
      notify.success(`${p.name}: ${done}.`);
      records.reload();
    } catch (e) {
      notify.error(errorWords(e, 'mark the day'));
    } finally {
      setBusy('');
    }
  };

  const exportMonth = () => {
    if (!activeRecords || !monthPay) return;
    try {
      const rows = search.filtered.map((p) => {
        const mine = byPerson.get(p.id) || new Map();
        const n = (st) => [...mine.values()].filter((r) => r.status === st).length;
        const pay = payOf.get(p.id);
        return { name: p.name, code: p.code || '', department: p.departmentName || p.department || '', present: n('PRESENT') + n('HALF_DAY') / 2, leave: n('ON_LEAVE'), absent: pay?.absentDays ?? n('ABSENT'), unpaid: pay?.unpaidLeaveDays ?? '', lop: pay?.lossOfPayDays ?? '', payable: pay?.payableDays ?? '', totalDays: pay?.totalDays ?? '', why: pay?.why || '' };
      });
      const cols = [['name', 'Employee'], ['code', 'Employee ID'], ['department', 'Department'], ['present', 'Present'], ['leave', 'Leave'], ['absent', 'Absent'], ['unpaid', 'Unpaid leave'], ['lop', 'Unpaid days (LOP)'], ['payable', monthPay.source === 'ATTENDANCE' ? 'Payable to date' : 'Payable (leave projection)'], ['totalDays', 'Days in employment period'], ['why', 'Unpaid days from']].map(([key, label]) => ({ key, label }));
      runListExport({ format: 'xlsx', title: `Attendance ${monthTitle(month)}`, fileName: `attendance-${month}`, label: 'Attendance', rows, columns: cols });
    } catch (e) {
      notify.error(errorWords(e, 'export the attendance'));
    }
  };

  const columns = [
    { key: 'name', label: 'Employee', always: true, render: (p) => (
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="att-face" aria-hidden="true">{initialsOf(p.name)}</span>
        <span className="min-w-0"><span className="block truncate">{p.name}</span><span className="block truncate ui-caption">{[p.code, p.departmentName || p.department].filter(Boolean).join(' · ')}</span></span>
      </span>
    ) },
    { key: 'day', label: 'Status', render: (p) => (p.day ? <span className={`ui-pill ${DAY_PILL[p.day.status] || 'ui-pill-neutral'}`}>{DAY_LABEL[p.day.status] || p.day.status}</span> : <span className="ui-pill ui-pill-neutral">Not marked</span>) },
    /* The bar only where there is a time to draw; an empty grey track on every unmarked row repeated the Status column. */
    { key: 'line', label: 'Day (7 am to 9 pm)', render: (p) => (p.day?.checkInTime ? <DayLine day={p.day} isToday={isToday} /> : <span className="ui-subtle" aria-label="No time recorded">—</span>) },
    { key: 'in', label: 'In', align: 'right', render: (p) => <span className="tabular-nums">{p.day?.checkInTime || '—'}{p.day?.lateMinutes ? <span className="att-late">+{p.day.lateMinutes}m</span> : null}</span> },
    { key: 'out', label: 'Out', align: 'right', render: (p) => <span className="tabular-nums">{p.day?.checkOutTime || '—'}</span> },
    { key: 'worked', label: 'Worked', align: 'right', render: (p) => <span className="tabular-nums">{hours(p.day?.workedMinutes)}</span> },
    { key: 'act', label: 'Mark', render: (p) => {
      if (p.day?.status === 'ON_LEAVE' || p.day?.status === 'HOLIDAY') return <span className="ui-caption">—</span>;
      const inNow = isToday && !p.day?.checkInTime;
      const outNow = isToday && p.day?.checkInTime && !p.day?.checkOutTime;
      return (
        <span className="flex items-center justify-end gap-1.5">
          {inNow ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm att-act-in" disabled={busy === p.id} onClick={() => mark(p, { checkIn: nowHHMM() }, `checked in at ${nowHHMM()}`)}>Check in</button> : null}
          {outNow ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy === p.id} onClick={() => mark(p, { checkIn: p.day.checkInTime, checkOut: nowHHMM() }, `checked out at ${nowHHMM()}`)}>Check out</button> : null}
          <select className="ui-select ui-ctl-compact att-mark" aria-label={`Mark ${p.name}`} value="" disabled={busy === p.id} onChange={(e) => { const v = e.target.value; if (v) mark(p, { status: v, checkIn: p.day?.checkInTime || null, checkOut: p.day?.checkOutTime || null }, `marked ${DAY_LABEL[v].toLowerCase()}`); }}>
            <option value="">Mark…</option>
            <option value="PRESENT">Present</option>
            <option value="HALF_DAY">Half day</option>
            <option value="ABSENT">Absent</option>
          </select>
        </span>
      );
    } },
    { key: 'note', label: 'Note', render: (p) => <span className="ui-caption whitespace-normal">{noteOf(p.day)}</span> },
  ];

  const lateCount = rows.filter((r) => r.day?.lateMinutes).length;
  /* The day's figures (R&D PEOPLE-15): present (a half day counts as there), late, absent, on leave, not marked yet. */
  const present = (counts.PRESENT || 0) + (counts.HALF_DAY || 0);
  const share = (n) => (rows.length ? `${Math.round((n / rows.length) * 1000) / 10}% of ${rows.length}` : null);
  const tiles = [
    { key: 'present', label: 'Present', value: present, accent: 'pos', tone: 'pos', sub: share(present) },
    { key: 'late', label: 'Late', value: lateCount, accent: 'warn', tone: lateCount ? 'warn' : null, sub: lateCount ? 'In after the shift start' : 'Nobody late' },
    { key: 'absent', label: 'Absent, no leave', value: counts.ABSENT || 0, accent: 'neg', tone: counts.ABSENT ? 'neg' : null, sub: share(counts.ABSENT || 0) },
    { key: 'leave', label: 'On leave', value: counts.ON_LEAVE || 0, accent: 4, Icon: TILE_ICON.away, sub: share(counts.ON_LEAVE || 0) },
    { key: 'none', label: 'Not marked', value: counts.NONE || 0, accent: 5, sub: (counts.HOLIDAY || counts.WEEKLY_OFF) ? `${(counts.HOLIDAY || 0) + (counts.WEEKLY_OFF || 0)} on a holiday or weekly off` : null },
  ];
  /* Present each day of the week to the chosen day, as a share of everyone (people employed now). */
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysIso(weekFrom, i));
  const weekRows = week.data ? weekDays.map((d) => {
    const on = (week.data || []).filter((r) => r.date === d);
    const n = on.filter((r) => r.status === 'PRESENT').length + on.filter((r) => r.status === 'HALF_DAY').length / 2;
    return { key: d, label: new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }), value: rows.length ? Math.round((n / rows.length) * 100) : 0 };
  }) : null;
  const lateBy = Object.entries(rows.filter((r) => r.day?.lateMinutes).reduce((m, r) => { const k = r.departmentName || r.department || 'No department'; m[k] = (m[k] || 0) + 1; return m; }, {}))
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value }));

  const ListTable = peopleTimePage ? ReviewTable : DataTable;
  const trends = view === 'day' && !loading && weekRows && rows.length ? (
        <div className="pt-charts">
          <ChartPanel title="Present, last 7 days" note="% of everyone employed">
            {weekRows.some((r) => r.value > 0) ? <Columns label="Present each day, per cent" rows={weekRows} /> : <p className="pt-foot">Nobody marked present this week.</p>}
          </ChartPanel>
          <ChartPanel title="Late arrivals by department">
            {lateBy.length ? <BarList label="Late arrivals by department" rows={lateBy} /> : <p className="pt-foot">Nobody was late on {formatDate(date)}.</p>}
          </ChartPanel>
        </div>
      ) : null;
  return (
    <div className="space-y-6">
      <ListHeader
        breadcrumb={homeCrumbs()}
        title="Daily attendance"
        description={peopleTimePage ? undefined : hasAttendance.data === false ? 'Everyone’s days from leave, holidays and their own check-ins.' : 'Everyone’s days from leave, holidays, their own check-ins and the readers.'}
        secondary={<>
          {view === 'month' ? <button type="button" className="ui-btn ui-btn-secondary" disabled={loading || !monthPay || !search.filtered.length} onClick={exportMonth}><Download size={16} aria-hidden="true" /> Export</button> : null}
          {hasAttendance.data ? <a className="ui-btn ui-btn-secondary" href="?app=attendance&open=records">All attendance records <ArrowUpRight size={16} aria-hidden="true" /></a> : null}
        </>}
        toolbar={<>
          <SegmentedControl label="View" options={[{ key: 'day', label: 'Day' }, { key: 'month', label: 'Month' }]} value={view} onChange={setView} />
          {view === 'day' ? (
            <div className="w-44"><DatePicker label="Day" value={date} max={today} onChange={(v) => setDate(v || today)} /></div>
          ) : (
            <div className="inline-flex items-center gap-1" role="group" aria-label="Month">
              <button type="button" className="ui-icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
              <span className="min-w-36 text-center font-semibold" aria-live="polite">{monthTitle(month)}</span>
              <button type="button" className="ui-icon-btn" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16} aria-hidden="true" /></button>
            </div>
          )}
          <SearchField value={search.query} onSearch={search.setQuery} placeholder={peopleTimePage ? 'Search employees' : 'Search name, employee ID or department'} label="Search attendance" className="w-full sm:w-80" />
        </>}
        headingSummary={peopleTimePage && view === 'day' && !loading ? <CountLine label="Daily attendance figures" items={tiles} /> : null}
        strip={!peopleTimePage && view === 'day' && !loading ? <StatTiles label={`The day at a glance, ${formatDate(date)}`} items={tiles} /> : null}
        tabs={view === 'day' ? TABS.map(([k, l]) => ({ key: k || 'all', label: l, count: k ? counts[k] : 0, tone: k === 'NONE' ? 'warn' : undefined })) : null}
        tab={status || 'all'}
        onTab={(k) => setStatus(k === 'all' ? '' : k)}
      />

      {!peopleTimePage && trends}

      {error && loading ? <ErrorState error={error} onRetry={() => { people.reload(); records.reload(); }} /> : view === 'day' ? (
        <ListTable key={JSON.stringify([date, status, page, size, search.query])} mobileSelectAll={peopleTimePage}
          label={`Attendance on ${date}`}
          columns={columns}
          rows={pageRows}
          total={search.filtered.length}
          page={safePage}
          pageSize={size}
          noun="people"
          onPage={setPage}
          onPageSize={setSize}
          loading={loading}
          refreshing={records.refreshing}
          card={(p) => (
            <span className="min-w-0">
              <span className="flex items-center justify-between gap-2"><span className="truncate">{p.name}</span>{p.day ? <span className={`ui-pill ${DAY_PILL[p.day.status] || 'ui-pill-neutral'}`}>{DAY_LABEL[p.day.status] || p.day.status}</span> : <span className="ui-caption">Not marked</span>}</span>
              <span className="block ui-caption tabular-nums">{p.day?.checkInTime ? `In ${p.day.checkInTime}${p.day.checkOutTime ? `, out ${p.day.checkOutTime}` : ''}` : ''}</span>
            </span>
          )}
          empty={search.query || status ? <EmptyState kind="filtered" title="Nobody here" onClearFilters={() => { search.setQuery(''); setStatus(''); }} /> : <EmptyState title="Nobody employed yet" />}
        />
      ) : loading ? <SkeletonCard lines={6} /> : (
        <section className="space-y-3" aria-label={`Attendance in ${monthTitle(month)}`}>
          {!search.filtered.length ? <EmptyState kind="filtered" title="Nobody here" onClearFilters={() => search.setQuery('')} /> : (
            <div className="ui-table-scroll border-t" style={{ borderColor: 'rgb(var(--border))' }}>
              <table className="w-full border-collapse text-xs" aria-label={`Attendance in ${monthTitle(month)}`}>
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 bg-[rgb(var(--app-bg))] p-2 text-left text-sm font-semibold min-w-44">Employee</th>
                    <th scope="col" className="p-2 text-right font-semibold">Present</th>
                    <th scope="col" className="p-2 text-right font-semibold">Leave</th>
                    <th scope="col" className="p-2 text-right font-semibold">Absent</th>
                    <th scope="col" className="p-2 text-right font-semibold">Unpaid leave</th>
                    <th scope="col" className="p-2 text-right font-semibold">Unpaid days (LOP)</th>
                    <th scope="col" className="p-2 text-right font-semibold">{monthPay?.source === 'LEAVE' ? 'Payable (leave projection)' : 'Payable to date'}</th>
                    {daysIn(month).map((d) => <th key={d} scope="col" className={`p-0.5 text-center font-normal min-w-5 tabular-nums ${d === today ? 'text-[rgb(var(--brand-ink))]' : ''}`}>{Number(d.slice(8))}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {search.filtered.map((p) => {
                    const mine = byPerson.get(p.id) || new Map();
                    const n = (s) => [...mine.values()].filter((r) => r.status === s).length;
                    return (
                      <tr key={p.id} className="border-t" style={{ borderColor: 'rgb(var(--border))' }}>
                        <th scope="row" className="sticky left-0 z-10 bg-[rgb(var(--app-bg))] p-2 text-left text-sm font-normal">{p.name}</th>
                        <td className="p-2 text-right tabular-nums">{n('PRESENT') + n('HALF_DAY') / 2}</td>
                        <td className="p-2 text-right tabular-nums">{n('ON_LEAVE')}</td>
                        <td className="p-2 text-right tabular-nums">{payOf.get(p.id)?.absentDays ?? n('ABSENT')}</td>
                        <td className="p-2 text-right tabular-nums">{fig(payOf.get(p.id)?.unpaidLeaveDays)}</td>
                        <td className="p-2 text-right tabular-nums" title={payOf.get(p.id)?.why || undefined}>{fig(payOf.get(p.id)?.lossOfPayDays)}</td>
                        <td className="p-2 text-right tabular-nums">{fig(payOf.get(p.id)?.payableDays)}</td>
                        {daysIn(month).map((d) => {
                          const r = mine.get(d);
                          return <td key={d} className="p-0.5 text-center" title={r ? `${d}: ${DAY_LABEL[r.status] || r.status}${r.checkInTime ? `, in ${r.checkInTime}` : ''}` : undefined}><span className="att-cell" data-s={r?.status || ''}>{r ? LETTER[r.status] || '·' : ''}</span></td>;
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="ui-caption">P present, ½ half day, A absent, L leave, H holiday, W weekly off.</p>
          {monthPay ? (
            <p className="ui-caption">
              {monthPay.source === 'ATTENDANCE' ? 'The totals cover days through today. Absences include past working days with no punches, even if the grid has no recorded mark.' : 'The leave projection includes the full month and deducts approved unpaid leave.'}
              {monthPay.payrollTaken ? ` A payroll run for ${monthPay.payrollTaken.period} was recorded on ${formatDate(monthPay.payrollTaken.on)}.` : ''}
            </p>
          ) : payable.error ? <p className="ui-caption">Unpaid days could not be worked out: {String(payable.error?.message || payable.error)}</p> : null}
        </section>
      )}
      {peopleTimePage && trends && <details className="time-register-trends"><summary>Attendance trends</summary>{trends}</details>}
    </div>
  );
}
