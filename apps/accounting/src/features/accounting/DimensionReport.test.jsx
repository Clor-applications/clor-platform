import { describe, expect, it } from 'vitest';
import { unallocatedLedgerRows } from './centreReportModel';

describe('cost centre analysis summary', () => {
  it('groups only unallocated postings by ledger without changing the centre total', () => {
    const rows = unallocatedLedgerRows([
      { centreKey: 'UNALLOCATED', ledgerAccountId: 'sales', ledgerName: 'Sales', accountType: 'INCOME', amount: 100 },
      { centreKey: 'UNALLOCATED', ledgerAccountId: 'sales', ledgerName: 'Sales', accountType: 'INCOME', amount: 25 },
      { centreKey: 'UNALLOCATED', ledgerAccountId: 'rent', ledgerName: 'Rent', accountType: 'EXPENSE', amount: 40 },
      { centreKey: 'allocated', ledgerAccountId: 'sales', ledgerName: 'Sales', accountType: 'INCOME', amount: 300 },
    ]);
    expect(rows).toEqual([
      { key: 'rent', name: 'Rent', income: 0, expense: 40, net: -40 },
      { key: 'sales', name: 'Sales', income: 125, expense: 0, net: 125 },
    ]);
  });
});
