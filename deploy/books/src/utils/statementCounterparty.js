import { ledgerBindings } from './ledgerBindings';
const list = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? '').trim();
const same = (a, b) => a != null && b != null && text(a) === text(b);
const kinds = { invoice: 'invoices', salesinvoice: 'invoices', bill: 'bills', purchasebill: 'bills', expense: 'expenses', creditnote: 'creditNotes', debitnote: 'debitNotes', payment: 'payments', receipt: 'payments', journalentry: 'journalEntries', journal: 'journalEntries', cashbank: 'bankTransactions' };
export function statementSource(db, companyId, row) {
  const key = text(row.voucherKey || row.meta?.voucherKey).toLowerCase().replace(/[^a-z]/g, '');
  const id = row.voucherId ?? row.meta?.voucherId;
  const collection = kinds[key];
  const document = list(db?.[collection]).find(doc => same(doc.companyId, companyId) && same(doc.id, id));
  return { document, collection };
}
const auxiliary = account => /(?:^|[ _-])(gst|cgst|sgst|igst|tds|tcs|rounding|round off|round-off)(?:$|[ _-])/i.test(`${account?.controlKind || ''} ${account?.name || ''}`) || /^(CGST|SGST|IGST|TDS|TCS)_/i.test(account?.controlKind || '');

/** Select the main opposite ledger; tax/rounding lines stay in the entry detail. */
export function primaryOppositeLedger(lines, targetId, accounts, partyAccountIds = []) {
  const accountMap = new Map(accounts.map(account => [text(account.id), account]));
  const { resolve } = ledgerBindings(accounts);
  lines = list(lines).map(line => ({ ...line, accountId: resolve(line.accountId || line.ledgerId || line.ledgerAccountId, line) || line.accountId || line.ledgerId }));
  const own = list(lines).filter(line => same(line.accountId ?? line.ledgerId, targetId));
  const debit = own.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const credit = own.reduce((sum, line) => sum + Number(line.credit || 0), 0);
  let candidates = list(lines).filter(line => !same(line.accountId ?? line.ledgerId, targetId) && (Number(line.debit || 0) || Number(line.credit || 0)));
  const opposite = candidates.filter(line => debit >= credit ? Number(line.credit || 0) > 0 : Number(line.debit || 0) > 0);
  if (opposite.length) candidates = opposite;
  const business = candidates.filter(line => !auxiliary(accountMap.get(text(line.accountId ?? line.ledgerId)) || { name: line.accountName || line.ledgerName }));
  if (business.length) candidates = business;
  const first = candidates.find(line => partyAccountIds.some(id => same(id, line.accountId ?? line.ledgerId))) || candidates[0];
  return first ? accountMap.get(text(first.accountId ?? first.ledgerId))?.name || first.accountName || first.ledgerName || '' : '';
}

export function statementPrimaryLedger(db, companyId, targetId, row) {
  const accounts = list(db.chartOfAccounts).filter(account => same(account.companyId, companyId));
  const parties = [...list(db.customers), ...list(db.vendors)].filter(party => same(party.companyId, companyId));
  const target = accounts.find(account => same(account.id, targetId));
  const { document, collection } = statementSource(db, companyId, row);
  let source = document;
  let sourceCollection = collection;
  if (collection === 'journalEntries' && document?.sourceType && document?.sourceId) {
    const linkedCollection = kinds[text(document.sourceType).toLowerCase().replace(/[^a-z]/g, '')];
    const linked = list(db[linkedCollection]).find(doc => same(doc.companyId, companyId) && [doc.id, doc.backendDocId, doc.backendInvoiceId].some(id => same(id, document.sourceId)));
    if (linked) { source = linked; sourceCollection = linkedCollection; }
  }
  let party;
  if (source?.customerId != null) party = list(db.customers).find(party => same(party.companyId, companyId) && [party.id, party.backendPartyId].some(id => same(id, source.customerId)));
  if (source?.vendorId != null) party = list(db.vendors).find(party => same(party.companyId, companyId) && [party.id, party.backendPartyId].some(id => same(id, source.vendorId)));
  if (!party && row.partyId != null) {
    const partyRows = String(row.partyType).toLowerCase() === 'vendor' ? db.vendors : db.customers;
    party = list(partyRows).find(candidate => same(candidate.companyId, companyId) && [candidate.id, candidate.backendPartyId].some(id => same(id, row.partyId)));
  }
  const partyName = party?.displayName || party?.name || source?.customerName || source?.vendorName || row.partyName || '';
  const control = /^(AR|AP)$/.test(target?.controlKind || '') || /^(accounts receivable|accounts payable|sundry debtors|sundry creditors)$/i.test(target?.name || '');
  const targetIsParty = party?.accountId ? same(party.accountId, targetId) : control;
  if (partyName && !targetIsParty) return partyName;
  if (collection === 'journalEntries') return primaryOppositeLedger(document?.lines, targetId, accounts, parties.map(party => party.accountId)) || row.particulars;
  if (targetIsParty && ['invoices', 'creditNotes', 'bills', 'debitNotes', 'expenses'].includes(sourceCollection)) {
    const candidateIds = list(source?.lines || source?.items).map(line => line.accountId || line.ledgerId).filter(id => id && !same(id, targetId));
    const explicit = candidateIds.map(id => accounts.find(account => same(account.id, id))).find(account => account && !auxiliary(account));
    const salesSide = ['invoices', 'creditNotes'].includes(sourceCollection);
    const fallback = accounts.find(account => salesSide ? /^(sales revenue|sales accounts|sales)$/i.test(account.name) : sourceCollection === 'expenses' ? /^operating expenses$/i.test(account.name) : /^purchase accounts$/i.test(account.name));
    if (explicit || fallback) return (explicit || fallback).name;
  }
  if (sourceCollection === 'payments') {
    const bankId = source?.cashBankAccountId;
    if (!same(bankId, targetId)) return accounts.find(account => same(account.id, bankId))?.name || row.cashBank || row.particulars;
    const allocations = list(source.ledgerAllocations).map(line => ({ accountId: line.ledgerId, debit: Number(line.amount), credit: 0 }));
    return primaryOppositeLedger([...allocations, { accountId: bankId, credit: Number(source.amount) }], targetId, accounts, parties.map(party => party.accountId)) || row.particulars;
  }
  return row.particulars;
}
