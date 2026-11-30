import React, { useCallback, useEffect, useState } from 'react';
import { Download, Undo2 } from '@ui/components/ui/lineIcons';
import { Button } from '@ui/components/ui/Primitives';
import { notify } from '@ui/components/ui/notify';
import { dayTimeText, errorWords } from '@ui/utils/errorWords';
import { apiFetch } from '@platform/http';
import { orgId as platformOrgId } from '@platform/context';
import { LoadError, Loading, PageHead } from './wsKit';
import './workspace.css';

const base = () => `/orgs/${encodeURIComponent(String(platformOrgId() || ''))}`;
const DAY = 24 * 60 * 60 * 1000;
const inIndia = (date) => `${dayTimeText(date)} IST`;

export default function CloseCompanyPage({ companyName = '' }) {
  const [state, setState] = useState(null);
  const [readError, setReadError] = useState('');
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState('');
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [withheld, setWithheld] = useState([]);
  const [now, setNow] = useState(0);

  const load = useCallback(() => (
    apiFetch(`${base()}/closure`)
      .then((result) => {
        setState(result);
        setReadError('');
        setNow(Date.now());
      })
      .catch((error) => setReadError(errorWords(error, 'load the closure details')))
  ), []);

  useEffect(() => {
    load();
  }, [load]);

  const closure = state?.closure;
  const scheduled = closure?.status === 'SCHEDULED';
  const exportedAt = state?.lastFullExportAt;
  const exportExpires = exportedAt ? Date.parse(exportedAt) + DAY : 0;
  const deleteAfter = scheduled ? Date.parse(closure.deleteAfter) : 0;
  const exportFresh = exportExpires > now;
  const canCancel = scheduled && !closure.lastPurgeAt && deleteAfter > now;
  const name = state?.orgName || closure?.orgName || companyName;
  const canClose = state?.canClose ?? state?.isOwner ?? false;
  const nameMatches = Boolean(name) && typed.trim().toLowerCase() === name.trim().toLowerCase();
  const maySubmit = canClose && !readError && !busy && exportFresh && nameMatches;

  useEffect(() => {
    const deadlines = [exportExpires, deleteAfter].filter((deadline) => deadline > now);
    if (!deadlines.length) return undefined;
    const delay = Math.min(Math.max(0, Math.min(...deadlines) - Date.now()), DAY);
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [deleteAfter, exportExpires, now]);

  async function refresh() {
    if (busy) return;
    setBusy('refresh');
    await load();
    setBusy('');
  }

  async function exportAll() {
    if (busy || readError || !canClose) return;
    setBusy('export');
    setActionError(null);
    try {
      const payload = await apiFetch(`${base()}/export?scope=all`, { skipWarehouseHeader: true });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${String(name || 'company').replace(/[\\/:*?"<>|]+/g, '-')}-all-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const omitted = Array.isArray(payload?.export?.withheld) ? payload.export.withheld : [];
      setWithheld(omitted);
      if (!omitted.length) notify.success('Full export downloaded. Keep it somewhere safe.');
      await load();
    } catch (error) {
      setActionError({ action: 'export', message: errorWords(error, 'download the export') });
    } finally {
      setBusy('');
    }
  }

  async function ask() {
    if (!maySubmit || Date.now() >= exportExpires) return;
    setBusy('close');
    setActionError(null);
    try {
      const result = await apiFetch(`${base()}/closure`, { method: 'POST', body: { confirmName: typed, reason: reason || null } });
      setTyped('');
      setReason('');
      if (result?.closure) {
        setState((previous) => ({ ...previous, closure: result.closure }));
        setNow(Date.now());
      } else await load();
      notify.success('Closure scheduled. You can cancel it before the date shown.');
    } catch (error) {
      setActionError({ action: 'close', message: errorWords(error, 'schedule the closure') });
    } finally {
      setBusy('');
    }
  }

  async function cancel() {
    if (busy || readError || !canClose || !canCancel || Date.now() >= deleteAfter) return;
    setBusy('cancel');
    setActionError(null);
    try {
      const result = await apiFetch(`${base()}/closure`, { method: 'DELETE' });
      if (result?.closure) setState((previous) => ({ ...previous, closure: result.closure }));
      else await load();
      notify.success('Closure cancelled. The company will stay open.');
    } catch (error) {
      setActionError({ action: 'cancel', message: errorWords(error, 'cancel the closure') });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="ws ws-data-closing-page">
      <div className="ws-inner">
        <PageHead crumbs={['Settings', 'Data & closing']} title="Data & closing" />

        <div className="ws-data-stack ws-closure-stack">
          {readError && busy !== 'refresh' ? <LoadError onRetry={refresh}>{readError}</LoadError> : null}
          {state && busy === 'refresh' ? <p role="status" className="ws-data-note">Checking closure details…</p> : null}
          {!state ? (
            (!readError || busy === 'refresh') && <Loading shape="card" label="Loading the closure details…" />
          ) : (
            <>
              <p className="ws-data-intro">Company <strong>{name || 'This company'}</strong></p>
              {!canClose && !scheduled ? (
                <section className="ws-data-card" aria-labelledby="ws-closure-access">
                  <h2 id="ws-closure-access" className="ws-h2">Company administrator required</h2>
                  <p>Only an administrator of this company can request or cancel a closure.</p>
                </section>
              ) : scheduled ? (
                <section className="ws-data-card ws-closure-danger" aria-labelledby="ws-closure-scheduled">
                  <h2 id="ws-closure-scheduled" className="ws-h2">Closure scheduled</h2>
                  <dl className="ws-data-facts">
                    <div><dt>Requested</dt><dd>{inIndia(closure.requestedAt)}</dd></div>
                    <div><dt>Deletion can begin</dt><dd>{inIndia(closure.deleteAfter)}</dd></div>
                  </dl>
                  <p>Once deletion starts, the company’s records cannot be recovered.</p>
                  {!canClose ? <p>Only an administrator of this company can request or cancel a closure.</p> : null}
                  {canClose && canCancel ? (
                    <div className="ws-closure-actions">
                      <Button plain className="ws-btn ws-btn--quiet" icon={Undo2} onClick={cancel} loading={busy === 'cancel'} disabled={Boolean(readError)}>
                        {busy === 'cancel' ? 'Cancelling…' : 'Cancel the closure'}
                      </Button>
                      <p className="ws-data-note">You can cancel before deletion can begin.</p>
                    </div>
                  ) : null}
                  {actionError?.action === 'cancel' ? <LoadError>{actionError.message}</LoadError> : null}
                </section>
              ) : (
                <>
                  <section className="ws-data-card" aria-labelledby="ws-closure-export">
                    <div className="ws-data-card-lead">
                      <div>
                        <h2 id="ws-closure-export" className="ws-h2">Download a full export</h2>
                        <p>You need a full export from the past 24 hours to close this company. Keep the JSON file for your records.</p>
                      </div>
                      <Button plain className="ws-btn ws-btn--primary" icon={Download} onClick={exportAll} loading={busy === 'export'} disabled={Boolean(readError) || Boolean(busy && busy !== 'export')}>
                        {busy === 'export' ? 'Preparing…' : 'Download full export'}
                      </Button>
                    </div>
                    <p className="ws-closure-export-status" role="status">
                      {exportFresh ? <span className="ws-state" data-tone="ok">Ready to use</span> : null}
                      <span>{exportedAt ? `Last full export on ${inIndia(exportedAt)}` : 'No full export yet.'}</span>
                    </p>
                    {withheld.length ? (
                      <div className="ws-data-result ws-data-partial" role="status">
                        <p>This file leaves out records and does not count as a full export.</p>
                        <ul className="ws-data-exclusions">
                          {withheld.map(({ domain, reason: why }) => (
                            <li key={domain}><strong className="capitalize">{domain}</strong> · {why}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {actionError?.action === 'export' ? <LoadError onRetry={exportAll}>{actionError.message}</LoadError> : null}
                  </section>

                  <section className="ws-data-card ws-closure-danger" aria-labelledby="ws-closure-ask">
                    <h2 id="ws-closure-ask" className="ws-h2">Ask to close</h2>
                    <p>You can cancel during the {state.noticeDays}-day notice period. After it ends, CLOR can permanently delete this company’s records across all apps.</p>
                    <p className="ws-data-note">You’ll need a fresh code from your authenticator app to confirm.</p>
                    <div className="ws-closure-fields">
                      <label>
                        <span>Type {name} to confirm</span>
                        <input className="ui-input" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} />
                      </label>
                      <label>
                        <span>Why are you closing? <span className="ws-data-note">(optional)</span></span>
                        <input className="ui-input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
                      </label>
                    </div>
                    <div className="ws-closure-actions">
                      <Button
                        plain
                        className="ws-btn ws-btn--danger-quiet"
                        loading={busy === 'close'}
                        disabled={!maySubmit && busy !== 'close'}
                        data-write
                        onClick={ask}
                      >
                        {`Close company after ${state.noticeDays} days`}
                      </Button>
                      {!exportFresh ? <p className="ws-data-note">Download the full export first.</p> : null}
                    </div>
                    {actionError?.action === 'close' ? <LoadError>{actionError.message}</LoadError> : null}
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
