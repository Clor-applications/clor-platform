import React, { useCallback, useEffect, useState } from 'react';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { Check } from '@ui/components/ui/lineIcons';
import { PageHeader, SkeletonCard } from '@ui/components/ui/Primitives';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { errorWords } from '@ui/utils/errorWords';
import ColumnMapper from '@ui/components/ColumnMapper';
import { parseCsv, readFileText } from '@ui/utils/csv';
import { readXlsx } from '@ui/utils/xlsx';

import { getPayrollSwitch, importSwitchPeople, listSwitchMappings, saveSwitchMapping, undoPayrollSwitchBatch } from '../api/payrollSwitch';

/**
 * Move your payroll to CLOR (plan U2). One path for the HR person or owner,
 * the client's CA through their payroll grant, and CLOR staff on a support
 * grant: people, salaries, the year so far, then a check against the last
 * payslip register. Each step that writes can be undone for 24 hours, until
 * the first payroll is approved. The steps' own forms are added step by step.
 */

const STEPS = {
  people: { title: 'People', words: 'Bring in everyone you pay, with their PAN, UAN and bank details.', noun: 'people' },
  salaries: { title: 'Salaries', words: 'Bring in each person’s salary from your last payslip register.', noun: 'salaries' },
  ytd: { title: 'Year-to-date', words: 'Bring in what each person was paid and taxed earlier this financial year.', noun: 'year-to-date' },
  check: { title: 'Check', words: 'Work out last month again in CLOR and compare it with your old payroll before the first real run.', noun: 'check' },
};

const STATUS_WORDS = { done: 'Done', undone: 'Undone', incomplete: 'Not finished', not_started: 'Not started' };

/* The employee import's columns (server importTemplates.ts), with the payroll ones this step saves. */
const PEOPLE_FIELDS = [
  ['name', 'Name'], ['code', 'Employee ID'], ['email', 'Personal email'], ['workEmail', 'Work email'], ['phone', 'Phone'],
  ['department', 'Department'], ['jobPosition', 'Designation'], ['employeeType', 'Employment type'], ['dateOfJoining', 'Joining date'],
  ['dateOfBirth', 'Date of birth'], ['gender', 'Gender'], ['branch', 'Branch'], ['workSite', 'Work site'], ['managerCode', 'Manager (employee ID)'],
  ['pan', 'PAN'], ['uan', 'UAN'], ['esiNumber', 'ESI number'], ['bankAccountNumber', 'Bank account number'], ['bankIfsc', 'IFSC'], ['bankAccountName', 'Account holder name'],
].map(([value, label]) => ({ value, label }));

const squash = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = { employeeid: 'code', employeecode: 'code', empid: 'code', designation: 'jobPosition', esic: 'esiNumber', esinumber: 'esiNumber', esino: 'esiNumber', accountnumber: 'bankAccountNumber', accountno: 'bankAccountNumber', bankaccount: 'bankAccountNumber', ifsccode: 'bankIfsc', accountholder: 'bankAccountName', accountname: 'bankAccountName', uanno: 'uan', panno: 'pan', fullname: 'name', employeename: 'name' };
/** First guess for each column: its heading matched to a field key, label or common name; each field used once. */
export const guessPeopleFields = (headers) => {
  const seen = new Set();
  return headers.map((h) => {
    const k = squash(h);
    const f = PEOPLE_FIELDS.find((x) => squash(x.value) === k || squash(x.label) === k)?.value || ALIASES[k] || '';
    if (!f || seen.has(f)) return '';
    seen.add(f);
    return f;
  });
};

/** A file as { headers, rows: string[][] }: Excel through readXlsx, anything else as CSV; template note rows left out. */
async function readSheet(file) {
  if (/\.xlsx$/i.test(file.name)) return readXlsx(file, { skipComments: true });
  const { headers, rows } = parseCsv(await readFileText(file), { skipComments: true });
  return { headers, rows: rows.map((o) => headers.map((h) => o[h] ?? '')) };
}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const rows = (n) => `${n} ${n === 1 ? 'row' : 'rows'}`;

export default function MoveToClor() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getPayrollSwitch());
      setError('');
    } catch (e) {
      setError(errorWords(e, 'open Move your payroll to CLOR'));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const undo = async (step, batch) => {
    const { noun } = STEPS[step.key];
    const ok = await confirmDialog({
      title: `Undo the ${noun} import?`,
      message: `What it added is removed and what it changed is put back. Rows someone changed since are left as they are. This can be done until ${when(batch.undoUntil)}.`,
      confirmLabel: 'Undo import',
    });
    if (!ok) return;
    setBusy(batch.id);
    try {
      const r = await undoPayrollSwitchBatch(batch.id);
      const left = r.skipped?.length || 0;
      notify.success(
        `Import undone: ${rows(r.restored)} put back, ${rows(r.removed)} removed.` +
          (left ? ` ${left === 1 ? '1 row was' : `${left} rows were`} changed by someone since and ${left === 1 ? 'was' : 'were'} left as it is.` : '')
      );
      load();
    } catch (e) {
      notify.error(errorWords(e, 'undo the import'));
    } finally {
      setBusy('');
    }
  };

  const title = 'Move your payroll to CLOR';
  if (error) {
    return (
      <div className="space-y-3">
        <PageHeader entity="settings" title={title} />
        <div className="px-5 lg:px-7 pb-8 max-w-3xl">
          <LoadFailed message={error} onRetry={load} />
        </div>
      </div>
    );
  }
  if (!data) return <SkeletonCard lines={4} />;

  const done = data.steps.filter((s) => s.status === 'done').length;
  return (
    <div className="space-y-3">
      <PageHeader entity="settings" title={title} description={`${done} of ${data.steps.length} done`} />
      <div className="px-5 lg:px-7 pb-8 max-w-3xl">
        <ol className="ui-list-surface overflow-hidden divide-y" style={{ borderColor: 'rgb(var(--border))' }}>
          {data.steps.map((step, i) => {
            const meta = STEPS[step.key] || { title: step.key, words: '', noun: step.key };
            const b = step.lastBatch;
            const isDone = step.status === 'done';
            return (
              <li key={step.key} className="flex items-start gap-3 px-4 py-3">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 shrink-0 inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border text-xs font-semibold tabular-nums ${
                    isDone ? 'border-[rgb(var(--pos))] text-[rgb(var(--pos))]' : 'border-[rgb(var(--border-field))] text-[rgb(var(--fg-muted))]'
                  }`}
                >
                  {isDone ? <Check size={13} aria-hidden="true" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-medium">{meta.title}</h2>
                    {/* Done is what a step should be; only an undone step carries a tag. */}
                    {step.status === 'undone' ? <span className="ui-pill ui-pill-neutral">Undone</span> : <span className="sr-only">{STATUS_WORDS[step.status] || step.status}</span>}
                  </div>
                  <p className="ui-caption">{meta.words}</p>
                  {b ? (
                    <p className="ui-caption">
                      Last import {when(b.createdAt)}: {b.created} added, {b.updated} changed
                      {b.undoneAt ? `, undone ${when(b.undoneAt)}` : b.canUndo ? `. Can be undone until ${when(b.undoUntil)}.` : ''}
                    </p>
                  ) : null}
                  {step.status === 'incomplete' && step.missing?.length ? (
                    <p className="ui-caption" role="status">
                      Payroll details are still missing for {step.missing.map((m) => (m.code ? `${m.name} (${m.code})` : m.name)).join(', ')}. Import the file again to fill them.
                    </p>
                  ) : null}
                  {step.key === 'people' && importing ? (
                    <PeopleImport
                      onClose={() => setImporting(false)}
                      onDone={() => {
                        setImporting(false);
                        load();
                      }}
                    />
                  ) : null}
                </div>
                {step.key === 'people' && !importing ? (
                  <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm shrink-0" onClick={() => setImporting(true)}>
                    {step.status === 'done' ? 'Import more' : 'Import people'}
                  </button>
                ) : null}
                {b?.canUndo ? (
                  <button
                    type="button"
                    className="ui-btn ui-btn-secondary ui-btn-sm shrink-0"
                    aria-label={`Undo ${meta.noun} import`}
                    aria-busy={busy === b.id || undefined}
                    disabled={!!busy}
                    onClick={() => undo(step, b)}
                  >
                    Undo
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/**
 * The People step: pick the file, match its columns, check every row, then
 * import. PAN and bank numbers come back masked unless the caller may see
 * them in full; a changed bank account on file waits for approval.
 */
function PeopleImport({ onClose, onDone }) {
  const [sheet, setSheet] = useState(null);
  const [mapping, setMapping] = useState([]);
  const [saved, setSaved] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSwitchMappings('people').then((r) => setSaved(r.mappings || [])).catch(() => setSaved([]));
  }, []);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const read = await readSheet(file);
      const rows = (read.rows || []).filter((r) => r.some((c) => String(c ?? '').trim()));
      if (!rows.length) return notify.error('That file has no rows under its heading row.');
      setPreview(null);
      setMapping([]);
      setSheet({ name: file.name, headers: read.headers, rows });
    } catch (err) {
      notify.error(errorWords(err, 'read the file'));
    }
  };

  const mappedRows = () => sheet.rows.map((r) => Object.fromEntries(mapping.map((k, i) => [k, String(r[i] ?? '').trim()]).filter(([k]) => k)));

  const run = async (dryRun) => {
    setBusy(true);
    try {
      const r = await importSwitchPeople(mappedRows(), dryRun);
      if (dryRun) return setPreview(r);
      const missing = r.incomplete?.length || 0;
      if (missing) notify.error(`${r.imported - missing} imported. Payroll details could not be saved for ${missing === 1 ? '1 person' : `${missing} people`}; import the file again to fill them.`);
      else notify.success(`${r.imported === 1 ? '1 person' : `${r.imported} people`} imported${r.failed ? `; ${r.failed} ${r.failed === 1 ? 'row' : 'rows'} left out` : ''}.`);
      onDone();
    } catch (err) {
      notify.error(errorWords(err, dryRun ? 'check the file' : 'import the people'));
    } finally {
      setBusy(false);
    }
  };

  const saveMapping = async (name, m) => {
    try {
      const r = await saveSwitchMapping({ name, kind: 'people', mapping: m });
      setSaved((list) => [...list, r.mapping]);
      notify.success(`Mapping "${name}" saved.`);
    } catch (err) {
      notify.error(errorWords(err, 'save the mapping'));
    }
  };

  const hasName = mapping.includes('name');
  const ok = preview ? preview.results.filter((x) => x.ok).length : 0;
  return (
    <div className="mt-3 space-y-3">
      <label className="ui-field">
        <span className="ui-label">File of people (Excel or CSV)</span>
        <input type="file" accept=".csv,.xlsx" className="ui-input" onChange={pick} />
      </label>
      {sheet ? (
        <>
          <ColumnMapper
            headers={sheet.headers}
            rows={sheet.rows}
            fields={PEOPLE_FIELDS}
            value={mapping}
            onChange={(m) => {
              setMapping(m);
              setPreview(null);
            }}
            guess={guessPeopleFields}
            savedMappings={saved}
            onSaveMapping={saveMapping}
          />
          {!hasName ? <p className="ui-caption">Match a column to Name to go on.</p> : null}
        </>
      ) : null}
      {preview ? (
        <div className="space-y-2">
          <p className="ui-caption">
            {ok} of {preview.results.length} {preview.results.length === 1 ? 'row is' : 'rows are'} ready to import.
          </p>
          <div className="ui-table-scroll">
            <table className="ui-table w-full">
              <thead>
                <tr><th scope="col">Row</th><th scope="col">Person</th><th scope="col">Result</th><th scope="col">Reason</th></tr>
              </thead>
              <tbody className="ui-rows">
                {preview.results.map((x) => (
                  <tr key={x.row}>
                    <td className="tabular-nums">{x.row}</td>
                    <td>{x.name}{x.code ? <span className="ui-caption"> {x.code}</span> : null}</td>
                    <td>{!x.ok ? <span className="ui-pill ui-pill-neg">Left out</span> : x.action === 'UPDATE' ? 'Updates' : 'Adds'}</td>
                    <td className="ui-caption">{x.error || x.note || x.warning || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {preview ? (
          <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !ok} aria-busy={busy || undefined} onClick={() => run(false)}>
            Import {ok === 1 ? '1 person' : `${ok} people`}
          </button>
        ) : sheet ? (
          <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !hasName} aria-busy={busy || undefined} onClick={() => run(true)}>
            Check the file
          </button>
        ) : null}
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
