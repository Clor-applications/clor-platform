import React, { useState } from 'react';
import { ArrowDown, ArrowDownUp, ArrowUp, Trash2 } from 'lucide-react';
import ColumnGrip from './ColumnGrip';
import { RecordPreviewPanel } from './RecordPreviewPanel';
import './salesTeamTable.css';

const columns = [
  ['name', 'Salesman'], ['', 'Phone'], ['rate', 'Commission %'],
  ['invoices', 'Invoices'], ['sales', 'Sales (pre-GST)'], ['commission', 'Commission due'],
];

export default function SalesTeamTable({ rows, filters, Drawer, onRemove, money, RemoveButton = 'button' }) {
  const [checked, setChecked] = useState(new Set());
  const [preview, setPreview] = useState(null);
  const [review, setReview] = useState(false);
  const people = rows.map(r => ({ ...r, id: r.salesman.id }));
  const chosen = people.filter(r => checked.has(r.id));
  const all = chosen.length === rows.length;
  const toggle = id => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id); else next.add(id);
    setChecked(next);
  };
  const header = ([key, label], i) => {
    const active = filters.sort?.key === key;
    const ascending = filters.sort?.dir === 'asc';
    const Arrow = !active ? ArrowDownUp : ascending ? ArrowUp : ArrowDown;
    return (
      <th key={label} scope="col" aria-sort={active ? (ascending ? 'ascending' : 'descending') : undefined}>
        {key ? <button type="button" onClick={() => filters.setSort({ key, dir: active && ascending ? 'desc' : 'asc' })}>
          {label}<Arrow size={14} aria-hidden="true" />
        </button> : label}
        {i < 2 && <ColumnGrip label={label} />}
      </th>
    );
  };
  const describe = r => ({
    name: r.salesman.name,
    fields: [
      ['Phone', r.salesman.phone || '—'], ['Commission rate', Number(r.salesman.commissionPct || 0) + '%'],
      ['Invoices', r.invoices], ['Sales (pre-GST)', money(r.sales)], ['Commission due', money(r.commission)],
    ],
  });
  return (
    <div className="books-team">
      {chosen.length > 0 && <div className="books-team-actions" role="group" aria-label="Selected salesmen">
        <strong role="status">{chosen.length} selected</strong>
        <button type="button" className="ui-btn ui-btn-secondary" aria-haspopup="dialog"
          onClick={() => { setReview(true); setPreview(chosen[0].id); }}>Review selected</button>
        <button type="button" className="ui-btn ui-btn-ghost" onClick={event => {
          event.currentTarget.closest('.books-team').querySelector('thead input')?.focus();
          setChecked(new Set());
        }}>Clear selection</button>
      </div>}
      <div className="books-team-sort">
        <select className="ui-select" aria-label="Sort salesmen" value={filters.sort ? filters.sort.key + ':' + filters.sort.dir : ''}
          onChange={event => {
            const [key, dir] = event.target.value.split(':');
            filters.setSort(key ? { key, dir } : null);
          }}>
          <option value="">Highest sales first</option>
          {columns.filter(([key]) => key).map(([key, label]) => (
            <React.Fragment key={key}>
              <option value={key + ':asc'}>{label} ↑</option>
              <option value={key + ':desc'}>{label} ↓</option>
            </React.Fragment>
          ))}
        </select>
      </div>
      <div className="lv-scroll books-team-scroll">
        <table aria-label="Sales team performance" data-no-column-resize role="table">
          <thead role="rowgroup"><tr role="row">
            <th scope="col"><label><input type="checkbox" aria-label="Select all salesmen" checked={all}
              ref={el => { if (el) el.indeterminate = !!chosen.length && !all; }}
              onChange={() => setChecked(new Set(all ? [] : people.map(r => r.id)))} /></label></th>
            {columns.map(header)}
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody role="rowgroup">
            {people.map(r => (
              <tr key={r.id} role="row" data-selected={checked.has(r.id) || undefined}>
                <td role="cell"><label><input type="checkbox" checked={checked.has(r.id)} aria-label={`Select ${r.salesman.name}`} onChange={() => toggle(r.id)} /></label></td>
                <td role="cell"><button className="books-person" type="button" aria-haspopup="dialog"
                  onClick={() => { setReview(false); setPreview(r.id); }}>{r.salesman.name}</button></td>
                <td role="cell">{r.salesman.phone || '—'}</td>
                <td role="cell" data-field="Rate">{Number(r.salesman.commissionPct || 0)}%</td>
                <td role="cell" data-field="Invoices">{r.invoices}</td>
                <td role="cell" data-field="Sales (pre-GST)">{money(r.sales)}</td>
                <td role="cell" data-field="Commission due">{money(r.commission)}</td>
                <td role="cell"><RemoveButton permission="MASTERS::Salesmen::CREATE" className="ui-icon-btn" type="button" aria-label={`Remove ${r.salesman.name}`} onClick={() => onRemove(r.salesman)}><Trash2 size={16} /></RemoveButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RecordPreviewPanel title="Salesman details" Drawer={Drawer} rows={review ? chosen : people}
        selected={preview} onSelect={setPreview} describe={describe} />
    </div>
  );
}
