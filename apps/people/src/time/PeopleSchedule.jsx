import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState, PageHeader } from '@ui/components/ui/Primitives';
import DataTable from '@ui/components/ui/DataTable';
import DatePicker from '@ui/components/ui/DatePicker';
import ErrorState from '@ui/components/ui/ErrorState';
import SearchField from '@ui/components/ui/SearchField';
import useRequest from '@ui/components/ui/useRequest';
import { addDaysIso, todayIst } from '@ui/utils/dates';
import { getRoster, dayLabel } from '../../../attendance/src/api/attendance';
import ScheduleCalendar from '../../../attendance/src/screens/ScheduleCalendar';

const labels = { OFF: 'Weekly off', HOLIDAY: 'Holiday', LEAVE: 'On leave', OUT: 'Not employed' };
const related = [['shiftAssignments', 'Shift assignments'], ['temporarySchedule', 'Temporary shifts'], ['shiftSwaps', 'Shift swaps']];

function DayRows({ day, query, page, pageSize, setPage, changeSize }) {
  const req = useRequest(() => getRoster({ from: day, to: day, q: query, page, pageSize }), [day, query, page, pageSize]);
  if (req.error) return <ErrorState error={req.error} onRetry={req.reload} />;
  const data = req.data;
  const shifts = new Map(data?.shifts.map((s) => [s.id, s]));
  const assignment = ({ cells: [cell] }) => {
    const shift = cell.kind === 'WORK' && shifts.get(cell.shiftId);
    return <span className="people-day-shift">
      <span>{labels[cell.kind] || cell.name || 'Standard day'}</span>
      {shift && <span className="ui-caption tabular-nums">{shift.startTime}–{shift.endTime}</span>}
      {cell.draft && <span className="ui-pill ui-pill-warn">Unpublished draft</span>}
    </span>;
  };
  const employee = (row) => <span><strong>{row.name}</strong><span className="block ui-caption">{[row.code, row.department].filter(Boolean).join(' · ')}</span></span>;
  return <DataTable externalColumnSettings label={'Shifts for ' + dayLabel(day)} loading={req.loading} rows={data?.rows || []} rowKey={(row) => row.employeeId}
    columns={[{ key: 'employee', label: 'Employee', always: true, render: employee }, { key: 'shift', label: 'Shift or absence', render: assignment }]}
    card={(row) => <span className="people-day-row">{employee(row)}{assignment(row)}</span>}
    empty={<EmptyState title={query ? 'No matching employees' : 'No employees on this date'} />}
    total={data?.total} page={data?.page || page} pageSize={pageSize} onPage={setPage} onPageSize={changeSize} noun="people" />;
}

export default function PeopleSchedule({ navItems = [], openScreen, ...props }) {
  const [daily, setDaily] = useState(() => globalThis.matchMedia?.('(max-width: 639px)').matches ?? false);
  const [day, setDay] = useState(todayIst);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const changeDay = (next) => { if (next) { setDay(next); setPage(1); } };
  return <div className="space-y-4">
    <nav className="people-shift-views" aria-label="Shift views">
      <div className="ui-segmented">
        <button type="button" className="ui-segment" aria-pressed={daily} onClick={() => setDaily(true)}>Day list</button>
        <button type="button" className="ui-segment" aria-pressed={!daily} onClick={() => setDaily(false)}>Planner</button>
      </div>
      {openScreen && related.filter(([key]) => navItems.some((i) => i.key === key)).map(([key, label]) =>
        <button className="ui-link" type="button" key={key} onClick={() => openScreen(key)}>{label}</button>)}
    </nav>
    {daily ? <div className="space-y-4">
      <PageHeader title={props.menuLabel || 'Shift calendar'} />
      <div className="people-find">
        <div className="people-day-picker">
          <button className="ui-icon-btn" aria-label="Previous day" type="button" onClick={() => changeDay(addDaysIso(day, -1))}><ChevronLeft size={18} /></button>
          <DatePicker label="Shift date" value={day} onChange={changeDay} required />
          <button className="ui-icon-btn" aria-label="Next day" type="button" onClick={() => changeDay(addDaysIso(day, 1))}><ChevronRight size={18} /></button>
          <button className="ui-link" type="button" onClick={() => changeDay(todayIst())}>Today</button>
        </div>
        <SearchField label="Search people by name or code" placeholder="Search name or code" value={query} onSearch={(v) => { setQuery(v); setPage(1); }} />
      </div>
      {/* Remount only the results so yesterday's assignments cannot appear under a new date. */}
      <DayRows key={JSON.stringify([day, query, page, size])} day={day} query={query.trim()} page={page} pageSize={size} setPage={setPage}
        changeSize={(value) => { setSize(value); setPage(1); }} />
    </div> : <ScheduleCalendar {...props} />}
  </div>;
}
