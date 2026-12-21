import React, { useState } from 'react';
import { activityColumns, activityUrl, activityView } from './activityReport';

export default function ActivityOptions({ filters, span, columns, setColumns, report, storageKey, pinned, setPinned, disabled }) {
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const view = activityView(report.orgId, filters, span, columns);
  const personal = Boolean(filters.q || filters.userId);
  function pin(save) {
    try {
      if (save) localStorage.setItem(storageKey + '.report', JSON.stringify(view));
      else localStorage.removeItem(storageKey + '.report');
      setPinned(save);
      setMessage(save ? 'Default saved on this device for this company and sign-in.' : 'Default removed.');
    } catch { setMessage('Check the browser storage settings and try again.'); }
  }
  async function copy() {
    const url = activityUrl(view);
    try {
      await navigator.clipboard.writeText(url);
      setMessage('Link copied. Share privately with authorised colleagues. Opening it checks current access.');
      setLink('');
    } catch {
      setLink(url);
      setMessage('Select the link below to copy it manually.');
    }
  }
  return <details className="ws-report-options">
    <summary>Saved view and CSV columns{pinned ? ' · Default saved' : ''}</summary>
    <p>Save these filters as your starting view. Rolling dates update daily. Copy a link for one branch to open the same filters with current data. A link never grants access.</p>
    {personal && <p>Clear the search and person filters before saving or sharing.</p>}
    {report.canExport && <fieldset disabled={disabled}>
      <legend>Export columns · Action is always included</legend>
      {activityColumns.map(c => <label key={c.key}>
        <input type="checkbox" checked={columns.includes(c.key)} disabled={c.key === 'action'}
          onChange={e => { setMessage(''); setLink(''); setColumns(e.target.checked ? [...columns, c.key] : columns.filter(k => k !== c.key)); }} />
        {c.label}
      </label>)}
    </fieldset>}
    <div className="ws-report-buttons">
      {storageKey && <button className="ws-btn" disabled={personal || disabled} onClick={() => pin(true)}>{pinned ? 'Update default' : 'Save as default'}</button>}
      {pinned && <button className="ws-btn ws-btn--quiet" onClick={() => pin(false)}>Remove default</button>}
      <button className="ws-btn ws-btn--quiet" disabled={!filters.branchId || personal || disabled} onClick={copy}>Copy branch link</button>
    </div>
    {message && <p role="status">{message}</p>}
    {link && <input className="ui-input" readOnly aria-label="Branch report link" onFocus={e => e.target.select()} value={link} />}
  </details>;
}
