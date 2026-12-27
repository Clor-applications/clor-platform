import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { downloadCsv } from '@ui/utils/csv';
import { errorWords } from '@ui/utils/errorWords';
import { Empty, FilterSelect, LoadError, Loading, PageHead, Panel, StatusPill, WsDrawer, askDiscard } from '../../../apps/admin/src/screens/wsKit';
import '../../../apps/admin/src/screens/workspace.css';
import { checkReturn, filingReceipt, listReturns, recordFiling, setFrequency, withdrawFiling } from './api';

/**
 * Compliance → GST returns (server: services/compliance/gstReturns.ts).
 *
 * Which GSTR-1 and GSTR-3B are due, what to correct in the books before
 * filing, and the proof of each filing: the portal's ARN, its date and the
 * receipt. The company files on the GST portal; CLOR keeps the record, so a
 * return without one says "No filing recorded", never "not filed".
 */

const WORD = { GSTR1: 'GSTR-1', GSTR3B: 'GSTR-3B' };
const RECEIPT_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const day = (d) => (d ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: d.length === 10 ? 'UTC' : 'Asia/Kolkata' }) : '');
const monthOf = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shift = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const nameOf = (r) => `${WORD[r.kind]} for ${r.label}`;

const readFile = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ name: file.name, mime: file.type, dataUrl: String(r.result) });
    r.onerror = () => reject(new Error('That file could not be read. Choose it again.'));
    r.readAsDataURL(file);
  });

/** Saves the receipt under its own name. */
function saveReceipt({ name, mime, dataUrl }) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const Field = ({ label, help, error, children }) => (
  <label className="grid gap-1">
    <span className="text-sm font-medium">{label}</span>
    {children}
    {error ? <span className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</span> : help ? <span className="ws-card-blurb">{help}</span> : null}
  </label>
);

function Checks({ row }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    checkReturn(row.gstin, row.period).then(setD).catch((e) => setError(errorWords(e, 'check this period')));
  }, [row]);
  useEffect(load, [load]);
  if (error) return <LoadError onRetry={() => { setError(''); load(); }}>{error}</LoadError>;
  if (!d) return <Loading />;
  return (
    <div className="grid gap-8">
      <p className="ws-card-blurb">
        {d.findings.length ? '' : `Nothing to correct in ${d.documents} ${d.documents === 1 ? 'document' : 'documents'}. `}
        CLOR checks sales invoices and credit notes for details the portal needs. It does not check purchases, input tax credit or the tax due.
      </p>
      {d.findings.map((f) => (
        <section key={f.code} aria-label={f.title} className="grid gap-2">
          <h3 className="text-sm font-semibold">
            {f.title} <StatusPill tone={f.severity === 'FIX' ? 'danger' : 'warn'}>{f.severity === 'FIX' ? 'Must correct' : 'Check'}</StatusPill>
          </h3>
          <p className="ws-card-blurb">{f.help}</p>
          <div className="ws-table-wrap">
            <table className="ws-table">
              <caption className="sr-only">{f.title}</caption>
              <thead><tr><th>Document</th><th>Customer</th><th>Date</th></tr></thead>
              <tbody>
                {f.documents.map((x) => (
                  <tr key={`${x.type}${x.number}${x.date}`}>
                    <td><span className="ui-mono">{x.number || 'No number'}</span><div className="ws-card-blurb">{x.type}</div></td>
                    <td style={{ whiteSpace: 'normal' }}>{x.party}</td>
                    <td>{day(x.date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {f.count > f.documents.length ? <p className="ws-card-blurb">Showing {f.documents.length} of {f.count}. Correct these, then check again.</p> : null}
        </section>
      ))}
    </div>
  );
}

export function GstReturns() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [gstin, setGstin] = useState('');
  const [drawer, setDrawer] = useState(null); // { mode: 'record' | 'withdraw' | 'check' | 'frequency', row?, reg? }
  const [f, setF] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    listReturns().then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'load GST returns')));
  }, []);
  useEffect(load, [load]);

  const soon = d ? plus(d.today, 7) : '';
  const isSoon = (r) => !r.filing && !r.late && r.dueOn <= soon;
  const rows = useMemo(() => {
    const mine = (d?.returns || []).filter((r) => !gstin || r.gstin === gstin);
    const rank = (r) => (r.filing ? 2 : r.late ? 0 : 1);
    return [...mine].sort((a, b) => rank(a) - rank(b));
  }, [d, gstin]);
  const late = rows.filter((r) => r.late).length;
  const due = rows.filter(isSoon).length;
  const withdrawn = (d?.withdrawn || []).filter((w) => !gstin || w.gstin === gstin);
  const many = (d?.registrations.length || 0) > 1;
  const canRecord = (r) => d.can.record.includes(r.kind);

  const open = (next, form = {}) => {
    setDrawer(next);
    setF(form);
    setFormError('');
  };
  const dirty = drawer?.mode === 'record' ? Boolean(f.arn || f.filedOn || f.file) : drawer?.mode === 'withdraw' ? Boolean(f.reason) : drawer?.mode === 'frequency' ? f.frequency !== drawer.reg.frequency : false;
  const arn = (f.arn || '').trim().toUpperCase();
  const ready = drawer?.mode === 'record' ? arn.length === 15 && Boolean(f.filedOn) && !f.fileError : drawer?.mode === 'withdraw' ? (f.reason || '').trim().length >= 5 : dirty;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setFormError('');
    try {
      let msg;
      if (drawer.mode === 'record') {
        const { gstin: g, kind, period } = drawer.row;
        await recordFiling({ gstin: g, kind, period, arn, filedOn: f.filedOn, proof: f.file ? await readFile(f.file) : null });
        msg = `${nameOf(drawer.row)} recorded as filed.`;
      } else if (drawer.mode === 'withdraw') {
        await withdrawFiling(drawer.row.filing.id, f.reason.trim());
        msg = `Record withdrawn. ${nameOf(drawer.row)} has no filing recorded.`;
      } else {
        await setFrequency({ gstin: drawer.reg.gstin, frequency: f.frequency, from: f.from });
        msg = `${drawer.reg.gstin} files ${f.frequency === 'QUARTERLY' ? 'quarterly' : 'monthly'} from ${monthOf(f.from)}.`;
      }
      setSaid(msg);
      setDrawer(null);
      load();
    } catch (e) {
      setFormError(errorWords(e, 'save that'));
    } finally {
      setBusy(false);
    }
  };
  /* Every record, withdrawn ones too: what an auditor asks for. */
  const records = [...rows.filter((r) => r.filing).map((r) => ({ ...r, ...r.filing })), ...withdrawn.map((w) => ({ ...w, label: monthOf(w.period) }))];
  const download = () => downloadCsv({
    fileName: `gst-filing-records-${d.today}`,
    columns: [['GSTIN', (r) => r.gstin], ['Return', (r) => WORD[r.kind]], ['Period', (r) => r.label], ['Filed on', (r) => r.filedOn], ['ARN', (r) => r.arn], ['Recorded by', (r) => r.recordedBy], ['Recorded on', (r) => day(r.recordedAt)], ['Receipt', (r) => r.proofName || ''], ['Receipt SHA-256', (r) => r.proofHash || ''], ['Withdrawn on', (r) => day(r.withdrawnAt)], ['Withdrawn by', (r) => r.withdrawnBy || ''], ['Reason', (r) => r.withdrawReason || '']].map(([label, value]) => ({ label, value })),
    rows: records,
  });
  const receipt = async (r) => {
    try {
      saveReceipt(await filingReceipt(r.filing.id));
    } catch (e) {
      setError(errorWords(e, 'open the receipt'));
    }
  };
  const pick = (file) => {
    const fileError = !file ? '' : !RECEIPT_TYPES.includes(file.type) ? 'Choose a PDF, PNG or JPEG file.' : file.size > 5 * 1024 * 1024 ? 'This file is over 5 MB. Choose a smaller one.' : '';
    setF((x) => ({ ...x, file: fileError ? null : file || null, fileError }));
  };

  const titles = { record: ['Record filing', drawer?.row && `${nameOf(drawer.row)}, already filed on the GST portal.`], withdraw: ['Withdraw this record', 'It stays under Withdrawn records with your reason. Nothing changes on the GST portal.'], check: ['Check before filing', drawer?.row && `${drawer.row.label}, GSTIN ${drawer.row.gstin}`], frequency: ['How often returns are filed', drawer?.reg && `GSTIN ${drawer.reg.gstin}`] };
  const save = { record: 'Record filing', withdraw: 'Withdraw record', frequency: 'Save' };

  return (
    <div className="ws">
      <PageHead
        title="GST returns"
        description="What is due, what to correct first, and the proof of each filing. File on the GST portal, then record it here."
        counts={d ? [late ? `${late} without a filing recorded` : '', due ? `${due} due within 7 days` : '', `${rows.filter((r) => r.filing).length} recorded`].filter(Boolean).join(' · ') : null}
        actions={records.length ? <button type="button" className="ws-btn ws-btn--quiet" onClick={download}>Download records</button> : null}
      />
      {said ? <p className="ws-notice" role="status">{said}</p> : null}
      {error ? <LoadError onRetry={() => { setError(''); load(); }}>{error}</LoadError> : null}
      {!d ? (error ? null : <Loading />) : (
        <div className="mt-8 grid gap-10">
          {d.hidden ? <p className="ws-card-blurb">{d.hidden === 1 ? 'One GSTIN is' : `${d.hidden} GSTINs are`} not shown because you cannot open every branch under {d.hidden === 1 ? 'it' : 'them'}.</p> : null}
          {!d.registrations.length ? (
            d.hidden ? null : <Empty>No branch has a GSTIN yet. Add it to the branch under Companies, and its returns appear here.</Empty>
          ) : (
            <>
              <Panel title="Returns" action={many ? <FilterSelect label="GSTIN" value={gstin} onChange={setGstin} options={[['', 'All GSTINs'], ...d.registrations.map((r) => [r.gstin, `${r.gstin} · ${r.branches.join(', ')}`])]} width="20rem" /> : null}>
                {rows.length ? (
                  <div className="ws-table-wrap">
                    <table className="ws-table">
                      <caption className="sr-only">GST returns</caption>
                      <thead><tr><th>Return</th><th>Usual due date</th><th>Filing</th><th><span className="sr-only">Actions</span></th></tr></thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={`${r.gstin}${r.kind}${r.period}`}>
                            <td>{WORD[r.kind]}, {r.label}{many ? <div className="ws-card-blurb ui-mono">{r.gstin}</div> : null}</td>
                            <td>{day(r.dueOn)}</td>
                            <td>
                              {r.filing ? (
                                <>Filed {day(r.filing.filedOn)}<div className="ws-card-blurb">ARN <span className="ui-mono">{r.filing.arn}</span> · recorded by {r.filing.recordedBy}</div></>
                              ) : r.late ? <StatusPill tone="danger">No filing recorded</StatusPill> : isSoon(r) ? <StatusPill tone="warn">Due soon</StatusPill> : <span className="ws-card-blurb">Not due yet</span>}
                            </td>
                            <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                              {r.filing ? (
                                <>
                                  {r.filing.proofName ? <button type="button" className="ws-btn ws-btn--quiet" aria-label={`Download the receipt of ${nameOf(r)}`} onClick={() => receipt(r)}>Receipt</button> : null}{' '}
                                  {canRecord(r) ? <button type="button" className="ws-btn ws-btn--quiet" aria-label={`Withdraw the record of ${nameOf(r)}`} onClick={() => open({ mode: 'withdraw', row: r }, { reason: '' })}>Withdraw</button> : null}
                                </>
                              ) : (
                                <>
                                  <button type="button" className="ws-btn ws-btn--quiet" aria-label={`Check ${nameOf(r)}`} onClick={() => open({ mode: 'check', row: r })}>Check</button>{' '}
                                  {canRecord(r) ? <button type="button" className="ws-btn ws-btn--quiet" aria-label={`Record filing of ${nameOf(r)}`} onClick={() => open({ mode: 'record', row: r }, { arn: '', filedOn: '' })}>Record filing</button> : null}
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="ws-card-blurb">No period has ended yet. The first return appears here when its month or quarter ends.</p>}
                <p className="ws-card-blurb">The government sometimes extends a due date. The GST portal has the final one.</p>
              </Panel>

              <Panel title="Filing frequency">
                <div className="ws-table-wrap">
                  <table className="ws-table">
                    <caption className="sr-only">How often each GSTIN files</caption>
                    <thead><tr><th>GSTIN</th><th>Branches</th><th>Files</th><th><span className="sr-only">Change</span></th></tr></thead>
                    <tbody>
                      {d.registrations.map((r) => (
                        <tr key={r.gstin}>
                          <td className="ui-mono">{r.gstin}</td>
                          <td style={{ whiteSpace: 'normal' }}>{r.branches.join(', ')}</td>
                          <td>{r.frequency === 'QUARTERLY' ? 'Quarterly (QRMP)' : 'Monthly'}</td>
                          <td style={{ textAlign: 'right' }}>{d.can.record.length === 2 ? <button type="button" className="ws-btn ws-btn--quiet" aria-label={`Change how often ${r.gstin} files`} onClick={() => open({ mode: 'frequency', reg: r }, { frequency: r.frequency, from: r.quarter })}>Change</button> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>

              {withdrawn.length ? (
                <Panel title="Withdrawn records">
                  <div className="ws-table-wrap">
                    <table className="ws-table">
                      <caption className="sr-only">Withdrawn records</caption>
                      <thead><tr><th>Return</th><th>ARN</th><th>Why</th><th>Withdrawn</th></tr></thead>
                      <tbody>
                        {withdrawn.map((w) => (
                          <tr key={w.id}>
                            <td>{WORD[w.kind]}, {monthOf(w.period)}</td>
                            <td className="ui-mono">{w.arn}</td>
                            <td style={{ whiteSpace: 'normal' }}>{w.withdrawReason}</td>
                            <td>{day(w.withdrawnAt)}<div className="ws-card-blurb">{w.withdrawnBy}</div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              ) : null}
            </>
          )}
        </div>
      )}

      <WsDrawer
        open={Boolean(drawer)}
        onClose={() => setDrawer(null)}
        dirty={dirty && !busy}
        busy={busy}
        title={drawer ? titles[drawer.mode][0] : ''}
        description={drawer ? titles[drawer.mode][1] : ''}
        actions={drawer && drawer.mode !== 'check' ? (
          <>
            <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await askDiscard(dirty)) setDrawer(null); }}>Cancel</button>
            <button type="button" className="ws-btn ws-btn--primary" disabled={!ready || busy} onClick={submit}>{busy ? 'Saving…' : save[drawer.mode]}</button>
          </>
        ) : null}
      >
        {formError ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{formError}</p> : null}
        {drawer?.mode === 'check' ? <Checks row={drawer.row} /> : null}
        {drawer?.mode === 'record' ? (
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <Field label="ARN" help={`The acknowledgement number from the portal. ${arn.length} of 15 characters.`}>
              <input className="ui-input ui-mono uppercase" maxLength={15} autoComplete="off" spellCheck={false} value={f.arn} onChange={(e) => setF({ ...f, arn: e.target.value })} />
            </Field>
            <Field label="Filed on">
              <input className="ui-input" type="date" min={`${drawer.row.period}-01`} max={d.today} value={f.filedOn} onChange={(e) => setF({ ...f, filedOn: e.target.value })} />
            </Field>
            <Field label="Receipt (optional)" help="PDF, PNG or JPEG, up to 5 MB." error={f.fileError}>
              <input type="file" accept={RECEIPT_TYPES.join(',')} onChange={(e) => pick(e.target.files[0])} />
            </Field>
          </form>
        ) : null}
        {drawer?.mode === 'withdraw' ? (
          <Field label="What was wrong with it?" help="At least 5 characters. An auditor reads this.">
            <textarea className="ui-input" rows={4} maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          </Field>
        ) : null}
        {drawer?.mode === 'frequency' ? (
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Returns are filed</legend>
              {[['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly (QRMP)']].map(([v, l]) => (
                <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="gst-frequency" checked={f.frequency === v} onChange={() => setF({ ...f, frequency: v })} />{l}</label>
              ))}
            </fieldset>
            <Field label="From the quarter starting" help="Choose what the GST portal shows. Earlier quarters stay as they were.">
              <select className="ui-input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}>
                {[3, 0, -3, -6, -9, -12].map((n) => shift(drawer.reg.quarter, n)).map((m) => <option key={m} value={m}>{monthOf(m)}</option>)}
              </select>
            </Field>
          </div>
        ) : null}
      </WsDrawer>
    </div>
  );
}

export default GstReturns;
