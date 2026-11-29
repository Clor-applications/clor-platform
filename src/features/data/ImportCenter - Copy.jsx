import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileUp, Upload, ChevronLeft, Search, Eye, FileText, XCircle } from 'lucide-react';

import {
  commitImport,
  downloadTemplate,
  listImportSpecs,
  stageImport,
  validateImport,
} from '../../api/imports';
import { PageHeader, Spinner } from '../../components/ui/Primitives';
import { useFeatures } from '../../permissions/useFeatures';
import { setFeatures } from '../../api/features';
import Modal from '../../components/ui/Modal';
import Drawer from '../../components/ui/Drawer';
import { csvSafeValue, parseCsv, downloadCsv } from '../../utils/csv';
import { formatMoney } from '../../utils/money';
import { getVisibleCustomFields } from '../../utils/invoicePrefs';

/**
 * Document import — requirements 15 and 16.
 *
 * The screen follows the server's three steps rather than hiding them behind
 * one button: choose and stage, see every problem, then commit. Hiding the
 * middle step is what produces an import nobody trusts.
 */

const saveTextAsFile = (text, filename) => {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

/**
 * Keep only the columns that were asked for, in the template's own order.
 *
 * Required columns stay whatever the choice was: a file without them cannot be
 * checked, let alone imported, so offering to leave them out would be offering
 * a file that fails.
 */
export const narrowTemplate = (text, keys) => {
  const wanted = new Set((Array.isArray(keys) ? keys : []).map(String));
  if (!wanted.size) return text;

  const lines = String(text || '').split(/\r?\n/);
  if (!lines.length) return text;

  const split = (line) => line.split(',');
  const header = split(lines[0]);
  const keepAt = header.map((h, i) => (wanted.has(h.trim()) ? i : -1)).filter((i) => i >= 0);
  if (!keepAt.length || keepAt.length === header.length) return text;

  return lines
    .map((line, i) => {
      if (i > 0 && !line.trim()) return line;
      const cells = split(line);
      /* Rebuilt cells go back through the guard, the same as any other CSV this
         product writes — a template is a file a spreadsheet will open. */
      return keepAt.map((at) => csvSafeValue(cells[at] ?? '')).join(',');
    })
    .join('\n');
};

export function buildImportReviewRows(csv, groupBy, issues, validated, failures = [], committed = false) {
  const groups = new Map();
  const problems = new Map(issues.map((issue) => [issue.rowNumber, issue.error]));
  parseCsv(csv).rows.forEach((raw, index) => {
    const data = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key.toLowerCase().trim(), value]));
    const number = data[groupBy] || `Line ${index + 2}`;
    if (!groups.has(number)) groups.set(number, { number, date: data.date || '', customer: data.customer_name || data.vendor_name || '', amount: 0, gst: 0, hasGst: false, remarks: [], lines: [] });
    const row = groups.get(number);
    const numeric = (value) => Number(String(value || '').replace(/[, ]/g, '')) || 0;
    const taxable = numeric(data.quantity) * numeric(data.rate) * (1 - numeric(data.discount_pct) / 100);
    row.amount += data.amount ? numeric(data.amount) : taxable;
    if (data.gst_rate !== undefined && data.gst_rate !== '') {
      row.gst += taxable * numeric(data.gst_rate) / 100;
      row.hasGst = true;
    }
    row.lines.push({ line: index + 2, data });
    if (problems.has(index + 2)) row.remarks.push(`Line ${index + 2}: ${problems.get(index + 2)}`);
  });
  return [...groups.values()].map((row) => {
    const failure = failures.find((item) => item.group === row.number);
    if (failure) row.remarks.push(failure.error);
    return { ...row, status: row.remarks.length ? 'Errors' : committed ? 'Imported' : validated ? 'Ready' : 'Needs Review' };
  });
}

export default function ImportCenter({ onBack = null, initialDocType = '', currentCompany = null }) {
  /*
   * Import is an opt-in feature, and the screen behaved as though it were not:
   * the file was pasted, checked, and only then did the server say the whole
   * thing was switched off. Say it before any of that work is done, and say
   * where to switch it on.
   */
  const { isEnabled, reload } = useFeatures();
  const importsOn = isEnabled('imports');
  const [specs, setSpecs] = useState([]);
  const [docType, setDocType] = useState('');
  /*
   * Which columns the template carries.
   *
   * A template with every column on it is a spreadsheet somebody has to prune
   * before they can start, and the columns they do not need are the ones they
   * fill in wrongly. Required columns are always in it — a file without them
   * cannot be checked, let alone imported.
   */
  const [chosenColumns, setChosenColumns] = useState([]);
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');

  const [batch, setBatch] = useState(null);
  const [issues, setIssues] = useState([]);
  const [result, setResult] = useState(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);
  const [reviewStatus, setReviewStatus] = useState('All');
  const [query, setQuery] = useState('');
  const [viewingRow, setViewingRow] = useState(null);

  const invoiceCustomFields = useMemo(
    () => String(docType).toUpperCase() === 'INVOICE' ? getVisibleCustomFields(currentCompany, 'invoice') : [],
    [currentCompany, docType]
  );
  const spec = useMemo(() => {
    const base = specs.find((s) => s.docType === docType) || null;
    if (!base || !invoiceCustomFields.length) return base;
    return {
      ...base,
      columns: base.columns.concat(invoiceCustomFields.map((field) => ({
        key: `custom_${field.key}`,
        label: field.label,
        required: Boolean(field.required),
        hint: 'Invoice custom field',
        sample: '',
      }))),
    };
  }, [specs, docType, invoiceCustomFields]);
  const reviewRows = useMemo(() => buildImportReviewRows(csv, spec?.groupBy || 'invoice_no', issues, Boolean(batch), result?.failures || [], batch?.status === 'COMMITTED'), [csv, spec, issues, batch, result]);
  const reviewCounts = Object.fromEntries(['All', 'Ready', 'Needs Review', 'Errors', 'Imported'].map((status) => [status, status === 'All' ? reviewRows.length : reviewRows.filter((row) => row.status === status).length]));
  const visibleRows = reviewRows.filter((row) => (reviewStatus === 'All' || row.status === reviewStatus) && `${row.number} ${row.customer} ${row.date} ${row.amount} ${row.remarks.join(' ')}`.toLowerCase().includes(query.toLowerCase()));

  /* A new document type brings its own columns; start with all of them. */
  useEffect(() => {
    setChosenColumns((spec?.columns || []).map((c) => c.key));
  }, [spec]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await listImportSpecs();
        if (cancelled) return;
        setSpecs(data?.specs || []);
        const wanted = String(initialDocType || 'INVOICE').toUpperCase();
        const known = (data?.specs || []).some((sp) => String(sp.docType).toUpperCase() === wanted);
        setDocType(known ? wanted : data?.specs?.[0]?.docType || '');
        setError('');
      } catch (e) {
        if (!cancelled) setError(String(e?.message || 'Could not load import types.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Any new file invalidates whatever was staged before it. */
  const resetRun = () => {
    setBatch(null);
    setIssues([]);
    setResult(null);
  };

  const onPickFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const contents = await file.text();
    setCsv(contents);
    resetRun();
    // The header button is the entry point: once a file is chosen, start the
    // same stage/validation pipeline immediately instead of showing another
    // intermediate upload card.
    setBusy(true);
    try {
      const staged = await stageImport({ docType, csv: contents, fileName: file.name });
      const checked = await validateImport(staged.batch.id);
      setBatch(checked.batch);
      setIssues(checked.issues || []);
      setResult(null);
      setReviewStatus('All');
      setError('');
    } catch (err) {
      setError(String(err?.message || 'Could not read that file.'));
      setBatch(null);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const onTemplate = async () => {
    setBusy(true);
    try {
      const text = await downloadTemplate(docType);
      /*
       * The server writes every column; the person asked for some of them. The
       * file is narrowed here rather than by a second server route, because
       * which columns somebody wants is a property of the moment, not of the
       * document type.
       */
      // Templates are complete by design: users can fill the downloaded file
      // immediately without a second field-selection step.
      let template = text;
      if (String(docType).toUpperCase() === 'INVOICE' && invoiceCustomFields.length) {
        const customHeaders = invoiceCustomFields.map((field) => csvSafeValue(`custom_${field.key}`));
        const customBlank = invoiceCustomFields.map(() => '');
        const lines = template.split(/\r?\n/);
        lines[0] = `${lines[0]},${customHeaders.join(',')}`;
        if (lines.length > 1) lines[1] = `${lines[1] || ''},${customBlank.join(',')}`;
        template = lines.join('\n');
      }
      const filename = String(docType).toUpperCase() === 'INVOICE'
        ? 'Sales invoice template.csv'
        : `${docType.toLowerCase()}-template.csv`;
      saveTextAsFile(template, filename);
      setError('');
    } catch (e) {
      setError(String(e?.message || 'Could not download the template.'));
    } finally {
      setBusy(false);
    }
  };

  const chooseImportFile = () => fileInputRef.current?.click();

  const onStageAndValidate = async () => {
    setBusy(true);
    try {
      const staged = await stageImport({ docType, csv, fileName: fileName || null });
      const checked = await validateImport(staged.batch.id);
      setBatch(checked.batch);
      setIssues(checked.issues || []);
      setResult(null);
      setError('');
      setReviewStatus('All');
    } catch (e) {
      setError(String(e?.message || 'Could not read that file.'));
      setBatch(null);
    } finally {
      setBusy(false);
    }
  };

  const onCommit = async () => {
    setBusy(true);
    try {
      const done = await commitImport(batch.id);
      setResult(done);
      setBatch(done.batch);
      setError('');
    } catch (e) {
      setError(String(e?.message || 'Could not commit the import.'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="import-center-page space-y-3">
      <PageHeader
        entity="invoice"
        title={String(docType).toUpperCase() === 'INVOICE' ? 'Import Invoices' : 'Import data'}
        description="Upload a CSV file, review validation results, and import your invoices."
        actions={
          /* This screen is reached from a list's More menu, which navigates
             away from that list. Without a way back it was a dead end — the
             only exit was the navigation rail, which does not remember where
             you came from. */
          <>
          {onBack ? (
            <button type="button" onClick={onBack} className="ui-btn ui-btn-secondary">
              <ChevronLeft size={16} aria-hidden="true" /> Back
            </button>
          ) : null}
          <button type="button" onClick={onTemplate} disabled={busy || !docType} className="ui-btn ui-btn-secondary"><Download size={16} /> Download Template</button>
          {batch && batch.validRows > 0 && batch.status !== 'COMMITTED' ? <button type="button" onClick={onCommit} disabled={busy} className="ui-btn ui-btn-primary">{busy ? 'Importing…' : 'Import Ready Invoices'}</button> : null}
          <button type="button" onClick={chooseImportFile} disabled={busy || !docType || !importsOn} className="ui-btn ui-btn-primary"><Upload size={16} /> Import Invoices</button>
          <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={onPickFile} className="hidden" aria-label="Choose invoice import file" />
          </>
        }
      />

      {error ? (
        <div className="rounded-lg border border-[rgb(var(--neg)/0.35)] bg-[rgb(var(--neg-soft))] px-4 py-3 text-sm text-[rgb(var(--neg))]">{error}</div>
      ) : null}

      {!importsOn ? (
        <div
          role="status"
          className="rounded-xl px-4 py-3 text-sm"
          style={{ background: 'rgb(var(--accent-soft))', border: '1px solid rgb(var(--brand) / 0.25)' }}
        >
          <span className="ui-t-label block mb-0.5">Data import is switched off</span>
          Enable data import for this company to upload, validate and import invoices.
          <button type="button" className="ui-btn ui-btn-primary mt-2" disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await setFeatures({ imports: true });
                await reload?.();
              } catch (e) {
                setError(String(e?.message || 'Could not enable data import.'));
              } finally {
                setBusy(false);
              }
            }}>
            {busy ? 'Enabling…' : 'Enable data import'}
          </button>
        </div>
      ) : null}

      <section className="import-kpi-grid" aria-label="Import summary">
        <div className="import-kpi import-kpi-blue"><i><FileText size={21} /></i><span>Total invoices</span><strong>{reviewCounts.All}</strong><small>{fileName || 'Upload a file to begin'}</small></div>
        <div className="import-kpi import-kpi-green"><i><CheckCircle2 size={21} /></i><span>Ready to import</span><strong>{reviewCounts.Ready}</strong><small>Validated invoices</small></div>
        <div className="import-kpi import-kpi-amber"><i><AlertTriangle size={21} /></i><span>Needs review</span><strong>{reviewCounts['Needs Review']}</strong><small>Awaiting validation</small></div>
        <div className="import-kpi import-kpi-red"><i><XCircle size={21} /></i><span>Errors</span><strong>{reviewCounts.Errors}</strong><small>Invoices requiring correction</small></div>
      </section>
      <div className="import-review-workspace">
      <div className="import-review-toolbar">
        <div className="import-status-tabs" role="tablist" aria-label="Import status">
          {['All', 'Ready', 'Needs Review', 'Errors', ...(reviewCounts.Imported ? ['Imported'] : [])].map((status) => <button key={status} type="button" role="tab" aria-selected={reviewStatus === status} className={reviewStatus === status ? 'is-active' : ''} onClick={() => setReviewStatus(status)}>{status} <b>({reviewCounts[status]})</b></button>)}
        </div>
        <label className="import-review-search"><Search size={15} /><input aria-label="Search imported invoices" placeholder="Search invoice no, customer, amount…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!visibleRows.length} onClick={() => downloadCsv({ fileName: 'Invoice import review', columns: [{ key: 'number', label: 'Invoice No' }, { key: 'date', label: 'Invoice Date' }, { key: 'customer', label: 'Customer' }, { key: 'amount', label: 'Amount' }, { key: 'status', label: 'Status' }, { key: 'remarks', label: 'Remarks', value: (row) => row.remarks.join('; ') }], rows: visibleRows })}><Download size={14} /> Export</button>
      </div>
      <div className="import-review-scroll">
        <table className="ui-table ui-table-sticky import-review-table">
          <thead><tr><th scope="col">#</th><th scope="col">Invoice No (File)</th><th scope="col">Invoice Date</th><th scope="col">Customer</th><th scope="col" className="ui-num">Amount</th><th scope="col" className="ui-num">GST Amount</th><th scope="col">Status</th><th scope="col">Remarks</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {visibleRows.length ? visibleRows.map((row, index) => <tr key={row.number}>
              <td>{index + 1}</td><td><strong>{row.number}</strong><small className="import-row-file">{fileName || 'Pasted CSV'}</small></td><td>{row.date || '—'}</td><td>{row.customer || '—'}</td>
              <td className="ui-num">{formatMoney(row.amount, currentCompany)}</td><td className="ui-num">{row.hasGst ? formatMoney(row.gst, currentCompany) : '—'}</td>
              <td><span className="import-review-status" data-status={row.status}>{row.status}</span></td><td><span className="import-row-remark" title={row.remarks.join('; ')}>{row.remarks.join('; ') || (row.status === 'Needs Review' ? 'Check the file to validate' : '—')}</span></td>
              <td><button type="button" className="ui-icon-btn" aria-label={`View invoice ${row.number}`} onClick={() => setViewingRow(row)}><Eye size={16} /></button></td>
            </tr>) : <tr><td colSpan={9}><div className="import-review-empty"><FileUp size={28} /><h2>{reviewRows.length ? 'No invoices match' : 'Your invoice review starts here'}</h2><p>{reviewRows.length ? 'Change the status tab or search to find invoices.' : 'Choose Import Invoices above to upload your completed template.'}</p></div></td></tr>}
          </tbody>
        </table>
      </div>
      </div>

      <Drawer open={false} onClose={() => {}} title="Import Invoices" widthClass="import-upload-drawer">
      <div className="ui-card import-upload-card p-4 space-y-3">
        <div className="import-section-heading">
          <div>
            <h2>Upload invoices</h2>
            <p>Upload a CSV file, review every row, and create sales invoices in bulk.</p>
          </div>
          <span className="import-file-badge">CSV import</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="ui-label">What are you importing?</label>
            <select
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value);
                resetRun();
              }}
              className="ui-select"
            >
              {specs.map((s) => (
                <option key={s.docType} value={s.docType}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={onTemplate}
              disabled={busy || !docType}
              className="ui-btn ui-btn-secondary disabled:opacity-50"
            >
              <Download size={16} className="inline mr-1" /> Download template
            </button>
          </div>
          <div className="flex items-end">
            <label className="ui-btn ui-btn-secondary cursor-pointer">
              <FileUp size={16} className="inline mr-1" /> Choose CSV
              <input type="file" accept=".csv,text/csv" onChange={onPickFile} className="hidden" />
            </label>
          </div>
        </div>

        {spec ? <p className="import-help-text">{spec.description}</p> : null}

        {spec ? (
          <div className="import-fields-panel">
            <div className="import-fields-title">Invoice fields</div>
            <div className="import-fields-table">
              {spec.columns.map((c) => (
                <div className="import-field-chip" key={c.key}>
                  <strong>{c.label}</strong>{c.required ? <span aria-label="required">*</span> : null}
                  <small>{c.hint}</small>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <label className="ui-label import-input-label">
            Import file {fileName ? <span className="ui-muted">· {fileName}</span> : null}
          </label>
          <textarea
            rows={8}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              resetRun();
            }}
            className="ui-input import-csv-input font-mono text-xs"
            placeholder="Paste the file here, or choose one above."
          />
        </div>

        <button
          type="button"
          onClick={onStageAndValidate}
          disabled={busy || !csv.trim() || !docType || !importsOn}
          title={importsOn ? undefined : 'Switch data import on under Settings → Features'}
          className="ui-btn ui-btn-primary disabled:opacity-50"
        >
          <Upload size={16} className="inline mr-1" /> {busy ? 'Checking…' : 'Check the file'}
        </button>
      </div>
      </Drawer>

      <Drawer open={Boolean(viewingRow)} onClose={() => setViewingRow(null)} title={`Invoice ${viewingRow?.number || ''}`} widthClass="import-upload-drawer">
        {viewingRow ? <div className="space-y-4"><p className="text-sm ui-muted">{viewingRow.customer} · {viewingRow.date} · {viewingRow.status}</p>{viewingRow.remarks.length ? <p className="text-sm text-[rgb(var(--neg))]">{viewingRow.remarks.join('; ')}</p> : null}{viewingRow.lines.map((line) => <section key={line.line}><h3 className="text-sm font-semibold mb-2">File line {line.line}</h3><dl className="import-line-details">{Object.entries(line.data).filter(([, value]) => value).map(([key, value]) => <React.Fragment key={key}><dt>{spec?.columns.find((column) => column.key === key)?.label || key}</dt><dd>{value}</dd></React.Fragment>)}</dl></section>)}</div> : null}
      </Drawer>

      {/*
        Which columns the template carries, asked before it is written.
        A template with every column on it is a spreadsheet somebody has to
        prune before they can start, and the columns they do not need are the
        ones they fill in wrongly. The required ones cannot be turned off: a
        file without them cannot be checked, let alone imported.
      */}
      {false && spec ? (
        <Modal onClose={() => setTemplateOpen(false)} title={`Template — ${spec.label}`} maxWidthClass="max-w-2xl">
          <div className="space-y-4">
            <p className="text-sm ui-muted">
              Tick what the file should carry. {required.size} of {spec.columns.length} are required and always
              included.
            </p>

            <div className="flex gap-3">
              <button
                type="button"
                className="ui-btn ui-btn-secondary ui-btn-sm"
                onClick={() => setChosenColumns(spec.columns.map((c) => c.key))}
              >
                Select all
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-secondary ui-btn-sm"
                onClick={() => setChosenColumns(spec.columns.filter((c) => c.required).map((c) => c.key))}
              >
                Required only
              </button>
            </div>

            <ul className="grid gap-2 sm:grid-cols-2">
              {spec.columns.map((c) => (
                <li key={c.key}>
                  <label className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="ui-checkbox mt-0.5"
                      checked={required.has(c.key) || chosenColumns.includes(c.key)}
                      disabled={required.has(c.key)}
                      onChange={() => toggleColumn(c.key)}
                      aria-label={`Include ${c.key} in the template`}
                    />
                    <span>
                      <code className="font-mono">{c.key}</code>
                      {c.required ? <span className="text-[rgb(var(--neg))]"> *</span> : null}
                      <span className="ui-muted"> — {c.hint}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between gap-2 pt-2" style={{ borderTop: '1px solid rgb(var(--border))' }}>
              <span className="ui-caption">
                {chosenColumns.length} of {spec.columns.length} columns
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setTemplateOpen(false)} className="ui-btn ui-btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await onTemplate();
                    setTemplateOpen(false);
                  }}
                  className="ui-btn ui-btn-primary"
                >
                  <Download size={16} className="inline mr-1" /> Download
                </button>
              </div>
            </div>
          </div>
        </Modal>
      ) : null}


      {result ? (
        <div className="rounded-lg border border-[rgb(var(--pos)/0.35)] bg-[rgb(var(--pos-soft))] px-4 py-3 text-sm text-[rgb(var(--pos))]">
          Imported {result.committed} row{result.committed === 1 ? '' : 's'}.
          {result.failures?.length ? (
            <ul className="mt-2 space-y-1 text-[rgb(var(--neg))]">
              {result.failures.map((f) => (
                <li key={f.group}>
                  {f.group}: {f.error}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
