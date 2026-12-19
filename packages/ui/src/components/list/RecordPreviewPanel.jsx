import React, { useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from '@ui/components/ui/lineIcons';
import './record-preview.css';

export function RecordFacts({ name, fields }) {
  return (
    <section className="ui-record-facts">
      <h2 className="ui-t-sec">{name}</h2>
      <dl>
        {fields.map(([label, value]) => value == null || value === '' ? null : (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}

/** Navigate only the current page, in its displayed order. Do not keep a copy of a record after it disappears. */
export function RecordPreviewPanel({ Drawer, title, rows, selected, onSelect, describe }) {
  const top = useRef(null);
  const pager = useRef(null);
  const returnToPager = useRef(false);
  const index = selected == null ? -1 : rows.findIndex(row => row.id === selected);
  useLayoutEffect(() => {
    if (top.current) top.current.parentElement.scrollTop = 0;
    if (returnToPager.current) {
      pager.current?.querySelector('button:enabled')?.focus({ preventScroll: true });
      returnToPager.current = false;
    }
  }, [selected]);
  if (index < 0) return null;
  const move = step => {
    const next = index + step;
    if (!rows[next]) return;
    // A disabled button drops focus. At either end keep the return trip in reach.
    returnToPager.current = pager.current?.contains(document.activeElement) && (next === 0 || next === rows.length - 1);
    onSelect(rows[next].id);
  };
  const navigate = event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
      event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  };
  const { name, fields } = describe(rows[index]);
  return (
    <Drawer open title={title} onKeyDown={navigate} onClose={() => onSelect(null)} widthClass="ui-record-panel ui-drawer-sheet"
      footer={rows.length > 1 && (
        <nav ref={pager} className="ui-record-pager" aria-label="Records on this page">
          <span role="status" aria-atomic="true"><span className="sr-only">{name}. </span>{index + 1} of {rows.length}</span>
          <button type="button" className="ui-btn ui-btn-secondary" aria-label="Previous record" aria-keyshortcuts="ArrowLeft" title="Previous record (←)" disabled={index === 0}
            onClick={() => move(-1)}><ChevronLeft size={16} aria-hidden="true" /> Previous</button>
          <button type="button" className="ui-btn ui-btn-secondary" aria-label="Next record" aria-keyshortcuts="ArrowRight" title="Next record (→)" disabled={index === rows.length - 1}
            onClick={() => move(1)}>Next <ChevronRight size={16} aria-hidden="true" /></button>
        </nav>
      )}>
      <div ref={top}><RecordFacts name={name} fields={fields} /></div>
    </Drawer>
  );
}
