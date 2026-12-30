import clorLogo from '../../../../../docs/brand/clor-logo.svg?url';
import { connected, claimStockNumbers } from '../../api/locationSeries';
import InvoiceJournal, { JournalTabs } from '../sales/InvoiceJournal';
import { rowActionProps } from '../../components/table/rowActionProps';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { confirmStockTransferReceipt, deleteStockDocOnServer } from './useStockSync';
import { syncFieldsOf } from './stockSync';
import { createPortal } from 'react-dom';
import InventoryVoucherPage from './InventoryVoucherPage';
import { renderToStaticMarkup } from 'react-dom/server';
import { postJournalToLedger } from '../../utils/journalSync';
import { blockIfClosed } from '../../utils/bookClose';
import { notify, confirmDialog } from '../../components/ui/notify';
import { Check, Download, Pencil, Plus, Trash2, Truck, X } from 'lucide-react';
import { EmptyState, StatusPill, TableTotals } from '../../components/ui/Primitives';
import DocumentListShell from '../../components/list/DocumentListShell';
import { usePermissions } from '../../permissions/usePermissions';
import { PermissionButton } from '../../permissions/ActionGuard';

import { computeInventorySummaryByItemId, isStockItem } from '../../utils/inventory';
import { isTracked, needsExpiry, batchesForItem } from '../../utils/batches';
import { bumpCompanyNextNumber, getDocSettings, nextFreeVoucherNumber } from '../../utils/docSettings';
import ItemPicker from '../../components/pickers/ItemPicker';
import { usePeriodFilter } from '../../components/ListControls';
import { useColumnFilters, ColumnHeader } from '../../components/ColumnFilters';
import { latestPurchaseRate } from '../../utils/pricing';
import { formatMoney, formatNumber } from '../../utils/money';
import { formatDateIn } from '../../utils/dates';
import { DocDate } from '../../components/docs';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import { DocFormActions } from '../../components/DocumentForm';
import DocNumberField from '../../components/DocNumberField';
import VoucherSeriesSelect from '../../components/VoucherSeriesSelect';
import InvoiceTemplateDesigner from '../settings/InvoiceTemplateDesigner';

const safeArray = (v) => (Array.isArray(v) ? v : []);

const makeId = () => {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const normalizeId = (v) => String(v ?? '').trim();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const locationAddress = row => [row?.addressLine1, row?.addressLine2, row?.city, row?.state, row?.country].filter(Boolean).join(', ');
const addressLines = row => [
  [row?.addressLine1, row?.addressLine2].filter(Boolean).join(', '),
  [row?.city, row?.state, row?.postalCode || row?.pincode].filter(Boolean).join(', '),
  row?.country,
].filter(Boolean).slice(0, 3);

const getBranchLabel = (b) => {
  if (!b) return '';
  const code = String(b.branchCode || b.code || '').trim();
  const name = String(b.branchName || b.name || '').trim();
  if (code && name) return `${code} - ${name}`;
  return name || code || `Location ${String(b.id)}`;
};

const getWarehouseLabel = (w) => {
  if (!w) return '';
  const name = String(w.name || '').trim();
  return name || `Warehouse ${String(w.id)}`;
};

/**
 * A transfer moves in two steps and each step belongs to one side of it.
 *
 *   Draft            the sender is still writing it
 *   Transferred Out  the sender submitted it — stock has left the source and
 *                    the receiver sees it as Pending Approval
 *   Transfer In      the receiver counted the goods and accepted them, so the
 *                    stock lands (Short Received when the count disagrees)
 *
 * Older transfers were saved with the names on the right, so read them through
 * `canonicalStatus` and write only the names on the left.
 */
export const TRANSFER_STATUS = {
  DRAFT: 'Draft',
  OUT: 'Transferred Out',
  IN: 'Transfer In',
  SHORT: 'Short Received',
  CLOSED: 'Closed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

const LEGACY_STATUS = {
  // Submitted never moved any stock, so it is really still a draft.
  Submitted: TRANSFER_STATUS.DRAFT,
  'In Transit': TRANSFER_STATUS.OUT,
  Received: TRANSFER_STATUS.IN,
  Approved: TRANSFER_STATUS.IN,
};

export const canonicalStatus = (transferOrStatus) => {
  const raw =
    typeof transferOrStatus === 'string' ? transferOrStatus : String(transferOrStatus?.status || '');
  const s = raw.trim();
  if (!s) return TRANSFER_STATUS.DRAFT;
  return LEGACY_STATUS[s] || s;
};

/** What the transfer is called from where the user is standing. */
export const statusForViewer = (transfer) => {
  const s = canonicalStatus(transfer);
  if (s === TRANSFER_STATUS.OUT) return 'In Transit';
  return s;
};


/**
 * Movement wording: a transfer is one document seen from two ends. The sending
 * warehouse does a Transfer Out; the receiving one a Transfer In.
 */
export const movementLabel = (mode, direction) =>
  direction === 'in'
    ? `Transfer In (${mode === 'branch' ? 'Location' : 'Warehouse'} movement)`
    : `Transfer Out (${mode === 'branch' ? 'Location' : 'Warehouse'} movement)`;

/** Lines whose received quantity differs from what was sent. */
export const mismatchLines = (transfer) =>
  safeArray(transfer?.lines)
    .map((l) => ({
      itemId: normalizeId(l?.itemId),
      sent: toNum(l?.qty || 0),
      received: l?.receivedQty === undefined || l?.receivedQty === null ? toNum(l?.qty || 0) : toNum(l.receivedQty),
    }))
    .filter((l) => Math.abs(l.sent - l.received) > 0.0001);

export const StockTransferEditor = ({
  db,
  inventoryDb = db,
  setDb,
  currentCompany,
  branches,
  warehouses,
  // A user may only raise documents for the branches/warehouses assigned to
  // them, but a Transfer Out has to be able to name any destination in the
  // company — that is the whole point of sending stock elsewhere. Sources come
  // from `branches`/`warehouses` (already restricted upstream); destinations
  // come from these full lists.
  allBranches,
  allWarehouses,
  // The header's warehouse selector is the live source of truth. Reading it
  // from localStorage once at mount left the form showing whatever was active
  // when it opened, so switching the header afterwards silently disagreed with
  // the "From" line — and the transfer would have moved stock out of the wrong
  // place.
  activeWarehouseId = '',
  initial,
  mode = 'warehouse',
  onBack,
  onCreateOut,
  actor,
}) => {
  const isEdit = Boolean(initial);
  const [transferMode] = useState(() => {
    if (initial) return normalizeId(initial.sourceBranchId) !== normalizeId(initial.targetBranchId) ? 'branch' : 'warehouse';
    return mode === 'branch' ? 'branch' : 'warehouse';
  });
  const voucherKey = transferMode === 'branch' ? 'branchTransfer' : 'warehouseTransfer';

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState(() => {
    const today = new Date().toISOString().slice(0, 10);
    const activeBranchId = normalizeId(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '');
    const base = {
      id: makeId(),
      companyId: currentCompany?.id,
      number: '',
      date: today,
      refNo: '',
      refDate: '',
      status: 'Draft',
      sourceBranchId: activeBranchId,
      sourceWarehouseId: normalizeId(localStorage.getItem('activeWarehouseId') || ''),
      targetBranchId: transferMode === 'warehouse' ? activeBranchId : '',
      targetWarehouseId: '',
      reason: '',
      lines: [{ itemId: '', description: '', qty: 1, batchId: '', batchNo: '', expiryDate: '' }],
    };

    if (!initial) return base;

    return {
      ...base,
      ...initial,
      id: normalizeId(initial.id) || base.id,
      companyId: initial.companyId ?? base.companyId,
      number: String(initial.number || '').trim(),
      date: String(initial.date || '').trim() || base.date,
      status: String(initial.status || '').trim() || 'Draft',
      sourceBranchId: normalizeId(initial.sourceBranchId),
      sourceWarehouseId: normalizeId(initial.sourceWarehouseId),
      targetBranchId: normalizeId(initial.targetBranchId),
      targetWarehouseId: normalizeId(initial.targetWarehouseId),
      reason: String(initial.reason || '').trim(),
      lines: safeArray(initial.lines).length
        ? safeArray(initial.lines).map((l) => ({
            itemId: normalizeId(l?.itemId),
            description: String(l?.description || '').trim(),
            qty: toNum(l?.qty || 0) || 0,
            rate: toNum(l?.rate || 0),
            gstRate: toNum(l?.gstRate || 0),
            rateSource: l?.rateSource || '',
            batchId: normalizeId(l?.batchId),
            batchNo: String(l?.batchNo || ''),
            expiryDate: String(l?.expiryDate || ''),
          }))
        : base.lines,
    };
  });

  const items = useMemo(() => {
    const companyId = currentCompany?.id;
    return safeArray(db?.items)
      .filter((it) => Number(it?.companyId) === Number(companyId))
      .filter((it) => isStockItem(it))
      .slice()
      .sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [db?.items, currentCompany?.id]);

  const branchById = useMemo(() => new Map([...safeArray(branches), ...safeArray(allBranches)].map((b) => [normalizeId(b?.id), b])), [branches, allBranches]);
  const warehouseById = useMemo(() => new Map([...safeArray(warehouses), ...safeArray(allWarehouses)].map((w) => [normalizeId(w?.id), w])), [warehouses, allWarehouses]);

  const itemById = useMemo(() => {
    const map = new Map();
    for (const it of safeArray(items)) {
      map.set(normalizeId(it?.id), it);
    }
    return map;
  }, [items]);

  const destinationBranchOptions = useMemo(() => {
    const list = safeArray(allBranches).length ? safeArray(allBranches) : safeArray(branches);
    return list
      .slice()
      .sort((a, b) => getBranchLabel(a).localeCompare(getBranchLabel(b)))
      .map((b) => ({ value: normalizeId(b?.id), label: getBranchLabel(b) || `Location ${normalizeId(b?.id)}`, service: b?.branchType === 'SERVICE' }));
  }, [allBranches, branches]);

  const destinationWarehouseOptionsForBranch = useMemo(() => {
    const list = safeArray(allWarehouses).length ? safeArray(allWarehouses) : safeArray(warehouses);
    const map = new Map();
    for (const w of list) {
      const bid = normalizeId(w?.branchId);
      if (!bid) continue;
      const cur = map.get(bid) || [];
      cur.push({ value: normalizeId(w?.id), label: getWarehouseLabel(w), branchId: bid });
      map.set(bid, cur.sort((a, b) => a.label.localeCompare(b.label)));
    }
    return map;
  }, [allWarehouses, warehouses]);

  const targetBranchWarehouseOptions = useMemo(() => {
    const bid = normalizeId(transferMode === 'warehouse' ? form.sourceBranchId : form.targetBranchId);
    if (!bid) return [];
    return destinationWarehouseOptionsForBranch.get(bid) || [];
  }, [form.sourceBranchId, form.targetBranchId, transferMode, destinationWarehouseOptionsForBranch]);
  const selectedDestinationBranchId = normalizeId(transferMode === 'warehouse' ? form.sourceBranchId : form.targetBranchId);
  const targetIsService = branchById.get(selectedDestinationBranchId)?.branchType === 'SERVICE';
  const destinationIssue = targetIsService ? 'Service locations cannot receive stock. Choose a Trading or Both location.'
    : selectedDestinationBranchId && !targetBranchWarehouseOptions.length ? 'This location has no warehouse. Add one in Settings → Warehouses before transferring stock.' : '';

  /**
   * The warehouses the stock can leave from.
   *
   * A branch transfer takes its source warehouse from the header selector,
   * but older sessions may not yet have a warehouse setting, and then there
   * was no source at all: the form still read "From (active branch) Head
   * Office", offered no way to name a warehouse, and then refused to save with
   * "From Warehouse is required". The field it asked for now exists.
   */
  const sourceWarehouseOptions = useMemo(() => {
    const bid = normalizeId(form.sourceBranchId);
    if (!bid) return [];
    return safeArray(warehouses).filter((warehouse) => normalizeId(warehouse?.branchId) === bid).map((warehouse) => ({ value: normalizeId(warehouse.id), label: getWarehouseLabel(warehouse) }));
  }, [form.sourceBranchId, warehouses]);

  useEffect(() => {
    // Derive branchIds from selected warehouses
    const sw = warehouseById.get(normalizeId(form.sourceWarehouseId)) || null;
    const tw = warehouseById.get(normalizeId(form.targetWarehouseId)) || null;

    const nextSourceBranchId = sw ? normalizeId(sw.branchId) : '';
    const nextTargetBranchId = tw ? normalizeId(tw.branchId) : '';

    setForm((p) => {
      const patch = {};
      if (nextSourceBranchId && normalizeId(p.sourceBranchId) !== nextSourceBranchId) patch.sourceBranchId = nextSourceBranchId;
      if (nextTargetBranchId && normalizeId(p.targetBranchId) !== nextTargetBranchId) patch.targetBranchId = nextTargetBranchId;
      return Object.keys(patch).length ? { ...p, ...patch } : p;
    });
  }, [form.sourceWarehouseId, form.targetWarehouseId, warehouseById]);

  useEffect(() => {
    if (transferMode !== 'warehouse') return;
    setForm((p) => {
      const sb = normalizeId(p.sourceBranchId);
      const tb = normalizeId(p.targetBranchId);
      if (sb && sb !== tb) {
        return { ...p, targetBranchId: sb, targetWarehouseId: '' };
      }
      if (!sb && tb) {
        return { ...p, targetBranchId: '' };
      }
      return p;
    });
  }, [transferMode, form.sourceBranchId]);

  const updateLine = (idx, patch, pickedItem = null) => {
    setForm((prev) => {
      const nextLines = safeArray(prev.lines).map((l, i) => {
        if (i !== idx) return l;

        const next = { ...l, ...patch };
        if (Object.prototype.hasOwnProperty.call(patch || {}, 'itemId')) {
          const itemId = normalizeId(patch?.itemId);
          const master = pickedItem || (itemId ? itemById.get(itemId) : null);
          if (master) {
            if (!String(next.description || '').trim()) {
              next.description = String(master?.name || '').trim();
            }
            /**
             * An inter-state movement has to be valued, and the honest figure
             * is what the business last paid for the item — the item master
             * only when it has never been bought. Carried on the line so the
             * document keeps the number it was raised with.
             */
            const priced = latestPurchaseRate({ db, companyId: currentCompany?.id, itemId, item: master });
            next.rate = priced.rate;
            next.rateSource = priced.source;
            next.gstRate = toNum(master?.gstRate ?? 0);
          } else if (!itemId) {
            next.description = '';
            next.rate = '';
            next.rateSource = '';
            next.gstRate = 0;
          }
          // A batch belongs to one item — changing the item invalidates it.
          next.batchId = '';
          next.batchNo = '';
          next.expiryDate = '';
        }

        return next;
      });

      return { ...prev, lines: nextLines };
    });
  };

  const addLine = () => {
    setForm((prev) => ({
      ...prev,
      lines: [...safeArray(prev.lines), { itemId: '', description: '', qty: 1, batchId: '', batchNo: '', expiryDate: '' }],
    }));
  };

  const removeLine = (idx) => {
    setForm((prev) => ({ ...prev, lines: safeArray(prev.lines).filter((_, i) => i !== idx) }));
  };

  const validate = () => {
    const date = String(form.date || '').trim();
    const sourceWarehouseId = normalizeId(form.sourceWarehouseId);
    const targetWarehouseId = normalizeId(form.targetWarehouseId);
    const sourceBranchIdFromForm = normalizeId(form.sourceBranchId);
    const targetBranchIdFromForm = normalizeId(transferMode === 'warehouse' ? form.sourceBranchId : form.targetBranchId);

    if (!date) return 'Date is required';

    if (transferMode === 'warehouse' && !sourceBranchIdFromForm) return 'Location is required';
    if (transferMode === 'branch' && !sourceBranchIdFromForm) return 'From Location is required';
    if (transferMode === 'branch' && !targetBranchIdFromForm) return 'To Location is required';
    if (transferMode === 'branch' && sourceBranchIdFromForm && targetBranchIdFromForm && sourceBranchIdFromForm === targetBranchIdFromForm) {
      return 'From Location and To Location cannot be the same';
    }

    if (!sourceWarehouseId) return 'From Warehouse is required';
    if (destinationIssue) return destinationIssue;
    if (!targetWarehouseId) return 'To Warehouse is required';
    if (sourceWarehouseId === targetWarehouseId) {
      return 'From and To warehouse cannot be the same';
    }

    const sw = warehouseById.get(sourceWarehouseId) || null;
    const tw = warehouseById.get(targetWarehouseId) || null;
    const sourceBranchId = sw ? normalizeId(sw.branchId) : '';
    const targetBranchId = tw ? normalizeId(tw.branchId) : '';
    const isBranchTransfer = sourceBranchId && targetBranchId && sourceBranchId !== targetBranchId;

    if (transferMode === 'warehouse' && sourceBranchId && targetBranchId && isBranchTransfer) {
      return 'Warehouse transfer must be within the same location';
    }

    if (transferMode === 'branch' && sourceBranchId && targetBranchId && !isBranchTransfer) {
      return 'Location transfer must be between different locations';
    }

    // Ensure selected warehouses belong to selected branches (branch-first)
    if (sourceBranchIdFromForm && sourceBranchId && sourceBranchIdFromForm !== sourceBranchId) {
      return 'From Warehouse does not belong to the selected From Location';
    }

    if (targetBranchIdFromForm && targetBranchId && targetBranchIdFromForm !== targetBranchId) {
      return 'Receiver Warehouse does not belong to the selected To Location';
    }

    const lines = safeArray(form.lines)
      .map((l) => ({ itemId: normalizeId(l?.itemId), qty: toNum(l?.qty || 0) }))
      .filter((l) => l.itemId);

    if (lines.length === 0) return 'At least 1 item line is required';

    for (const l of lines) {
      if (l.qty <= 0) return 'Qty must be greater than 0';
      const item = safeArray(items).find((it) => normalizeId(it?.id) === l.itemId) || null;
      if (!item) return 'Invalid item in lines';
      if (!isStockItem(item)) return 'Only stock items can be transferred';

      if (valuedTransfer) {
        const raw = safeArray(form.lines).find((line) => normalizeId(line?.itemId) === l.itemId);
        if (toNum(raw?.rate) < 0) return 'Rate cannot be negative';
        if (toNum(raw?.gstRate) < 0 || toNum(raw?.gstRate) > 100) return 'GST rate must be between 0 and 100';
      }

      // A batch-tracked item cannot move without saying which batch moves.
      if (isTracked(item)) {
        const raw = safeArray(form.lines).find((x) => normalizeId(x?.itemId) === l.itemId && toNum(x?.qty) === l.qty);
        const batchId = normalizeId(raw?.batchId);
        if (!batchId) return `Pick the batch of ${item.name} being transferred`;
        const batch = batchesForItem(db, currentCompany?.id, l.itemId, { includeEmpty: true }).find(
          (b) => normalizeId(b.id) === batchId
        );
        if (!batch) return `That batch of ${item.name} no longer exists`;
        if (toNum(batch.remaining) + 0.0001 < l.qty) {
          return `Batch ${batch.batchNo} of ${item.name} has only ${batch.remaining} left`;
        }
        if (needsExpiry(item) && !String(batch.expiryDate || '').trim()) {
          return `Batch ${batch.batchNo} of ${item.name} has no expiry date recorded`;
        }
      }
    }

    return '';
  };

  const onSubmit = async (e, intent = 'out') => {
    e?.preventDefault();
    setError('');
    const closed = blockIfClosed(db, currentCompany.id, form.date, 'This stock transfer');
    if (closed) { setError(closed); return; }
    const priorClosed = isEdit ? blockIfClosed(db, currentCompany.id, initial?.date, 'This stock transfer') : null;
    if (priorClosed) { setError(priorClosed); return; }

    const msg = validate();
    if (msg) {
      setError(msg);
      return;
    }
    if (intent === 'out') {
      const summary = computeInventorySummaryByItemId({
        db: inventoryDb, companyId: currentCompany?.id, fromDate: '', toDate: form.date,
        warehouseId: normalizeId(form.sourceWarehouseId),
      });
      const requiredByItem = new Map();
      for (const line of safeArray(form.lines)) {
        const itemId = normalizeId(line?.itemId);
        if (itemId) requiredByItem.set(itemId, toNum(requiredByItem.get(itemId)) + toNum(line.qty));
      }
      for (const [itemId, quantity] of requiredByItem) {
        const available = toNum(summary.get(itemId)?.closingQty ?? 0);
        if (available + 0.0001 < quantity) {
          const itemName = items.find((item) => normalizeId(item?.id) === itemId)?.name || `Item ${itemId}`;
          const warehouseName = warehouseById.get(normalizeId(form.sourceWarehouseId))?.name || 'the source warehouse';
          setError(`Not enough ${itemName} in ${warehouseName}. Available: ${available}; required: ${quantity}.`);
          return;
        }
      }
    }

    setSaving(true);
    try {
      const cleanLines = safeArray(form.lines)
        .map((l) => ({
          itemId: normalizeId(l?.itemId),
          description: String(l?.description || '').trim(),
          qty: toNum(l?.qty || 0),
          rate: valuedTransfer ? toNum(l?.rate || 0) : 0,
          gstRate: interState ? toNum(l?.gstRate || 0) : 0,
          taxable: valuedTransfer ? lineTaxable(l) : 0,
          igst: interState ? lineIgst(l) : 0,
          amount: valuedTransfer ? round2(lineTaxable(l) + lineIgst(l)) : 0,
          rateSource: String(l?.rateSource || ''),
          // Batch-tracked lines carry which lot is moving; the rest stay empty.
          batchId: normalizeId(l?.batchId),
          batchNo: String(l?.batchNo || '').trim(),
          expiryDate: String(l?.expiryDate || '').trim(),
        }))
        .filter((l) => l.itemId && l.qty > 0);

      const next = {
        ...form,
        id: normalizeId(form.id) || makeId(),
        companyId: currentCompany?.id,
        number: String(form.number || '').trim(),
        date: String(form.date || '').trim(),
        status: String(form.status || 'Draft').trim() || 'Draft',
        transferType: transferMode,
        isInterState: interState,
        taxableTotal: valuedTransfer ? transferTotals.taxable : 0,
        igstTotal: interState ? transferTotals.igst : 0,
        total: valuedTransfer ? transferTotals.total : 0,
        sourceBranchId: normalizeId(form.sourceBranchId),
        sourceWarehouseId: normalizeId(form.sourceWarehouseId),
        targetBranchId: normalizeId(form.targetBranchId),
        targetWarehouseId: normalizeId(form.targetWarehouseId),
        reason: String(form.reason || '').trim(),
        lines: cleanLines,
        createdById: initial?.createdById || actor?.id || '',
        createdByName: initial?.createdByName || actor?.name || '',
        createdAt: initial?.createdAt || new Date().toISOString(),
      };

      let transferNumber = String(next.number || '').trim();
      if (isTransferAuto) {
        if (lockTransferNumberOnCreate) transferNumber = String(generatedTransferNumber || '').trim();
        else if (!transferNumber) transferNumber = String(generatedTransferNumber || '').trim();
      }

      if (!transferNumber) {
        setError('Transfer number is required');
        return;
      }

      const existingSameNo = safeArray(db?.stockTransfers)
        .filter((t) => Number(t?.companyId) === Number(currentCompany?.id))
        .some((t) => normalizeId(t?.id) !== normalizeId(next.id) && String(t?.number || '').trim() === transferNumber);
      if (existingSameNo) {
        setError('Transfer number already exists. Please change the number or update numbering settings.');
        return;
      }

      if (!isEdit && connected()) {
        [transferNumber] = await claimStockNumbers(voucherKey, next.sourceBranchId, next.date, transferNumbering,
          crypto.randomUUID(), takenTransferNumbers, 1, transferNumber === generatedTransferNumber ? undefined : transferNumber);
      }
      next.number = transferNumber;

      // Helpful denormalized labels for snapshots
      const sb = branchById.get(next.sourceBranchId) || null;
      const tb = branchById.get(next.targetBranchId) || null;
      const sw = warehouseById.get(next.sourceWarehouseId) || null;
      const tw = warehouseById.get(next.targetWarehouseId) || null;
      next.sourceBranchName = getBranchLabel(sb) || null;
      next.targetBranchName = getBranchLabel(tb) || null;
      next.sourceWarehouseName = getWarehouseLabel(sw) || null;
      next.targetWarehouseName = getWarehouseLabel(tw) || null;
      next.billToAddress = locationAddress(tb);
      next.shipToAddress = locationAddress(tw);
      next.fromBranchAddress = locationAddress(sb);
      next.fromWarehouseAddress = locationAddress(sw);

      setDb((prev) => {
        const list = safeArray(prev?.stockTransfers);
        const exists = list.some((t) => normalizeId(t?.id) === normalizeId(next.id));
        const nextList = exists ? list.map((t) => (normalizeId(t?.id) === normalizeId(next.id) ? { ...next, ...syncFieldsOf(t) } : t)) : [...list, next];
        const companies = bumpCompanyNextNumber({
          db: prev,
          companyId: currentCompany?.id,
          voucherKey,
          usedNumber: next.number,
          branchId: normalizeId(next.sourceBranchId) || null,
        });
        return { ...prev, stockTransfers: nextList, companies };
      });

      if (intent === 'out') onCreateOut?.(next);
      onBack?.();
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setSaving(false);
    }
  };

  const readOnly = canonicalStatus(form.status) !== TRANSFER_STATUS.DRAFT;

  // One warehouse in the branch is not a choice worth making anybody make.
  // Declared after readOnly on purpose: it reads it.
  useEffect(() => {
    if (readOnly || isEdit) return;
    if (normalizeId(form.sourceWarehouseId)) return;
    if (sourceWarehouseOptions.length !== 1) return;
    const only = normalizeId(sourceWarehouseOptions[0]?.value);
    if (only) setForm((p) => ({ ...p, sourceWarehouseId: only }));
  }, [readOnly, isEdit, form.sourceWarehouseId, sourceWarehouseOptions]);

  const numberingBranchId = normalizeId(form.sourceBranchId) || null;
  const transferDocSettings = getDocSettings(db, currentCompany, { branchId: numberingBranchId });
  const transferNumbering = transferDocSettings?.numbering?.[voucherKey];
  const isTransferAuto = String(transferNumbering?.mode || '').toLowerCase() === 'auto';
  const lockTransferNumberOnCreate = !isEdit && isTransferAuto && !transferNumbering?.allowManualOverride;
  const takenTransferNumbers = safeArray(db?.stockTransfers)
    .filter((t) => String(t?.companyId) === String(currentCompany?.id))
    .map((t) => String(t?.number || '').trim());
  const generatedTransferNumber = !isEdit
    ? nextFreeVoucherNumber({ db, company: currentCompany, voucherKey, branchId: numberingBranchId, takenNumbers: takenTransferNumbers })
    : '';
  const previousGeneratedNumber = useRef('');
  useEffect(() => {
    if (isEdit || !isTransferAuto || !generatedTransferNumber) return;
    setForm((p) => {
      const current = String(p.number || '').trim();
      if (current && current !== previousGeneratedNumber.current) return p;
      return current === generatedTransferNumber ? p : { ...p, number: generatedTransferNumber };
    });
    previousGeneratedNumber.current = generatedTransferNumber;
  }, [isEdit, isTransferAuto, generatedTransferNumber]);

  // Follow a change in the app header while leaving a deliberate form selection alone.
  const lastHeaderWarehouseId = useRef(null);
  useEffect(() => {
    const wantsWarehouse = normalizeId(activeWarehouseId);
    if (isEdit || readOnly || !wantsWarehouse || lastHeaderWarehouseId.current === wantsWarehouse) return;
    lastHeaderWarehouseId.current = wantsWarehouse;
    const headerWarehouse = warehouseById.get(wantsWarehouse);
    if (!headerWarehouse) return;
    const nextSourceBranch = normalizeId(headerWarehouse.branchId);
    setForm((p) => ({
      ...p,
      sourceWarehouseId: wantsWarehouse,
      sourceBranchId: nextSourceBranch || p.sourceBranchId,
      targetWarehouseId: normalizeId(p.targetWarehouseId) === wantsWarehouse ? '' : p.targetWarehouseId,
      targetBranchId: transferMode === 'warehouse' ? nextSourceBranch : p.targetBranchId,
    }));
  }, [activeWarehouseId, isEdit, readOnly, transferMode, warehouseById]);

  const selectedSourceWarehouse = warehouseById.get(normalizeId(form.sourceWarehouseId)) || null;
  const selectedTargetWarehouse = warehouseById.get(normalizeId(form.targetWarehouseId)) || null;

  const selectedSourceBranch = branchById.get(normalizeId(form.sourceBranchId)) || null;
  const selectedTargetBranch = branchById.get(normalizeId(form.targetBranchId)) || null;

  const sourceState = String(selectedSourceWarehouse?.state || selectedSourceBranch?.state || selectedSourceBranch?.address?.state || '').trim();
  const targetState = String(selectedTargetWarehouse?.state || selectedTargetBranch?.state || selectedTargetBranch?.address?.state || '').trim();
  const sameState = Boolean(sourceState && targetState && sourceState.toLowerCase() === targetState.toLowerCase());

  /**
   * Stock crossing a state line is a supply.
   *
   * Within one state a transfer is a movement and carries no tax. Between two
   * states the registrations differ, so it is billed and IGST applies — the
   * form said "no GST is applied in transfer entry" in both cases, which was
   * true of the software and not of the movement.
   */
  const valuedTransfer = transferMode === 'branch';
  const interState = Boolean(valuedTransfer && sourceState && targetState && !sameState);

  const lineTaxable = (l) => round2(toNum(l?.qty || 0) * toNum(l?.rate || 0));
  const lineIgst = (l) => (interState ? round2((lineTaxable(l) * toNum(l?.gstRate || 0)) / 100) : 0);

  const transferTotals = useMemo(() => {
    const lines = safeArray(form.lines);
    const taxable = round2(lines.reduce((sum, l) => sum + lineTaxable(l), 0));
    const igst = round2(lines.reduce((sum, l) => sum + lineIgst(l), 0));
    return { taxable, igst, total: round2(taxable + igst) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.lines, interState]);

  const transferChart = safeArray(db?.chartOfAccounts).filter((account) => account.companyId === currentCompany?.id);
  const inputIgst = transferChart.find((account) => /input\s*igst/i.test(account.name || ''));
  const outputIgst = transferChart.find((account) => /output\s*igst/i.test(account.name || ''));
  const igstPaise = Math.round(transferTotals.igst * 100);
  const transferJournal = interState && igstPaise > 0 && inputIgst && outputIgst ? [
    { ledger: inputIgst.name, debit: igstPaise, description: 'Transfer IGST on receipt' },
    { ledger: outputIgst.name, credit: igstPaise, description: 'Transfer IGST on receipt' },
  ] : [];
  const journalMessage = !interState ? 'This stock movement has no IGST journal.'
    : !igstPaise ? 'Enter transfer lines with IGST to preview the journal.'
    : 'The chart needs Input IGST and Output IGST ledgers to post this journal.';

  const locationTransfer = transferMode === 'branch';
  const documentName = `${isEdit ? 'Edit' : 'New'} ${transferMode === 'branch' ? 'Location Transfer' : 'Warehouse Transfer'}`;

  return (
    <form onSubmit={onSubmit} className="stock-transfer-form space-y-3 ui-creation-form invoice-editor transfer-editor">
      {/* The bar every document form carries. The name was printed twice —
          once by the screen above the card and again inside it — and the two
          ways out sat at opposite ends of a long form. */}
      <DocFormActions
        attachmentTarget={{ entityType: voucherKey, entityId: initial?.id, branchId: initial?.sourceBranchId || numberingBranchId }}
        title={documentName}
        titleAddon={<div className="stock-transfer-header-controls">
          {!isEdit && !readOnly ? <VoucherSeriesSelect db={db} setDb={setDb} currentCompany={currentCompany} voucherKey={voucherKey} branchId={numberingBranchId} onNumberChange={(number) => setForm((old) => ({ ...old, number }))} /> : null}
          {isEdit ? <StatusPill status={canonicalStatus(form.status)} /> : null}
        </div>}
        subtitle={isEdit ? String(form.number || '').trim() : ''}
        onBack={() => onBack?.()}
        sticky
        ownCard
        secondaryLabel="Save Draft"
        onSecondary={() => onSubmit(null, 'draft')}
        primaryLabel={saving ? 'Saving…' : isEdit ? 'Transfer Out' : 'Create Transfer'}
        disabled={saving || readOnly}
      />

      <section className="stock-transfer-details-panel ui-doc-section invoice-head">
        <div className="stock-transfer-locations">
          <div>
            <label className="ui-label" htmlFor="transfer-source-location">Source location *</label>
            <select id="transfer-source-location"
              className="ui-select w-full"
              value={normalizeId(form.sourceBranchId)}
              onChange={(e) => {
                const nextBranchId = normalizeId(e.target.value);
                setForm((p) => ({ ...p, sourceBranchId: nextBranchId, sourceWarehouseId: '', targetWarehouseId: '', targetBranchId: transferMode === 'warehouse' ? nextBranchId : normalizeId(p.targetBranchId) === nextBranchId ? '' : p.targetBranchId }));
              }}
              required
              disabled={readOnly}
            >
              <option value="">Select location</option>
              {safeArray(branches).map((branch) => <option key={branch.id} value={normalizeId(branch.id)}>{getBranchLabel(branch)}</option>)}
            </select>
          </div>
          <div>
            <label className="ui-label" htmlFor="transfer-source-warehouse">Source warehouse *</label>
            <select id="transfer-source-warehouse"
              value={normalizeId(form.sourceWarehouseId)}
              onChange={(e) => {
                const nextId = normalizeId(e.target.value);
                setForm((p) => ({ ...p, sourceWarehouseId: nextId, targetWarehouseId: normalizeId(p.targetWarehouseId) === nextId ? '' : p.targetWarehouseId }));
              }}
              className="ui-select w-full"
              required
              disabled={readOnly || !normalizeId(form.sourceBranchId)}
            >
              <option value="">{sourceWarehouseOptions.length ? 'Select warehouse' : 'No warehouse in this location'}</option>
              {sourceWarehouseOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        <div className="stock-transfer-meta">
          <div>
            <DocNumberField
              id="stock-transfer-number"
              label="Transfer no."
              value={form.number}
              onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))}
              disabled={readOnly || lockTransferNumberOnCreate}
              voucherKey={voucherKey}
              title={`${transferMode === 'branch' ? 'Location' : 'Warehouse'} transfer numbering`}
              sampleLabel="Next transfer will be"
              branchId={numberingBranchId}
              settings={transferNumbering}
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              seriesInHeader={false}
            />
          </div>
          <div>
            <label className="ui-label" htmlFor="transfer-date">Transfer date *</label>
            <input id="transfer-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className="ui-input w-full" required disabled={readOnly} />
          </div>
          <div>
            <label className="ui-label" htmlFor="transfer-refNo">Reference no.</label>
            <input id="transfer-refNo" type="text" value={form.refNo || ''} onChange={(e) => setForm((p) => ({ ...p, refNo: e.target.value }))} className="ui-input w-full" placeholder="Optional" disabled={readOnly} />
          </div>
          <div>
            <label className="ui-label" htmlFor="transfer-refDate">Reference date</label>
            <input id="transfer-refDate" type="date" value={form.refDate || ''} onChange={(e) => setForm((p) => ({ ...p, refDate: e.target.value }))} className="ui-input w-full" disabled={readOnly} />
          </div>
        </div>

        {error ? <div className="stock-transfer-error text-sm text-[rgb(var(--neg))]">{error}</div> : null}

        <div className="stock-transfer-destination">
          <div className={`stock-transfer-destination-fields ${transferMode === 'branch' ? 'is-location' : ''}`}>
            {transferMode === 'branch' ? (
              <>
                <div>
                  <label className="ui-label" htmlFor="transfer-target-location">Transfer to location *</label>
                  <select id="transfer-target-location" value={form.targetBranchId} onChange={(e) => setForm((p) => ({ ...p, targetBranchId: String(e.target.value || '').trim(), targetWarehouseId: '' }))} className="ui-select w-full ui-surface" required disabled={readOnly}>
                    <option value="">Select location</option>
                    {destinationBranchOptions.map((o) => <option key={o.value} value={o.value} disabled={o.service || normalizeId(o.value) === normalizeId(form.sourceBranchId)}>{o.label}{o.service ? ' (Service location)' : ''}</option>)}
                  </select>
                </div>
              </>
            ) : null}
            <div>
              <label className="ui-label" htmlFor="transfer-target-warehouse">Transfer to warehouse *</label>
              <select id="transfer-target-warehouse"
                aria-describedby={destinationIssue ? 'transfer-destination-note' : undefined}
                value={form.targetWarehouseId}
                onChange={(e) => {
                  const nextId = String(e.target.value || '').trim();
                  setForm((p) => ({ ...p, targetWarehouseId: nextId, sourceWarehouseId: nextId && normalizeId(p.sourceWarehouseId) === normalizeId(nextId) ? '' : p.sourceWarehouseId }));
                }}
                className="ui-select w-full ui-surface"
                required
                disabled={readOnly || !selectedDestinationBranchId || Boolean(destinationIssue)}
              >
                <option value="">{normalizeId(transferMode === 'warehouse' ? form.sourceBranchId : form.targetBranchId) ? 'Select warehouse' : 'Select location first'}</option>
                {targetBranchWarehouseOptions.map((o) => <option key={o.value} value={o.value} disabled={normalizeId(o.value) === normalizeId(form.sourceWarehouseId)}>{o.label}</option>)}
              </select>
              {destinationIssue ? <p id="transfer-destination-note" className="ui-caption mt-1">{destinationIssue}</p> : null}
            </div>
            <div className="stock-transfer-address-text stock-transfer-address-beside text-xs ui-muted">
              {locationTransfer && addressLines(selectedTargetBranch).join(', ')}
            </div>
            <div className="stock-transfer-address-text stock-transfer-address-beside text-xs ui-muted">
              {addressLines(selectedTargetWarehouse).join(', ')}
            </div>
          </div>
        </div>
      </section>

      <section className="stock-transfer-lines invoice-lines">
        <JournalTabs journalLabel="Journal" journal={<InvoiceJournal
          rows={transferJournal}
          title="Transfer Journal"
          number={form.number}
          date={form.date}
          branch={getBranchLabel(branchById.get(normalizeId(form.sourceBranchId)))}
          emptyMessage={journalMessage}
          company={currentCompany}
        />}>
          <div className="stock-transfer-line-scroll">
            <table className="ui-table stock-transfer-line-table ui-grid-dense" style={{ width: '100%' }}>
              <colgroup>
                <col />
                <col style={{ width: '7rem' }} />
                <col style={{ width: '5rem' }} />
                {valuedTransfer ? <><col style={{ width: '8rem' }} /><col style={{ width: '6rem' }} /><col style={{ width: '9rem' }} /></> : null}
                <col style={{ width: '2.5rem' }} />
              </colgroup>
              <thead className="ui-sunken">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium">Item</th>
                  <th className="px-3 py-2 text-right text-xs font-medium">Qty *</th>
                  <th className="px-3 py-2 text-left text-xs font-medium">Unit</th>
                  {valuedTransfer ? (
                    <>
                      <th className="px-3 py-2 text-right text-xs font-medium">Rate</th>
                      <th className="px-3 py-2 text-right text-xs font-medium">GST %</th>
                      <th className="px-3 py-2 text-right text-xs font-medium">Taxable</th>
                    </>
                  ) : null}
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {safeArray(form.lines).map((l, idx) => (
                  <React.Fragment key={idx}>
                  <tr className="border-t">
                    {/* Half the row. Picking the item is the work here; the
                        free-text description was a second name for something
                        that already has one. */}
                    <td className="ui-col-entity px-3 py-2">
                      <ItemPicker
                        db={db}
                        warehouseId={form.sourceWarehouseId}
                        stockDb={inventoryDb}
                        setDb={setDb}
                        currentCompany={currentCompany}
                        value={l.itemId}
                        onChange={(val, picked) => updateLine(idx, { itemId: val }, picked)}
                        label={null}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        value={l.qty}
                        onChange={(e) => updateLine(idx, { qty: e.target.value })}
                        className="ui-input w-full px-2 py-1 text-right"
                        min="1"
                        step="1"
                        disabled={readOnly}
                      />
                    </td>
                    <td className="ui-col-meta px-3 py-2">{itemById.get(normalizeId(l.itemId))?.unit || '—'}</td>
                    {valuedTransfer ? (
                      <>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            value={l.rate ?? ''}
                            onChange={(e) => updateLine(idx, { rate: e.target.value })}
                            className="ui-input w-full px-2 py-1 text-right"
                            min="0"
                            step="0.01"
                            disabled={readOnly}
        title={l.rateSource ? `Picked from ${l.rateSource}` : undefined}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input type="number" value={l.gstRate ?? 0} onChange={(e) => updateLine(idx, { gstRate: e.target.value })} className="ui-input w-full px-2 py-1 text-right" min="0" max="100" step="0.01" disabled={readOnly} aria-label={`GST rate for line ${idx + 1}`} />
                        </td>
                        <td className="ui-money ui-col-meta px-3 py-2 text-right">{formatMoney(lineTaxable(l), currentCompany)}</td>
                      </>
                    ) : null}
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        className="text-[rgb(var(--neg))] hover:text-[rgb(var(--neg))]"
                        disabled={readOnly}
                        aria-label="Remove line"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                  {(() => {
                    const master = normalizeId(l.itemId) ? itemById.get(normalizeId(l.itemId)) : null;
                    if (!master || !isTracked(master)) return null;
                    const available = batchesForItem(db, currentCompany?.id, normalizeId(l.itemId));
                    return (
                      <tr key={`batch-${idx}`} className="border-t-0">
                        <td colSpan={valuedTransfer ? 7 : 4} className="px-3 pb-2 pt-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="ui-muted font-medium">Batch:</span>
                            <select
                              value={l.batchId || ''}
                              onChange={(e) => {
                                const picked = available.find((b) => normalizeId(b.id) === normalizeId(e.target.value));
                                updateLine(idx, {
                                  batchId: e.target.value,
                                  batchNo: picked ? String(picked.batchNo || '') : '',
                                  expiryDate: picked ? String(picked.expiryDate || '') : '',
                                });
                              }}
                              className="ui-select px-2 text-xs min-w-52 ui-ctl-compact"
                              disabled={readOnly}
                            >
                              <option value="">Select batch *</option>
                              {available.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.batchNo}
                                  {b.expiryDate ? ` · exp ${formatDateIn(b.expiryDate, currentCompany)}` : ''} · {b.remaining} left
                                </option>
                              ))}
                            </select>
                            {needsExpiry(master) && l.expiryDate ? (
                              <span className="ui-muted">Expiry {formatDateIn(l.expiryDate, currentCompany)}</span>
                            ) : null}
                            {available.length === 0 ? (
                              <span className="text-[rgb(var(--neg))]">
                                No stock with a batch for this item — receive it on a purchase bill first.
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })()}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <button type="button" onClick={addLine} className="ui-btn ui-btn-sm stock-transfer-add-line ui-btn-ghost" disabled={readOnly}>
            <Plus size={14} /> Add Item
          </button>
        </JournalTabs>

        {valuedTransfer ? (
          <div className="stock-transfer-total-wrap">
            <div className="stock-transfer-total-box ui-doc-section invoice-totals">
              <div className="flex justify-between gap-6">
                <span className="ui-muted">Taxable</span>
                <span className="ui-money ui-num">{formatMoney(transferTotals.taxable, currentCompany)}</span>
              </div>
              <div className="flex justify-between gap-6">
                <span className="ui-muted">IGST</span>
                <span className="ui-money ui-num">{formatMoney(transferTotals.igst, currentCompany)}</span>
              </div>
              <div className="flex justify-between gap-6 font-semibold border-t pt-0.5">
                <span>Total</span>
                <span className="ui-money ui-num">{formatMoney(transferTotals.total, currentCompany)}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="stock-transfer-total-wrap">
            <div className="stock-transfer-total-box ui-doc-section invoice-totals">
              <div className="flex justify-between gap-6"><span>Total quantity</span><strong>{formatNumber(safeArray(form.lines).reduce((sum, line) => sum + toNum(line.qty), 0), currentCompany)}</strong></div>
            </div>
          </div>
        )}
      </section>

      {/* Reason and the tax note, under the items and kept small — they are
          footnotes to the movement, not the first thing to fill in. */}
      <div className="stock-transfer-notes">
        <label className="stock-transfer-note-field">
          <span className="ui-label">Reason / Notes</span>
          <input
            type="text"
            value={form.reason}
            onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
            className="ui-input w-full"
            placeholder="Optional"
            disabled={readOnly}
          />
        </label>
        <div className="ui-muted shrink-0 pt-1.5">
          {interState
            ? `Inter-state movement — IGST applies, valued at the last purchase price.`
            : 'Within one state — a stock movement, no GST.'}
        </div>
      </div>

    </form>
  );
};

/**
 * Transfer In: the receiving warehouse counts what actually arrived. Anything
 * other than the dispatched quantity is a mismatch the sender has to resolve.
 */
export const ReceiveTransferForm = ({ transfer, db, currentCompany, onConfirm, onCancel }) => {
  const itemsById = useMemo(() => {
    const map = new Map();
    for (const it of safeArray(db?.items)) {
      if (Number(it?.companyId) !== Number(currentCompany?.id)) continue;
      map.set(normalizeId(it?.id), it);
    }
    return map;
  }, [db?.items, currentCompany?.id]);

  const [rows, setRows] = useState(() =>
    safeArray(transfer?.lines).map((l) => ({
      itemId: normalizeId(l?.itemId),
      sent: toNum(l?.qty || 0),
      received: String(l?.receivedQty ?? l?.qty ?? 0),
      batchNo: String(l?.batchNo || '').trim(),
      expiryDate: String(l?.expiryDate || '').trim(),
    }))
  );
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const confirming = useRef(false);

  const invalidQuantity = (row) => row.received === '' || !Number.isFinite(Number(row.received)) || Number(row.received) < 0 || Number(row.received) > row.sent;
  const invalid = rows.some(invalidQuantity);
  const short = rows.some((row) => !invalidQuantity(row) && Number(row.received) < row.sent);

  return (
    <div className="space-y-6">
      <div className="text-sm ui-muted">
        Enter what arrived, up to the quantity sent. A short receipt needs a resolution before the transfer closes.
      </div>

      <div className="border rounded-xl overflow-hidden">
        <table className="ui-table w-full">
          <thead className="ui-sunken border-b">
            <tr>
              <th className="ui-th">Item</th>
              <th className="ui-th ui-num">Sent</th>
              <th className="ui-th ui-num">Received</th>
              <th className="ui-th ui-num">Difference</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, idx) => {
              const item = itemsById.get(r.itemId);
              const diff = round2(Math.max(0, toNum(r.received)) - r.sent);
              return (
                <tr key={idx} className={Math.abs(diff) > 0.0001 ? 'bg-[rgb(var(--warn-soft))]' : ''}>
                  <td className="ui-col-entity px-4 py-2.5">
                    <div>{item?.name || `Item ${r.itemId}`}</div>
                    {r.batchNo ? (
                      <div className="text-xs ui-muted">
                        Batch {r.batchNo}
                        {r.expiryDate ? ` · exp ${formatDateIn(r.expiryDate, currentCompany)}` : ''}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5 text-right">{r.sent}</td>
                  <td className="px-4 py-2.5 text-right">
                    <input
                      type="number"
                      min="0"
                      max={r.sent}
                      step="0.01"
                      aria-label={`Received for ${item?.name || `item ${r.itemId}`}`}
                      aria-describedby={`transfer-received-limit-${idx}`}
                      aria-invalid={invalidQuantity(r) || undefined}
                      value={r.received}
                      onChange={(e) =>
                        setRows((prev) => prev.map((x, i) => (i === idx ? { ...x, received: e.target.value } : x)))
                      }
                      className="ui-input w-24 px-2 py-1 text-right"
                    />
                    <p className="ui-caption mt-1" id={`transfer-received-limit-${idx}`}>{`Enter 0 to ${r.sent}`}</p>
                  </td>
                  <td className={`px-4 py-2.5 text-right font-semibold ${Math.abs(diff) > 0.0001 ? 'text-[rgb(var(--warn-ink))]' : 'ui-muted'}`}>
                    {diff === 0 ? '—' : diff > 0 ? `+${diff}` : diff}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <label className="ui-label" htmlFor="stocktransfermodule-note-optional">Note (optional)</label>
        <input id="stocktransfermodule-note-optional" type="text" value={note} onChange={(e) => setNote(e.target.value)} className="ui-input w-full" placeholder="Damaged in transit, short packed…" />
      </div>

      {invalid ? <p role="alert" className="ui-caption">Enter a received quantity between zero and the quantity sent on each row.</p> : null}
      {short && !invalid ? (
        <div className="ui-pill ui-pill-warn">A short receipt needs a resolution before the transfer closes.</div>
      ) : null}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={saving} className="ui-btn ui-btn-secondary">Cancel</button>
        <button
          type="button"
          disabled={saving || invalid}
          onClick={async () => {
            if (confirming.current || invalid) return;
            confirming.current = true;
            setSaving(true);
            try {
              await onConfirm(rows.map((r) => ({ itemId: r.itemId, receivedQty: round2(Number(r.received)) })), note);
            } finally {
              confirming.current = false;
              setSaving(false);
            }
          }}
          className="ui-btn ui-btn-primary"
        >
          {saving ? 'Confirming receipt…' : 'Confirm Receipt'}
        </button>
      </div>
    </div>
  );
};

const TransferDocument = ({ transfer, company, sourceBranch, targetBranch, sourceWarehouse, targetWarehouse, lines, show, templateConfig }) => {
  const companyProfile = company?.profile?.companySettings || {};
  const companyAddress = [companyProfile.regAddress1, companyProfile.regAddress2, companyProfile.regCity, companyProfile.regStateName, companyProfile.regPincode].filter(Boolean);
  const sourceAddress = addressLines(sourceWarehouse).length ? addressLines(sourceWarehouse) : addressLines(sourceBranch);
  const targetAddress = addressLines(targetWarehouse).length ? addressLines(targetWarehouse) : addressLines(targetBranch);
  const branchTransfer = normalizeId(transfer?.sourceBranchId) !== normalizeId(transfer?.targetBranchId);
  const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);
  const totalValue = lines.reduce((sum, line) => sum + toNum(line.raw?.amount ?? line.raw?.taxable), 0);
  const preparedBy = transfer?.createdByName || transfer?.createdBy || '—';
  const approvedBy = transfer?.approvedByName || '—';
  const receivedBy = transfer?.receivedByName || '—';
  const status = canonicalStatus(transfer);
  const stage = statusForViewer(transfer);
  const title = String(templateConfig?.printTitle || '').trim() || `${branchTransfer ? 'Location' : 'Warehouse'} Transfer ${status === TRANSFER_STATUS.DRAFT ? 'Draft' : status === TRANSFER_STATUS.OUT ? 'Out' : status === TRANSFER_STATUS.CANCELLED || status === TRANSFER_STATUS.REJECTED ? '' : 'In'}`.trim();
  const hasReceipt = lines.some((line) => line.raw?.receivedQty != null);
  const logistics = [
    ['Mode of transport', transfer?.transportMode],
    ['Vehicle no.', transfer?.vehicleNo],
    ['Expected receipt', transfer?.expectedReceiptDate ? formatDateIn(transfer.expectedReceiptDate, company) : ''],
  ].filter(([, value]) => value);

  return <article className={`transfer-approval-doc ${templateConfig?.templateId === 'compact' ? 'transfer-approval-compact' : ''}`}>
    <div className="transfer-approval-identity">
      <div>
        {show('companyLogo') ? <img className="transfer-approval-logo" src={clorLogo} alt="CLOR" /> : null}
        <strong className="transfer-approval-company">{company?.legalName || company?.name || 'Company'}</strong>
        {show('companyAddress') && companyAddress.length ? <p>{companyAddress.join(', ')}</p> : null}
        {show('companyGstin') && (company?.gstin || companyProfile.gstin) ? <p>GSTIN: {company?.gstin || companyProfile.gstin}</p> : null}
      </div>
      <div className="transfer-approval-meta">
        <h2>{title}</h2>
        <dl><dt>Transfer No.</dt><dd>{transfer?.number || '—'}</dd><dt>Transfer Date</dt><dd>{formatDateIn(transfer?.date, company) || '—'}</dd><dt>Status</dt><dd>{stage}</dd></dl>
      </div>
    </div>
    {show('warehouseDetails') ? <div className="transfer-approval-route">
      <section><span className="transfer-approval-route-label">From</span><strong>{getBranchLabel(sourceBranch) || transfer?.sourceBranchName || '—'}</strong><b>{getWarehouseLabel(sourceWarehouse) || transfer?.sourceWarehouseName || '—'}</b>{sourceAddress.map((line, index) => <small key={index}>{line}</small>)}</section>
      <span className="transfer-approval-arrow" aria-hidden="true">→</span>
      <section><span className="transfer-approval-route-label">To</span><strong>{getBranchLabel(targetBranch) || transfer?.targetBranchName || '—'}</strong><b>{getWarehouseLabel(targetWarehouse) || transfer?.targetWarehouseName || '—'}</b>{targetAddress.map((line, index) => <small key={index}>{line}</small>)}</section>
    </div> : null}
    {show('referenceNumber') && transfer?.refNo ? <p className="transfer-approval-reference">Reference: {transfer.refNo}{transfer.refDate ? ` · ${formatDateIn(transfer.refDate, company)}` : ''}</p> : null}
    <div className="transfer-approval-table-wrap"><table><colgroup><col style={{ width: '4%' }} /><col style={{ width: '14%' }} /><col style={{ width: branchTransfer ? hasReceipt ? '31%' : '40%' : hasReceipt ? '58%' : '67%' }} /><col style={{ width: '7%' }} /><col style={{ width: '8%' }} />{hasReceipt ? <col style={{ width: '9%' }} /> : null}{branchTransfer ? <><col style={{ width: '12%' }} /><col style={{ width: '15%' }} /></> : null}</colgroup><thead><tr><th>#</th><th>Item Code</th><th>Description</th><th>Unit</th><th className="ui-num">Sent</th>{hasReceipt ? <th className="ui-num">Received</th> : null}{branchTransfer ? <><th className="ui-num">Rate</th><th className="ui-num">Value</th></> : null}</tr></thead><tbody>
      {lines.map((line, index) => <tr key={`${line.itemId}-${index}`}><td>{index + 1}</td><td>{line.code || '—'}</td><td>{line.name}</td><td>{line.unit || '—'}</td><td className="ui-num">{formatNumber(line.qty, company)}</td>{hasReceipt ? <td className="ui-num">{line.raw?.receivedQty == null ? '—' : formatNumber(toNum(line.raw.receivedQty), company)}</td> : null}{branchTransfer ? <><td className="ui-num">{formatMoney(line.raw?.rate || 0, company)}</td><td className="ui-num">{formatMoney(line.raw?.amount ?? line.raw?.taxable ?? 0, company)}</td></> : null}</tr>)}
    </tbody><tfoot><tr><th colSpan="4">Total</th><th className="ui-num">{formatNumber(totalQty, company)}</th>{hasReceipt ? <th className="ui-num">{formatNumber(lines.reduce((sum, line) => sum + toNum(line.raw?.receivedQty), 0), company)}</th> : null}{branchTransfer ? <><th /><th className="ui-num">{formatMoney(totalValue, company)}</th></> : null}</tr></tfoot></table></div>
    {transfer?.receiptNote || transfer?.mismatchResolution ? <div className="transfer-approval-receipt"><strong>Receipt</strong><p>{transfer?.receiptNote || (transfer.mismatchResolution === 'LOSS' ? 'Shortfall written off as loss' : 'Shortfall returned to source')}</p></div> : null}
    {((show('narration') && transfer?.reason) || logistics.length) ? <div className="transfer-approval-notes">
      {show('narration') && transfer?.reason ? <section><strong>Remarks</strong><p>{transfer.reason}</p></section> : null}
      {logistics.length ? <section><strong>Logistics</strong>{logistics.map(([label, value]) => <p key={label}>{label}: {value}</p>)}</section> : null}
    </div> : null}
    <div className="transfer-approval-signoffs"><div><span>Prepared by</span><strong>{preparedBy}</strong><small>{transfer?.createdAt ? formatDateIn(transfer.createdAt, company) : formatDateIn(transfer?.date, company)}</small></div><div><span>Approved by</span><strong>{approvedBy}</strong>{transfer?.approvedAt ? <small>{formatDateIn(transfer.approvedAt, company)}</small> : null}</div><div><span>Received by</span><strong>{receivedBy}</strong>{transfer?.receivedAt ? <small>{formatDateIn(transfer.receivedAt, company)}</small> : null}</div></div>
  </article>;
};

const StockTransferDetails = ({ transfer, branches, warehouses, db, currentCompany, templateConfig = {} }) => {
  const branchById = useMemo(() => new Map(safeArray(branches).map((b) => [normalizeId(b?.id), b])), [branches]);
  const warehouseById = useMemo(() => new Map(safeArray(warehouses).map((w) => [normalizeId(w?.id), w])), [warehouses]);

  const show = (key) => templateConfig?.printOptions?.[key] !== false;

  const sb = branchById.get(normalizeId(transfer?.sourceBranchId)) || null;
  const tb = branchById.get(normalizeId(transfer?.targetBranchId)) || null;
  const sw = warehouseById.get(normalizeId(transfer?.sourceWarehouseId)) || null;
  const tw = warehouseById.get(normalizeId(transfer?.targetWarehouseId)) || null;

  const itemsById = useMemo(() => {
    const companyId = currentCompany?.id;
    const map = new Map();
    for (const it of safeArray(db?.items)) {
      if (Number(it?.companyId) !== Number(companyId)) continue;
      map.set(normalizeId(it?.id), it);
    }
    return map;
  }, [db?.items, currentCompany?.id]);

  const lines = safeArray(transfer?.lines).map((l) => {
    const it = itemsById.get(normalizeId(l?.itemId)) || null;
    return {
      itemId: normalizeId(l?.itemId),
      code: String(it?.code || '').trim(),
      name: it?.name || `Item ${normalizeId(l?.itemId)}`,
      unit: String(it?.unit || '').trim(),
      qty: toNum(l?.qty || 0),
      raw: l,
    };
  });

  return <TransferDocument transfer={transfer} company={currentCompany} sourceBranch={sb} targetBranch={tb} sourceWarehouse={sw} targetWarehouse={tw} lines={lines} show={show} templateConfig={templateConfig} />;
};

/**
 * What can be done to a transfer, from where it is being looked at.
 *
 * Shared by the row menu and the document view so the two can never offer
 * different actions for the same transfer. Rendered only when a handler is
 * supplied: the printable document passes none, and so has none.
 */
const StockTransferDetailsActions = ({ transfer, onAction, atSource = true, atTarget = true, canEditDraft = true }) => {
  if (typeof onAction !== 'function') return null;

  const status = canonicalStatus(transfer);
  const canSubmit = status === TRANSFER_STATUS.DRAFT && atSource;
  const canReceive = status === TRANSFER_STATUS.OUT && atTarget;
  const canReject = status === TRANSFER_STATUS.OUT && atTarget;
  const canResolve = status === TRANSFER_STATUS.SHORT && atTarget;
  const canCancel = status === TRANSFER_STATUS.DRAFT && atSource;
  const canEdit = canCancel && canEditDraft;

  return (
    <div className="flex gap-2 flex-wrap">
          {canSubmit ? (
            <button
              type="button"
              onClick={() => onAction?.('submit')}
              className="px-3 py-2 rounded-lg text-sm ui-btn ui-btn-primary flex items-center gap-2"
            >
              <Check size={16} /> Transfer Out
            </button>
          ) : null}

          {canEdit ? <button type="button" onClick={() => onAction?.('edit')} className="ui-btn ui-btn-secondary ui-btn-sm">Edit draft</button> : null}

          {canReceive ? (
            <PermissionButton
              permission={normalizeId(transfer?.sourceBranchId) !== normalizeId(transfer?.targetBranchId) ? 'INVENTORY::Inter-location transfer::APPROVE' : 'INVENTORY::Stock Transfer::APPROVE'}
              onClick={() => onAction?.('receive')}
              className="px-3 py-2 rounded-lg text-sm ui-btn ui-btn-primary flex items-center gap-2"
            >
              <Check size={16} /> Approve — Transfer In
            </PermissionButton>
          ) : null}

          {canResolve ? (
            <>
              <button
                type="button"
                onClick={() => onAction?.('resolveLoss')}
                className="px-3 py-2 rounded-lg text-sm ui-btn ui-btn-primary"
              >
                Write off shortfall as loss
              </button>
              <button
                type="button"
                onClick={() => onAction?.('resolveReturn')}
                className="px-3 py-2 rounded-lg text-sm border ui-surface ui-hover-sunken ui-border-c"
              >
                Return shortfall to source
              </button>
            </>
          ) : null}

          {canReject ? (
            <button
              type="button"
              onClick={() => onAction?.('reject')}
              className="px-3 py-2 rounded-lg text-sm border ui-surface ui-hover-sunken ui-border-c flex items-center gap-2"
            >
              <X size={16} /> Reject
            </button>
          ) : null}

          {canCancel ? (
            <button
              type="button"
              onClick={() => onAction?.('cancel')}
              className="px-3 py-2 rounded-lg text-sm border ui-surface ui-hover-sunken ui-border-c"
            >
              Cancel
            </button>
          ) : null}
    </div>
  );
};

/**
 * The transfer as a document: what the row click opens. Print goes through the
 * module's own print window; Download renders the same markup to a PDF.
 */
const TransferDocumentView = ({ transfer, branches, warehouses, db, currentCompany, onPrint, onExportExcel, onTemplateSettings, onAction, onBack, voucherKey, canEditDraft, atSource = true, atTarget = true }) => {
  const docRef = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const configuredTemplate = getDocSettings(db, currentCompany).templates?.[voucherKey] || {};
  const [exportOpen, setExportOpen] = useState(false);
  const no = String(transfer?.number || '').trim();

  const doDownload = async () => {
    const el = docRef.current;
    if (!el || downloading) return;
    setDownloading(true);
    const prevTitle = document.title;
    const base = (no || 'transfer').replace(/[\\/:*?"<>|]/g, '-').trim() || 'transfer';
    try {
      if (no) document.title = no;
      document.body.classList.add('print-mode');
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      await new Promise((resolve) => {
        doc.html(el, {
          x: 18,
          y: 18,
          width: 559,
          windowWidth: Math.max(el.scrollWidth || 0, 980),
          margin: [18, 18, 18, 18],
          autoPaging: 'text',
          html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
          callback: () => resolve(),
        });
      });
      doc.save(`${base}.pdf`);
    } catch {
      notify.error('Unable to generate PDF. Please try again.');
    } finally {
      document.body.classList.remove('print-mode');
      document.title = prevTitle;
      setDownloading(false);
    }
  };

  return (
    <InventoryVoucherPage title={no || 'Transfer'} label={voucherKey === 'branchTransfer' ? 'Location transfer' : 'Warehouse transfer'}
      document={transfer} entityType={voucherKey} backendId={transfer.backendTransferId} branchId={transfer.sourceBranchId}
      company={currentCompany} onBack={onBack} actions={<div className="transfer-document-tools">
        <StockTransferDetailsActions transfer={transfer} onAction={onAction} atSource={atSource} atTarget={atTarget} canEditDraft={canEditDraft} />
        {onTemplateSettings && <button type="button" onClick={onTemplateSettings} className="ui-btn ui-btn-secondary">Customize</button>}
        <button type="button" onClick={() => onPrint?.(configuredTemplate.templateId || 'standard')} className="ui-btn ui-btn-secondary">
          Print
        </button>
        <div className="relative">
          <button type="button" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)} className="ui-btn ui-btn-primary">Export ▾</button>
          {exportOpen ? <div className="absolute right-0 top-full mt-1 z-20 min-w-32 ui-surface border ui-border-c rounded-lg shadow-lg">
            <button type="button" disabled={downloading} onClick={() => { setExportOpen(false); void doDownload(); }} className="block w-full px-3 py-2 text-left text-sm ui-hover-sunken">PDF</button>
            <button type="button" onClick={() => { setExportOpen(false); onExportExcel?.(); }} className="block w-full px-3 py-2 text-left text-sm ui-hover-sunken">Excel</button>
          </div> : null}
        </div>
      </div>}>
      <div ref={docRef}>
        {/*
          No onAction inside the captured element on purpose. The buttons used
          to render here and do nothing at all — the handler was never passed
          down, so Submit swallowed every click — and they would have been
          printed onto the document besides.
        */}
        <StockTransferDetails
          transfer={transfer}
          branches={branches}
          warehouses={warehouses}
          db={db}
          currentCompany={currentCompany}
          templateConfig={configuredTemplate}
        />
      </div>


    </InventoryVoucherPage>
  );
};

export const StockTransfersList = ({
  db,
  inventoryDb = db,
  setDb,
  currentCompany,
  openModal,
  branches = [],
  warehouses = [],
  mode = 'warehouse',
  initialDocumentId = null,
  onBackFromDocument,
  activeWarehouseId: activeWarehouseIdProp,
  activeBranchId: activeBranchIdProp,
  onNew,
  onEdit,
  autoSubmitTransfer,
  onAutoSubmitHandled,
  unrestricted = false,
  actor,
}) => {
  const companyId = currentCompany?.id;
  const { can } = usePermissions();
  const canCreate = can('INVENTORY::Stock Transfer::CREATE');
  const receiptDb = useRef(db);
  receiptDb.current = db;

  const transferPeriod = usePeriodFilter();
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [openMenu, setOpenMenu] = useState(null);
  const [documentId, setDocumentId] = useState(() => initialDocumentId == null ? null : normalizeId(initialDocumentId));
  const [customizingTransfer, setCustomizingTransfer] = useState(null);
  const menuRef = useRef(null);

  const branchById = useMemo(() => new Map(safeArray(branches).map((b) => [normalizeId(b?.id), b])), [branches]);
  const warehouseById = useMemo(() => new Map(safeArray(warehouses).map((w) => [normalizeId(w?.id), w])), [warehouses]);

  const getBranchIdFromWarehouseId = (warehouseId) => {
    const w = warehouseById.get(normalizeId(warehouseId)) || null;
    return normalizeId(w?.branchId);
  };
  const kindOf = (transfer) => {
    const source = normalizeId(transfer?.sourceBranchId) || getBranchIdFromWarehouseId(transfer?.sourceWarehouseId);
    const target = normalizeId(transfer?.targetBranchId) || getBranchIdFromWarehouseId(transfer?.targetWarehouseId);
    return source && target && source !== target ? 'branch' : 'warehouse';
  };

  const transfers = useMemo(() => {
    return safeArray(db?.stockTransfers)
      .filter((t) => Number(t?.companyId) === Number(companyId))
      .filter((t) => {
        if (mode === 'all') return true;
        // What the transfer recorded at the time beats a warehouse lookup: the
        // warehouse list is scoped to the branch in the header, so a user
        // standing in another branch cannot resolve these ids at all.
        const sb = normalizeId(t?.sourceBranchId) || getBranchIdFromWarehouseId(t?.sourceWarehouseId);
        const tb = normalizeId(t?.targetBranchId) || getBranchIdFromWarehouseId(t?.targetWarehouseId);
        if (!sb || !tb) return mode !== 'branch';
        const isBranchTransfer = sb !== tb;
        if (mode === 'branch') return isBranchTransfer;
        return !isBranchTransfer;
      })
      .slice()
      .sort((a, b) => {
        const da = String(a?.date || '');
        const dbb = String(b?.date || '');
        if (da !== dbb) return da < dbb ? 1 : -1;
        return String(a?.number || '').localeCompare(String(b?.number || ''));
      });
  }, [db?.stockTransfers, companyId, mode, warehouseById]);

  // Where the user is standing decides what a transfer is to them: the sender
  // dispatches it, the receiver approves it. With no location picked (the "All
  // warehouses" view) both sides are open, so a supervisor is not locked out.
  const activeWarehouseId = normalizeId(
    activeWarehouseIdProp !== undefined ? activeWarehouseIdProp : localStorage.getItem('activeWarehouseId') || ''
  );
  const activeBranchId = normalizeId(
    activeBranchIdProp !== undefined
      ? activeBranchIdProp
      : localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || ''
  );

  // The header location is a viewing filter, not permission to act on a
  // transfer. A draft remains actionable when the user switches warehouses.
  const isAtSource = (t) =>
    unrestricted || (kindOf(t) === 'branch'
      ? branchById.has(normalizeId(t?.sourceBranchId))
      : warehouseById.has(normalizeId(t?.sourceWarehouseId)) || branchById.has(normalizeId(t?.sourceBranchId)));
  const isAtTarget = (t) =>
    unrestricted || (kindOf(t) === 'branch'
      ? branchById.has(normalizeId(t?.targetBranchId))
      : warehouseById.has(normalizeId(t?.targetWarehouseId)) || branchById.has(normalizeId(t?.targetBranchId)));

  const locationLabel = (t, which) =>
    kindOf(t) === 'branch'
      ? String((which === 'source' ? t?.sourceBranchName : t?.targetBranchName) || '').trim() || 'that location'
      : String((which === 'source' ? t?.sourceWarehouseName : t?.targetWarehouseName) || '').trim() || 'that warehouse';

  const transferColFilters = useColumnFilters();

  /*
   * Everything this screen could show, before the status tabs narrow it — the
   * counts on the tabs and the figures above them describe this, otherwise the
   * "In transit 4" tab would read 0 the moment somebody clicked Draft.
   */
  const transfersInScope = useMemo(
    () => transfers.filter((t) => transferPeriod.inRange(t?.date)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transfers, transferPeriod.dateFrom, transferPeriod.dateTo]
  );

  const filteredTransfers = useMemo(() => {
    const q = String(searchText || '').trim().toLowerCase();
    const wantStatus = String(statusFilter || '').trim();

    const matchesSearch = (t) => {
      if (!q) return true;
      const hay = [t?.number, t?.sourceBranchName, t?.sourceWarehouseName, t?.targetBranchName, t?.targetWarehouseName]
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean)
        .join(' ');
      return hay.includes(q);
    };

    return transferColFilters.applyFilters(
      transfers
        .filter((t) => matchesSearch(t))
        .filter((t) => transferPeriod.inRange(t?.date))
        .filter((t) => {
          if (!wantStatus) return true;
          return canonicalStatus(t) === wantStatus;
        }),
      {
        number: (t) => t.number,
        date: (t) => t.date,
        from: (t) => [t.sourceBranchName, t.sourceWarehouseName].filter(Boolean).join(' / '),
        to: (t) => [t.targetBranchName, t.targetWarehouseName].filter(Boolean).join(' / '),
        items: (t) => safeArray(t.lines).length,
        quantity: (t) => safeArray(t.lines).reduce((sum, line) => sum + toNum(line?.qty), 0),
        value: (t) => toNum(t?.total),
        status: (t) => statusForViewer(t, { atTarget: isAtTarget(t) }),
      }
    );
    // The two dates rather than the hook object, which is new every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText, statusFilter, transfers, transferColFilters.applyFilters, activeWarehouseId, activeBranchId, transferPeriod.dateFrom, transferPeriod.dateTo]);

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

  const openCreate = () => { if (canCreate) onNew?.(); };
  const openEdit = (transfer) => onEdit?.(transfer);

  const pendingIn = useMemo(() => {
    return safeArray(db?.stockTransfers)
      .filter((t) => Number(t?.companyId) === Number(companyId))
      .filter((t) => canonicalStatus(t) === TRANSFER_STATUS.OUT)
      .filter(isAtTarget);
  }, [db?.stockTransfers, companyId, mode, branchById, warehouseById]);

  const removeTransfer = async (transfer) => {
    if (canonicalStatus(transfer) !== TRANSFER_STATUS.DRAFT || !isAtSource(transfer)) return;
    const locked = blockIfClosed(db, companyId, transfer?.date, 'This stock transfer');
    if (locked) { notify.error(locked); return; }
    const ok = await confirmDialog({ title: 'Please confirm', message: `Delete stock transfer ${transfer?.number || ''}?`, confirmLabel: 'Yes, continue' });
    if (!ok) return;
    const stored = safeArray(db?.stockTransfers).find((t) => normalizeId(t?.id) === normalizeId(transfer?.id)) || transfer;
    if (!(await deleteStockDocOnServer('stockTransfers', stored))) return;

    setDb((prev) => {
      const list = safeArray(prev?.stockTransfers);
      const next = list.filter((t) => normalizeId(t?.id) !== normalizeId(transfer?.id));
      return { ...prev, stockTransfers: next };
    });
  };

  const updateStatus = (transfer, status) => {
    const locked = blockIfClosed(db, companyId, transfer?.date, 'This stock transfer');
    if (locked) { notify.error(locked); return; }
    const nextStatus = String(status || '').trim();
    setDb((prev) => {
      const list = safeArray(prev?.stockTransfers);
      return {
        ...prev,
        stockTransfers: list.map((t) => {
          if (normalizeId(t?.id) !== normalizeId(transfer?.id)) return t;
          return { ...t, status: nextStatus };
        }),
      };
    });
  };

  const patchTransfer = (transfer, patch) => {
    setDb((prev) => ({
      ...prev,
      stockTransfers: safeArray(prev?.stockTransfers).map((t) =>
        normalizeId(t?.id) === normalizeId(transfer?.id) ? { ...t, ...patch } : t
      ),
    }));
  };

  /** Transfer In: record what the receiving warehouse counted. */
  const openReceive = (transfer) => {
    if (typeof openModal !== 'function') return;
    openModal(
      <ReceiveTransferForm
        transfer={transfer}
        db={db}
        currentCompany={currentCompany}
        onCancel={() => openModal(null)}
        onConfirm={async (received, note) => {
          const closed = blockIfClosed(db, currentCompany?.id, transfer?.date, 'This transfer');
          if (closed) {
            notify.error(closed);
            return;
          }
          const lines = safeArray(transfer?.lines).map((l, index) => ({
            ...l, receivedQty: received[index]?.receivedQty ?? toNum(l?.qty || 0),
          }));
          const short = lines.some((l) => Math.abs(toNum(l.receivedQty) - toNum(l.qty)) > 0.0001);
          const datedAt = new Date().toISOString();
          const patch = {
            lines,
            status: short ? TRANSFER_STATUS.SHORT : TRANSFER_STATUS.IN,
            receivedAt: datedAt,
            receivedDate: datedAt.slice(0, 10),
            receiptNote: String(note || '').trim(),
          };
          try {
            const current = receiptDb.current;
            const row = safeArray(current?.stockTransfers).find((t) => t.id === transfer.id) || transfer;
            const { stored, replayed } = await confirmStockTransferReceipt(row, patch, current, companyId);
            patchTransfer(transfer, stored);
            if (replayed) {
              openModal(null);
              notify.info('This transfer receipt was already saved.');
              return;
            }
          } catch (e) {
            notify.error(e?.message || 'Could not save this receipt. Try again.');
            return;
          }
          openModal(null);
          notify[short ? 'info' : 'success'](
            short
              ? 'Receipt recorded with a quantity mismatch — resolve it to close the transfer.'
              : `Transfer ${transfer?.number || ''} approved — the stock is now in this ${kindOf(transfer) === 'branch' ? 'branch' : 'warehouse'}.`
          );
        }}
      />,
      { title: `Transfer In — ${transfer?.number || ''}`.trim(), maxWidthClass: 'max-w-3xl' }
    );
  };

  const resolveMismatch = async (transfer, resolution) => {
    const asLoss = resolution === 'LOSS';
    const ok = await confirmDialog({
      title: asLoss ? 'Write off shortfall' : 'Return shortfall to source',
      message: asLoss
        ? 'The missing quantity leaves the source warehouse and never arrives — it is written off as a stock loss.'
        : 'The missing quantity is treated as never dispatched and stays with the source warehouse.',
      confirmLabel: 'Yes, continue',
    });
    if (!ok) return;
    patchTransfer(transfer, { status: TRANSFER_STATUS.CLOSED, mismatchResolution: asLoss ? 'LOSS' : 'RETURN', resolvedAt: new Date().toISOString() });
    notify.success(asLoss ? 'Shortfall written off as a loss.' : 'Shortfall returned to the source warehouse.');
  };

  /**
   * Reject and cancel, named once.
   *
   * They lived inline in the row menu, which is why the document view could
   * not offer them: there was nothing to call.
   */
  const rejectTransfer = async (t) => {
    const ok = await confirmDialog({
      title: 'Reject this transfer?',
      message: `The consignment goes back to ${locationLabel(t, 'source')} — the stock stays on their books and never lands here.`,
      confirmLabel: 'Yes, reject',
    });
    if (!ok) return;
    updateStatus(t, TRANSFER_STATUS.REJECTED);
    notify.info(`Transfer ${t?.number || ''} rejected — the stock returns to ${locationLabel(t, 'source')}.`);
  };

  const cancelTransfer = async (t) => {
    const ok = await confirmDialog({ title: 'Please confirm', message: 'Cancel this transfer?', confirmLabel: 'Yes, continue' });
    if (!ok) return false;
    updateStatus(t, TRANSFER_STATUS.CANCELLED);
    return true;
  };

  const openDocument = transfer => setDocumentId(normalizeId(transfer.id));
  const closeDocument = () => {
    setDocumentId(null);
    onBackFromDocument?.();
  };
  const renderDocument = (transfer) => (
      <TransferDocumentView
        key={transfer.id}
        voucherKey={kindOf(transfer) === 'branch' ? 'branchTransfer' : 'warehouseTransfer'}
        onBack={closeDocument}
        canEditDraft={Boolean(onEdit)}
        transfer={transfer}
        branches={branches}
        warehouses={warehouses}
        db={db}
        currentCompany={currentCompany}
        onPrint={(template) => printTransfer(transfer, template)}
        onTemplateSettings={setDb ? () => setCustomizingTransfer(transfer) : undefined}
        onExportExcel={() => runListExport({
          format: 'xlsx',
          title: `Transfer ${transfer?.number || ''}`,
          fileName: `Transfer_${transfer?.number || transfer?.id}`,
          columns: [
            { key: 'item', label: 'Item' },
            { key: 'quantity', label: 'Sent Qty' },
            { key: 'received', label: 'Received Qty' },
            { key: 'rate', label: 'Rate' },
            { key: 'amount', label: 'Amount' },
          ],
          rows: safeArray(transfer?.lines).map((line) => ({
            item: safeArray(db?.items).find((item) => normalizeId(item?.id) === normalizeId(line?.itemId))?.name || `Item ${line?.itemId}`,
            quantity: toNum(line?.qty),
            received: line?.receivedQty == null ? '' : toNum(line.receivedQty),
            rate: toNum(line?.rate),
            amount: toNum(line?.amount),
          })),
        })}
        atSource={isAtSource(transfer)}
        atTarget={isAtTarget(transfer)}
        onAction={setDb && openModal ? async (action) => {
          if (action === 'submit') {
            const submitted = await submitTransferOut(transfer);
            if (submitted) openDocument({ ...transfer, status: TRANSFER_STATUS.OUT });
            return;
          }
          if (action === 'edit') { setDocumentId(null); openEdit(transfer); return; }
          if (action === 'receive') return openReceive(transfer);
          if (action === 'reject') return rejectTransfer(transfer);
          if (action === 'cancel') { if (await cancelTransfer(transfer)) closeDocument(); return; }
          if (action === 'resolveLoss') return resolveMismatch(transfer, 'LOSS');
          if (action === 'resolveReturn') return resolveMismatch(transfer, 'RETURN');
          return undefined;
        } : undefined}
      />
  );

  /** Print the same document shown in the transfer popup and exported as PDF. */
  const printTransfer = (transfer, template = 'standard') => {
    const templateConfig = getDocSettings(db, currentCompany).templates?.[normalizeId(transfer?.sourceBranchId) === normalizeId(transfer?.targetBranchId) ? 'warehouseTransfer' : 'branchTransfer'] || {};
    const markup = renderToStaticMarkup(<StockTransferDetails transfer={transfer} branches={branches} warehouses={warehouses} db={db} currentCompany={currentCompany} templateConfig={{ ...templateConfig, templateId: template }} />);
    const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((node) => node.outerHTML).join('');
    const printWindow = window.open('', '_blank');
    if (!printWindow) { notify.error('Allow pop-ups to print the transfer document.'); return; }
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${window.location.origin}/"><title>${String(transfer?.number || 'Transfer').replace(/[<>&]/g, '')}</title>${styles}<style>@page{size:A4;margin:12mm}body{margin:0;background:#fff!important}.transfer-approval-doc{border:0;box-shadow:none;max-width:none;min-height:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}</style></head><body>${markup}</body></html>`);
    printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
    printWindow.document.close();
  };

  const submitTransferOut = async (transfer) => {
    if (canonicalStatus(transfer) !== TRANSFER_STATUS.DRAFT || !isAtSource(transfer)) return false;
    const locked = blockIfClosed(db, companyId, transfer?.date, 'This stock transfer');
    if (locked) { notify.error(locked); return false; }
    const sourceWarehouseId = normalizeId(transfer?.sourceWarehouseId);
    const date = String(transfer?.date || '').trim();

    const lines = safeArray(transfer?.lines)
      .map((l) => ({ itemId: normalizeId(l?.itemId), qty: toNum(l?.qty || 0) }))
      .filter((l) => l.itemId && l.qty > 0);

    if (!sourceWarehouseId) {
      notify.error('From Warehouse is required');
      return false;
    }

    const summary = computeInventorySummaryByItemId({ db: inventoryDb, companyId: currentCompany?.id, fromDate: '', toDate: date, warehouseId: sourceWarehouseId });

    const requiredByItem = new Map();
    for (const line of lines) requiredByItem.set(line.itemId, toNum(requiredByItem.get(line.itemId)) + line.qty);
    for (const [itemId, quantity] of requiredByItem) {
      const row = summary.get(itemId);
      const available = toNum(row?.closingQty ?? 0);
      if (available + 0.0001 < quantity) {
        const itemName = safeArray(db?.items).find((item) => normalizeId(item?.id) === itemId)?.name || `Item ${itemId}`;
        const warehouseName = warehouseById.get(sourceWarehouseId)?.name || 'the source warehouse';
        notify.error(`Not enough ${itemName} in ${warehouseName}. Available: ${available}; required: ${quantity}.`);
        return false;
      }
    }

    /*
     * The IGST an inter-state movement carries, POSTED — not merely printed.
     *
     * A transfer between two GSTINs is a supply: the sending side owes
     * Output IGST and the receiving side claims Input IGST. Both sit in one
     * org's books here, so the entry is Dr Input IGST / Cr Output IGST for
     * the document's IGST — through the same journal engine as everything,
     * once per transfer (the journal id is kept on the transfer). Where the
     * chart has no IGST ledgers the figure stays document-only and says so,
     * rather than landing somewhere it does not belong.
     */
    const igstJournalPatch = (() => {
      if (transfer?.gstJournalId) return {};
      if (!transfer?.isInterState) return {};
      const itemsById = new Map(safeArray(db?.items).filter((i) => i.companyId === currentCompany?.id).map((i) => [normalizeId(i.id), i]));
      const igst = round2(toNum(transfer?.igstTotal) ||
        safeArray(transfer?.lines).reduce((sum, l) => {
          const item = itemsById.get(normalizeId(l?.itemId));
          const rate = toNum(l?.gstRate ?? item?.gstRate ?? 0);
          const taxable = toNum(l?.qty || 0) * toNum(l?.rate ?? item?.purchasePrice ?? 0);
          return sum + (taxable * rate) / 100;
        }, 0)
      );
      if (igst <= 0.005) return {};
      const chart = safeArray(db?.chartOfAccounts).filter((a) => a.companyId === currentCompany?.id);
      const inputIgst = chart.find((a) => /input\s*igst/i.test(String(a.name || '')));
      const outputIgst = chart.find((a) => /output\s*igst/i.test(String(a.name || '')));
      if (!inputIgst || !outputIgst) {
        notify.info('IGST on this transfer stays on the document — create Input IGST and Output IGST ledgers to post it.');
        return {};
      }
      return { igst, inputIgst, outputIgst, chart };
    })();

    if (igstJournalPatch.igst) {
      const { igst, inputIgst, outputIgst, chart } = igstJournalPatch;
      const lines2 = [
        { accountId: String(inputIgst.id), accountName: inputIgst.name, debit: igst, credit: 0 },
        { accountId: String(outputIgst.id), accountName: outputIgst.name, debit: 0, credit: igst },
      ];
      const ledgerPatch = await postJournalToLedger({
        chartRows: chart,
        entry: { date, narration: `IGST on transfer ${transfer?.number || ''}`.trim(), lines: lines2, branchId: String(transfer?.sourceBranchId || '') },
      });
      setDb((prev) => {
        const jid = ((prev.journalEntries || []).reduce((m, j) => Math.max(m, Number(j?.id || 0)), 0) || 0) + 1;
        return {
          ...prev,
          journalEntries: [
            ...(prev.journalEntries || []),
            {
              id: jid,
              companyId: currentCompany?.id,
              branchId: String(transfer?.sourceBranchId || ''),
              number: `TRF-${transfer?.number || transfer?.id}`,
              date,
              narration: `IGST on transfer ${transfer?.number || ''}`.trim(),
              lines: lines2,
              totalDebit: igst,
              totalCredit: igst,
              sourceTransferId: transfer?.id,
              createdAt: new Date().toISOString(),
              ...ledgerPatch,
            },
          ],
          stockTransfers: (prev.stockTransfers || []).map((t) =>
            normalizeId(t?.id) === normalizeId(transfer?.id) ? { ...t, gstJournalId: jid } : t
          ),
        };
      });
    }

    patchTransfer(transfer, { status: TRANSFER_STATUS.OUT, dispatchedAt: new Date().toISOString(), dispatchedById: actor?.id || '', dispatchedByName: actor?.name || '' });
    notify.success(
      `Transfer ${transfer?.number || ''} submitted — stock has left ${locationLabel(transfer, 'source')} and is awaiting approval at ${locationLabel(transfer, 'target')}.`
    );
    return true;
  };
  const autoSubmitHandled = useRef('');
  useEffect(() => {
    const id = normalizeId(autoSubmitTransfer?.id);
    if (!id || autoSubmitHandled.current === id) return;
    const saved = safeArray(db?.stockTransfers).find((t) => normalizeId(t?.id) === id);
    if (!saved) return;
    autoSubmitHandled.current = id;
    onAutoSubmitHandled?.();
    void submitTransferOut(saved);
  // The request is consumed once after the newly saved transfer is visible in the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSubmitTransfer?.id, db?.stockTransfers]);

  const MENU_WIDTH = 224; // w-56
  const MENU_HEIGHT_ESTIMATE = 340;

  const openRowMenu = async (id, rect) => {
    if (!rect) {
      setOpenMenu({ id, left: 0, top: 0 });
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padding = 8;

    let left = rect.right - MENU_WIDTH;
    left = Math.max(padding, Math.min(left, vw - MENU_WIDTH - padding));

    let top = rect.bottom + 8;
    if (top + MENU_HEIGHT_ESTIMATE > vh - padding) {
      top = rect.top - MENU_HEIGHT_ESTIMATE - 8;
    }

    setOpenMenu({ id, left, top });
  };

  const transferExportColumns = [
    { key: 'number', label: 'Transfer No.' },
    { key: 'date', label: 'Transfer Date' },
    { key: 'from', label: 'From Location / Warehouse', value: (r) => [r.sourceBranchName, r.sourceWarehouseName].filter(Boolean).join(' / ') },
    { key: 'to', label: 'To Location / Warehouse', value: (r) => [r.targetBranchName, r.targetWarehouseName].filter(Boolean).join(' / ') },
    { key: 'lines', label: 'Items', value: (r) => safeArray(r.lines).length },
    { key: 'sentQty', label: 'Transfer Qty', value: (r) => safeArray(r.lines).reduce((t, l) => t + toNum(l?.qty || 0), 0) },
    { key: 'value', label: 'Value', value: (r) => kindOf(r) === 'branch' ? toNum(r?.total) : '' },
    {
      key: 'receivedQty',
      label: 'Qty received',
      value: (r) =>
        safeArray(r.lines).reduce((t, l) => t + (l?.receivedQty === undefined || l?.receivedQty === null ? 0 : toNum(l.receivedQty)), 0),
    },
    { key: 'status', label: 'Status', value: (r) => statusForViewer(r) },
    { key: 'mismatchResolution', label: 'Resolution' },
    { key: 'reason', label: 'Reason' },
  ];

  /*
   * A transfer's life, as tabs. In transit is the one that matters: stock has
   * left one place and not arrived anywhere, so it belongs to nobody's shelf
   * until somebody at the far end confirms what turned up.
   */
  const TRANSFER_TABS = [
    { value: '', label: 'All', tone: 'all' },
    { value: TRANSFER_STATUS.DRAFT, label: 'Draft', tone: 'draft' },
    { value: TRANSFER_STATUS.OUT, label: 'In transit', tone: 'outstanding' },
    { value: TRANSFER_STATUS.IN, label: 'Received', tone: 'paid' },
    { value: TRANSFER_STATUS.SHORT, label: 'Short received', tone: 'overdue' },
    { value: TRANSFER_STATUS.CANCELLED, label: 'Cancelled', tone: 'cancelled' },
  ];
  const transferCounts = useMemo(() => {
    const counts = { '': transfersInScope.length };
    for (const t of transfersInScope) {
      const st = canonicalStatus(t);
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [transfersInScope]);

  /*
   * Quantities, not money: a transfer moves stock between two places the
   * business already owns, so nothing is bought or sold and no value changes
   * hands. What somebody wants to know is how much is still in transit.
   */
  const transferHeadline = useMemo(() => {
    let sent = 0;
    let received = 0;
    let inTransit = 0;
    let shortLines = 0;
    for (const t of transfersInScope) {
      const st = canonicalStatus(t);
      for (const l of safeArray(t.lines)) {
        const q = toNum(l?.qty || 0);
        const r = l?.receivedQty === undefined || l?.receivedQty === null ? 0 : toNum(l.receivedQty);
        sent += q;
        received += r;
        if (st === TRANSFER_STATUS.OUT) inTransit += q;
        if (st === TRANSFER_STATUS.SHORT && r < q) shortLines += 1;
      }
    }
    return { count: transfersInScope.length, sent, received, inTransit, shortLines };
  }, [transfersInScope]);

  if (customizingTransfer) {
    const voucherKey = kindOf(customizingTransfer) === 'branch' ? 'branchTransfer' : 'warehouseTransfer';
    return <InvoiceTemplateDesigner
      key={voucherKey}
      db={db}
      setDb={setDb}
      currentCompany={currentCompany}
      initialVoucherKey={voucherKey}
      lockedVoucherKey
      onBack={() => setCustomizingTransfer(null)}
      renderTransferPreview={({ config }) => <StockTransferDetails
        transfer={customizingTransfer}
        branches={branches}
        warehouses={warehouses}
        db={db}
        currentCompany={currentCompany}
        templateConfig={config}
      />}
    />;
  }

  const selectedTransfer = transfers.find(transfer => normalizeId(transfer.id) === documentId);
  if (selectedTransfer) return renderDocument(selectedTransfer);

  return (
    <DocumentListShell
      entity="stockTransfer"
      title={mode === 'branch' ? 'Location Transfers' : 'Warehouse Transfers'}
      company={currentCompany}
      search={{
        value: searchText,
        onChange: setSearchText,
        placeholder: 'Search transfers…',
        label: 'Search transfers',
      }}
      moreItems={[exportMenuItem('Export transfers')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: mode === 'branch' ? 'Location Transfers' : 'Warehouse Transfers',
          fileName: `${mode === 'branch' ? 'Location' : 'Warehouse'}_Transfers_${currentCompany?.name || 'company'}`,
          label: 'transfer(s)',
          columns: transferExportColumns,
          rows: filteredTransfers,
        });
      }}
      primary={
        <PermissionButton permission="INVENTORY::Stock Transfer::CREATE" onClick={openCreate} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New {mode === 'branch' ? 'Location Transfer' : 'Warehouse Transfer'}
        </PermissionButton>
      }
      savedView={{ filters: transferColFilters, scope: mode === 'branch' ? 'branchTransfers' : 'warehouseTransfers' }}
      tabs={TRANSFER_TABS}
      tabsLabel="Transfer status"
      statusValue={statusFilter}
      statusCounts={transferCounts}
      onStatusChange={setStatusFilter}
      tip={{
        storageKey: `neev.tip.transfers.${mode}`,
        Icon: Truck,
        text: 'Receive a transfer when the goods arrive.',
      }}
      above={
        pendingIn.length ? (
          <div className="space-y-1 border-b ui-border-c py-2">
              {pendingIn.map((t) => (
                <div key={normalizeId(t?.id)} className="flex items-center justify-between gap-3 px-3 py-1">
                  <div className="text-sm">
                    <span className="font-medium">{t?.number || 'Transfer'}</span>
                    <span className="ui-muted"> · from {t?.sourceWarehouseName || t?.sourceBranchName || '-'}</span>
                  </div>
                  <PermissionButton permission={kindOf(t) === 'branch' ? 'INVENTORY::Inter-location transfer::APPROVE' : 'INVENTORY::Stock Transfer::APPROVE'} onClick={() => openReceive(t)} className="ui-btn ui-btn-primary ui-btn-sm text-xs">
                    Receive
                  </PermissionButton>
                </div>
              ))}
          </div>
        ) : null
      }
    >
      <div className="ui-table-scroll">
          <table className="transaction-register ui-table ui-table-wide ui-table-sticky inventory-auto-table">
            <thead>
              <tr>
                <ColumnHeader label="Transfer No." col="number" state={transferColFilters} />
                <ColumnHeader label="Transfer Date" col="date" state={transferColFilters} />
                <ColumnHeader label="From Location / Warehouse" col="from" state={transferColFilters} />
                <ColumnHeader label="To Location / Warehouse" col="to" state={transferColFilters} />
                <ColumnHeader label="Items" col="items" state={transferColFilters} />
                <ColumnHeader label="Transfer Qty" col="quantity" state={transferColFilters} />
                <ColumnHeader label="Value" col="value" state={transferColFilters} />
                <ColumnHeader label="Status" col="status" state={transferColFilters} />
              </tr>
            </thead>
            <tbody className="ui-rows">
              {filteredTransfers.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <EmptyState
                      icon={Truck}
                      kind="new"
      title={transfersInScope.length ? 'No transfers match' : 'No stock transfers yet'}
                      description={
                        transfersInScope.length
                          ? 'Nothing in this status for the chosen period.'
                          : 'Moving stock between warehouses or locations starts with a transfer out; the receiving location confirms what arrived.'
                      }
                      routes={
                        transfersInScope.length || !canCreate
                          ? undefined
                          : [
                              {
                                label: 'Send stock out',
                                description: 'Pick where it goes and what is on the vehicle.',
                                onSelect: () => openCreate(),
                              },
                            ]
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredTransfers.map((t) => {
                  const status = statusForViewer(t, { atTarget: isAtTarget(t) });

                  const sb = branchById.get(normalizeId(t?.sourceBranchId)) || null;
                  const tb = branchById.get(normalizeId(t?.targetBranchId)) || null;
                  const sw = warehouseById.get(normalizeId(t?.sourceWarehouseId)) || null;
                  const tw = warehouseById.get(normalizeId(t?.targetWarehouseId)) || null;

                  const fromBranch = getBranchLabel(sb) || t?.sourceBranchName || '';
                  const fromWarehouse = getWarehouseLabel(sw) || t?.sourceWarehouseName || '';
                  const toBranch = getBranchLabel(tb) || t?.targetBranchName || '';
                  const toWarehouse = getWarehouseLabel(tw) || t?.targetWarehouseName || '';
                  const transferQty = safeArray(t?.lines).reduce((sum, line) => sum + toNum(line?.qty), 0);

                  return (
                    <tr
                      key={normalizeId(t?.id)}
                      className="ui-hover-sunken cursor-pointer" {...rowActionProps((_, rect) => openRowMenu(normalizeId(t?.id), rect))}
                      onClick={(e) => {
                        const el = e.target;
                        if (el?.closest?.('[data-transfer-action]')) return;
                        if (el?.closest?.('[data-transfer-menu]')) return;
                        openDocument(t);
                      }}
                    >
                      <td className="ui-col-meta px-4 py-2.5 font-medium"><button type="button" onClick={event => { event.stopPropagation(); openDocument(t); }}>{t?.number || '-'}</button></td>
                      <td className="ui-col-date px-4 py-2.5"><DocDate company={currentCompany} value={t?.date} /></td>
                      <td className="px-4 py-2.5"><span className="block font-medium">{fromBranch || '-'}</span><span className="block text-xs ui-muted">{fromWarehouse}</span></td>
                      <td className="px-4 py-2.5"><span className="block font-medium">{toBranch || '-'}</span><span className="block text-xs ui-muted">{toWarehouse}</span></td>
                      <td className="px-4 py-2.5 text-right">{safeArray(t?.lines).length}</td>
                      <td className="px-4 py-2.5 text-right">{formatNumber(transferQty, currentCompany)}</td>
                      <td className="px-4 py-2.5 text-right">{kindOf(t) === 'branch' ? formatMoney(t?.total || 0, currentCompany) : '—'}</td>
                      <td className="px-4 py-2.5">
                        <StatusPill status={status} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
      </div>
      <TableTotals
        count={filteredTransfers.length}
        totalCount={transfersInScope.length}
        noun="transfers"
        figures={[{ label: 'Units in transit', value: String(transferHeadline.inTransit) }]}
      />

        {openMenu?.id ? (
          <div
            ref={menuRef}
            className="fixed w-56 ui-surface border ui-border-c rounded-xl shadow-lg overflow-hidden"
            style={{ left: openMenu.left, top: openMenu.top, zIndex: 'var(--z-popover)' }}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            data-transfer-menu
          >
            {(() => {
              const t = transfers.find((x) => normalizeId(x?.id) === normalizeId(openMenu?.id));
              if (!t) return null;
              const status = canonicalStatus(t);
              const atSource = isAtSource(t);
              const atTarget = isAtTarget(t);
              const editable = status === TRANSFER_STATUS.DRAFT && atSource;
              const canSubmit = status === TRANSFER_STATUS.DRAFT && atSource;
              const canReceive = status === TRANSFER_STATUS.OUT && atTarget;
              const canResolve = status === TRANSFER_STATUS.SHORT && atTarget;
              const canReject = status === TRANSFER_STATUS.OUT && atTarget;
              const canCancel = status === TRANSFER_STATUS.DRAFT && atSource;

              return (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      openDocument(t);
                    }}
                    className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                  >
                    View / Print
                  </button>

                  {editable ? <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      openEdit(t);
                    }}
                    className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 ui-hover-sunken"
                  >
                    <Pencil size={16} className="ui-muted" />
                    <span>Edit</span>
                  </button> : null}

                  {canSubmit ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!atSource) return;
                        setOpenMenu(null);
                        submitTransferOut(t);
                      }}
                      disabled={!atSource}
      title={atSource ? undefined : `Only ${locationLabel(t, 'source')} can send this transfer out.`}
                      className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                        atSource ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed ui-surface'
                      }`}
                    >
                      <Check size={16} className={atSource ? 'ui-muted' : 'ui-subtle'} />
                      <span>Transfer Out</span>
                    </button>
                  ) : null}

                  {canReceive ? (
                    <PermissionButton
                      permission={kindOf(t) === 'branch' ? 'INVENTORY::Inter-location transfer::APPROVE' : 'INVENTORY::Stock Transfer::APPROVE'}
                      type="button"
                      onClick={() => {
                        if (!atTarget) return;
                        setOpenMenu(null);
                        openReceive(t);
                      }}
                      disabled={!atTarget}
      title={atTarget ? undefined : `Only ${locationLabel(t, 'target')} can approve this transfer.`}
                      className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                        atTarget ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed ui-surface'
                      }`}
                    >
                      <Check size={16} className={atTarget ? 'ui-muted' : 'ui-subtle'} />
                      <span>Approve — Transfer In</span>
                    </PermissionButton>
                  ) : null}

                  {canResolve ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          resolveMismatch(t, 'LOSS');
                        }}
                        className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                      >
                        Write off shortfall as loss
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          resolveMismatch(t, 'RETURN');
                        }}
                        className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                      >
                        Return shortfall to source
                      </button>
                    </>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      printTransfer(t);
                    }}
                    className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                  >
                    Print / Download
                  </button>

                  {canReject ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!atTarget) return;
                        setOpenMenu(null);
                        rejectTransfer(t);
                      }}
                      disabled={!atTarget}
      title={atTarget ? undefined : `Only ${locationLabel(t, 'target')} can reject this transfer.`}
                      className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${
                        atTarget ? 'ui-hover-sunken' : 'ui-subtle cursor-not-allowed ui-surface'
                      }`}
                    >
                      <X size={16} className={atTarget ? 'ui-muted' : 'ui-subtle'} />
                      <span>Reject</span>
                    </button>
                  ) : null}

                  {canCancel ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        cancelTransfer(t);
                      }}
                      className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                    >
                      Cancel
                    </button>
                  ) : null}

                  {editable ? <><div className="border-t ui-border-c" /><button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      removeTransfer(t);
                    }}
                    className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 ui-hover-sunken text-[rgb(var(--neg))]"
                  >
                    <Trash2 size={16} className="text-[rgb(var(--neg))]" />
                    <span>Delete</span>
                  </button></> : null}
                </>
              );
            })()}
          </div>
        ) : null}
    </DocumentListShell>
  );
};

export default StockTransfersList;
