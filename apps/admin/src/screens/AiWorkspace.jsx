import React, { useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';
import { orgId } from '@platform/context';
import { errorWords } from '@ui/utils/errorWords';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { Meter, PageHead, Panel, StatusPill } from './wsKit';

const outcomes = { USED: 'Chosen for editing', DISCARDED: 'Discarded', EXPIRED: 'Expired', PENDING: 'Awaiting review' };
const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const time = at => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const pageSize = 10;

function DraftHistory({ recent, asOf }) {
  const [status, setStatus] = useState('');
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(0);
  const start = new Date(Date.parse(asOf) + 330 * 60000 - (days - 1) * 86400000).toISOString().slice(0, 10);
  const period = recent.filter(r => r.date >= start);
  const rows = status ? period.filter(r => r.status === status) : period;
  const offset = page * pageSize;

  return <Panel title="Draft history">
    <div className="flex flex-wrap items-center gap-2">
      <select className="ui-input w-auto" aria-label="History period" value={days}
        onChange={e => { setDays(Number(e.target.value)); setPage(0); }}>
        <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
      </select>
      <select className="ui-input w-auto" aria-label="Draft outcome" value={status}
        onChange={e => { setStatus(e.target.value); setPage(0); }}>
        <option value="">All outcomes</option>
        {Object.entries(outcomes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </div>
    <p className="ws-item-sub">By creation date in IST. A draft chosen for editing may still be changed or left unsent.</p>
    {rows.length ? <>
      <ul className="ws-list">
        {rows.slice(offset, offset + pageSize).map((run, i) => <li key={run.startedAt + i} className="ws-item flex-wrap justify-between">
          <div>
            <time dateTime={run.startedAt}>{time(run.startedAt)}</time>
            {run.decidedAt && <div className="ws-item-sub">Reviewed {time(run.decidedAt)}</div>}
          </div>
          <StatusPill tone={run.status === 'USED' ? 'ok' : run.status === 'PENDING' ? 'warn' : 'neutral'}>{outcomes[run.status]}</StatusPill>
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <span className="ws-item-sub mr-auto" aria-live="polite">{offset + 1}–{Math.min(rows.length, offset + pageSize)} of {rows.length} drafts</span>
        {rows.length > pageSize && <>
          <button type="button" className={quiet} disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className={quiet} disabled={offset + pageSize >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
        </>}
      </div>
    </> : <p className="ws-card-blurb">{recent.length ? 'No drafts match these filters.' : 'No drafts in the last 30 days.'}</p>}
  </Panel>;
}

function SettingsHistory({ changes }) {
  return <Panel title="Settings history">
    {changes.length ? <>
      <p className="ws-item-sub">Up to 10 recent changes · IST</p>
      <ul className="ws-list">
        {changes.map(change => <li key={change.at} className="ws-item flex-wrap justify-between">
          <div>
            <strong>{change.byMe ? 'You' : 'Another editor'}</strong> · <time dateTime={change.at}>{time(change.at)}</time>
            <div className="ws-item-sub">{change.dailyLimit} per day · {change.ticketDailyLimit == null ? 'No extra ticket limit' : change.ticketDailyLimit + ' per ticket per day'}</div>
          </div>
          <StatusPill tone={change.enabled ? 'ok' : 'neutral'}>{change.enabled ? 'Allowed' : 'Off'}</StatusPill>
        </li>)}
      </ul>
    </> : <p className="ws-card-blurb">No settings changes recorded.</p>}
  </Panel>;
}

export default function AiWorkspace() {
  const company = orgId();
  return <CompanyWorkspace key={company} company={company} />;
}

function CompanyWorkspace({ company }) {
  const [data, setData] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [limit, setLimit] = useState('');
  const [ticket, setTicket] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const path = '/orgs/' + encodeURIComponent(company) + '/ai-workspace';
  const ticketDailyLimit = ticket === '' ? null : Number(ticket);
  const dirty = Boolean(data?.canEdit && (enabled !== data.enabled || Number(limit) !== data.dailyLimit ||
    ticketDailyLimit !== data.ticketDailyLimit));
  const invalid = ticketDailyLimit !== null && ticketDailyLimit > Number(limit);
  useUnsavedChanges(dirty);

  function display(result) {
    if (!result?.asOf || !Array.isArray(result.changes)) {
      setError('The server needs the latest AI Workspace update. Retry after the update.');
      setData(null);
      return;
    }
    setData(result);
    setEnabled(result.enabled);
    setLimit(String(result.dailyLimit));
    setTicket(String(result.ticketDailyLimit ?? ''));
  }

  function reload() {
    setSaved(false);
    setConflict(false);
    setError('');
    setData(null);
    setRefresh(n => n + 1);
  }

  useEffect(() => {
    let live = true;
    apiFetch(path, { skipWarehouseHeader: true })
      .then(result => { if (live && orgId() === company) display(result); })
      .catch(e => { if (live) setError(errorWords(e, 'load AI Workspace')); });
    return () => { live = false; };
  }, [company, path, refresh]);

  async function save(event) {
    event.preventDefault();
    if (!dirty || busy || invalid || conflict || company !== orgId()) return;
    setBusy(true);
    setError('');
    try {
      const body = { enabled, dailyLimit: Number(limit), ticketDailyLimit, revision: data.revision };
      const result = await apiFetch(path, { skipWarehouseHeader: true, method: 'PUT', body });
      if (company === orgId()) {
        display(result);
        setSaved(true);
      }
    } catch (e) {
      if (e?.status === 409) setConflict(true);
      else {
        if (e?.status === 403) setData(null);
        setError(errorWords(e, 'save support draft settings'));
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="ws"><div className="ws-inner ws-board">
    <PageHead crumbs={['Apps']} title="AI Workspace" description="Manage support reply suggestions for this company." />
    {error && <div role="alert">{error} {!data && <button type="button" className={quiet} onClick={reload}>Retry</button>}</div>}
    {!data && !error && <p role="status">Loading settings…</p>}
    {data && <>
      <Panel title="Support reply assistant" action={<StatusPill tone={!data.enabled ? 'neutral' : data.available ? 'ok' : 'warn'}>
        {!data.enabled ? 'Off' : data.available ? 'On' : 'Paused by CLOR'}
      </StatusPill>}>
        <p className="ws-card-blurb">CLOR matches the latest customer message to a template on its own server. It skips attachments and private notes. A support operator reviews each suggestion before sending a reply.</p>
        {!data.available && <p className="ws-item-sub">CLOR has paused suggestions. Your preference will apply when the service resumes.</p>}
        <form className="grid gap-3" onSubmit={save} onChange={() => setSaved(false)}>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} disabled={busy || conflict || !data.canEdit} onChange={e => setEnabled(e.target.checked)} />
            Allow suggestions on this company’s support tickets
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">Daily draft limit
              <input type="number" className="ui-input" required min={1} max={50} step={1}
                value={limit} disabled={busy || conflict || !data.canEdit} onChange={e => setLimit(e.target.value)} />
            </label>
            <label className="grid gap-1">Daily limit per ticket (optional)
              <input type="number" className="ui-input" min={1} max={Number(limit) || 50} step={1} placeholder="Company limit only"
                value={ticket} disabled={busy || conflict || !data.canEdit} onChange={e => setTicket(e.target.value)} />
            </label>
          </div>
          <p className="ws-item-sub">Choose 1–50 drafts per day across all tickets. Leave the ticket limit blank to share the full allowance.</p>
          {invalid && <p role="alert" className="ws-notice">The ticket limit cannot exceed the daily draft limit.</p>}
          {conflict ? <div className="ws-notice" role="alert">Settings changed since you opened this page. Your edits were not saved.{' '}
            <button type="button" className={quiet} onClick={reload}>Discard edits and reload</button>
          </div> : data.canEdit ? <>
            {dirty && <p className="ws-item-sub">Saving will invalidate pending drafts. Today’s usage stays the same.</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={!dirty || busy || invalid} className="ws-btn ws-btn--primary">{busy ? 'Saving…' : 'Save settings'}</button>
              {dirty && <button type="button" className={quiet} disabled={busy} onClick={() => { display(data); setError(''); }}>Cancel</button>}
            </div>
          </> : <p className="ws-item-sub">You have view access. A company-wide AI Workspace editor can change these settings.</p>}
          {saved && <p role="status">Settings saved.</p>}
        </form>
      </Panel>
      <Panel title="Today’s usage" action={<button type="button" className={quiet} disabled={busy || dirty} onClick={reload}>Refresh</button>}>
        {data.used < data.dailyLimit ? <Meter label="Company drafts" used={data.used} limit={data.dailyLimit} />
          : <strong>Daily limit reached · {data.used} used against a limit of {data.dailyLimit}</strong>}
        <p className="ws-card-blurb">{Math.max(0, data.dailyLimit - data.used)} remaining · Resets at midnight IST</p>
        <p className="ws-item-sub">Updated {time(data.asOf)} IST. Discarded and expired drafts count towards the limit.</p>
      </Panel>
      <div className="grid gap-4 items-start lg:grid-cols-2">
        <DraftHistory key={data.asOf} recent={data.recent} asOf={data.asOf} />
        <SettingsHistory changes={data.changes} />
      </div>
    </>}
  </div></div>;
}
