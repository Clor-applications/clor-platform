const collections = { invoices: 'invoice', bills: 'bill', expenses: 'expense', journalEntries: 'journal', payments: 'payment', creditNotes: 'creditNote', debitNotes: 'debitNote', estimates: 'estimate', salesOrders: 'salesOrder', purchaseOrders: 'purchaseOrder', deliveryChallans: 'deliveryChallan', stockTransfers: 'stockTransfer', branchTransfers: 'branchTransfer', warehouseTransfers: 'warehouseTransfer', stockAdjustments: 'stockAdjustment' };
const list = value => Array.isArray(value) ? value : [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const typeOf = (collection, row) => collection === 'stockAdjustments' && row.kind === 'inventoryJournal' ? 'inventoryJournal' : collection === 'stockTransfers' ? (String(row.sourceBranchId) === String(row.targetBranchId) ? 'warehouseTransfer' : 'branchTransfer') : collection === 'payments' && (row.direction === 'IN' || row.voucherType === 'receipt') ? 'receipt' : collections[collection];
const serverId = row => row?.backendInvoiceId || row?.backendBillId || row?.backendExpenseId || row?.backendDocId || row?.backendJournalEntryId || row?.backendPaymentId || row?.backendTransferId;
const key = row => `${row.companyId}:${row.id}`;

// Preserve actual local mutations; never manufacture earlier edits from current state.
export function recordLocalActivities(previous, next, actor = {}, at = new Date().toISOString()) {
 const history = [...list(previous.documentActivityHistory)];
 const push = (collection, row, action, message, metadata = {}) => history.push({ id: `local:${collection}:${row.id}:${at}:${history.length}`, documentType: typeOf(collection, row), documentId: String(row.id), companyId: row.companyId, branchId: row.branchId, action, message, at, by: { name: actor.name || 'Unknown user' }, metadata: { ...metadata, source: 'local-record' } });
 for (const collection of Object.keys(collections)) {
  if (previous[collection] === next[collection]) continue;
  const before = new Map(list(previous[collection]).map(row => [key(row), row]));
  const after = new Map(list(next[collection]).map(row => [key(row), row]));
  for (const [id, row] of after) {
   const old = before.get(id);
   if (serverId(row)) continue;
   if (!old) push(collection, row, 'CREATE', `${typeOf(collection, row)} created.`);
   else {
    const changes = {};
    for (const field of new Set([...Object.keys(old), ...Object.keys(row)])) {
     if (/^(paidAmount|balance|remainingAmount|updatedAt|syncedAt)$/.test(field) || field.startsWith('backend')) continue;
     if (!same(old[field], row[field])) changes[field] = { from: old[field], to: row[field] };
    }
    if (Object.keys(changes).length) push(collection, row, changes.status && Object.keys(changes).length === 1 ? 'STATUS' : 'UPDATE', `${typeOf(collection, row)} updated.`, { changes });
   }
  }
  for (const [id, row] of before) if (!after.has(id) && !serverId(row)) push(collection, row, 'DELETE', `${typeOf(collection, row)} deleted.`);
 }
 return history.length ? { ...next, documentActivityHistory: history } : next;
}

export function localDocumentActivities(db, companyId, documentType, documentId) {
 const collection = Object.keys(collections).find(name => collections[name] === documentType) || (documentType === 'receipt' ? 'payments' : documentType === 'inventoryJournal' ? 'stockAdjustments' : '');
 const records = ['branchTransfer', 'warehouseTransfer', 'stockTransfer'].includes(documentType) ? [...list(db[collection]), ...list(db.stockTransfers)] : list(db[collection]);
 const row = records.find(item => String(item.id) === String(documentId) && String(item.companyId) === String(companyId));
 if (!row || serverId(row)) return [];
 const events = list(db.documentActivityHistory).filter(entry => String(entry.companyId) === String(companyId) && entry.documentType === documentType && String(entry.documentId) === String(documentId));
 if (!events.some(event => event.action === 'CREATE')) {
  const sample = row.sampleScenarioKey && list(db.sampleScenarioSets).find(set => set.key === row.sampleScenarioKey && String(set.companyId) === String(companyId));
  const at = row.createdAt || sample?.createdAt;
  if (at) events.push({ id: `local-created:${documentType}:${row.id}`, action: 'CREATE', at, by: { name: row.createdByName || (sample ? 'Sample data' : 'Unknown user') }, message: sample ? 'Sample document generated.' : '', metadata: { source: 'local-record', sample: Boolean(sample) } });
 }
 for (const payment of list(db.payments).filter(item => String(item.companyId) === String(companyId))) {
  const allocations = list(payment.allocations).filter(allocation => allocation.voucherType === documentType && String(allocation.voucherId) === String(documentId));
  if (!allocations.length) continue;
  const history = list(db.documentActivityHistory).filter(entry => String(entry.companyId) === String(companyId) && String(entry.documentId) === String(payment.id) && ['receipt', 'payment'].includes(entry.documentType));
  const creation = history.find(entry => entry.action === 'CREATE');
  const at = payment.createdAt || creation?.at || payment.date;
  if (!at) continue;
  const receipt = payment.direction === 'IN' || payment.voucherType === 'receipt';
  events.push({ id: `local-allocation:${payment.id}:${documentId}`, action: 'PAYMENT_ALLOCATED', at, by: creation?.by || { name: payment.createdByName || (payment.sampleScenarioKey ? 'Sample data' : 'Unknown user') }, message: `${receipt ? 'Receipt' : 'Payment'} ${payment.number || payment.receiptNo || ''} · ${allocations.reduce((sum, allocation) => sum + Number(allocation.amount || 0), 0)} allocated${at.length === 10 ? ' (transaction date; recording time unavailable)' : ''}.`, metadata: { source: 'local-record', dateOnly: at.length === 10 } });
 }
 return events.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
