import React, { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import ColumnGrip from '@ui/components/list/ColumnGrip';
import ListViews from '@ui/components/list/ListViews';
import { RecordPreview } from '@ui/components/list/RecordPreview';
import { ListMessage, ListSkeleton } from '@ui/components/ui/ListFeedback';
import { checkMeaning, nextCheck, serviceCheck } from './operatorStatus';
import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import { exact, PageHead, Pill, When } from './kit';
import './overview.css';

const groups = [['all', 'All checks'], ['bad', 'Failing'], ['warn', 'Needs review'], ['none', 'Unavailable'], ['ok', 'Healthy']];
const orders = [['priority', 'Priority first'], ['name', 'Name A–Z'], ['oldest', 'Oldest check first']];
const priority = { bad: 0, warn: 1, none: 2, ok: 3 };
const compare = {
  priority: (a, b) => priority[a.tone] - priority[b.tone],
  name: (a, b) => a.name.localeCompare(b.name),
  oldest: (a, b) => new Date(a.checkedAt || 0) - new Date(b.checkedAt || 0),
};

export default function Overview() {
  const { data, error, expired, loading, reload } = useStatusCheck(api.overview);
  const [view, setView] = useState({ status: 'all', order: 'priority' });
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  // Never present a successful check from a previous response after a failed refresh.
  const rows = error ? [] : (data?.rows || []).map(row => serviceCheck(row));
  const needle = query.trim().toLowerCase();
  const visible = rows.filter(row => (view.status === 'all' || row.tone === view.status)
    && [row.name, row.fact, row.state].some(text => text?.toLowerCase().includes(needle)))
    .map(row => ({ ...row, id: row.key })).sort(compare[view.order]);
  const reset = () => { setQuery(''); setView({ status: 'all', order: 'priority' }); };
  return (
    <div className="con-overview">
      <PageHead title="Overview">
        <button type="button" className="ui-btn ui-btn-secondary" onClick={reload} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" /> {loading ? 'Checking…' : 'Check again'}
        </button>
      </PageHead>
      {error ? <ListMessage error title={expired ? "Check the latest status" : "Couldn’t refresh platform status"} onAction={loading ? undefined : reload}>{error.message}</ListMessage>
        : loading || !data ? <ListSkeleton label="Checking platform status…" />
        : !rows.length ? <ListMessage empty title="No checks reported">Check again when the services are connected.</ListMessage>
        : <>
          <div className="con-check-tools">
            <input type="search" aria-label="Search platform checks" placeholder="Search checks…" className="ui-input"
              value={query} onChange={event => setQuery(event.target.value)} />
            <select aria-label="Check status" className="ui-select" value={view.status} onChange={event => setView({ ...view, status: event.target.value })}>
              {groups.map(([key, label]) => <option key={key} value={key}>{label} ({key === 'all' ? rows.length : rows.filter(row => row.tone === key).length})</option>)}
            </select>
            <select aria-label="Sort checks" className="ui-select" value={view.order} onChange={event => setView({ ...view, order: event.target.value })}>
              {orders.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <ListViews scope="console.status" fields={{ status: groups, order: orders }} value={view} onApply={setView} />
          </div>
          {!visible.length ? <ListMessage title="No matching checks" onAction={reset}>Try a different service or status.</ListMessage>
            : <div className="lv-scroll con-check-wrap">
              <table role="table" aria-label="Platform status">
                <thead role="rowgroup"><tr role="row">
                  <th scope="col">Service<ColumnGrip label="Service" /></th>
                  <th scope="col">Status<ColumnGrip label="Status" /></th>
                  <th scope="col">Details<ColumnGrip label="Details" /></th>
                  <th scope="col">Last checked</th>
                </tr></thead>
                <tbody role="rowgroup">{visible.map(row => (
                  <tr role="row" key={row.key}>
                    <th scope="row"><button type="button" className="con-link" aria-haspopup="dialog" onClick={() => setSelected(row.key)}>{row.name}</button></th>
                    <td role="cell"><Pill tone={row.tone}>{row.state}</Pill></td>
                    <td role="cell">{row.fact}{row.since ? <>, <When at={row.since} /></> : null}
                      {row.link && <a className="con-link con-link--icon" href={row.link} target="_blank" rel="noreferrer" aria-label={`Open ${row.name} in a new tab`}><ExternalLink size={15} aria-hidden="true" /></a>}
                    </td>
                    <td role="cell">{row.checkedAt ? <><span className="con-checked-prefix">Checked </span><When at={row.checkedAt} /></> : 'Never checked'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
          <RecordPreview title="Check details" rows={visible} selected={selected} onSelect={setSelected}
            describe={row => ({ name: row.name, fields: [
              ['Status', row.state], ['What this checks', checkMeaning(row.key)], ['Next step', nextCheck(row)], ['Details', row.fact], [row.key === 'backup' ? 'Reported time' : 'Since', row.since ? exact(row.since) : null],
              ['Last checked', row.checkedAt ? exact(row.checkedAt) : 'Never checked'],
            ] })} />
        </>}
    </div>
  );
}
