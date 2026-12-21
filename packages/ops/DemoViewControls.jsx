import React, { useState } from 'react';
import { WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { opsSaveDemoViews } from './api';
import { errorWords } from './kit';
import { dateChoices, dateFilters, emptyList, hiddenColumns, matchesView, optionalColumns, savedFilters } from './demoView';

export function DemoViewControls({ current, preferences, apply, update, reload, summary }) {
  const [editing, setEditing] = useState(false);
  const { views = [], pinned } = preferences?.settings || {};
  const selected = views.find(item => matchesView(item, current));
  return <>
    {views.length > 0 && <select className="ui-select" aria-label="Saved views" value={selected?.id || ''}
      onChange={event => {
        const saved = views.find(item => item.id === event.target.value);
        if (saved) apply(savedFilters(saved));
      }}>
      <option value="" disabled>Saved views</option>
      {views.map(item => <option key={item.id} value={item.id}>{item.name}{pinned === item.id ? ' · Default' : ''}</option>)}
    </select>}
    <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setEditing(true)}>
      {preferences ? 'Manage view' : 'Dates and columns'}
    </button>
    {(current.view !== 'all' || current.status !== 'all' || current.source || current.hide || current.dateBy || current.page > 0) &&
      <button type="button" className="ws-link" onClick={() => apply(emptyList)}>Clear filters</button>}
    {editing && <ViewEditor current={current} preferences={preferences} apply={apply} update={update}
      close={() => setEditing(false)} selected={selected} reload={reload} summary={summary} />}
  </>;
}

function ViewEditor({ current, preferences, apply, update, close, selected, reload, summary }) {
  const [dateBy, setDateBy] = useState(current.dateBy || 'received');
  const [from, setFrom] = useState(current.from || '');
  const [to, setTo] = useState(current.to || '');
  const [hidden, setHidden] = useState(() => hiddenColumns(current.hide));
  const [name, setName] = useState(selected?.name || '');
  const [pin, setPin] = useState(Boolean(selected && selected.id === preferences?.settings.pinned));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const { views = [], pinned } = preferences?.settings || {};
  const invalid = from && to && to < from;
  const duplicate = views.some(item => item.id !== selected?.id && item.name.toLowerCase() === name.trim().toLowerCase());
  const full = views.length >= 12 && !selected;
  const settings = { status: current.status, view: current.view, source: current.source, ...dateFilters({ dateBy, from, to }), hidden };

  const same = views.find(item => item.id !== selected?.id && matchesView(item, savedFilters(settings)));

  async function persist(next, message) {
    if (busy || stale) return;
    setBusy(true);
    setError('');
    try {
      const result = await opsSaveDemoViews({ revision: preferences.revision, settings: next });
      update(result);
      apply(savedFilters(settings));
      notify.success(message);
      close();
    } catch (err) {
      setBusy(false);
      setStale(err.status === 409);
      setError(errorWords(err, 'save your demo views'));
    }
  }
  function save() {
    const item = { ...settings, name: name.trim(), id: selected?.id || crypto.randomUUID() };
    const next = selected ? views.map(v => v.id === item.id ? item : v) : [...views, item];
    persist({ views: next, pinned: pin ? item.id : pinned === item.id ? null : pinned }, 'Demo view saved.');
  }
  async function remove() {
    if (!await confirmDialog({ title: 'Remove this saved view?', message: 'Your leads and appointments will stay unchanged. The current filters will remain open.',
      confirmLabel: 'Remove view', cancelLabel: 'Keep view' })) return;
    const remaining = views.filter(item => item.id !== selected.id);
    await persist({ views: remaining, pinned: pinned === selected.id ? null : pinned }, 'Saved view removed.');
  }

  return <WsDrawer open title={preferences ? 'Manage demo view' : 'Dates and columns'} onClose={close} busy={busy}
    description={summary}
    actions={<>
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy || Boolean(invalid)}
        onClick={() => { apply(savedFilters(settings)); close(); }}>Apply once</button>
      {preferences && <button type="button" className="ws-btn ws-btn--primary" disabled={busy || stale || !name.trim() || duplicate || full || Boolean(same || invalid)}
        onClick={save}>{busy ? 'Saving…' : selected ? 'Update view' : 'Save view'}</button>}
    </>}>
    <div className="ops-demo-editor grid gap-4">
      <label className="grid gap-1">Filter dates by
        <select className="ui-select" value={dateBy} onChange={e => setDateBy(e.target.value)}>
          {Object.entries(dateChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">From<input type="date" className="ui-input" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="grid min-w-0 gap-1">Through<input type="date" className="ui-input" value={to} onChange={e => setTo(e.target.value)} /></label>
      </div>
      {invalid ? <p role="alert">Choose an end date on or after the start.</p> :
        <p className="ws-card-blurb">Includes both days in India. Leave both empty for all dates.</p>}
      <fieldset>
        <legend className="font-semibold">Show columns</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(optionalColumns).map(([key, label]) => <label key={key} className="flex min-h-10 items-center gap-2">
            <input type="checkbox" checked={!hidden.includes(key)}
              onChange={e => setHidden(e.target.checked ? hidden.filter(k => k !== key) : [...hidden, key])} />{label}
          </label>)}
        </div>
        <p className="ws-card-blurb">Contact, company, next dates and status always stay visible.</p>
      </fieldset>
      {preferences && <>
        <label className="grid gap-1">View name
          <input className="ui-input" value={name} placeholder="My overdue calls" maxLength={48} onChange={e => setName(e.target.value)} />
        </label>
        <p className="ws-card-blurb">Only you can use this view in your current role. Save filters and columns here. Leave out client details.</p>
        {same && <p role="alert">These filters and columns are already saved as “{same.name}”.</p>}
        {duplicate && <p role="alert">Choose a different name. This name is already in use.</p>}
        {full && <p role="alert">You have 12 saved views. Remove one to make room.</p>}
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={pin} onChange={e => setPin(e.target.checked)} />Open this view by default</label>
        {selected && <button type="button" className="ws-link justify-self-start" disabled={busy || stale} onClick={remove}>Remove saved view</button>}
        {error && <p role="alert">{error}</p>}
        {stale && <button type="button" className="ws-btn ws-btn--quiet" onClick={reload}>Reload saved views</button>}
      </>}
    </div>
  </WsDrawer>;
}
