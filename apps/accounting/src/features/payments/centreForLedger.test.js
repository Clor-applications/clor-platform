import { describe, expect, it } from 'vitest';
import { centreKindForLedger } from './centreForLedger';
import { allocationJournalLines } from './allocationLines';

describe('bank allocation centres', () => {
  it('offers a centre only for income and expense ledgers', () => {
    expect(centreKindForLedger({ type: 'Expense' })).toBe('COST_CENTRE');
    expect(centreKindForLedger({ type: 'Income' })).toBe('PROFIT_CENTRE');
    expect(centreKindForLedger({ type: 'Asset' })).toBeNull();
    expect(centreKindForLedger({ type: 'Liability' })).toBeNull();
    expect(centreKindForLedger({ type: 'Equity' })).toBeNull();
  });

  it('uses the chart group for P&L ledgers regardless of payment direction', () => {
    const db = {
      accountTypes: [
        { id: 1, companyId: 7, accountClass: 'Income' },
        { id: 2, companyId: 7, accountClass: 'Expense' },
        { id: 3, companyId: 7, accountClass: 'Asset' },
      ],
      accountGroups: [
        { id: 11, companyId: 7, typeId: 1 },
        { id: 12, companyId: 7, typeId: 2 },
        { id: 13, companyId: 7, typeId: 3 },
      ],
    };
    expect(centreKindForLedger({ companyId: 7, groupId: 11 }, db)).toBe('PROFIT_CENTRE');
    expect(centreKindForLedger({ companyId: 7, groupId: 12 }, db)).toBe('COST_CENTRE');
    expect(centreKindForLedger({ companyId: 7, groupId: 13 }, db)).toBeNull();
  });

  it('posts the selected centre on the P&L line, never the bank line', () => {
    const dimensions = [{ kind: 'COST_CENTRE', mode: 'percentage', allocations: [{ dimensionId: 'centre-1', percentage: 100 }], source: 'MANUAL' }];
    const lines = allocationJournalLines({ rows: [{ ledgerId: 'expense', amount: 100, dimensions }], direction: 'OUT', bankLedgerId: 'bank', amount: 100 });
    expect(lines[0].dimensions).toEqual(dimensions);
    expect(lines[1].dimensions).toBeUndefined();
  });
});
