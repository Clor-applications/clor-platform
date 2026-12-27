import React, { useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';
import { orgId } from '@platform/context';
import { errorWords } from '@ui/utils/errorWords';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { PageHead, Panel } from './wsKit';

const outcomes = { USED: 'Chosen for editing', DISCARDED: 'Discarded', EXPIRED: 'Expired', PENDING: 'Awaiting review' };
const time = at => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

export default function AiWorkspace() {
  const company = orgId();
  return <CompanyWorkspace key={company} company={company} />;
}

function CompanyWorkspace({ company }) {
  const [data, setData] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const path = '/orgs/' + encodeURIComponent(company) + '/ai-workspace';
  const dirty = Boolean(data?.canEdit && (enabled !== data.enabled || Number(limit) !== data.dailyLimit));
  useUnsavedChanges(dirty);

  function display(result) {
    setData(result);
    setEnabled(result.enabled);
    setLimit(String(result.dailyLimit));
  }

  useEffect(() => {
    let live = true;
    setError('');
    apiFetch(path, { skipWarehouseHeader: true })
      .then(result => { if (live && orgId() === company) display(result); })
      .catch(e => { if (live) setError(errorWords(e, 'load AI Workspace')); });
    return () => { live = false; };
  }, [company, path, refresh]);

  async function save(event) {
    event.preventDefault();
    if (!dirty || busy || company !== orgId()) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch(path, { skipWarehouseHeader: true, method: 'PUT', body: { enabled, dailyLimit: Number(limit) } });
      if (company === orgId()) {
        display(result);
        setSaved(true);
      }
    } catch (e) {
      setError(errorWords(e, 'save support draft settings'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="ws"><div className="ws-inner ws-board">
    <PageHead crumbs={['Apps']} title="AI Workspace" description="Choose how CLOR support can assist this company." />
    {error && <div role="alert">{error} {!data && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setRefresh(n => n + 1)}>Retry</button>}</div>}
    {!data && !error && <p role="status">Loading settings…</p>}
    {data && <>
      <Panel title="Support reply assistant">
        <form className="grid gap-3" onSubmit={save} onChange={() => setSaved(false)}>
          <p className="ws-card-blurb">CLOR matches the latest customer message to a reply template on its own server. It skips attachments and private notes. A support operator reviews and sends each reply.</p>
          {!data.available && <p className="ws-item-sub">CLOR has paused suggestions. Your preference will apply when the service is enabled.</p>}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} disabled={busy || !data.canEdit} onChange={e => setEnabled(e.target.checked)} />
            Allow suggestions on this company’s support tickets
          </label>
          <label className="flex flex-wrap items-center gap-2">Daily draft limit
            <input type="number" className="ui-input" style={{ width: '6rem' }} required min={1} max={50} step={1}
              value={limit} disabled={busy || !data.canEdit} onChange={e => setLimit(e.target.value)} />
          </label>
          <p className="ws-item-sub">{data.used} of {data.dailyLimit} used today · Resets at midnight IST</p>
          {data.canEdit ? <button type="submit" disabled={!dirty || busy} className="ws-btn ws-btn--primary justify-self-start">
            {busy ? 'Saving…' : 'Save settings'}
          </button> : <p className="ws-item-sub">Company profile editors can change these settings.</p>}
          {saved && <p role="status">Settings saved.</p>}
        </form>
      </Panel>
      <Panel title="Recent drafts">
        {data.recent.length ? <ul>{data.recent.map((run, index) => <li key={run.startedAt + index} className="flex justify-between gap-3 py-2">
          <time dateTime={run.startedAt}>{time(run.startedAt)} IST</time><span>{outcomes[run.status]}</span>
        </li>)}</ul> : <p className="ws-card-blurb">No drafts have been requested for this company.</p>}
      </Panel>
    </>}
  </div></div>;
}
