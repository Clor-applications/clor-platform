import React, { useId, useRef, useState } from 'react';

import { Bookmark, Check, ChevronDown, Plus, RotateCcw, X } from '../ui/lineIcons';
import Popover from '../ui/Popover';
import './listViews.css';

// Only the listed choices can travel between visits. Never store the search,
// account restriction, current page, record IDs or arbitrary query parameters.
export default function ListViews({ scope, ...props }) {
  return <ViewMenu key={scope} scope={scope} storageKey={`clor.list-views.v1.${scope}`} {...props} />;
}

function read(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (Array.isArray(saved)) return saved.slice(0, 12);
  } catch { /* Storage can be disabled in a private window. */ }
  return [];
}

function ViewMenu({ scope, storageKey, fields, value, onApply, controls, help = 'Saved in this tab. Search stays separate.' }) {
  const trigger = useRef(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(() => read(storageKey));
  const [error, setError] = useState(false);
  const entries = Object.entries(fields);
  // The first choice in each field is its default. Derive labels from the
  // current screen, so retired options and unknown keys cannot be applied.
  const describe = (item) => {
    const choices = entries.map(([field, options]) => options.find(([key]) => key === item?.[field]));
    if (!choices.every(Boolean)) return null;
    const settings = Object.fromEntries(entries.map(([field], i) => [field, choices[i][0]]));
    const changed = choices.filter((choice, i) => choice !== entries[i][1][0]);
    return { settings, id: JSON.stringify(settings), label: changed.length ? changed.map(([, text]) => text).join(' · ') : 'Default view' };
  };
  const current = describe(value);
  const views = saved.map(describe).filter(Boolean);
  const active = views.some(v => v.id === current?.id);
  const change = (next) => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      setError(false);
      return true;
    } catch {
      setError(true);
      return false;
    }
  };
  const apply = (settings) => { onApply(settings); setOpen(false); };
  return (
    <>
      <button ref={trigger} type="button" data-view-scope={scope} className="ui-btn ui-btn-secondary lv-trigger" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <Bookmark size={16} fill={active ? 'currentColor' : 'none'} aria-hidden="true" /> Views
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && <Popover anchorRef={trigger} align="end" minWidth={300} maxWidth={320} labelledBy={title} onClose={() => setOpen(false)}>
        <div className="lv-menu">
          <strong id={title}>Saved views</strong>
          <p>{help}</p>
          {controls}
          {views.map(v => (
            <div className="lv-row" key={v.id}>
              <button type="button" aria-pressed={v.id === current?.id} onClick={() => apply(v.settings)}>
                {v.id === current?.id && <Check size={16} aria-hidden="true" />}{v.label}
              </button>
              <button type="button" aria-label={`Remove ${v.label}`} onClick={e => {
                e.currentTarget.closest('.ui-popover')?.focus({ preventScroll: true });
                change(views.filter(other => other.id !== v.id).map(other => other.settings));
              }}><X size={16} aria-hidden="true" /></button>
            </div>
          ))}
          <div className="lv-actions">
            <button type="button" disabled={!current || active || views.length >= 12}
              onClick={() => { if (change([...views.map(v => v.settings), current.settings])) setOpen(false); }}>
              <Plus size={16} aria-hidden="true" />
              <span>{active ? 'Current view saved' : 'Save current view'}<small>{current?.label}</small></span>
            </button>
            <button type="button" onClick={() => apply(Object.fromEntries(entries.map(([key, options]) => [key, options[0][0]])))}>
              <RotateCcw size={16} aria-hidden="true" /> Reset view
            </button>
          </div>
          {views.length >= 12 && <p>Remove a view to save another.</p>}
          {error && <p role="alert">Couldn’t update views. Check browser storage.</p>}
        </div>
      </Popover>}
    </>
  );
}
