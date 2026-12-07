import { orgId as selectedOrganization } from '@platform/context';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Download, Printer, Search } from 'lucide-react';
import { getDimensionReport } from '../../api/dimensions';
import { formatDateIn } from '@ui/utils/dates';
import { formatMoney } from '@ui/utils/money';
import { runListExport } from '@ui/components/list/exportMenu';
import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import ReportLayoutPicker from '../reports/ReportLayoutPicker';
import { useDismissable } from '@ui/components/ui/useDismissable';
import ProfitLossReport from '../reports/ProfitLossReport';
import { centreBalanceRows, centreDebitCredit, combineCentreReports } from './centreReportModel';

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 7) + '-01';
const empty = { centres: [], entries: [] };
const amount = (value, company) => formatMoney(value, company);
const balanceLabel = (value, company) => value < 0 ? amount(-value, company) + ' Cr' : amount(value, company) + ' Dr';

function CostCentreReportBody({ mode, currentCompany, db, canExport = false }) {
  const [range, setRange] = useState(() => ({ start: monthStart(), end: today() }));
  const [centreKey, setCentreKey] = useState('');
  const [detailKey, setDetailKey] = useState('');
  const [data, setData] = useState(empty);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodRef = useDismissable(periodOpen, () => setPeriodOpen(false));
  const exportRef = useDismissable(exportOpen, () => setExportOpen(false));
  const [periodMode, setPeriodMode] = useState('month');
  const [draftRange, setDraftRange] = useState(range);
  const [query, setQuery] = useState('');
  const [selectedColumns, setSelectedColumns] = useState(null);
  const [columnWidths, setColumnWidths] = useState({});
  const [availableWidth, setAvailableWidth] = useState(0);
  const tableContainerRef = useRef(null);
  const columnFilters = useColumnFilters();
  const orgId = selectedOrganization();
  const isPnl = mode === 'pnl';
  const title = 'Cost Centre Summary';
  const validRange = Boolean(range.start && range.end && range.start <= range.end);


  useEffect(() => {
    if (!orgId || !validRange) return;
    let live = true;
    Promise.resolve().then(() => { if (live) { setLoading(true); setError(''); } });
    // Fetch from the first posting through the period end so opening balances remain accurate.
    Promise.all(['COST_CENTRE', 'PROFIT_CENTRE'].map((kind) => getDimensionReport(kind, isPnl ? {} : { to: range.end })))
      .then((reports) => { if (live) setData(combineCentreReports(reports)); })
      .catch((cause) => { if (live) { setData(empty); setError(String(cause?.message || cause)); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [orgId, range.end, validRange, isPnl]);

  const balanceRows = useMemo(() => centreBalanceRows(data.centres, data.entries, range), [data, range]);
  const selected = data.centres.find((centre) => centre.id === centreKey);
  const detail = data.centres.find((centre) => centre.id === detailKey) || (detailKey === 'UNALLOCATED' ? { name: 'Unallocated' } : null);
  const detailEntries = useMemo(() => data.entries.filter((entry) => entry.centreKey === detailKey && entry.date >= range.start && entry.date <= range.end).sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo)), [data, detailKey, range]);
  const detailBalance = balanceRows.find((row) => row.centreKey === detailKey);
  const period = formatDateIn(range.start, currentCompany) + ' – ' + formatDateIn(range.end, currentCompany);
  const exportRows = detailKey ? (() => {
    let running = detailBalance?.opening || 0;
    return detailEntries.map((entry) => {
      const side = centreDebitCredit(entry);
      running += side.debit - side.credit;
      return { date: formatDateIn(entry.date, currentCompany), documentNo: entry.documentNo, type: entry.transactionType, ledger: entry.ledgerName, debit: side.debit, credit: side.credit, balance: running };
    });
  })() : [];
  const summaryColumns = [{ key: 'name', label: 'Cost Centre' }, ...['opening', 'debit', 'credit', 'closing'].map((key) => ({ key, label: key[0].toUpperCase() + key.slice(1) + ' (₹)', numeric: true }))];
  const detailColumns = [{ key: 'date', label: 'Date' }, { key: 'documentNo', label: 'Document No.' }, { key: 'type', label: 'Type' }, { key: 'ledger', label: 'Ledger' }, ...['debit', 'credit', 'balance'].map((key) => ({ key, label: key[0].toUpperCase() + key.slice(1) + ' (₹)', numeric: true }))];
  const columns = detailKey ? detailColumns : summaryColumns;
  const layoutKey = 'cost-centre-summary-columns:' + (detailKey ? 'transactions' : 'summary');
  const savedColumns = (() => { try { return JSON.parse(localStorage.getItem(layoutKey) || 'null'); } catch { return null; } })();
  const requestedColumns = selectedColumns?.scope === layoutKey ? selectedColumns.keys : savedColumns;
  const visibleColumns = Array.isArray(requestedColumns) ? requestedColumns.map((key) => columns.find((column) => column.key === key)).filter(Boolean) : columns;
  const reportColumns = visibleColumns.length ? visibleColumns : columns;
  const tableRows = detailKey ? exportRows : balanceRows;
  const searchedRows = tableRows.filter((row) => !query.trim() || columns.some((column) => String(row[column.key] ?? '').toLowerCase().includes(query.trim().toLowerCase())));
  const displayedRows = columnFilters.apply(searchedRows, Object.fromEntries(columns.map((column) => [column.key, (row) => row[column.key]])));
  const autoWidths = columns.map((column) => Math.max(column.numeric ? 118 : column.key === 'date' ? 100 : 145, Math.min(column.key === 'name' || column.key === 'ledger' ? 300 : 220, Math.max(column.label.length, ...tableRows.map((row) => String(row[column.key] ?? '').length)) * 7 + 32)));
  const spareWidth = Math.max(0, availableWidth - autoWidths.reduce((sum, width) => sum + width, 0));
  const widths = columns.map((column, index) => columnWidths[column.key] || autoWidths[index] + (['name', 'ledger'].includes(column.key) ? spareWidth : 0));
  const visibleWidth = reportColumns.reduce((sum, column) => sum + widths[columns.findIndex((item) => item.key === column.key)], 0);
  const widthPercent = (column) => 100 * widths[columns.findIndex((item) => item.key === column.key)] / (visibleWidth || 1);
  useEffect(() => {
    if (isPnl || !tableContainerRef.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => setAvailableWidth(entries[0].contentRect.width));
    observer.observe(tableContainerRef.current);
    return () => observer.disconnect();
  }, [isPnl, detailKey]);
  const resizeColumn = (event, column) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widths[columns.findIndex((item) => item.key === column.key)];
    const move = (next) => setColumnWidths((current) => ({ ...current, [column.key]: Math.max(64, startWidth + next.clientX - startX) }));
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  };
  const exportCurrent = (format) => {
    setExportOpen(false);
    runListExport({ format, fileName: (detail?.name || selected?.name || title).replace(/[^\w -]/g, '') + ' ' + range.start + ' to ' + range.end, title: detailKey ? detail?.name + ' · Transactions' : title, subtitle: period, columns: reportColumns, rows: displayedRows, label: 'rows' });
  };
  const setPreset = (value) => {
    setPeriodMode(value);
    if (value === 'month') setRange({ start: monthStart(), end: today() });
    if (value === 'year') setRange({ start: today().slice(0, 4) + '-01-01', end: today() });
    if (value === 'all') setRange({ start: '1900-01-01', end: today() });
    if (value !== 'custom') setPeriodOpen(false);
  };

  const scope = <>
    <p className="px-3 text-sm ui-muted">Includes posted income and expense lines in your accessible branches. All centres in the P&amp;L includes assigned amounts. Choose Unallocated to see amounts without a centre.</p>
    {orgId && !loading && !error && !data.centres.length && <p className="ui-card mx-3 p-3 text-sm" role="status">No cost or profit centres are set up for this company. Ask an administrator to set up centres in Master Data.</p>}
  </>;
  if (isPnl) return <div>
    {scope}
    {error && <p className="ui-card m-2 p-3 text-sm text-[rgb(var(--neg))]" role="alert">{error}</p>}
    <ProfitLossReport db={db} currentCompany={currentCompany} centre={selected || (centreKey === 'UNALLOCATED' ? { id: 'UNALLOCATED', name: 'Unallocated' } : { id: 'ALL', name: 'All centres' })} centreEntries={data.entries} centreOptions={data.centres} selectedCentreId={centreKey} onCentreChange={setCentreKey} canExport={canExport} onBack={() => setCentreKey('')} />
    {loading && <p className="px-3 text-xs ui-muted">Loading centre postings…</p>}
  </div>;

  return <div className="catalog-report space-y-2 p-3 lg:p-4">
    {scope}
    <header className="catalog-report-toolbar ui-page-heading flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {detailKey && <button type="button" className="ui-icon-btn" aria-label="Back to Cost Centre Summary" onClick={() => { setDetailKey(''); setQuery(''); setColumnWidths({}); columnFilters.clearAll(); }}><ArrowLeft size={16} /></button>}
        <h1 className="ui-t-page whitespace-nowrap">{detailKey ? detail?.name : title}</h1>
      </div>
      <div className="relative flex flex-wrap items-center gap-2">
        <label className="relative block"><Search size={14} className="absolute left-2.5 top-2 ui-muted" /><input className="ui-input h-8 w-52 pl-8 text-xs" placeholder="Search this report" aria-label="Search this report" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <div ref={periodRef} className="relative"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm min-w-32 justify-between" onClick={() => { setPeriodOpen((open) => !open); setExportOpen(false); }}>{periodMode === 'month' ? 'This month' : periodMode === 'year' ? 'This year' : periodMode === 'all' ? 'All periods' : 'Custom'} <ChevronDown size={13} /></button>
          {periodOpen && <div className="absolute right-0 top-full z-40 mt-1 w-64 rounded-lg border ui-border-c bg-white p-2 shadow-lg">
            {['all', 'month', 'year', 'custom'].map((key) => <button type="button" key={key} className="report-menu-item" onClick={() => { setPreset(key); if (key === 'custom') setDraftRange(range); }}>{key === 'all' ? 'All periods' : key === 'month' ? 'This month' : key === 'year' ? 'This year' : 'Custom'}</button>)}
            {periodMode === 'custom' && <div className="mt-2 space-y-2 border-t ui-border-c pt-2"><label className="block text-xs">From<input aria-label="Custom period from" type="date" className="ui-input mt-1 w-full" value={draftRange.start} onChange={(event) => setDraftRange((previous) => ({ ...previous, start: event.target.value }))} /></label><label className="block text-xs">To<input aria-label="Custom period to" type="date" className="ui-input mt-1 w-full" value={draftRange.end} onChange={(event) => setDraftRange((previous) => ({ ...previous, end: event.target.value }))} /></label><button type="button" className="ui-btn ui-btn-primary w-full" disabled={!draftRange.start || !draftRange.end || draftRange.start > draftRange.end} onClick={() => { setRange(draftRange); setPeriodOpen(false); }}>Apply</button></div>}
          </div>}
        </div>
        <ReportLayoutPicker key={layoutKey} title={detailKey ? detail?.name + ' · Transactions' : title} columns={columns} defaultKeys={columns.map((column) => column.key)} selectedKeys={reportColumns.map((column) => column.key)} onSelect={(keys) => { localStorage.setItem(layoutKey, JSON.stringify(keys)); setSelectedColumns({ scope: layoutKey, keys }); }} storageKey="report-saved-layouts:v3:group:cost-centres" onOpen={() => { setPeriodOpen(false); setExportOpen(false); }} />
        {canExport && <div ref={exportRef} className="relative"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!validRange || loading} onClick={() => { setExportOpen((open) => !open); setPeriodOpen(false); }}><Download size={14} /> Export <ChevronDown size={13} /></button>{exportOpen && <div className="absolute right-0 top-full z-40 mt-1 w-44 rounded-lg border ui-border-c bg-white p-1 shadow-lg">{[['xlsx', 'Excel'], ['pdf', 'PDF'], ['csv', 'CSV']].map(([format, label]) => <button key={format} type="button" className="report-menu-item" onClick={() => exportCurrent(format)}>{label}</button>)}</div>}</div>}
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => window.print()}><Printer size={14} /> Print</button>
      </div>
    </header>
    {!validRange && <p className="ui-card p-3 text-sm text-[rgb(var(--neg))]">Choose a valid period.</p>}
    {error && <p className="ui-card p-3 text-sm text-[rgb(var(--neg))]" role="alert">{error}</p>}
    <div className="catalog-report-print-area">
      <div className="catalog-report-print-heading text-center"><strong>{currentCompany?.name || ''}</strong><strong>{detailKey ? detail?.name + ' · Transactions' : title}</strong><div>{period}</div></div>
      <div ref={tableContainerRef} className="min-w-0 overflow-x-hidden">
        <table className="catalog-report-table ledger-summary-table w-full border-collapse text-xs" style={{ width: '100%', tableLayout: 'fixed' }}>
          <colgroup>{reportColumns.map((column) => <col key={column.key} style={{ width: `${widthPercent(column)}%` }} />)}</colgroup>
          <thead className="bg-[rgb(var(--heading-bg))]"><tr>{reportColumns.map((column) => <ColumnHeader key={column.key} label={column.label} col={column.key} state={columnFilters} type={column.numeric ? 'number' : column.key === 'date' ? 'date' : 'text'} align={column.numeric ? 'right' : 'left'} className="whitespace-nowrap" onResizeStart={(event) => resizeColumn(event, column)} />)}</tr></thead>
          <tbody>
            {detailKey && <tr className="font-semibold"><td className="px-3 py-1.5" colSpan={reportColumns.length}>Opening balance · {balanceLabel(detailBalance?.opening || 0, currentCompany)}</td></tr>}
            {displayedRows.map((row, index) => <tr key={detailKey ? row.documentNo + '-' + index : row.centreKey}><>{reportColumns.map((column) => <td key={column.key} className={'px-3 py-1.5 ' + (column.numeric ? 'text-right tabular-nums' : '')}>{!detailKey && column.key === 'name' ? <button type="button" className="text-left text-[rgb(var(--link))] hover:underline" onClick={() => { setDetailKey(row.centreKey); setQuery(''); setColumnWidths({}); columnFilters.clearAll(); }}>{row.name}</button> : column.numeric ? column.key === 'opening' || column.key === 'closing' || column.key === 'balance' ? balanceLabel(row[column.key], currentCompany) : amount(row[column.key], currentCompany) : String(row[column.key] ?? '—')}</td>)}</></tr>)}
            {!displayedRows.length && <tr><td colSpan={reportColumns.length} className="px-4 py-10 text-center ui-muted">{loading ? 'Loading…' : 'No entries match this report and period.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  </div>;
}

export default function CostCentreReports(props) { return <CostCentreReportBody key={String(props.currentCompany?.id) + ':' + selectedOrganization()} {...props}/>; }
