import { isPostedPartyDocument, matchesPartyDocument } from '../../utils/partyStanding';

import { primaryOppositeLedger } from '../../utils/statementCounterparty';
const list = value => Array.isArray(value) ? value : [];
const money = value => Math.round((Number(value) || 0) * 100) / 100;
const same = (a, b) => a != null && b != null && String(a) === String(b);
const posted = row => isPostedPartyDocument(row) && !['pending', 'submitted'].includes(String(row.status || '').trim().toLowerCase());

// A party statement uses debit-positive balances, for customers and vendors alike.
export function buildPartyLedger(db, companyId, party, kind = 'customer') {
  const vendor = kind === 'vendor';
  const partyKey = vendor ? 'vendorId' : 'customerId';
  const rows = [];
  const companyRows = key => list(db?.[key]).filter(row => same(row.companyId, companyId) && posted(row));
  const documents = new Set();
  const accounts = list(db?.chartOfAccounts).filter(row => same(row.companyId, companyId));
  const accountName = id => accounts.find(account => same(account.id, id))?.name || '';
  const namedAccount = (names, type) => accounts.find(account => names.includes(String(account.name || '').toLowerCase()))?.name || accounts.find(account => String(account.type).toLowerCase() === type)?.name || '';
  const sales = namedAccount(['sales accounts', 'sales revenue', 'sales'], 'income') || 'Sales';
  const purchases = namedAccount(['purchase accounts', 'purchases'], '') || 'Purchases';
  const cashBankName = row => accountName(row.cashBankAccountId || row.ledgerAccountId) || row.ledgerAccountName || row.cashBankAccountName || row.bankAccountName || (String(row.mode).toLowerCase() === 'cash' ? namedAccount(['cash'], '') : '') || 'Cash / Bank';
  const documentParticulars = (row, collection) => {
    const ledgerNames = [...new Set(list(row.lines || row.items).filter(line => !same(line.accountId || line.ledgerId, party.accountId)).map(line => accountName(line.accountId || line.ledgerId)).filter(Boolean))];
    return ledgerNames.find(name => !/\b(gst|cgst|sgst|igst|tds|tcs|rounding)\b/i.test(name)) || ledgerNames[0] || accountName(row.accountId || row.ledgerId) || (['invoices', 'creditNotes'].includes(collection) ? sales : collection === 'expenses' ? 'Expenses' : purchases);
  };
  const add = (row, type, debit, credit, key, particulars = '') => {
    debit = money(debit); credit = money(credit);
    if (!debit && !credit) return;
    rows.push({ id: `${key}-${row.id}`, date: row.date || row.paymentDate || row.issueDate || row.createdAt || '', number: row.number || row.receiptNo || row.voucherNo || row.reference || '—', type, particulars, voucherKey: ({ invoices: 'invoice', bills: 'bill', expenses: 'expense', creditNotes: 'creditNote', debitNotes: 'debitNote', payments: 'payment', journals: 'journalEntry', bank: 'cashBank' })[key], voucherId: row.id, description: row.narration || row.notes || row.description || '', debit, credit });
  };
  const documentTypes = vendor ? [['bills', 'Bill', false], ['expenses', 'Expense', false], ['debitNotes', 'Debit note', true]] : [['invoices', 'Invoice', true], ['creditNotes', 'Credit note', false]];
  for (const [collection, type, debit] of documentTypes) {
    for (const row of companyRows(collection).filter(row => matchesPartyDocument(row, party, partyKey))) {
      const total = Number(row.total ?? row.amount ?? row.grandTotal ?? 0) - (vendor && ['bills', 'expenses'].includes(collection) ? Number(row.tdsAmount || 0) : 0);
      add(row, type, debit ? total : 0, debit ? 0 : total, collection, documentParticulars(row, collection));
      if (row.number) documents.add(String(row.number));
    }
  }
  const accountId = party.accountId;
  for (const row of companyRows('payments')) {
    const allocations = list(row.ledgerAllocations).filter(line => accountId != null && same(line.ledgerId, accountId));
    let matches = matchesPartyDocument(row, party, partyKey);
    if (!matches && !row[partyKey]) {
      const collection = String(row.voucherType || '').toLowerCase() === 'expense' ? 'expenses' : vendor ? 'bills' : 'invoices';
      matches = list(db?.[collection]).some(doc => same(doc.companyId, companyId) && same(doc.id, row.voucherId) && matchesPartyDocument(doc, party, partyKey));
    }
    if (!allocations.length && !matches) continue;
    // Ledger allocations are the actual party amount, not the entire bank voucher.
    const value = allocations.length ? allocations.reduce((sum, line) => sum + money(line.amount), 0) : money(row.amount ?? row.total);
    const incoming = String(row.direction || (vendor ? 'out' : 'in')).toLowerCase() === 'in';
    add(row, incoming ? 'Receipt' : 'Payment', incoming ? 0 : value, incoming ? value : 0, 'payments', cashBankName(row));
    if (row.number) documents.add(String(row.number));
  }
  // Include manual journal and direct bank postings to the party's own ledger.
  if (accountId != null) {
    for (const row of companyRows('journalEntries')) {
      if (row.sourceId || row.sourceDocumentId || documents.has(String(row.number || row.voucherNo || ''))) continue;
      const lines = list(row.lines).filter(line => same(line.accountId ?? line.ledgerId, accountId));
      add(row, 'Journal', lines.reduce((sum, line) => sum + money(line.debit), 0), lines.reduce((sum, line) => sum + money(line.credit), 0), 'journals', primaryOppositeLedger(row.lines, accountId, accounts, [...list(db.customers), ...list(db.vendors)].filter(party => same(party.companyId, companyId)).map(party => party.accountId)) || 'Journal');
    }
    for (const row of companyRows('bankTransactions')) {
      if (row.linkedPaymentId || !same(row.ledgerId, accountId)) continue;
      const incoming = String(row.direction).toLowerCase() === 'in';
      add(row, incoming ? 'Receipt' : 'Payment', incoming ? 0 : row.amount, incoming ? row.amount : 0, 'bank', cashBankName(row));
    }
  }
  const openingValue = money(party.openingBalance);
  const opening = String(party.openingBalanceType || (vendor ? 'CR' : 'DR')).toUpperCase() === 'CR' ? -openingValue : openingValue;
  let running = opening;
  let debit = 0; let credit = 0;
  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id.localeCompare(b.id));
  const statement = rows.map(row => {
    debit = money(debit + row.debit); credit = money(credit + row.credit);
    running = money(running + row.debit - row.credit);
    return { ...row, balance: running };
  });
  return { opening, debit, credit, closing: running, rows: statement };
}
