import RegisterReview from '@ui/components/list/RegisterReview';
import TimeRegisterTable from '@ui/components/list/TimeRegisterTable';
import { useReviewSelection, PageCheckbox, RowCheckbox } from '@ui/components/ui/ReviewTable';
import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Fingerprint, MapPin, Router, Users, UserX } from '@ui/components/ui/lineIcons';
import { ExceptionTag, exceptionsFirst } from '@ui/components/ui/ExceptionTag';

import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import { useListSearch } from '@ui/components/ListToolbar';
import DocumentListShell from '@ui/components/list/DocumentListShell';
import { Pagination, usePaged, useResetPage } from '@ui/components/list/ListPageParts';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { EmptyState } from '@ui/components/ui/Primitives';
import { notify } from '@ui/components/ui/notify';
import Modal from '@ui/components/ui/Modal';
import { getPunchPhoto, listDevices, listEmployees, listTransactions, matchPunches, todayIst } from '../api/attendance';
import { ListMessage, ListSkeleton } from '@ui/components/ui/ListFeedback';
import { repeatPunchIds } from '../components/repeatPunches';
import { errorWords, dayText } from '@ui/utils/errorWords';
import { countItems } from '../components/countItems';
import { SelectField } from '@ui/components/ui/SelectField';

const TABS = [
  { value: '', label: 'All', tone: 'all' },
  { value: 'IN', label: 'In', tone: 'paid' },
  { value: 'OUT', label: 'Out', tone: 'sent' },
  { value: 'AUTO', label: 'Auto', tone: 'cancelled' },
];
const directionOf = (t) => t.kind || 'AUTO';
const COLUMNS = {
  time: (t) => t.localTime || '',
  employee: (t) => t.employeeName || 'Not matched',
  pin: (t) => t.pin,
  verify: (t) => t.verify,
  reader: (t) => t.deviceName,
  shiftDate: (t) => t.shiftDate,
};
const EXPORT_COLUMNS = [
  { key: 'localTime', label: 'Time' },
  { key: 'pin', label: 'Reader ID' },
  { key: 'employeeCode', label: 'Employee ID' },
  { key: 'employeeName', label: 'Name' },
  { key: 'kind', label: 'Direction', value: (r) => r.kind || 'Not given' },
  { key: 'state', label: 'Punch state' },
  { key: 'verify', label: 'Verified by' },
  { key: 'deviceName', label: 'Reader' },
  { key: 'shiftDate', label: 'Counted on day' },
  { key: 'siteName', label: 'Site (phone)' },
  { key: 'latitude', label: 'Latitude' },
  { key: 'longitude', label: 'Longitude' },
];

/**
 * Every punch exactly as a reader sent it — before it is paired into a day.
 * Where to look when a day seems wrong: was the punch made, on which reader,
 * how was it verified, whose ID was it? (ClorTime's Transaction view.)
 */
/* `title`: the same log is Punches under Attendance and Punch Transactions under Readers. */
export default function Transactions({ peopleTimePage = false, title = 'Punches' }) {
  const [filters, setFilters] = useState({ from: todayIst(), to: todayIst(), employeeId: '', deviceId: '', unmatched: '' });
  const rangeError = filters.from && filters.to && filters.from > filters.to ? 'To must be on or after From.' : '';
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const currentResult = result?.filters === filters && result.attempt === attempt ? result : null;
  const data = currentResult?.data;
  const loadError = currentResult?.error;
  const [people, setPeople] = useState([]);
  const [devices, setDevices] = useState([]);
  const [photo, setPhoto] = useState(null);
  const [direction, setDirection] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  /* Who an unmatched reader ID is — answered once, from here; their later punches match by themselves. */
  const matchId = async (pin, employeeId) => {
    if (!employeeId) return;
    const who = people.find((p) => p.id === employeeId)?.name || 'them';
    try {
      const r = await matchPunches(pin, employeeId);
      notify.success(`Reader ID ${pin} is ${who}: ${r.matched} ${r.matched === 1 ? 'punch' : 'punches'} matched, ${r.days} ${r.days === 1 ? 'day' : 'days'} worked out.`);
      load();
    } catch (e) {
      notify.error(errorWords(e, 'match the punches'));
    }
  };
  const showPhoto = async (t) => {
    try {
      const r = await getPunchPhoto(t.photoId);
      setPhoto({ src: r.photo, caption: `${t.employeeName || t.pin} · ${t.localTime}${t.siteName ? ` · ${t.siteName}` : ''}` });
    } catch (e) {
      notify.error(errorWords(e, 'load the photo'));
    }
  };

  const load = () => setAttempt(n => n + 1);
  useEffect(() => {
    if (rangeError) return;
    let current = true;
    listTransactions(filters)
      .then(data => { if (current) setResult({ filters, attempt, data }); })
      .catch(e => { if (current) setResult({ filters, attempt, error: errorWords(e, 'load transactions') }); });
    return () => { current = false; };
  }, [filters, attempt, rangeError]);
  useEffect(() => {
    listEmployees().then(setPeople).catch(() => setPeople([]));
    listDevices().then((r) => setDevices(r?.devices || [])).catch(() => setDevices([]));
  }, []);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  /* The work-code column only when a reader sent one; most never do. */
  const anyWorkCode = Boolean(data?.transactions?.some((t) => t.workCode));

  const all = useMemo(() => data?.transactions || [], [data]);
  /* A second punch within a minute of the same person's last one: shown, greyed, never counted twice (round 27). */
  const repeats = useMemo(() => repeatPunchIds(all), [all]);
  const counts = useMemo(() => {
    const c = { '': all.length };
    for (const t of all) c[directionOf(t)] = (c[directionOf(t)] || 0) + 1;
    return c;
  }, [all]);
  const inTab = useMemo(() => all.filter((t) => !direction || directionOf(t) === direction), [all, direction]);
  const search = useListSearch(inTab, ['localTime', 'employeeName', 'employeeCode', 'pin', 'nameOnReader', 'deviceName', 'verify', 'siteName']);
  const columns = useColumnFilters();
  /* Tags only on exceptions (DESIGN.md "Status tags"): a punch no one is matched to waits on someone to say
   * who it is, so it is tagged and sorts first. In and out are what the reader sent, data not a state: plain words. */
  const filtered = columns.applyFilters(search.filtered, COLUMNS);
  const rows = columns.sort ? filtered : exceptionsFirst(filtered, (t) => !t.employeeName);
  const { pageCount, safePage, pageRows } = usePaged(rows, perPage, page);
  const selection = useReviewSelection(pageRows, undefined, direction);
  const visibleRows = selection.focused ? selection.selectedRows : pageRows;
  useResetPage(setPage, [direction, search.query, filters]);
  const figures = useMemo(() => ({
    punches: all.length,
    people: new Set(all.map((t) => t.employeeId).filter(Boolean)).size,
    readers: new Set(all.map((t) => t.deviceName).filter(Boolean)).size,
    unmatched: all.filter((t) => !t.employeeId).length,
  }), [all]);

  return (
    <DocumentListShell
      timeRegister={peopleTimePage}
      entity="reader"
      title={title}
      description={peopleTimePage ? undefined : "Every punch as the readers sent it, before it becomes a day."}
      compact
      tight
      search={{ value: search.query, onChange: search.setQuery, placeholder: 'Search punches…', label: 'Search punches' }}
      moreItems={rangeError ? [] : [exportMenuItem('Export punches')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format || rangeError) return;
        runListExport({ format, title: 'Punches', subtitle: `${dayText(filters.from)} to ${dayText(filters.to)}`, fileName: `Punches ${filters.from} to ${filters.to}`, label: 'punch/punches', columns: EXPORT_COLUMNS, rows });
      }}
      countLine={countItems([
        { label: 'Punches', value: figures.punches, count: true, tone: 'all', Icon: Fingerprint },
        { label: 'People', value: figures.people, count: true, tone: 'paid', Icon: Users },
        { label: 'Readers', value: figures.readers, count: true, tone: 'sent', Icon: Router },
        { label: 'Not matched', value: figures.unmatched, count: true, tone: 'outstanding', Icon: UserX, onSelect: () => setFilters((f) => ({ ...f, unmatched: f.unmatched === 'true' ? '' : 'true' })) },
      ])}
      savedView={{ namespace: 'attendance', scope: 'Transactions', filters: columns, labels: { pin: 'Reader ID', verify: 'Verified by', shiftDate: 'Counted on' } }}
      tabs={TABS}
      statusValue={direction}
      statusCounts={counts}
      onStatusChange={setDirection}
      tabsLabel="Direction"
      tabsExtras={
        <>
          <input type="date" className="ui-input ui-ctl-compact !w-auto" value={filters.from} max={filters.to} onChange={set('from')} aria-label="From" />
          <input type="date" className="ui-input ui-ctl-compact !w-auto" value={filters.to} max={todayIst()} onChange={set('to')} aria-label="To" aria-invalid={Boolean(rangeError)} aria-describedby={rangeError ? 'punch-range-error' : undefined} />
          <SelectField className="ui-select ui-ctl-compact !w-auto" value={filters.employeeId} onChange={set('employeeId')} aria-label="Employee" disabled={filters.unmatched === 'true'}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
          <select className="ui-select ui-ctl-compact !w-auto" value={filters.deviceId} onChange={set('deviceId')} aria-label="Reader">
            <option value="">All readers</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" className="ui-checkbox" checked={filters.unmatched === 'true'} onChange={(e) => setFilters((f) => ({ ...f, unmatched: e.target.checked ? 'true' : '' }))} /> Unmatched only
          </label>
        </>
      }
    >

      {rangeError ? <p className="px-4 py-3 ui-text-neg" role="alert" id="punch-range-error">{rangeError}</p> : !data ? (
        loadError ? <ListMessage error title="Couldn’t load punches" onAction={load}>{loadError}</ListMessage>
          : <ListSkeleton label="Loading punches…" />
      ) : (
        <>
          {data.truncated ? <p className="ui-caption px-4 pt-3">Showing the latest {data.transactions.length} of {data.total}. Narrow the dates or export to see the rest.</p> : null}
          <div className="ui-table-scroll lv-scroll review-register">
            <RegisterReview selection={selection} rows={visibleRows} title="Punch details" describe={t => ({
              name: t.employeeName || 'Not matched', fields: [
                ['Time', t.localTime], ['Reader ID', t.pin], ['Direction', directionOf(t)], ['Verified by', t.verify],
                ['Reader', t.deviceName], ['Counted on', t.shiftDate], ['Site', t.siteName],
              ],
            })} />
            <TimeRegisterTable data-no-column-resize enabled={peopleTimePage} register="Transactions" required={['Employee', 'Time']} className="ui-table ui-table-sticky ui-table-phone w-full">
              <thead>
                <tr>
                  <th scope="col" className="record-checkbox"><PageCheckbox rows={visibleRows} selection={selection} /></th>
                  <ColumnHeader label="Time" col="time" state={columns} resizable type="date" />
                  <ColumnHeader label="Employee" col="employee" state={columns} resizable  className="ui-col-grow" />
                  <ColumnHeader label="Reader ID" className="review-secondary" col="pin" state={columns} />
                  <th scope="col" className="ui-col-h-center">Direction</th>
                  <ColumnHeader label="Verified by" col="verify" state={columns} />
                  {anyWorkCode ? <th scope="col" className="hidden md:table-cell">Work code</th> : null}
                  <ColumnHeader label="Reader" col="reader" state={columns} />
                  <ColumnHeader label="Counted on" className="review-secondary" col="shiftDate" state={columns} type="date" />
                  <th scope="col">Where</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {!rows.length ? (
                  <tr>
                    <td colSpan={anyWorkCode ? 10 : 9}>
                      {all.length ? (
                        <EmptyState kind="filtered" totalCount={inTab.length || all.length} title="No punches match" onClearFilters={() => { setDirection(''); search.setQuery(''); columns.clearAll(); }} description="Nothing in this tab matches the search or the column filters." />
                      ) : (
                        <EmptyState
                          icon={Fingerprint}
                          title="No punches"
                          description={peopleTimePage ? "Try a wider date range." : "Every punch as the readers sent it, before it becomes a day. No reader sent a punch in this range; widen the dates."}
                        />
                      )}
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((t) => (
                    <tr key={t.id} className={repeats.has(t.id) ? 'ui-punch-repeat' : undefined}>
                      <RowCheckbox row={t} label={[t.employeeName || t.pin, t.localTime].join(' · ')} selection={selection} phoneSlot="select" />
                      <td className="ui-col-date whitespace-nowrap tabular-nums" data-phone="key">
                        {t.localTime}
                        {repeats.has(t.id) ? <span className="ui-caption block">Repeat · the day counts the first</span> : null}
                      </td>
                      <td className="ui-col-entity" data-phone="name">
                        {t.employeeName || (
                          <span className="flex flex-col gap-1">
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <ExceptionTag label="Not matched" />
                              {t.nameOnReader ? <span className="ui-caption">“{t.nameOnReader}” on the reader</span> : null}
                            </span>
                            <SelectField className="ui-select ui-ctl-compact !w-auto" value="" onChange={(e) => matchId(t.pin, e.target.value)} aria-label={`Who is reader ID ${t.pin}?`}>
                              <option value="">Who is ID {t.pin}?</option>
                              {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
                            </SelectField>
                          </span>
                        )}
                      </td>
                      <td className="ui-mono review-secondary">{t.pin}</td>
                      <td className="ui-col-h-center" data-phone="tag">
                        {t.kind ? (
                          t.kind === 'IN' ? 'In' : t.kind === 'OUT' ? 'Out' : t.kind
                        ) : (
                          <span className="ui-caption" title={`The reader sent punch state ${t.state}: no in/out key pressed. The day counts the first punch as in and the last as out.`}>auto</span>
                        )}
                      </td>
                      <td>{t.verify}</td>
                      {anyWorkCode ? <td className="ui-mono hidden md:table-cell">{t.workCode || ''}</td> : null}
                      <td data-phone="sub">{t.deviceName}</td>
                      <td className="ui-col-date whitespace-nowrap review-secondary">{t.shiftDate || (t.employeeId ? '—' : 'once matched')}</td>
                      <td className="ui-col-meta whitespace-nowrap">
                        {t.latitude != null ? (
                          <span className="inline-flex items-center gap-2">
                            <a className="ui-link inline-flex items-center gap-1" href={`https://www.openstreetmap.org/?mlat=${t.latitude}&mlon=${t.longitude}#map=18/${t.latitude}/${t.longitude}`} target="_blank" rel="noreferrer" title={t.accuracyM != null ? `Accurate to about ${Math.round(t.accuracyM)} m` : undefined}>
                              <MapPin size={14} aria-hidden="true" />{t.siteName || 'Map'}
                            </a>
                            {t.photoId ? (
                              <button type="button" className="ui-icon-btn" aria-label={`Selfie with ${t.employeeName || t.pin}'s punch at ${t.localTime}`} onClick={() => showPhoto(t)}>
                                <Camera size={16} aria-hidden="true" />
                              </button>
                            ) : null}
                          </span>
                        ) : (
                          <span className="ui-caption">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </TimeRegisterTable>
          </div>
          {!selection.focused && (<Pagination total={rows.length} page={safePage} perPage={perPage} pageCount={pageCount} onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} noun="punches" />)}
        </>
      )}
      {photo ? (
        <Modal onClose={() => setPhoto(null)} title="Punch selfie" maxWidthClass="max-w-md">
          <figure className="space-y-2">
            <img src={photo.src} alt={`Selfie: ${photo.caption}`} className="ui-photo mx-auto max-h-[60vh] rounded-lg" />
            <figcaption className="ui-caption text-center">{photo.caption}</figcaption>
          </figure>
        </Modal>
      ) : null}
    </DocumentListShell>
  );
}

/* Punches under Attendance: the same log, titled as the menu names it. */
export const Punches = (props) => <Transactions {...props} title="Punches" />;
