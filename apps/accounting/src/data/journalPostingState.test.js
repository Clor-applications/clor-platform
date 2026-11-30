import { expect, it } from 'vitest';
import { buildLedgerStatement } from './db';

it('includes only effective journals in ledger statements', () => {
  const journal = (id, status, amount) => ({ id, companyId: 1, number: `JE-${id}`, date: '2026-11-29', status, lines: [{ accountId: 1, debit: amount, credit: 0 }, { accountId: 2, debit: 0, credit: amount }] });
  const db = {
    chartOfAccounts: [{ id: 1, companyId: 1, name: 'Rent', type: 'Expense', openingBalance: 0 }, { id: 2, companyId: 1, name: 'Bank', type: 'Asset', openingBalance: 0 }],
    journalEntries: [journal(1, 'POSTED', 100), journal(2, 'Pending Approval', 200), journal(3, 'REVERSED', 300), journal(4, 'Cancelled', 400)],
  };
  const report = buildLedgerStatement(db, 1, 1);
  expect(report.rows.filter(row => row.voucherType === 'Journal').map(row => row.voucherNo)).toEqual(['JE-1']);
  expect(report.rows.at(-1).runningBalance).toBe(100);
});
