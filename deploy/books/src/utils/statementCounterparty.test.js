import { expect, it } from 'vitest';
import { buildLedgerStatement } from '../data/db';
import { primaryOppositeLedger, statementPrimaryLedger } from './statementCounterparty';
const companyId = 1;
const accounts = [
  { id: 'bank', companyId, name: 'Main Bank', type: 'Asset' },
  { id: 'ar', companyId, name: 'Accounts Receivable', code: '1100', controlKind: 'AR', type: 'Asset' },
  { id: 'ap', companyId, name: 'Accounts Payable', code: '2000', controlKind: 'AP', type: 'Liability' },
  { id: 'sales', companyId, name: 'Sales Revenue', type: 'Income' },
  { id: 'purchase', companyId, name: 'Purchase Accounts', type: 'Expense' },
  { id: 'gst', companyId, name: 'Output IGST', type: 'Liability' },
  { id: 'tds', companyId, name: 'TDS Payable', type: 'Liability' },
  { id: 'abc', companyId, name: 'Mr. ABC', type: 'Liability' },
];
const db = { chartOfAccounts: accounts, customers: [{ id: 2, companyId, name: 'Mr. XYZ' }], vendors: [{ id: 3, companyId, name: 'Mr. ABC', accountId: 'abc' }], invoices: [{ id: 4, companyId, number: 'INV-4', date: '2026-12-09', status: 'Unpaid', customerId: 2, subtotal: 100, igstTotal: 18 }], bills: [], payments: [{ id: 5, companyId, direction: 'out', vendorId: 3, cashBankAccountId: 'bank', amount: 100 }], journalEntries: [] };
it('shows customer name on sales and tax statements, keeping amounts and original detail', () => {
  const sales = buildLedgerStatement(db, 1, 'sales').rows[0];
  expect(sales.particulars).toBe('Mr. XYZ');
  expect(sales.detailParticulars).toBe('Accounts Receivable');
  expect(sales.credit).toBe(100);
  expect(buildLedgerStatement(db, 1, 'gst').rows[0].particulars).toBe('Mr. XYZ');
});
it('shows the main business ledger when viewing the party control account', () => {
  const rows = buildLedgerStatement(db, 1, 'ar').rows;
  expect(rows.every(row => row.particulars === 'Sales Revenue')).toBe(true);
  expect(rows.map(row => row.detailParticulars)).toContain('Output IGST');
  expect(rows.at(-1).runningBalance).toBe(118);
});
it('shows ABC on a bank payment and bank on ABC statement', () => {
  expect(buildLedgerStatement(db, 1, 'bank').rows[0].particulars).toBe('Mr. ABC');
  expect(buildLedgerStatement(db, 1, 'abc').rows[0].particulars).toBe('Main Bank');
});
it('selects the primary opposite ledger in a journal regardless of tax ordering', () => {
  const lines = [{ accountId: 'bank', credit: 90 }, { accountId: 'tds', credit: 10 }, { accountId: 'abc', debit: 100 }];
  expect(primaryOppositeLedger(lines, 'bank', accounts, ['abc'])).toBe('Mr. ABC');
  expect(primaryOppositeLedger(lines, 'abc', accounts)).toBe('Main Bank');
  const journalDb = { ...db, journalEntries: [{ id: 7, companyId, lines }] };
  expect(statementPrimaryLedger(journalDb, 1, 'bank', { voucherKey: 'journalEntry', voucherId: 7, particulars: 'Journal' })).toBe('Mr. ABC');
});
it('uses the first main allocation without listing tax ledgers', () => {
  const book = { ...db, payments: [{ id: 8, companyId, amount: 100, cashBankAccountId: 'bank', ledgerAllocations: [{ ledgerId: 'tds', amount: 10 }, { ledgerId: 'abc', amount: 90 }] }] };
  expect(statementPrimaryLedger(book, 1, 'bank', { voucherKey: 'payment', voucherId: 8 })).toBe('Mr. ABC');
});
it('resolves linked backend journals to document party names and stays company-scoped', () => {
  const book = { ...db, journalEntries: [{ id: 9, companyId, sourceType: 'INVOICE', sourceId: 4, lines: [{ accountId: 'ar', debit: 118 }, { accountId: 'sales', credit: 100 }, { accountId: 'gst', credit: 18 }] }] };
  expect(statementPrimaryLedger(book, 1, 'sales', { voucherKey: 'journalEntry', voucherId: 9 })).toBe('Mr. XYZ');
  expect(statementPrimaryLedger(book, 2, 'sales', { voucherKey: 'invoice', voucherId: 4, particulars: 'Original' })).toBe('Original');
});
