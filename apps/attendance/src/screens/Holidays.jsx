import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, CalendarClock, CalendarDays, CalendarMinus, CalendarPlus, Plus, Trash2, Upload, Users } from '@ui/components/ui/lineIcons';

import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import { useListSearch } from '@ui/components/ListToolbar';
import DocumentListShell from '@ui/components/list/DocumentListShell';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { SkeletonCard, EmptyState } from '@ui/components/ui/Primitives';
import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { createHoliday, dayLabel, deleteHoliday, getHolidayYear, todayIst, updateHoliday } from '../api/attendance';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { listBranches, listStructure } from '@ui/personnel/api';
import { CalendarImport, RestrictedPicks } from './HolidayDrawers';
import { freshFirst, useFreshRow } from '@ui/picks/round57';
import { errorWords } from '@ui/utils/errorWords';
import { countItems } from '../components/countItems';
import useSaving from '../components/useSaving';
import { SelectField } from '@ui/components/ui/SelectField';

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekday = (iso) => WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()];

const TABS = [
  { value: '', label: 'All', tone: 'all' },
  { value: 'PAID', label: 'Paid', tone: 'paid' },
  { value: 'OPTIONAL', label: 'Optional', tone: 'cancelled' },
];
const COLUMNS = {
  date: (h) => h.date,
  name: (h) => h.name,
  area: (h) => forWords(h),
};
/* Who a holiday is for: one branch, one area, or everyone (time depth, gap 17). */
const forWords = (h) => h.branchName || h.areaName || 'Everyone';

/** The year's holidays. A day worked on a holiday is all overtime. */
/* What Export writes (AT-01). */
const EXPORT_COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'name', label: 'Holiday' },
  { key: 'areaName', label: 'For', value: (h) => forWords(h) },
  { key: 'isOptional', label: 'Optional', value: (h) => (h.isOptional ? 'Yes' : 'No') },
];

/**
 * Each branch in a state whose law sets a minimum of national and festival
 * holidays (Karnataka 10, Maharashtra 8): said when the year's list is short.
 * A state whose figure is not confirmed says so instead of a number.
 */
function StateMinimum({ rows, year }) {
  const short = rows.filter((r) => r.short);
  const unknown = rows.filter((r) => r.minimum == null);
  if (!short.length && !unknown.length) return null;
  return (
    <div className="space-y-1 text-sm" role="status">
      {short.map((r) => <p key={r.branchId} className="ui-text-warn">{r.branchName} ({r.state}): the state asks for {r.minimum} national and festival holidays a year; {year} has {r.holidays}. Optional holidays do not count.</p>)}
      {unknown.map((r) => <p key={r.branchId} className="ui-muted">{r.branchName} ({r.state}): {r.law}.</p>)}
    </div>
  );
}

export default function Holidays({ openScreen } = {}) {
  const permissions = usePermissions();
  const mayCreate = can(permissions, 'ATTENDANCE::Holidays::CREATE');
  const mayEdit = can(permissions, 'ATTENDANCE::Holidays::EDIT');
  const mayDelete = can(permissions, 'ATTENDANCE::Holidays::DELETE');
  const [year, setYear] = useState(Number(todayIst().slice(0, 4)));
  const [all, setAll] = useState(null);
  const [minimum, setMinimum] = useState([]);
  const [kind, setKind] = useState('');
  const [loadError, setLoadError] = useState('');
  /* `scope`: '' everyone, 'b:<id>' one branch, 'a:<id>' one area's people. */
  const [form, setForm] = useState({ date: '', name: '', isOptional: false, scope: '' });
  const dateRef = useRef(null);
  const [areas, setAreas] = useState([]);
  const [branches, setBranches] = useState([]);
  const [drawer, setDrawer] = useState('');
  const [saving, runSave] = useSaving();
  useEffect(() => {
    listStructure('areas').then(setAreas).catch(() => setAreas([]));
    listBranches().then((b) => setBranches(b.map((x) => ({ id: x.id, name: x.branchName || x.name, state: x.state || '' })))).catch(() => setBranches([]));
  }, []);

  const load = useCallback(() => {
    getHolidayYear(year).then((v) => { setAll(v.holidays); setMinimum(v.stateMinimum); setLoadError(''); }).catch((e) => setLoadError(errorWords(e, 'load holidays')));
  }, [year]);
  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const list = all || [];
    const optional = list.filter((h) => h.isOptional).length;
    return { '': list.length, PAID: list.length - optional, OPTIONAL: optional };
  }, [all]);
  const upcoming = useMemo(() => (all || []).filter((h) => h.date >= todayIst()).length, [all]);
  const inTab = useMemo(() => (all || []).filter((h) => !kind || (kind === 'OPTIONAL') === Boolean(h.isOptional)), [all, kind]);
  const search = useListSearch(inTab, ['name', 'date', 'areaName']);
  const filters = useColumnFilters();
  /* Round 57 newrowmark A: the holiday just added sits on top, softly lit for a few seconds. */
  const [freshId, markFresh] = useFreshRow();
  const rows = freshFirst(filters.applyFilters(search.filtered, COLUMNS), freshId);
  const today = todayIst();

  const add = (e) => {
    e.preventDefault();
    if (!mayCreate) return;
    return runSave(async () => {
      try {
        const { scope, ...rest } = form;
        const made = await createHoliday({ ...rest, branchId: scope.startsWith('b:') ? scope.slice(2) : null, areaId: scope.startsWith('a:') ? scope.slice(2) : null });
        markFresh(made?.holiday?.id || made?.id || null);
        notify.success('Holiday added.');
        /* Round 56 (saveaddnext A): the form clears for the next holiday; where it applies stays, and the cursor goes back to the date. */
        setForm((f) => ({ date: '', name: '', isOptional: false, scope: f.scope }));
        dateRef.current?.focus();
        load();
      } catch (err) {
        notify.error(errorWords(err, 'add it'));
      }
    });
  };

  const toggleOptional = async (h) => {
    if (!mayEdit) return;
    try {
      await updateHoliday(h.id, { date: h.date, name: h.name, isOptional: !h.isOptional, branchId: h.branchId, areaId: h.areaId });
      load();
    } catch (err) {
      notify.error(errorWords(err, 'save the changes'));
    }
  };

  const remove = async (h) => {
    if (!mayDelete) return;
    const ok = await confirmDialog({ title: `Delete ${h.name}?`, message: 'Days already marked as this holiday keep their status.', confirmLabel: 'Delete holiday' });
    if (!ok) return;
    try {
      await deleteHoliday(h.id);
      load();
    } catch (err) {
      notify.error(errorWords(err, 'delete it'));
    }
  };

  return (
    <DocumentListShell
      entity="holiday"
      title="Holidays"
      moreItems={[...(mayCreate ? [{ key: 'calendar', label: 'Add a national or state calendar', Icon: CalendarPlus }] : []), { key: 'picks', label: 'Who picked restricted holidays', Icon: Users }, exportMenuItem('Export'), ...(mayCreate && openScreen ? [{ key: 'import', label: 'Import from a spreadsheet', Icon: Upload }] : [])]}
      onMoreSelect={(k) => {
        if (k === 'import') return openScreen('dataImport', { kind: 'holidays' });
        if (k === 'calendar' || k === 'picks') return setDrawer(k);
        const format = exportFormatFromKey(k);
        if (format) runListExport({ format, title: 'Holidays', fileName: 'Holidays', label: 'holiday/holidays', columns: EXPORT_COLUMNS, rows });
      }}
      introduction="Paid days off: for everyone, or only one branch’s or area’s people (a branch in another state keeps its own)."
      description="Optional holidays do not change anyone's attendance."
      compact
      tight
      search={{ value: search.query, onChange: search.setQuery, placeholder: 'Search holidays…', label: 'Search holidays' }}
      countLine={countItems([
        { label: `Holidays in ${year}`, value: counts[''], count: true, tone: 'all', Icon: CalendarDays },
        { label: 'Paid', value: counts.PAID, count: true, tone: 'paid', Icon: CalendarCheck, onSelect: () => setKind('PAID') },
        { label: 'Optional', value: counts.OPTIONAL, count: true, tone: 'cancelled', Icon: CalendarMinus, onSelect: () => setKind('OPTIONAL') },
        { label: 'Still to come', value: upcoming, count: true, tone: 'sent', Icon: CalendarClock },
      ])}
      tabs={TABS}
      statusValue={kind}
      statusCounts={counts}
      onStatusChange={setKind}
      tabsLabel="Paid or optional"
      tabsExtras={
        <div className="flex items-center gap-1">
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setYear((y) => y - 1)} aria-label="Previous year">‹</button>
          <span className="min-w-[4ch] text-center font-semibold tabular-nums">{year}</span>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setYear((y) => y + 1)} aria-label="Next year">›</button>
        </div>
      }
      above={
        <>
        <StateMinimum rows={minimum} year={year} />
        {mayCreate ? <form onSubmit={add} className="flex flex-wrap items-end gap-3" aria-label="Add a holiday" aria-busy={saving || undefined}>
          <label className="block"><span className="ui-label">Date</span><input ref={dateRef} type="date" className="ui-input" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          <label className="block min-w-[14rem] flex-1"><span className="ui-label">Name</span><input className="ui-input w-full" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Diwali" /></label>
          {areas.length || branches.length > 1 ? (
            <label className="block">
              <span className="ui-label">For</span>
              <SelectField className="ui-select" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="">Everyone</option>
                {branches.length > 1 ? <optgroup label="Branch">{branches.map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name} only{b.state ? ` (${b.state})` : ''}</option>)}</optgroup> : null}
                {areas.length ? <optgroup label="Area">{areas.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name} only</option>)}</optgroup> : null}
              </SelectField>
            </label>
          ) : null}
          <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={form.isOptional} onChange={(e) => setForm({ ...form, isOptional: e.target.checked })} /> Optional</label>
          <button type="submit" className="ui-btn ui-btn-primary" disabled={saving} aria-busy={saving || undefined}><Plus size={16} aria-hidden="true" /> {saving ? 'Saving…' : 'Add holiday'}</button>
        </form> : null}
        </>
      }
    >
      <LoadFailed message={loadError} onRetry={load} />
      {!all ? (
        loadError ? null : <SkeletonCard lines={5} />
      ) : (
        <div className="ui-table-scroll">
          <table className="ui-table ui-table-sticky w-full">
            <thead>
              <tr>
                <ColumnHeader label="Date" col="date" state={filters} type="date" />
                <th scope="col">Day</th>
                <ColumnHeader label="Holiday" col="name" state={filters}  className="ui-col-grow" />
                <ColumnHeader label="For" col="area" state={filters} />
                <th scope="col" className="ui-col-h-center">Optional</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {!rows.length ? (
                <tr>
                  <td colSpan={6}>
                    {inTab.length ? (
                      <EmptyState kind="filtered" totalCount={inTab.length} title="No holidays match" description="Nothing in this tab matches the search or the column filters." />
                    ) : (
                      <EmptyState
                        icon={CalendarDays}
                        title={kind ? `No ${kind.toLowerCase()} holidays in ${year}` : `No holidays in ${year}`}
                        description="Paid days off: for everyone, or only one area’s people (a plant in another state keeps its own). Optional holidays do not change anyone's attendance. A day worked on a holiday is all overtime. Add the year's holidays above."
                      />
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((h) => (
                  <tr key={h.id} className={`${h.id === freshId ? 'is-new' : ''} ${h.date === today ? 'is-today' : ''}`}>
                    {/* Round 57 todayrow A: today's holiday says so. */}
                    <td className="ui-col-date whitespace-nowrap">{dayLabel(h.date)}{h.date === today ? <span className="ui-today-chip">Today</span> : null}</td>
                    <td className="ui-col-meta">{weekday(h.date)}</td>
                    <td className="ui-col-entity">{h.name}</td>
                    <td className="ui-col-meta">{forWords(h)}</td>
                    <td className="ui-col-h-center">
                      <input type="checkbox" className="ui-checkbox" aria-label={`${h.name} is optional`} checked={h.isOptional} disabled={!mayEdit} onChange={() => toggleOptional(h)} />
                    </td>
                    <td className="ui-col-meta">
                      <span className="flex justify-end">
                        <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-label={`Delete ${h.name}`} disabled={!mayDelete} onClick={() => remove(h)}>
                          <Trash2 size={14} aria-hidden="true" /> Delete
                        </button>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      {drawer === 'calendar' ? <CalendarImport year={year + (year === Number(todayIst().slice(0, 4)) ? 1 : 0)} onClose={() => setDrawer('')} onDone={(y) => { setDrawer(''); if (y && y !== year) setYear(y); else load(); }} /> : null}
      {drawer === 'picks' ? <RestrictedPicks year={year} onClose={() => setDrawer('')} /> : null}
    </DocumentListShell>
  );
}
