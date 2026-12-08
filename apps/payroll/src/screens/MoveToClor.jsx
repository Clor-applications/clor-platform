import React, { useCallback, useEffect, useState } from 'react';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { Check } from '@ui/components/ui/lineIcons';
import { PageHeader, SkeletonCard } from '@ui/components/ui/Primitives';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { errorWords } from '@ui/utils/errorWords';
import ColumnMapper from '@ui/components/ColumnMapper';
import { parseCsv, readFileText } from '@ui/utils/csv';
import { readXlsx } from '@ui/utils/xlsx';
import { moneyCell, rupees } from '@ui/utils/money';

import {
  acceptSwitchDifference,
  getPayrollSwitch,
  getSwitchCheck,
  runSwitchCheck,
  importSwitchPeople,
  importSwitchYtd,
  listSwitchComponents,
  listSwitchMappings,
  previewSwitchSalaries,
  saveSwitchMapping,
  saveSwitchSalaries,
  undoPayrollSwitchBatch,
} from '../api/payrollSwitch';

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
  const [building, setBuilding] = useState(false);
  const [bringingYtd, setBringingYtd] = useState(false);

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
                  {step.key === 'salaries' && building ? (
                    <SalariesImport
                      onClose={() => setBuilding(false)}
                      onDone={() => {
                        setBuilding(false);
                        load();
                      }}
                    />
                  ) : null}
                  {step.key === 'check' ? <CheckStep registerStored={data.registerStored} onChange={load} /> : null}
                  {step.key === 'ytd' && bringingYtd ? (
                    <YtdImport
                      registerMonth={data.registerMonth}
                      onClose={() => setBringingYtd(false)}
                      onDone={() => {
                        setBringingYtd(false);
                        load();
                      }}
                    />
                  ) : null}
                </div>
                {step.key === 'ytd' && !bringingYtd ? (
                  <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm shrink-0" onClick={() => setBringingYtd(true)}>
                    {step.status === 'done' ? 'Import again' : 'Bring in year-to-date'}
                  </button>
                ) : null}
                {step.key === 'salaries' && !building && !b?.canUndo ? (
                  <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm shrink-0" onClick={() => setBuilding(true)}>
                    Bring in salaries
                  </button>
                ) : null}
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

/* ------------------------------------------------------------------------ */
/* The Salaries step (plan U4).                                             */
/* ------------------------------------------------------------------------ */

const REGISTER_FIXED = [
  { value: 'employeeCode', label: 'Employee ID' },
  { value: 'gross', label: 'Gross pay' },
  { value: 'net', label: 'Net pay' },
];
const REG_ALIASES = { employeeid: 'employeeCode', employeecode: 'employeeCode', empid: 'employeeCode', empcode: 'employeeCode', gross: 'gross', grosspay: 'gross', grosssalary: 'gross', grossearnings: 'gross', net: 'net', netpay: 'net', netsalary: 'net', takehome: 'net' };
const lastMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const ruleWords = (r) => (r ? `${Number(r.percentage)}% of ${r.base === 'BASIC' ? 'basic' : 'gross'}` : 'Each person’s own amount');
const names = (list) => {
  const shown = list.slice(0, 5).map((d) => `${d.name} (${d.code})`);
  return list.length > 5 ? `${shown.join(', ')} and ${list.length - 5} more` : shown.join(', ');
};

/**
 * Register columns mapped to fields; component columns become `lines`. Only
 * mapped pay columns leave the browser: PAN, bank and every unmapped column
 * are dropped here, before upload.
 */
export function registerRowsOf(rows, mapping) {
  return rows.map((r) => {
    const out = { employeeCode: '', lines: {}, gross: null, net: null };
    mapping.forEach((k, i) => {
      if (!k) return;
      const v = String(r[i] ?? '').trim();
      if (k === 'employeeCode') out.employeeCode = v;
      else if (k === 'gross' || k === 'net') out[k] = v === '' ? null : Number(v.replace(/[,₹\s]/g, ''));
      else if (k.startsWith('c:') && v !== '') out.lines[k.slice(2)] = Number(v.replace(/[,₹\s]/g, ''));
    });
    return out;
  });
}

/**
 * The Salaries step: pick last month's payslip register, pair its columns
 * with employee ID, gross, net and CLOR's components, confirm the suggested
 * rules, see each person's register against CLOR, then save.
 */
function SalariesImport({ onClose, onDone }) {
  const [sheet, setSheet] = useState(null);
  const [mapping, setMapping] = useState([]);
  const [saved, setSaved] = useState([]);
  const [components, setComponents] = useState([]);
  const [month, setMonth] = useState(lastMonth);
  const [preview, setPreview] = useState(null);
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSwitchMappings('register').then((r) => setSaved(r.mappings || [])).catch(() => setSaved([]));
    listSwitchComponents().then((r) => setComponents(r.components || [])).catch(() => setComponents([]));
  }, []);

  const fields = [...REGISTER_FIXED, ...components.map((c) => ({ value: `c:${c.code}`, label: c.name }))];
  const guess = (headers) => {
    const seen = new Set();
    return headers.map((h) => {
      const k = squash(h);
      const f = REG_ALIASES[k] || fields.find((x) => squash(x.label) === k || (x.value.startsWith('c:') && squash(x.value.slice(2)) === k))?.value || '';
      if (!f || seen.has(f)) return '';
      seen.add(f);
      return f;
    });
  };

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

  const rulesOf = (p = preview) => (p?.suggestions || []).filter((s) => s.rule).map((s) => ({ componentCode: s.componentCode, accepted: answers[s.componentCode] !== false }));

  const check = async (rules) => {
    setBusy(true);
    try {
      const r = await previewSwitchSalaries({ registerRows: registerRowsOf(sheet.rows, mapping), month, ...(rules ? { rules } : {}) });
      setPreview(r);
    } catch (err) {
      notify.error(errorWords(err, 'check the register'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (code) => {
    const next = { ...answers, [code]: answers[code] === false };
    setAnswers(next);
    const rules = (preview?.suggestions || []).filter((s) => s.rule).map((s) => ({ componentCode: s.componentCode, accepted: next[s.componentCode] !== false }));
    await check(rules);
  };

  const save = async () => {
    setBusy(true);
    try {
      const r = await saveSwitchSalaries({ registerRows: registerRowsOf(sheet.rows, mapping), month, rules: rulesOf() });
      notify.success(`Salaries saved for ${r.ok === 1 ? '1 person' : `${r.ok} people`}${r.failed ? `; ${r.failed} ${r.failed === 1 ? 'row' : 'rows'} left out` : ''}.`);
      onDone();
    } catch (err) {
      notify.error(errorWords(err, 'save the salaries'));
    } finally {
      setBusy(false);
    }
  };

  const saveMapping = async (name, m) => {
    try {
      const r = await saveSwitchMapping({ name, kind: 'register', mapping: m });
      setSaved((list) => [...list, r.mapping]);
      notify.success(`Mapping "${name}" saved.`);
    } catch (err) {
      notify.error(errorWords(err, 'save the mapping'));
    }
  };

  const ready = mapping.includes('employeeCode') && mapping.some((k) => k?.startsWith('c:'));
  const ok = preview ? preview.ok : 0;
  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-3">
        <label className="ui-field">
          <span className="ui-label">Payslip register (Excel or CSV)</span>
          <input type="file" accept=".csv,.xlsx" className="ui-input" onChange={pick} />
        </label>
        <label className="ui-field">
          <span className="ui-label">Month of the register</span>
          <input type="month" className="ui-input" value={month} onChange={(e) => { setMonth(e.target.value); setPreview(null); }} />
        </label>
      </div>
      {sheet ? (
        <>
          <ColumnMapper
            headers={sheet.headers}
            rows={sheet.rows}
            fields={fields}
            value={mapping}
            onChange={(m) => {
              setMapping(m);
              setPreview(null);
            }}
            guess={guess}
            savedMappings={saved}
            onSaveMapping={saveMapping}
          />
          {!ready ? <p className="ui-caption">Match a column to Employee ID and at least one pay column to a component to go on. PAN, bank and columns left unmatched are not sent.</p> : null}
        </>
      ) : null}
      {preview ? (
        <>
          <section aria-label="Suggested rules" className="space-y-2">
            <h3 className="text-sm font-medium">Suggested rules</h3>
            <p className="ui-caption">Turn off a rule to keep each person’s own amount for that component instead. People a rule does not fit keep their own amount.</p>
            <div className="ui-table-scroll">
              <table className="ui-table w-full">
                <thead>
                  <tr><th scope="col">Component</th><th scope="col">Rule</th><th scope="col">Fits</th><th scope="col">Who differs</th><th scope="col">Use</th></tr>
                </thead>
                <tbody className="ui-rows">
                  {preview.suggestions.map((s) => (
                    <tr key={s.componentCode}>
                      <td>{s.name}</td>
                      <td>{ruleWords(s.rule)}</td>
                      <td className="tabular-nums">{s.rule ? `Fits ${s.fits} of ${s.of}` : 'No common share'}</td>
                      <td className="ui-caption">{s.rule && s.differ.length ? names(s.differ) : ''}</td>
                      <td>
                        {s.rule ? (
                          <label className="inline-flex items-center gap-2">
                            <input type="checkbox" checked={answers[s.componentCode] !== false} disabled={busy} onChange={() => toggle(s.componentCode)} aria-label={`Use ${ruleWords(s.rule)} for ${s.name}`} />
                            <span className="sr-only">Use</span>
                          </label>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section aria-label="Register against CLOR" className="space-y-2">
            <h3 className="text-sm font-medium">Register against CLOR</h3>
            <p className="ui-caption">
              {ok} of {preview.results.length} {preview.results.length === 1 ? 'person is' : 'people are'} ready
              {preview.belowMinimumWage ? `; ${preview.belowMinimumWage} below the minimum wage` : ''}. Deductions are worked out by CLOR and compared at the check step.
            </p>
            <div className="ui-table-scroll">
              <table className="ui-table w-full">
                <thead>
                  <tr><th scope="col">Person</th><th scope="col" className="ui-col-amount">Register gross</th><th scope="col" className="ui-col-amount">CLOR gross</th><th scope="col">Result</th></tr>
                </thead>
                <tbody className="ui-rows">
                  {preview.results.map((x) => (
                    <tr key={x.row}>
                      <td>{x.name || x.employeeCode}{x.name ? <span className="ui-caption"> {x.employeeCode}</span> : null}</td>
                      <td className="ui-col-amount">{x.ok ? moneyCell(x.registerGross) : ''}</td>
                      <td className="ui-col-amount">{x.ok ? moneyCell(x.clorGross) : ''}</td>
                      <td className="ui-caption">
                        {!x.ok ? (
                          <><span className="ui-pill ui-pill-neg">Left out</span> {x.error}</>
                        ) : x.minimumWage ? (
                          <><span className="ui-pill ui-pill-warn">Below minimum wage</span> {x.minimumWage.message}</>
                        ) : !x.matches ? (
                          <><span className="ui-pill ui-pill-warn">Differs</span> {x.lines.filter((l) => Math.abs(l.register - l.clor) > 1).map((l) => `${l.code} ${rupees(l.register)} in the register, ${rupees(l.clor)} in CLOR`).join('; ')}</>
                        ) : (
                          'Matches'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {preview ? (
          <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !ok} aria-busy={busy || undefined} onClick={save}>
            Save salaries
          </button>
        ) : sheet ? (
          <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !ready || !month} aria-busy={busy || undefined} onClick={() => check()}>
            Check the register
          </button>
        ) : null}
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* The Year-to-date step (plan U5): totals paid before CLOR, as totals.     */
/* ---------------------------------------------------------------------- */

/* Server openingYtd.ts OPENING_FIELDS, with the employee code, the month the totals run to and a note. */
const YTD_MONEY = [
  ['grossPay', 'Gross pay'], ['taxablePay', 'Taxable pay'], ['tds', 'Income tax deducted'], ['professionalTax', 'Professional tax'],
  ['employeePf', 'Employee PF'], ['basicDa', 'Basic and DA'], ['hraReceived', 'HRA received'], ['employerNps', 'Employer NPS'],
];
const YTD_FIELDS = [['code', 'Employee ID'], ...YTD_MONEY, ['throughMonth', 'Totals run to (month)'], ['note', 'Note']].map(([value, label]) => ({ value, label }));
const YTD_ALIASES = {
  employeeid: 'code', employeecode: 'code', empid: 'code', empcode: 'code', code: 'code', gross: 'grossPay', grosssalary: 'grossPay', grossearnings: 'grossPay',
  taxable: 'taxablePay', taxableincome: 'taxablePay', tds: 'tds', incometax: 'tds', pt: 'professionalTax', pf: 'employeePf', epf: 'employeePf', employeepf: 'employeePf',
  basic: 'basicDa', basicda: 'basicDa', hra: 'hraReceived', nps: 'employerNps', through: 'throughMonth', throughmonth: 'throughMonth', upto: 'throughMonth', month: 'throughMonth', note: 'note', notes: 'note', remarks: 'note',
};
/** First guess for each column of a year-to-date file; each field used once. */
export const guessYtdFields = (headers) => {
  const seen = new Set();
  return headers.map((h) => {
    const k = squash(h);
    const f = YTD_FIELDS.find((x) => squash(x.value) === k || squash(x.label) === k)?.value || YTD_ALIASES[k] || '';
    if (!f || seen.has(f)) return '';
    seen.add(f);
    return f;
  });
};

const monthName = (ym) => (ym ? new Date(`${ym}-01T00:00:00`).toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '');

/**
 * The Year-to-date step: pick the file of totals, match its columns, check
 * every row, then import. All or nothing, as the import has always been: the
 * import opens only when every row is right.
 */
function YtdImport({ registerMonth, onClose, onDone }) {
  const [sheet, setSheet] = useState(null);
  const [mapping, setMapping] = useState([]);
  const [saved, setSaved] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSwitchMappings('ytd').then((r) => setSaved(r.mappings || [])).catch(() => setSaved([]));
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
      const r = await importSwitchYtd(mappedRows(), dryRun);
      if (dryRun) return setPreview(r);
      notify.success(`Year-to-date totals saved for ${r.saved === 1 ? '1 person' : `${r.saved} people`}.`);
      onDone();
    } catch (err) {
      notify.error(errorWords(err, dryRun ? 'check the file' : 'import the totals'));
    } finally {
      setBusy(false);
    }
  };

  const saveMapping = async (name, m) => {
    try {
      const r = await saveSwitchMapping({ name, kind: 'ytd', mapping: m });
      setSaved((list) => [...list, r.mapping]);
      notify.success(`Mapping "${name}" saved.`);
    } catch (err) {
      notify.error(errorWords(err, 'save the mapping'));
    }
  };

  const ready = mapping.includes('code') && mapping.includes('grossPay') && mapping.includes('throughMonth');
  const ok = preview ? preview.results.filter((x) => x.ok).length : 0;
  const bad = preview ? preview.results.length - ok : 0;
  return (
    <div className="mt-3 space-y-3">
      <p className="ui-caption">
        One row per person: the totals paid and deducted from April up to {registerMonth ? `the month before ${monthName(registerMonth)}, the register you brought in` : 'the month before your first payroll in CLOR'}.
      </p>
      <label className="ui-field">
        <span className="ui-label">Year-to-date totals (Excel or CSV)</span>
        <input type="file" accept=".csv,.xlsx" className="ui-input" onChange={pick} />
      </label>
      {sheet ? (
        <>
          <ColumnMapper
            headers={sheet.headers}
            rows={sheet.rows}
            fields={YTD_FIELDS}
            value={mapping}
            onChange={(m) => {
              setMapping(m);
              setPreview(null);
            }}
            guess={guessYtdFields}
            savedMappings={saved}
            onSaveMapping={saveMapping}
          />
          {!ready ? <p className="ui-caption">Match columns to Employee ID, Gross pay and Totals run to (month) to go on.</p> : null}
        </>
      ) : null}
      {preview ? (
        <div className="space-y-2">
          <p className="ui-caption">
            {ok} of {preview.results.length} {preview.results.length === 1 ? 'row is' : 'rows are'} ready.
            {bad ? ' Nothing is saved until every row is right: correct the file and check it again.' : ''}
          </p>
          <div className="ui-table-scroll">
            <table className="ui-table w-full">
              <thead>
                <tr>
                  <th scope="col">Row</th><th scope="col">Person</th><th scope="col">Result</th>
                  <th scope="col" className="ui-col-amount">Gross pay</th><th scope="col" className="ui-col-amount">Income tax</th><th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {preview.results.map((x) => (
                  <tr key={x.row}>
                    <td className="tabular-nums">{x.row}</td>
                    <td>{x.name}{x.code ? <span className="ui-caption"> {x.code}</span> : null}</td>
                    <td>{!x.ok ? <span className="ui-pill ui-pill-neg">Wrong</span> : x.action === 'change' ? 'Replaces' : 'Adds'}</td>
                    <td className="ui-col-amount">{x.ok ? moneyCell(x.figures?.grossPay) : ''}</td>
                    <td className="ui-col-amount">{x.ok ? moneyCell(x.figures?.tds) : ''}</td>
                    <td className="ui-caption">{x.error || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {sheet && (!preview || bad) ? (
          <button type="button" className={`ui-btn ${preview ? 'ui-btn-secondary' : 'ui-btn-primary'}`} disabled={busy || !ready} aria-busy={busy || undefined} onClick={() => run(true)}>
            Check the file
          </button>
        ) : null}
        {preview ? (
          <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !ok || !!bad} aria-busy={busy || undefined} onClick={() => run(false)}>
            Import {ok === 1 ? '1 person' : `${ok} people`}
          </button>
        ) : null}
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* The Check step (plan U6): the register's month worked out again.        */
/* ---------------------------------------------------------------------- */

const REASON_WORDS = { rounding: 'Rounding', 'mid-month joiner': 'Mid-month joiner', 'missing component': 'Missing component' };

/**
 * Run the check, then each difference with its likely reason, accepted with a
 * note or fixed (fixed ones are gone after the next run). The test run is
 * never paid. Until nothing is open, the first real payroll is not approved.
 */
function CheckStep({ registerStored, onChange }) {
  const [check, setCheck] = useState(null);
  const [running, setRunning] = useState(false);
  const [noting, setNoting] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    getSwitchCheck()
      .then((r) => live && setCheck(r))
      .catch(() => live && setCheck(null));
    return () => {
      live = false;
    };
  }, []);

  const run = async () => {
    setRunning(true);
    try {
      setCheck(await runSwitchCheck());
      onChange?.();
    } catch (e) {
      notify.error(errorWords(e, 'run the check'));
    } finally {
      setRunning(false);
    }
  };

  const accept = async (key) => {
    if (!note.trim()) return notify.error('Say why this difference stands. The note stays on record.');
    setSaving(true);
    try {
      setCheck(await acceptSwitchDifference(key, note.trim()));
      setNoting('');
      setNote('');
      onChange?.();
    } catch (e) {
      notify.error(errorWords(e, 'accept the difference'));
    } finally {
      setSaving(false);
    }
  };

  const ran = Boolean(check?.run);
  const list = check?.current ? check.differences : [];
  return (
    <div className="mt-3 space-y-3">
      <p className="ui-caption">The test run is only for this check. It is never paid, sent to the bank or posted to the books.</p>
      {ran && check.stale ? <p className="ui-caption" role="status">The test run has been calculated again since the last check. Run the check again.</p> : null}
      {ran && check.current ? (
        <p className="ui-caption" role="status">
          {check.total ? `${check.total} ${check.total === 1 ? 'difference' : 'differences'}, ${check.open} open` : 'No differences'}
        </p>
      ) : null}
      {list.length ? (
        <div className="ui-table-scroll">
          <table className="ui-table w-full">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Component</th>
                <th scope="col" className="ui-col-amount">Register</th>
                <th scope="col" className="ui-col-amount">CLOR</th>
                <th scope="col" className="ui-col-amount">Difference</th>
                <th scope="col">Likely reason</th>
                <th scope="col"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.key}>
                  <td>
                    {d.name}
                    {d.employeeCode && d.employeeCode !== d.name ? <span className="ui-caption"> {d.employeeCode}</span> : null}
                  </td>
                  <td>{d.componentName}</td>
                  <td className="ui-col-amount">{d.register === null ? '—' : moneyCell(d.register, { zero: true })}</td>
                  <td className="ui-col-amount">{d.clor === null ? '—' : moneyCell(d.clor, { zero: true })}</td>
                  <td className="ui-col-amount">{moneyCell(d.difference)}</td>
                  <td>{REASON_WORDS[d.reason] || '—'}</td>
                  <td>
                    {d.accepted ? (
                      <span className="ui-caption">Accepted: {d.accepted.note}</span>
                    ) : noting === d.key ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="sr-only" htmlFor={`note-${d.key}`}>Why this difference stands</label>
                        <input id={`note-${d.key}`} className="ui-input" value={note} maxLength={300} placeholder="Why it stands" onChange={(e) => setNote(e.target.value)} />
                        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={saving} aria-busy={saving || undefined} onClick={() => accept(d.key)}>
                          Accept
                        </button>
                        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={saving} onClick={() => { setNoting(''); setNote(''); }}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" aria-label={`Accept ${d.componentName} difference for ${d.name}`} onClick={() => { setNoting(d.key); setNote(''); }}>
                        Accept with note
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {ran && check.current && check.total ? <p className="ui-caption">To fix a difference, correct it in CLOR (the salary, a component or the year-to-date totals) and run the check again.</p> : null}
      <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={running || !registerStored} aria-busy={running || undefined} onClick={run}>
        {ran ? 'Run the check again' : 'Run the check'}
      </button>
      {!registerStored && !ran ? <p className="ui-caption">Bring in salaries from your payslip register first; the check compares CLOR with it.</p> : null}
    </div>
  );
}
