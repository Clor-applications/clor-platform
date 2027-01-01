import SyncProblemsNotice from '@ui/components/SyncProblemsNotice';
import React, { useEffectEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  MoreVertical,
  Search,
  SlidersHorizontal,
} from 'lucide-react';

import { EntityMark, PageHeader } from '@ui/components/ui/Primitives';
import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import { formatMoney } from '@ui/utils/money';
import { branchLabelWithCode } from '@ui/utils/branchLabel';
import ProfitLossReport from './ProfitLossReport';
import CostCentreReports from '../accounting/CostCentreReports';
import DimensionReport from '../accounting/DimensionReport';
import BalanceSheetReport from './BalanceSheetReport';
import TrialBalanceReport from './TrialBalanceReport';
import CashFlowReport from './CashFlowReport';
import TallyExport from './TallyExport';
import CatalogReport from './CatalogReport';
import InventoryRegisterReport from './InventoryRegisterReport';
import Modal from '@ui/components/ui/Modal';
import InvoicePreview from '../sales/InvoicePreview';
import BillPreview from '../purchase/BillPreview';
import ReceiptVoucher from '../payments/ReceiptVoucher';

import { BUCKETS, NAV_GROUPS, canViewBucket, reportViewPermission } from './reportNavigation';
import {
  genericReportColumns, detailedExportColumns, salesReportPresentation,
  purchaseReportPresentation, expenseReportPresentation, moneyReportPresentation,
} from './reportColumns';
import { normalizedReportRows, expandReportRowsForExport } from './reportRows';

const GenericReport = ({ title, bucket, db, currentCompany, onBack, isEnabled = () => true, canView = () => true, defaultBranchId = '', defaultWarehouseId = '', customerScope = null, itemScope = null, breakdownScope = null, initialSalesScope = 'recognised', initialPeriod = 'all', initialFrom = '', initialTo = '' }) => {
  const displayTitle = title === 'Sales Register' || title === 'Sales Invoice Register' ? 'Sales Report' : title;
  const purchaseReport = bucket?.source === 'purchases';
  const expenseReport = bucket?.source === 'expenses';
  const receiptReport = bucket?.source === 'receipts';
  const paymentReport = bucket?.source === 'payments';
  const registerTitle = receiptReport ? 'Receipt Register' : paymentReport ? 'Payment Register' : expenseReport ? 'Expense Register' : purchaseReport ? 'Purchase Register' : 'Sales Report';
  const customerSummary = ['Customer-wise Sales', 'Vendor-wise Purchase'].includes(title);
  const itemSummary = ['Item-wise Sales', 'Item-wise Purchase'].includes(title);
  const groupedSalesSummary = ['Category-wise Sales', 'Salesperson-wise Sales', 'Monthly Sales Summary', 'Category-wise Purchase', 'Monthly Purchase Summary', 'Expense Ledger-wise', 'Expense Category-wise', 'Vendor-wise Expense', 'Branch-wise Expense', 'Cost Centre-wise Expense', 'Monthly Expense Analysis', 'Customer/Ledger-wise Receipts', 'Bank-wise Receipts', 'Vendor/Ledger-wise Payments', 'Bank-wise Payments'].includes(title);
  const compactSalesReport = purchaseReport || expenseReport || receiptReport || paymentReport || displayTitle === 'Sales Report' || title === 'Sales Return Register' || customerSummary || itemSummary || groupedSalesSummary;
  const [salesScope, setSalesScope] = useState(initialSalesScope);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(initialPeriod);
  const [from, setFrom] = useState(initialFrom); const [to, setTo] = useState(initialTo);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedBreakdown, setSelectedBreakdown] = useState(null);
  const [draftFrom, setDraftFrom] = useState(''); const [draftTo, setDraftTo] = useState('');
  const customDateError = draftFrom && draftTo && draftFrom > draftTo ? 'To must be on or after From.' : '';
  const [customPeriodOpen, setCustomPeriodOpen] = useState(false);
  const [branch, setBranch] = useState(() => String(defaultBranchId || db?.branches?.[0]?.id || db?.branches?.[0]?.name || ''));
  const [warehouse, setWarehouse] = useState(() => String(defaultWarehouseId || db?.warehouses?.[0]?.id || db?.warehouses?.[0]?.name || ''));
  const [exportOpen, setExportOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState('');
  const [documentRow, setDocumentRow] = useState(null);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const reportActionsRef = useRef(null);
  const periodControlRef = useRef(null);
  const tableScrollRef = useRef(null);
  const columnFilters = useColumnFilters();
  const salesPresentation = bucket?.source === 'sales' ? salesReportPresentation(title)
    : purchaseReport ? purchaseReportPresentation(title)
      : expenseReport ? expenseReportPresentation(title)
        : receiptReport || paymentReport ? moneyReportPresentation(title) : null;
  const documentType = ({
    invoice: canView('SALES::Invoices::VIEW') ? 'Invoice' : '',
    bill: canView('PURCHASE::Bills::VIEW') ? 'Bill' : '',
  })[salesPresentation?.kind]
    || (receiptReport && salesPresentation?.kind === 'moneyDetail' && canView('SALES::Receipts::VIEW') ? 'Receipt' : '');
  const viewDocument = (row) => {
    setRowMenu('');
    setDocumentRow(row);
  };
  const allColumns = customerSummary || itemSummary || groupedSalesSummary
    ? salesPresentation.columns.map((column) => ({ ...column, label: ({ customerGstin: 'GSTIN', vendorGstin: 'GSTIN', itemCategory: 'Category', itemCount: 'Items', customerCount: 'Customers', invoiceCount: expenseReport ? 'Expense Count' : customerSummary ? (purchaseReport ? 'Bill Count' : 'Invoice Count') : (purchaseReport ? 'Bills' : 'Invoices'), totalQuantity: purchaseReport ? 'Qty Purchased' : 'Qty Sold', taxable: 'Taxable Value (₹)', amount: 'Amount (₹)' })[column.key] || column.label }))
    : salesPresentation?.columns || genericReportColumns;
  const defaultColumnKeys = salesPresentation?.defaults || allColumns.map((column) => column.key);
  const canonicalLayoutTitle = ['Sales Register', 'Sales Invoice Register', 'Sales Report'].includes(title) ? 'Sales Report' : title;
  const layoutGroup = String(bucket?.source || bucket?.title || canonicalLayoutTitle).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const groupReportTitles = Object.values(BUCKETS)
    .filter((entry) => String(entry?.source || '') === String(bucket?.source || ''))
    .flatMap((entry) => (entry?.reports || []).map((item) => item.name));
  const legacyLayoutTitles = [...new Set([
    canonicalLayoutTitle,
    title,
    displayTitle,
    ...groupReportTitles,
    ...(canonicalLayoutTitle === 'Sales Report' ? ['Sales Register', 'Sales Invoice Register'] : []),
  ])];
  const layoutKey = `report-layout:${customerSummary || itemSummary || groupedSalesSummary ? 'v4' : 'v3'}:${canonicalLayoutTitle}`;
  const savedLayoutsKey = `report-saved-layouts:v3:group:${layoutGroup}`;
  const columnWidthsKey = `report-column-widths:v2:${canonicalLayoutTitle}`;
  const readStoredJson = (keys, fallback) => {
    for (const key of keys) {
      try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        if (value !== null) return value;
      } catch { /* Continue to the next compatible key. */ }
    }
    return fallback;
  };
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutEditor, setLayoutEditor] = useState(null);
  const [layoutSearch, setLayoutSearch] = useState('');
  const [draggedColumn, setDraggedColumn] = useState('');
  const [dragOverColumn, setDragOverColumn] = useState('');
  const [dragOverAfter, setDragOverAfter] = useState(false);
  const [savedLayouts, setSavedLayouts] = useState(() => {
    const keys = legacyLayoutTitles.flatMap((name) => [
      `report-saved-layouts:v2:${name}`,
      `report-saved-layouts:v1:${name}`,
      `report-saved-layouts:${name}`,
    ]);
    keys.unshift(savedLayoutsKey);
    const merged = [];
    for (const key of keys) {
      const layouts = readStoredJson([key], []);
      if (!Array.isArray(layouts)) continue;
      for (const layout of layouts) {
        if (!layout || !Array.isArray(layout.columns)) continue;
        if (!merged.some((item) => String(item.id) === String(layout.id) || item.name === layout.name)) merged.push(layout);
      }
    }
    if (merged.length) localStorage.setItem(savedLayoutsKey, JSON.stringify(merged));
    return merged;
  });
  const [activeLayoutId, setActiveLayoutId] = useState('default');
  const [columnWidths, setColumnWidths] = useState(() => {
    return readStoredJson(legacyLayoutTitles.flatMap((name) => [`report-column-widths:v2:${name}`, `report-column-widths:v1:${name}`]), {});
  });
  const [visibleColumns, setVisibleColumns] = useState(() => {
    const stored = readStoredJson(customerSummary || itemSummary || groupedSalesSummary ? [layoutKey] : legacyLayoutTitles.flatMap((name) => [
      `report-layout:v3:${name}`,
      `report-layout:v2:${name}`,
      `report-layout:v1:${name}`,
      `report-layout:${name}`,
    ]), null);
    if (Array.isArray(stored) && stored.length) {
      localStorage.setItem(layoutKey, JSON.stringify(stored));
      return stored;
    }
    return defaultColumnKeys;
  });
  useEffect(() => {
    const closeOutside = (event) => {
      if ((layoutOpen || exportOpen) && !reportActionsRef.current?.contains(event.target)) {
        setLayoutOpen(false);
        setExportOpen(false);
      }
      if (rowMenu && !event.target.closest?.('[data-report-row-menu]')) setRowMenu('');
      if (customPeriodOpen && !periodControlRef.current?.contains(event.target)) setCustomPeriodOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setLayoutOpen(false); setExportOpen(false); setRowMenu(''); setLayoutEditor(null); setCustomPeriodOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [customPeriodOpen, exportOpen, layoutOpen, rowMenu]);
  const periodBounds = useMemo(() => {
    const now = new Date(); const iso = (date) => date.toISOString().slice(0, 10);
    if (period === 'month') return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
    if (period === 'quarter') return { from: iso(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)), to: iso(now) };
    if (period === 'year') return { from: iso(new Date(now.getFullYear(), 0, 1)), to: iso(now) };
    return period === 'custom' ? { from, to } : { from: '', to: '' };
  }, [from, period, to]);
  const periodDateLabel = (value, fallback) => value ? value.split('-').reverse().join('-') : fallback;
  const rows = useMemo(() => {
    const companyId = currentCompany?.id;
    const needle = query.trim().toLowerCase();
    return normalizedReportRows(db, bucket, title, { companyId, from: periodBounds.from, to: periodBounds.to, branch: compactSalesReport ? '' : branch, warehouse: compactSalesReport ? '' : warehouse, defaultBranchId, defaultWarehouseId, salesScope })
      .filter((row) => !customerScope || String(row.party) === String(customerScope.party))
      .filter((row) => !itemScope || (row.raw?.items || []).some((line) => {
        const item = (db?.items || []).find((entry) => String(entry?.id) === String(line?.itemId)) || {};
        return String(line?.itemId || item?.code || line?.itemCode || 'Uncoded') === String(itemScope.id);
      }))
      .filter((row) => !breakdownScope || (
        breakdownScope.kind === 'moneyGroupParty' ? String(row.party) === String(breakdownScope.value)
          : breakdownScope.kind === 'moneyGroupBank' ? String(row.cashBankLedger) === String(breakdownScope.value)
          : breakdownScope.kind === 'category'
          ? (row.raw?.items || []).some((line) => {
            const item = (db?.items || []).find((entry) => String(entry?.id) === String(line?.itemId)) || {};
            return String(item?.categoryName || item?.category || line?.category || 'Uncategorised') === String(breakdownScope.value);
          })
          : breakdownScope.kind === 'salesperson'
            ? String(row.salesperson || 'Unassigned') === String(breakdownScope.value)
            : breakdownScope.kind === 'expenseLedger'
              ? (row.raw?.lines?.length ? row.raw.lines : [{ ledgerId: row.raw?.ledgerId, ledgerName: row.expenseLedger }]).some((line) =>
                String(line?.ledgerName || (db?.chartOfAccounts || []).find((entry) => String(entry?.id) === String(line?.ledgerId))?.name || row.expenseLedger || 'Unassigned') === String(breakdownScope.value))
              : breakdownScope.kind === 'expenseCategory' ? String(row.expenseCategory) === String(breakdownScope.value)
                : breakdownScope.kind === 'expenseVendor' ? String(row.party) === String(breakdownScope.value)
                  : breakdownScope.kind === 'expenseBranch' ? String(row.branch) === String(breakdownScope.value)
                    : breakdownScope.kind === 'expenseCostCentre' ? String(row.costCentre || 'Unassigned') === String(breakdownScope.value)
            : String(row.date ? row.date.slice(0, 7) : 'Undated') === String(breakdownScope.value)
      ))
      .filter((row) => !needle || allColumns.some((column) => String(row[column.key] ?? '').toLowerCase().includes(needle)));
  }, [salesScope, allColumns, branch, breakdownScope, bucket, currentCompany?.id, customerScope, db, defaultBranchId, defaultWarehouseId, itemScope, periodBounds, query, compactSalesReport, title, warehouse]);
  const columns = visibleColumns.map((key) => allColumns.find((column) => column.key === key)).filter(Boolean);
  const availableColumnKeys = new Set(allColumns.map((column) => column.key));
  const compatibleLayouts = savedLayouts
    .map((layout) => ({ ...layout, compatibleColumns: layout.columns.filter((key) => availableColumnKeys.has(key)) }))
    .filter((layout) => layout.compatibleColumns.length > 0);
  const widthFor = (column) => Math.max(
    Number(columnWidths[column.key] || 0),
    column.key === 'party' ? 190 : column.key === 'action' ? 82 : Math.max(92, column.label.length * 7.5 + 38),
  );
  const branches = Array.isArray(db?.branches) ? db.branches : [];
  const warehouses = Array.isArray(db?.warehouses) ? db.warehouses : [];
  const branchesEnabled = isEnabled('branches');
  const warehousesEnabled = isEnabled('warehouses');
  const columnExtractors = Object.fromEntries(allColumns.filter((column) => column.key !== 'action').map((column) => [column.key, (row) => row[column.key]]));
  const filteredRows = columnFilters.apply(rows, columnExtractors);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / rowsPerPage));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filteredRows.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);
  const exportData = () => (
    customerSummary || itemSummary || groupedSalesSummary
      ? { rows: filteredRows, hasDetails: false }
      : expandReportRowsForExport(filteredRows, db)
  );
  const exportCsv = () => {
    const expanded = exportData();
    const exportColumns = detailedExportColumns(columns, expanded.hasDetails);
    const csv = [exportColumns.map((c) => c.label), ...expanded.rows.map((row) => exportColumns.map((c) => row[c.key] ?? ''))]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = `${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };
  const exportExcel = () => {
    const expanded = exportData();
    const exportColumns = detailedExportColumns(columns, expanded.hasDetails);
    const escapeHtml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const table = `<table><thead><tr>${exportColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('')}</tr></thead><tbody>${expanded.rows.map((row) => `<tr>${exportColumns.map((column) => `<td>${escapeHtml(row[column.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([table], { type: 'application/vnd.ms-excel' }));
    link.download = `${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xls`; link.click(); URL.revokeObjectURL(link.href);
  };
  const openLayoutEditor = (layout = null) => {
    const compatibleColumns = layout?.columns?.filter((key) => availableColumnKeys.has(key));
    setLayoutEditor({
      id: layout?.id || `layout-${Date.now()}`,
      name: layout?.name || 'New layout',
      columns: [...(compatibleColumns?.length ? compatibleColumns : visibleColumns)],
      isNew: !layout,
    });
    setLayoutOpen(false);
    setLayoutSearch('');
  };
  const saveLayout = () => {
    if (!layoutEditor) return;
    const clean = { id: layoutEditor.id, name: layoutEditor.name.trim() || 'Custom layout', columns: layoutEditor.columns };
    const next = layoutEditor.isNew ? [...savedLayouts, clean] : savedLayouts.map((layout) => layout.id === clean.id ? clean : layout);
    setSavedLayouts(next);
    localStorage.setItem(savedLayoutsKey, JSON.stringify(next));
    localStorage.setItem(layoutKey, JSON.stringify(clean.columns));
    setVisibleColumns(clean.columns);
    setActiveLayoutId(clean.id);
    setLayoutEditor(null);
  };
  const dropLayoutColumn = (targetKey, placeAfter = false) => {
    if (!draggedColumn || draggedColumn === targetKey) {
      setDraggedColumn(''); setDragOverColumn(''); setDragOverAfter(false); return;
    }
    setLayoutEditor((current) => {
      const columns = current.columns.filter((key) => key !== draggedColumn);
      const target = columns.indexOf(targetKey);
      columns.splice(target < 0 ? columns.length : target + (placeAfter ? 1 : 0), 0, draggedColumn);
      return { ...current, columns };
    });
    setDraggedColumn(''); setDragOverColumn(''); setDragOverAfter(false);
  };
  const startColumnResize = (event, key) => {
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const column = allColumns.find((item) => item.key === key);
    const minimumWidth = column ? (column.key === 'party' ? 190 : column.key === 'action' ? 82 : Math.max(92, column.label.length * 7.5 + 38)) : 92;
    const startWidth = columnWidths[key] || event.currentTarget.parentElement?.getBoundingClientRect().width || minimumWidth;
    const onMove = (moveEvent) => {
      const width = Math.max(minimumWidth, Math.round(startWidth + moveEvent.clientX - startX));
      setColumnWidths((current) => ({ ...current, [key]: width }));
    };
    const onUp = (upEvent) => {
      const clientX = Number.isFinite(upEvent.clientX) ? upEvent.clientX : startX;
      const width = Math.max(minimumWidth, Math.round(startWidth + clientX - startX));
      setColumnWidths((current) => {
        const next = { ...current, [key]: width };
        localStorage.setItem(columnWidthsKey, JSON.stringify(next));
        return next;
      });
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('is-resizing-report-column');
    };
    document.body.classList.add('is-resizing-report-column');
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
  };

  useEffect(() => {
    if (!compactSalesReport) return undefined;
    const fitTable = () => {
      const element = tableScrollRef.current;
      if (!element) return;
      const height = Math.max(160, window.innerHeight - element.getBoundingClientRect().top - 16);
      element.style.setProperty('height', `${height}px`, 'important');
      element.style.setProperty('max-height', `${height}px`, 'important');
    };
    const frame = requestAnimationFrame(fitTable);
    window.addEventListener('resize', fitTable);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', fitTable);
    };
  }, [compactSalesReport]);

  const periodControl = <div ref={periodControlRef} className="relative" style={{ width: compactSalesReport ? 132 : 210, flex: compactSalesReport ? '0 0 132px' : '0 0 210px' }}>
    <select aria-label="Report period" className="ui-select h-8 w-full text-xs" value={period} onClick={() => { if (period === 'custom') { setDraftFrom(from); setDraftTo(to); setCustomPeriodOpen(true); } }} onChange={(event) => { const value = event.target.value; if (value === 'custom') { setDraftFrom(from); setDraftTo(to); setCustomPeriodOpen(true); } else { setPeriod(value); setCustomPeriodOpen(false); setPage(1); } }}><option value="all">All periods</option><option value="month">This month</option><option value="quarter">This quarter</option><option value="year">This year</option><option value="custom">{from || to ? `${periodDateLabel(from, 'Start')} – ${periodDateLabel(to, 'Today')}` : 'Custom period'}</option></select>
    {customPeriodOpen ? <div className="absolute start-0 top-[calc(100%+0.4rem)] z-40 w-80 rounded-xl border bg-[rgb(var(--surface))] p-4 shadow-xl ui-border-c" role="dialog" aria-label="Select custom report period">
      <div className="mb-3 text-sm font-bold">Custom period</div>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold ui-muted">From<input type="date" value={draftFrom} onChange={(event) => setDraftFrom(event.target.value)} className="ui-input mt-1 w-full text-sm" aria-label="Report custom period from" /></label><label className="text-sm font-semibold ui-muted">To<input type="date" value={draftTo} onChange={(event) => setDraftTo(event.target.value)} min={draftFrom || undefined} className="ui-input mt-1 w-full text-sm" aria-label="Report custom period to" aria-invalid={Boolean(customDateError)} aria-describedby={customDateError ? 'report-period-error' : undefined} /></label></div>
      {customDateError ? <p role="alert" id="report-period-error" className="mt-2 text-sm ui-text-neg">{customDateError}</p> : null}
      <div className="mt-4 flex justify-end gap-2"><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setCustomPeriodOpen(false)}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" data-write-allowed="" disabled={Boolean(customDateError)} onClick={() => { if (customDateError) return; setFrom(draftFrom); setTo(draftTo); setPeriod('custom'); setCustomPeriodOpen(false); setPage(1); }}>Apply</button></div>
    </div> : null}
  </div>;
  const searchControl = <label className="relative block shrink-0" style={{ width: compactSalesReport ? 224 : 290 }}>
    <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 ui-subtle" aria-hidden="true" />
    <input aria-label="Search report" className="ui-input h-8 w-full ps-9 text-xs" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={receiptReport ? 'Search receipt, customer, account…' : paymentReport ? 'Search payment, vendor, account…' : expenseReport ? 'Search expense, vendor, ledger…' : purchaseReport ? 'Search bill, vendor, item, reference…' : 'Search invoice, customer, item, reference…'} />
  </label>;

  if (selectedCustomer || selectedItem || selectedBreakdown) return <GenericReport
    key={selectedCustomer?.party || selectedItem?.id || `${selectedBreakdown?.kind}:${selectedBreakdown?.value}`}
    title={receiptReport ? 'Receipt Register' : paymentReport ? 'Payment Register' : expenseReport ? 'Expense Register' : purchaseReport ? 'Purchase Register' : 'Sales Register'}
    bucket={bucket}
    db={db}
    currentCompany={currentCompany}
    onBack={() => { setSelectedCustomer(null); setSelectedItem(null); setSelectedBreakdown(null); }}
    isEnabled={isEnabled}
    canView={canView}
    defaultBranchId={defaultBranchId}
    defaultWarehouseId={defaultWarehouseId}
    customerScope={selectedCustomer}
    itemScope={selectedItem}
    breakdownScope={selectedBreakdown}
    initialSalesScope={salesScope}
    initialPeriod={period}
    initialFrom={from}
    initialTo={to}
  />;

  return (
    <div className={`min-w-0 w-full flex-1 ${compactSalesReport ? 'space-y-2 p-3 lg:p-4' : 'space-y-3'}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 ${compactSalesReport ? 'ui-page-heading' : 'rounded-lg bg-[rgb(var(--heading-bg))] px-3 py-2'}`}>
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" className="ui-icon-btn shrink-0" onClick={onBack} aria-label={customerScope ? `Back to ${purchaseReport ? 'Vendor-wise Purchase' : 'Customer-wise Sales'}` : itemScope ? `Back to ${purchaseReport ? 'Item-wise Purchase' : 'Item-wise Sales'}` : breakdownScope ? `Back to ${breakdownScope.reportTitle}` : 'Back to Reports'} title={customerScope ? `Back to ${purchaseReport ? 'Vendor-wise Purchase' : 'Customer-wise Sales'}` : itemScope ? `Back to ${purchaseReport ? 'Item-wise Purchase' : 'Item-wise Sales'}` : breakdownScope ? `Back to ${breakdownScope.reportTitle}` : 'Back to Reports'}><ArrowLeft size={16} /></button>
          <div>
            <h2 className="ui-t-page leading-tight">{customerScope ? `${customerScope.party} — ${registerTitle}` : itemScope ? `${itemScope.name} — ${registerTitle}` : breakdownScope ? `${breakdownScope.value} — ${registerTitle}` : displayTitle}</h2>
          </div>
        </div>
        <div ref={reportActionsRef} className="relative flex flex-wrap items-center gap-2">
          {bucket?.source === 'sales' && title !== 'Sales Return Register' ? (
            <select aria-label="Sales status" className="ui-select ui-ctl-compact" value={salesScope} onChange={(event) => { setSalesScope(event.target.value); setPage(1); }}>
              <option value="recognised">Recognised sales</option>
              <option value="drafts">Drafts</option>
              <option value="all">All statuses</option>
            </select>
          ) : null}
          {compactSalesReport ? <>{searchControl}{periodControl}</> : null}
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => { setExportOpen(false); setLayoutOpen((open) => !open); }}><SlidersHorizontal size={14} /> Layout <ChevronDown size={13} /></button>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => { setLayoutOpen(false); setExportOpen((open) => !open); }}><Download size={14} /> Export <ChevronDown size={13} /></button>
          {layoutOpen ? <div className="absolute end-44 top-10 z-40 w-72 rounded-xl border ui-border-c bg-[rgb(var(--surface))] p-2 shadow-xl">
            <div className="px-2 pb-2 pt-1 text-xs font-bold uppercase tracking-wide ui-muted">Saved layouts</div>
            <button type="button" className={`report-layout-choice ${activeLayoutId === 'default' ? 'is-active' : ''}`} onClick={() => { const keys = defaultColumnKeys; setVisibleColumns(keys); localStorage.setItem(layoutKey, JSON.stringify(keys)); setActiveLayoutId('default'); setLayoutOpen(false); }}><span><strong>Default layout</strong><small>Essential report columns</small></span><span aria-hidden="true">{activeLayoutId === 'default' ? '✓' : ''}</span></button>
            {compatibleLayouts.map((layout) => <div key={layout.id} className={`report-layout-choice ${activeLayoutId === layout.id ? 'is-active' : ''}`}><button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setVisibleColumns(layout.compatibleColumns); localStorage.setItem(layoutKey, JSON.stringify(layout.compatibleColumns)); setActiveLayoutId(layout.id); setLayoutOpen(false); }}><strong className="block truncate">{layout.name}</strong><small>{layout.compatibleColumns.length} compatible column{layout.compatibleColumns.length === 1 ? '' : 's'}</small></button><button type="button" className="ui-link px-2" onClick={() => openLayoutEditor(layout)}>Edit</button></div>)}
            <div className="mt-2 border-t ui-border-c pt-2"><button type="button" className="ui-btn ui-btn-primary ui-btn-sm w-full" onClick={() => openLayoutEditor()}>+ Create new layout</button></div>
          </div> : null}
          {exportOpen ? <div className="absolute end-10 top-10 z-40 w-36 rounded-lg border ui-border-c bg-[rgb(var(--surface))] p-1 shadow-lg"><button type="button" className="report-menu-item" onClick={() => { exportExcel(); setExportOpen(false); }}>Excel</button><button type="button" className="report-menu-item" onClick={() => { window.print(); setExportOpen(false); }}>PDF</button><button type="button" className="report-menu-item" onClick={() => { exportCsv(); setExportOpen(false); }}>CSV</button></div> : null}
        </div>
      </div>

      {layoutEditor ? <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center ui-scrim p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Customize Layout" onPointerDown={(event) => { if (event.target === event.currentTarget) setLayoutEditor(null); }}><div className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-xl border ui-border-c bg-[rgb(var(--surface))] shadow-2xl sm:max-h-[calc(100dvh-2.5rem)]">
        <div className="flex flex-none items-start justify-between gap-4 border-b ui-border-c px-5 py-3"><div className="min-w-0"><h3 className="text-xl font-bold text-[rgb(var(--fg))]">Customize Layout</h3><p className="truncate text-sm ui-muted">Choose and arrange the columns to display in the {displayTitle}.</p></div><div className="flex flex-none items-center gap-2"><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setLayoutEditor(null)}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" disabled={!layoutEditor.columns.length} onClick={saveLayout}>Save</button></div></div>
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b ui-border-c px-5 py-3"><label className="block max-w-sm"><span className="mb-1 block text-sm font-semibold">Layout name</span><input className="ui-input h-9 w-full text-sm" value={layoutEditor.name} onChange={(event) => setLayoutEditor((current) => ({ ...current, name: event.target.value }))} /></label></div>
        <div className="grid grid-cols-[230px_1fr] gap-4 p-4">
          <section className="rounded-lg border ui-border-c p-3"><div className="relative mb-3"><Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 ui-muted" /><input className="ui-input h-9 w-full ps-9 text-sm" placeholder="Search columns…" value={layoutSearch} onChange={(event) => setLayoutSearch(event.target.value)} /></div><h4 className="mb-2 text-sm font-bold">Available Columns</h4><div className="max-h-72 space-y-1 overflow-y-auto">{allColumns.filter((column) => column.label.toLowerCase().includes(layoutSearch.toLowerCase())).map((column) => <label key={column.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1.5 text-sm ui-hover-sunken"><input type="checkbox" className="ui-checkbox" checked={layoutEditor.columns.includes(column.key)} onChange={() => setLayoutEditor((current) => ({ ...current, columns: current.columns.includes(column.key) ? current.columns.filter((key) => key !== column.key) : [...current.columns, column.key] }))} />{column.label}</label>)}</div></section>
          <section className="rounded-lg border ui-border-c p-3"><div className="mb-3 flex items-center justify-between"><h4 className="text-sm font-bold">Selected Columns <span className="font-normal ui-muted">(drag to reorder)</span></h4><button type="button" className="ui-link text-sm" onClick={() => setLayoutEditor((current) => ({ ...current, columns: [...defaultColumnKeys] }))}>Reset to Default</button></div><div className="overflow-hidden rounded-lg border ui-border-c">{layoutEditor.columns.map((key) => { const column = allColumns.find((item) => item.key === key); if (!column) return null; return <div key={key} draggable onDragStart={(event) => { setDraggedColumn(key); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', key); }} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; const rect = event.currentTarget.getBoundingClientRect(); setDragOverAfter(event.clientY > rect.top + rect.height / 2); setDragOverColumn(key); }} onDragLeave={() => setDragOverColumn((current) => current === key ? '' : current)} onDrop={(event) => { event.preventDefault(); dropLayoutColumn(key, dragOverAfter); }} onDragEnd={() => { setDraggedColumn(''); setDragOverColumn(''); setDragOverAfter(false); }} className={`report-layout-drag-row ${draggedColumn === key ? 'is-dragging' : ''} ${dragOverColumn === key && draggedColumn !== key ? (dragOverAfter ? 'is-drop-target-after' : 'is-drop-target') : ''}`}><span className="report-layout-drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span><span className="min-w-0 flex-1 font-medium">{column.label}</span><span className="text-sm ui-muted">Show</span><button type="button" className="ui-icon-btn h-7 w-7" onClick={() => setLayoutEditor((current) => ({ ...current, columns: current.columns.filter((item) => item !== key) }))} aria-label={`Remove ${column.label}`}>×</button></div>; })}</div></section>
        </div>
        </div>
      </div></div> : null}

      {!compactSalesReport ? <div className="flex flex-nowrap items-center gap-2 py-2">
        {periodControl}
        <select aria-label={branchesEnabled ? 'Branch' : 'Default branch (locked)'} disabled={!branchesEnabled || branches.length <= 1} className="ui-select h-8 text-xs" style={{ width: 145, flex: '0 0 145px' }} value={branch} onChange={(event) => { setBranch(event.target.value); setPage(1); }}>{branches.map((item) => <option key={item.id || item.name} value={String(item.id || item.name)}>{branchLabelWithCode(item) || item.id}</option>)}</select>
        <select aria-label={warehousesEnabled ? 'Warehouse' : 'Default warehouse (locked)'} disabled={!warehousesEnabled || warehouses.length <= 1} className="ui-select h-8 text-xs" style={{ width: 145, flex: '0 0 145px' }} value={warehouse} onChange={(event) => { setWarehouse(event.target.value); setPage(1); }}>{warehouses.map((item) => <option key={item.id || item.name} value={String(item.id || item.name)}>{item.name || item.warehouseName}</option>)}</select>
        <div className="ms-auto flex min-w-0 items-center justify-end gap-2">{searchControl}</div>
          </div> : null}

      <div className="relative w-full">
      <div ref={tableScrollRef} data-fill-viewport className="ui-table-scroll w-full overflow-auto rounded-lg border ui-border-c pb-12">
        <table className="ui-table ui-table-sticky" data-no-column-resize="true" style={{ width: Math.max(760, columns.reduce((sum, column) => sum + widthFor(column), 0)), minWidth: '100%', tableLayout: 'fixed' }}>
          <colgroup>{columns.map((column) => <col key={column.key} style={{ width: widthFor(column) }} />)}</colgroup>
          <thead>
            <tr>{columns.map((column) => column.key === 'action'
              ? <th key={column.key} className="relative whitespace-nowrap">{column.label}<span role="separator" aria-orientation="vertical" aria-label={`Resize ${column.label} column`} className="report-column-resizer" onPointerDown={(event) => startColumnResize(event, column.key)} /></th>
              : <ColumnHeader key={column.key} label={column.label} col={column.key} state={columnFilters} type={column.key.toLowerCase().includes('date') || column.key.endsWith('At') ? 'date' : column.money || column.numeric ? 'number' : column.key.toLowerCase().includes('status') ? 'choice' : 'text'} className={`${column.money || column.numeric ? 'ui-num ' : ''}whitespace-nowrap ${compactSalesReport && columnFilters.filters[column.key] ? 'sales-report-filter-active' : ''}`} align={column.money || column.numeric ? 'right' : 'left'} onResizeStart={startColumnResize} />)}</tr>
          </thead>
          <tbody>
            {pageRows.length ? pageRows.map((row, index) => (
              <tr key={row.id || index}>{columns.map((column) => <td key={column.key} className={column.money || column.numeric ? 'ui-num ui-money whitespace-nowrap' : ''}>{column.key === 'action' ? (documentType && row.raw ? <div className="relative flex justify-center" data-report-row-menu><button type="button" className="ui-icon-btn" aria-label={`Actions for ${row.number}`} onClick={() => setRowMenu((current) => current === row.id ? '' : row.id)}><MoreVertical size={14} /></button>{rowMenu === row.id ? <div className="absolute end-8 top-0 z-30 w-40 rounded-lg border ui-border-c bg-[rgb(var(--surface))] p-1 text-start shadow-lg"><button className="report-menu-item" type="button" onClick={() => viewDocument(row)}>View</button></div> : null}</div> : null) : customerSummary && column.key === 'party' ? <button type="button" className="text-left font-medium text-[rgb(var(--brand-ink))] hover:underline" onClick={() => { setSelectedCustomer({ party: row.party }); setPage(1); }}>{row.party}</button> : itemSummary && column.key === 'itemName' ? <button type="button" className="text-left font-medium text-[rgb(var(--brand-ink))] hover:underline" onClick={() => { setSelectedItem({ id: row.id, name: row.itemName }); setPage(1); }}>{row.itemName}</button> : groupedSalesSummary && column.key === ({ 'Category-wise Sales': 'itemCategory', 'Salesperson-wise Sales': 'salesperson', 'Monthly Sales Summary': 'month', 'Category-wise Purchase': 'itemCategory', 'Monthly Purchase Summary': 'month', 'Expense Ledger-wise': 'expenseLedger', 'Expense Category-wise': 'expenseCategory', 'Vendor-wise Expense': 'party', 'Branch-wise Expense': 'branch', 'Cost Centre-wise Expense': 'costCentre', 'Monthly Expense Analysis': 'month', 'Customer/Ledger-wise Receipts': 'party', 'Bank-wise Receipts': 'cashBankLedger', 'Vendor/Ledger-wise Payments': 'party', 'Bank-wise Payments': 'cashBankLedger' })[title] ? <button type="button" className="text-left font-medium text-[rgb(var(--brand-ink))] hover:underline" onClick={() => { setSelectedBreakdown({ kind: salesPresentation.kind, value: row[column.key], reportTitle: title }); setPage(1); }}>{row[column.key]}</button> : column.key === 'number' && documentType && row.raw ? <button type="button" className="ui-mono font-medium text-[rgb(var(--brand-ink))] hover:underline" onClick={() => viewDocument(row)}>{row[column.key] || '—'}</button> : column.key === 'status' ? <span className={`report-status report-status-${String(row[column.key] || 'recorded').toLowerCase().replace(/\s+/g, '-')}`}>{row[column.key] || 'Recorded'}</span> : column.money ? formatMoney(row[column.key], currentCompany) : row[column.key] || '—'}</td>)}</tr>
            )) : (
              <tr><td colSpan={Math.max(1, columns.length)} className="py-12 text-center ui-muted">No entries match this report and filters.</td></tr>
            )}
          </tbody>
          {filteredRows.length ? <tfoot><tr className="bg-[rgb(var(--surface-sunken))] font-medium">{columns.map((column, index) => <td key={column.key} className={column.money ? 'ui-num ui-money' : ''}>{index === 0 ? `Total (${filteredRows.length})` : column.money ? formatMoney(filteredRows.reduce((sum, row) => sum + Number(row[column.key] || 0), 0), currentCompany) : ''}</td>)}</tr></tfoot> : null}
        </table>
      </div>
      <div className={`pointer-events-none absolute inset-x-0 z-10 flex items-center justify-end text-xs ui-muted ${compactSalesReport ? 'bottom-2 px-2' : 'bottom-4 px-4'}`}><div className={`pointer-events-auto flex items-center rounded-lg border bg-[rgb(var(--surface))] shadow-sm ui-border-c ${compactSalesReport ? 'gap-1.5 px-1.5 py-0.5 text-[11px]' : 'gap-3 px-2 py-1'}`}><span>Rows per page</span><select className={`ui-select text-xs ${compactSalesReport ? 'h-6' : 'h-8'}`} style={{ width: compactSalesReport ? 54 : 72 }} value={rowsPerPage} onChange={(event) => { setRowsPerPage(Number(event.target.value)); setPage(1); }}><option>10</option><option>25</option><option>50</option></select><span>{filteredRows.length ? `${(currentPage - 1) * rowsPerPage + 1}–${Math.min(currentPage * rowsPerPage, filteredRows.length)} of ${filteredRows.length}` : '0 of 0'}</span><button type="button" className="ui-icon-btn" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><button type="button" className="ui-icon-btn" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button></div></div>
      </div>
      {documentRow && <Modal title={`${documentType} ${documentRow.number}`} onClose={() => setDocumentRow(null)}>
        {documentType === 'Invoice' && <InvoicePreview invoice={documentRow.raw} db={db} currentCompany={currentCompany} />}
        {documentType === 'Bill' && <BillPreview bill={documentRow.raw} db={db} currentCompany={currentCompany} />}
        {documentType === 'Receipt' && <ReceiptVoucher receipt={documentRow.raw} db={db} company={currentCompany} />}
      </Modal>}
    </div>
  );
};



function writeReportLocation(company, { item, category, search }, push = false) {
  const url = new URL(window.location.href);
  url.searchParams.set('booksReportCompany', company);
  url.searchParams.set('booksReport', item?.name || '');
  url.searchParams.set('booksReportCategory', category);
  if (search) url.searchParams.set('booksReportSearch', search);
  else url.searchParams.delete('booksReportSearch');
  const state = { ...window.history.state, booksReportPreviousCatalogue: push };
  if (push) window.history.pushState(state, '', url);
  else window.history.replaceState(state, '', url);
}

const catalogueBackReports = new Set([
  'Trial Balance', 'Profit & Loss', 'Balance Sheet', 'Cash Flow Statement',
  'Cost Centre Analysis', 'Cost Centre Summary', 'Cost Centre-wise P&L',
]);

const ReportsWorkspace = ({ db, currentCompany, isEnabled = () => true, canView = () => true, branches = [], warehouses = [], defaultBranchId = '', defaultWarehouseId = '', onExit = null, embedded = false, navigation = null, onLoadSamples = null, onLoadInventorySamples = null, persistLocation = false }) => {
  const reportDb = useMemo(() => ({
    ...db,
    branches: branches.length ? branches.map(branch => ({ ...branch, companyId: currentCompany.id })) : (db?.branches || []),
    warehouses: warehouses.length ? warehouses.map(warehouse => ({ ...warehouse, companyId: currentCompany.id })) : (db?.warehouses || []),
  }), [branches, currentCompany.id, db, warehouses]);
  const firstKey = 'sales';
  const [selectedKey, setSelectedKey] = useState(firstKey);
  const [openGroups, setOpenGroups] = useState(() => new Set(NAV_GROUPS.map((group) => group.title)));
  const [selectedReport, setSelectedReport] = useState(null);
  const [search, setSearch] = useState('');
  const locationCompany = String(currentCompany.profile?.backendCompanyId || currentCompany.id);


  /* A host that drives the reports from its own menu hands a new `navigation`
     each time; the workspace follows it. */
  const followNavigation = useEffectEvent(() => {
    if (!navigation) return;
    setSelectedKey(navigation.bucketKey || firstKey);
    const item = navigation.report && canView(reportViewPermission(navigation.report)) ? navigation.report : null;
    setSelectedReport(item);
    setSearch('');
    if (persistLocation) {
      const location = { category: navigation.bucketKey || firstKey, search: '' };
      writeReportLocation(locationCompany, location);
      if (item) writeReportLocation(locationCompany, { ...location, item }, true);
    }
  });
  useEffect(() => { followNavigation(); }, [navigation?.seq, locationCompany]);

  const bucket = BUCKETS[selectedKey] || BUCKETS[firstKey];
  const compactListKeys = ['sales', 'purchases', 'inventory', 'expenses', 'receipts', 'payments', 'ledgers', 'outstanding', 'gst', 'tds', 'tcs'];
  const simpleCategoryHeader = embedded && compactListKeys.includes(selectedKey);
  const universalReports = useMemo(() => {
    const items = [];
    for (const [bucketKey, value] of Object.entries(BUCKETS)) {
      if ((value.feature && !isEnabled(value.feature)) || !canViewBucket(bucketKey, canView)) continue;
      for (const item of value.reports || []) {
        if ((!item.feature || isEnabled(item.feature)) && canView(reportViewPermission({ ...item, bucketKey }))) items.push({ ...item, bucketKey, category: value.title });
      }
    }
    for (const group of NAV_GROUPS) {
      for (const item of group.direct || []) {
        if ((!item.feature || isEnabled(item.feature)) && canView(reportViewPermission(item))) items.push({ ...item, bucketKey: group.bucket || '', category: group.title, source: group.title === 'Financial Statements' ? 'ledgers' : 'cashBank' });
      }
    }
    return items.filter((item, index, rows) => rows.findIndex((candidate) => candidate.name === item.name && candidate.bucketKey === item.bucketKey) === index);
  }, [isEnabled, canView]);
  const reportItems = useRef(universalReports);
  useEffect(() => { reportItems.current = universalReports; }, [universalReports]);
  useEffect(() => {
    if (!persistLocation) return;
    const restoreLocation = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('booksReportCompany') !== locationCompany) {
        setSelectedReport(null);
        setSelectedKey(firstKey);
        setSearch('');
        return;
      }
      const category = params.get('booksReportCategory');
      setSelectedKey(BUCKETS[category] ? category : firstKey);
      setSelectedReport(reportItems.current.find((item) => item.name === params.get('booksReport')) || null);
      setSearch(params.get('booksReportSearch') || '');
    };
    restoreLocation();
    window.addEventListener('popstate', restoreLocation);
    return () => window.removeEventListener('popstate', restoreLocation);
  }, [persistLocation, locationCompany]);

  const query = search.trim().toLowerCase();
  const businessReportList = compactListKeys.includes(selectedKey) && (!query || simpleCategoryHeader);
  const reports = query && !simpleCategoryHeader
    ? universalReports.filter((item) => `${item.name} ${item.category}`.toLowerCase().includes(query))
    : (bucket.reports || [])
        .filter((item) => (!item.feature || isEnabled(item.feature)) && canView(reportViewPermission({ ...item, bucketKey: selectedKey })))
        .map((item) => ({ ...item, bucketKey: selectedKey, category: bucket.title }));

  const openReport = (item) => {
    if (!canView(reportViewPermission(item))) return;
    if (persistLocation) {
      writeReportLocation(locationCompany, { category: selectedKey, search });
      writeReportLocation(locationCompany, { category: item.bucketKey || selectedKey, search, item }, true);
    }
    setSelectedReport(item);
  };

  const backToReports = () => {
    if (persistLocation && window.history.state?.booksReportPreviousCatalogue) {
      window.history.back();
      return;
    }
    if (persistLocation) writeReportLocation(locationCompany, { category: selectedKey, search });
    setSelectedReport(null);
  };
  const withCatalogueBack = (content) => catalogueBackReports.has(selectedReport?.name)
    ? <div>
        <div className="px-3 pt-3 lg:px-4 print:hidden"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={backToReports}><ArrowLeft size={14} aria-hidden="true" /> Back to reports</button></div>
        {content}
      </div>
    : content;

  if (selectedReport) {
    if (!canView(reportViewPermission(selectedReport))) return <div className="p-5 text-sm ui-muted">You do not have access to this report.</div>;
    const reportBucket = BUCKETS[selectedReport.bucketKey] || { title: selectedReport.category || 'Report', source: selectedReport.source || bucket?.source };
    if (selectedReport.name === 'Cost Centre Analysis') return withCatalogueBack(<DimensionReport currentCompany={currentCompany} canExport={canView('REPORTS::Centre Analysis::EXPORT')} />);
    if (selectedReport.name === 'Cost Centre Summary' || selectedReport.name === 'Cost Centre-wise P&L') return withCatalogueBack(<CostCentreReports mode={selectedReport.name === 'Cost Centre Summary' ? 'summary' : 'pnl'} db={reportDb} currentCompany={currentCompany} canExport={canView('REPORTS::Centre Analysis::EXPORT')} />);
    if (selectedReport.name === 'Profit & Loss') return withCatalogueBack(<ProfitLossReport db={reportDb} currentCompany={currentCompany} branches={reportDb.branches || []} onBack={backToReports} onLoadSamples={onLoadSamples} />);
    if (selectedReport.name === 'Balance Sheet') return withCatalogueBack(<BalanceSheetReport db={reportDb} currentCompany={currentCompany} onBack={backToReports} />);
    if (selectedReport.name === 'Trial Balance') return withCatalogueBack(<TrialBalanceReport db={reportDb} currentCompany={currentCompany} onBack={backToReports} />);
    if (selectedReport.name === 'Tally Export') return <TallyExport db={reportDb} currentCompany={currentCompany} onBack={backToReports} />;
    if (selectedReport.name === 'Cash Flow Statement') return withCatalogueBack(<CashFlowReport db={reportDb} currentCompany={currentCompany} onBack={backToReports} />);
    if (selectedReport.name === 'Inventory Register') return <InventoryRegisterReport db={reportDb} currentCompany={currentCompany} onBack={backToReports} />;
    if (!['sales', 'purchases', 'expenses', 'receipts', 'payments'].includes(selectedReport.bucketKey)) return <CatalogReport title={selectedReport.name} db={reportDb} currentCompany={currentCompany} onBack={backToReports} />;
    return (
      <div className="min-h-[calc(100dvh-4rem)] w-full bg-[rgb(var(--surface))]">
        <GenericReport title={selectedReport.name} bucket={reportBucket} db={reportDb} currentCompany={currentCompany} onBack={backToReports} isEnabled={isEnabled} canView={canView} defaultBranchId={defaultBranchId} defaultWarehouseId={defaultWarehouseId} />
      </div>
    );
  }

  const Icon = bucket.icon || FileSpreadsheet;
  return (
    <div className="space-y-0">
      {!embedded ? <div
        className="reports-page-bar sticky top-0 z-50 grid grid-cols-1 items-center gap-3 border-b py-2.5 ui-border-c sm:grid-cols-[1fr_minmax(16rem,24rem)_1fr]"
        style={{ backgroundColor: 'rgb(var(--app-bg))', boxShadow: '0 8px 16px rgb(0 0 0 / 0.04)' }}
      >
        <div className="flex items-center gap-2.5">
          {onExit ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={onExit} aria-label="Back to application"><ArrowLeft size={15} aria-hidden="true" /> Back to app</button> : null}
          <EntityMark entity="report" /><h1 className="ui-t-page">Reports</h1>
        </div>
        <label className="relative block w-full">
          <Search size={17} className="absolute start-3 top-1/2 -translate-y-1/2 ui-subtle" aria-hidden="true" />
          <input className="ui-input w-full ps-10" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search all reports…" aria-label="Search all reports" />
        </label>
        <span aria-hidden="true" />
      </div> : null}
      <div className={embedded ? 'flex min-h-0 bg-[rgb(var(--surface))]' : 'flex min-h-[calc(100dvh-12rem)] overflow-hidden border ui-border-c bg-[rgb(var(--surface))]'}>
        {!embedded ? <ReportSidebar selectedKey={selectedKey} setSelectedKey={setSelectedKey} openGroups={openGroups} setOpenGroups={setOpenGroups} onOpenReport={openReport} isEnabled={isEnabled} canView={canView} /> : null}
        <main className={embedded ? 'min-w-0 flex-1 p-2' : 'min-w-0 flex-1 p-5 lg:p-7'}>
          {simpleCategoryHeader ? <PageHeader title={bucket.title} entity="report" actions={selectedKey === 'inventory' && onLoadInventorySamples ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onLoadInventorySamples}>{(db.sampleScenarioSets || []).some(entry => String(entry.companyId) === String(currentCompany.id) && entry.key === `inventory-reports-v1:${currentCompany.id}`) ? 'Update inventory examples' : 'Add inventory report examples'}</button> : null} /> : <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b ui-border-c pb-4">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-[rgb(var(--heading-bg))]"><Icon size={17} /></span>
              <div><h2 className="text-sm font-bold">{query ? 'Search results' : bucket.title}</h2><p className="ui-muted text-xs">{reports.length} report{reports.length === 1 ? '' : 's'} available</p></div>
            </div>
            {embedded ? <div className="flex flex-wrap items-center gap-2">{onLoadSamples ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onLoadSamples} disabled={(db.sampleScenarioSets || []).some((entry) => String(entry.companyId) === String(currentCompany.id) && String(entry.key).startsWith('linked-v1:'))}>{(db.sampleScenarioSets || []).some((entry) => String(entry.companyId) === String(currentCompany.id) && String(entry.key).startsWith('linked-v1:')) ? 'Sample entries loaded' : 'Add 12 months of sample entries'}</button> : null}<label className="relative block w-full max-w-72"><Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 ui-subtle" aria-hidden="true" /><input className="ui-input w-full ps-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reports…" aria-label="Search reports" /></label></div> : null}
          </div>}
          <div className={businessReportList ? 'flex flex-col gap-0.5' : 'grid overflow-hidden rounded-xl border ui-border-c xl:grid-cols-2'}>
            {reports.map((item) => (
              <button key={`${item.bucketKey || selectedKey}-${item.name}`} type="button" onClick={() => openReport(item)} className={`group flex w-full items-center text-left transition-colors hover:bg-[rgb(var(--heading-bg))] focus-visible:z-10 ${businessReportList ? 'min-h-9 gap-2 rounded-lg px-3 py-1.5' : `min-h-12 gap-3 border-b ui-border-c px-4 py-3 ${selectedKey === 'ledgers' && !query ? 'last:border-b-0' : 'xl:odd:border-e'}`}`}>
                <span className={`grid flex-none place-items-center rounded-lg bg-[rgb(var(--surface-sunken))] transition-colors group-hover:bg-[rgb(var(--surface))] ${businessReportList ? 'h-6 w-6' : 'h-7 w-7'}`}><FileSpreadsheet size={businessReportList ? 13 : 14} className="ui-muted" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
                <ChevronRight size={15} className="ui-subtle transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </button>
            ))}
            {!reports.length ? <div className="col-span-full rounded-xl border border-dashed ui-border-c px-5 py-12 text-center text-sm ui-muted">No reports match “{search}”.</div> : null}
          </div>
        </main>
      </div>
    </div>
  );
};

const ReportSidebar = ({ selectedKey, setSelectedKey, openGroups, setOpenGroups, onOpenReport, isEnabled, canView }) => {
  const toggle = (title) => setOpenGroups((current) => {
    const next = new Set(current);
    if (next.has(title)) next.delete(title); else next.add(title);
    return next;
  });
  return (
    <aside className="settings-catalog ui-rail hidden w-[15rem] flex-none overflow-y-auto sm:block" aria-label="Report categories">
      <nav className="space-y-1">
        {NAV_GROUPS.map((group) => {
          const keys = (group.keys || []).filter((key) => (!BUCKETS[key]?.feature || isEnabled(BUCKETS[key].feature)) && canViewBucket(key, canView));
          const direct = (group.direct || []).filter((item) => (!item.feature || isEnabled(item.feature)) && canView(reportViewPermission(item)));
          if (!keys.length && !direct.length) return null;
          const open = openGroups.has(group.title);
          return (
            <div key={group.title}>
              <button type="button" onClick={() => toggle(group.title)} className="ui-nav-item" data-level="module" data-tone="reports">
                {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<span>{group.title}</span>
              </button>
              {open ? (
                <div className="mt-0.5 space-y-0.5 pl-5">
                  {keys.map((key) => {
                    const item = BUCKETS[key];
                    return <button key={key} type="button" data-active={selectedKey === key ? 'true' : undefined} data-tone="reports" onClick={() => setSelectedKey(key)} className="ui-nav-item">{item.title}</button>;
                  })}
                  {direct.map((item) => (
                    <button key={item.name} type="button" data-tone="reports" onClick={() => onOpenReport?.({ ...item, bucketKey: group.bucket || '', category: group.title, source: group.title === 'Financial Statements' ? 'ledgers' : 'cashBank' })} className="ui-nav-item">{item.name}</button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>
    </aside>
  );
};

/** Reports, with a warning above when the books here are not whole. */
const ReportsWorkspaceWithNotice = (props) => (
  <>
    <SyncProblemsNotice problems={props.db?.syncProblems} />
    <ReportsWorkspace {...props} />
  </>
);

export default ReportsWorkspaceWithNotice;

