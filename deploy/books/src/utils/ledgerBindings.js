const list = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? '').trim();
const lower = value => text(value).toLowerCase();
export const ledgerDocumentPosted = row => !['draft', 'cancelled', 'canceled', 'void', 'rejected', 'pending', 'pending_approval', 'submitted', 'reversed'].includes(lower(row?.status));
export function ledgerBindings(accounts) {
  const aliases = new Map();
  for (const account of accounts) for (const id of [account.id, account.serverLedgerAccountId, account.backendLedgerId, account.backendAccountId, account.ledgerAccountId]) if (text(id)) aliases.set(text(id), String(account.id));
  const unique = (field, value) => { const matches = accounts.filter(account => lower(account[field]) === lower(value)); return value && matches.length === 1 ? String(matches[0].id) : ''; };
  const resolve = (value, line = {}) => aliases.get(text(value)) || aliases.get(text(line.serverLedgerAccountId || line.ledgerAccountId)) || unique('name', line.accountName || line.ledgerName) || unique('code', line.accountCode) || '';
  const control = (kind, names = []) => String(accounts.find(account => lower(account.controlKind) === lower(kind))?.id || accounts.find(account => names.some(name => lower(account.name) === lower(name)))?.id || '');
  return { resolve, control };
}

/** Convert each saved allocation to its actual ledger; do not silently redirect an explicit ID. */
export function paymentLedgerLines(payment, { resolve, control, bankId, partyAccountId, incoming }) {
  const amount = Number(payment.amount || 0);
  const deductions = [
    [payment.tdsLedgerId || control(incoming ? 'TDS_RECEIVABLE' : 'TDS_PAYABLE', [incoming ? 'TDS Receivable' : 'TDS Payable']), Number(payment.tdsAmount || 0)],
    [control('BANK_CHARGES', ['Bank Charges']), Number(payment.bankCharges || 0)],
    [control('EXPENSES', ['Operating Expenses', 'Other Charges']), Number(payment.otherCharges || 0)],
  ];
  const deductionTotal = deductions.reduce((sum, [, value]) => sum + value, 0);
  const net = payment.netCashAmount ?? payment.netCash;
  const cash = net != null ? Number(net) : payment.hydratedFromServer ? amount : Math.max(0, amount - deductionTotal);
  const gross = net != null || !payment.hydratedFromServer ? amount : amount + deductionTotal;
  const allocations = list(payment.ledgerAllocations).filter(line => Number(line.amount) > 0);
  const allocated = allocations.reduce((sum, line) => sum + Number(line.amount), 0);
  const counters = allocations.map(line => ({ id: resolve(line.ledgerId || line.accountId, line), amount: Number(line.amount), description: line.description }));
  const remainder = Math.round((gross - allocated) * 100) / 100;
  if (remainder > 0.005 && partyAccountId) counters.push({ id: partyAccountId, amount: remainder });
  if (!bankId || counters.some(line => !line.id) || (remainder > 0.005 && !partyAccountId) || remainder < -0.005 || deductions.some(([id, value]) => value && !resolve(id))) return null;
  const lines = counters.map(line => ({ accountId: line.id, debit: incoming ? 0 : line.amount, credit: incoming ? line.amount : 0, description: line.description }));
  lines.push({ accountId: bankId, debit: incoming ? cash : 0, credit: incoming ? 0 : cash });
  for (const [id, value] of deductions) if (value) lines.push({ accountId: resolve(id), debit: incoming ? value : 0, credit: incoming ? 0 : value });
  return lines;
}


/** Backend IDs take priority; legacy browser-number references need an exact party name match. */
export function resolveLedgerParty(db, companyId, source, receivable, linePartyId) {
  const parties = list(receivable ? db.customers : db.vendors).filter(party => Number(party.companyId) === Number(companyId));
  const id = linePartyId || (receivable ? source.customerId : source.vendorId) || source.partyId;
  const backend = parties.find(party => party.backendPartyId && text(party.backendPartyId) === text(id));
  if (backend) return backend;
  const name = lower(receivable ? source.customerName || source.partyName : source.vendorName || source.partyName);
  const named = name ? parties.filter(party => [party.displayName, party.name].some(value => lower(value) === name)) : [];
  if (named.length === 1 && (source.hydratedFromServer || !id)) return named[0];
  return parties.find(party => text(party.id) === text(id));
}

/** A pure read of actual posted source journals, shared by balances and statements. */
export function canonicalLedgerProjection(db, companyId) {
  const accounts = list(db.chartOfAccounts).filter(account => Number(account.companyId) === Number(companyId));
  const { resolve, control } = ledgerBindings(accounts);
  const descriptors = { SALES_INVOICE: ['invoice', 'invoices', 'backendInvoiceId'], INVOICE: ['invoice', 'invoices', 'backendInvoiceId'], BILL: ['bill', 'bills', 'backendDocId'], PURCHASE_BILL: ['bill', 'bills', 'backendDocId'], EXPENSE: ['expense', 'expenses', 'backendDocId'], CREDIT_NOTE: ['creditNote', 'creditNotes', 'backendDocId'], DEBIT_NOTE: ['debitNote', 'debitNotes', 'backendDocId'], RECEIPT: ['receipt', 'payments', 'backendPaymentId'], PAYMENT: ['payment', 'payments', 'backendPaymentId'], BANK_BOOK: ['cashBank', 'bankTransactions', 'backendBankEntryId'] };
  const entries = [], keys = new Set(), seen = new Set();
  for (const entry of list(db.postedLedgerEntries)) {
    if (Number(entry.companyId) !== Number(companyId) || (!ledgerDocumentPosted(entry) && lower(entry.status) !== 'reversed')) continue;
    if (entry.id && seen.has(String(entry.id))) continue;
    const descriptor = descriptors[String(entry.sourceDocType || '').toUpperCase()];
    const [key, collection, backendId] = descriptor || ['journalEntry', 'journalEntries', 'backendEntryId'];
    const source = list(db[collection]).find(doc => Number(doc.companyId) === Number(companyId) && doc[backendId] && String(doc[backendId]) === String(descriptor ? entry.sourceDocId || '' : entry.id)) || { id: `server:${entry.id}`, number: entry.sourceNumber || entry.entryNo, date: entry.date, branchId: entry.branchId, customerName: entry.sourcePartyName, vendorName: entry.sourcePartyName, partyName: entry.sourcePartyName, partyId: entry.sourcePartyId, hydratedFromServer: true };
    const lines = list(entry.lines).map(line => {
      let id = resolve(line.ledgerAccountId, { ...line, accountName: line.ledgerAccount?.name, accountCode: line.ledgerAccount?.code });
      const account = accounts.find(account => String(account.id) === id);
      const receivable = id === control('AR', ['Accounts Receivable', 'Sundry Debtors']) || account?.controlKind === 'AR';
      const payable = id === control('AP', ['Accounts Payable', 'Sundry Creditors']) || account?.controlKind === 'AP';
      if (receivable || payable) {
        const party = resolveLedgerParty(db, companyId, source, receivable, line.partyId);
        id = resolve(party?.accountId) || id;
      }
      return { ...line, accountId: id };
    });
    if (!lines.length || lines.some(line => !line.accountId)) continue;
    if (entry.id) seen.add(String(entry.id));
    keys.add(`${key}:${source.id}`);
    entries.push({ entry, key, source, lines });
  }
  return { entries, keys };
}
