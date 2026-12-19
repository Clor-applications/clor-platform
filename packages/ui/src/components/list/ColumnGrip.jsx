import React, { useLayoutEffect, useRef, useState } from 'react';
import './columnGrip.css';

// Trade space with the next visible column. A resize must never widen the
// table or carry a desktop width over to a different responsive layout.
function measure(handle) {
  const left = handle.closest('th');
  const table = left.closest('table');
  const visible = Array.from(left.parentElement.cells).filter(cell => cell.offsetWidth);
  const right = visible[visible.indexOf(left) + 1];
  if (!right || !left.offsetWidth) return null;
  const width = left.getBoundingClientRect().width;
  const pair = width + right.getBoundingClientRect().width;
  const total = table.getBoundingClientRect().width;
  const min = Math.min(width, 124);
  const max = Math.max(width, pair - 124);
  return { left, right, width, pair, total, min, max, table, visible };
}

function adjust(info, value) {
  const { left, right, pair, min, max, total, table, visible } = info;
  if (!table.hasAttribute('data-sized')) {
    // Capture automatic widths before switching to fixed layout.
    const widths = visible.map(cell => cell.getBoundingClientRect().width / total * 100);
    visible.forEach((cell, i) => cell.style.setProperty('--list-column', widths[i] + '%'));
    table.setAttribute('data-sized', '');
  }
  const width = Math.max(min, Math.min(max, value));
  left.style.setProperty('--list-column', width / total * 100 + '%');
  right.style.setProperty('--list-column', (pair - width) / total * 100 + '%');
}

function reset(handle) {
  const table = handle.closest('table');
  table.removeAttribute('data-sized');
  for (const cell of table.tHead.rows[0].cells) cell.style.removeProperty('--list-column');
}

export default function ColumnGrip({ label }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const [range, setRange] = useState({});
  useLayoutEffect(() => {
    const handle = ref.current;
    const update = () => {
      const info = measure(handle);
      if (info) setRange({ 'aria-valuenow': Math.round(info.width), 'aria-valuemin': Math.round(info.min),
        'aria-valuemax': Math.round(info.max), 'aria-valuetext': Math.round(info.width) + ' pixels' });
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(handle.closest('th'));
    observer.observe(handle.closest('tr'));
    const next = handle.closest('th').nextElementSibling;
    if (next) observer.observe(next);
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} className="lv-grip" role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label={`Resize ${label}`} title="Drag or use arrow keys to resize. Double-click or press Enter to reset columns." {...range}
    onDoubleClick={e => reset(e.currentTarget)}
    onKeyDown={e => {
      const info = measure(e.currentTarget);
      if (!info) return;
      if (e.key === 'Enter') reset(e.currentTarget);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') adjust(info, info.width + (e.key === 'ArrowLeft' ? -12 : 12));
      else return;
      e.preventDefault();
      e.stopPropagation();
    }}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return;
      const info = measure(e.currentTarget);
      if (!info) return;
      drag.current = { info, x: e.clientX };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
        const { info, x } = drag.current;
        adjust(info, info.width + e.clientX - x);
      }
    }}
    onLostPointerCapture={() => { drag.current = null; }} />;
}
