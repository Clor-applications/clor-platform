import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Pencil, Plus, RotateCw, Send, Trash2, XCircle } from '@ui/components/ui/lineIcons';

import { cancelClientStart, deleteSetup, listClientStarts, listSetups, renameSetup, resendClientStart, saveSetup, startClient } from '@platform/admin/setups';
import AreaChecklist from '@ui/components/ui/AreaChecklist';
import { CountLine } from '@ui/components/ui/CountLine';
import { confirmDialog } from '@ui/components/ui/notify';
import { errorWords } from '@ui/utils/errorWords';
import { LoadError, Loading, PageHead, WsDrawer, askDiscard } from './wsKit';
import './workspace.css';
import './company-setups.css';

/**
 * Admin center → Company setups (start-from-setup plan, U5 and U6).
 *
 * A firm saves a company it works in as a named setup (roles, lists, leave,
 * pay rules; never records), then starts a client company from it: the client
 * gets an email, proves it, and owns the new company; the firm works in it
 * through outside access. Until the client proves the email there is no
 * company, so the list says "Waiting for the client".
 *
 * Owners and administrators of the account only: the rail hides the page from
 * everyone else, and the server refuses them besides.
 */

const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const START_STATUS = {
  waiting: 'Waiting for the client',
  expired: 'Link expired',
  setting_up: 'Being set up',
  done: 'Taken over',
  failed: 'Setup incomplete. Contact Support before starting again.',
};

function deliveryText(c) {
  if (c?.blocked) return 'Check the original sender and saved setup. The client cannot accept this link. Ask Support for help before starting again.';
  if (c?.status === 'expired') return 'The old link no longer works. Confirm the address before replacing it.';
  if (c?.delivery === 'waiting') return 'Email waiting. CLOR will try to deliver it. Check again before contacting the client.';
  if (c?.delivery === 'stopped') return 'Email stopped. Confirm the address and check with Support before replacing the link.';
  if (c?.delivery === 'sent') return 'The email service accepted the message. Ask the client to check their inbox and spam.';
  return 'Email status unknown. Check with Support before sending another link.';
}

function useSaveForm({ open, companies, areas, onSaved, onClose }) {
  const [orgId, setOrgId] = useState(companies[0]?.id || '');
  const [name, setName] = useState('');
  const [ticked, setTicked] = useState(() => areas.map((a) => a.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = Boolean(name.trim());
  const rule = !orgId ? 'Pick the company to save.' : !name.trim() ? 'Give the setup a name.' : !ticked.length ? 'Pick at least one area.' : '';
  useEffect(() => {
    if (!open) return;
    setOrgId(companies[0]?.id || '');
    setName('');
    setTicked(areas.map((a) => a.key));
    setError('');
    /* Only on opening: the company list is a new array on every render of the shell. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const toggle = (k) => setTicked((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const submit = async (e) => {
    e.preventDefault();
    if (rule || busy) return;
    setBusy(true);
    setError('');
    try {
      await saveSetup({ orgId, name: name.trim(), areas: ticked });
      onSaved(`Saved “${name.trim()}”.`);
    } catch (err) {
      setError(errorWords(err, 'save the setup'));
    } finally {
      setBusy(false);
    }
  };
  return {
    dirty: dirty && !busy,
    busy,
    actions: (
      <>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await askDiscard(dirty)) onClose(); }}>Cancel</button>
        <button type="submit" form="ws-setup-save" className="ws-btn ws-btn--primary" disabled={Boolean(rule) || busy}>{busy ? 'Saving…' : 'Save setup'}</button>
      </>
    ),
    body: (
      <form id="ws-setup-save" className="grid gap-5" onSubmit={submit}>
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}
        <div className="grid">
          <label htmlFor="ws-setup-company" className="text-sm">Company to copy from</label>
          <select id="ws-setup-company" className="ui-select" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <span className="ui-caption">Any company you work in, yours or a client’s. Later changes there do not change the setup.</span>
        </div>
        <label className="grid">
          <span>Setup name</span>
          <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Retail standard" maxLength={80} />
        </label>
        <div className="grid gap-2">
          <span className="text-sm font-semibold">What to save</span>
          <AreaChecklist areas={areas} ticked={ticked} onToggle={toggle} legend="Setup areas to save" idPrefix="save-area" />
        </div>
        {rule ? <p className="ui-caption">{rule}</p> : null}
      </form>
    ),
  };
}

function useRenameForm({ open, setup, onSaved, onClose }) {
  const [name, setName] = useState(setup?.name || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = name.trim() !== (setup?.name || '');
  useEffect(() => {
    if (!open) return;
    setName(setup?.name || '');
    setError('');
  }, [open, setup]);
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await renameSetup(setup.id, name.trim());
      onSaved(`Renamed to “${name.trim()}”.`);
    } catch (err) {
      setError(errorWords(err, 'rename the setup'));
    } finally {
      setBusy(false);
    }
  };
  return {
    dirty: dirty && !busy,
    busy,
    actions: (
      <>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await askDiscard(dirty)) onClose(); }}>Cancel</button>
        <button type="submit" form="ws-setup-rename" className="ws-btn ws-btn--primary" disabled={!name.trim() || !dirty || busy}>{busy ? 'Saving…' : 'Rename'}</button>
      </>
    ),
    body: (
      <form id="ws-setup-rename" className="grid gap-5" onSubmit={submit}>
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}
        <label className="grid">
          <span>Setup name</span>
          <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
      </form>
    ),
  };
}

function useStartForm({ open, setup, areas, onStarted, onClose }) {
  const offered = useMemo(() => areas.filter((a) => (setup?.areas || []).includes(a.key)), [areas, setup]);
  const [companyName, setCompanyName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [ticked, setTicked] = useState(() => offered.map((a) => a.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setCompanyName('');
    setClientEmail('');
    setTicked(offered.map((a) => a.key));
    setError('');
  }, [open, offered]);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim());
  const dirty = Boolean(companyName.trim() || clientEmail.trim());
  const rule = companyName.trim().length < 2 ? 'Give the client’s company name.' : !emailOk ? 'Give the client’s email address.' : !ticked.length ? 'Pick at least one area.' : '';
  const toggle = (k) => setTicked((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const submit = async (e) => {
    e.preventDefault();
    if (rule || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await startClient(setup.id, { companyName: companyName.trim(), clientEmail: clientEmail.trim(), areas: ticked });
      onStarted(`Invitation saved for ${companyName.trim()}. ${deliveryText(result?.start)}`);
    } catch (err) {
      if (err?.code === 'START_WAITING' || !err?.status || err.status >= 500) {
        onStarted('Check the latest invitation in Client companies before starting again. Refreshing sends nothing.');
      } else setError(errorWords(err, 'start the client'));
    } finally {
      setBusy(false);
    }
  };
  return {
    dirty: dirty && !busy,
    busy,
    actions: (
      <>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await askDiscard(dirty)) onClose(); }}>Cancel</button>
        <button type="submit" form="ws-setup-start" className="ws-btn ws-btn--primary" disabled={Boolean(rule) || busy}>
          <Send size={16} aria-hidden="true" /> {busy ? 'Sending…' : 'Send to the client'}
        </button>
      </>
    ),
    body: (
      <form id="ws-setup-start" className="grid gap-5" onSubmit={submit}>
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}
        <label className="grid">
          <span>Client’s company name</span>
          <input className="ui-input" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Bharat Stores Pvt Ltd" maxLength={120} />
        </label>
        <label className="grid">
          <span>Client’s email</span>
          <input className="ui-input" type="email" autoComplete="off" spellCheck={false} value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} placeholder="owner@client.in" />
        </label>
        <div className="grid gap-2">
          <span className="text-sm font-semibold">What to copy</span>
          <AreaChecklist areas={offered} ticked={ticked} onToggle={toggle} legend="Setup areas to copy" idPrefix="start-area" />
        </div>
        {rule ? <p className="ui-caption">{rule}</p> : null}
        <p className="ws-notice">The client accepts the company into their account. You get outside access with the Accountant role. The client can change or remove that access.</p>
      </form>
    ),
  };
}

export default function CompanySetups({ tenant, companies = [], allCompanies = null }) {
  const reachable = useMemo(() => (allCompanies?.length ? allCompanies : companies.length ? companies : tenant ? [tenant] : []), [allCompanies, companies, tenant]);
  const [setups, setSetups] = useState(null);
  const [areas, setAreas] = useState([]);
  const [starts, setStarts] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [clientError, setClientError] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState(null);
  const [rowBusy, setRowBusy] = useState('');
  const revision = useRef(0);

  const load = useCallback(() => {
    const current = ++revision.current;
    setLoadError('');
    setClientError(false);
    setStarts(null);
    listSetups().then(s => {
      if (revision.current !== current) return;
      if (!Array.isArray(s?.setups) || !Array.isArray(s?.areas)) throw new Error('Setup list unavailable.');
      setSetups(s.setups);
      setAreas(s.areas);
    }).catch(e => {
      if (revision.current !== current) return;
      setSetups(null);
      setLoadError(errorWords(e, 'load the setups'));
    });
    listClientStarts().then(c => {
      if (revision.current !== current) return;
      if (!Array.isArray(c?.starts)) throw new Error('Client list unavailable.');
      setStarts(c.starts);
    }).catch(() => {
      if (revision.current === current) setClientError(true);
    });
  }, []);
  useEffect(() => {
    load();
    return () => { revision.current += 1; };
  }, [load]);

  const close = () => setDrawer(null);
  const done = (message) => { setNotice(message); setDrawer(null); load(); };
  const open = (d) => { setNotice(''); setError(''); setDrawer(d); };

  const save = useSaveForm({ open: drawer?.kind === 'save', companies: reachable, areas, onSaved: done, onClose: close });
  const rename = useRenameForm({ open: drawer?.kind === 'rename', setup: drawer?.setup, onSaved: done, onClose: close });
  const start = useStartForm({ open: drawer?.kind === 'start', setup: drawer?.setup, areas, onStarted: done, onClose: close });
  const form = drawer?.kind === 'save' ? save : drawer?.kind === 'rename' ? rename : drawer?.kind === 'start' ? start : null;

  const act = async (key, fn, message) => {
    if (rowBusy) return;
    setRowBusy(key);
    setError('');
    setNotice('');
    try {
      const result = await fn();
      setNotice(typeof message === 'function' ? message(result) : message);
      load();
    } catch (err) {
      setError(key.endsWith(':delete') ? errorWords(err, 'delete the setup')
        : !err?.status || err.status >= 500 ? 'The change was not confirmed. Check the latest invitation before trying again.'
        : errorWords(err, 'change the invitation'));
      load();
    } finally {
      setRowBusy('');
    }
  };
  const remove = async (s) => {
    if (!(await confirmDialog({ title: `Delete “${s.name}”?`, message: 'Companies already started from it stay as they are.', confirmLabel: 'Delete setup', tone: 'danger' }))) return;
    act(`${s.id}:delete`, () => deleteSetup(s.id), `Deleted “${s.name}”.`);
  };
  const resend = async (c) => {
    if (!(await confirmDialog({
      title: `Replace the link for ${c.companyName}?`,
      message: `CLOR will email ${c.clientEmail}. The old link stops working. Confirm the address with the client first.`,
      confirmLabel: 'Replace and send',
    }))) return;
    act(`${c.id}:resend`, () => resendClientStart(c.id, c.sendCount), result => deliveryText(result?.start));
  };
  const cancel = async (c) => {
    if (!(await confirmDialog({ title: `Cancel ${c.companyName}?`, message: `The link for ${c.clientEmail} stops working. No company was made.`, confirmLabel: 'Cancel the start', tone: 'danger' }))) return;
    act(`${c.id}:cancel`, () => cancelClientStart(c.id, c.sendCount), `Cancelled ${c.companyName}.`);
  };
  const areaLabel = (k) => areas.find((a) => a.key === k)?.label || k;
  const waiting = starts?.filter(c => c.status === 'waiting' && !c.blocked && c.delivery === 'sent') || [];
  const review = starts?.filter(c => c.status === 'failed' || c.status === 'expired' || (c.status === 'waiting' && (c.blocked || c.delivery !== 'sent'))) || [];
  const used = new Set(starts?.filter(c => ['waiting', 'expired', 'setting_up', 'failed'].includes(c.status)).map(c => c.setupId));

  return (
    <div className="ws ws-company-setups">
      <div className="ws-inner">
        <PageHead
          crumbs={['Companies', 'Company setups']} scope="account"
          title="Company setups"
          description="Save how a company is set up, then start client companies from it. Records are never copied."
          actions={<div className="flex flex-wrap gap-2">
            <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(rowBusy) || (!starts && !clientError)} onClick={() => { setNotice(''); setError(''); load(); }}>Refresh invitations</button>
            <button type="button" className="ws-btn ws-btn--primary" onClick={() => open({ kind: 'save' })}>
              <Plus size={16} aria-hidden="true" /> Save a setup
            </button>
          </div>}
        />

        {setups?.length && starts ? (
          <CountLine label="Setup figures" items={[
            { key: 'setups', label: setups.length === 1 ? 'setup' : 'setups', value: setups.length },
            { key: 'waiting', label: 'awaiting acceptance', value: waiting.length },
            { key: 'review', label: 'to check', value: review.length },
          ]} />
        ) : null}

        {clientError ? <p role="alert">Could not check client invitations. Refresh invitations before starting a client or deleting a setup.</p>
          : !starts ? <p role="status">Checking client invitations…</p> : null}
        {notice ? <p role="status" className="ws-notice">{notice}</p> : null}
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}

        {setups === null && loadError ? (
          <LoadError onRetry={() => { setLoadError(''); load(); }}>{loadError}</LoadError>
        ) : setups === null ? (
          <Loading shape="rows" label="Loading setups…" />
        ) : setups.length === 0 ? (
          <div className="ws-empty">
            <p>No setups yet. Save a company you have set up well, and start new clients from it.</p>
          </div>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table">
              <caption className="sr-only">Saved setups</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Source company</th>
                  <th>Areas</th>
                  <th>Saved on</th>
                  <th>Saved by</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {setups.map((s) => (
                  <tr key={s.id}>
                    <td><strong style={{ fontWeight: 600 }}>{s.name}</strong></td>
                    <td data-label="Source">{s.sourceName || 'A company since closed'}</td>
                    <td data-label="Areas">{(s.areas || []).map(areaLabel).join(', ')}</td>
                    <td data-label="Saved">{day(s.createdAt)}</td>
                    <td data-label="Saved by">{s.createdByName || ''}</td>
                    <td className="num">
                      <span className="inline-flex flex-wrap gap-4">
                        <button type="button" className="ws-row-link" disabled={!starts || Boolean(rowBusy)} onClick={() => open({ kind: 'start', setup: s })}>
                          <Send size={14} aria-hidden="true" /> Start a client
                        </button>
                        <button type="button" className="ws-row-link" disabled={Boolean(rowBusy)} onClick={() => open({ kind: 'rename', setup: s })}>
                          <Pencil size={14} aria-hidden="true" /> Rename
                        </button>
                        <button type="button" className="ws-row-link ws-row-link--danger" disabled={!starts || used.has(s.id) || Boolean(rowBusy)} aria-busy={rowBusy === `${s.id}:delete` || undefined} onClick={() => remove(s)}>
                          <Trash2 size={14} aria-hidden="true" /> Delete
                        </button>
                      </span>
                      {used.has(s.id) && <p className="ws-cell-sub">A client still needs this setup. Check Client companies below.</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {starts?.length ? (
          <section aria-labelledby="ws-client-starts" className="grid gap-3">
            <h2 id="ws-client-starts" className="ws-h2">Client companies</h2>
            <div className="ws-table-wrap">
              <table className="ws-table">
                <caption className="sr-only">Client companies started from a setup</caption>
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Client email</th>
                    <th>Status</th>
                    <th>Link issued (India)</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {starts.map((c) => {
                    const open = c.status === 'waiting' || c.status === 'expired';
                    return (
                      <tr key={c.id}>
                        <td><strong style={{ fontWeight: 600 }}>{c.companyName}</strong></td>
                        <td>{c.clientEmail}</td>
                        <td>
                          <strong>{c.status === 'waiting' && (c.blocked || c.delivery !== 'sent') ? 'Check invitation' : START_STATUS[c.status] || c.status}</strong>
                          {open && <p className="ws-cell-sub">{deliveryText(c)}</p>}
                        </td>
                        <td data-label="Issued in India">{day(c.lastSentAt) || 'Unknown'}{open && c.expiresAt && <p className="ws-cell-sub">Expires {day(c.expiresAt)}</p>}</td>
                        <td className="num">
                          {open ? (
                            <span className="inline-flex flex-wrap gap-4">
                              {!c.blocked && (c.status === 'expired' || c.delivery !== 'waiting') && <button type="button" className="ws-row-link" disabled={Boolean(rowBusy)} aria-busy={rowBusy === `${c.id}:resend` || undefined} onClick={() => resend(c)}>
                                <RotateCw size={14} aria-hidden="true" /> Resend
                              </button>}
                              <button type="button" className="ws-row-link ws-row-link--danger" disabled={Boolean(rowBusy)} aria-busy={rowBusy === `${c.id}:cancel` || undefined} onClick={() => cancel(c)}>
                                <XCircle size={14} aria-hidden="true" /> Cancel
                              </button>
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>

      <WsDrawer
        open={Boolean(drawer)}
        onClose={close}
        dirty={form?.dirty}
        busy={form?.busy}
        title={drawer?.kind === 'save' ? 'Save a setup' : drawer?.kind === 'rename' ? 'Rename setup' : drawer?.kind === 'start' ? `Start a client from ${drawer.setup?.name}` : ''}
        description={drawer?.kind === 'start' ? 'The client gets an email and proves it to take the company over.' : drawer?.kind === 'save' ? 'Roles, lists, leave and pay rules. Never employees, invoices or other records.' : undefined}
        actions={form?.actions}
      >
        {form?.body}
      </WsDrawer>
    </div>
  );
}
