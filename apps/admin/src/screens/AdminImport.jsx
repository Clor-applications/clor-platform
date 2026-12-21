import React, { useEffect, useRef, useState } from 'react';
import { createBranch, listBranches, listRoles, reviewAdminImport } from '@platform/admin/admin';
import { createInvitation } from '@platform/admin/account';
import { downloadCsv, downloadCsvTemplate } from '@ui/utils/csv';
import { errorWords } from '@ui/utils/errorWords';
import { WsDrawer } from './wsKit';
import { importFields, mapSheet, readSheet, reviewRows, suggestMapping } from './importSheet';
import './adminImport.css';

const labels = { ready: 'Ready', issue: 'Needs correction', skipped: 'Skipped', saved: 'Created', pending: 'Unprocessed' };
const storageKey = (orgId, kind) => ['clor', 'columns', orgId, kind].join('.');
const count = (rows, state) => rows.filter(row => row.state === state).length;

function Results({ rows, invites, filter, onFilter }) {
  const visible = rows.filter(r => !filter || r.state === filter);
  return <>
    <div className="ws-import-actions" role="group" aria-label="Show rows">
      {[['', 'All'], ...Object.entries(labels)].map(([key, title]) => {
        const n = key ? count(rows, key) : rows.length;
        return n > 0 && <button type="button" key={key} className={filter === key ? 'ws-btn ws-btn--primary' : 'ws-btn ws-btn--quiet'} aria-pressed={filter === key} onClick={() => onFilter(key)}>{title} {n}</button>;
      })}
    </div>
    <ol className="ws-import-rows">
      {visible.map(({ values: v, state, number, reason }, i) => (
        <li key={i}>
          <div><strong>Row {number} · {invites ? v.email || 'Missing email' : v.branchName || 'Missing name'}</strong>
            <div>{invites ? [v.role, v.branchCode].filter(Boolean).join(' · ') : [v.branchCode, v.branchType || 'Service', v.warehouseCode, v.warehouseName, v.addressLine1, v.city, v.state, v.country || 'India'].filter(Boolean).join(' · ')}</div>
            {reason && <p>{reason}</p>}
          </div>
          <span data-state={state}>{labels[state]}</span>
        </li>
      ))}
    </ol>
  </>;
}

export default function AdminImport({ kind, orgId, companyName, onChange, onClose }) {
  const invites = kind === 'invitations';
  const fields = importFields[kind];
  const [sheet, setSheet] = useState(null);
  const [mapping, setMapping] = useState({});
  const [remember, setRemember] = useState(false);
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [finished, setFinished] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [stop, setStop] = useState(false);
  const stopped = useRef(false);
  const actor = useRef(null);
  const locked = useRef(false);
  const heading = useRef(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; stopped.current = true; };
  }, []);
  const showingRows = Boolean(rows);
  useEffect(() => {
    if (showingRows) heading.current?.focus();
  }, [showingRows, finished]);

  const run = async (message, task) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(message);
    setError('');
    try { await task(); }
    catch (e) { setError(e?.status ? errorWords(e, 'check this import') : e.message || 'Try a new copy of your file.'); }
    finally { setBusy(''); locked.current = false; }
  };
  const selectFile = file => run('Reading file…', async () => {
    setSheet(null);
    setConfirmed(false);
    const next = await readSheet(file);
    let previous;
    try { previous = JSON.parse(localStorage.getItem(storageKey(orgId, kind))); } catch { /* storage is optional */ }
    setRemember(Boolean(previous));
    setMapping(suggestMapping(fields, next.headers, previous || {}));
    setSheet(next);
  });

  const check = async (purpose, records) => {
    const receipt = await reviewAdminImport(orgId, kind, {
      purpose, count: records.length,
      ...(purpose === 'preview' && invites ? { emails: records.map(r => r.values.email).filter(v => v && v.length <= 254) } : {}),
    });
    if (receipt?.orgId !== orgId || !receipt.actorUserId || !(Date.parse(receipt.expiresAt) > Date.now()) ||
        (actor.current && actor.current !== receipt.actorUserId)) throw new Error('The company or sign-in changed. Close this panel and start again.');
    actor.current = receipt.actorUserId;
    return receipt;
  };
  const preview = () => run('Checking each row…', async () => {
    const records = mapSheet(sheet, fields, mapping);
    const { existing } = await check('preview', records);
    const { branches } = await listBranches(orgId);
    const { roles } = invites ? await listRoles(orgId) : {};
    if (!Array.isArray(branches) || (invites && (!Array.isArray(existing) || !Array.isArray(roles))))
      throw new Error('Could not check current access. Try the review again.');
    if (!live.current) return;
    const result = reviewRows(kind, records, { orgId, branches, roles, existing });
    try {
      if (remember) localStorage.setItem(storageKey(orgId, kind), JSON.stringify(mapping));
      else localStorage.removeItem(storageKey(orgId, kind));
    } catch { if (remember) setError('Column choices could not be saved in this browser. You can still continue.'); }
    setRows(result);
    setFilter('');
    setConfirmed(false);
  });

  const ready = rows?.filter(r => r.state === 'ready') || [];
  const corrections = rows?.filter(r => ['issue', 'pending'].includes(r.state)) || [];
  const save = () => run('Starting import…', async () => {
    if (!ready.length || !confirmed || finished) return;
    stopped.current = false;
    setStop(false);
    await check('preview', ready);
    setFilter('');
    const next = rows.slice();
    let done = 0;
    for (const [i, row] of next.entries()) {
      if (row.state !== 'ready') continue;
      if (!live.current) return;
      if (stopped.current) { next[i] = { ...row, state: 'pending' }; continue; }
      setBusy('Processing ' + (++done) + ' of ' + ready.length);
      try {
        const result = invites ? await createInvitation(row.body) : await createBranch(orgId, row.body);
        if (!(invites ? result?.invitation?.id : result?.branch?.id)) throw new Error('Check the directory before retrying.');
        next[i] = { ...row, state: result.alreadyPending ? 'skipped' : 'saved', reason: result.seatWarning };
      } catch (e) {
        const duplicate = ['BRANCH_EXISTS', 'INVITATION_EXISTS', 'ALREADY_MEMBER'].includes(e.code);
        const pause = ![400, 409, 422].includes(e.status);
        next[i] = { ...row, state: duplicate ? 'skipped' : 'issue', reason: pause ? 'Check the directory before retrying.' : errorWords(e, 'save this row') };
        if (pause) {
          stopped.current = true;
          setError('Import stopped. ' + errorWords(e, 'continue importing') + ' Review the remaining rows before retrying.');
        }
      }
      if (done % 10 === 0) setRows(next.slice());
    }
    if (!live.current) return;
    setRows(next);
    setFilter('');
    setFinished(true);
    onChange();
  });

  const download = (purpose, selected) => run('Checking download access…', async () => {
    await check(purpose, selected);
    if (!live.current) return;
    downloadCsv({
      fileName: kind + '-' + purpose,
      columns: [{ key: 'number', label: 'Original row' }, ...fields, { key: 'result', label: 'Result' }, { key: 'reason', label: 'Details' }],
      rows: selected.map(row => ({ ...row.values, number: row.number, result: labels[row.state], reason: row.reason })),
    });
  });

  const ignored = sheet?.headers.filter(h => !Object.values(mapping).includes(h) && !['Original row', 'Result', 'Details'].includes(h)) || [];
  const action = invites ? 'Send invitations' : 'Create branches';
  return <WsDrawer open busy={!!busy} title={invites ? 'Import invitations' : 'Import branches'} description={companyName}
    onClose={onClose} actions={<>
      {busy.startsWith('Processing') ? <><span role="status">{busy}</span><button className="ws-btn ws-btn--quiet" disabled={stop} onClick={() => { stopped.current = true; setStop(true); }}>Stop after this row</button></>
        : <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={onClose}>{finished ? 'Done' : 'Cancel'}</button>}
      {!rows && <button className="ws-btn ws-btn--primary" disabled={!!busy || !sheet} onClick={preview}>Review rows</button>}
      {rows && !finished && ready.length > 0 && <button className="ws-btn ws-btn--primary" disabled={!!busy || !confirmed} onClick={save}>{action} ({ready.length})</button>}
    </>}>
    <div className="ws-import">
      {error && <p role="alert">{error}</p>}
      {busy && !busy.startsWith('Processing') && <p role="status">{busy}</p>}
      {!rows ? <>
        <p>{invites ? 'Use one email address, branch code and company role per row. Each person joins as a member with that role at one branch. Use Invite people for administrators.' :
          'Use a unique branch code. Blank types become Service. Trading and Both need a warehouse code and name. Warehouses use the branch address. New branches start unregistered for GST.'}</p>
        <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => downloadCsvTemplate({ fileName: kind + '-template', columns: fields })}>Download CSV template</button>
        <label>Choose a CSV or XLSX file
          <input type="file" accept=".csv,.xlsx" disabled={!!busy} onChange={e => { const file = e.target.files[0]; if (file) selectFile(file); else setSheet(null); }} />
        </label>
        <p>One sheet, up to 500 rows and 2 MB. Review before saving. Existing records stay unchanged.</p>
        {sheet && <>
          <h3>Match columns · {sheet.records.length} rows</h3>
          <div className="ws-import-fields">
            {fields.map(f => <label key={f.key}>{f.label}{f.optional ? ' (optional)' : ''}
              <select className="ui-select" disabled={!!busy} value={mapping[f.key]} onChange={e => setMapping({ ...mapping, [f.key]: e.target.value })}>
                <option value="">{f.optional ? 'Leave blank' : 'Choose column'}</option>
                {sheet.headers.map(h => <option key={h}>{h}</option>)}
              </select>
            </label>)}
          </div>
          {ignored.length > 0 && <p>These columns will be ignored · {ignored.join(', ')}</p>}
          <label><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember these columns for this company in this browser</label>
        </>}
      </> : <>
        <h3 ref={heading} tabIndex={-1}>{finished ? 'Import results' : 'Review changes'}</h3>
        <p>{finished ? 'Download any corrections before closing. Fix those rows and upload them again. Results are only available in this panel.' :
          'Only ready rows will be saved. Repeated entries and existing records are skipped. You can download rows that need corrections.'}</p>
        {ready.length > 0 && !finished && <label><input type="checkbox" checked={confirmed} disabled={!!busy} onChange={e => setConfirmed(e.target.checked)} />
          {invites ? 'I checked the branches and roles. Send an email to each ready person.' : 'I checked the branches. Create them and give me access.'}</label>}
        <div className="ws-import-actions">
          <button disabled={!!busy} className="ws-btn ws-btn--quiet" onClick={() => { setRows(null); setFinished(false); setSheet(finished ? null : sheet); setError(''); }}>{finished ? 'Choose another file' : 'Change columns'}</button>
          {!!corrections.length && <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => download('corrections', corrections)}>Download corrections ({corrections.length})</button>}
          {finished && <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => download('results', rows.filter(r => !filter || r.state === filter))}>Download shown rows</button>}
        </div>
        <Results rows={rows} invites={invites} filter={filter} onFilter={setFilter} />
      </>}
    </div>
  </WsDrawer>;
}
