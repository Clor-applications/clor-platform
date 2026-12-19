import { useReviewSelection, idOf } from './useReviewSelection';
import { createPortal } from 'react-dom';
import { motion as Motion, useReducedMotion } from 'motion/react';
import React from 'react';
import DataTable from './DataTable';

export function SelectionBar({ selection, onExport, onReview }) {
  const { selected, selectedRows, focused, setSelected, setFocused } = selection;
  const reduced = useReducedMotion();
  if (!selected.size) return null;
  return createPortal(<Motion.div initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.15 }} className="ui-bulkbar ui-selection-float" role="group" aria-label="Selected records">
    <strong className="tabular-nums" role="status">{selected.size} selected</strong>
    <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" aria-pressed={focused} onClick={() => setFocused(!focused)}>{focused ? 'Show all rows' : 'Show selected'}</button>
    {onReview && <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" aria-haspopup="dialog" onClick={onReview}>Review selected</button>}
    {onExport ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => onExport(selectedRows)}>Export selected</button> : null}
    <button type="button" className="ui-link text-sm" onClick={() => setSelected(new Set())}>Clear selection</button>
  </Motion.div>, document.body);
}

export function PageCheckbox({ rows, selection }) {
  const every = rows.length > 0 && rows.every((r) => selection.selected.has(r.id));
  const partial = !every && selection.selected.size > 0;
  return <input type="checkbox" className="ui-checkbox" aria-label="Choose every row on this page" checked={every} disabled={!rows.length}
    ref={(el) => { if (el) el.indeterminate = partial; }}
    onChange={() => selection.setSelected(new Set(every ? [] : rows.map((r) => r.id)))} />;
}

export function MobilePageCheckbox({ rows, selection }) {
  if (!rows.length) return null;
  return <label className="mobile-page-select"><PageCheckbox rows={rows} selection={selection} /> Select page</label>;
}

export function RowCheckbox({ row, selection, label = row.employeeName, phoneSlot = 'act' }) {
  const checked = selection.selected.has(row.id);
  return <td className="record-checkbox" data-phone={phoneSlot} onClick={(e) => e.stopPropagation()}>
    <label><input type="checkbox" className="ui-checkbox" aria-label={`Choose ${label}`} checked={checked}
      onChange={() => {
        const next = new Set(selection.selected);
        if (checked) next.delete(row.id); else next.add(row.id);
        selection.setSelected(next);
      }} /></label>
  </td>;
}

/** Add a local shortlist to record lists without introducing bulk write permissions. */
export default function ReviewTable({ rows, rowKey = idOf, exportSelected, ...props }) {
  const selection = useReviewSelection(rows, rowKey);
  return <>
    <SelectionBar selection={selection} onExport={exportSelected} />
    <DataTable {...props} rows={selection.focused ? selection.selectedRows : rows} rowKey={rowKey}
      mobileSelectAll onPage={selection.focused ? undefined : props.onPage} selectable
      selected={selection.selected} onSelect={selection.setSelected} />
  </>;
}
