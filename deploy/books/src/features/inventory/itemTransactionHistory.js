import { buildItemStockLedger } from '../../utils/inventory';
const list = value => Array.isArray(value) ? value : [];
const labels = { bill: 'Purchase', invoice: 'Sales', debitNote: 'Debit note', creditNote: 'Credit note', stockAdjustment: 'Stock adjustment', inventoryJournal: 'Inventory Journal' };
const collections = { bill: 'bills', invoice: 'invoices', debitNote: 'debitNotes', creditNote: 'creditNotes', stockTransfer: 'stockTransfers', stockAdjustment: 'stockAdjustments', inventoryJournal: 'stockAdjustments' };

function transferLabel(document, warehouses) {
 const source = document?.sourceBranchId || warehouses.find(row => String(row.id) === String(document?.sourceWarehouseId))?.branchId;
 const target = document?.targetBranchId || warehouses.find(row => String(row.id) === String(document?.targetWarehouseId))?.branchId;
 return document?.transferType === 'branch' || (source && target && String(source) !== String(target))
  ? 'Location transfer' : 'Warehouse transfer';
}

export function buildItemTransactionHistory({ db, companyId, itemId, ...filters }) {
 const ledger = buildItemStockLedger({ db, companyId, itemId, ...filters });
 const warehouses = list(db.warehouses).filter(row => !row.companyId || String(row.companyId) === String(companyId));
 const rows = ledger.rows.filter(row => Object.hasOwn(collections, row.voucherType)).map((movement, index) => {
  const document = list(db[collections[movement.voucherType]]).find(doc => String(doc.companyId) === String(companyId) && String(doc.id) === String(movement.voucherId));
  const warehouse = list(db.warehouses).find(row => (!row.companyId || String(row.companyId) === String(companyId)) && String(row.id) === String(movement.warehouseId));
  const branchId = warehouse?.branchId || document?.branchId;
  const location = list(db.branches).find(row => (!row.companyId || String(row.companyId) === String(companyId)) && String(row.id) === String(branchId));
  const customerSide = ['invoice', 'creditNote'].includes(movement.voucherType);
  const partyId = customerSide ? document?.customerId || document?.partyId : document?.vendorId || document?.partyId;
  const parties = list(customerSide ? db.customers : db.vendors).filter(party => String(party.companyId) === String(companyId));
  const party = parties.find(party => [party.id, party.backendPartyId].some(id => id != null && String(id) === String(partyId)));
  return { ...movement, id: `${movement.voucherType}:${movement.voucherId}:${movement.warehouseId}:${index}`, document, typeLabel: movement.voucherType === 'stockTransfer' ? transferLabel(document, warehouses) : labels[movement.voucherType], refNo: document?.refNo || document?.referenceNo || '', refDate: document?.refDate || document?.referenceDate || '', status: document?.status || '', partyName: document?.customerName || document?.vendorName || document?.partyName || party?.displayName || party?.name || '', warehouseName: warehouse?.name || document?.warehouseName || '', locationName: location?.name || location?.branchName || '', note: movement.voucherNote || document?.notes || document?.narration || '' };
 });
 return { ...ledger, rows, closingQty: ledger.rows.at(-1)?.balanceQty ?? ledger.openingQty };
}
