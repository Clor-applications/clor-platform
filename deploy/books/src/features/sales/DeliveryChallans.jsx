import SourceDocumentPicker from '../../components/SourceDocumentPicker';
import { matchesPartyDocument } from '../../utils/partyStanding';
import { hasApiSession } from '../../api/purchaseDocs';
import { PermissionButton } from '../../permissions/ActionGuard';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listDimensions } from '../../api/dimensions';
import DimensionLineAllocation from '../../components/DimensionLineAllocation';
import CentrePicker from '../../components/pickers/CentrePicker';
import { blockIfClosed } from '../../utils/bookClose';
import { connected, numberRequest } from '../../api/locationSeries';
import { Download, FileText, Package, Plus, Printer, Receipt, Trash2, Truck, Wrench } from 'lucide-react';
import { EmptyState, StatusPill, TableTotals } from '../../components/ui/Primitives';
import DocumentListShell from '../../components/list/DocumentListShell';
import Modal from '../../components/ui/Modal';
import { notify } from '../../components/ui/notify';
import { createDeliveryChallan, updateDeliveryChallan } from '../../api/masters';
import ItemPicker from '../../components/pickers/ItemPicker';
import InvoiceShipToPicker from '../../components/pickers/InvoiceShipToPicker';
import CustomerPicker from '../../components/pickers/CustomerPicker';
import EwbTransportForm from '../../components/EwbTransportForm';
import { getCustomerDisplayName } from '../../utils/contacts';
import DocumentLineImportControl from './DocumentLineImportControl';
import { mergeInvoiceLines } from './invoiceLineImportModel';
import { itemQuantityPrecision, unitQuantityStep, firstQuantityPrecisionError } from '../../data/uoms';
import { formatMoney, formatNumber, getDecimalPlaces, fractionDigits } from '../../utils/money';
import { buildEwayBillPayload } from '../../utils/einvoice';
import { useColumnFilters, ColumnHeader } from '../../components/ColumnFilters';
import { getDocSettings, nextFreeVoucherNumber } from '../../utils/docSettings';
import DocNumberField from '../../components/DocNumberField';
import { useListSearch } from '../../components/ListToolbar';
import { usePeriodFilter } from '../../components/ListControls';
import { DocFormActions } from '../../components/DocumentForm';
import DocumentCustomFields, { hasCustomFieldsAt } from '../../components/DocumentCustomFields';
import DocumentPrintView from '../../components/DocumentPrintView';
import PrintDownloadFrame from '../../components/PrintDownloadFrame';
import { useDocumentFormKeys } from '../../components/ui/useDocumentFormKeys';
import { getVisibleCustomFields } from '../../utils/invoicePrefs';
import { DocumentNumber, SalesDate, DueDate, MoneyValue, SalesBalance } from '../../components/docs';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';

/**
 * Delivery challans — goods leaving without (yet) an invoice: job work,
 * supply on approval, branch/own use. Numbered DC-1, DC-2… per company.
 * "Convert to invoice" hands the challan to the invoice editor via
 * onConvert(challan) so billing reuses the standard invoice flow.
 */
export default function DeliveryChallans({ db, setDb, currentCompany, onConvert }) {
  const companyId = currentCompany.id;
  const dcFilters = useColumnFilters();
  const dcPeriod = usePeriodFilter();
  const dcSearch = useListSearch(
    (Array.isArray(db.deliveryChallans) ? db.deliveryChallans : []).filter((c) => c.companyId === companyId),
    ['number', 'customerName', 'purpose', 'date', 'status']
  );
  const challans = useMemo(
    () =>
      dcFilters.applyFilters(
        dcSearch.filtered
          .filter((r) => dcPeriod.inRange(r?.date))
          .slice()
          .sort((a, b) => String(b.date).localeCompare(String(a.date))),
        {
          number: (r) => r.number,
          date: (r) => r.date,
          customer: (r) => r.customerName,
          purpose: (r) => r.purpose,
          value: (r) => r.value,
          status: (r) => r.status,
        }
      ),
    // The two period dates are dependencies, not the hook object: the object is
    // new on every render, and memoising on it would defeat the memo entirely.
    // Without them the list simply would not recompute when the period changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dcSearch.filtered, dcFilters.applyFilters, dcPeriod.dateFrom, dcPeriod.dateTo]
  );

  /*
   * A challan is out, or it has become an invoice. Those are the only two
   * things it can be, and the difference is the one somebody scans this list
   * for: goods that left and were never billed.
   */
  const [dcStatus, setDcStatus] = useState('');
  const DC_STATUS_TABS = [
    { value: '', label: 'All', tone: 'all' },
    { value: 'Open', label: 'Out, not billed', tone: 'outstanding' },
    { value: 'Invoiced', label: 'Invoiced', tone: 'paid' },
  ];
  const challansShown = dcStatus ? challans.filter((c) => String(c.status || 'Open') === dcStatus) : challans;

  /*
   * The figures a challan list is read for: how much has gone out of the door,
   * how much of it is still unbilled — money the business has delivered and not
   * yet asked for — and how much has become invoices.
   */
  const dcHeadline = useMemo(() => {
    let value = 0;
    let unbilled = 0;
    let invoiced = 0;
    let jobWork = 0;
    for (const c of challans) {
      const amt = Number(c.value || 0);
      value += amt;
      if (String(c.status || 'Open') === 'Invoiced') invoiced += amt;
      else unbilled += amt;
      if (String(c.purpose || '') === 'Job Work') jobWork += amt;
    }
    return { count: challans.length, value, unbilled, invoiced, jobWork };
  }, [challans]);

  const dcExportColumns = [
    { key: 'number', label: 'DC #' },
    { key: 'date', label: 'Date' },
    { key: 'customerName', label: 'Customer' },
    { key: 'purpose', label: 'Purpose' },
    { key: 'value', label: 'Value', value: (r) => Number(r.value || 0) },
    { key: 'status', label: 'Status' },
  ];

  const [open, setOpen] = useState(false);
  const [orderPickerOpen, setOrderPickerOpen] = useState(false);
  const [profitData, setProfitData] = useState(null);
  const profitCentres = profitData?.companyId === companyId ? profitData.centres : [];
  const profitSetting = profitData?.companyId === companyId ? profitData.settings : null;
  useEffect(() => {
    let live = true;
    listDimensions('PROFIT_CENTRE').then((result) => {
      if (!live) return;
      setProfitData({ companyId, centres: result.centres || [], settings: result.settings || null });
    }).catch(() => {});
    return () => { live = false; };
  }, [companyId]);
  const [previewChallan, setPreviewChallan] = useState(null);
  const emptyLine = { itemId: '', description: '', quantity: 1, rate: 0, unit: '' };
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    customerId: '',
    purpose: 'Job Work',
    notes: '',
    customFields: {},
    items: [emptyLine],
  });

  const customFields = useMemo(() => getVisibleCustomFields(currentCompany, 'deliveryChallan'), [currentCompany]);
  const setCustomField = (key, value) =>
    setForm((p) => ({ ...p, customFields: { ...(p.customFields || {}), [key]: value } }));

  const formRef = useRef(null);
  const [editingRate, setEditingRate] = useState(null);
  const addLine = () => setForm((p) => ({ ...p, items: [...p.items, emptyLine] }));
  const duplicateLine = (idx) =>
    setForm((p) => {
      const items = [...p.items];
      items.splice(idx + 1, 0, { ...items[idx] });
      return { ...p, items };
    });
  const removeLine = (idx) =>
    setForm((p) => (p.items.length > 1 ? { ...p, items: p.items.filter((_, i) => i !== idx) } : p));

  /*
   * The same keyboard as the invoice. A challan is typed at a loading bay
   * against a lorry that is waiting, which is the worst place to discover that
   * Enter submits the document.
   */
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    lineCount: form.items.length,
    canAppendOnTab: idx => Boolean(form.items[idx]?.itemId) && Number(form.items[idx].quantity) > 0 && form.items[idx].rate !== '' && Number(form.items[idx].rate) >= 0,
    addLine,
    duplicateLine,
    removeLine,
    autoFocus: 'input[type="date"]',
  });

  const customers = (db.customers || []).filter((c) => c.companyId === companyId);
  const billTo = customers.find(row => String(row.id) === String(form.customerId));
  const itemsMaster = (db.items || []).filter((i) => i.companyId === companyId);

  /* The series this challan is numbered from, and the number it will take. */
  const challanBranchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
  const challanNumbering = getDocSettings(db, currentCompany, { branchId: challanBranchId || null })?.numbering?.deliveryChallan;
  const nextChallanNumber =
    nextFreeVoucherNumber({
      db,
      company: currentCompany,
      voucherKey: 'deliveryChallan',
      branchId: challanBranchId || null,
      takenNumbers: (db.deliveryChallans || [])
        .filter((x) => x.companyId === companyId)
        .map((x) => String(x.number || '').trim()),
    }) || '';

  const remainingOrderLines = (order) => {
    const delivered = new Map();
    for (const challan of db.deliveryChallans || []) {
      if (String(challan.companyId) !== String(companyId) || ['draft', 'cancelled', 'canceled'].includes(String(challan.status || '').toLowerCase())) continue;
      const linked = challan.sourceSalesOrderBackendId
        ? String(challan.sourceSalesOrderBackendId) === String(order.backendDocId)
        : challan.sourceSalesOrderId != null && String(challan.sourceSalesOrderId) === String(order.id);
      if (!linked) continue;
      for (const line of challan.items || []) {
        const key = String(line.itemId);
        delivered.set(key, (delivered.get(key) || 0) + (Number(line.quantity) || 0));
      }
    }
    return (order.items || []).flatMap((line) => {
      const key = String(line.itemId);
      const shipped = Math.min(delivered.get(key) || 0, Number(line.quantity) || 0);
      delivered.set(key, (delivered.get(key) || 0) - shipped);
      const quantity = (Number(line.quantity) || 0) - shipped;
      return quantity > 0 ? [{ ...emptyLine, ...line, quantity }] : [];
    });
  };
  const availableOrders = (db.salesOrders || []).filter((row) => String(row.companyId) === String(companyId)
    && ['open', 'confirmed', 'partial'].includes(String(row.status || 'Open').toLowerCase())
    && remainingOrderLines(row).length);
  const openNewChallan = () => {
    setForm({ date: new Date().toISOString().slice(0, 10), customerId: '', purpose: 'Job Work', vehicleNo: '', notes: '', dimensions: [], customFields: {}, items: [emptyLine] });
    setOpen(true);
  };
  const startFromOrder = (order) => {
    const customer = customers.find((row) => matchesPartyDocument(order, row));
    setOrderPickerOpen(false);
    setForm({
      date: new Date().toISOString().slice(0, 10),
      customerId: customer ? String(customer.id) : String(order.customerId || ''),
      purpose: 'Supply', vehicleNo: '', notes: order.notes || '', dimensions: [], customFields: {},
      items: remainingOrderLines(order),
      sourceSalesOrderId: order.id, sourceSalesOrderBackendId: order.backendDocId || '',
    });
    setOpen(true);
  };

  const updateLine = (idx, field, value, picked = null) => {
    setForm((p) => {
      const items = [...p.items];
      if (field === 'itemId') {
        const item = picked || itemsMaster.find((i) => i.id === parseInt(value));
        if (item) items[idx] = { ...items[idx], itemId: value, description: item.name, rate: Number(item.salePrice || 0), unit: item.unit || '', hsnSac: item.hsnSac || '' };
      } else {
        items[idx] = { ...items[idx], [field]: value };
      }
      return { ...p, items };
    });
  };

  const save = async () => {
    const periodError = blockIfClosed(db, currentCompany.id, form.date, 'This delivery challan');
    if (periodError) { notify.error(periodError); return; }
    if (!form.customerId) {
      notify.error('Customer is required');
      return;
    }
    if (!form.items.some((l) => String(l.itemId || '').trim())) {
      notify.error('Pick at least one item');
      return;
    }
    const precisionError = firstQuantityPrecisionError(db, companyId, form.items.filter(line => line.itemId));
    if (precisionError) {
      notify.error(precisionError);
      return;
    }
    if (form.items.some(line => line.itemId && (!(Number(line.quantity) > 0) || Number(line.rate) < 0))) {
      notify.error('Enter a positive quantity and a non-negative rate for each item.');
      return;
    }
    const nextId = (db.deliveryChallans || []).reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
    const customer = customers.find((c) => c.id === parseInt(form.customerId));
    if (customer?.isActive === false) {
      notify.error('This customer is inactive. Activate the customer before creating a delivery challan.');
      return;
    }
    const lines = form.items
      .filter((l) => String(l.itemId || '').trim())
      .map((l) => ({ ...l, quantity: Number(l.quantity) || 1, rate: Number(l.rate) || 0 }));
    const challan = {
      id: nextId,
      companyId,
      number:
        nextFreeVoucherNumber({db,
          company: currentCompany,
          voucherKey: 'deliveryChallan',
          branchId: String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim() || null, takenNumbers: (db.deliveryChallans || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) }) || `DC-${nextId}`,
      date: form.date,
      refNo: form.refNo || '',
      refDate: form.refDate || '',
      customerId: form.customerId,
      sourceSalesOrderId: form.sourceSalesOrderId,
      sourceSalesOrderBackendId: form.sourceSalesOrderBackendId,
      customerName: getCustomerDisplayName(customer),
      purpose: form.purpose,
      shipToCode: form.shipToCode || '',
      shipToAddressId: form.shipToAddressId || '',
      shipToAddress: form.shipToAddress || customer?.billingAddress || null,
      notes: form.notes.trim(),
      customFields: { ...(form.customFields || {}) },
      items: lines,
      value: lines.reduce((s, l) => s + l.quantity * l.rate, 0),
      status: 'Open',
      // Where this was entered from, so the header's scope can find it later.
      branchId: String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim(),
      warehouseId: String(localStorage.getItem('activeWarehouseId') || '').trim(),
      createdAt: new Date().toISOString(),
    };
    /*
     * Write through to the server, then keep the id it gives back.
     *
     * A challan is a document under Rule 55 — it travels with the goods, an
     * e-way bill is raised against it, and it may have to be produced. Holding
     * it in one browser meant it did not exist anywhere else, and the guard
     * that stops a consignment being billed twice went with it.
     *
     * A refused write is not fatal: the challan stays on this device so the
     * goods can leave, and the message says the server did not take it.
     */
    let serverPatch = {};
    try {
      const created = await createDeliveryChallan({
        ...numberRequest(challanNumbering, challan.number, true, challanBranchId),
        date: challan.date,
        partyId: customer?.backendPartyId || undefined,
        refNo: challan.refNo,
        refDate: challan.refDate,
        partyName: challan.customerName || 'Customer',
        purpose: String(challan.purpose || 'SUPPLY').toUpperCase().replace(/[^A-Z]+/g, '_'),
        warehouseId: challan.warehouseId || undefined,
        sourceSalesOrderBackendId: challan.sourceSalesOrderBackendId || undefined,
        subtotal: challan.value,
        total: challan.value,
        status: 'Open',
        notes: challan.notes || undefined,
        items: challan.items,
        shipToCode: challan.shipToCode,
        shipToAddressId: challan.shipToAddressId,
        shipToAddress: challan.shipToAddress,
      });
      const doc = created?.doc || created?.document;
      if (doc?.id) serverPatch = { backendDocId: String(doc.id), number: doc.number || challan.number };
    } catch (e) {
      if (connected()) {
        notify.error(`Challan was not saved — ${String(e?.message || e)}`);
        return;
      }
      notify.error(`Saved on this device only — the server refused it: ${String(e?.message || e)}`);
    }

    const savedChallan = { ...challan, ...serverPatch };
    setDb((prev) => {
      const rows = prev.deliveryChallans || [];
      const hydrated = savedChallan.backendDocId && rows.find((row) =>
        row.companyId === companyId && row.backendDocId === savedChallan.backendDocId);
      const id = hydrated?.id ?? rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
      return {
        ...prev,
        deliveryChallans: hydrated
          ? rows.map((row) => row === hydrated ? { ...row, ...savedChallan, id } : row)
          : [...rows, { ...savedChallan, id }],
      };
    });
    setOpen(false);
    setForm({ date: new Date().toISOString().slice(0, 10), customerId: '', purpose: 'Job Work', vehicleNo: '', notes: '', dimensions: [], customFields: {}, items: [emptyLine] });
    notify.success(`Delivery challan ${savedChallan.number} created.`);
  };

  // Status flips to Invoiced when the invoice actually saves — the invoice
  // form owns that via sourceChallanId; converting just opens the editor.
  const convert = (challan) => {
    if (typeof onConvert !== 'function') return;
    onConvert(challan);
  };

  const [ewbFor, setEwbFor] = useState(null); // challan getting an e-way bill

  const downloadJson = (filename, data) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const generateChallanEwb = (challan, transport) => {
    if (!String(currentCompany?.gstin || '').trim()) {
      notify.error('Set the company GSTIN before generating e-way bill JSON.');
      return;
    }
    const customer = customers.find((c) => c.id === parseInt(challan.customerId)) || {};
    // A challan is a document with lines and a value but no GST split —
    // present it to the builder in the invoice shape it expects.
    const pseudoDoc = {
      number: challan.number,
      date: challan.date,
      customerName: challan.customerName,
      items: challan.items.map((l) => ({ ...l, taxableAmount: (Number(l.quantity) || 1) * (Number(l.rate) || 0), gstRate: 0 })),
      subtotal: challan.value,
      total: challan.value,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
    };
    downloadJson(
      `EWB_${challan.number}.json`,
      buildEwayBillPayload({
        invoice: pseudoDoc,
        company: currentCompany,
        customer,
        transport,
        docType: 'CHL',
        // NIC sub-supply: 4 = job work; 8 = others (approval, own use…)
        subSupplyType: challan.purpose === 'Job Work' ? '4' : '8',
      })
    );
    if (challan.backendDocId) {
      // The e-way bill number belongs on the record, not only on this device.
      updateDeliveryChallan(challan.backendDocId, { ewayBillNo: transport?.ewbNo || undefined }).catch(() => {});
    }
    setDb((prev) => ({
      ...prev,
      deliveryChallans: (prev.deliveryChallans || []).map((c) => (c.id === challan.id ? { ...c, ewbTransport: transport } : c)),
    }));
    setEwbFor(null);
    notify.success(`e-Way Bill JSON for ${challan.number} downloaded — upload via the e-way bill bulk tool.`);
  };

  /*
   * The form is a screen, not a panel above the list.
   *
   * It used to render inside the list — cards, tabs and every row still
   * on screen under a half-typed document — which is not how an invoice or
   * a quotation opens, and left the primary action of the list sitting
   * beside the primary action of the form.
   */
  if (open) {
    return (
        <form
          ref={formRef}
          onKeyDown={onFormKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="ui-creation-form invoice-editor space-y-3"
        >
          <DocFormActions
            title="New Delivery Challan"
            sticky
            onBack={() => setOpen(false)}
            attachmentTarget={{ entityType: 'deliveryChallan', entityId: null, branchId: challanBranchId }}
            primaryLabel="Create Challan"

          />
          {/*
            The head of the document, in the invoice's two columns: who the
            goods are going to on the left, the paperwork that identifies the
            movement on the right, ruled off between them.
          */}
          <div className="ui-doc-section grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-4">
            <div className="lg:col-span-6 space-y-4">
              <div>
                <label className="ui-label">Customer</label>
                <CustomerPicker db={db} setDb={setDb} currentCompany={currentCompany} value={form.customerId} onChange={(id) => setForm((p) => ({ ...p, customerId: id }))} label={null} />
              </div>
              {profitSetting?.enabled && profitSetting.headerAllocation && <div><label className="ui-label block mb-1">Profit Centre</label>
                <CentrePicker centres={profitCentres} value={form.dimensions?.[0]?.allocations?.[0]?.dimensionId || ''} onChange={(id) => setForm((previous) => ({ ...previous, dimensions: id ? [{ kind: 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source: 'HEADER' }] : [] }))} ariaLabel="Delivery challan profit centre" placeholder="Use default / rule" emptyLabel="Use default / rule" />
              </div>}
              <div>
                <label className="ui-label" htmlFor="dc-purpose">Purpose</label>
                <select id="dc-purpose" value={form.purpose} onChange={(e) => setForm((p) => ({ ...p, purpose: e.target.value }))} className="ui-select w-full">
                  <option>Job Work</option>
                  <option>Supply</option>
                  <option>Supply on Approval</option>
                  <option>Own Use / Location</option>
                  <option>Exhibition</option>
                </select>
                <p className="ui-caption mt-1">Rule 55 — why goods move without a sale.</p>
              </div>
            </div>

            <div
              className="lg:col-span-6 space-y-4 lg:ps-6"
              style={{ borderInlineStart: '1px solid rgb(var(--border))' }}
            >
              <div className="document-number-row">
                {/* The number it will take, and the series behind it. */}
                <DocNumberField
                  className="min-w-0"
                  id="dc-number"
                  label="Challan No."
                  value={nextChallanNumber}
                  onChange={() => {}}
                  disabled
                  voucherKey="deliveryChallan"
      title="Challan numbering"
                  sampleLabel="Next challan will be"
                  manualLabel="Typed on each challan"
                  branchId={challanBranchId || null}
                  settings={challanNumbering}
                  db={db}
                  setDb={setDb}
                  currentCompany={currentCompany}
                />
                <div className="min-w-0">
                  <label className="ui-label" htmlFor="dc-date">
                    Date <span className="text-[rgb(var(--neg-ink))]">*</span>
                  </label>
                  <input id="dc-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className="ui-input w-full" required />
                </div>
                <div><label className="ui-label" htmlFor="dc-ref">Ref No.</label>
                  <input id="dc-ref" className="ui-input w-full" value={form.refNo || ''} onChange={e => setForm({ ...form, refNo: e.target.value })} /></div>
                <div><label className="ui-label" htmlFor="dc-ref-date">Ref Date</label>
                  <input id="dc-ref-date" className="ui-input w-full" type="date" value={form.refDate || ''} onChange={e => setForm({ ...form, refDate: e.target.value })} /></div>
              <div>
                <label className="ui-label" htmlFor="dc-purpose">Purpose</label>
                <select id="dc-purpose" value={form.purpose} onChange={(e) => setForm((p) => ({ ...p, purpose: e.target.value }))} className="ui-select w-full">
                  <option>Job Work</option>
                  <option>Supply on Approval</option>
                  <option>Own Use / Location</option>
                  <option>Exhibition</option>
                </select>

              </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DocumentCustomFields fields={customFields} values={form.customFields} onChange={setCustomField} where="header" />
                <DocumentCustomFields fields={customFields} values={form.customFields} onChange={setCustomField} where="reference" />
              </div>
            </div>
          </div>

          <div>
            <div className="ui-segmented mb-2 flex items-center justify-between">
              <h3 className="ui-segment" aria-current="true">Line Items</h3>
              <DocumentLineImportControl items={itemsMaster} documentLabel="delivery challan" pricingHint="the item selling rate"
                prepareLines={(rows, replace) => mergeInvoiceLines(form.items, rows.map(row => {
                  const item = itemsMaster.find(item => String(item.id) === String(row.itemId));
                  if (!item) throw new Error('Select an existing item.');
                  if (row.discountPct || row.gstRate) throw new Error('Use quantity and rate only for challan values. Remove discounts and taxes before importing.');
                  return { itemId: row.itemId, description: row.description ?? item.name, quantity: row.quantity, rate: row.rate ?? item.salePrice ?? 0, unit: item.unit || '', hsnSac: item.hsnSac || '' };
                }), replace)}
                onApply={items => setForm(previous => ({ ...previous, items }))} />
            </div>
            <div className="border rounded-lg overflow-hidden">
              <table className="ui-table ui-grid-dense w-full ui-table-wide">
                <thead className="ui-sunken">
                  <tr>
                    <th className="ui-th text-left w-[30%]">Item</th>
                    <th className="ui-th text-left w-[26%]">Description</th>
                    <th className="ui-th ui-num w-[10%]">
                      Qty <span className="text-[rgb(var(--neg-ink))]">*</span>
                    </th>
                    <th className="ui-th text-left w-[9%]">Unit</th>
                    <th className="ui-th ui-num w-[12%]">Rate (₹)</th>
                    <th className="ui-th ui-num w-[13%]">Value (₹)</th>
                    <th className="px-3 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {form.items.map((l, idx) => (
                    <tr key={idx} className="border-t" data-line-row={idx}>
                      <td className="ui-col-meta px-3 py-2">
                        <ItemPicker warehouseId={localStorage.getItem('activeWarehouseId') || ''} db={db} setDb={setDb} currentCompany={currentCompany} value={l.itemId} onChange={(id, picked) => updateLine(idx, 'itemId', id, picked)} label={null} />
                      </td>
                      <td className="px-3 py-2">
                        <input type="text" value={l.description || ''} onChange={(e) => updateLine(idx, 'description', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1" />
                      </td>
                      <td className="px-3 py-2">
                        <input type="number" min={unitQuantityStep(itemQuantityPrecision(db, companyId, l))} step={unitQuantityStep(itemQuantityPrecision(db, companyId, l))} value={l.quantity} onChange={(e) => updateLine(idx, 'quantity', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1 text-right" />
                      </td>
                      <td className="px-3 py-2">
                        <span>{l.unit || '—'}</span>
                      </td>
                      <td className="px-3 py-2">
                        <input aria-label={`Rate for line ${idx + 1}`} type={editingRate === idx ? 'number' : 'text'} inputMode="decimal" min="0" step="any" onFocus={() => setEditingRate(idx)} onBlur={() => setEditingRate(null)} value={editingRate === idx || l.rate === '' ? l.rate : formatNumber(l.rate, currentCompany, { minimumFractionDigits: Math.max(getDecimalPlaces(currentCompany), fractionDigits(l.rate)), maximumFractionDigits: Math.max(getDecimalPlaces(currentCompany), fractionDigits(l.rate)) })} onChange={(e) => updateLine(idx, 'rate', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1 text-right" />
                      </td>
                      <td className="ui-col-amount px-3 py-2 text-right">
                        {formatMoney((Number(l.quantity) || 0) * (Number(l.rate) || 0), currentCompany, { decimals: Math.max(getDecimalPlaces(currentCompany), fractionDigits(l.rate)) })}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeLine(idx)}
                          disabled={form.items.length === 1}
                          aria-label={`Remove line ${idx + 1}`}
                          className="ui-btn ui-btn-ghost ui-btn-sm disabled:opacity-40"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={addLine} className="ui-btn ui-btn-ghost ui-btn-sm">
              <Plus size={14} aria-hidden="true" /> Add Item
            </button>
            <span className="ui-subtle text-xs">or press Tab after completing the last line</span>
          </div>

          {hasCustomFieldsAt(customFields, 'notes') ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <DocumentCustomFields fields={customFields} values={form.customFields} onChange={setCustomField} where="notes" />
            </div>
          ) : null}



          <div className="ui-entry-summary">
            <span className="ui-t-label">Goods value</span>
            <span className="ui-money-lg">
              {formatMoney(form.items.reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.rate) || 0), 0), currentCompany)}
            </span>
            <span className="ui-caption">
              {form.items.filter((l) => String(l.itemId || '').trim()).length} line(s) · goods value, not a tax total
            </span>
          </div>
        </form>
    );
  }

  return (
    <>
    {orderPickerOpen ? (
      <SourceDocumentPicker title="Against a sales order" label="Sales order to deliver"
        documents={availableOrders} emptyMessage="No confirmed sales orders have items left to deliver."
        continueLabel="Continue to challan" onClose={() => setOrderPickerOpen(false)} onSelect={startFromOrder}
      />
    ) : null}
    <DocumentListShell
      entity="deliveryChallan"
      className="sales-list-page"
      title="Delivery Challans"
      company={currentCompany}
      savedView={{ filters: dcFilters, tabs: DC_STATUS_TABS, status: dcStatus, onStatus: setDcStatus }}
      search={{
        before: <select value={dcStatus} onChange={(event) => setDcStatus(event.target.value)} className="ui-select ui-ctl-compact w-40" aria-label="Challan status">{DC_STATUS_TABS.map((item) => <option key={item.value || 'all'} value={item.value}>{item.label}</option>)}</select>,
        value: dcSearch.query,
        onChange: dcSearch.setQuery,
        placeholder: 'Search challans…',
        label: 'Search challans',
      }}
      moreItems={[exportMenuItem('Export challans')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Challans',
          fileName: `DeliveryChallans_${currentCompany?.name || 'company'}`,
          label: 'challan(s)',
          columns: dcExportColumns,
          rows: challansShown,
        });
      }}
      primary={
        <PermissionButton permission="SALES::Delivery Challans::CREATE" type="button" onClick={openNewChallan} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New Challan
        </PermissionButton>
      }
      cards={[
        { label: 'Challans', value: dcHeadline.count, count: true, tone: 'draft', Icon: Truck },
        { label: 'Goods sent out', value: dcHeadline.value, tone: 'sent', Icon: Package },
        { label: 'Out, not billed', value: dcHeadline.unbilled, tone: 'outstanding', Icon: FileText },
        { label: 'Invoiced', value: dcHeadline.invoiced, tone: 'paid', Icon: Receipt },
        { label: 'On job work', value: dcHeadline.jobWork, tone: 'partial', Icon: Wrench },
      ]}
      denseCards


    >
      <div className="overflow-x-auto ui-table-scroll" style={{ '--table-scroll-h': 'calc(100dvh - 12rem)' }}>
        <table className="ui-table ui-table-wide ui-table-sticky sales-auto-table">
            <thead>
              <tr>
                <ColumnHeader label="DC #" col="number" state={dcFilters} />
                <ColumnHeader label="Date" col="date" state={dcFilters} />
                <ColumnHeader label="Customer" col="customer" state={dcFilters} />
                <ColumnHeader label="Purpose" col="purpose" state={dcFilters} />
                <ColumnHeader label="Goods value" col="value" state={dcFilters} className="ui-num" align="right" />
                <ColumnHeader label="Status" col="status" state={dcFilters} />
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {challansShown.length === 0 ? (
                <tr>
                  <td colSpan="7">
                    <EmptyState
                      icon={Truck}
                      kind="new"
      title="No delivery challans"
                      description="A challan is goods leaving the premises before there is an invoice — job work, approval, your own location."
                      routes={[
                        {
                          label: 'Send goods out now',
                          description: 'Pick a customer, list what is going, note the vehicle.',
                          permission: 'SALES::Delivery Challans::CREATE',
                          onSelect: openNewChallan,
                        },
                        {
                          label: 'Against a sales order',
                          description: 'Despatch what a confirmed order still owes.',
                          permission: 'SALES::Delivery Challans::CREATE',
                          onSelect: () => setOrderPickerOpen(true),
                        },
                      ]}
                    />
                  </td>
                </tr>
              ) : (
              challansShown.map((c) => (
                <tr key={c.id}>
                  <td className="ui-col-id"><DocumentNumber value={c.number} label="challan" /></td>
                  <td className="ui-col-date"><SalesDate value={c.date} /></td>
                  <td className="ui-col-entity">{c.customerName}</td>
                  <td className="ui-col-meta">{c.purpose}</td>
                  <td className="ui-col-amount"><MoneyValue value={c.value} company={currentCompany} /></td>
                  <td className="whitespace-nowrap"><StatusPill status={c.status} /></td>
                  <td className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewChallan(c)}
                        aria-label={`Print challan ${c.number}`}
                        className="ui-btn ui-btn-secondary ui-btn-sm text-xs"
                      >
                        <Printer size={14} aria-hidden="true" /> Print
                      </button>
                      <button type="button" onClick={() => setEwbFor(c)} className="ui-btn ui-btn-secondary ui-btn-sm text-xs">
                        e-Way Bill
                      </button>
                      {c.status === 'Open' ? (
                        <PermissionButton permission="SALES::Invoices::CREATE" type="button" onClick={() => convert(c)} className="ui-btn ui-btn-secondary ui-btn-sm text-xs">
                          Convert to Invoice
                        </PermissionButton>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
              )}
            </tbody>
        </table>
      </div>
      <TableTotals
        count={challansShown.length}
        totalCount={dcSearch.filtered.length}
        noun="challans"
        figures={[{ label: 'Goods value', value: formatMoney(challansShown.reduce((t, r) => t + Number(r.value || 0), 0), currentCompany) }]}
      />

      {previewChallan ? (
        <Modal
          title={`Delivery Challan ${previewChallan.number || ''}`.trim()}
          maxWidthClass="max-w-5xl"
          onClose={() => setPreviewChallan(null)}
        >
          <PrintDownloadFrame
      title={`Delivery Challan ${previewChallan.number || ''}`.trim()}
            fileBase={previewChallan.number || 'delivery-challan'}
            attachmentTarget={{ entityType: 'deliveryChallan', entityId: previewChallan?.backendDocId || previewChallan.id, branchId: previewChallan.branchId || localStorage.getItem('activeBranchId') }}
          >
            <DocumentPrintView
              db={db}
              currentCompany={currentCompany}
              docTitle="DELIVERY CHALLAN"
              doc={{ ...previewChallan, subtotal: previewChallan.value, total: previewChallan.value }}
              party={customers.find((c) => String(c.id) === String(previewChallan.customerId)) || null}
              partyLabel="Bill To"
              metaRows={[{ label: 'Purpose', value: previewChallan.purpose }]}
              sideRows={[
                { label: 'Ship To', value: [previewChallan.shipToAddress?.line1, previewChallan.shipToAddress?.line2, previewChallan.shipToAddress?.city, previewChallan.shipToAddress?.state, previewChallan.shipToAddress?.pincode, previewChallan.shipToAddress?.country].filter(Boolean).join(', ') },
                { label: 'E-way bill', value: previewChallan.ewbTransport?.ewbNo },
              ]}
              footNote="Delivery challan under Rule 55 of the CGST Rules. Not a tax invoice — no GST is charged on this document."
            />
          </PrintDownloadFrame>
        </Modal>
      ) : null}

      {ewbFor ? (
        <Modal onClose={() => setEwbFor(null)} title={`e-Way Bill — ${ewbFor.number}`} maxWidthClass="max-w-2xl">
          <EwbTransportForm
            submitLabel="Download EWB JSON"
            onCancel={() => setEwbFor(null)}
            onSubmit={(t) => generateChallanEwb(ewbFor, t)}
          />
        </Modal>
      ) : null}
    </DocumentListShell>
    </>
  );
}
