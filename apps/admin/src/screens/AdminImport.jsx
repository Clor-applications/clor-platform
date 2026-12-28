import React, { useEffect, useRef, useState } from 'react';
import { createBranch, listBranches, listRoles, reviewAdminImport } from '@platform/admin/admin';
import { createInvitation } from '@platform/admin/account';
import { downloadCsv, downloadCsvTemplate } from '@ui/utils/csv';
import { confirmDialog } from '@ui/components/ui/notify';
import { errorWords } from '@ui/utils/errorWords';
import { WsDrawer } from './wsKit';
import { importFields, mapSheet, readSheet, reviewRows, suggestMapping } from './importSheet';
import ImportCorrection from './ImportCorrection';
import { importKey, rememberProgress, resumeProgress } from './importProgress';
import './adminImport.css';

const discardCorrections = {
  title: 'Leave without saving corrections?',
  message: 'Edits in this panel will be lost. Use Download corrections to keep them. Rows already created will stay in the directory.',
  confirmLabel: 'Discard corrections', cancelLabel: 'Keep reviewing', stayFirst: true,
};
const labels = { ready: 'Ready', issue: 'Needs correction', skipped: 'Skipped', saved: 'Created', pending: 'Unprocessed' };
const storageKey = (orgId, kind) => ['clor', 'columns', orgId, kind].join('.');
const count = (rows, state) => rows.filter(row => row.state === state).length;

function Results({ rows, invites, filter, onFilter, edit, busy }) {
  const visible = rows.filter(r => !filter || r.state === filter);
  return <>
    <div className="ws-import-actions" role="group" aria-label="Show rows">
      {[['', 'All'], ...Object.entries(labels)].map(([key, title]) => {
        const n = key ? count(rows, key) : rows.length;
        return n > 0 && <button type="button" key={key} className={filter === key ? 'ws-btn ws-btn--primary' : 'ws-btn ws-btn--quiet'} aria-pressed={filter === key} onClick={() => onFilter(key)}>{title} {n}</button>;
      })}
    </div>
    <ol className="ws-import-rows">
      {visible.map((row, i) => {
        const { values: v, state, number, reason } = row;
        return (
        <li key={i}>
          <div><strong>Row {number} · {invites ? v.email || 'Missing email' : v.branchName || 'Missing name'}</strong>
            <div>{invites ? [v.role, v.branchCode].filter(Boolean).join(' · ') : [v.branchCode, v.branchType || 'Service', v.warehouseCode, v.warehouseName, v.addressLine1, v.city, v.state, v.country || 'India'].filter(Boolean).join(' · ')}</div>
            {reason && <p>{reason}</p>}
          </div>
          <span data-state={state}>{labels[state]}</span>
          {state === 'issue' && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy}
            onClick={() => edit(row)}>Correct row {number}</button>}
        </li>
      ); })}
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
  const [editing, setEditing] = useState(null);
  const [recovery, setRecovery] = useState(null);
  const [started, setStarted] = useState(false);
  const [message, setMessage] = useState('');
  const [stored, setStored] = useState(true);
  const progressKey = useRef(null);
  const stopped = useRef(false);
  const actor = useRef(null);
  const locked = useRef(false);
  const heading = useRef(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; stopped.current = true; };
  }, []);
  const showingRows = Boolean(rows && !editing);
  useEffect(() => {
    if (showingRows) heading.current?.focus();
  }, [showingRows, finished]);

  const run = async (message, task) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(message);
    setError('');
    setMessage('');
    try { await task(); }
    catch (e) { setError(e?.status ? errorWords(e, 'check this import') : e.message || 'Try a new copy of your file.'); }
    finally { setBusy(''); locked.current = false; }
  };
  const selectFile = file => run('Reading file…', async () => {
    setSheet(null);
    setConfirmed(false);
    setRecovery(null);
    setStarted(false);
    setStored(true);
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
  const review = async records => {
    const { existing } = await check('preview', records);
    const { branches } = await listBranches(orgId);
    const { roles } = invites ? await listRoles(orgId) : {};
    if (!Array.isArray(branches) || (invites && (!Array.isArray(existing) || !Array.isArray(roles))))
      throw new Error('Could not check current access. Try the review again.');
    return reviewRows(kind, records, { orgId, branches, roles, existing });
  };
  const preview = () => run('Checking each row…', async () => {
    const records = mapSheet(sheet, fields, mapping);
    const result = await review(records);
    progressKey.current = await importKey(actor.current, orgId, kind, records);
    if (!live.current) return;
    const previous = resumeProgress(progressKey.current, result);
    setRecovery(previous && { ...previous, full: result });
    setStarted(Boolean(previous));
    try {
      if (remember) localStorage.setItem(storageKey(orgId, kind), JSON.stringify(mapping));
      else localStorage.removeItem(storageKey(orgId, kind));
    } catch { if (remember) setError('Column choices could not be saved in this browser. You can still continue.'); }
    setRows(previous?.rows || result);
    setFilter('');
    setConfirmed(false);
  });

  const ready = rows?.filter(r => r.state === 'ready') || [];
  const corrections = rows?.filter(r => ['issue', 'pending'].includes(r.state) || (r.state === 'ready' && r.edited)) || [];
  const unsaved = corrections.some(row => row.edited);
  const dirty = Boolean(editing || unsaved);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const leaveReview = async action => {
    if (locked.current || (unsaved && !await confirmDialog(discardCorrections))) return;
    if (live.current && !locked.current) action();
  };

  const recheck = values => run('Checking the remaining rows…', async () => {
    // Check ready rows first. A correction cannot silently displace a row the
    // operator already reviewed, even if it has a lower spreadsheet number.
    const candidates = [...ready, ...rows.filter(row => row.state === 'pending')];
    if (editing) candidates.push(editing);
    const fresh = await review(candidates.map(row => ({
      number: row.number, values: row === editing ? values : row.values,
    })));
    if (!live.current) return;
    const replacements = new Map(candidates.map((row, i) => [row, fresh[i]]));
    const next = rows.map(row => replacements.has(row)
      ? { ...replacements.get(row), edited: row.edited || row === editing }
      : row);
    setRows(next);
    setRecovery(null);
    setFilter(count(next, 'issue') ? 'issue' : count(next, 'ready') ? 'ready' : '');
    setConfirmed(false);
    setFinished(false);
    if (editing) {
      const checked = replacements.get(editing);
      setMessage('Row ' + checked.number + ' · ' + labels[checked.state] + '. ' + (checked.reason || 'Review the change before saving.'));
      setEditing(null);
    } else {
      const skipped = count(fresh, 'skipped');
      const remaining = count(fresh, 'ready');
      const issues = count(fresh, 'issue');
      setMessage('Recheck complete. ' + skipped + ' skipped, ' + remaining + ' ready' +
        (issues ? ', ' + issues + ' need correction' : '') + '. ' +
        (remaining ? 'Review the ready rows and confirm again.' : 'No rows are ready to save.'));
    }
  });

  const save = () => run('Starting import…', async () => {
    if (!ready.length || !confirmed || finished) return;
    stopped.current = false;
    setStop(false);
    const checked = await review(ready.map(({ number, values }) => ({ number, values })));
    if (!live.current) return;
    if (checked.some((row, i) => row.state !== 'ready' || JSON.stringify(row.body) !== JSON.stringify(ready[i].body))) {
      const replacements = new Map(ready.map((row, i) => [row, { ...checked[i], edited: row.edited }]));
      setRows(rows.map(row => replacements.get(row) || row));
      setFilter('');
      setConfirmed(false);
      setRecovery(null);
      setError('The directory or access changed. Nothing was sent or created. Check the updated rows and confirm again.');
      return;
    }
    setStarted(true);
    setRecovery(null);
    setFilter('');
    const next = rows.slice();
    let done = 0;
    for (const [i, row] of next.entries()) {
      if (row.state !== 'ready') continue;
      if (!live.current) return;
      if (stopped.current) { next[i] = { ...row, state: 'pending' }; continue; }
      setBusy('Processing ' + (++done) + ' of ' + ready.length);
      try {
        const payload = { ...row.body, reviewedBy: actor.current };
        const result = invites ? await createInvitation(payload) : await createBranch(orgId, payload);
        if (!(invites ? result?.invitation?.id : result?.branch?.id)) throw new Error('Check the directory before retrying.');
        next[i] = { ...row, state: result.alreadyPending ? 'skipped' : 'saved', reason: result.seatWarning };
      } catch (e) {
        const duplicate = ['BRANCH_EXISTS', 'INVITATION_EXISTS', 'ALREADY_MEMBER'].includes(e.code);
        const pause = ![400, 409, 422].includes(e.status);
        next[i] = { ...row, state: duplicate ? 'skipped' : pause ? 'pending' : 'issue', reason: pause ? 'Check the directory before retrying.' : errorWords(e, 'save this row') };
        if (pause) {
          stopped.current = true;
          const reason = e.status && e.status < 500 ? errorWords(e, 'continue importing')
            : invites ? 'This invitation may already have been sent.' : 'This branch may already exist.';
          setError('Import stopped at row ' + row.number + '. ' + reason);
        }
      }
      if (!rememberProgress(progressKey.current, next) && live.current) setStored(false);
      if (done % 10 === 0) setRows(next.slice());
    }
    if (!live.current) return;
    setRows(next);
    setFilter('');
    setFinished(true);
    setConfirmed(false);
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
  const unfinished = rows?.some(row => row.state === 'pending');
  const canRemap = !finished && !started && !rows?.some(row => row.edited);
  const action = invites ? 'Send invitations' : 'Create branches';
  return <WsDrawer open dirty={dirty} discardPrompt={editing ? undefined : discardCorrections} busy={!!busy} title={invites ? 'Import invitations' : 'Import branches'} description={companyName}
    onClose={onClose} actions={!editing && <>
      {busy.startsWith('Processing') ? <><span role="status">{busy}</span><button className="ws-btn ws-btn--quiet" disabled={stop} onClick={() => { stopped.current = true; setStop(true); }}>Stop after this row</button></>
        : <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => leaveReview(onClose)}>{finished ? 'Done' : 'Cancel'}</button>}
      {!rows && <button className="ws-btn ws-btn--primary" disabled={!!busy || !sheet} onClick={preview}>Review rows</button>}
      {rows && !finished && ready.length > 0 && <button className="ws-btn ws-btn--primary" disabled={!!busy || !confirmed} onClick={save}>{action} ({ready.length})</button>}
    </>}>
    <div className="ws-import">
      {error && <p role="alert">{error}</p>}
      {busy && !busy.startsWith('Processing') && <p role="status">{busy}</p>}
      {message && <p role="status">{message}</p>}
      {editing ? <ImportCorrection fields={fields} row={editing} busy={!!busy}
        onReview={recheck} onCancel={() => { setError(''); setEditing(null); }} /> : !rows ? <>
        <p>{invites ? 'Use one email address, branch code and company role per row. Each person joins as a member with that role at one branch. Use Invite people for administrators.' :
          'Use a unique branch code. Blank types become Service. Trading and Both need a warehouse code and name. Warehouses use the branch address. New branches start unregistered for GST.'}</p>
        <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => downloadCsvTemplate({ fileName: kind + '-template', columns: fields })}>Download CSV template</button>
        <label>Choose a CSV or XLSX file
          <input type="file" accept=".csv,.xlsx" disabled={!!busy} onChange={e => { const file = e.target.files[0]; if (file) selectFile(file); else setSheet(null); }} />
        </label>
        <p>One sheet, up to 500 rows and 2 MB. Review before saving. Existing records stay unchanged.</p>
        <p>Returning after a stop? Choose the same file with the same columns. This browser can remember completed row positions for seven days. Download corrections to keep edits.</p>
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
        {recovery && <div className="ws-import-resume">
          <strong>Previous import · {new Date(recovery.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</strong>
          <p>{recovery.count} previously created or skipped. We checked the file again and left those rows out. Edits made here stay in the open panel only.</p>
          <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => {
            setRows(recovery.full); setRecovery(null); setStarted(false); setFilter(''); setConfirmed(false);
            setMessage('Reviewing the entire file. Existing records will still be skipped.');
          }}>Review entire file</button>
        </div>}
        {!stored && <p role="alert">This browser could not remember progress. Download the remaining rows before closing.</p>}
        {unfinished ? <p>Choose Recheck unfinished rows to see what was saved. This check makes no changes.</p>
          : finished ? <p>{corrections.length ? 'Correct individual rows here or download the remaining rows before closing.' :
          'No rows left to process. Check skipped rows in the directory.'}</p> :
          <p>Saving includes every ready row, even with a filter. Existing records stay unchanged. Check corrections before saving.</p>}
        {ready.some(row => row.edited) && <p>Download corrections to keep your edits before leaving. This includes corrected rows still waiting to be saved.</p>}
        {ready.length > 0 && !finished && <label><input type="checkbox" checked={confirmed} disabled={!!busy} onChange={e => setConfirmed(e.target.checked)} />
          {invites ? 'I checked the branches and roles. Send an email to each ready person.' : 'I checked the branches. Create them and give me access.'}</label>}
        <div className="ws-import-actions">
          {unfinished && <button className="ws-btn ws-btn--quiet" disabled={!!busy}
            onClick={() => recheck()}>Recheck unfinished rows</button>}
          <button disabled={!!busy} className="ws-btn ws-btn--quiet" onClick={() => leaveReview(() => {
            setRows(null); setFinished(false); setSheet(canRemap ? sheet : null); setError(''); setMessage(''); setRecovery(null);
          })}>{canRemap ? 'Change columns' : 'Choose another file'}</button>
          {!!corrections.length && <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => download('corrections', corrections)}>Download corrections ({corrections.length})</button>}
          {started && <button className="ws-btn ws-btn--quiet" disabled={!!busy} onClick={() => download('results', rows.filter(r => !filter || r.state === filter))}>Download shown rows</button>}
        </div>
        <Results rows={rows} invites={invites} filter={filter} onFilter={setFilter} busy={!!busy}
          edit={row => { setConfirmed(false); setEditing(row); setError(''); setMessage(''); }} />
      </>}
    </div>
  </WsDrawer>;
}
