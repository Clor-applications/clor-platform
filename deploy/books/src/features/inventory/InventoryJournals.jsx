import { blockIfClosed } from '../../utils/bookClose';
import { connected, claimStockNumbers } from '../../api/locationSeries';
import React, { useRef, useState } from 'react';
import { ArrowRight, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import InvoiceLineImport from '../sales/InvoiceLineImport';
import DocNumberingPopover from '../../components/DocNumberingPopover';
import VoucherSeriesSelect from '../../components/VoucherSeriesSelect';
import { bumpCompanyNextNumber, getDocSettings, getNumberingDocuments, nextFreeVoucherNumber } from '../../utils/docSettings';
import AttachmentControl from '../../components/AttachmentControl';
import BranchField from '../../components/BranchField';
import WarehouseField from '../../components/WarehouseField';
import { discardAttachmentDraft, markAttachmentSave } from '../../components/pendingAttachments';
import ListPeriodPicker from '../../components/list/ListPeriodPicker';
import { LIST_PERIODS, usePeriodFilter } from '../../components/ListControls';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import DocumentListShell from '../../components/list/DocumentListShell';
import ItemPicker from '../../components/pickers/ItemPicker';
import { usePermissions } from '../../permissions/usePermissions';
import { firstQuantityPrecisionError, itemQuantityPrecision, unitQuantityStep } from '../../data/uoms';
import { todayIso, formatDateIn } from '../../utils/dates';
import { formatMoney, formatNumber } from '../../utils/money';
import { latestPurchaseRate } from '../../utils/pricing';
import { isStockItem } from '../../utils/inventory';
import InventoryVoucherPage from './InventoryVoucherPage';
import { conversionTotal, isInventoryJournal, materialAmount, materialTotal, prepareInventoryJournal } from './inventoryJournalModel';

const PERIOD_OPTIONS = Object.fromEntries(LIST_PERIODS.map(({ key, label }) => [key, label]));
const JOURNAL_EXPORT_COLUMNS = [
  { key: 'number', label: 'Journal No.' },
  { key: 'date', label: 'Date' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'production', label: 'Production' },
  { key: 'status', label: 'Status' },
  { key: 'amount', label: 'Amount' },
];
const IMPORT_SECTIONS = ['Consumption', 'Production'];
const IMPORT_COLUMNS = ['Section', 'Item Code', 'Item Name', 'Quantity', 'Rate'];
const newLine = () => ({ itemId: '', quantity: '', rate: '' });
const same = (a, b) => String(a) === String(b);

const VOUCHER_KEY = 'inventoryJournal';

function journalNumbering(db, company, branchId) {
  const settings = getDocSettings(db, company, { branchId }).numbering[VOUCHER_KEY];
  const automatic = settings.enabled !== false && settings.mode !== 'manual';
  const takenNumbers = getNumberingDocuments(db, company.id, VOUCHER_KEY).map((row) => String(row.number || '').trim());
  const generated = automatic ? nextFreeVoucherNumber({ db, company, voucherKey: VOUCHER_KEY, branchId, takenNumbers }) : '';
  return { settings, automatic, takenNumbers, generated };
}

function MaterialFlow({ children: [consumption, production] }) {
  return (
    <div className="invoice-lines grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)]">
      {consumption}
      <div className="flex justify-center py-1 md:items-start md:pt-9" role="img" aria-label="Materials convert into finished goods">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-[rgb(var(--heading-bg))] text-[rgb(var(--brand))]">
          <ArrowRight size={16} className="rotate-90 md:rotate-0" aria-hidden="true" />
        </span>
      </div>
      {production}
    </div>
  );
}

function MaterialsTable({ title, lines, company, db, setDb, warehouseId, update, automaticRate = false, expenses = [], updateExpenses, actions }) {
  return (
    <section className="min-w-0" aria-label={title}>
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
        <h2 className="ui-t-sec">{title}</h2>
        {actions}
      </div>
      <table className="ui-table ui-grid-dense w-full table-fixed" aria-label={`${title} items`}>
        <colgroup>
          <col />
          <col className="w-[15%]" />
          <col className="w-[19%]" />
          <col className="w-[21%]" />
          {update && <col className="w-8" />}
        </colgroup>
        <thead className="ui-sunken">
          <tr>
            <th className="ui-th text-left">Item</th>
            <th className="ui-th ui-num">Qty</th>
            <th className="ui-th ui-num">Rate</th>
            <th className="ui-th ui-num">Amount</th>
            {update && <th aria-label="Remove item" />}
          </tr>
        </thead>
        <tbody className="ui-rows">
          {lines.map((line, index) => {
            const setLine = (patch) => update(lines.map((current, i) => i === index ? { ...current, ...patch } : current));
            return (
              <tr key={index}>
                <td className="px-2 py-1 break-words">{update ? <ItemPicker db={db} setDb={setDb} itemFilter={isStockItem} currentCompany={company}
                  warehouseId={warehouseId} value={line.itemId} label={null}
                  onChange={(itemId, picked) => {
                    const item = picked || db.items.find((row) => same(row.id, itemId));
                    setLine({ itemId, rate: !itemId ? '' : latestPurchaseRate({ db, companyId: company.id, itemId, item }).rate });
                  }} /> : line.itemName}</td>
                <td className="px-2 py-1 ui-num">{update ? <input aria-label={`${title} quantity ${index + 1}`} className="ui-input w-full text-right"
                  type="number" min="0" step={unitQuantityStep(itemQuantityPrecision(db, company.id, line))}
                  value={line.quantity} onChange={(event) => setLine({ quantity: event.target.value })} /> : formatNumber(line.quantity, company, { minimumFractionDigits: 0, maximumFractionDigits: 6 })}</td>
                <td className="px-2 py-1 ui-num">{update && !automaticRate ? <input aria-label={`${title} rate ${index + 1}`} className="ui-input w-full text-right"
                  type="number" min="0" step="any" value={line.rate} onChange={(event) => setLine({ rate: event.target.value })} /> : formatMoney(line.rate || 0, company)}</td>
                <td className="px-2 py-1 ui-num break-words">{formatMoney(line.amount ?? materialAmount(line), company)}</td>
                {update && <td className="text-center"><button type="button" className="ui-icon-btn text-[rgb(var(--neg))]" aria-label={`Remove ${title.toLowerCase()} line ${index + 1}`}
                  onClick={() => update(lines.length === 1 ? [newLine()] : lines.filter((_, i) => i !== index))}><Trash2 size={16} aria-hidden="true" /></button></td>}
              </tr>
            );
          })}
          {expenses.map((expense, index) => {
            const editExpense = (patch) => updateExpenses(expenses.map((line, i) => i === index ? { ...line, ...patch } : line));
            return (
              <tr key={`expense-${index}`}>
                <td colSpan={3} className="px-2 py-1">{updateExpenses
                  ? <input aria-label={`Expense name ${index + 1}`} className="ui-input w-full" placeholder="Expense name"
                    value={expense.name} onChange={(event) => editExpense({ name: event.target.value })} />
                  : expense.name}</td>
                <td className="px-2 py-1 ui-num">{updateExpenses
                  ? <input aria-label={`Expense amount ${index + 1}`} className="ui-input w-full text-right" type="number"
                    min="0" step="0.01" value={expense.amount} onChange={(event) => editExpense({ amount: event.target.value })} />
                  : formatMoney(expense.amount, company)}</td>
                {updateExpenses && <td className="text-center"><button type="button" className="ui-icon-btn text-[rgb(var(--neg))]"
                  aria-label={`Remove expense line ${index + 1}`} onClick={() => updateExpenses(expenses.filter((_, i) => i !== index))}>
                  <Trash2 size={16} aria-hidden="true" />
                </button></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 ${update ? 'justify-between' : 'justify-end'}`}>
        {update && <div className="flex flex-wrap gap-2">
          <button type="button" className="ui-btn ui-btn-soft ui-btn-sm" aria-label={`Add item to ${title.toLowerCase()}`}
            onClick={() => update([...lines, newLine()])}><Plus size={14} aria-hidden="true" /> Add Item</button>
          {updateExpenses && <button type="button" className="ui-btn ui-btn-soft ui-btn-sm"
            onClick={() => updateExpenses([...expenses, { name: '', amount: '' }])}><Plus size={14} aria-hidden="true" /> Add Expense</button>}
        </div>}
        <div className="flex items-baseline gap-3 pr-2 text-sm">
          <span className="ui-muted">Total</span>
          <strong className="ui-num">{formatMoney(conversionTotal(lines, expenses), company)}</strong>
        </div>
      </div>
    </section>
  );
}

export function InventoryJournalDetails({ document, currentCompany, warehouses, branches = [], onBack }) {
  const tables = { company: currentCompany };
  return <InventoryVoucherPage title={document.number} label="Inventory Journal" document={document} entityType="inventoryJournal" attachmentEntityType="stockAdjustment"
    branchId={document.attachmentBranchId || document.branchId} company={currentCompany} onBack={onBack}>
    <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2">
      <span>{formatDateIn(document.date, currentCompany)}</span>
      {(branches.find((branch) => same(branch.id, document.branchId))?.name || document.branchName)
        && <span>{branches.find((branch) => same(branch.id, document.branchId))?.name || document.branchName}</span>}
      <span>{warehouses.find((warehouse) => same(warehouse.id, document.warehouseId))?.name || document.warehouseName}</span>
      {document.refNo && <span>Ref No. {document.refNo}</span>}
      {document.refDate && <span>Ref Date {formatDateIn(document.refDate, currentCompany)}</span>}
      {document.reason && <span>{document.reason}</span>}
    </div>
    <MaterialFlow>
      <MaterialsTable {...tables} title="Consumption" lines={document.consumption} expenses={document.expenses} />
      <MaterialsTable {...tables} title="Production" lines={document.production} />
    </MaterialFlow>
  </InventoryVoucherPage>;
}

export default function InventoryJournals({ db, inventoryDb = db, setDb, currentCompany, branches = db.branches || [], warehouses = [], activeBranchId, activeWarehouseId }) {
  const { can } = usePermissions();
  const canCreate = can('INVENTORY::Stock Adjustment::CREATE');
  const saveNewItem = can('MASTERS::Items::CREATE') ? setDb : undefined;
  const [form, setForm] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [numberingOpen, setNumberingOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [query, setQuery] = useState('');
  const period = usePeriodFilter();
  const [error, setError] = useState('');
  const pending = useRef(false);
  const journals = (db.stockAdjustments || []).filter((row) => isInventoryJournal(row) && same(row.companyId, currentCompany.id)
    && (row.warehouseId ? warehouses.some((warehouse) => same(warehouse.id, row.warehouseId))
      : row.status === 'Draft' && branches.some((branch) => same(branch.id, row.branchId))));
  const selected = journals.find((journal) => journal.id === selectedId);
  const selectableItems = (inventoryDb.items || []).filter(isStockItem);
  const pickerDb = { ...inventoryDb, branches, warehouses };
  const start = () => {
    pending.current = false;
    setError('');
    const activeWarehouse = warehouses.find((warehouse) => same(warehouse.id, activeWarehouseId));
    const branchId = activeWarehouse?.branchId || branches.find((branch) => same(branch.id, activeBranchId))?.id
      || branches[0]?.id || warehouses[0]?.branchId || '';
    const defaults = warehouses.filter((warehouse) => same(warehouse.branchId, branchId));
    setForm({ id: globalThis.crypto.randomUUID(), date: todayIso(), branchId,
      warehouseId: activeWarehouse?.id || (defaults.length === 1 ? defaults[0].id : ''),
      reason: '', refNo: '', refDate: '', consumption: [newLine()], production: [newLine()], expenses: [] });
  };

  const openJournal = (journal) => {
    if (journal.status !== 'Draft' || !canCreate) {
      setSelectedId(journal.id);
      return;
    }
    pending.current = false;
    setError('');
    setForm(journal);
  };

  if (selected) return <InventoryJournalDetails document={selected} currentCompany={currentCompany} warehouses={warehouses} branches={branches} onBack={() => setSelectedId(null)} />;

  if (form) {
    const savedDraft = journals.find((journal) => journal.id === form.id && journal.status === 'Draft');
    const numberingDb = { ...inventoryDb, branches };
    const numbering = journalNumbering(numberingDb, currentCompany, form.branchId);
    const canTypeNumber = !savedDraft && (!numbering.automatic || numbering.settings.allowManualOverride);
    const manualNumber = canTypeNumber ? form.manualNumber : undefined;
    const numberValue = savedDraft?.number ?? manualNumber ?? numbering.generated;
    const draftKey = `inventory-journal:${form.id}`;
    const locationWarehouses = warehouses.filter((warehouse) => same(warehouse.branchId, form.branchId));
    const changeLocation = (branchId) => {
      const options = warehouses.filter((warehouse) => same(warehouse.branchId, branchId));
      setForm((previous) => ({ ...previous, branchId, warehouseId: options.length === 1 ? options[0].id : '' }));
    };
    const closeForm = () => {
      discardAttachmentDraft(draftKey);
      setImportOpen(false);
      setForm(null);
    };
    const singleOutput = form.production.length === 1;
    const expenses = form.expenses || [];
    const total = conversionTotal(form.consumption, expenses);
    const production = singleOutput ? form.production.map((line) => ({
      ...line, rate: Number(line.quantity) > 0 ? total / Number(line.quantity) : 0,
    })) : form.production;
    const change = (key, value) => {
      setError('');
      setForm((previous) => ({ ...previous, [key]: value }));
    };
    const save = async (draft) => {
      if (!canCreate || pending.current) return;
      const closed = blockIfClosed(db, currentCompany.id, savedDraft?.date, 'This inventory journal') ||
        blockIfClosed(db, currentCompany.id, form.date, 'This inventory journal');
      if (closed) { setError(closed); return; }
      const warehouse = locationWarehouses.find((row) => same(row.id, form.warehouseId));
      if (!draft && !warehouse) { setError('Choose an accessible warehouse.'); return; }
      if (!warehouse && !branches.some((branch) => same(branch.id, form.branchId))) { setError('Choose a location.'); return; }
      const draftLines = (lines) => lines.map((line) => ({ ...line, itemName: selectableItems.find((item) => same(item.id, line.itemId))?.name || '' }));
      const result = draft
        ? { consumption: draftLines(form.consumption), production: draftLines(production), expenses }
        : prepareInventoryJournal(inventoryDb, currentCompany.id, { ...form, production });
      if (result.error) { setError(result.error); return; }
      const number = String(numberValue || '').trim();
      if (!number) { setError('Enter a journal number.'); return; }
      if (!savedDraft && numbering.takenNumbers.some((taken) => taken.toLowerCase() === number.toLowerCase())) {
        setError('That journal number is already in use.'); return;
      }
      const id = form.id;
      let reserved;
      if (!savedDraft && connected()) {
        pending.current = true;
        try {
          [reserved] = await claimStockNumbers(VOUCHER_KEY, form.branchId, form.date, numbering.settings,
            String(id), numbering.takenNumbers, 1, manualNumber === undefined ? undefined : number);
        } catch (error) { pending.current = false; setError(error.message); return; }
      }
      if (!savedDraft) markAttachmentSave(draftKey, id);
      const createdAt = savedDraft?.createdAt || new Date().toISOString();
      pending.current = true;
      setDb((previous) => {
        const rows = previous.stockAdjustments || [];
        const existing = rows.find((row) => row.id === id);
        if (existing && existing.status !== 'Draft') return previous;
        const company = (previous.companies || []).find((row) => row.id === currentCompany.id) || currentCompany;
        const currentNumbering = journalNumbering({ ...previous, branches }, company, form.branchId);
        const issuedNumber = existing?.number ?? reserved ?? (manualNumber === undefined ? currentNumbering.generated : number);
        if (!issuedNumber || (!existing && currentNumbering.takenNumbers.some((taken) => taken.toLowerCase() === issuedNumber.toLowerCase()))) return previous;
        const record = {
          ...result, id, kind: 'inventoryJournal', number: issuedNumber,
          companyId: currentCompany.id, date: form.date, refNo: form.refNo.trim(), refDate: form.refDate,
          warehouseId: warehouse?.id || '', warehouseName: warehouse?.name || '', branchId: form.branchId,
          branchName: branches.find((branch) => same(branch.id, form.branchId))?.name || '',
          attachmentBranchId: existing?.attachmentBranchId || existing?.branchId || form.branchId,
          reason: form.reason.trim(), status: draft ? 'Draft' : 'Posted', createdAt,
        };
        const scoped = company.docSettings?.numberingByBranch?.[form.branchId]?.[VOUCHER_KEY] ? form.branchId : null;
        const companies = !existing && currentNumbering.automatic && previous.companies?.length
          ? bumpCompanyNextNumber({ db: previous, companyId: company.id, voucherKey: VOUCHER_KEY, usedNumber: issuedNumber, branchId: scoped, issuedSettings: currentNumbering.settings })
          : previous.companies;
        return { ...previous, ...(companies ? { companies } : {}),
          stockAdjustments: existing ? rows.map((row) => row.id === id ? record : row) : [...rows, record] };
      });
      if (!draft) setSelectedId(id);
      setForm(null);
    };

    const importLines = (rows, replace) => {
      const imported = rows.map(({ section, itemId, quantity, rate }) => ({
        section, itemId, quantity, rate: rate ?? latestPurchaseRate({
          db: inventoryDb, companyId: currentCompany.id, itemId,
          item: selectableItems.find((item) => same(item.id, itemId)),
        }).rate,
      }));
      const issue = firstQuantityPrecisionError(inventoryDb, currentCompany.id, imported);
      if (issue) throw new Error(issue);
      const changes = {};
      for (const section of IMPORT_SECTIONS) {
        const lines = imported.filter((line) => line.section === section).map(({ itemId, quantity, rate }) => ({ itemId, quantity, rate }));
        if (!lines.length) continue;
        const key = section.toLowerCase();
        const entered = form[key].filter((line) => line.itemId || line.quantity !== '' || line.rate !== '');
        changes[key] = replace ? lines : [...entered, ...lines];
      }
      setForm((previous) => ({ ...previous, ...changes }));
      setImportOpen(false);
    };
    return (
      <form className="ui-creation-form invoice-editor space-y-2" onSubmit={(event) => { event.preventDefault(); save(false); }} noValidate>
        <header className="ui-page-heading flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="ui-t-sec">{savedDraft ? 'Edit Inventory Journal' : 'New Inventory Journal'}</h1>
            {!savedDraft && <VoucherSeriesSelect db={numberingDb} setDb={setDb} currentCompany={currentCompany}
              voucherKey={VOUCHER_KEY} branchId={form.branchId} onSelect={() => change('manualNumber', undefined)} />}
          </div>
          <div className="flex gap-2">
            <AttachmentControl target={{ entityType: 'stockAdjustment', entityId: savedDraft?.id, branchId: savedDraft?.attachmentBranchId || savedDraft?.branchId || form.branchId }} draftKey={draftKey} />
            <button type="button" className="ui-btn ui-btn-secondary" onClick={closeForm}>Back</button>
            <button type="button" className="ui-btn ui-btn-secondary" onClick={() => save(true)}>Save Draft</button>
            <button type="submit" className="ui-btn ui-btn-primary">Post Journal</button>
          </div>
        </header>
        <div className="ui-doc-section invoice-head grid grid-cols-1 gap-x-4 gap-y-3 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="min-w-0">
                <BranchField value={form.branchId} options={branches} onChange={changeLocation} />
              </div>
              <div className="min-w-0">
                <WarehouseField label="Warehouse" value={form.warehouseId} options={locationWarehouses}
                  onChange={(warehouseId) => change('warehouseId', warehouseId)} showSourceHint={false} />
              </div>
            </div>
            <div>
              <label htmlFor="inventory-journal-narration" className="ui-label">Narration</label>
              <input id="inventory-journal-narration" className="ui-input w-full" value={form.reason} onChange={(event) => change('reason', event.target.value)} placeholder="Optional" />
            </div>
          </div>
          <div className="space-y-3 lg:border-s lg:border-[rgb(var(--border))] lg:ps-4">
            <div className="document-number-row">
              <div className="min-w-0">
                <label htmlFor="inventory-journal-number" className="ui-label">Journal No.</label>
                <div className="relative">
                  <input id="inventory-journal-number" className={`ui-input ui-mono w-full ${savedDraft ? '' : 'pe-9'}`} value={numberValue}
                    readOnly={!canTypeNumber} onChange={(event) => change('manualNumber', event.target.value)} required />
                  {!savedDraft && <button type="button" className="ui-icon-btn absolute end-1 top-1/2 -translate-y-1/2 !h-7 !w-7"
                    aria-label="Inventory journal numbering settings" aria-expanded={numberingOpen} onClick={() => setNumberingOpen(true)}>
                    <SlidersHorizontal size={15} aria-hidden="true" />
                  </button>}
                </div>
                {numberingOpen && <DocNumberingPopover db={numberingDb} setDb={setDb} currentCompany={currentCompany}
                  voucherKey={VOUCHER_KEY} branchId={form.branchId} settings={numbering.settings} title="Inventory Journal numbering"
                  sampleLabel="Next inventory journal will be" onClose={() => setNumberingOpen(false)}
                  onSaved={() => change('manualNumber', undefined)} />}
              </div>
              <div className="min-w-0">
                <label htmlFor="inventory-journal-date" className="ui-label">Date</label>
                <input id="inventory-journal-date" type="date" className="ui-input w-full" value={form.date} onChange={(event) => change('date', event.target.value)} required />
              </div>
            </div>
            <div className="document-number-row">
              <div className="min-w-0">
                <label htmlFor="inventory-journal-ref-no" className="ui-label">Ref No.</label>
                <input id="inventory-journal-ref-no" className="ui-input w-full" value={form.refNo} onChange={(event) => change('refNo', event.target.value)} placeholder="Optional" />
              </div>
              <div className="min-w-0">
                <label htmlFor="inventory-journal-ref-date" className="ui-label">Ref Date</label>
                <input id="inventory-journal-ref-date" type="date" className="ui-input w-full" value={form.refDate} onChange={(event) => change('refDate', event.target.value)} />
              </div>
            </div>
          </div>
        </div>
        {importOpen && <InvoiceLineImport items={selectableItems.filter((item) => same(item.companyId, currentCompany.id))}
          documentLabel="Inventory Journal" templateColumns={IMPORT_COLUMNS} sections={IMPORT_SECTIONS}
          onImport={importLines} onClose={() => setImportOpen(false)} />}
        <MaterialFlow>
          <MaterialsTable title="Consumption" db={pickerDb} setDb={saveNewItem} company={currentCompany} warehouseId={form.warehouseId}
            lines={form.consumption} update={(lines) => change('consumption', lines)} expenses={expenses}
            updateExpenses={(lines) => change('expenses', lines)}
            actions={<button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setImportOpen(true)}>Import</button>} />
          <MaterialsTable title="Production" db={pickerDb} setDb={saveNewItem} company={currentCompany} warehouseId={form.warehouseId} lines={production} automaticRate={singleOutput} update={(lines) => change('production', lines)} />
        </MaterialFlow>
        {error && <p className="text-sm text-[rgb(var(--neg))]" role="alert">{error}</p>}
      </form>
    );
  }

  const visible = journals.filter((row) => period.inRange(row.date) && [row.number, row.refNo, row.reason, row.warehouseName, ...row.production.map((line) => line.itemName)]
    .some((value) => String(value || '').toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const exportJournals = (key) => {
    const format = exportFormatFromKey(key);
    if (!format) return;
    const headline = 'Inventory Journal';
    runListExport({
      format, title: headline, fileName: `InventoryJournals_${currentCompany.name || 'company'}`, label: 'journal(s)',
      subtitle: period.dateFrom || period.dateTo
        ? `${formatDateIn(period.dateFrom, currentCompany)} – ${formatDateIn(period.dateTo, currentCompany)}`
        : PERIOD_OPTIONS[period.period],
      columns: JOURNAL_EXPORT_COLUMNS,
      rows: visible.map((row) => ({
        number: row.number,
        date: formatDateIn(row.date, currentCompany),
        warehouse: row.warehouseName,
        production: row.production.map((line) => line.itemName).filter(Boolean).join(', '),
        status: row.status,
        amount: materialTotal(row.production),
      })),
    });
  };

  return <DocumentListShell title="Inventory Journal" company={currentCompany} compact tight
    headerExtras={<ListPeriodPicker options={PERIOD_OPTIONS} period={period.period} from={period.dateFrom} to={period.dateTo}
      company={currentCompany} onApply={(key, from, to) => {
        period.setPeriod(key);
        if (key === 'custom') { period.setDateFrom(from); period.setDateTo(to); }
      }} />}
    moreItems={[exportMenuItem('Export inventory journals')]} onMoreSelect={exportJournals}
    search={{ value: query, onChange: setQuery, label: 'Search inventory journals', placeholder: 'Search inventory journals' }}
    primary={canCreate ? <button type="button" className="ui-btn ui-btn-primary" onClick={start}><Plus size={15} /> New Inventory Journal</button> : null}>
    <div className="min-w-0 max-w-full overflow-x-clip">
      <table className="ui-table ui-table-sticky [&_td]:whitespace-normal [&_th]:whitespace-normal [overflow-wrap:anywhere]" style={{ width: '100%', minWidth: 0, tableLayout: 'fixed' }}>
      <colgroup><col className="w-[13%]" /><col className="w-[14%]" /><col className="w-[25%]" /><col /><col className="w-[12%]" /><col className="w-[16%]" /></colgroup>
      <thead><tr><th>Journal No.</th><th>Date</th><th>Warehouse</th><th>Production</th><th>Status</th><th className="ui-num">Amount</th></tr></thead>
      <tbody className="ui-rows">{visible.map((row) => <tr key={row.id} onClick={() => openJournal(row)}>
        <td><button type="button" onClick={(event) => { event.stopPropagation(); openJournal(row); }}>{row.number}</button></td>
        <td>{formatDateIn(row.date, currentCompany)}</td><td>{row.warehouseName}</td><td>{row.production.map((line) => line.itemName).join(', ')}</td>
        <td><span className={`ui-pill ${row.status === 'Draft' ? 'ui-pill-neutral' : 'ui-pill-pos'}`}>{row.status}</span></td>
        <td className="ui-num">{formatMoney(materialTotal(row.production), currentCompany)}</td>
      </tr>)}{!visible.length && <tr><td colSpan={6} className="p-5 text-center ui-muted">No inventory journals found.</td></tr>}</tbody>
    </table></div>
  </DocumentListShell>;
}
