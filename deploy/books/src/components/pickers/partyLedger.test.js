import { describe, expect, it } from 'vitest';
import { buildPartyLedger } from './partyLedger';
const party = { id: 2, companyId: 1, accountId: 'party', openingBalance: 100, openingBalanceType: 'DR' };
describe('party ledger statement', () => {
  it('keeps opening separate and orders all posted movements with running balances', () => {
    const db = {
      invoices: [{ id: 1, companyId: 1, customerId: 2, date: '2026-02-02', total: 200 }, { id: 2, companyId: 1, customerId: 2, total: 999, status: 'draft' }, { id: 3, companyId: 2, customerId: 2, total: 999 }],
      payments: [{ id: 1, companyId: 1, customerId: 2, direction: 'in', amount: 50, date: '2026-02-03' }, { id: 2, companyId: 1, customerId: 2, direction: 'out', amount: 10, date: '2026-02-04' }],
      journalEntries: [{ id: 1, companyId: 1, date: '2026-02-01', lines: [{ accountId: 'party', debit: 20 }] }],
      creditNotes: [{ id: 1, companyId: 1, customerId: 2, total: 30, date: '2026-02-05' }],
    };
    const result = buildPartyLedger(db, 1, party);
    expect(result).toMatchObject({ opening: 100, debit: 230, credit: 80, closing: 250 });
    expect(result.rows.map(row => row.balance)).toEqual([120, 320, 270, 280, 250]);
  });
  it('uses only the party share of a multi-ledger receipt and excludes cancelled entries', () => {
    const result = buildPartyLedger({ payments: [
      { id: 1, companyId: 1, direction: 'in', amount: 500, ledgerAllocations: [{ ledgerId: 'party', amount: 25 }, { ledgerId: 'other', amount: 475 }] },
      { id: 2, companyId: 1, customerId: 2, amount: 100, status: 'cancelled' },
      { id: 3, companyId: 1, customerId: 99, amount: 100 },
    ] }, 1, party);
    expect(result.credit).toBe(25);
    expect(result.rows).toHaveLength(1);
  });
  it('shows vendor expenses, payments and returns with credit opening balance', () => {
    const result = buildPartyLedger({ expenses: [{ id: 1, companyId: 1, vendorId: 2, total: 200 }], payments: [{ id: 1, companyId: 1, vendorId: 2, direction: 'out', amount: 50 }], debitNotes: [{ id: 1, companyId: 1, vendorId: 2, total: 25 }] }, 1, { ...party, openingBalanceType: 'CR' }, 'vendor');
    expect(result).toMatchObject({ opening: -100, debit: 75, credit: 200, closing: -225 });
  });
  it('resolves invoice-linked receipts and excludes mirrored journal and bank rows', () => {
    const result = buildPartyLedger({
      invoices: [{ id: 7, companyId: 1, customerId: 2, number: 'INV-7', total: 100 }],
      payments: [{ id: 8, companyId: 1, voucherType: 'invoice', voucherId: 7, direction: 'in', amount: 40 }],
      journalEntries: [{ id: 9, companyId: 1, number: 'INV-7', lines: [{ accountId: 'party', debit: 100 }] }],
      bankTransactions: [{ id: 10, companyId: 1, linkedPaymentId: 8, ledgerId: 'party', direction: 'in', amount: 40 }],
    }, 1, party);
    expect(result.rows).toHaveLength(2);
    expect(result).toMatchObject({ opening: 100, debit: 100, credit: 40, closing: 160 });
  });
});

it('shows the linked sales, receipt bank and journal counter-ledger names', () => {
  const result = buildPartyLedger({
    chartOfAccounts: [{ id: 'sales', companyId: 1, name: 'Sales Revenue', type: 'income' }, { id: 'cash', companyId: 1, name: 'Petty Cash' }, { id: 'expense', companyId: 1, name: 'Professional Fees' }, { id: 'cash', companyId: 2, name: 'Other company cash' }],
    invoices: [{ id: 1, companyId: 1, customerId: 2, total: 100 }],
    payments: [{ id: 2, companyId: 1, customerId: 2, amount: 30, direction: 'in', cashBankAccountId: 'cash' }],
    journalEntries: [{ id: 3, companyId: 1, lines: [{ accountId: 'party', debit: 5 }, { accountId: 'expense', credit: 5 }] }],
  }, 1, party);
  expect(result.rows.find(row => row.type === 'Invoice').particulars).toBe('Sales Revenue');
  expect(result.rows.find(row => row.type === 'Receipt').particulars).toBe('Petty Cash');
  expect(result.rows.find(row => row.type === 'Journal').particulars).toBe('Professional Fees');
});
