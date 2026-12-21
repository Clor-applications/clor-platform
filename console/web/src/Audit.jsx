import ColumnGrip from '@ui/components/list/ColumnGrip';
import ListViews from '@ui/components/list/ListViews';
import { RecordPreview } from '@ui/components/list/RecordPreview';
import useListNavigation from '@ui/components/list/useListNavigation';
import React, { useLayoutEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search, RefreshCw } from 'lucide-react';

import { auditTime, failed, nextCheck, useAuditReview, words } from './auditReview';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import { PageHead } from './kit';
import './operations.css';

const dayLabel = day => new Date(day + 'T00:00:00+05:30').toLocaleDateString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
});
function period({ from, to }) {
  if (from && to) return from === to ? dayLabel(from) : dayLabel(from) + ' through ' + dayLabel(to);
  return from ? 'From ' + dayLabel(from) : to ? 'Through ' + dayLabel(to) : 'All dates';
}

/* Every change made from the Console, newest first. Kept for good: no line is ever changed or removed. */
export default function Audit({ me }) {
  const { searchRef, resultsRef, focusSearch, focusResults } = useListNavigation();
  const { data, error, loading, reload, apply, more, older } = useAuditReview();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const reversed = from && to && from > to;
  const pending = (data?.range.from || '') !== from || (data?.range.to || '') !== to;
  function showDates(start, end) {
    setPage(0);
    setPreview(null);
    apply({ ...(start ? { from: start } : {}), ...(end ? { to: end } : {}) });
  }
  const [search, setSearch] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [sort, setSort] = useState('whenDesc');
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState(null);
  const query = search.trim().toLowerCase();
  const events = (data?.events || []).filter((event) => (!failedOnly || failed(event)) &&
    [event.who, event.action, words(event), event.target, event.reason, event.detail?.error].some((field) => String(field ?? '').toLowerCase().includes(query)));
  const descending = sort.endsWith('Desc');
  const field = sort.replace(/(Asc|Desc)$/, '');
  if (field === 'when') {
    if (!descending) events.reverse();
  } else {
    const text = e => field === 'action' ? words(e) : e.who || '';
    events.sort((a, b) => text(a).localeCompare(text(b)) * (descending ? -1 : 1));
  }
  const size = 20;
  const last = Math.max(0, Math.ceil(events.length / size) - 1);
  const current = Math.min(last, page);
  useLayoutEffect(() => {
    if (resultsRef.current) resultsRef.current.parentElement.scrollTop = 0;
  }, [current, failedOnly, search, sort, resultsRef]);
  const start = current * size;
  const visible = events.slice(start, start + size);
  const goToPage = (next) => {
    setPage(next);
    focusResults();
  };
  const heading = (key, label) => {
    const selected = field === key;
    const Direction = !selected ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
    return (
      <th scope="col" role="columnheader" aria-sort={selected ? (descending ? 'descending' : 'ascending') : undefined}>
        <button type="button" onClick={() => {
          setSort(key + ((selected ? !descending : key === 'when') ? 'Desc' : 'Asc'));
          setPage(0);
        }}>{label} <Direction size={14} aria-hidden="true" /></button>
        {key !== 'when' && <ColumnGrip label={label} />}
      </th>
    );
  };
  return (
    <>
      <PageHead title="Audit log">
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}>
          <RefreshCw size={15} aria-hidden="true" className={loading ? 'ui-spin' : ''} /> {loading && data ? 'Refreshing…' : 'Refresh'}
        </button>
      </PageHead>
      <form className="con-audit-dates" onSubmit={e => { e.preventDefault(); if (!reversed && !loading) showDates(from, to); }}>
        <label>From (IST)<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>Through (IST)<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <button className="ui-btn ui-btn-primary" disabled={loading || Boolean(reversed)}>Show dates</button>
        {(from || to || pending) && <button type="button" className="ui-btn ui-btn-secondary" disabled={loading}
          onClick={() => { setFrom(''); setTo(''); showDates('', ''); }}>All dates</button>}
      </form>
      {reversed && <p role="alert">Choose an end date on or after the start date.</p>}
      {data && <div className="con-audit-scope">
        <p>{period(data.range)} ·
          {' '}{data.checkedAt ? 'Checked ' + auditTime(data.checkedAt) : 'Check time unavailable'}
          {pending && !reversed && ' · Select Show dates to apply your changes.'}</p>
        <p>Requests are recorded before work begins. Open an entry to see how to check the outcome.</p>
      </div>}
      {error && !loading ? <ListMessage error onAction={older ? more : reload}
        title={older ? 'Couldn’t load earlier entries. The search is incomplete.' : data ? 'Couldn’t refresh. Showing the last results.' : 'Couldn’t load the audit log'}>{error.message}</ListMessage> : null}
      {!data && loading ? <ListSkeleton label="Loading audit log…" /> : null}
      {data && !data.events.length ? <ListMessage empty title="No entries for these dates.">Try a wider range or check with a Console owner.</ListMessage> : null}
      {data?.events.length ? (
        <section className="con-audit" aria-label="Recent activity" aria-busy={loading}>
          <div className="con-audit-tools">
            <label className="con-audit-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search loaded audit entries</span>
              <input ref={searchRef} type="search" placeholder="Name or reference" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            </label>
            <label><input type="checkbox" checked={failedOnly} onChange={(e) => { setFailedOnly(e.target.checked); setPage(0); }} /> Failed actions only</label>
            <ListViews scope="console.audit" fields={{
              failedOnly: [[false, 'All actions'], [true, 'Failed actions']],
              sort: [['whenDesc', 'Newest first'], ['whenAsc', 'Oldest first'], ['actionAsc', 'Action A–Z'], ['actionDesc', 'Action Z–A'], ['whoAsc', 'Who A–Z'], ['whoDesc', 'Who Z–A']],
            }} value={{ failedOnly, sort }} onApply={v => { setFailedOnly(v.failedOnly); setSort(v.sort); setPage(0); }} />
            <span role="status">{events.length} of {data.events.length} loaded · {events.filter(failed).length} failed</span>
          </div>
          {(data.next || (!data.checkedAt && data.events.length === 200)) && <div className="con-audit-earlier">
            <p>Search and totals cover loaded entries only. Earlier activity may also match.</p>
            {data.next ? <button type="button" className="ui-btn ui-btn-secondary" disabled={loading || Boolean(error)} onClick={more}>
              {loading ? 'Checking…' : 'Load earlier entries'}</button> : <p>Ask an engineer to update Console to see earlier entries.</p>}
          </div>}
          {events.length ? (
            <>
              <div className="con-table-wrap lv-scroll">
                <table ref={resultsRef} tabIndex={-1} className="con-audit-table" role="table" aria-label="Audit entries">
                  <thead role="rowgroup"><tr role="row">
                    {heading('action', 'Action')}
                    {heading('who', 'Who')}
                    <th scope="col" role="columnheader">Reason<ColumnGrip label="Reason" /></th>
                    {heading('when', 'When')}
                  </tr></thead>
                  <tbody role="rowgroup">
                    {visible.map((e) => (
                      <tr role="row" key={e.id} data-failed={failed(e) || undefined}>
                        <td role="cell"><button type="button" className="con-audit-open" aria-haspopup="dialog" onClick={() => setPreview(e.id)}>
                          <strong>{words(e)}</strong><code className="con-key">{e.target}</code>
                        </button></td>
                        <td role="cell">{e.who}</td>
                        <td role="cell">{e.reason || (failed(e) ? 'Open for next steps' : '—')}</td>
                        <td role="cell"><time dateTime={e.at}>{auditTime(e.at)}</time></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {last > 0 && <nav className="con-audit-pages" aria-label="Audit pages">
                <span role="status">{start + 1}–{Math.min(start + size, events.length)} of {events.length}</span>
                <button className="ui-btn ui-btn-secondary" type="button" disabled={!current} onClick={() => goToPage(current - 1)}>Previous</button>
                <button className="ui-btn ui-btn-secondary" type="button" disabled={current === last} onClick={() => goToPage(current + 1)}>Next</button>
              </nav>}
            </>
          ) : <ListMessage title={data.next ? 'No matches in the entries loaded so far.' : 'No matching audit entries.'} onAction={() => { setFailedOnly(false); setSearch(''); setPage(0); focusSearch(); }} />}
        </section>
      ) : null}
      <RecordPreview title="Audit entry" rows={visible} selected={preview} onSelect={setPreview}
        describe={event => ({
          name: words(event),
          fields: [
            ['What this means', nextCheck(event, me?.role)[0]],
            ['What to do', nextCheck(event, me?.role)[1]],
            ['Internal reference', 'Entry ' + event.id + ' · ' + auditTime(event.at)],
            ['Affected item', event.target && <code>{event.target}</code>],
            ['Who', event.who],
            ['Reason', event.reason],
            ['Technical details', <details><summary>Show recorded action</summary><code>{event.action}</code>
              {event.detail?.error !== event.reason && <p>{event.detail?.error}</p>}</details>],
          ],
        })} />
    </>
  );
}
