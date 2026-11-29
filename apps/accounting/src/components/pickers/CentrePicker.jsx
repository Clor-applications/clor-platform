import React, { useRef, useState } from 'react';
import Popover from '@ui/components/ui/Popover';

export default function CentrePicker({ centres = [], value = '', onChange, ariaLabel = 'Centre', placeholder = 'Type or select', emptyLabel = 'Unallocated', disabled = false, required = false, showInactive = false, compact = false, id }) {
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const options = centres.filter((centre) => showInactive || centre.isActive || centre.id === value);
  const selected = options.find((centre) => centre.id === value);
  const matches = options.filter((centre) => centre.name.toLowerCase().includes(query.trim().toLowerCase()));
  const choose = (id) => { onChange(id); setOpen(false); setQuery(''); setActive(0); };

  return <>
    <input
      id={id}
      ref={inputRef}
      type="text"
      role="combobox"
      aria-label={ariaLabel}
      aria-autocomplete="list"
      aria-expanded={open}
      aria-haspopup="listbox"
      disabled={disabled}
      required={required}
      className={`ui-input w-full min-w-0 ${compact ? 'ui-ctl-compact' : ''}`}
      placeholder={placeholder}
      value={open ? query : selected?.name || ''}
      onClick={() => { if (!disabled && !open) { setQuery(''); setActive(0); setOpen(true); } }}
      onChange={(event) => {
        const text = event.target.value;
        const exact = options.find((centre) => centre.name.toLowerCase() === text.trim().toLowerCase());
        if (exact && text.trim()) { choose(exact.id); return; }
        setQuery(text); setActive(text.trim() ? 1 : 0); setOpen(true);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { setOpen(false); setQuery(''); return; }
        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, matches.length)); }
        if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
        if (event.key === 'Enter' && open) { event.preventDefault(); if (active === 0) choose(''); else if (matches[active - 1]) choose(matches[active - 1].id); }
      }}
    />
    {open && <Popover anchorRef={inputRef} onClose={() => { setOpen(false); setQuery(''); }} autoFocus={false} minWidth={220}>
      <div role="listbox" aria-label={ariaLabel} className="max-h-56 overflow-y-auto p-1">
        <button type="button" role="option" aria-selected={!value} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(0)} onClick={() => choose('')} className="w-full rounded-md px-3 py-2 text-left text-sm ui-hover-sunken" style={active === 0 ? { backgroundColor: 'rgb(var(--brand))', color: 'rgb(var(--on-brand))' } : undefined}>{emptyLabel}</button>
        {matches.map((centre, index) => <button key={centre.id} type="button" role="option" aria-selected={centre.id === value} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index + 1)} onClick={() => choose(centre.id)} className="w-full rounded-md px-3 py-2 text-left text-sm ui-hover-sunken" style={active === index + 1 ? { backgroundColor: 'rgb(var(--brand))', color: 'rgb(var(--on-brand))' } : undefined}>{centre.name}</button>)}
        {!matches.length && <div className="px-3 py-2 text-sm ui-muted">No matching centres</div>}
      </div>
    </Popover>}
  </>;
}
