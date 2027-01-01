import { getAccessToken } from '../../api/accessToken';
import { serverLines } from '../../utils/documentItems';
import { isPostedPartyDocument } from '../../utils/partyStanding';
import DocumentApprovals, { ApprovalOptions, isApprovalFilter, submittedForApproval } from '../approvals/DocumentApprovals';
import { numberRequest } from '../../api/locationSeries';
import { syncTdsLedger } from '../../utils/paymentLedgerSync';
import ReportLayoutPicker from '../reports/ReportLayoutPicker';
import DocumentLineImportControl from '../sales/DocumentLineImportControl';
import { prepareDocumentImport } from '../sales/documentLineImportModel';
import TransactionDetailPage from '../../components/TransactionDetailPage';
import InvoiceJournal, { JournalTabs, documentJournalRows } from '../sales/InvoiceJournal';
import { contextMenuAnchor, dispatchRowAction, rowActionProps } from '../../components/table/rowActionProps';
import Popover from '../../components/ui/Popover';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listDimensionOptions as listDimensions, selectedDimensionOrg } from '../../api/dimensions';
import DimensionLineAllocation from '../../components/DimensionLineAllocation';
import CentrePicker from '../../components/pickers/CentrePicker';
import { setDocumentCentre, setDocumentLineCentre } from '../../utils/centreSelection';
import { DocFormActions, AmountInWordsBand, DocFormFootnote } from '../../components/DocumentForm';

import { createPortal } from 'react-dom';
import { returnableLines } from '../../utils/returns';
import BillPreview from './BillPreview';
import KnockOffForm from '../../components/KnockOffForm';
import { payableOutstanding, isOnAccount, noteBalance, documentOutstanding } from '../../utils/onAccount';
import WarehouseField from '../../components/WarehouseField';
import BranchField from '../../components/BranchField';
import DocNumberingPopover from '../../components/DocNumberingPopover';
import DocNumberField from '../../components/DocNumberField';
import VoucherSeriesSelect from '../../components/VoucherSeriesSelect';
import Drawer from '../../components/ui/Drawer';
import { InvoiceFieldSettings } from '../settings/InvoiceFieldSettings';
import { useDocumentFormKeys } from '../../components/ui/useDocumentFormKeys';
import { notify, confirmDialog } from '../../components/ui/notify';
import { useFieldErrors } from '../../components/ui/useFieldErrors';
import { PermissionButton } from '../../permissions/ActionGuard';
import { FieldError, FieldErrorSummary } from '../../components/ui/Primitives';
import { createDocApi, deleteDocApi, hasApiSession, listDocNumbersApi, saveSettlementApi, updateDocApi } from '../../api/purchaseDocs';
import { resolvePurchaseRate } from '../../utils/pricing';
import { isTracked, needsExpiry } from '../../utils/batches';
import { Ban, Building2, SlidersHorizontal, ClipboardList, Copy, CreditCard, Download, Eye, FileStack, FileText, Lock, NotebookPen, Package, Pencil, Plus, Printer, Receipt, ShoppingCart, Trash2, Truck, Upload, X } from 'lucide-react';
import { EmptyState, TableTotals, StatusPill } from '../../components/ui/Primitives';

import VendorPicker from '../../components/pickers/VendorPicker';
import PopupSelect from '../../components/pickers/PopupSelect';
import { branchOptionLabel } from '../../utils/branchLabel';
import { getLastSelection, setLastSelection } from '../../utils/lastSelection';
import { dueDateFor } from '../../utils/paymentTerms';
import { plusDaysIso, todayIso } from '../../utils/dates';
import ItemPicker from '../../components/pickers/ItemPicker';

import RecordDisbursementForm from '../payments/RecordDisbursementForm';
import { bumpCompanyNextNumber, formatVoucherNumberPreview, getDocSettings, nextFreeVoucherNumber } from '../../utils/docSettings';
import { getVendorDisplayName } from '../../utils/contacts';
import { firstQuantityPrecisionError, itemQuantityPrecision, unitQuantityStep } from '../../data/uoms';
import { amountInWordsInr, formatMoney, round2 } from '../../utils/money';
import Modal from '../../components/ui/Modal';
import DocumentCustomFields, { hasCustomFieldsAt } from '../../components/DocumentCustomFields';
import DocumentPrintView from '../../components/DocumentPrintView';
import PrintDownloadFrame from '../../components/PrintDownloadFrame';
import { getVisibleCustomFields } from '../../utils/invoicePrefs';
import { priorBaseFor, resolveTds, returnQuarter, tdsEventFrom, tdsReversalEventFrom } from '../tds/engine';
import { natureForSection } from '../tds/ruleMaster';
import { tdsGroupSide } from '../../utils/tdsLedgers';
import {
  computeGstForLine,
  computeGstForLines,
  getCompanyGstProfile,
  getPartyGstProfile,
  vendorChargesGst,
  purchaseTaxLines,
  isIntraStateSupply,
  isCompanyGstEnabled,
  isGstRegistrationActive,
} from '../../utils/gst';
import { computeInventorySummaryByItemId, isStockItem } from '../../utils/inventory';
import { useColumnFilters, ColumnHeader } from '../../components/ColumnFilters';
import { ListToolbar, useListSearch } from '../../components/ListToolbar';
import { usePeriodFilter } from '../../components/ListControls';
import {
  StatCards,
  StatusTabs,
  ListSearch,
  FiltersButton,
  MoreButton,
  ExportButton,
  Pagination,
  ListTip,
  usePaged,
} from '../../components/list/ListPageParts';
import { PageHeader } from '../../components/ui/Primitives';
import DocumentListShell from '../../components/list/DocumentListShell';
import { blockIfClosed } from '../../utils/bookClose';
import { DocumentNumber, DocDate, MoneyValue } from '../../components/docs';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import { useFeatures } from '../../permissions/useFeatures';

export const BillForm = ({ db, setDb, currentCompany, initialData, onClose, warehouses = [], defaultWarehouseId = '', branches = [], onOpenBillSettings = null, screenTitle = '', onBack = null }) => {
  const [dimensionData, setDimensionData] = useState({});
  useEffect(() => {
    if (!getAccessToken() || !selectedDimensionOrg(currentCompany)) return;
    let live = true;
    Promise.all(['COST_CENTRE', 'PROFIT_CENTRE'].map(async (kind) => [kind, await listDimensions(kind, selectedDimensionOrg(currentCompany))]))
      .then((rows) => { if (live) setDimensionData(Object.fromEntries(rows)); })
      .catch((error) => notify.error(`Could not load centre settings: ${String(error?.message || error)}`));
    return () => { live = false; };
  }, [currentCompany.id]);
  const [serverBillNumbers, setServerBillNumbers] = useState([]);
  useEffect(() => {
    if (initialData?.id || !hasApiSession()) return undefined;
    let cancelled = false;
    listDocNumbersApi('bill').then((numbers) => { if (!cancelled) setServerBillNumbers(numbers); }).catch(() => {});
    return () => { cancelled = true; };
  }, [initialData?.id, currentCompany?.id]);
  const gstEnabled = isCompanyGstEnabled(currentCompany);
  const fieldErrors = useFieldErrors('bill');
  const { isEnabled: featureIsEnabled } = useFeatures();
  const branchesEnabled = featureIsEnabled('branches');
  const warehousesEnabled = featureIsEnabled('warehouses');
  const activeBranchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
  const companyWarehouses = (Array.isArray(warehouses) ? warehouses : []).filter((row) => !row?.companyId || Number(row.companyId) === Number(currentCompany?.id));
  const companyBranches = (Array.isArray(branches) ? branches : []).filter((row) => !row?.companyId || Number(row.companyId) === Number(currentCompany?.id));
  const effectiveDefaultWarehouseId = String(
    initialData?.warehouseId || defaultWarehouseId || (!warehousesEnabled ? companyWarehouses[0]?.id : '') || ''
  ).trim();
  const effectiveDefaultBranchId = String(
    initialData?.branchId || activeBranchId ||
    companyWarehouses.find((row) => String(row?.id) === effectiveDefaultWarehouseId)?.branchId ||
    currentCompany?.profile?.backendBranchId || (!branchesEnabled ? companyBranches[0]?.id : '') || ''
  ).trim();
  const resolveBranchIdFromWarehouseId = (warehouseId) => {
    const wid = String(warehouseId || '').trim();
    if (!wid) return effectiveDefaultBranchId || '';
    const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === wid) || null;
    return String(w?.branchId || '').trim() || effectiveDefaultBranchId || '';
  };

  const initWarehouseId = effectiveDefaultWarehouseId;
  const initBranchId = String(initialData?.branchId || resolveBranchIdFromWarehouseId(initWarehouseId) || effectiveDefaultBranchId || '').trim();
  const billDocSettingsInit = getDocSettings(db, currentCompany, { branchId: initBranchId || null });
  const billNumberingInit = billDocSettingsInit?.numbering?.bill;
  const isBillAutoInit = String(billNumberingInit?.mode || '').toLowerCase() === 'auto';
  const generatedBillNumberInit = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'bill', branchId: initBranchId || null, takenNumbers: (db.bills || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) });

  const formRef = useRef(null);
  const submitAsDraftRef = useRef(false);
  const savingRef = useRef(false);
  const isDraftBill = String(initialData?.status || '').trim().toLowerCase() === 'draft';
  const canSaveDraft = !initialData?.id || isDraftBill;
  const submitAsDraftNow = () => {
    submitAsDraftRef.current = true;
    try {
      formRef.current?.requestSubmit();
    } finally {
      submitAsDraftRef.current = false;
    }
  };
  const numberingBtnRef = useRef(null);
  const [numberingOpen, setNumberingOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  /* Open while a deduction is being chosen, folded away once it is. */
  const [tdsPickerOpen, setTdsPickerOpen] = useState(false);

  /*
   * The fields this company added to a bill.
   *
   * They were defined in Settings and printed nowhere: every other document
   * asks for them, the bill did not, so a company that needed a transporter or
   * a PO reference on its purchases had to keep it in the notes. Same three
   * places as the purchase order — beside the header, beside the reference,
   * and at the foot.
   */
  const customFields = React.useMemo(() => getVisibleCustomFields(currentCompany, 'bill'), [currentCompany]);
  const setCustomField = (key, value) =>
    setFormData((p) => ({ ...p, customFields: { ...(p.customFields || {}), [key]: value } }));

  /*
   * Everything the panel does not cover lives on a screen of its own — so this
   * one does leave, but never silently on a bill with typing in it.
   */
  const goToNumberingSettings = async (screen = 'docNumbering') => {
    if (typeof onOpenBillSettings !== 'function') {
      notify.error('Open Settings to change this.');
      return;
    }
    const typing =
      String(formData.vendorId || '') ||
      (formData.items || []).some((l) => l.itemId || Number(l.quantity) > 1 || Number(l.rate) > 0);
    if (typing && !initialData?.id) {
      const ok = await confirmDialog({
        title: 'Leave this bill?',
        message: 'That setting lives on a separate screen. Anything typed here is not saved yet and will be lost.',
        confirmLabel: 'Leave and open settings',
      });
      if (!ok) return;
    }
    onOpenBillSettings(screen);
  };

  const [formData, setFormData] = useState(() => {
    const today = todayIso();
    const defaultDue = plusDaysIso(30);

    const base = {
      number: isBillAutoInit ? generatedBillNumberInit || '' : '',
      date: today,
      dueDate: defaultDue,
      status: 'Unpaid',
      refNo: '',
      refDate: '',
      vendorId: '',
      warehouseId: effectiveDefaultWarehouseId,
      tdsLedgerId: '',
      tdsNatureCode: '',
      tdsDeducteeType: 'COMPANY',
      tdsRateTouched: false,
      tdsRate: '',
      dimensions: [],
      items: [{ itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '' }],
    };

    if (!initialData) return base;

    const copiedItems = Array.isArray(initialData.items)
      ? initialData.items.map((l) => ({
          itemId: l?.itemId !== undefined && l?.itemId !== null && l?.itemId !== '' ? String(l.itemId) : '',
          description: l?.description ?? '',
          quantity: Number(l?.quantity ?? 1),
          rate: Number(l?.rate ?? 0),
          gstRate: Number(l?.gstRate ?? 0),
          hsnSac: l?.hsnSac || '',
          dimensions: Array.isArray(l?.dimensions) ? l.dimensions : [],
        }))
      : base.items;

    return {
      ...base,
      number: String(initialData.number || ''),
      date: initialData.date || base.date,
      dueDate: initialData.dueDate || base.dueDate,
      status: initialData.status || base.status,
      refNo: initialData.refNo || '',
      refDate: initialData.refDate || '',
      vendorId:
        initialData.vendorId !== undefined && initialData.vendorId !== null && initialData.vendorId !== ''
          ? String(initialData.vendorId)
          : '',
      warehouseId: String(initialData?.warehouseId || base.warehouseId || '').trim(),
      tdsLedgerId: initialData.tdsLedgerId ? String(initialData.tdsLedgerId) : '',
      tdsNatureCode: String(initialData.tdsNatureCode || ''),
      tdsDeducteeType: initialData.tdsDeducteeType || 'COMPANY',
      tdsRate: initialData.tdsRate ?? '',
      // Kept so a saved bill can close the order it came from.
      sourcePurchaseOrderId: initialData.sourcePurchaseOrderId ?? null,
      customFields: initialData.customFields || {},
      dimensions: Array.isArray(initialData.dimensions) ? initialData.dimensions : [],
      items: copiedItems.length ? copiedItems : base.items,
    };
  });

  /*
   * The branch this bill belongs to — asked here rather than inferred from
   * the warehouse.
   *
   * The form already needed a branch: it scopes the number series and it is
   * what a bill is filed under. It was being read out of whichever warehouse
   * happened to be chosen, so a company that keeps one warehouse for two
   * branches, or buys something that never touches a shelf, had no way to say
   * where the purchase belongs. Same control, same order and same fallbacks
   * as the sales invoice, so the two documents are filled in the same way.
   */
  const [branchId, setBranchId] = useState(
    () => initBranchId || getLastSelection('branch', currentCompany?.id) || effectiveDefaultBranchId || ''
  );

  /* A remembered branch that no longer exists reads as nothing, not as an id. */
  const branchIdInList =
    !branchId || (Array.isArray(branches) ? branches : []).some((b) => String(b?.id || '') === String(branchId))
      ? branchId
      : '';

  const branchOptions = React.useMemo(() => {
    const list = Array.isArray(branches) ? branches : [];
    return list.slice().sort((a, b) => branchOptionLabel(a).localeCompare(branchOptionLabel(b)));
  }, [branches]);

  const branchIdForNumbering = String(branchIdInList || '').trim() || resolveBranchIdFromWarehouseId(formData.warehouseId) || null;
  const billDocSettings = getDocSettings(db, currentCompany, { branchId: branchIdForNumbering });
  const billNumbering = billDocSettings?.numbering?.bill;
  const isBillAuto = String(billNumbering?.mode || '').toLowerCase() === 'auto';
  const lockBillNumber = isBillAuto && !billNumbering?.allowManualOverride;
  const generatedBillNumber = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'bill', branchId: branchIdForNumbering, takenNumbers: [...(db.bills || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()), ...serverBillNumbers] });

  /*
   * The number in the field follows the series it came from.
   *
   * Change the prefix or the next number — from the gear on this very field —
   * and the bill went on showing the number the old series had already handed
   * it, right up until it was saved under a different one: the field was
   * stating something that was no longer true. So an untouched automatic
   * number is read from the series each render rather than held in state. A
   * number typed by hand is left alone, and so is an existing bill's.
   */
  const [numberTouched, setNumberTouched] = useState(false);
  const autoNumbered = !initialData?.id && isBillAuto && !numberTouched;
  const billNumberValue = autoNumbered ? String(generatedBillNumber || '') : formData.number;

  /*
   * Only the warehouses of the chosen branch. Goods received onto a shelf that
   * belongs to another branch is the mis-post this ordering exists to stop.
   * With no branch chosen the list is everything, as before.
   */
  const warehouseOptions = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    const scope = String(branchIdInList || '').trim();
    const inScope = scope ? list.filter((w) => String(w?.branchId || '').trim() === scope) : list;
    return inScope.slice().sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [warehouses, branchIdInList]);
  const lockedBranchName = branchOptionLabel(companyBranches.find((row) => String(row?.id) === String(branchIdForNumbering || effectiveDefaultBranchId)) || {}) || 'Default location';
  const selectedWarehouse = warehouseOptions.find((row) => String(row.id) === String(formData.warehouseId));
  const billWarehouse = selectedWarehouse || (!warehousesEnabled ? warehouseOptions[0] : null);
  const lockedWarehouseName = billWarehouse?.name || 'No warehouse available';

  const onBranchChange = (nextBranchId) => {
    setNumberTouched(false);
    const next = String(nextBranchId || '').trim();
    setBranchId(next);
    setLastSelection('branch', currentCompany?.id, next);
    // A warehouse left over from the previous branch would receive the stock
    // in the wrong place, so it is dropped rather than carried across.
    setFormData((p) => {
      const held = String(p.warehouseId || '').trim();
      if (!held || !next) return p;
      const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === held);
      if (w && String(w.branchId || '').trim() === next) return p;
      return { ...p, warehouseId: '' };
    });
  };

  const vendors = db.vendors.filter((v) => v.companyId === currentCompany.id);
  const itemsMaster = db.items.filter((i) => i.companyId === currentCompany.id);

  const { state: companyState } = getCompanyGstProfile(currentCompany);
  const vendor = formData.vendorId ? vendors.find((v) => String(v.id) === String(formData.vendorId)) : null;
  const { state: vendorState, gstin: vendorGstin } = getPartyGstProfile(vendor);
  const isIntra = isIntraStateSupply({ companyState, partyState: vendorState });
  const billBranch = companyBranches.find((row) => String(row?.id) === String(branchIdInList || branchIdForNumbering || ''));
  const gstRegistrationActive = isGstRegistrationActive(currentCompany, {
    state: billBranch?.state || companyState,
    gstin: billBranch?.gstin || billBranch?.gstIn || currentCompany?.gstin,
  });

  const billChargesGst = gstEnabled && gstRegistrationActive && vendorChargesGst(vendor);

  const addItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '', dimensions: prev.dimensions || [] }],
    }));
  };

  const setHeaderCentre = (kind, id) => setFormData((previous) => {
    const dimensions = (previous.dimensions || []).filter((group) => group.kind !== kind);
    if (id) dimensions.push({ kind, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source: 'HEADER' });
    return { ...previous, dimensions, items: previous.items.map((item) => {
      const groups = (item.dimensions || []).filter((group) => group.kind !== kind);
      const manual = (item.dimensions || []).find((group) => group.kind === kind && group.source === 'MANUAL');
      if (manual) groups.push(manual);
      else if (id) groups.push({ kind, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source: 'HEADER' });
      return { ...item, dimensions: groups };
    }) };
  });

  const removeItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const updateItem = (index, field, value, pickedItem = null) => {
    // Same fix the invoice form already carries. Every other field clears its
    // error the moment it is answered; the line grid did not, so "Every line
    // needs an item" stayed on screen after the line had one — and the count
    // beside Create Bill still said a field needed attention on a bill that
    // saved perfectly well.
    //
    // Outside the updater on purpose: this is a side effect, not part of
    // computing the next form state.
    if (field === 'itemId') fieldErrors.clearField('items');

    setFormData((prev) => {
      const nextItems = [...prev.items];
      const next = { ...nextItems[index], [field]: value };

      if (field === 'itemId') {
        const item = pickedItem || itemsMaster.find((i) => i.id === parseInt(value));
        if (item) {
          const resolved = resolvePurchaseRate({
            db,
            companyId: currentCompany.id,
            vendorId: prev.vendorId,
            itemId: item.id,
            item,
          });
          next.description = item.name;
          next.rate = resolved.rate;
          next.gstRate = Number(item.gstRate ?? 0);
          next.hsnSac = item.hsnSac || '';
          if (resolved.source !== 'item master') notify.info(`Rate ${resolved.rate} from ${resolved.source}`);
        }
      }

      if (field === 'quantity' || field === 'rate' || field === 'gstRate' || field === 'itemId' || field === 'discountPct') {
        const computed = computeGstForLine({
          quantity: Number(next.quantity ?? 1),
          rate: Number(next.rate ?? 0),
          gstRate: billChargesGst ? Number(next.gstRate ?? 0) : 0,
          discountPct: Number(next.discountPct ?? 0),
          isIntra,
        });
        next.amount = computed.taxableAmount;
        next.taxableAmount = computed.taxableAmount;
        next.gstAmount = computed.gstAmount;
        next.cgstAmount = computed.cgstAmount;
        next.sgstAmount = computed.sgstAmount;
        next.igstAmount = computed.igstAmount;
        next.lineTotal = computed.lineTotal;
        next.taxType = computed.taxType;
      }

      nextItems[index] = next;
      return { ...prev, items: nextItems };
    });
  };

  const computed = computeGstForLines({ lines: purchaseTaxLines(formData.items, billChargesGst), isIntra });

  /*
   * The bill as it stands, for Preview.
   *
   * There is nothing saved to look at yet — a preview that waited for a saved
   * record would only ever open on a document somebody had already committed,
   * which is the one moment they do not need to check it.
   */
  /*
   * TDS on the purchase side.
   *
   * Here the deduction is the company's own: the vendor is paid short and the
   * difference is owed to the government until it is deposited. So which
   * ledger it lands in is a real question with a real answer — the ledgers the
   * company keeps under TDS Payable, one per section it deducts under — and
   * the rate follows from the ledger rather than being typed again.
   *
   * The bill total does not move. Reducing it would understate the input GST
   * and lose part of what is owed to the vendor; what changes is the cash that
   * leaves. The base is the taxable value, not the total: CBDT Circular
   * 23/2017 — where GST is shown separately, tax is deducted on the amount
   * excluding it.
   */
  /*
   * Every TDS ledger the company keeps, for the engine to narrow.
   *
   * The side is read off the chart where the ledger itself does not carry one
   * — a row created before the mapping existed is still filed under TDS
   * Payable or TDS Receivable, and that is the answer.
   */
  const tdsLedgerMaster = React.useMemo(() => {
    const groups = (db?.accountGroups || []).filter((g) => Number(g?.companyId) === Number(currentCompany.id));
    return (db?.chartOfAccounts || [])
      .filter((a) => Number(a?.companyId) === Number(currentCompany.id))
      .map((a) => ({ ...a, tdsSide: String(a?.tdsSide || '').toUpperCase() || tdsGroupSide(groups, a.groupId) }))
      .filter((a) => a.tdsSide);
  }, [db?.chartOfAccounts, db?.accountGroups, currentCompany.id]);

  /*
   * What the vendor and the nature imply, before any of it is shown.
   *
   * The nature comes from the ledger this bill points at, if it points at one,
   * else from the vendor's own default — and everything after that is the
   * engine's answer, not this form's arithmetic.
   */
  const tdsLedgerPicked = React.useMemo(
    () => tdsLedgerMaster.find((l) => String(l.id) === String(formData.tdsLedgerId || '')) || null,
    [tdsLedgerMaster, formData.tdsLedgerId]
  );
  const tdsNatureCode =
    String(formData.tdsNatureCode || '').trim() ||
    String(tdsLedgerPicked?.tdsNatureCode || '').trim() ||
    natureForSection(tdsLedgerPicked?.tdsSection)?.code ||
    String(vendor?.tdsNatureCode || '').trim() ||
    natureForSection(vendor?.tdsSection)?.code ||
    '';

  /* Whether this company deducts at all — §2: with TDS off the controls are
     not offered and nothing is calculated. */
  const tdsEnabledHere = Boolean(currentCompany?.profile?.taxCompliances?.tds?.enabled);

  const tdsPriorValue = React.useMemo(
    () =>
      priorBaseFor(
        (db?.bills || []).filter((b) => b.companyId === currentCompany.id),
        {
          partyId: formData.vendorId,
          natureCode: tdsNatureCode,
          onDate: formData.date,
          excludeId: initialData?.id ?? null,
        }
      ),
    [db?.bills, currentCompany.id, formData.vendorId, formData.date, tdsNatureCode, initialData?.id]
  );

  const tds = React.useMemo(
    () =>
      resolveTds({
        company: currentCompany,
        party: vendor,
        transactionDate: formData.date,
        taxableBase: Number(computed.subtotal || 0),
        explicitNatureCode: tdsNatureCode,
        explicitLedgerId: formData.tdsLedgerId,
        explicitRate: formData.tdsRateTouched && String(formData.tdsRate ?? '').trim() !== '' ? formData.tdsRate : null,
        side: 'PAYABLE',
        priorBase: tdsPriorValue,
        ledgers: tdsLedgerMaster,
      }),
    [currentCompany, vendor, formData.date, formData.tdsLedgerId, formData.tdsRate, formData.tdsRateTouched, computed.subtotal, tdsNatureCode, tdsPriorValue, tdsLedgerMaster]
  );

  const tdsPayableLedgers = React.useMemo(
    () => tdsLedgerMaster.filter((ledger) => ledger.tdsSide === 'PAYABLE' && ledger.active !== false),
    [tdsLedgerMaster]
  );

  const tdsSectionCode = tds.sectionCode || '';
  const tdsRateValue = tds.rate;
  const tdsAmount = tds.tdsAmount;
  const tdsState = tds.natureCode
    ? { crossed: tds.thresholdCrossed, base: tds.baseAmount, reason: tds.thresholdReason }
    : null;
  const netPayable = Math.max(0, round2(Number(computed.total || 0) - tdsAmount));

  const previewBill = {
    ...formData,
    id: initialData?.id ?? null,
    companyId: currentCompany.id,
    number: billNumberValue,
    vendorName: getVendorDisplayName(vendor) || '',
    vendorGstin,
    placeOfSupplyState: vendorState,
    taxType: isIntra ? 'CGST_SGST' : 'IGST',
    items: computed.lines,
    subtotal: computed.subtotal,
    cgstTotal: computed.cgstTotal,
    sgstTotal: computed.sgstTotal,
    igstTotal: computed.igstTotal,
    gstTotal: computed.gstTotal,
    total: computed.total,
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      await saveBill(canSaveDraft && submitAsDraftRef.current);
    } finally {
      savingRef.current = false;
    }
  };

  const saveBill = async (wantsDraft) => {
    const nextStatus = wantsDraft ? 'Draft' : isDraftBill ? 'Unpaid' : initialData?.status || 'Unpaid';
    const precisionError = firstQuantityPrecisionError(db, currentCompany.id, formData.items);
    if (precisionError) {
      notify.error(precisionError);
      return;
    }



    /* What the field is showing — which for an untouched automatic number is
       the series as it stands now, not as it stood when the form opened. */
    let billNumber = String(billNumberValue || '').trim();
    let knownServerNumbers = serverBillNumbers;
    if (isBillAuto && !initialData?.id) {
      if (lockBillNumber) billNumber = String(generatedBillNumber || '').trim();
      else if (!billNumber) billNumber = String(generatedBillNumber || '').trim();
    }
    if (!initialData?.id && isBillAuto && hasApiSession()) {
      try {
        const latestNumbers = await listDocNumbersApi('bill');
        knownServerNumbers = latestNumbers;
        setServerBillNumbers(latestNumbers);
        if (!numberTouched || lockBillNumber) {
          billNumber = nextFreeVoucherNumber({ db, company: currentCompany, voucherKey: 'bill', branchId: branchIdForNumbering, takenNumbers: [...(db.bills || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()), ...latestNumbers] });
        }
      } catch (err) {
        notify.error(String(err?.message || 'Could not check the next bill number.'));
        return;
      }
    }
    // Everything about a field, gathered in one pass and shown at the fields —
    // not one at a time in the opposite corner of the screen.
  const billNumberClash = db.bills.some((b) => b.companyId === currentCompany.id && String(b.id) !== String(initialData?.id || '') && String(b.number || '').trim() === billNumber) || (!initialData?.id && knownServerNumbers.includes(billNumber));

    fieldErrors.reset();
    fieldErrors.require('number', billNumber, 'Bill number is required');
    fieldErrors.check(
      'number',
      !billNumber || !billNumberClash,
      'That number is already used. Change it, or adjust numbering in Company Profile.'
    );
    fieldErrors.require('date', formData.date, 'Bill date is required');
    if (warehousesEnabled) fieldErrors.require('warehouseId', billWarehouse?.id, 'Warehouse is required');
    fieldErrors.require('vendorId', formData.vendorId, 'Vendor is required');
    fieldErrors.check(
      'items',
      !(formData.items || []).some((l) => !String(l.itemId || '').trim()),
      'Every line needs an item — GST is charged per item.'
    );
    if (fieldErrors.failed()) return;

    // Closed books: nothing back-dates into a period already reported.
    {
      const closed = blockIfClosed(db, currentCompany.id, formData.date, 'This bill');
      const originalClosed = initialData?.id ? blockIfClosed(db, currentCompany.id, initialData.date, 'This bill') : null;
      if (closed || originalClosed) {
        notify.error(originalClosed || closed);
        return;
      }
    }

    if (!companyState) {
      notify.error('Please set Company State in Company Profile before creating GST bills.');
      return;
    }

    const vendorObj = vendors.find((v) => String(v.id) === String(formData.vendorId));
    const billVendorName = getVendorDisplayName(vendorObj);

    // Batch-tracked items must arrive with their batch details — checked
    // BEFORE the server write so a validation failure cannot half-save.
    const itemsByIdForBatch = new Map(itemsMaster.map((i) => [String(i.id), i]));
    if (!wantsDraft) {
      for (const l of computed.lines) {
        const master = itemsByIdForBatch.get(String(l.itemId));
        if (!isTracked(master)) continue;
        if (!String(l.batchNo || '').trim()) {
          notify.error(`"${master.name}" is batch-tracked — enter a batch number on its line.`);
          return;
        }
        if (needsExpiry(master) && !String(l.expiryDate || '').trim()) {
          notify.error(`"${master.name}" needs an expiry date on its batch.`);
          return;
        }
      }
    }

    /* §25 — BLOCK prevents posting. A deduction the engine cannot stand
       behind (no rule for the date, no mapped ledger) does not enter the
       books half-described; WARNINGs post and surface as exceptions. */
    if (!wantsDraft && tdsAmount > 0 && tds.blocked) {
      notify.error(tds.warnings?.find((w) => w.severity === 'BLOCK')?.message || 'The TDS on this bill cannot be posted.');
      return;
    }

    let backendDocId = null;
    let serverNumber = '';
    let savedStatus = nextStatus;
    if (hasApiSession()) {
      try {
        const saveBill = initialData?.backendDocId
          ? (payload) => updateDocApi('bill', initialData.backendDocId, payload)
          : (payload) => createDocApi('bill', payload);
        const saved = await saveBill({
          branchId: String(branchIdInList || branchIdForNumbering || effectiveDefaultBranchId || '').trim() || undefined,
          warehouseId: String(billWarehouse?.id || '').trim() || undefined,
          ...numberRequest(billNumbering, billNumber, autoNumbered || billNumber === generatedBillNumber, branchIdForNumbering),
          date: formData.date,
          dueDate: formData.dueDate || null,
          refNo: formData.refNo || null,
          refDate: formData.refDate || null,
          partyId: vendorObj?.backendPartyId ? String(vendorObj.backendPartyId) : null,
          partyName: billVendorName,
          partyGstin: vendorGstin || null,
          placeOfSupplyState: vendorState || null,
          taxType: isIntra ? 'CGST_SGST' : 'IGST',
          subtotal: computed.subtotal,
          cgstTotal: computed.cgstTotal,
          sgstTotal: computed.sgstTotal,
          igstTotal: computed.igstTotal,
          gstTotal: computed.gstTotal,
          total: computed.total,
          status: nextStatus,
          ...(initialData?.backendDocId && isDraftBill && !wantsDraft ? { issueDraft: true } : {}),
          customFields: formData.customFields,
          sourcePurchaseOrderId: formData.sourcePurchaseOrderId ?? undefined,
          items: serverLines(computed.lines, itemsMaster),
          dimensions: formData.dimensions,
          /*
           * The deduction rides with the document. The server credits TDS
           * Payable and the vendor net of it — the specification's entry:
           * Dr Purchases + Input GST, Cr TDS Payable, Cr Vendor (net) — and
           * the rest of the snapshot persists through extrasJson so another
           * browser rebuilds the bill whole.
           */
          tdsAmount: tdsAmount > 0 ? tdsAmount : undefined,
          tdsLedgerAccountId: await syncTdsLedger(db, currentCompany.id, formData.tdsLedgerId || tds.ledgerId, tdsAmount),
          tdsLedgerId: tdsAmount > 0 ? String(tds.ledgerId || formData.tdsLedgerId || '') || undefined : undefined,
          tdsNatureCode: tdsAmount > 0 ? tds.natureCode : undefined,
          tdsSectionCode: tdsAmount > 0 ? tds.sectionCode : undefined,
          tdsRate: tdsAmount > 0 ? tds.rate : undefined,
          tdsRuleVersionId: tdsAmount > 0 ? tds.ruleVersionId : undefined,
        });
        if (submittedForApproval(saved, setDb, 'bills', initialData)) { onClose?.(); return; }
        backendDocId = saved?.id || null;
        serverNumber = String(saved?.number || '');
        savedStatus = saved?.status || nextStatus;
      } catch (err) {
        notify.error(String(err?.message || 'Bill not saved to the server.'));
        return;
      }
    }

    const newBill = {
      id: initialData?.id ?? ((db.bills || []).reduce((max, bill) => Math.max(max, Number(bill.id) || 0), 0) + 1),
      companyId: currentCompany.id,
      ...formData,
      backendDocId: backendDocId || initialData?.backendDocId || null,
      number: serverNumber || billNumber,
      warehouseId: String(billWarehouse?.id || '').trim(),
      branchId: String(branchIdInList || branchIdForNumbering || effectiveDefaultBranchId || '').trim(),
      /* customFields ride in on the spread of formData above. */
      tdsLedgerId: tdsAmount > 0 ? String(tds.ledgerId || formData.tdsLedgerId || '') : '',
      tdsNatureCode: tdsAmount > 0 ? tds.natureCode : '',
      /* The rule version this deduction was computed under — a later change to
         the rule master must not restate what was deducted today. */
      tdsRuleVersionId: tdsAmount > 0 ? tds.ruleVersionId : '',
      tdsSection: tdsSectionCode || '',
      tdsDeducteeType: tdsSectionCode ? formData.tdsDeducteeType || 'COMPANY' : '',
      tdsRate: tdsSectionCode ? tdsRateValue : 0,
      tdsAmount,
      /* What actually leaves the bank once the deduction is withheld. The
         bill's own total is untouched — see the computation above. */
      netPayable,
      vendorName: billVendorName,
      vendorGstin: vendorGstin,
      placeOfSupplyState: vendorState,
      taxType: isIntra ? 'CGST_SGST' : 'IGST',
      items: computed.lines,
      subtotal: computed.subtotal,
      cgstTotal: computed.cgstTotal,
      sgstTotal: computed.sgstTotal,
      igstTotal: computed.igstTotal,
      gstTotal: computed.gstTotal,
      total: computed.total,
      paidAmount: Number(initialData?.paidAmount || 0),
      status: savedStatus,
      sourcePurchaseOrderId: formData.sourcePurchaseOrderId ?? null,
      createdAt: initialData?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const isIssued = !['Draft', 'Pending Approval', 'Cancelled', 'Rejected'].includes(savedStatus);
    // Batch-tracked lines create their batch records on receipt.
    const newBatches = [];
    let nextBatchId = (db.batches || []).reduce((m, b) => Math.max(m, Number(b.id) || 0), 0);
    for (const l of isIssued ? computed.lines : []) {
      const master = itemsByIdForBatch.get(String(l.itemId));
      if (!isTracked(master)) continue;
      if (String(l.batchNo || '').trim()) {
        newBatches.push({
          id: ++nextBatchId,
          companyId: currentCompany.id,
          itemId: l.itemId,
          batchNo: String(l.batchNo).trim(),
          mfgDate: l.mfgDate || '',
          expiryDate: l.expiryDate || '',
          qtyIn: Number(l.quantity) || 0,
          sourceBillNumber: newBill.number,
          createdAt: new Date().toISOString(),
        });
      }
    }

    /*
     * The normalized TDS event, written beside the bill.
     *
     * The bill is the accounting document; this is the compliance record the
     * register, the challan allocation and the quarterly return all read. It
     * carries its own snapshot of the PAN, the rule version, the statutory
     * reference, the base and the rate, so none of them moves when a master is
     * edited later.
     */
    const tdsEvents = Array.isArray(db.tdsTransactions) ? db.tdsTransactions : [];
    const existingTdsEvent = initialData?.id ? tdsEvents.find((event) => String(event?.sourceType) === 'bill' && String(event?.sourceId) === String(initialData.id) && !/reversal/i.test(String(event?.status || ''))) : null;
    /* §20: a DRAFT is not a deduction. The compliance event exists only for
       a posted document — a draft bill writes nothing to the register, the
       challan queue or the return. */
    const tdsEvent =
      tdsAmount > 0 && isIssued
        ? {
            id: existingTdsEvent?.id ?? (tdsEvents.reduce((m, t) => Math.max(m, Number(t?.id) || 0), 0) + 1),
            ...tdsEventFrom(tds, {
              company: currentCompany,
              party: vendorObj,
              source: { type: 'bill', id: newBill.id, number: newBill.number },
              branchId: newBill.branchId,
              date: formData.date,
            }),
          }
        : null;

    const remainingTdsEvents = initialData?.id
      ? tdsEvents.filter((event) => !(String(event?.sourceType) === 'bill' && String(event?.sourceId) === String(initialData.id) && !/reversal/i.test(String(event?.status || ''))))
      : tdsEvents;
    const oldBillNumber = String(initialData?.number || '');
    setDb((prev) => ({
      ...prev,
      tdsTransactions: tdsEvent ? [...remainingTdsEvents, tdsEvent] : remainingTdsEvents,
      bills: initialData?.id
        ? (prev.bills || []).map((bill) => String(bill.id) === String(initialData.id) ? newBill : bill)
        : [...(prev.bills || []), newBill],
      batches: [
        ...(prev.batches || []).filter((batch) => !initialData?.id || String(batch.sourceBillNumber || '') !== oldBillNumber),
        ...newBatches,
      ],
      companies: initialData?.id ? prev.companies : bumpCompanyNextNumber({ db: prev, companyId: currentCompany.id, voucherKey: 'bill', usedNumber: billNumber, branchId: branchIdForNumbering }),
    }));
    onClose?.();
    notify.success(`${wantsDraft ? 'Bill draft saved' : initialData?.id ? 'Bill updated' : 'Bill created'} successfully!${newBatches.length ? ` ${newBatches.length} batch(es) received.` : ''}`);
  };

  // The shared document contract: same keys on a bill as on an invoice.
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    onSave: canSaveDraft ? submitAsDraftNow : null,
    lineCount: formData.items.length,
    addLine: addItem,
    removeLine: removeItem,
  });

  return (
    <form ref={formRef} onSubmit={handleSubmit} onKeyDown={onFormKeyDown} noValidate className="ui-creation-form space-y-3">
      {/* One bar: the document's name on the left, and every way out of it on
          the right. Save Draft used to sit in a row of its own under the
          primary, which read as two separate decisions. */}
      <DocFormActions
        title={screenTitle}
        attachmentTarget={{ entityType: 'bill', entityId: initialData?.backendDocId || initialData?.id, branchId: initialData?.branchId || branchIdForNumbering }}
        titleAddon={!initialData?.id ? <VoucherSeriesSelect db={db} setDb={setDb} currentCompany={currentCompany} voucherKey="bill" branchId={branchIdForNumbering} onNumberChange={(number) => { setNumberTouched(false); setFormData((old) => ({ ...old, number })); setNumberingOpen(false); }} /> : null}
        onBack={onBack}
        sticky={Boolean(screenTitle)}
        secondaryLabel={canSaveDraft ? 'Save Draft' : ''}
        onSecondary={submitAsDraftNow}
        primaryLabel={isDraftBill ? 'Finalize Bill' : initialData?.id ? 'Update Bill' : 'Create Bill'}
        /* Reading this bill and configuring every bill are different acts, so
           they are different groups — the invoice's rule, and the reason a
           template is not edited by somebody reaching for Preview. */
        menu={[
          { key: 'preview', group: 'This bill', label: 'Preview Bill', icon: Eye, onSelect: () => setPreviewOpen(true) },
          {
            key: 'numbering',
            group: 'Configure — every bill',
            label: 'Bill numbering',
            icon: SlidersHorizontal,
            onSelect: () => setNumberingOpen(true),
          },
          {
            key: 'customFields',
            group: 'Configure — every bill',
            label: 'Custom fields',
            icon: Plus,
            /* The bill's own fields, in a drawer over the bill — not a walk to
               a settings screen that shows the invoice's. */
            onSelect: () => setCustomFieldsOpen(true),
          },
        ]}
      />

      <Drawer
        open={customFieldsOpen}
        onClose={() => setCustomFieldsOpen(false)}
        title="Bill custom fields"
        description="Fields of your own, on every bill. Other documents keep their own."
      >
        <InvoiceFieldSettings
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          embedded
          pane="custom"
          docType="bill"
          docLabel="Bill"
          onBack={() => setCustomFieldsOpen(false)}
        />
      </Drawer>

      {previewOpen ? (
        <Modal
          onClose={() => setPreviewOpen(false)}
          title={`Purchase bill ${billNumberValue || ''}`.trim()}
          maxWidthClass="max-w-5xl"
        >
          {/* The bill as it stands, not as it was saved — there is nothing
              saved yet, and a preview of a blank document helps nobody. */}
          <BillPreview db={db} currentCompany={currentCompany} bill={previewBill} />
        </Modal>
      ) : null}
      {/*
        The head of the document, in the invoice's two columns: who it came from
        and where the goods landed on the left, the paperwork that identifies it
        on the right, ruled off between them.
      */}
      <div className="ui-doc-section grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-4">
        <div className="lg:col-span-6 space-y-4">
          {/*
            Where first, then who: the branch, the warehouse under it that the
            goods land in, and the vendor the bill came from. The place is one
            question answered on one line, so the vendor — the longest name on
            the form — gets the full width underneath instead of being squeezed
            into half of it.
          */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div id="bill-branch-field">
            {branchesEnabled ? (
              <BranchField value={branchIdInList} onChange={onBranchChange} options={branchOptions} />
            ) : (
              <div><label className="ui-label" htmlFor="bill-branch-locked">Location</label><div className="relative"><Lock size={14} className="ui-muted pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2" /><input id="bill-branch-locked" className="ui-input ui-sunken w-full ps-8" readOnly value={lockedBranchName} title="Locations are disabled; the default location is used automatically." /></div></div>
            )}
            </div>

            <div
              ref={(el) => fieldErrors.register('warehouseId', el)}
              data-invalid-within={fieldErrors.error('warehouseId') ? 'true' : undefined}
            >
              {warehousesEnabled ? <WarehouseField
                value={formData.warehouseId}
                onChange={(warehouseId) => {
                  fieldErrors.clearField('warehouseId');
                  setLastSelection('warehouse', currentCompany?.id, warehouseId);
                  setFormData((p) => ({ ...p, warehouseId }));
                }}
                options={warehouseOptions}
                activeWarehouseId={warehouseOptions.some((row) => String(row.id) === String(defaultWarehouseId)) ? defaultWarehouseId : ''}
                isEdit={Boolean(initialData)}
                icon={Package}
                showSourceHint={false}
                className="ui-select w-full ui-surface"
              /> : <div><label className="ui-label" htmlFor="bill-warehouse-locked">Warehouse</label><div className="relative"><Lock size={14} className="ui-muted pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2" /><input id="bill-warehouse-locked" className="ui-input ui-sunken w-full ps-8" readOnly value={lockedWarehouseName} title="Warehouses are disabled; the default warehouse is used automatically." /></div></div>}
              {warehousesEnabled ? <FieldError error={fieldErrors.error('warehouseId')} id={fieldErrors.errorId('warehouseId')} /> : null}
            </div>
          </div>

          <div
            ref={(el) => fieldErrors.register('vendorId', el)}
            data-invalid-within={fieldErrors.error('vendorId') ? 'true' : undefined}
          >
            <VendorPicker
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              showGstinInSuggestions={false}
              value={formData.vendorId}
              icon={Truck}
              onChange={(vendorId) =>
                setFormData((prev) => {
                  // Requirement 12: the bill due date follows the vendor's agreed
                  // credit period rather than a blanket +30 days.
                  const picked = vendors.find((v) => String(v.id) === String(vendorId));
                  fieldErrors.clearField('vendorId');
                  return {
                    ...prev,
                    vendorId,
                    dueDate: picked ? dueDateFor(prev.date, picked) || prev.dueDate : prev.dueDate,
                  };
                })
              }
            />
            <FieldError error={fieldErrors.error('vendorId')} id={fieldErrors.errorId('vendorId')} />
          </div>
        </div>

        <div
          className="lg:col-span-6 space-y-4 lg:ps-6"
          style={{ borderInlineStart: '1px solid rgb(var(--border))' }}
        >
          <div className="document-number-row has-two-dates">
        <div className="min-w-0">
          <label className="ui-label" htmlFor="bill-number">Bill Number</label>
          {/* The gear sits on the field it governs, as it does on an invoice.
              A purchase series is realised to be wrong while a bill is being
              typed — the year turned over, or the prefix is somebody else's —
              so it opens over the form rather than sending you to Settings
              with half a bill on screen. */}
          <div className="relative">
            <input
              id="bill-number"
              title={billNumberValue}
              type="text"
              value={billNumberValue}
              onChange={(e) => {
                fieldErrors.clearField('number');
                setNumberTouched(true);
                setFormData({ ...formData, number: e.target.value });
              }}
              className={`ui-input ui-mono !h-8 !min-h-8 w-full !pe-9 ${lockBillNumber ? 'ui-sunken' : ''}`}
              disabled={lockBillNumber}
              required
              {...fieldErrors.props('number')}
            />
            <button
              type="button"
              ref={numberingBtnRef}
              onClick={() => setNumberingOpen(true)}
              className="absolute end-1 top-1/2 -translate-y-1/2 ui-icon-btn !h-7 !w-7"
              aria-label="Bill numbering settings"
              aria-haspopup="dialog"
              aria-expanded={numberingOpen}
      title="Transaction series"
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>
          </div>
          <FieldError error={fieldErrors.error('number')} id={fieldErrors.errorId('number')} />
          {numberingOpen ? (
            <DocNumberingPopover
              key={`bill-${billNumbering?.seriesId || 'default'}`}
              anchorRef={numberingBtnRef}
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              voucherKey="bill"
      title="Bill numbering"
              sampleLabel="Next bill will be"
              manualLabel="Typed on each bill"
              branchId={branchIdForNumbering}
              settings={billNumbering}
              onSaved={(nextSettings) => setFormData((p) => ({ ...p, number: nextSettings.mode === 'manual' || nextSettings.enabled === false ? '' : formatVoucherNumberPreview(nextSettings) }))}
              onClose={() => setNumberingOpen(false)}
              onOpenFullSettings={() => {
                setNumberingOpen(false);
                goToNumberingSettings();
              }}
            />
          ) : null}
        </div>

            <div className="min-w-0">
              <label className="ui-label" htmlFor="bill-date">
                Date <span className="text-[rgb(var(--neg-ink))]">*</span>
              </label>
              <input
                id="bill-date"
                type="date"
                value={formData.date}
                onChange={(e) => {
                  fieldErrors.clearField('date');
                  setFormData({ ...formData, date: e.target.value });
                }}
                className="ui-input !h-8 !min-h-8 w-full"
                required
                {...fieldErrors.props('date')}
              />
            </div>

            <div className="min-w-0">
              <label className="ui-label" htmlFor="bill-due">
                Due Date <span className="text-[rgb(var(--neg-ink))]">*</span>
              </label>
              <input
                id="bill-due"
                type="date"
                value={formData.dueDate}
                onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                className="ui-input !h-8 !min-h-8 w-full"
                required
              />
            </div>
          </div>

          {/* The supplier's own number and date for this bill — what the
              invoice calls Ref No. and Ref Date. */}
          <div className="document-number-row">
            <div className="min-w-0">
              <label className="ui-label" htmlFor="bill-ref">Ref No.</label>
              <input
                id="bill-ref"
                type="text"
                value={formData.refNo}
                onChange={(e) => setFormData({ ...formData, refNo: e.target.value })}
                className="ui-input !h-8 !min-h-8 w-full"
                placeholder="Supplier bill no"
              />
            </div>
            <div className="min-w-0">
              <label className="ui-label" htmlFor="bill-ref-date">Ref Date</label>
              <input
                id="bill-ref-date"
                type="date"
                value={formData.refDate}
                onChange={(e) => setFormData({ ...formData, refDate: e.target.value })}
                className="ui-input !h-8 !min-h-8 w-full"
              />
            </div>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          {dimensionData.COST_CENTRE?.settings?.enabled && dimensionData.COST_CENTRE.settings.headerAllocation && <div className="flex items-center gap-2"><label className="ui-label" htmlFor="bill-cost-centre">Cost Centre</label><div className="w-52"><CentrePicker id="bill-cost-centre" centres={dimensionData.COST_CENTRE.centres || []} value={(formData.dimensions || []).find((group) => group.kind === 'COST_CENTRE')?.allocations?.[0]?.dimensionId || ''} onChange={(id) => setHeaderCentre('COST_CENTRE', id)} ariaLabel="Cost centre for all bill lines" placeholder="Use default / rule" emptyLabel="Use default / rule" /></div></div>}
        </div>
        <JournalTabs actions={(showLines) => <DocumentLineImportControl items={itemsMaster} documentLabel="purchase bill" pricingHint="the vendor's normal purchase pricing" prepareLines={(rows, replace) => prepareDocumentImport(rows, { items: itemsMaster, existing: formData.items, replace, dimensions: formData.dimensions || [], isIntra, taxEnabled: gstEnabled && gstRegistrationActive, getDefaults: item => ({ description: item.name, rate: resolvePurchaseRate({ db, companyId: currentCompany.id, vendorId: formData.vendorId, itemId: item.id, item }).rate, gstRate: item.gstRate, hsnSac: item.hsnSac }) })} onApply={lines => { setFormData(previous => ({ ...previous, items: lines })); fieldErrors.clearField('items'); }} onImported={showLines} />} journal={<InvoiceJournal
          rows={documentJournalRows("bill", { ...computed, tdsLedgerName: tdsLedgerMaster.find(row => String(row.id) === String(formData.tdsLedgerId || tds.ledgerId))?.name, notes: formData.notes }, vendor?.name || vendor?.displayName, formData.dimensions, tdsAmount)}
          title="Purchase Journal"
          number={billNumberValue}
          date={formData.date}
          branch={lockedBranchName}
          centres={dimensionData.COST_CENTRE?.centres}
          centreLabel="Cost Centre"
          company={currentCompany}
          accounts={db.chartOfAccounts}
        />}>

          {gstEnabled && !gstRegistrationActive ? (
            <div className="mb-2 rounded-lg border border-[rgb(var(--warn)/0.45)] bg-[rgb(var(--warn-soft))] px-3 py-2 text-sm">
              GST registration for this location/state is inactive. GST options remain visible for reference, but no GST will be calculated on this purchase entry.
            </div>
          ) : null}

          <div className="border rounded-lg overflow-hidden">
            <table className="ui-table ui-grid-dense w-full table-fixed">
              <thead className="ui-sunken">
                <tr>
                  <th className="ui-th text-left w-[20%]">Item</th>
                  <th className="ui-th text-left w-[16%]">Description</th>
                  {dimensionData.COST_CENTRE?.settings?.enabled && dimensionData.COST_CENTRE.settings.lineAllocation && <th className="ui-th text-left w-[15%]">Cost Centre</th>}
                  <th className="ui-th ui-num w-[7%]">
                    Qty <span className="text-[rgb(var(--neg-ink))]">*</span>
                  </th>
                  <th className="ui-th text-left w-[5%]">Unit</th>
                  <th className="ui-th ui-num w-[10%]">
                    Rate (₹) <span className="text-[rgb(var(--neg-ink))]">*</span>
                  </th>
                  <th className="ui-th ui-num w-[6%]">Disc %</th>
                  {gstEnabled ? <th className="ui-th ui-num w-[7%]">Tax %</th> : null}
                  <th className="ui-th ui-num w-[10%]">Amount (₹)</th>
                  <th className="px-2 py-2 w-[4%]"></th>
                </tr>
              </thead>
              <tbody>
                {computed.lines.map((item, idx) => {
                  const master = itemsMaster.find((i) => String(i.id) === String(item.itemId));
                  const tracked = isTracked(master);
                  return (
                    <React.Fragment key={idx}>
                      <tr className="border-t" data-line-row={idx}>
                        <td className="ui-col-meta px-3 py-2">
                          <ItemPicker
                            db={db}
                            warehouseId={formData.warehouseId}
                            setDb={setDb}
                            currentCompany={currentCompany}
                            value={item.itemId}
                            onChange={(itemId, picked) => updateItem(idx, 'itemId', itemId, picked)}
                            label={null}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => updateItem(idx, 'description', e.target.value)}
                            className="ui-input w-full px-2 py-1"
                          />
                        </td>
                        {dimensionData.COST_CENTRE?.settings?.enabled && dimensionData.COST_CENTRE.settings.lineAllocation && <td className="px-2 py-1.5"><DimensionLineAllocation inline kind="COST_CENTRE" title="Cost Centre" setting={dimensionData.COST_CENTRE.settings} centres={dimensionData.COST_CENTRE.centres || []} group={(formData.items[idx]?.dimensions || []).find((group) => group.kind === 'COST_CENTRE')} amount={Number(item.taxableAmount || 0)} onChange={(next) => setFormData((previous) => ({ ...previous, items: previous.items.map((row, i) => i === idx ? { ...row, dimensions: [...(row.dimensions || []).filter((group) => group.kind !== 'COST_CENTRE'), ...(next ? [next] : [])] } : row) }))} /></td>}
                        <td className="px-3 py-2">
                          <input
                            type="number" step={unitQuantityStep(itemQuantityPrecision(db, currentCompany.id, item))}
                            value={item.quantity}
                            onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                            className="ui-input w-full px-2 py-1"
                            min="0"
                          />
                        </td>
                        <td className="px-3 py-2">
                          {/* The unit belongs to the item, so it is shown rather
                              than asked for. */}
                          <span className="text-sm ui-muted">{String(master?.unit || '').trim() || '—'}</span>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            value={item.rate}
                            onChange={(e) => updateItem(idx, 'rate', e.target.value)}
                            className="ui-input w-full min-w-0 px-2 py-1"
                            min="0"
                            step="0.01"
                          />
                        </td>
                        <td className="px-3 py-2">
                          {/* A supplier's discount is on the bill, and without a
                              column for it the rate had to be back-worked by
                              hand — which is how a bill stops matching the
                              purchase order it came from. */}
                          <input
                            type="number"
                            value={item.discountPct || ''}
                            onChange={(e) => updateItem(idx, 'discountPct', e.target.value)}
                            className="ui-input w-full min-w-0 px-2 py-1"
                            min="0"
                            max="100"
                            step="0.01"
                            placeholder="0"
                            aria-label={`Discount percent for line ${idx + 1}`}
                          />
                        </td>
                        {gstEnabled ? <td className="px-3 py-2">
                          <span className="ui-num block text-sm">{Number(item.gstRate ?? 0)}%</span>
                        </td> : null}
                        <td className="ui-col-amount px-3 py-2">{formatMoney(item.lineTotal || 0, currentCompany)}</td>
                        <td className="px-3 py-2">
                          <button type="button" onClick={() => removeItem(idx)} className="text-[rgb(var(--neg))] hover:text-[rgb(var(--neg))]">
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                      {tracked ? (
                        <tr className="border-t-0">
                          <td colSpan={(gstEnabled ? 9 : 8) + (dimensionData.COST_CENTRE?.settings?.enabled && dimensionData.COST_CENTRE.settings.lineAllocation ? 1 : 0)} className="px-3 pb-2 pt-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="ui-muted font-medium">Batch:</span>
                              <input
                                type="text"
                                value={item.batchNo || ''}
                                onChange={(e) => updateItem(idx, 'batchNo', e.target.value)}
                                className="ui-input w-32 px-2 text-xs ui-ctl-compact"
                                placeholder="Batch no *"
                              />
                              <span className="ui-muted">Mfg</span>
                              <input
                                type="date"
                                value={item.mfgDate || ''}
                                onChange={(e) => updateItem(idx, 'mfgDate', e.target.value)}
                                className="ui-input w-36 px-2 text-xs ui-ctl-compact"
                              />
                              {needsExpiry(master) ? (
                                <>
                                  <span className="ui-muted">Expiry</span>
                                  <input
                                    type="date"
                                    value={item.expiryDate || ''}
                                    onChange={(e) => updateItem(idx, 'expiryDate', e.target.value)}
                                    className="ui-input w-36 px-2 text-xs ui-ctl-compact"
                                  />
                                </>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={addItem} className="ui-btn ui-btn-ghost ui-btn-sm">
              <Plus size={14} aria-hidden="true" /> Add Item
            </button>
            <span className="ui-subtle text-xs">or press Tab in the last field of the last row</span>
            <FieldError error={fieldErrors.error('items')} id={fieldErrors.errorId('items')} />
          </div>
        </JournalTabs>

        <div className="mt-4">
          <div className="w-full space-y-2">
            <div className="ms-auto w-80 space-y-2">
            <div className="flex justify-between">
              <span>Subtotal:</span>
              <span className="ui-money">{formatMoney(computed.subtotal, currentCompany)}</span>
            </div>
            {isIntra ? (
              <>
                <div className="flex justify-between">
                  <span>CGST:</span>
                  <span className="ui-money">{formatMoney(computed.cgstTotal, currentCompany)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST:</span>
                  <span className="ui-money">{formatMoney(computed.sgstTotal, currentCompany)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <span>IGST:</span>
                <span className="ui-money">{formatMoney(computed.igstTotal, currentCompany)}</span>
              </div>
            )}
            <div className="ui-total-row border-t pt-2">
              <span>Total:</span>
              <span className="ui-money">{formatMoney(computed.total, currentCompany)}</span>
            </div>
            </div>

            {/*
              The deduction sits under the total it is taken from.

              Which ledger, and at what rate, is how it is chosen — so that
              lives in the chooser; once chosen the totals say "Less: TDS" and
              a figure, because that is what a reader of a totals column wants.
              The ledger and section are on the bill and in the return.
            */}
            {!tdsPickerOpen && !formData.tdsNatureCode ? (
              <div className="ms-auto mt-2 w-full border-t ui-border-c pt-2 lg:w-[35%]">
                <button
                  type="button"
                  onClick={() => setTdsPickerOpen(true)}
                  className="ui-btn ui-btn-ghost ui-btn-sm w-full justify-start !px-0 text-sm"
                  disabled={!tdsEnabledHere}
      title={tdsEnabledHere ? undefined : 'Switch TDS on under Settings → Tax compliances first.'}
                >
                  + TDS deduction <span className="ui-subtle">(if you deduct on this bill)</span>
                </button>
                {!tdsEnabledHere ? (
                  <p className="ui-caption mt-1">
                    TDS is switched off for this company. Settings → Tax compliances turns it on.
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="ms-auto mt-2 w-full border-t ui-border-c pt-2 lg:w-[35%]" hidden={!tdsPickerOpen && !(tdsAmount > 0)}>
              <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_7.5rem] items-end gap-2">
                <div className="min-w-0">
                  <label className="ui-label" htmlFor="bill-tds-ledger">TDS</label>
                  <select
                    id="bill-tds-ledger"
                    className="ui-select w-full"
                    value={formData.tdsLedgerId || tds.ledgerId || ''}
                    onChange={(e) => {
                      const ledgerId = e.target.value;
                      const ledger = tdsPayableLedgers.find((row) => String(row.id) === String(ledgerId));
                      const natureCode = String(ledger?.tdsNatureCode || natureForSection(ledger?.tdsSection)?.code || '');
                      setFormData((p) => ({ ...p, tdsLedgerId: ledgerId, tdsNatureCode: natureCode, tdsRate: '', tdsRateTouched: false }));
                      if (!ledgerId) setTdsPickerOpen(false);
                    }}
                  >
                    <option value="">No deduction</option>
                    {tdsPayableLedgers.map((ledger) => (
                      <option key={ledger.id} value={String(ledger.id)}>{ledger.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="ui-label" htmlFor="bill-tds-rate">Rate (%)</label>
                  <input
                    id="bill-tds-rate"
                    type="number"
                    step="0.01"
                    min="0"
                    className="ui-input ui-mono w-full"
                    disabled={!formData.tdsNatureCode}
                    value={formData.tdsNatureCode ? (formData.tdsRateTouched ? formData.tdsRate : tds.rate) : ''}
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, tdsRate: e.target.value, tdsRateTouched: true }))
                    }
                  />
                </div>
                <div>
                  <span className="ui-label block">Amount</span>
                  <output className="ui-input ui-sunken ui-money flex items-center justify-end" aria-label="TDS amount">
                    {formatMoney(tdsAmount, currentCompany)}
                  </output>
                </div>
              </div>

              {formData.tdsNatureCode ? (
                <div className="mt-2">
                  {!tdsPayableLedgers.length ? (
                    <p className="ui-caption mt-1">
                      No TDS Payable ledger is configured yet. Create one under TDS Payable in the chart of accounts.
                    </p>
                  ) : null}
                  {tds.statutoryReference ? (
                    <p className="ui-caption mt-1">
                      {tds.statutoryReference} · the rule in force on {formData.date}.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* Whether the threshold has been reached, and why — without it
                  the figure appears or does not and nobody can tell a working
                  deduction from a broken one. */}
              {tdsState ? (
                <p className="ui-caption mt-1.5">
                  {tdsState.crossed
                    ? `${tdsState.reason}. Deducted on ${formatMoney(tdsState.base, currentCompany)}${
                        tdsPriorValue > 0
                          ? ` — this bill plus ${formatMoney(tdsPriorValue, currentCompany)} billed earlier this year`
                          : ''
                      }.`
                    : `No deduction yet. ${tdsState.reason}.`}
                </p>
              ) : null}

            </div>

            {tdsAmount > 0 ? (
              <div className="ms-auto w-80 space-y-2 pt-1">
                <div className="ui-total-row">
                  <span>Net payable:</span>
                  <span className="ui-money">{formatMoney(netPayable, currentCompany)}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {hasCustomFieldsAt(customFields, 'header', 'reference', 'notes') ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="header" />
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="reference" />
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="notes" />
        </div>
      ) : null}

      <AmountInWordsBand words={amountInWordsInr(computed.total)} />

      <DocFormFootnote />

      <div className="ui-entry-summary">
        <span className="ui-t-label">Total</span>
        <span className="ui-money-lg">{formatMoney(computed.total, currentCompany)}</span>
        <span className="ui-caption">
          {formData.items.filter((l) => String(l.itemId || '').trim()).length} line(s)
          {computed.gstTotal > 0 ? ` · ${formatMoney(computed.gstTotal, currentCompany)} GST` : ''}
        </span>
        <FieldErrorSummary errors={fieldErrors.errors} />
      </div>
    </form>
  );
};

const isReorderDraft = (order) => String(order?.status || '').toLowerCase() === 'draft' && (
  order.sourceReorderAlert || /^(Auto-drafted from reorder alert|Reorder:)/i.test(order.notes || '') ||
  (!order.partyId && !order.vendorId && order.vendorName === 'To be decided')
);

export const PurchaseOrdersList = ({
  db,
  setDb,
  openModal,
  currentCompany,
  warehouses = [],
  onConvertToBill,
  onNewPo,
  onEditPo,
}) => {
  /**
   * { id, left, top } — the row menu and where to put it.
   *
   * Position is carried because the menu is rendered in a portal on <body>
   * rather than inside the row. Absolutely positioned inside the cell, it sat
   * within .ui-table-scroll, whose overflow:auto cut it off: on a list with
   * one row the container ended at 370px while "Convert to Bill" ran to 389,
   * so half of it was invisible and unclickable. Same escape the sales lists
   * already make.
   */
  const [poMenu, setPoMenu] = useState(null);
  const [previewPo, setPreviewPo] = useState(null);

  const PO_MENU_WIDTH = 208;
  const PO_MENU_HEIGHT = 150;

  const openPoMenu = (poId, rect) => {
    if (!rect) return setPoMenu({ id: poId, left: 0, top: 0 });
    const pad = 12;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    let left = rect.right - PO_MENU_WIDTH;
    left = Math.max(pad, Math.min(left, vw - PO_MENU_WIDTH - pad));
    // Flip above the button when there is no room below it.
    let top = rect.bottom + 8;
    if (top + PO_MENU_HEIGHT > vh - pad) top = rect.top - PO_MENU_HEIGHT - 8;
    top = Math.max(pad, Math.min(top, vh - pad - 40));
    setPoMenu({ id: poId, left, top });
  };

  /**
   * An order is Pending from the moment it is raised until a bill answers it,
   * and then it is Closed. The bill is the fact, so the status is read from it
   * rather than trusted from a flag someone forgot to set — a bill raised from
   * the Bills screen against this PO closes it just the same.
   */
  const poStatusOf = React.useCallback(
    (po) => {
      const stored = String(po?.status || '').trim();
      if (stored === 'Cancelled') return 'Cancelled';
      if (isReorderDraft(po)) return 'Draft';
      const poNumber = String(po?.number || '').trim().toLowerCase();
      const billed = (db?.bills || []).some((b) => {
        if (String(b?.status || '').toLowerCase() === 'cancelled') return false;
        if (String(b?.sourcePurchaseOrderId ?? '') === String(po?.id ?? '')) return true;
        // Bills raised before the link existed still name the order in their
        // reference, and that is the same fact written another way.
        return Boolean(poNumber) && String(b?.refNo || '').trim().toLowerCase() === poNumber;
      });
      if (billed || stored === 'Billed' || stored === 'Closed') return 'Closed';
      return 'Pending';
    },
    [db?.bills]
  );

  const openEditPo = (po) => {
    if (typeof onEditPo === 'function') {
      onEditPo(po);
      return;
    }
    openModal(
      <PurchaseOrderForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={po}
        onClose={() => openModal(null)}
      />
    );
  };

  const cancelPo = async (po) => {
    const periodError = blockIfClosed(db, currentCompany.id, po?.date, 'This purchase order');
    if (periodError) { notify.error(periodError); return; }
    const ok = await confirmDialog({
      title: `Cancel ${po?.number || 'this order'}?`,
      message: 'The order stays on record as cancelled and can no longer be billed.',
      confirmLabel: 'Yes, cancel it',
    });
    if (!ok) return;
    setDb((prev) => ({
      ...prev,
      purchaseOrders: (prev.purchaseOrders || []).map((x) =>
        String(x.id) === String(po.id) ? { ...x, status: 'Cancelled', cancelledAt: new Date().toISOString() } : x
      ),
    }));
    notify.success(`${po?.number || 'Purchase order'} cancelled.`);
  };

  const deletePo = async (po) => {
    const periodError = blockIfClosed(db, currentCompany.id, po?.date, 'This purchase order');
    if (periodError) { notify.error(periodError); return; }
    const ok = await confirmDialog({
      title: `Delete ${po?.number || 'this order'}?`,
      message: 'It goes for good. Cancel it instead if you need the paper trail.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    setDb((prev) => ({
      ...prev,
      purchaseOrders: (prev.purchaseOrders || []).filter((x) => String(x.id) !== String(po.id)),
    }));
    notify.success(`${po?.number || 'Purchase order'} deleted.`);
  };

  const warehouseById = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    return new Map(list.map((w) => [String(w?.id), w]));
  }, [warehouses]);

  const poPeriod = usePeriodFilter();
  const poSearch = useListSearch(
    db.purchaseOrders.filter((po) => po.companyId === currentCompany.id),
    ['number', 'vendorName', 'date', 'status'],
    'purchaseOrders'
  );
  const poFilters = useColumnFilters();

  // What is hiding rows right now, in the user's words.
  const poFilterChips = React.useMemo(() => {
    const chips = [];
    if (String(poSearch.query || '').trim()) {
      chips.push({ label: 'Search', value: String(poSearch.query).trim(), onRemove: () => poSearch.setQuery('') });
    }
    for (const [key, f] of Object.entries(poFilters.filters || {})) {
      const shown = Array.isArray(f?.values) ? f.values.filter(Boolean).join(', ') : String(f?.value || '');
      chips.push({ label: key, value: shown || 'set', onRemove: () => poFilters.clearColumn(key) });
    }
    return chips;
  }, [poSearch, poFilters]);
  const purchaseOrders = poFilters.applyFilters(
    poSearch.filtered
      .filter((r) => poPeriod.inRange(r?.date))
      .slice()
      .sort((a, b) => {
        const da = String(a?.date || '');
        const dbb = String(b?.date || '');
        if (da !== dbb) return da < dbb ? 1 : -1;
        return Number(b?.id || 0) - Number(a?.id || 0);
      }),
    {
      number: (r) => r.number,
      vendor: (r) => r.vendorName,
      warehouse: (r) => warehouseById.get(String(r?.warehouseId || ''))?.name || '',
      date: (r) => r.date,
      amount: (r) => r.total,
      status: (r) => poStatusOf(r),
    }
  );

  // Over the filtered set, so the figure always describes what is on screen.
  const poTotals = useMemo(() => {
    let ordered = 0;
    for (const po of purchaseOrders) ordered += Number(po.total || 0);
    return [{ label: 'Ordered', value: formatMoney(ordered, currentCompany) }];
  }, [purchaseOrders, currentCompany]);


  const [poStatus, setPoStatus] = useState('');
  const PO_STATUS_TABS = [
    { value: '', label: 'All', tone: 'all' },
    { value: 'Draft', label: 'Draft', tone: 'draft' },
    { value: 'Pending', label: 'Awaiting the goods', tone: 'outstanding' },
    { value: 'Closed', label: 'Billed', tone: 'paid' },
    { value: 'Cancelled', label: 'Cancelled', tone: 'cancelled' },
  ];
  const poShown = poStatus ? purchaseOrders.filter((po) => poStatusOf(po) === poStatus) : purchaseOrders;

  const poStatusCounts = useMemo(() => {
    const counts = { '': purchaseOrders.length };
    for (const po of purchaseOrders) {
      const st = poStatusOf(po);
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [purchaseOrders, poStatusOf]);

  /*
   * An order is a commitment, not a liability: nothing is owed until the bill
   * arrives. The figure that matters is what has been ordered and not yet
   * billed — goods somebody is still waiting for, money already promised.
   */
  const poHeadline = useMemo(() => {
    let ordered = 0;
    let open = 0;
    let billed = 0;
    let cancelled = 0;
    for (const po of purchaseOrders) {
      const amt = Number(po.total || 0);
      const st = poStatusOf(po);
      if (st === 'Cancelled') {
        cancelled += amt;
        continue;
      }
      ordered += amt;
      if (st === 'Closed') billed += amt;
      else open += amt;
    }
    return { count: purchaseOrders.length, ordered, open, billed, cancelled };
  }, [purchaseOrders, poStatusOf]);

  const poExportColumns = [
    { key: 'number', label: 'PO #' },
    { key: 'vendorName', label: 'Vendor' },
    { key: 'date', label: 'Date' },
    { key: 'total', label: 'Amount', value: (r) => Number(r.total || 0) },
    { key: 'status', label: 'Status', value: (r) => poStatusOf(r) },
  ];

  const createPo = () => {
    // A purchase order is entered the same way a bill is: its own page, not a
    // popup, because the two forms hold the same kind of work.
    if (typeof onNewPo === 'function') {
      onNewPo();
      return;
    }
    openModal(<PurchaseOrderForm db={db} setDb={setDb} currentCompany={currentCompany} onClose={() => openModal(null)} />);
  };

  return (
    <DocumentListShell
      entity="purchaseOrder"
      title="Purchase Orders"
      compact
      tight
      denseCards
      company={currentCompany}
      search={{
        value: poSearch.query,
        onChange: poSearch.setQuery,
        placeholder: 'Search purchase orders…',
        label: 'Search purchase orders',
      }}
      moreItems={[exportMenuItem('Export purchase orders')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Purchase orders',
          fileName: `PurchaseOrders_${currentCompany?.name || 'company'}`,
          label: 'purchase order(s)',
          columns: poExportColumns,
          rows: poShown,
        });
      }}
      primary={
        <PermissionButton permission="PURCHASE::Purchase Orders::CREATE" type="button" onClick={createPo} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New PO
        </PermissionButton>
      }
      cards={[
        { label: 'Orders', value: poHeadline.count, count: true, tone: 'draft', Icon: ShoppingCart },
        { label: 'Ordered', value: poHeadline.ordered, tone: 'sent', Icon: FileText },
        { label: 'Awaiting the goods', value: poHeadline.open, tone: 'outstanding', Icon: ClipboardList },
        { label: 'Billed', value: poHeadline.billed, tone: 'paid', Icon: Receipt },
        { label: 'Cancelled', value: poHeadline.cancelled, tone: 'cancelled', Icon: Ban },
      ]}
      savedView={{ filters: poFilters }}
      tabs={PO_STATUS_TABS}
      tabsLabel="Purchase order status"
      statusValue={poStatus}
      statusCounts={poStatusCounts}
      onStatusChange={setPoStatus}
      tip={{
        storageKey: 'neev.tip.purchaseOrders',
        Icon: ShoppingCart,
        text: 'An order closes itself when a bill names it — nothing here has to be ticked off by hand.',
      }}
    >
        <div className="overflow-x-auto ui-table-scroll purchase-order-table-scroll" data-fill-viewport>
        <table className="transaction-register ui-table ui-table-wide ui-table-sticky purchase-auto-table">
          <thead>
            <tr>
              <ColumnHeader label="PO #" col="number" state={poFilters} />
              <ColumnHeader label="Vendor" col="vendor" state={poFilters} />
              <ColumnHeader label="Date" col="date" state={poFilters} />
              <ColumnHeader label="Amount" col="amount" state={poFilters} className="ui-num" align="right" />
              <ColumnHeader label="Status" col="status" state={poFilters} />
              <ColumnHeader label="Warehouse" col="warehouse" state={poFilters} />
            </tr>
          </thead>
          <tbody className="ui-rows">
            {poShown.length === 0 ? (
              <tr>
                <td colSpan="6">
                  {db.purchaseOrders.filter((x) => x.companyId === currentCompany.id).length === 0 ? (
                    <EmptyState
                      icon={ClipboardList}
                      kind="new"
      title="Nothing ordered yet"
                      description="A purchase order records what you asked a vendor for, so the bill that arrives can be checked against it."
                      routes={[
                        {
                          label: 'Raise one now',
                          permission: 'PURCHASE::Purchase Orders::CREATE',
                          description: 'Pick a vendor and list what you are asking for.',
                          onSelect: () => createPo(),
                        },
                        {
                          label: 'From a sales order',
                          permission: 'PURCHASE::Purchase Orders::CREATE',
                          description: 'Buy in what a customer has already ordered.',
                          onSelect: () => createPo(),
                        },
                      ]}
                    />
                  ) : (
                    <EmptyState
                      icon={ClipboardList}
                      kind="filtered"
                      totalCount={db.purchaseOrders.filter((x) => x.companyId === currentCompany.id).length}
                      filters={poFilterChips}
                      onClearFilters={() => { poSearch.setQuery(''); poFilters.clearAll(); }}
                    />
                  )}
                </td>
              </tr>
            ) : (
              poShown.map((po) => {
                const whId = String(po?.warehouseId || '').trim();
                const wh = whId ? warehouseById.get(whId) : null;
                const whLabel = wh ? String(wh?.name || `Warehouse ${wh?.id}`) : whId ? `Warehouse ${whId}` : '-';
                const status = poStatusOf(po);
                return (
                  <tr key={po.id} className="ui-hover-sunken" {...rowActionProps((_, rect) => openPoMenu(po.id, rect))}>
                    <td className="ui-col-id"><DocumentNumber value={po.number} label="purchase order" /></td>
                    <td className="ui-col-entity">{po.vendorName}</td>
                    <td className="ui-col-date"><DocDate company={currentCompany} value={po.date} /></td>
                    <td className="ui-col-amount"><MoneyValue value={po.total || 0} company={currentCompany} /></td>
                    <td>
                      <StatusPill status={status} />
                    </td>
                    <td className="ui-col-meta">{whLabel}</td>
                    {poMenu?.id === po.id ? createPortal(
                        <div
                          className="fixed w-52 ui-surface border ui-border-c rounded-xl shadow-lg overflow-hidden text-left"
                          style={{ left: poMenu.left, top: poMenu.top, zIndex: 'var(--z-popover)' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPoMenu(null);
                              if (status === 'Pending' || status === 'Draft') openEditPo(po);
                            }}
                            disabled={status !== 'Pending' && status !== 'Draft'}
                            className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                              status === 'Pending' || status === 'Draft' ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed'
                            }`}
                          >
                            <Pencil size={16} /> Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPoMenu(null);
                              setPreviewPo(po);
                            }}
                            aria-label={`Print purchase order ${po.number}`}
                            className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 ui-hover-sunken"
                          >
                            <Printer size={16} /> Print
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPoMenu(null);
                              if (status === 'Pending' && onConvertToBill) onConvertToBill(po);
                            }}
                            disabled={status !== 'Pending' || !onConvertToBill}
                            className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                              status === 'Pending' && onConvertToBill ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed'
                            }`}
                          >
                            <Plus size={16} /> Convert to Bill
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPoMenu(null);
                              if (status === 'Pending') cancelPo(po);
                            }}
                            disabled={status !== 'Pending'}
                            className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                              status === 'Pending' ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed'
                            }`}
                          >
                            <X size={16} /> Cancel
                          </button>

                          <div className="border-t ui-border-c" />

                          <button
                            type="button"
                            onClick={() => {
                              setPoMenu(null);
                              if (status !== 'Closed') deletePo(po);
                            }}
                            disabled={status === 'Closed'}
                            className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                              status === 'Closed' ? 'ui-subtle cursor-not-allowed' : 'ui-hover-sunken text-[rgb(var(--neg))]'
                            }`}
                          >
                            <Trash2 size={16} /> Delete
                          </button>
                        </div>,
                        document.body
                      ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
        <TableTotals
          count={poShown.length}
          totalCount={poSearch.filtered.length}
          noun="purchase orders"
          figures={poTotals}
        />

      {previewPo ? (
        <Modal
          title={`Purchase Order ${previewPo.number || ''}`.trim()}
          maxWidthClass="max-w-5xl"
          onClose={() => setPreviewPo(null)}
        >
          <PrintDownloadFrame
      title={`Purchase Order ${previewPo.number || ''}`.trim()}
            fileBase={previewPo.number || 'purchase-order'}
            attachmentTarget={{ entityType: 'purchaseOrder', entityId: previewPo?.backendDocId || previewPo.id, branchId: previewPo.branchId || localStorage.getItem('activeBranchId') }}
          >
            <DocumentPrintView
              db={db}
              currentCompany={currentCompany}
              docTitle="PURCHASE ORDER"
              doc={previewPo}
              party={(db.vendors || []).find((v) => String(v.id) === String(previewPo.vendorId)) || null}
              partyLabel="Vendor"
              sideRows={[{ label: 'Status', value: previewPo.status }]}
              footNote="Please quote this order number on your invoice and delivery documents. Goods remain subject to inspection on receipt."
            />
          </PrintDownloadFrame>
        </Modal>
      ) : null}
    </DocumentListShell>
  );
};

export const PurchaseOrderForm = ({
  db,
  setDb,
  currentCompany,
  onClose,
  initialData = null,
  warehouses = [],
  defaultWarehouseId = '',
  branches = [],
}) => {
  const [orderCentres, setOrderCentres] = useState({});
  useEffect(() => {
    if (!getAccessToken() || !selectedDimensionOrg(currentCompany)) return;
    let live = true;
    Promise.all(['COST_CENTRE', 'PROFIT_CENTRE'].map(async (kind) => [kind, await listDimensions(kind, selectedDimensionOrg(currentCompany))]))
      .then((rows) => { if (live) setOrderCentres(Object.fromEntries(rows)); })
      .catch((error) => notify.error(String(error?.message || error)));
    return () => { live = false; };
  }, [currentCompany.id]);
  const formRef = useRef(null);
  const isEditPo = Boolean(initialData?.id);
  const isDraftPo = isReorderDraft(initialData);
  const vendors = db.vendors.filter((v) => v.companyId === currentCompany.id);
  const itemsMaster = db.items.filter((i) => i.companyId === currentCompany.id);
  const findItem = (id) => itemsMaster.find((item) =>
    String(item.id) === String(id) || (item.backendItemId && String(item.backendItemId) === String(id)));

  const activeBranchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
  const resolveBranchIdFromWarehouseId = (warehouseId) => {
    const wid = String(warehouseId || '').trim();
    if (!wid) return activeBranchId || '';
    const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === wid) || null;
    return String(w?.branchId || '').trim() || activeBranchId || '';
  };
  const initPoBranchId =
    String(initialData?.branchId || '').trim() ||
    resolveBranchIdFromWarehouseId(String(initialData?.warehouseId || defaultWarehouseId || '').trim()) ||
    '';
  const poDocSettingsInit = getDocSettings(db, currentCompany, { branchId: initPoBranchId || null });
  const isPoAutoInit = String(poDocSettingsInit?.numbering?.purchaseOrder?.mode || '').toLowerCase() === 'auto';

  const customFields = React.useMemo(() => getVisibleCustomFields(currentCompany, 'purchaseOrder'), [currentCompany]);
  const setCustomField = (key, value) =>
    setFormData((p) => ({ ...p, customFields: { ...(p.customFields || {}), [key]: value } }));

  const [formData, setFormData] = useState(() => {
    if (initialData) {
      return {
        number: String(initialData.number || ''),
        date: String(initialData.date || new Date().toISOString().split('T')[0]),
        vendorId: String(vendors.find((vendor) => initialData.partyId && String(vendor.backendPartyId) === String(initialData.partyId))?.id || initialData.vendorId || ''),
        warehouseId: String(initialData.warehouseId || defaultWarehouseId || '').trim(),
        items:
          Array.isArray(initialData.items) && initialData.items.length
            ? initialData.items.map((l) => ({
                itemId: String(findItem(l?.itemId)?.id || l?.itemId || ''),
                description: l?.description || '',
                quantity: Number(l?.quantity ?? 1),
                rate: Number(l?.rate ?? 0),
                amount: Number(l?.amount ?? l?.taxableAmount ?? Number(l?.quantity || 0) * Number(l?.rate || 0)),
                dimensions: Array.isArray(l?.dimensions) ? l.dimensions : [],
              }))
            : [{ itemId: '', description: '', quantity: 1, rate: 0, amount: 0 }],
        notes: initialData.notes || '',
      };
    }
    return {
      number: isPoAutoInit ? nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'purchaseOrder', branchId: initPoBranchId || null, takenNumbers: (db.purchaseOrders || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) }) || '' : '',
      date: new Date().toISOString().split('T')[0],
      vendorId: '',
      warehouseId: String(defaultWarehouseId || '').trim(),
      items: [{ itemId: '', description: '', quantity: 1, rate: 0, amount: 0 }],
      notes: '',
    };
  });

  /*
   * Where the order belongs, asked the way the bill asks it: the branch
   * first, then only that branch's warehouses, with the series following the
   * branch. Same control, same order, same fallbacks.
   */
  const [branchId, setBranchId] = useState(
    () => initPoBranchId || getLastSelection('branch', currentCompany?.id) || activeBranchId || ''
  );
  const branchIdInList =
    !branchId || (Array.isArray(branches) ? branches : []).some((b) => String(b?.id || '') === String(branchId))
      ? branchId
      : '';
  const branchOptions = React.useMemo(() => {
    const list = Array.isArray(branches) ? branches : [];
    return list.slice().sort((a, b) => branchOptionLabel(a).localeCompare(branchOptionLabel(b)));
  }, [branches]);

  const branchIdForNumbering =
    String(branchIdInList || '').trim() || resolveBranchIdFromWarehouseId(formData.warehouseId) || null;
  const poDocSettings = getDocSettings(db, currentCompany, { branchId: branchIdForNumbering });
  const poNumbering = poDocSettings?.numbering?.purchaseOrder;
  const isPoAuto = String(poNumbering?.mode || '').toLowerCase() === 'auto';
  const lockPoNumber = isPoAuto && !poNumbering?.allowManualOverride;
  const generatedPoNumber = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'purchaseOrder', branchId: branchIdForNumbering, takenNumbers: (db.purchaseOrders || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) });

  /* An untouched automatic number follows its series live, as on the bill. */
  const [numberTouched, setNumberTouched] = useState(false);
  const autoNumbered = !isEditPo && isPoAuto && !numberTouched;
  const poNumberValue = autoNumbered ? String(generatedPoNumber || '') : formData.number;

  const warehouseOptions = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    const scope = String(branchIdInList || '').trim();
    const inScope = scope ? list.filter((w) => String(w?.branchId || '').trim() === scope) : list;
    return inScope.slice().sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [warehouses, branchIdInList]);

  const onBranchChange = (nextBranchId) => {
    setNumberTouched(false);
    const next = String(nextBranchId || '').trim();
    setBranchId(next);
    setLastSelection('branch', currentCompany?.id, next);
    setFormData((p) => {
      const held = String(p.warehouseId || '').trim();
      if (!held || !next) return p;
      const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === held);
      if (w && String(w.branchId || '').trim() === next) return p;
      return { ...p, warehouseId: '' };
    });
  };

  const addItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { itemId: '', description: '', quantity: 1, rate: 0, amount: 0 }],
    }));
  };

  const removeItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const updateItem = (index, field, value, pickedItem = null) => {
    setFormData((prev) => {
      const nextItems = [...prev.items];
      const next = { ...nextItems[index], [field]: value };

      if (field === 'itemId') {
        const item = pickedItem || itemsMaster.find((i) => i.id === parseInt(value));
        if (item) {
          next.description = item.name;
          next.rate = Number(item.purchasePrice ?? 0);
          next.unit = item.unit || '';
          next.hsnSac = item.hsnSac || '';
          /*
           * The tax rate the order is placed at.
           *
           * A purchase order never asked for one, so converting it to a bill
           * had to guess the rate from the item master — and a rate agreed with
           * the vendor that differs from the master's was simply lost. Stored
           * on the line, the bill uses what was ordered.
           */
          next.gstRate = Number(item.gstRate ?? 0);
        }
      }

      if (field === 'quantity' || field === 'rate' || field === 'itemId' || field === 'discountPct') {
        const qty = Number(next.quantity ?? 1);
        const rate = Number(next.rate ?? 0);
        const pct = Number(next.discountPct ?? 0);
        const gross = (Number.isFinite(qty) ? qty : 1) * (Number.isFinite(rate) ? rate : 0);
        next.amount = round2(gross - (Number.isFinite(pct) && pct > 0 ? gross * (Math.min(pct, 100) / 100) : 0));
      }

      nextItems[index] = next;
      return { ...prev, items: nextItems };
    });
  };

  const subtotal = round2((formData.items || []).reduce((sum, l) => sum + Number(l.amount || 0), 0));

  /*
   * What the vendor will invoice, shown but not stored.
   *
   * A purchase order posts nothing — no ledger entry, no GST return — so its
   * stored value stays the taxable value it has always been. The buyer still
   * needs to see the figure that will arrive on the bill, so the tax is
   * computed from the lines and shown under the total as a memo.
   */
  const poVendor = vendors.find((v) => String(v.id) === String(formData.vendorId)) || null;
  const poChargesGst = isCompanyGstEnabled(currentCompany) && vendorChargesGst(poVendor);
  const poLines = purchaseTaxLines(formData.items, poChargesGst);
  const poTax = computeGstForLines({
    lines: poLines,
    isIntra: isIntraStateSupply({
      companyState: getCompanyGstProfile(currentCompany).state,
      partyState: getPartyGstProfile(poVendor).state,
    }),
  });

  const handleSubmit = async (e) => {
    e.preventDefault();

    const precisionError = firstQuantityPrecisionError(db, currentCompany.id, formData.items);
    if (precisionError) {
      notify.error(precisionError);
      return;
    }


    const periodError = blockIfClosed(db, currentCompany.id, initialData?.date, 'This purchase order') ||
        blockIfClosed(db, currentCompany.id, formData.date, 'This purchase order');
    if (periodError) { notify.error(periodError); return; }

    let poNumber = String(poNumberValue || '').trim();
    if (!isEditPo && isPoAuto) {
      if (lockPoNumber) poNumber = String(generatedPoNumber || '').trim();
      else if (!poNumber) poNumber = String(generatedPoNumber || '').trim();
    }
    if (!poNumber) {
      notify.error('PO number is required');
      return;
    }

    const poNumberClash = db.purchaseOrders.some((po) => po.companyId === currentCompany.id && String(po.id) !== String(initialData?.id) && String(po.number || '').trim() === poNumber);
    if (poNumberClash) {
      notify.error('PO number already exists. Please change the number or update numbering settings in Company Profile.');
      return;
    }

    const vendorObj = vendors.find((vendor) => String(vendor.id) === String(formData.vendorId));
    if (!vendorObj) {
      notify.error('Vendor is required');
      return;
    }

    const hasMissingItem = (formData.items || []).some((l) => !String(l.itemId || '').trim());
    if (hasMissingItem) {
      notify.error('Please select an Item for every line.');
      return;
    }

    if (isDraftPo && !(subtotal > 0)) {
      notify.error('Enter an order amount before submitting.');
      return;
    }
    const status = 'Pending';

    // Same server-first rule as estimates: intentions survive the browser.
    let backendDocId = null;
    let serverNumber = '';
    if (hasApiSession()) {
      try {
        const payload = {
          ...numberRequest(poNumbering, poNumber, autoNumbered || poNumber === generatedPoNumber, branchIdForNumbering),
          date: formData.date,
          partyId: vendorObj?.backendPartyId ? String(vendorObj.backendPartyId) : null,
          partyName: getVendorDisplayName(vendorObj) || 'Vendor',
          warehouseId: String(formData.warehouseId || '').trim() || null,
          subtotal,
          total: subtotal,
          status,
          notes: formData.notes || null,
          items: formData.items.map((line) => ({
            ...line, itemId: String(findItem(line.itemId)?.backendItemId || line.itemId),
          })),
          dimensions: formData.dimensions,
        };
        const saved = isEditPo && initialData.backendDocId
          ? await updateDocApi('purchaseOrder', initialData.backendDocId, payload)
          : await createDocApi('purchaseOrder', payload, branchIdForNumbering);
        if (!saved?.id) throw new Error('Purchase order not saved to the server.');
        backendDocId = saved?.id || null;
        serverNumber = String(saved?.number || '');
      } catch (err) {
        notify.error(String(err?.message || 'Purchase order not saved to the server.'));
        return;
      }
    }

    if (isEditPo) {
      setDb((prev) => ({
        ...prev,
        purchaseOrders: (prev.purchaseOrders || []).map((x) =>
          String(x.id) === String(initialData.id)
            ? {
                ...x,
                backendDocId: backendDocId || x.backendDocId,
                status,
                partyId: vendorObj.backendPartyId || '',
                date: formData.date,
                branchId: String(branchIdInList || branchIdForNumbering || '').trim(),
                vendorId: formData.vendorId,
                vendorName: getVendorDisplayName(vendorObj),
                warehouseId: String(formData.warehouseId || '').trim(),
                items: poLines.map((l) => ({
                  ...l,
                  itemId: String(l.itemId || ''),
                  quantity: Number(l.quantity ?? 1),
                  rate: Number(l.rate ?? 0),
                  amount: Number(l.amount ?? 0),
                })),
                subtotal,
                total: subtotal,
                notes: formData.notes,
                customFields: { ...(formData.customFields || {}) },
                updatedAt: new Date().toISOString(),
              }
            : x
        ),
      }));
      onClose?.();
      notify.success(`${formData.number || 'Purchase order'} updated.`);
      return;
    }

    const newPo = {
      id: db.purchaseOrders.length + 1,
      companyId: currentCompany.id,
      backendDocId,
      number: serverNumber || poNumber,
      date: formData.date,
      branchId: String(branchIdInList || branchIdForNumbering || '').trim(),
      vendorId: formData.vendorId,
      vendorName: getVendorDisplayName(vendorObj),
      items: poLines.map((l) => ({
        ...l,
        itemId: String(l.itemId || ''),
        quantity: Number(l.quantity ?? 1),
        rate: Number(l.rate ?? 0),
        amount: Number(l.amount ?? 0),
      })),
      warehouseId: String(formData.warehouseId || '').trim(),
      subtotal,
      total: subtotal,
      notes: formData.notes,
      customFields: { ...(formData.customFields || {}) },
      // A raised order is pending until a bill answers it.
      status,
      createdAt: new Date().toISOString(),
    };

    setDb({
      ...db,
      purchaseOrders: [...db.purchaseOrders, newPo],
      companies: bumpCompanyNextNumber({ db, companyId: currentCompany.id, voucherKey: 'purchaseOrder', usedNumber: poNumber, branchId: branchIdForNumbering }),
    });

    onClose?.();
    notify.success('Purchase order created successfully!');
  };

  // The shared document contract, so a purchase order behaves like the bill it
  // becomes.
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    lineCount: formData.items.length,
    addLine: addItem,
    removeLine: removeItem,
  });

  return (
    <form ref={formRef} onSubmit={handleSubmit} onKeyDown={onFormKeyDown} className="ui-creation-form space-y-3">
      <DocFormActions primaryLabel={isDraftPo ? 'Submit purchase order' : isEditPo ? 'Update PO' : 'Create PO'} attachmentTarget={{ entityType: 'purchaseOrder', entityId: initialData?.backendDocId || initialData?.id, branchId: initialData?.branchId || branchIdForNumbering }} />

      {/*
        The head of the document, in the bill's two columns: where the goods
        will land and who supplies them on the left, the paperwork that
        identifies the order on the right, ruled off between them.
      */}
      <div className="ui-doc-section grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-4">
        <div className="lg:col-span-6 space-y-4">
          {/* Where first, then who — the branch, the warehouse under it, and
              the vendor across the full width underneath. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div id="po-branch-field">
              <BranchField value={branchIdInList} onChange={onBranchChange} options={branchOptions} />
            </div>

            <WarehouseField
              value={formData.warehouseId}
              onChange={(warehouseId) => {
                setLastSelection('warehouse', currentCompany?.id, warehouseId);
                setFormData((p) => ({ ...p, warehouseId }));
              }}
              options={warehouseOptions}
              activeWarehouseId={defaultWarehouseId}
              isEdit={isEditPo}
              required={false}
              icon={Package}
              showSourceHint={false}
              className="ui-select w-full ui-surface"
            />
          </div>

          <div>
            <VendorPicker
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              value={formData.vendorId}
              icon={Truck}
              onChange={(vendorId) => setFormData((p) => ({ ...p, vendorId }))}
            />
          </div>
        </div>

        <div
          className="lg:col-span-6 space-y-4 lg:ps-6"
          style={{ borderInlineStart: '1px solid rgb(var(--border))' }}
        >
          <div className="document-number-row">
            <DocNumberField
              id="po-number"
              label="PO Number"
              value={poNumberValue}
              onChange={(e) => {
                setNumberTouched(true);
                setFormData((p) => ({ ...p, number: e.target.value }));
              }}
              disabled={lockPoNumber}
              required
              voucherKey="purchaseOrder"
              seriesInHeader={!isEditPo}
      title="Order numbering"
              sampleLabel="Next order will be"
              manualLabel="Typed on each order"
              branchId={branchIdForNumbering}
              settings={poNumbering}
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
            />

            <div className="min-w-0">
              <label className="ui-label" htmlFor="po-date">
                Date <span className="text-[rgb(var(--neg-ink))]">*</span>
              </label>
              <input
                id="po-date"
                type="date"
                value={formData.date}
                onChange={(e) => setFormData((p) => ({ ...p, date: e.target.value }))}
                className="ui-input w-full"
                required
              />
            </div>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-2">
          <label className="ui-label">Line Items</label>
        </div>

        <div className="border rounded-lg overflow-hidden">
          <table className="ui-table ui-grid-dense w-full ui-table-wide">
            <thead className="ui-sunken">
              <tr>
                <th className="ui-th text-left w-[26%]">Item</th>
                <th className="ui-th text-left w-[22%]">Description</th>
                <th className="ui-th ui-num w-[8%]">Qty</th>
                <th className="ui-th text-left w-[7%]">Unit</th>
                <th className="ui-th ui-num w-[12%]">Rate (₹)</th>
                <th className="ui-th ui-num w-[8%]">Disc %</th>
                <th className="ui-th ui-num w-[8%]">Tax %</th>
                <th className="ui-th ui-num w-[13%]">Amount (₹)</th>
                <th className="px-3 py-2 w-10"></th>
              </tr>
            </thead>
            <tbody>
              {formData.items.map((item, idx) => (
                <tr key={idx} className="border-t" data-line-row={idx}>
                  <td className="ui-col-meta px-3 py-2">
                    <ItemPicker
                      db={db}
                      warehouseId={formData.warehouseId}
                      setDb={setDb}
                      currentCompany={currentCompany}
                      value={item.itemId}
                      onChange={(itemId, picked) => updateItem(idx, 'itemId', itemId, picked)}
                      label={null}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) => updateItem(idx, 'description', e.target.value)}
                      className="ui-input w-full min-w-0 px-2 py-1"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input type="number" step={unitQuantityStep(itemQuantityPrecision(db, currentCompany.id, item))} value={item.quantity} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1 text-right" min="1" />
                  </td>
                  <td className="px-3 py-2">
                    <input type="text" value={item.unit || ''} onChange={(e) => updateItem(idx, 'unit', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1" />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      value={item.rate}
                      onChange={(e) => updateItem(idx, 'rate', e.target.value)}
                      className="ui-input w-full min-w-0 px-2 py-1 text-right"
                      min="0"
                      step="0.01"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      value={item.discountPct ?? 0}
                      onChange={(e) => updateItem(idx, 'discountPct', e.target.value)}
                      className="ui-input w-full min-w-0 px-2 py-1 text-right"
                      min="0"
                      max="100"
                      step="0.01"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      disabled={!poChargesGst}
                      value={poLines[idx].gstRate ?? 0}
                      onChange={(e) => updateItem(idx, 'gstRate', e.target.value)}
                      className="ui-input w-full min-w-0 px-2 py-1 text-right"
                      min="0"
                      step="0.01"
                    />
                  </td>
                  <td className="ui-col-amount px-3 py-2 text-right">{formatMoney(item.amount || 0, currentCompany)}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      disabled={formData.items.length === 1}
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

        <div className="mt-2 flex items-center gap-3">
          <button type="button" onClick={addItem} className="ui-btn ui-btn-ghost ui-btn-sm">
            <Plus size={14} aria-hidden="true" /> Add Item
          </button>
          <span className="ui-subtle text-xs">or press Tab in the last field of the last row</span>
        </div>

        <div className="mt-4 flex justify-end">
          <div className="w-64 space-y-2">
            <div className="ui-total-row border-t pt-2">
              <span>Total:</span>
              <span className="ui-money">{formatMoney(subtotal, currentCompany)}</span>
            </div>
            {poTax.gstTotal > 0 ? (
              <div className="ui-caption space-y-1 border-t pt-2">
                <div className="flex justify-between">
                  <span>GST as ordered</span>
                  <span className="ui-money">{formatMoney(poTax.gstTotal, currentCompany)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Expected bill value</span>
                  <span className="ui-money">{formatMoney(poTax.total, currentCompany)}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div>
        <label className="ui-label">Notes</label>
        <textarea value={formData.notes} onChange={(e) => setFormData((p) => ({ ...p, notes: e.target.value }))} className="ui-input w-full" rows={3} />
      </div>

      {hasCustomFieldsAt(customFields, 'header', 'reference', 'notes') ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="header" />
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="reference" />
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="notes" />
        </div>
      ) : null}

      <DocFormFootnote />

      {/* The figure and the line count, kept on screen while the lines are
          typed — the same running total the invoice carries. */}
      <div className="ui-entry-summary">
        <span className="ui-t-label">Total</span>
        <span className="ui-money-lg">{formatMoney(poTax.total ?? subtotal, currentCompany)}</span>
        <span className="ui-caption">
          {formData.items.filter((l) => String(l.itemId || '').trim()).length} line(s)
          {poTax.gstTotal > 0 ? ` · ${formatMoney(poTax.gstTotal, currentCompany)} GST` : ''}
        </span>
      </div>
    </form>
  );
};

const BILL_COLUMNS = [
  { key: 'number', label: 'Bill #' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'date', label: 'Date' },
  { key: 'refNo', label: 'Ref No' },
  { key: 'refDate', label: 'Ref Date' },
  { key: 'total', label: 'Amount' },
  { key: 'status', label: 'Status' },
  { key: 'warehouse', label: 'Warehouse' },
];
const DEFAULT_BILL_KEYS = BILL_COLUMNS.map(column => column.key);

export const BillsList = ({
  db,
  setDb,
  openModal,
  currentCompany,
  onNewBill,
  onNavigate = null,
  onRaiseDebitNote,
  // Optional override for duplicating a bill. The code below already checked
  // for it but it was never a prop, so the branch was unreachable and a parent
  // could not hook into duplication at all.
  onDuplicateBill,
  onEditBill,
  warehouses = [],
  /* Handed on to a bill form opened from this list, so it can ask which
     branch the bill belongs to. */
  branches = [],
  defaultWarehouseId = '',
}) => {
  const [detailId, setDetailId] = useState(null);

  const layoutKey = `grid:${currentCompany.id}:bills`;
  const [layout, setLayout] = useState(null);
  const selectedKeys = useMemo(() => {
    if (layout?.key === layoutKey) return layout.columns;
    try {
      const saved = JSON.parse(localStorage.getItem(`${layoutKey}:columnOrder`));
      const valid = Array.isArray(saved) && saved.filter(key => DEFAULT_BILL_KEYS.includes(key));
      if (valid?.length) return [...new Set(valid)];
    } catch { /* Use the default columns when storage is unavailable. */ }
    return DEFAULT_BILL_KEYS;
  }, [layout, layoutKey]);
  const applyLayout = columns => {
    setLayout({ key: layoutKey, columns });
    try { localStorage.setItem(`${layoutKey}:columnOrder`, JSON.stringify(columns)); }
    catch { /* Keep the selection for this session. */ }
  };

  const billPeriod = usePeriodFilter();
  const billSearch = useListSearch(
    db.bills.filter((b) => b.companyId === currentCompany.id),
    ['number', 'vendorName', 'refNo', 'date'],
    'bills'
  );
  const bills = billSearch.filtered;
  const BILL_STATUS_TABS = [
    { value: 'All', label: 'All' }, { value: 'Draft', label: 'Draft' },
    { value: 'Unpaid', label: 'Received' }, { value: 'Partial', label: 'Partially paid' },
    { value: 'Paid', label: 'Paid' }, { value: 'Over due', label: 'Overdue' },
    { value: 'Cancelled', label: 'Cancelled' },
  ];
  const [statusFilter, setStatusFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const colFilters = useColumnFilters();

  // Pinned once per mount: a clock read during render makes every derived
  // age impure and re-renders disagree with each other.

  const billFilterChips = React.useMemo(() => {
    const chips = [];
    if (String(billSearch.query || '').trim()) {
      chips.push({ label: 'Search', value: String(billSearch.query).trim(), onRemove: () => billSearch.setQuery('') });
    }
    if (statusFilter && statusFilter !== 'All') {
      chips.push({ label: 'Status', value: statusFilter, onRemove: () => setStatusFilter('All') });
    }
    for (const [key, f] of Object.entries(colFilters.filters || {})) {
      const shown = Array.isArray(f?.values) ? f.values.filter(Boolean).join(', ') : String(f?.value || '');
      chips.push({ label: key, value: shown || 'set', onRemove: () => colFilters.clearColumn(key) });
    }
    return chips;
  }, [billSearch, statusFilter, colFilters]);

  const clearAllBillFilters = () => {
    billSearch.setQuery('');
    setStatusFilter('All');
    colFilters.clearAll();
  };
  const [openMenu, setOpenMenu] = useState(null);
  const menuRef = useRef(null);

  /** Open the bill as the document a vendor would recognise. */
  const openBillDocument = (bill) => { setDetailId(bill.id); };

  /**
   * Cancelling keeps the number and the paper trail; deleting does not. A bill
   * that has been paid or partly returned is history, so it is cancelled, never
   * removed.
   */
  const cancelBill = async (bill) => {
    const periodError = blockIfClosed(db, currentCompany.id, bill?.date, 'This bill');
    if (periodError) { notify.error(periodError); return; }
    const ok = await confirmDialog({
      title: `Cancel ${bill?.number || 'this bill'}?`,
      message: 'The bill stays on record as cancelled, and stops counting towards payables and stock.',
      confirmLabel: 'Yes, cancel it',
    });
    if (!ok) return;
    setDb((prev) => ({
      ...prev,
      bills: (prev.bills || []).map((x) =>
        String(x.id) === String(bill.id) ? { ...x, status: 'Cancelled', cancelledAt: new Date().toISOString() } : x
      ),
    }));
    notify.success(`${bill?.number || 'Bill'} cancelled.`);
  };

  const warehouseById = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    return new Map(list.map((w) => [String(w?.id), w]));
  }, [warehouses]);

  const MENU_WIDTH = 224; // w-56
  const MENU_HEIGHT_ESTIMATE = 240;

  useEffect(() => {
    if (!openMenu?.id) return;

    const onMouseDown = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setOpenMenu(null);
    };

    const onScrollOrResize = () => setOpenMenu(null);

    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [openMenu?.id]);

  const getDerivedStatus = (bill) => {
    const total = Number(bill?.total ?? 0);
    // Money the vendor was paid, plus value knocked off from debit notes raised
    // on account: both reduce what is still owed on this bill.
    const settled = documentOutstanding(bill, db.debitNotes || []);
    const paid = settled.paid + settled.knocked;

    const raw = String(bill?.status || '').trim();
    if (raw === 'Draft') return 'Draft';
    if (raw === 'Cancelled') return 'Cancelled';
    if (raw === 'Paid') return 'Paid';
    if (total > 0 && paid >= total - 0.0001) return 'Paid';

    const due = bill?.dueDate ? new Date(bill.dueDate) : null;
    const today = new Date();
    if (due && !Number.isNaN(due.getTime())) {
      const dueYmd = due.toISOString().slice(0, 10);
      const todayYmd = today.toISOString().slice(0, 10);
      if (dueYmd < todayYmd && total > 0 && paid < total - 0.0001) return 'Over due';
    }

    if (paid > 0) return 'Partial';
    return 'Unpaid';
  };

  /**
   * The five figures, and the count on every tab. Drafts stay out of the money
   * — a draft bill is an intention, not a liability — but stay in the count.
   */
  const billExportColumns = [
    { key: 'number', label: 'Bill No.' },
    { key: 'vendorName', label: 'Vendor' },
    { key: 'date', label: 'Bill Date' },
    { key: 'dueDate', label: 'Due Date' },
    { key: 'total', label: 'Amount', align: 'right', value: (r) => Number(r.total || 0) },
    { key: 'status', label: 'Status', value: (r) => getDerivedStatus(r) },
    { key: 'balance', label: 'Balance', align: 'right', value: (r) => Math.max(0, Number(r.total || 0) - Number(r.tdsAmount || 0) - Number(r.paidAmount || 0)) },
  ];

  /*
   * Every filter this page offers EXCEPT the status tab.
   *
   * Split out because the tab counts have to be computed against this set, not
   * against the fully filtered one: counting after the status filter would make
   * every tab except the selected one read zero the moment you picked one.
   */
  const billsExStatus = colFilters.applyFilters(
    bills
      .filter((b) => billPeriod.inRange(b?.date))
      .slice()
      .sort((a, b) => {
        const da = String(a?.date || '');
        const dbb = String(b?.date || '');
        if (da !== dbb) return da < dbb ? 1 : -1;
        return Number(b?.id || 0) - Number(a?.id || 0);
      }),
    {
      number: (r) => r.number,
      vendor: (r) => r.vendorName,
      warehouse: (r) => warehouseById.get(String(r?.warehouseId || ''))?.name || r?.warehouseId || '',
      date: (r) => r.date,
      refNo: (r) => r.refNo,
      refDate: (r) => r.refDate,
      total: (r) => r.total,
      status: (r) => getDerivedStatus(r),
    }
  );

  /** The rows the table draws: the above, narrowed by the selected status tab. */
  const filteredBills =
    statusFilter === 'All'
      ? billsExStatus
      : billsExStatus.filter((b) => getDerivedStatus(b) === statusFilter);

  /*
   * The five figures across the top, over the rows actually on screen.
   *
   * They used to read the whole book while the table drew the filtered set, so
   * narrowing to one vendor or one month left the cards describing the year —
   * two different sets of data on one screen with nothing saying so.
   */
  const billHeadline = useMemo(() => {
    const live = filteredBills.filter((b) => String(b.status || '').toLowerCase() !== 'draft');
    /* Net of the bill's own TDS: that slice is owed to the department. */
    const bal = (b) => Math.max(0, Number(b.total || 0) - Number(b.tdsAmount || 0) - Number(b.paidAmount || 0));
    const today = new Date().toISOString().slice(0, 10);
    return {
      count: filteredBills.length,
      billed: live.reduce((t, b) => t + Number(b.total || 0), 0),
      paid: live.reduce((t, b) => t + Number(b.paidAmount || 0), 0),
      unpaid: live.reduce((t, b) => t + bal(b), 0),
      overdue: live
        .filter((b) => bal(b) > 0 && String(b.dueDate || '').slice(0, 10) && String(b.dueDate).slice(0, 10) < today)
        .reduce((t, b) => t + bal(b), 0),
    };
  }, [filteredBills]);

  // Over the filtered set, so the figure always describes what is on screen.
  const { pageCount: billPageCount, safePage: safeBillPage, pageRows: pagedBills } = usePaged(filteredBills, perPage, page);

  const openRecordPayment = (bill) => {
    // The server-posting disbursement form, same as the Payments screen, so a
    // payment recorded from a bill row reaches the ledger like any other.
    openModal(
      <RecordDisbursementForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={{
          vendorId: bill?.vendorId,
          vendorName: bill?.vendorName,
          partyId: bill?.partyId,
          allocateBillId: bill?.id,
          branchId: bill?.branchId,
          amount: payableOutstanding(bill, db.debitNotes || []).outstanding,
        }}
        onClose={() => openModal(null)}
      />,
      { title: `Record Payment ${bill?.number || ''}`.trim(), maxWidthClass: 'max-w-4xl' }
    );
  };

  const duplicateBill = (bill) => {
    const copyBill = {
      ...bill,
      id: undefined,
      number: '',
      date: undefined,
      dueDate: undefined,
      status: 'Draft',
      paidAmount: 0,
      createdAt: undefined,
      updatedAt: undefined,
    };

    if (Array.isArray(copyBill.items)) {
      copyBill.items = copyBill.items.map((l) => ({
        itemId: l?.itemId !== undefined && l?.itemId !== null && l?.itemId !== '' ? String(l.itemId) : '',
        description: l?.description ?? '',
        quantity: Number(l?.quantity ?? 1),
        rate: Number(l?.rate ?? 0),
        gstRate: Number(l?.gstRate ?? 0),
        hsnSac: l?.hsnSac || '',
        amount: Number(l?.amount ?? 0),
      }));
    }

    if (typeof onDuplicateBill === 'function') {
      onDuplicateBill(copyBill);
      return;
    }

    openModal(
      <BillForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={copyBill}
        warehouses={warehouses}
        branches={branches}
        defaultWarehouseId={defaultWarehouseId}
        onClose={() => openModal(null)}
      />,
      { title: 'New Bill', maxWidthClass: 'max-w-5xl' }
    );
  };

  const deleteBill = async (bill) => {
    const periodError = blockIfClosed(db, currentCompany.id, bill?.date, 'This bill');
    if (periodError) { notify.error(periodError); return; }
    const usedInDebitNotes = (Array.isArray(db.debitNotes) ? db.debitNotes : []).some(
      (dn) => dn?.companyId === currentCompany.id && Number(dn?.originalBillId) === Number(bill.id)
    );
    if (usedInDebitNotes) {
      notify.error('Cannot delete this bill because it is referenced in a Debit Note.');
      return;
    }

    const ok = await confirmDialog({ title: 'Please confirm', message: `Delete bill ${bill?.number || ''}? This cannot be undone.`.trim(), confirmLabel: 'Yes, continue' });
    if (!ok) return;

    // Server copy first: the delete reverses the GL posting there. If that
    // fails, the local list must not drift ahead of the books.
    if (bill?.backendDocId && hasApiSession()) {
      try {
        await deleteDocApi('bill', bill.backendDocId);
      } catch (err) {
        notify.error(String(err?.message || 'Unable to delete the bill on the server.'));
        return;
      }
    }

    setDb((prev) => {
      /*
       * The compliance events survive the document that raised them — a
       * deleted deducting bill is answered by REVERSING events, never by
       * erasing history. The originals are marked Reversed so the register
       * and the payable skip the pair; the return sees both rows, which is
       * what an auditor asks for.
       */
      const events = Array.isArray(prev.tdsTransactions) ? prev.tdsTransactions : [];
      const mine = events.filter(
        (e) =>
          Number(e?.companyId) === Number(currentCompany.id) &&
          String(e?.sourceType) === 'bill' &&
          String(e?.sourceId) === String(bill.id) &&
          String(e?.status).toLowerCase() === 'posted' &&
          !e?.reversalOfId
      );
      let nextEventId = events.reduce((m, e) => Math.max(m, Number(e?.id) || 0), 0);
      const stamp = new Date().toISOString();
      const reversals = mine.map((e) => ({
        ...tdsReversalEventFrom(e, { reason: `Bill ${bill?.number || bill.id} deleted` }),
        id: ++nextEventId,
      }));
      const nextEvents = mine.length
        ? [
            ...events.map((e) =>
              mine.some((m) => m.id === e.id)
                ? { ...e, status: 'Reversed', modifiedBy: reversals[0]?.createdBy || 'User', modifiedAt: stamp }
                : e
            ),
            ...reversals,
          ]
        : events;

      return {
        ...prev,
        tdsTransactions: nextEvents,
        bills: (prev.bills || []).filter((b) => b.id !== bill.id),
        payments: (Array.isArray(prev.payments) ? prev.payments : []).filter(
          (p) => {
            if (p?.voucherType === 'bill' && Number(p?.voucherId) === Number(bill.id)) return false;
            if (p?.voucherType === 'payment' && Array.isArray(p?.allocations)) {
              const hit = p.allocations.some((a) => a?.voucherType === 'bill' && Number(a?.voucherId) === Number(bill.id));
              if (hit) return false;
            }
            return true;
          }
        ),
      };
    });
  };

  const raiseDebitNote = (bill) => {
    if (typeof onRaiseDebitNote === 'function') {
      onRaiseDebitNote(bill);
      return;
    }

    openModal(
      <DebitNoteForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialOriginalBillId={bill?.id}
        warehouses={warehouses}
        defaultWarehouseId={defaultWarehouseId}
        onClose={() => openModal(null)}
      />,
      { title: 'New Debit Note', maxWidthClass: 'max-w-5xl' }
    );
  };

  const openBillEditor = (bill) => {
    if (typeof onEditBill === 'function') {
      onEditBill(bill);
      return;
    }
    openModal(
      <BillForm db={db} setDb={setDb} currentCompany={currentCompany} initialData={bill}
        warehouses={warehouses} branches={branches} defaultWarehouseId={defaultWarehouseId}
        onClose={() => openModal(null)} />
    );
  };

  const openBillMenu = (billId, rect) => {
    if (!rect) {
      setOpenMenu({ id: billId, left: 0, top: 0 });
      return;
    }

    const padding = 12;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    let left = rect.right - MENU_WIDTH;
    left = Math.max(padding, Math.min(left, vw - MENU_WIDTH - padding));

    let top = rect.bottom + 8;
    if (top + MENU_HEIGHT_ESTIMATE > vh - padding) {
      top = rect.top - MENU_HEIGHT_ESTIMATE - 8;
    }
    top = Math.max(padding, Math.min(top, vh - padding - 40));

    setOpenMenu({ id: billId, left, top });
  };

    const detailDocument = ((db.bills || []).filter(row => String(row.companyId) === String(currentCompany.id))).find(row => String(row.id) === String(detailId));
  if (detailId != null && detailDocument) return <TransactionDetailPage key={detailDocument.id} document={detailDocument} documentType="bill" db={db} setDb={setDb} currentCompany={currentCompany} onBack={() => setDetailId(null)} records={filteredBills} onSelect={row => setDetailId(row.id)} onEdit={onEditBill && detailDocument.status !== 'Cancelled' ? () => onEditBill(detailDocument) : undefined} onSettle={!['Paid', 'Draft', 'Cancelled'].includes(getDerivedStatus(detailDocument)) ? () => openRecordPayment(detailDocument) : undefined}/>;

  const approvalPicker = (
    <select
      value={statusFilter}
      onChange={(event) => {
        setStatusFilter(event.target.value);
        setPage(1);
      }}
      className="ui-select w-48"
      aria-label="Bill status"
    >
      {[
        ['All', 'All'],
        ['Draft', 'Draft'],
        ['Unpaid', 'Received'],
        ['Partial', 'Partially paid'],
        ['Paid', 'Paid'],
        ['Over due', 'Overdue'],
        ['Cancelled', 'Cancelled'],
      ].map(([value, label]) => (
        <option key={value} value={value}>{label}</option>
      ))}
      <ApprovalOptions />
    </select>
  );
  if (isApprovalFilter(statusFilter)) {
    return <DocumentApprovals type="BILL" title="Purchase Invoices" status={statusFilter} picker={approvalPicker}
      db={db} currentCompany={currentCompany} />;
  }

  return (
    <DocumentListShell
      entity="bill"
      headerExtras={<ReportLayoutPicker key={layoutKey} title="Purchase Bills" columns={BILL_COLUMNS}
        defaultKeys={DEFAULT_BILL_KEYS} selectedKeys={selectedKeys} onSelect={applyLayout}
        storageKey={`${layoutKey}:savedLayouts`} />}
      title="Purchase Invoices"
      company={currentCompany}
      savedView={{ filters: colFilters }}
      tabs={BILL_STATUS_TABS}
      statusInHeader
      statusValue={statusFilter}
      statusPicker={approvalPicker}
      onStatusChange={value => { setStatusFilter(value); setPage(1); }}
      search={{
        value: billSearch.query,
        onChange: (v) => {
          billSearch.setQuery(v);
          setPage(1);
        },
        placeholder: 'Search bills…',
        label: 'Search bills',
      }}
      moreItems={[
        exportMenuItem('Export bills'),
        { key: 'dataImport', label: 'Import bills', Icon: Download },
        { sep: true },
        { key: 'purchaseOrders', label: 'Purchase orders', Icon: ShoppingCart, group: 'Elsewhere in purchases' },
        { key: 'debitNotes', label: 'Purchase returns', Icon: Receipt },
      ]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (format) {
          runListExport({
            format,
            title: 'Bills',
            fileName: `Bills_${currentCompany?.name || 'company'}`,
            label: 'bill(s)',
            columns: billExportColumns,
            rows: filteredBills,
          });
          return;
        }
        if (k === 'dataImport') onNavigate?.(k, 'BILL');
        else if (typeof onNavigate === 'function') onNavigate(k);
      }}
      primary={
        <PermissionButton
          permission="PURCHASE::Bills::CREATE"
          onClick={() => {
            if (typeof onNewBill === 'function') {
              onNewBill();
              return;
            }
            openModal(
              <BillForm
                db={db}
                setDb={setDb}
                currentCompany={currentCompany}
                warehouses={warehouses}
                branches={branches}
                defaultWarehouseId={defaultWarehouseId}
                onClose={() => openModal(null)}
              />
            );
          }}
          className="ui-btn ui-btn-primary"
        >
          <Plus size={16} aria-hidden="true" /> New Bill
        </PermissionButton>
      }
      cards={[
        { label: 'Bills', value: billHeadline.count, count: true, tone: 'draft', Icon: FileText },
        { label: 'Billed', value: billHeadline.billed, tone: 'sent', Icon: Receipt },
        { label: 'Paid', value: billHeadline.paid, tone: 'paid', Icon: CreditCard },
        { label: 'Unpaid', value: billHeadline.unpaid, tone: 'outstanding', Icon: ClipboardList },
        { label: 'Overdue bills', value: billHeadline.overdue, tone: 'overdue', Icon: Ban },
      ]}
      denseCards
    >
        <div className="ui-table-scroll" style={{ '--table-scroll-h': 'calc(100dvh - 12rem)' }}>
        <table className="transaction-register ui-table ui-table-wide ui-table-sticky purchase-auto-table">
          <thead>
            <tr>
              {selectedKeys.map(key => (
                <ColumnHeader key={key} label={BILL_COLUMNS.find(column => column.key === key).label}
                  col={key} state={colFilters} className={key === 'total' ? 'ui-num' : undefined}
                  align={key === 'total' ? 'right' : undefined} />
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="ui-rows">
            {filteredBills.length === 0 ? (
              <tr>
                <td colSpan={selectedKeys.length}>
                  {db.bills.filter((x) => x.companyId === currentCompany.id).length === 0 ? (
                    <EmptyState
                      icon={FileStack}
                      kind="new"
      title="No bills yet"
                      description="A vendor bill is what you owe and the input GST you can claim against it."
                      action={
                        <button type="button" onClick={() => onNewBill?.()} className="ui-btn ui-btn-primary">
                          + New Bill
                        </button>
                      }
                    />
                  ) : (
                    <EmptyState
                      icon={FileStack}
                      kind="filtered"
                      totalCount={db.bills.filter((x) => x.companyId === currentCompany.id).length}
                      filters={billFilterChips}
                      onClearFilters={clearAllBillFilters}
                    />
                  )}
                </td>
              </tr>
            ) : (
              pagedBills.map((b) => {
                const whId = String(b?.warehouseId || '').trim();
                const wh = whId ? warehouseById.get(whId) : null;
                const whLabel = wh ? String(wh?.name || `Warehouse ${wh?.id}`) : whId ? `Warehouse ${whId}` : '-';
                const derived = getDerivedStatus(b);
                const cells = {
                  number: <td key="number" className="ui-col-id"><DocumentNumber value={b.number} label="bill" /></td>,
                  vendor: <td key="vendor" className="ui-col-entity">{b.vendorName}</td>,
                  date: <td key="date" className="ui-col-date"><DocDate company={currentCompany} value={b.date} /></td>,
                  refNo: <td key="refNo" className="ui-col-meta">{b.refNo || '-'}</td>,
                  refDate: <td key="refDate" className="ui-col-date"><DocDate company={currentCompany} value={b.refDate || '-'} /></td>,
                  total: <td key="total" className="ui-col-amount"><MoneyValue value={b.total || 0} company={currentCompany} /></td>,
                  status: <td key="status" className="whitespace-nowrap"><StatusPill status={derived} /></td>,
                  warehouse: <td key="warehouse" className="ui-col-meta">{whLabel}</td>,
                };
                return (
                  <tr
                    key={b.id}
                    className="ui-hover-sunken cursor-pointer" {...rowActionProps((_, rect) => openBillMenu(b.id, rect))}
                    onClick={() => openBillDocument(b)}
      title="Open this bill as a document"
                  >
                    {selectedKeys.map(key => cells[key])}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
        <Pagination
          total={filteredBills.length}
          page={safeBillPage}
          perPage={perPage}
          pageCount={billPageCount}
          onPage={setPage}
          onPerPage={(n) => {
            setPerPage(n);
            setPage(1);
          }}
          noun="bills"
        />

      {openMenu?.id ? (
        <div
          ref={menuRef}
          className="fixed w-56 ui-surface border rounded-lg shadow-lg overflow-hidden"
          style={{ left: openMenu.left, top: openMenu.top, zIndex: 'var(--z-popover)' }}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(() => {
            const bill = filteredBills.find((b) => b.id === openMenu.id) || bills.find((b) => b.id === openMenu.id);
            if (!bill) return null;
            const derived = getDerivedStatus(bill);
            const canRecordPayment = !(derived === 'Paid' || derived === 'Draft');

            return (
              <div className="py-1 text-sm">
                {derived === 'Draft' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      openBillEditor(bill);
                    }}
                    className="w-full px-4 py-2 text-left ui-hover-sunken flex items-center gap-2"
                  >
                    <FileText size={16} /> Finalise bill
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (canRecordPayment) openRecordPayment(bill);
                  }}
                  disabled={!canRecordPayment}
                  className={`w-full px-4 py-2 text-left flex items-center gap-2 ${ canRecordPayment ? 'ui-hover-sunken ui-fg' : 'ui-subtle cursor-not-allowed'
                  }`}
                >
                  <CreditCard size={16} /> Record Payment
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    openBillDocument(bill);
                  }}
                  className="w-full px-4 py-2 text-left ui-hover-sunken flex items-center gap-2"
                >
                  <Eye size={16} /> View / Print
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (derived !== 'Cancelled') openBillEditor(bill);
                  }}
                  disabled={derived === 'Cancelled'}
                  className={`w-full px-4 py-2 text-left flex items-center gap-2 ${
                    derived === 'Cancelled' ? 'ui-subtle cursor-not-allowed' : 'ui-hover-sunken ui-fg'
                  }`}
                >
                  <Pencil size={16} /> Edit
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    duplicateBill(bill);
                  }}
                  className="w-full px-4 py-2 text-left ui-hover-sunken flex items-center gap-2"
                >
                  <Copy size={16} /> Duplicate
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (derived !== 'Cancelled') cancelBill(bill);
                  }}
                  disabled={derived === 'Cancelled'}
                  className={`w-full px-4 py-2 text-left flex items-center gap-2 ${
                    derived === 'Cancelled' ? 'ui-subtle cursor-not-allowed' : 'ui-hover-sunken ui-fg'
                  }`}
                >
                  <X size={16} /> Cancel
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    raiseDebitNote(bill);
                  }}
                  disabled={derived === 'Draft'}
                  className={`w-full px-4 py-2 text-left flex items-center gap-2 ${ derived === 'Draft' ? 'ui-subtle cursor-not-allowed' : 'ui-hover-sunken ui-fg'
                  }`}
                >
                  <Plus size={16} /> Raise Debit Note
                </button>

                <div className="my-1 border-t" />

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    deleteBill(bill);
                  }}
                  className="w-full px-4 py-2 text-left hover:bg-[rgb(var(--neg-soft))] text-[rgb(var(--neg))] flex items-center gap-2"
                >
                  <Trash2 size={16} /> Delete
                </button>
              </div>
            );
          })()}
        </div>
      ) : null}
    </DocumentListShell>
  );
};

export const DebitNoteForm = ({
  db,
  setDb,
  currentCompany,
  initialOriginalBillId,
  onClose,
  warehouses = [],
  defaultWarehouseId = '',
  branches = [],
  initialData = null,
  onOpenReturnSettings = null,
  screenTitle = '',
  onBack = null,
}) => {
  const [returnCentres, setReturnCentres] = useState({});
  useEffect(() => {
    if (!getAccessToken() || !selectedDimensionOrg(currentCompany)) return;
    let live = true;
    listDimensions('COST_CENTRE', selectedDimensionOrg(currentCompany)).then((data) => { if (live) setReturnCentres(data); })
      .catch((error) => notify.error(`Could not load centre settings: ${String(error?.message || error)}`));
    return () => { live = false; };
  }, [currentCompany.id]);
  const formRef = useRef(null);
  const companyBills = db.bills.filter((b) => b.companyId === currentCompany.id && isPostedPartyDocument(b));
  const vendors = db.vendors.filter((v) => v.companyId === currentCompany.id);
  const itemsMaster = db.items.filter((i) => i.companyId === currentCompany.id);

  const { state: companyState } = getCompanyGstProfile(currentCompany);

  const activeBranchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
  const resolveBranchIdFromWarehouseId = (warehouseId) => {
    const wid = String(warehouseId || '').trim();
    if (!wid) return activeBranchId || '';
    const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === wid) || null;
    return String(w?.branchId || '').trim() || activeBranchId || '';
  };

  const initWarehouseId = String(initialData?.warehouseId || defaultWarehouseId || '').trim();
  const initBranchId = resolveBranchIdFromWarehouseId(initWarehouseId) || '';
  const debitDocSettingsInit = getDocSettings(db, currentCompany, { branchId: initBranchId || null });
  const debitNumberingInit = debitDocSettingsInit?.numbering?.debitNote;
  const isDebitAutoInit = String(debitNumberingInit?.mode || '').toLowerCase() === 'auto';
  const generatedDebitNumberInit = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'debitNote', branchId: initBranchId || null, takenNumbers: (db.debitNotes || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) });

  /*
   * The branch this return belongs to — asked, as the bill and the sales
   * return both ask.
   *
   * Goods go back out of a particular godown, under a particular branch, and
   * the note is numbered on that branch's series. Reading the branch out of
   * whichever warehouse happened to be selected gave a company with one
   * warehouse serving two branches no way to say which one the return was for.
   */
  const [branchId, setBranchId] = useState(
    () => initBranchId || getLastSelection('branch', currentCompany?.id) || activeBranchId || ''
  );

  const branchIdInList =
    !branchId || (Array.isArray(branches) ? branches : []).some((b) => String(b?.id || '') === String(branchId))
      ? branchId
      : '';

  const branchOptions = React.useMemo(() => {
    const list = Array.isArray(branches) ? branches : [];
    return list.slice().sort((a, b) => branchOptionLabel(a).localeCompare(branchOptionLabel(b)));
  }, [branches]);

  /* Only the warehouses of the chosen branch — goods returning from another
     branch's shelf is the mis-post this ordering exists to stop. */
  const warehouseOptions = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    const scope = String(branchIdInList || '').trim();
    const inScope = scope ? list.filter((w) => String(w?.branchId || '').trim() === scope) : list;
    return inScope.slice().sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [warehouses, branchIdInList]);

  const onBranchChange = (nextBranchId) => {
    setNumberTouched(false);
    const next = String(nextBranchId || '').trim();
    setBranchId(next);
    setLastSelection('branch', currentCompany?.id, next);
    setFormData((p) => {
      const held = String(p.warehouseId || '').trim();
      if (!held || !next) return p;
      const w = (Array.isArray(warehouses) ? warehouses : []).find((x) => String(x?.id || '').trim() === held);
      if (w && String(w.branchId || '').trim() === next) return p;
      return { ...p, warehouseId: '' };
    });
  };

  const numberingBtnRef = useRef(null);
  const [numberingOpen, setNumberingOpen] = useState(false);

  /* Everything the panel does not cover is a screen of its own — and this note
     is not thrown away silently to reach it. */
  const goToReturnSettings = async (screen = 'docNumbering') => {
    if (typeof onOpenReturnSettings !== 'function') {
      notify.error('Open Settings to change this.');
      return;
    }
    const typing =
      String(formData.vendorId || '') ||
      (formData.items || []).some((l) => l.itemId || Number(l.quantity) > 1 || Number(l.rate) > 0);
    if (typing && !initialData?.id) {
      const ok = await confirmDialog({
        title: 'Leave this return?',
        message: 'That setting lives on a separate screen. Anything typed here is not saved yet and will be lost.',
        confirmLabel: 'Leave and open settings',
      });
      if (!ok) return;
    }
    onOpenReturnSettings(screen);
  };

  const customFields = React.useMemo(() => getVisibleCustomFields(currentCompany, 'debitNote'), [currentCompany]);
  const setCustomField = (key, value) =>
    setFormData((p) => ({ ...p, customFields: { ...(p.customFields || {}), [key]: value } }));

  const [formData, setFormData] = useState(() => {
    const today = new Date().toISOString().split('T')[0];

    const base = {
      number: isDebitAutoInit ? generatedDebitNumberInit || '' : '',
      date: today,
      refNo: '',
      refDate: '',
      originalBillId: '',
      billIds: [],
      vendorId: '',
      warehouseId: String(defaultWarehouseId || '').trim(),
      customFields: {},
      dimensions: [],
      items: [{ itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '', unit: '', discountPct: 0, amount: 0, dimensions: [] }],
    };

    if (!initialData) return base;

    const copiedItems = Array.isArray(initialData.items)
      ? initialData.items.map((line) => {
          const qty = Number(line.quantity ?? 1);
          const rate = Number(line.rate ?? 0);
          const itemId = line.itemId !== undefined && line.itemId !== null ? String(line.itemId) : '';
          const master = itemId ? itemsMaster.find((i) => i.id === parseInt(itemId)) : null;
          const gstRate = Number(line.gstRate ?? master?.gstRate ?? 0);
          const hsnSac = master?.hsnSac || line.hsnSac || '';
          return {
            itemId,
            description: master?.name || line.description || '',
            quantity: Number.isFinite(qty) ? qty : 1,
            rate: Number.isFinite(rate) ? rate : 0,
            gstRate: Number.isFinite(gstRate) ? gstRate : 0,
            hsnSac,
            amount: (Number.isFinite(qty) ? qty : 1) * (Number.isFinite(rate) ? rate : 0),
            dimensions: Array.isArray(line.dimensions) ? line.dimensions : [],
          };
        })
      : base.items;

    return {
      ...base,
      number: String(initialData?.number || base.number || '').trim(),
      date: initialData?.date || base.date,
      refNo: initialData?.refNo || '',
      refDate: initialData?.refDate || '',
      originalBillId:
        initialData?.originalBillId !== undefined && initialData?.originalBillId !== null && initialData?.originalBillId !== ''
          ? String(initialData.originalBillId)
          : '',
      billIds: Array.isArray(initialData?.billIds) ? initialData.billIds.map(String) : [],
      vendorId:
        initialData?.vendorId !== undefined && initialData?.vendorId !== null && initialData?.vendorId !== ''
          ? String(initialData.vendorId)
          : '',
      warehouseId: String(initialData?.warehouseId || base.warehouseId || '').trim(),
      dimensions: Array.isArray(initialData.dimensions) ? initialData.dimensions : [],
      items: copiedItems.length ? copiedItems : base.items,
    };
  });

  /**
   * A return that spans several bills cannot honestly name one of them, so it
   * is raised on account: the value sits against the vendor until someone
   * knocks it off. That is a different document, so switching modes clears the
   * single-bill link rather than leaving a half-set one behind.
   */
  const [onAccountMode, setOnAccountMode] = useState(() => initialData?.settlementMode === 'ON_ACCOUNT');
  const [billNumbersText, setBillNumbersText] = useState(() => (initialData?.billIds || []).map((id) => companyBills.find((bill) => String(bill.id) === String(id) || String(bill.backendDocId) === String(id))?.number || '').filter(Boolean).join(', '));
  const billsForVendor = React.useMemo(() => {
    const vendorId = String(formData.vendorId || '').trim();
    if (!vendorId) return [];
    return companyBills
      .filter((b) => String(b.vendorId ?? '') === vendorId)
      .filter((b) => String(b.status || '').toLowerCase() !== 'cancelled')
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [companyBills, formData.vendorId]);

  const toggleOnAccount = (next) => {
    setOnAccountMode(next);
    if (next && !billNumbersText && formData.originalBillId) {
      const selected = companyBills.find((bill) => String(bill.id) === String(formData.originalBillId));
      setBillNumbersText(String(selected?.number || ''));
    }
    setFormData((prev) => ({
      ...prev,
      originalBillId: next ? '' : prev.originalBillId,
      billIds: next ? (prev.billIds?.length ? prev.billIds : prev.originalBillId ? [String(prev.originalBillId)] : []) : [],
    }));
  };

  const typedBillNumbers = billNumbersText.split(/[,;\n]+/).map((number) => number.trim()).filter(Boolean);
  const updateBillNumbers = (text) => {
    setBillNumbersText(text);
    const numbers = text.split(/[,;\n]+/).map((number) => number.trim().toLowerCase()).filter(Boolean);
    const billIds = [...new Set(numbers.map((number) => billsForVendor.find((bill) => String(bill.number || '').trim().toLowerCase() === number)?.id).filter(Boolean).map(String))];
    setFormData((prev) => ({ ...prev, billIds }));
  };

  const branchIdForNumbering =
    String(branchIdInList || '').trim() || resolveBranchIdFromWarehouseId(formData.warehouseId) || null;
  const debitDocSettings = getDocSettings(db, currentCompany, { branchId: branchIdForNumbering });
  const debitNumbering = debitDocSettings?.numbering?.debitNote;
  const isDebitAuto = String(debitNumbering?.mode || '').toLowerCase() === 'auto';
  const lockDebitNumber = isDebitAuto && !debitNumbering?.allowManualOverride;
  const generatedDebitNumber = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'debitNote', branchId: branchIdForNumbering, takenNumbers: (db.debitNotes || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) });

  /* The number follows the series, as it does on the bill: change the prefix
     from the gear on this field and the return in front of you is renumbered,
     rather than showing the old number until it saves under a new one. */
  const [numberTouched, setNumberTouched] = useState(false);
  const autoNumbered = !initialData?.id && isDebitAuto && !numberTouched;
  const debitNumberValue = autoNumbered ? String(generatedDebitNumber || '') : formData.number;

  const vendor = formData.vendorId ? vendors.find((v) => String(v.id) === String(formData.vendorId)) : null;
  const { state: vendorState, gstin: vendorGstin } = getPartyGstProfile(vendor);
  const isIntra = isIntraStateSupply({ companyState, partyState: vendorState });
  const selectedOriginalBill = companyBills.find((bill) => String(bill.id) === String(formData.originalBillId || ''));
  const linkedBill = !onAccountMode && selectedOriginalBill;
  const returnChargesGst = Boolean(linkedBill) || (isCompanyGstEnabled(currentCompany) && vendorChargesGst(vendor));
  const returnLines = linkedBill ? formData.items.map(line => {
    const source = linkedBill.items?.find(item => String(item.itemId) === String(line.itemId));
    return { ...line, gstRate: source?.gstRate ?? 0 };
  }) : purchaseTaxLines(formData.items, returnChargesGst);
  const computed = computeGstForLines({ lines: returnLines, isIntra });


  const onSelectOriginalBill = (billIdValue) => {
    const billId = parseInt(billIdValue);
    const bill = companyBills.find((b) => b.id === billId);

    if (!bill) {
      setFormData((prev) => ({
        ...prev,
        originalBillId: '',
        vendorId: '',
        warehouseId: String(defaultWarehouseId || '').trim(),
        items: [{ itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '', amount: 0, dimensions: [] }],
      }));
      return;
    }

    // Only what has not gone back already — the mirror of the credit note rule.
    const state = returnableLines(bill, db.debitNotes || [], 'originalBillId');

    if (state.fullyReturned) {
      notify.error(`${bill.number} has already been fully returned — there is nothing left to debit.`);
      return;
    }

    const copiedItems = state.open.map((line) => {
      const qty = Number(line.remainingQty) || 0;
      const rate = Number(line.rate ?? 0);
      const itemId = line.itemId !== undefined && line.itemId !== null ? String(line.itemId) : '';
      const master = itemId ? itemsMaster.find((i) => i.id === parseInt(itemId)) : null;
      const gstRate = Number(line.gstRate ?? master?.gstRate ?? 0);
      const hsnSac = master?.hsnSac || line.hsnSac || '';
      return {
        itemId,
        description: master?.name || line.description || '',
        quantity: qty,
        maxQuantity: qty,
        rate: Number.isFinite(rate) ? rate : 0,
        gstRate: Number.isFinite(gstRate) ? gstRate : 0,
        hsnSac,
        amount: qty * (Number.isFinite(rate) ? rate : 0),
        dimensions: [],
      };
    });

    if (state.partlyReturned) {
      notify.info(`${bill.number} was partly returned already — only the quantities still open are shown.`);
    }

    setFormData((prev) => ({
      ...prev,
      originalBillId: billIdValue,
      vendorId: bill.vendorId ? String(bill.vendorId) : '',
      warehouseId: String(bill?.warehouseId || prev.warehouseId || defaultWarehouseId || '').trim(),
      dimensions: [],
      items:
        copiedItems.length
          ? copiedItems
          : [{ itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '', amount: 0, dimensions: [] }],
    }));
  };

  useEffect(() => {
    if (!initialOriginalBillId) return;
    const nextId = String(initialOriginalBillId);
    if (!nextId || nextId === String(formData.originalBillId || '')) return;
    onSelectOriginalBill(nextId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOriginalBillId, companyBills.length]);

  const addItem = () => {
    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, { itemId: '', description: '', quantity: 1, rate: 0, gstRate: 0, hsnSac: '', amount: 0, dimensions: prev.dimensions || [] }],
    }));
  };

  const removeItem = (index) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const updateItem = (index, field, value, pickedItem = null) => {
    const nextItems = [...formData.items];

    if (field === 'itemId') {
      const item = pickedItem || itemsMaster.find((i) => i.id === parseInt(value));
      if (item) {
        nextItems[index] = {
          ...nextItems[index],
          itemId: value,
          description: item.name,
          rate: item.purchasePrice,
          gstRate: Number(item.gstRate ?? 0),
          hsnSac: item.hsnSac || '',
        };
      }
    } else {
      nextItems[index] = {
        ...nextItems[index],
        [field]: value,
      };
    }

    if (field === 'quantity' || field === 'rate' || field === 'gstRate' || field === 'itemId') {
      const computedLine = computeGstForLine({
        quantity: Number(nextItems[index].quantity ?? 1),
        rate: Number(nextItems[index].rate ?? 0),
        gstRate: Number(nextItems[index].gstRate ?? 0),
        isIntra,
      });

      nextItems[index] = {
        ...nextItems[index],
        amount: computedLine.taxableAmount,
        taxableAmount: computedLine.taxableAmount,
        gstAmount: computedLine.gstAmount,
        cgstAmount: computedLine.cgstAmount,
        sgstAmount: computedLine.sgstAmount,
        igstAmount: computedLine.igstAmount,
        lineTotal: computedLine.lineTotal,
        taxType: computedLine.taxType,
      };
    }

    setFormData((prev) => ({ ...prev, items: nextItems }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const precisionError = firstQuantityPrecisionError(db, currentCompany.id, formData.items);
    if (precisionError) {
      notify.error(precisionError);
      return;
    }


    /* What the field is showing — the series as it stands now for an
       untouched automatic number. */
    {
      const closed = blockIfClosed(db, currentCompany.id, initialData?.date, 'This purchase return') ||
        blockIfClosed(db, currentCompany.id, formData.date, 'This purchase return');
      if (closed) {
        notify.error(closed);
        return;
      }
    }
    let debitNumber = String(debitNumberValue || '').trim();
    if (isDebitAuto) {
      if (lockDebitNumber) debitNumber = String(generatedDebitNumber || '').trim();
      else if (!debitNumber) debitNumber = String(generatedDebitNumber || '').trim();
    }
    if (!debitNumber) {
      notify.error('Debit note number is required');
      return;
    }

    if (!String(formData.warehouseId || '').trim()) {
      notify.error('Warehouse is required');
      return;
    }

    const debitNumberClash = db.debitNotes.some((dn) => dn.companyId === currentCompany.id && String(dn.number || '').trim() === debitNumber);
    if (debitNumberClash) {
      notify.error('Debit note number already exists. Please change the number or update numbering settings in Company Profile.');
      return;
    }

    const originalBill = companyBills.find((b) => b.id === parseInt(formData.originalBillId));
    if (!onAccountMode && !originalBill) {
      notify.error('Please select the original bill');
      return;
    }
    if (onAccountMode) {
      const unmatched = typedBillNumbers.find((number) => !billsForVendor.some((bill) => String(bill.number || '').trim().toLowerCase() === number.toLowerCase()));
      if (unmatched) { notify.error(`Bill "${unmatched}" was not found for this vendor.`); return; }
    }
    const linkedBillIds = onAccountMode ? [...new Set(typedBillNumbers.map((number) => billsForVendor.find((bill) => String(bill.number || '').trim().toLowerCase() === number.toLowerCase())?.id).filter(Boolean).map(String))] : [];

    const originalWarehouseId = String(onAccountMode ? '' : originalBill?.warehouseId || '').trim();
    const selectedWarehouseId = String(formData.warehouseId || '').trim();
    if (!onAccountMode && originalWarehouseId && selectedWarehouseId && originalWarehouseId !== selectedWarehouseId) {
      notify.error('Debit note warehouse must match the original bill warehouse.');
      return;
    }

    if (!formData.vendorId) {
      notify.error('Vendor is required');
      return;
    }

    // Enforced at save as well as in the prefill, since lines can be typed over.
    // A note raised on account answers no single bill, so there is nothing to
    // check it against — its own knock-offs are what keep it honest.
    const returnState = onAccountMode
      ? { fullyReturned: false, lines: [] }
      : returnableLines(originalBill, db.debitNotes || [], 'originalBillId');
    if (returnState.fullyReturned) {
      notify.error(`${originalBill.number} has already been fully returned.`);
      return;
    }
    const remainingByItem = new Map(returnState.lines.map((l) => [String(l.itemId), l.remainingQty]));
    for (const line of onAccountMode ? [] : formData.items || []) {
      const key = String(line.itemId || '');
      if (!key) continue;
      const want = Number(line.quantity) || 0;
      if (want <= 0) continue;
      const canReturn = remainingByItem.get(key);
      if (canReturn === undefined) {
        notify.error(`${line.description || `Item ${key}`} is not on ${originalBill.number}.`);
        return;
      }
      if (want > canReturn + 0.0001) {
        notify.error(
          canReturn <= 0
            ? `${line.description || `Item ${key}`} has already been returned in full.`
            : `Only ${canReturn} of ${line.description || `item ${key}`} is still open to return.`
        );
        return;
      }
    }

    if (!companyState) {
      notify.error('Please set Company State in Company Profile before creating GST debit notes.');
      return;
    }

    const hasMissingItem = (formData.items || []).some((l) => !String(l.itemId || '').trim());
    if (hasMissingItem) {
      notify.error('Please select an Item for every line. Items are mandatory for GST.');
      return;
    }

    // Block negative stock for Goods (Services do not affect inventory)
    {
      const inventoryByItemId = computeInventorySummaryByItemId({
        db,
        companyId: currentCompany.id,
        warehouseId: String(formData.warehouseId || '').trim(),
      });
      const itemsById = new Map(itemsMaster.map((it) => [String(it.id), it]));

      const requiredOut = new Map();
      (Array.isArray(formData.items) ? formData.items : []).forEach((l) => {
        const itemId = l?.itemId !== undefined && l?.itemId !== null && l?.itemId !== '' ? String(l.itemId) : '';
        if (!itemId) return;
        const master = itemsById.get(itemId);
        if (!master || !isStockItem(master)) return;
        const qty = Number(l?.quantity ?? 0);
        const q = Number.isFinite(qty) ? Math.max(0, qty) : 0;
        if (q <= 0) return;
        requiredOut.set(itemId, (requiredOut.get(itemId) || 0) + q);
      });

      for (const [itemId, needQty] of requiredOut.entries()) {
        const closingQty = Number(inventoryByItemId.get(String(itemId))?.closingQty ?? 0);
        const available = Number.isFinite(closingQty) ? closingQty : 0;
        if (needQty > available + 0.0001) {
          const master = itemsById.get(String(itemId));
          const label = master?.name || master?.code || `Item ${itemId}`;
          notify.error(`Negative stock not allowed. "${label}" available ${available}, required ${needQty}.`);
          return;
        }
      }
    }

    const vendorObj = vendors.find((v) => String(v.id) === String(formData.vendorId));

    // Server first: a debit note reverses a booked liability, so it must
    // reach the books. The local copy mirrors it for the UI.
    let backendDocId = null;
    let serverNumber = '';
    let postedDebitNote = null;
    if (hasApiSession()) {
      try {
        const saved = await createDocApi('debitNote', {
          ...numberRequest(debitNumbering, debitNumber, autoNumbered || debitNumber === generatedDebitNumber, branchIdForNumbering),
          date: formData.date,
          refNo: formData.refNo || null,
          refDate: formData.refDate || null,
          againstDocId: !onAccountMode && originalBill?.backendDocId ? String(originalBill.backendDocId) : null,
          originalBillNumber: !onAccountMode ? originalBill?.number || '' : '',
          settlementMode: onAccountMode ? 'ON_ACCOUNT' : 'DOCUMENT',
          billIds: companyBills.filter((bill) => linkedBillIds.includes(String(bill.id)) && bill.backendDocId).map((bill) => String(bill.backendDocId)),
          partyId: vendorObj?.backendPartyId ? String(vendorObj.backendPartyId) : null,
          partyName: getVendorDisplayName(vendorObj) || originalBill?.vendorName || '',
          partyGstin: vendorGstin || null,
          placeOfSupplyState: vendorState || null,
          taxType: isIntra ? 'CGST_SGST' : 'IGST',
          subtotal: computed.subtotal,
          cgstTotal: computed.cgstTotal,
          sgstTotal: computed.sgstTotal,
          igstTotal: computed.igstTotal,
          gstTotal: computed.gstTotal,
          total: computed.total,
          status: 'Open',
          items: computed.lines,
          dimensions: formData.dimensions,
        });
        if (submittedForApproval(saved)) { onClose?.(); return; }
        backendDocId = saved?.id || null;
        serverNumber = String(saved?.number || '');
        postedDebitNote = saved;
      } catch (err) {
        notify.error(String(err?.message || 'Debit note not saved to the server.'));
        return;
      }
    }

    const newDebitNote = {
      id: db.debitNotes.length + 1,
      companyId: currentCompany.id,
      backendDocId,
      number: serverNumber || debitNumber,
      date: formData.date,
      refNo: formData.refNo || '',
      refDate: formData.refDate || '',
      warehouseId: String(formData.warehouseId || '').trim(),
      originalBillId: onAccountMode ? null : originalBill.id,
      originalBillNumber: onAccountMode ? '' : originalBill.number,
      // On account: the value waits on the vendor's ledger until it is knocked
      // off against their bills.
      settlementMode: onAccountMode ? 'ON_ACCOUNT' : 'DOCUMENT',
      billIds: linkedBillIds,
      allocations: [],
      vendorId: formData.vendorId,
      vendorName: getVendorDisplayName(vendorObj) || originalBill?.vendorName || '',
      vendorGstin: vendorGstin,
      placeOfSupplyState: vendorState,
      taxType: isIntra ? 'CGST_SGST' : 'IGST',
      customFields: { ...(formData.customFields || {}) },
      items: postedDebitNote?.items || computed.lines,
      dimensions: postedDebitNote?.dimensions || formData.dimensions,
      subtotal: computed.subtotal,
      cgstTotal: computed.cgstTotal,
      sgstTotal: computed.sgstTotal,
      igstTotal: computed.igstTotal,
      gstTotal: computed.gstTotal,
      total: computed.total,
      /**
       * Open, matching what was just sent to the server.
       *
       * The write-through a few lines up posts this same note with
       * status: 'Open', while the local record was stamped Draft. The two
       * copies of one document therefore disagreed from the moment it was
       * created — and since every report is computed from the local book,
       * which skips drafts, a purchase return reversed nothing: the vendor
       * was still owed the full amount and the input GST was never given
       * back, with no action anywhere to take the note out of draft.
       */
      status: 'Open',
      createdAt: new Date().toISOString(),
    };

    /*
     * §20 — TDS on a purchase return is EVALUATED, never blindly reversed.
     *
     * Only a note against ONE bill that actually deducted adjusts anything:
     * a below-threshold bill wrote no event and there is nothing to give
     * back; an on-account note names no single obligation, so the operator
     * corrects by journal where it matters. The adjustment applies the
     * ORIGINAL EVENT's snapshotted rate to the returned taxable value —
     * preserving the rule the deduction was made under — and is capped at
     * what remains of the original deduction after earlier returns. It is a
     * live negative event linked by correctionOfId: the register, the
     * challan queue and the return all net it against the original.
     */
    const tdsRows = Array.isArray(db.tdsTransactions) ? db.tdsTransactions : [];
    let tdsAdjustment = null;
    if (!onAccountMode && originalBill) {
      const originalEvent = tdsRows.find(
        (ev) =>
          Number(ev?.companyId) === Number(currentCompany.id) &&
          String(ev?.sourceType) === 'bill' &&
          String(ev?.sourceId) === String(originalBill.id) &&
          String(ev?.status).toLowerCase() === 'posted' &&
          !ev?.reversalOfId
      );
      if (originalEvent) {
        const priorGivenBack = tdsRows
          .filter((ev) => Number(ev?.correctionOfId) === Number(originalEvent.id))
          .reduce((t, ev) => t + Math.abs(Number(ev?.tdsAmount || 0)), 0);
        const remaining = round2(Math.max(0, Number(originalEvent.tdsAmount || 0) - priorGivenBack));
        const evaluated = round2((Number(computed.subtotal || 0) * Number(originalEvent.rate || 0)) / 100);
        const giveBack = round2(Math.min(remaining, evaluated));
        if (giveBack > 0.005) {
          tdsAdjustment = {
            ...originalEvent,
            id: tdsRows.reduce((m, ev) => Math.max(m, Number(ev?.id) || 0), 0) + 1,
            sourceType: 'debitNote',
            sourceId: newDebitNote.id,
            sourceNumber: newDebitNote.number,
            transactionDate: String(formData.date || '').slice(0, 10),
            deductionDate: String(formData.date || '').slice(0, 10),
            baseAmount: -round2(Number(computed.subtotal || 0)),
            tdsAmount: -giveBack,
            returnQuarter: returnQuarter(formData.date),
            status: 'Posted',
            correctionOfId: originalEvent.id,
            /* §26: every correction says why, in the record itself. */
            reversalReason: `Purchase return ${newDebitNote.number || newDebitNote.id} against ${originalBill.number || originalBill.id}`,
            createdBy: (() => {
              try {
                return String(localStorage.getItem('userEmail') || '').trim() || 'User';
              } catch {
                return 'User';
              }
            })(),
            reversalOfId: null,
            createdAt: new Date().toISOString(),
            modifiedBy: null,
            modifiedAt: null,
          };
        }
      }
    }

    setDb({
      ...db,
      tdsTransactions: tdsAdjustment ? [...tdsRows, tdsAdjustment] : db.tdsTransactions,
      debitNotes: [...db.debitNotes, newDebitNote],
      companies: bumpCompanyNextNumber({
        db,
        companyId: currentCompany.id,
        voucherKey: 'debitNote',
        usedNumber: debitNumber,
        branchId: branchIdForNumbering,
      }),
    });

    onClose?.();
    notify.success('Debit note created successfully!');
  };

  // The shared document contract, so a debit note answers to the same keys as
  // the bill it corrects.
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    lineCount: formData.items.length,
    addLine: addItem,
    removeLine: removeItem,
  });

  return (
    <form ref={formRef} onSubmit={handleSubmit} onKeyDown={onFormKeyDown} className="ui-creation-form space-y-3">
      <DocFormActions
        title={screenTitle}
        attachmentTarget={{ entityType: 'debitNote', entityId: initialData?.backendDocId || initialData?.id, branchId: initialData?.branchId || branchIdForNumbering }}
        titleAddon={!initialData?.id ? <VoucherSeriesSelect db={db} setDb={setDb} currentCompany={currentCompany} voucherKey="debitNote" branchId={branchIdForNumbering} onNumberChange={(number) => { setNumberTouched(true); setFormData((old) => ({ ...old, number })); setNumberingOpen(false); }} /> : null}
        onBack={onBack}
        sticky={Boolean(screenTitle)}
        primaryLabel={initialData?.id ? 'Update Debit Note' : 'Create Debit Note'}
        /* The bill's menu, for the document that reverses one: read this
           return under the first heading, configure every return under the
           second. */
        menu={[
          {
            key: 'numbering',
            group: 'Configure — every return',
            label: 'Return numbering',
            icon: SlidersHorizontal,
            onSelect: () => setNumberingOpen(true),
          },
          {
            key: 'customFields',
            group: 'Configure — every return',
            label: 'Custom fields',
            icon: Plus,
            onSelect: () => goToReturnSettings('settingsCustomFields'),
          },
        ]}
      />

      {/*
        The head of the document, in the bill's two columns: where the goods go
        back from and who they go back to on the left, the paperwork that
        identifies the return on the right, ruled off between them.
      */}
      <div className="ui-doc-section grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-4">
        <div className="lg:col-span-6 space-y-4">
          {/* Where first, then who — the bill's own order, on the document
              that reverses a bill. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div id="return-branch-field">
          <BranchField value={branchIdInList} onChange={onBranchChange} options={branchOptions} />
        </div>

            <WarehouseField
          value={formData.warehouseId}
          onChange={(warehouseId) => {
            setLastSelection('warehouse', currentCompany?.id, warehouseId);
            setFormData((p) => ({ ...p, warehouseId }));
          }}
          options={warehouseOptions}
          activeWarehouseId={defaultWarehouseId}
          isEdit={Boolean(initialData)}
          icon={Package}
          showSourceHint={false}
          className="ui-select w-full ui-surface"
        />
          </div>

          <div>
          <VendorPicker
            db={db}
            setDb={setDb}
            currentCompany={currentCompany}
            value={formData.vendorId}
            icon={Truck}
            onChange={(vendorId) => setFormData((prev) => ({ ...prev, vendorId }))}
            disabled={Boolean(String(formData.originalBillId || '').trim()) && Boolean(String(formData.vendorId || '').trim())}
            disabledHint="Vendor comes from the original bill"
          />
        </div>

          <div>
          {onAccountMode && <div className="flex items-center justify-between mb-1"><label className="ui-label" htmlFor="return-original-bill-numbers">Related bill numbers (optional)</label><button type="button" onClick={() => toggleOnAccount(false)} className="text-xs underline ui-muted hover:ui-fg">Against a single bill instead</button></div>}

          {onAccountMode ? (
            <input id="return-original-bill-numbers" type="text" className="ui-input w-full" value={billNumbersText} onChange={(event) => updateBillNumbers(event.target.value)} placeholder="Type or paste bill numbers, separated by commas" autoComplete="off" />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
              <div className="min-w-0"><div className="flex items-center justify-between gap-2 mb-1"><label className="ui-label">Original Bill # *</label><button type="button" onClick={() => toggleOnAccount(true)} className="text-xs underline ui-muted hover:ui-fg whitespace-nowrap">Goods from several bills?</button></div><PopupSelect label={null} ariaLabel="Original bill" value={String(formData.originalBillId || '')} onChange={onSelectOriginalBill} options={companyBills.map((bill) => ({ value: String(bill.id), label: String(bill.number || '') }))} placeholder="Type or paste bill number" title="Original bill" icon={null} showValueSubtext={false} alwaysSearch compactOptions /></div>
              <div className="min-w-0"><label className="ui-label block mb-1" htmlFor="return-original-bill-date">Original Bill Date</label><div id="return-original-bill-date" className="ui-input ui-sunken flex items-center" aria-live="polite"><DocDate company={currentCompany} value={selectedOriginalBill?.date || ''} /></div></div>
            </div>
          )}
        </div>
        </div>

        <div
          className="lg:col-span-6 space-y-4 lg:ps-6"
          style={{ borderInlineStart: '1px solid rgb(var(--border))' }}
        >
          <div className="document-number-row">
            <div>
          <label className="ui-label" htmlFor="return-number">Debit Note Number</label>
          <div className="relative">
            <input
              id="return-number"
              type="text"
              value={debitNumberValue}
              onChange={(e) => {
                setNumberTouched(true);
                setFormData((p) => ({ ...p, number: e.target.value }));
              }}
              className={`ui-input ui-mono w-full pe-9 ${lockDebitNumber ? 'ui-sunken' : ''}`}
              disabled={lockDebitNumber}
              required
            />
            <button
              type="button"
              ref={numberingBtnRef}
              onClick={() => setNumberingOpen(true)}
              className="absolute end-1 top-1/2 -translate-y-1/2 ui-icon-btn !h-7 !w-7"
              aria-label="Return numbering settings"
              aria-haspopup="dialog"
              aria-expanded={numberingOpen}
      title="Transaction series"
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>
          </div>
          {numberingOpen ? (
            <DocNumberingPopover
              key={`debitNote-${debitNumbering?.seriesId || 'default'}`}
              anchorRef={numberingBtnRef}
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              voucherKey="debitNote"
      title="Return numbering"
              sampleLabel="Next return will be"
              manualLabel="Typed on each return"
              branchId={branchIdForNumbering}
              settings={debitNumbering}
              onSaved={(nextSettings) => setFormData((p) => ({ ...p, number: nextSettings.mode === 'manual' || nextSettings.enabled === false ? '' : formatVoucherNumberPreview(nextSettings) }))}
              onClose={() => setNumberingOpen(false)}
              onOpenFullSettings={() => {
                setNumberingOpen(false);
                goToReturnSettings();
              }}
            />
          ) : null}
        </div>

            <div>
          <label className="ui-label">Debit Note Date</label>
          <input
            type="date"
            value={formData.date}
            onChange={(e) => setFormData((p) => ({ ...p, date: e.target.value }))}
            className="ui-input w-full"
            required
          />
        </div>
          </div>

          <div className="document-number-row">
            <div>
              <label className="ui-label" htmlFor="return-ref-no">Ref No.</label>
              <input id="return-ref-no" type="text" value={formData.refNo} onChange={(e) => setFormData((p) => ({ ...p, refNo: e.target.value }))} className="ui-input w-full" placeholder="Optional" />
            </div>
            <div>
              <label className="ui-label" htmlFor="return-ref-date">Ref Date</label>
              <input id="return-ref-date" type="date" value={formData.refDate} onChange={(e) => setFormData((p) => ({ ...p, refDate: e.target.value }))} className="ui-input w-full" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="header" />
            <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="reference" />
          </div>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center gap-3">
          <span className="w-3 shrink-0" aria-hidden="true" />
          {returnCentres?.settings?.enabled && returnCentres.settings.headerAllocation && <div className="flex items-center gap-2"><label className="ui-label" htmlFor="debit-note-centre">Cost Centre</label><div className="w-52"><CentrePicker id="debit-note-centre" centres={returnCentres.centres || []} value={(formData.dimensions || []).find((group) => group.kind === 'COST_CENTRE')?.allocations?.[0]?.dimensionId || ''} onChange={(id) => setFormData((previous) => setDocumentCentre(previous, 'COST_CENTRE', id))} ariaLabel="Cost centre for all return lines" /></div></div>}
        </div>
        <JournalTabs actions={(showLines) => <DocumentLineImportControl items={itemsMaster} documentLabel="purchase return" pricingHint="the original bill's values, or item purchase pricing for on-account returns" prepareLines={(rows, replace) => prepareDocumentImport(rows, { items: itemsMaster, existing: formData.items, replace, dimensions: formData.dimensions || [], isIntra, source: onAccountMode ? null : selectedOriginalBill, requireSource: !onAccountMode, notes: (db.debitNotes || []).filter(note => Number(note.companyId) === Number(currentCompany.id)), linkKey: 'originalBillId', excludeNoteId: initialData?.id, getDefaults: item => ({ description: item.name, rate: item.purchasePrice, gstRate: item.gstRate, hsnSac: item.hsnSac }) })} onApply={lines => setFormData(previous => ({ ...previous, items: lines }))} onImported={showLines} />} journal={<InvoiceJournal
          rows={documentJournalRows("debitNote", computed, vendor?.name || vendor?.displayName, formData.dimensions)}
          title="Purchase Return Journal"
          number={debitNumberValue}
          date={formData.date}
          centres={returnCentres.centres}
          centreLabel="Cost Centre"
          company={currentCompany}
          accounts={db.chartOfAccounts}
        />}>

          <div className="border rounded-lg overflow-hidden">
            <table className="ui-table ui-grid-dense w-full ui-table-wide">
              <thead className="ui-sunken">
                <tr>
                  <th className="ui-th text-left w-[26%]">Item</th>
                  <th className="ui-th text-left w-[22%]">Description</th>
                  {returnCentres?.settings?.enabled && returnCentres.settings.lineAllocation && <th className="ui-th text-left w-[15%]">Cost Centre</th>}
                  <th className="ui-th ui-num w-[8%]">Qty</th>
                  <th className="ui-th text-left w-[7%]">Unit</th>
                  <th className="ui-th ui-num w-[12%]">Rate (₹)</th>
                  <th className="ui-th ui-num w-[8%]">Disc %</th>
                  <th className="ui-th ui-num w-[8%]">Tax %</th>
                  <th className="ui-th ui-num w-[13%]">Amount (₹)</th>
                  <th className="px-3 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody>
                {formData.items.map((item, idx) => (
                  <tr key={idx} className="border-t" data-line-row={idx}>
                    <td className="ui-col-meta px-3 py-2">
                      <ItemPicker
                        db={db}
                        warehouseId={formData.warehouseId}
                        setDb={setDb}
                        currentCompany={currentCompany}
                        value={item.itemId}
                        onChange={(itemId, picked) => updateItem(idx, 'itemId', itemId, picked)}
                        label={null}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) => updateItem(idx, 'description', e.target.value)}
                        className="ui-input w-full min-w-0 px-2 py-1"
                      />
                    </td>
                    {returnCentres?.settings?.enabled && returnCentres.settings.lineAllocation && <td className="px-2 py-1.5"><CentrePicker centres={returnCentres.centres || []} value={(item.dimensions || []).find((group) => group.kind === 'COST_CENTRE')?.allocations?.[0]?.dimensionId || ''} onChange={(id) => setFormData((previous) => setDocumentLineCentre(previous, 'COST_CENTRE', idx, id))} ariaLabel={`Cost centre for return line ${idx + 1}`} placeholder="Use header" emptyLabel="Use header / rule" /></td>}
                    <td className="px-3 py-2">
                      <input type="number" step={unitQuantityStep(itemQuantityPrecision(db, currentCompany.id, item))} value={item.quantity} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1 text-right" min="1" />
                    </td>
                    <td className="px-3 py-2">
                      <input type="text" value={item.unit || ''} onChange={(e) => updateItem(idx, 'unit', e.target.value)} className="ui-input w-full min-w-0 px-2 py-1" />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        value={item.rate}
                        onChange={(e) => updateItem(idx, 'rate', e.target.value)}
                        className="ui-input w-full min-w-0 px-2 py-1 text-right"
                        min="0"
                        step="0.01"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        value={item.discountPct ?? 0}
                        onChange={(e) => updateItem(idx, 'discountPct', e.target.value)}
                        className="ui-input w-full min-w-0 px-2 py-1 text-right"
                        min="0"
                        max="100"
                        step="0.01"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        disabled={Boolean(linkedBill) || !returnChargesGst}
                        value={returnLines[idx].gstRate ?? 0}
                        onChange={(e) => updateItem(idx, 'gstRate', e.target.value)}
                        className="ui-input w-full min-w-0 px-2 py-1 text-right"
                        min="0"
                        step="0.01"
                      />
                    </td>
                    <td className="ui-col-amount px-3 py-2 text-right">{formatMoney((computed.lines[idx]?.lineTotal ?? item.lineTotal) || 0, currentCompany)}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => removeItem(idx)}
                        disabled={formData.items.length === 1}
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

          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={addItem} className="ui-btn ui-btn-ghost ui-btn-sm">
              <Plus size={14} aria-hidden="true" /> Add Item
            </button>
            <span className="ui-subtle text-xs">or press Tab in the last field of the last row</span>
          </div>
        </JournalTabs>

        {/* The totals in the bill's place: right-aligned under the lines that
            produced them. */}
        <div className="mt-4 flex justify-end">
          <div className="w-80 space-y-2">
            <div className="flex justify-between">
              <span>Subtotal:</span>
              <span className="ui-money">{formatMoney(computed.subtotal, currentCompany)}</span>
            </div>
            {isIntra ? (
              <>
                <div className="flex justify-between">
                  <span>CGST:</span>
                  <span className="ui-money">{formatMoney(computed.cgstTotal, currentCompany)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST:</span>
                  <span className="ui-money">{formatMoney(computed.sgstTotal, currentCompany)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <span>IGST:</span>
                <span className="ui-money">{formatMoney(computed.igstTotal, currentCompany)}</span>
              </div>
            )}
            <div className="ui-total-row border-t pt-2">
              <span>Total:</span>
              <span className="ui-money">{formatMoney(computed.total, currentCompany)}</span>
            </div>
          </div>
        </div>
      </div>

      <div>
        <label className="ui-label" htmlFor="return-notes">Notes</label>
        <textarea
          id="return-notes"
          value={formData.notes || ''}
          onChange={(e) => setFormData((p) => ({ ...p, notes: e.target.value.slice(0, 500) }))}
          rows={3}
          maxLength={500}
          className="ui-input w-full"
          placeholder="Enter remarks, return reason, or any additional information…"
        />
        <div className="ui-caption mt-1 text-end">{String(formData.notes || '').length}/500</div>
      </div>

      {hasCustomFieldsAt(customFields, 'notes') ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <DocumentCustomFields fields={customFields} values={formData.customFields} onChange={setCustomField} where="notes" />
        </div>
      ) : null}

      <AmountInWordsBand words={amountInWordsInr(computed.total)} />

      <DocFormFootnote />

      <div className="ui-entry-summary">
        <span className="ui-t-label">Total</span>
        <span className="ui-money-lg">{formatMoney(computed.total, currentCompany)}</span>
        <span className="ui-caption">
          {formData.items.filter((l) => String(l.itemId || '').trim()).length} line(s)
          {computed.gstTotal > 0 ? ` · ${formatMoney(computed.gstTotal, currentCompany)} GST` : ''}
        </span>
      </div>
    </form>
  );
};

export const DebitNotesList = ({ db, setDb, openModal, currentCompany, onNewDebitNote, warehouses = [], defaultWarehouseId = '', onNavigate = null }) => {
  const { isEnabled: featureIsEnabled } = useFeatures();
  const importsOn = featureIsEnabled('imports');
  const warehouseById = React.useMemo(() => {
    const list = Array.isArray(warehouses) ? warehouses : [];
    return new Map(list.map((w) => [String(w?.id), w]));
  }, [warehouses]);

  const [previewNote, setPreviewNote] = useState(null);
  const [actionNote, setActionNote] = useState(null);
  const actionAnchorRef = useRef(null);
  const openNoteActions = (event, note) => dispatchRowAction(event, (row, rect) => {
    actionAnchorRef.current = contextMenuAnchor(row, rect);
    setActionNote(note);
  });

  /** Settle an on-account note against the vendor's open bills. */
  const openKnockOff = (note) => {
    if (typeof openModal !== 'function') return;
    openModal(
      <KnockOffForm
        note={note}
        documents={db.bills || []}
        notes={db.debitNotes || []}
        currentCompany={currentCompany}
        partyKey="vendorId"
        docLabel="bill"
        onCancel={() => openModal(null)}
        onConfirm={async (allocations) => {
          const today = new Date().toISOString().slice(0, 10);
          const stamped = allocations.map((a) => ({ ...a, date: today }));
          const next = [...(note.allocations || []), ...stamped];

          // The books already carry this note; what travels here is which
          // documents its value answers, so a second browser agrees.
          if (note.backendDocId && hasApiSession()) {
            try {
              await saveSettlementApi('debitNote', note.backendDocId, {
                settlementMode: 'ON_ACCOUNT',
                billIds: (note.billIds || []).map(String),
                allocations: next,
              });
            } catch (err) {
              notify.error(String(err?.message || 'Settlement not saved to the server.'));
              return;
            }
          }

          setDb((prev) => ({
            ...prev,
            debitNotes: (prev.debitNotes || []).map((x) =>
              String(x.id) === String(note.id) ? { ...x, allocations: next } : x
            ),
          }));
          openModal(null);
          const total = allocations.reduce((t, a) => t + Number(a.amount || 0), 0);
          notify.success(`${formatMoney(total, currentCompany)} knocked off against ${allocations.length} bill(s).`);
        }}
      />,
      { title: `Knock off ${note?.number || ''}`.trim(), maxWidthClass: 'max-w-3xl' }
    );
  };

  const dnFilters = useColumnFilters();
  const dnPeriod = usePeriodFilter();
  const dnSearch = useListSearch(
    db.debitNotes.filter((dn) => dn.companyId === currentCompany.id),
    ['number', 'vendorName', 'originalBillNumber', 'date'],
    'debitNotes'
  );

  // What is hiding rows right now. An empty list should not say "none yet" to
  // somebody who has simply filtered them all away.
  const dnFilterChips = React.useMemo(() => {
    const chips = [];
    if (String(dnSearch.query || '').trim()) {
      chips.push({ label: 'Search', value: String(dnSearch.query).trim(), onRemove: () => dnSearch.setQuery('') });
    }
    for (const [key, f] of Object.entries(dnFilters.filters || {})) {
      const shown = Array.isArray(f?.values) ? f.values.filter(Boolean).join(', ') : String(f?.value || '');
      chips.push({ label: key, value: shown || 'set', onRemove: () => dnFilters.clearColumn(key) });
    }
    return chips;
  }, [dnSearch, dnFilters]);
  const debitNotes = dnFilters.applyFilters(
    dnSearch.filtered
      .filter((r) => dnPeriod.inRange(r?.date))
      .slice()
      .sort((a, b) => {
        const da = String(a?.date || '');
        const dbb = String(b?.date || '');
        if (da !== dbb) return da < dbb ? 1 : -1;
        return Number(b?.id || 0) - Number(a?.id || 0);
      }),
    {
      number: (r) => r.number,
      original: (r) => r.originalBillNumber,
      vendor: (r) => r.vendorName,
      warehouse: (r) => warehouseById.get(String(r?.warehouseId || ''))?.name || r?.warehouseId || '',
      date: (r) => r.date,
      amount: (r) => r.total,
      status: (r) => r.status,
    }
  );

  /*
   * A debit note is money the vendor owes back. Like the sales side, the one
   * that matters is on account and unsettled: raised against no particular
   * bill and not yet knocked off anything.
   */
  const [dnStatus, setDnStatus] = useState('');
  const dnStatusOf = (dn) => {
    const st = String(dn?.status || 'Draft');
    if (st === 'Draft' || st === 'Cancelled') return st;
    if (isOnAccount(dn)) return noteBalance(dn).unsettled > 0.0001 ? 'On account' : 'Settled';
    return 'Open';
  };
  const DN_STATUS_TABS = [
    { value: '', label: 'All', tone: 'all' },
    { value: 'Draft', label: 'Draft', tone: 'draft' },
    { value: 'Open', label: 'Issued', tone: 'sent' },
    { value: 'On account', label: 'On account', tone: 'outstanding' },
    { value: 'Settled', label: 'Settled', tone: 'paid' },
  ];
  const dnShown = dnStatus ? debitNotes.filter((dn) => dnStatusOf(dn) === dnStatus) : debitNotes;

  const dnStatusCounts = useMemo(() => {
    const counts = { '': debitNotes.length };
    for (const dn of debitNotes) {
      const st = dnStatusOf(dn);
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [debitNotes]);

  const dnHeadline = useMemo(() => {
    let value = 0;
    let onAccount = 0;
    let drafted = 0;
    let againstBill = 0;
    for (const dn of debitNotes) {
      const amt = Number(dn.total || 0);
      value += amt;
      if (dnStatusOf(dn) === 'Draft') drafted += amt;
      else if (isOnAccount(dn)) onAccount += noteBalance(dn).unsettled;
      else againstBill += amt;
    }
    return { count: debitNotes.length, value, onAccount, drafted, againstBill };
  }, [debitNotes]);

  const dnExportColumns = [
    { key: 'number', label: 'Debit note #' },
    { key: 'originalBillNumber', label: 'Original bill' },
    { key: 'vendorName', label: 'Vendor' },
    { key: 'date', label: 'Date' },
    { key: 'total', label: 'Amount', value: (r) => Number(r.total || 0) },
    { key: 'status', label: 'Status', value: (r) => dnStatusOf(r) },
  ];

  const openNewDebitNote = (initialData = null) => {
    if (typeof onNewDebitNote === 'function') {
      onNewDebitNote(initialData);
      return;
    }
    openModal(
      <DebitNoteForm
        initialData={initialData}
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        warehouses={warehouses}
        defaultWarehouseId={defaultWarehouseId}
        onClose={() => openModal(null)}
      />
    );
  };

    const detailDocument = ((db.debitNotes || []).filter(row => String(row.companyId) === String(currentCompany.id))).find(row => String(row.id) === String((previewNote || {}).id));
  if (previewNote && detailDocument) return <TransactionDetailPage key={detailDocument.id} document={detailDocument} documentType="debitNote" db={db} setDb={setDb} currentCompany={currentCompany} onBack={() => setPreviewNote(null)} records={dnShown} onSelect={row => setPreviewNote(row)} onSettle={isOnAccount(detailDocument) ? () => openKnockOff(detailDocument) : undefined}/>;

  const approvalPicker = (
    <select className="ui-select ui-ctl-compact w-48" value={dnStatus} aria-label="Debit note status"
      onChange={event => setDnStatus(event.target.value)}>
      {DN_STATUS_TABS.map(tab => <option key={tab.value} value={tab.value}>{tab.label} ({dnStatusCounts[tab.value] || 0})</option>)}
      <ApprovalOptions />
    </select>
  );
  if (isApprovalFilter(dnStatus)) {
    return <DocumentApprovals type="DEBIT_NOTE" title="Purchase Returns" status={dnStatus} picker={approvalPicker}
      db={db} currentCompany={currentCompany} />;
  }

  return (
    <DocumentListShell
      entity="purchaseReturn"
      title="Purchase Returns"
      compact
      tight
      denseCards
      company={currentCompany}
      search={{
        before: approvalPicker,
        value: dnSearch.query,
        onChange: dnSearch.setQuery,
        placeholder: 'Search debit notes…',
        label: 'Search debit notes',
      }}
      moreItems={[
        exportMenuItem('Export debit notes'),
        ...(onNavigate && importsOn ? [{ key: 'dataImport', label: 'Import purchase returns', Icon: Upload }] : []),
      ]}
      onMoreSelect={(k) => {
        if (k === 'dataImport') {
          onNavigate?.('dataImport', 'DEBIT_NOTE');
          return;
        }
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Purchase returns',
          fileName: `DebitNotes_${currentCompany?.name || 'company'}`,
          label: 'debit note(s)',
          columns: dnExportColumns,
          rows: dnShown,
        });
      }}
      primary={
        <PermissionButton permission="PURCHASE::Debit Notes::CREATE" onClick={() => openNewDebitNote()} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New Debit Note
        </PermissionButton>
      }
      cards={[
        { label: 'Debit notes', value: dnHeadline.count, count: true, tone: 'draft', Icon: NotebookPen },
        { label: 'Returned', value: dnHeadline.value, tone: 'refund', Icon: FileText },
        { label: 'Against bills', value: dnHeadline.againstBill, tone: 'paid', Icon: CreditCard },
        { label: 'On account, unused', value: dnHeadline.onAccount, tone: 'outstanding', Icon: ClipboardList },
        { label: 'Still in draft', value: dnHeadline.drafted, tone: 'cancelled', Icon: Ban },
      ]}
      savedView={{ filters: dnFilters }}
      tabs={DN_STATUS_TABS}
      tabsLabel="Debit note status"
      statusValue={dnStatus}
      statusCounts={dnStatusCounts}
      onStatusChange={setDnStatus}
      tip={{
        storageKey: 'neev.tip.debitNotes',
        Icon: NotebookPen,
        text: 'A debit note on account is money the vendor owes you until it is knocked off a bill — the row says how much is left.',
      }}
    >
      <div className="overflow-x-auto ui-table-scroll purchase-return-table-scroll" data-fill-viewport>
        <table className="transaction-register ui-table ui-table-sticky purchase-return-table">
          <colgroup>{[17, 18, 23, 11, 10, 8, 13].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
          <thead className="ui-sunken border-b">
            <tr>
              <ColumnHeader label="Debit note #" col="number" state={dnFilters} />
              <ColumnHeader label="Original bill" col="original" state={dnFilters} />
              <ColumnHeader label="Vendor" col="vendor" state={dnFilters} />
              <ColumnHeader label="Date" col="date" state={dnFilters} />
              <ColumnHeader label="Amount" col="amount" state={dnFilters} className="ui-num" align="right" />
              <ColumnHeader label="Status" col="status" state={dnFilters} />
              <ColumnHeader label="Warehouse" col="warehouse" state={dnFilters} />
            </tr>
          </thead>
          <tbody className="ui-rows">
            {dnShown.length === 0 ? (
              <tr>
                <td colSpan="7">
                  {dnFilterChips.length === 0 && !dnStatus ? (
                    <EmptyState
                      icon={NotebookPen}
                      kind="new"
      title="No purchase returns yet"
                      description="A debit note is what the vendor owes you back — goods returned, an overcharge, a discount agreed after the bill."
                      routes={[
                        {
                          label: 'Return against a bill',
                          permission: 'PURCHASE::Debit Notes::CREATE',
                          description: 'Pick the bill, choose the lines going back.',
                          onSelect: () => openNewDebitNote(),
                        },
                        {
                          label: 'Debit on account',
                          permission: 'PURCHASE::Debit Notes::CREATE',
                          description: 'Record what they owe now, knock it off later.',
                          onSelect: () => openNewDebitNote({ settlementMode: 'ON_ACCOUNT' }),
                        },
                      ]}
                    />
                  ) : (
                    <EmptyState
                      icon={NotebookPen}
                      kind="filtered"
                      totalCount={(db.debitNotes || []).filter((d) => d.companyId === currentCompany.id).length}
                      filters={dnFilterChips}
                      onClearFilters={() => {
                        dnSearch.setQuery('');
                        dnFilters.clearAll();
                      }}
                    />
                  )}
                </td>
              </tr>
            ) : (
              dnShown.map((dn) => {
                const whId = String(dn?.warehouseId || '').trim();
                const wh = whId ? warehouseById.get(whId) : null;
                const whLabel = wh ? String(wh?.name || `Warehouse ${wh?.id}`) : whId ? `Warehouse ${whId}` : '-';
                return (
                  <tr key={dn.id} className="ui-hover-sunken cursor-pointer" tabIndex={0} onContextMenu={(event) => openNoteActions(event, dn)} onClick={(event) => { if (!event.target.closest('button, a, input, select')) setPreviewNote(dn); }} onKeyDown={(event) => { openNoteActions(event, dn); if (!event.defaultPrevented && event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); setPreviewNote(dn); } }}>
                    <td className="ui-col-id"><DocumentNumber value={dn.number} label="debit note" /></td>
                    <td className="ui-col-meta">
                      {dn.originalBillNumber || (
                        <span className="ui-muted">
                          {(dn.billIds || []).length ? `${(dn.billIds || []).length} bills · on account` : '—'}
                        </span>
                      )}
                    </td>
                    <td className="ui-col-entity">{dn.vendorName}</td>
                    <td className="ui-col-date"><DocDate company={currentCompany} value={dn.date} /></td>
                    <td className="ui-col-amount"><MoneyValue value={dn.total || 0} company={currentCompany} kind="refund" /></td>
                    <td>
                      <StatusPill status={dnStatusOf(dn)} />
                    </td>
                    <td className="ui-col-meta" title={whLabel}>{whLabel}</td>

                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <TableTotals
          count={dnShown.length}
          totalCount={(db.debitNotes || []).filter((d) => d.companyId === currentCompany.id).length}
          noun="debit notes"
          figures={[
            { label: 'Value', value: formatMoney(dnShown.reduce((t, d) => t + Number(d.total || 0), 0), currentCompany) },
          ]}
        />
      </div>

      {actionNote ? <Popover anchorRef={actionAnchorRef} onClose={() => setActionNote(null)} minWidth={176}>
        <div role="menu" aria-label={`Actions for ${actionNote.number}`} className="py-1">
          <button type="button" role="menuitem" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken" onClick={() => { setPreviewNote(actionNote); setActionNote(null); }}>View / Print</button>
          {isOnAccount(actionNote) && noteBalance(actionNote).unsettled > 0.0001 ? <button type="button" role="menuitem" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken" onClick={() => { openKnockOff(actionNote); setActionNote(null); }}>Knock off {formatMoney(noteBalance(actionNote).unsettled, currentCompany)}</button> : null}
        </div>
      </Popover> : null}

    </DocumentListShell>
  );
};
