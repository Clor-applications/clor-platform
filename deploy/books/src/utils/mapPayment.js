const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * A payment as the browser's books store one.
 *
 * `reconciled` comes across because the reconciliation screen reads it: a
 * payment already tied off against a statement must not be offered again on
 * the next machine that opens the book.
 */
export const mapPayment = (p, companyId) => ({
  companyId,
  backendPaymentId: p.id,
  id: p.id,
  number: p.number || '',
  date: String(p.date || '').slice(0, 10),
  voucherType: String(p.direction || '').toUpperCase() === 'RECEIPT' ? 'receipt' : 'payment',
  direction: String(p.direction).toUpperCase() === 'RECEIPT' ? 'IN' : 'OUT',
  status: p.status || 'POSTED',
  receiptNo: String(p.direction).toUpperCase() === 'RECEIPT' ? p.number || '' : '',
  allocatedAmount: (p.allocations || []).reduce((sum, line) => sum + num(line.amount), 0),
  advanceAmount: Math.max(0, num(p.amount) + (p.deductions || []).reduce((sum, line) => sum + num(line.amount), 0) - (p.allocations || []).reduce((sum, line) => sum + num(line.amount), 0)),
  ledgerAccountName: p.ledgerAccountName || '',
  ledgerControlKind: p.ledgerControlKind || '',
  mode: p.mode || '',
  reference: p.instrumentRef || '',
  referenceDate: p.instrumentDate || '',
  currency: p.currency || '',
  branchId: p.branchId || '',
  partyId: p.partyId || '',
  partyType: p.partyType || '',
  customerId: String(p.partyType).toUpperCase() === 'CUSTOMER' ? p.partyId || '' : '',
  vendorId: String(p.partyType).toUpperCase() === 'VENDOR' ? p.partyId || '' : '',
  allocations: Array.isArray(p.allocations) ? p.allocations : [],
  ledgerAllocations: Array.isArray(p.ledgerAllocations) ? p.ledgerAllocations.map(line => ({ ...line, ledgerId: line.ledgerAccountId, serverLedgerAccountId: line.ledgerAccountId })) : [],
  deductions: Array.isArray(p.deductions) ? p.deductions : [],
  tdsAmount: num((p.deductions || []).filter(line => line.kind === 'TDS').reduce((sum, line) => sum + num(line.amount), 0)),
  bankCharges: num((p.deductions || []).filter(line => line.kind === 'BANK_CHARGES').reduce((sum, line) => sum + num(line.amount), 0)),
  otherCharges: num((p.deductions || []).filter(line => line.kind === 'OTHER').reduce((sum, line) => sum + num(line.amount), 0)),
  netCashAmount: num(p.amount),
  netCash: num(p.amount),
  amount: num(p.amount) + (p.deductions || []).reduce((sum, line) => sum + num(line.amount), 0),
  partyName: p.partyName || '',
  customerName: String(p.partyType || '') === 'CUSTOMER' ? p.partyName || '' : '',
  vendorName: String(p.partyType || '') === 'VENDOR' ? p.partyName || '' : '',
  ledgerAccountId: p.ledgerAccountId || '',
  notes: p.notes || '',
  reconciled: p.reconciled === true,
  bankDate: p.bankDate || null,
  statementRef: p.statementRef || '',
  createdAt: p.createdAt,
  hydratedFromServer: true,
});
