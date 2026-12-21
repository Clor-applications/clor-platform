import ColumnGrip from '@ui/components/list/ColumnGrip';
import ListViews from '@ui/components/list/ListViews';
import { RecordPreview } from '@ui/components/list/RecordPreview';
import useListNavigation from '@ui/components/list/useListNavigation';
import React, { useLayoutEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search, RefreshCw } from 'lucide-react';

import { api } from './api';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import { PageHead, exact, useLoad } from './kit';
import './operations.css';

const ACTION = {
  AUTHENTICATOR_SET_UP: 'Set up an authenticator',
  FULL_TESTS_STARTED: 'Started the full tests',
  RELEASE_CHECK: 'Recorded a release check or scope decision',
  RELEASE_STAGED: 'Staged a release',
  RELEASE_STARTED: 'Started a release',
  RELEASE_APPROVED: 'Approved a release run',
  ROLLED_BACK: 'Rolled back the API',
  PR_FULL_TESTS: 'Started full tests on a pull request',
  PR_MERGED: 'Merged a pull request',
  PR_CLOSED: 'Closed a pull request',
  MEMBER_ADDED: 'Added a member',
  MEMBER_CHANGED: 'Changed a member',
};
const actionName = (action) => (action.endsWith('_FAILED') ? `Failed: ${ACTION[action.replace(/_FAILED$/, '')] || action}` : ACTION[action] || action);

const DESTINATION = { api: 'Shared service', platform: 'Platform apps', website: 'Website', books: 'Books', console: 'Console', connector: 'On-site connectors' };
const RESULT = { FAILED: 'Task failed', PASSED: 'Task passed', UNCHANGED: 'Left unchanged', INCLUDE: 'Included again' };
const failed = e => e.action.endsWith('_FAILED') || (e.action === 'RELEASE_CHECK' && e.detail?.result === 'FAILED');
function words(event) {
  const { action, detail } = event;
  if (action !== 'RELEASE_CHECK' || !detail?.destination || !RESULT[detail.result]) return actionName(action);
  return (detail.preview ? 'Practice · ' : '') + (DESTINATION[detail.destination] || 'Release') + ' · ' + RESULT[detail.result];
}

/* Every change made from the Console, newest first. Kept for good: no line is ever changed or removed. */
export default function Audit() {
  const { searchRef, resultsRef, focusSearch, focusResults } = useListNavigation();
  const { data, error, loading, reload } = useLoad(() => api.audit());
  const [search, setSearch] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [sort, setSort] = useState('whenDesc');
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState(null);
  const query = search.trim().toLowerCase();
  const events = (data?.events || []).filter((event) => (!failedOnly || failed(event)) &&
    [event.who, words(event), event.target, event.reason, event.detail?.error].some((field) => String(field ?? '').toLowerCase().includes(query)));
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
      {error && !loading ? <ListMessage error onAction={reload} title={data ? 'Couldn’t refresh. Showing the last results.' : 'Couldn’t load the audit log'}>{error.message}</ListMessage> : null}
      {!data && loading ? <ListSkeleton label="Loading audit log…" /> : null}
      {data && !data.events.length ? <ListMessage empty title="No audit entries yet.">Actions by your team will appear here.</ListMessage> : null}
      {data?.events.length ? (
        <section className="con-audit" aria-label="Recent activity" aria-busy={loading}>
          <div className="con-audit-tools">
            <label className="con-audit-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search the latest 200 audit entries</span>
              <input ref={searchRef} type="search" placeholder="Action, person or reason" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            </label>
            <label><input type="checkbox" checked={failedOnly} onChange={(e) => { setFailedOnly(e.target.checked); setPage(0); }} /> Failed actions only</label>
            <ListViews scope="console.audit" fields={{
              failedOnly: [[false, 'All actions'], [true, 'Failed actions']],
              sort: [['whenDesc', 'Newest first'], ['whenAsc', 'Oldest first'], ['actionAsc', 'Action A–Z'], ['actionDesc', 'Action Z–A'], ['whoAsc', 'Who A–Z'], ['whoDesc', 'Who Z–A']],
            }} value={{ failedOnly, sort }} onApply={v => { setFailedOnly(v.failedOnly); setSort(v.sort); setPage(0); }} />
            <span role="status">{events.length} of {data.events.length} entries</span>
          </div>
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
                        <td role="cell">{e.reason || e.detail?.error || '—'}</td>
                        <td role="cell"><time dateTime={e.at}>{exact(e.at)}</time></td>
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
          ) : <ListMessage title="No matching audit entries." onAction={() => { setFailedOnly(false); setSearch(''); setPage(0); focusSearch(); }} />}
        </section>
      ) : null}
      <RecordPreview title="Audit entry" rows={visible} selected={preview} onSelect={setPreview}
        describe={event => ({
          name: words(event),
          fields: [
            ['Target', event.target && <code>{event.target}</code>],
            ['Who', event.who],
            ['When', exact(event.at)],
            ['Reason', event.reason],
            ['Error', event.detail?.error !== event.reason ? event.detail?.error : null],
          ],
        })} />
    </>
  );
}
