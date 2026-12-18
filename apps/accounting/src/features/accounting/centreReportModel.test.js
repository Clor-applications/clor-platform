import { buildProfitLoss } from '../reports/profitLossModel';
import { describe, expect, it } from 'vitest';
import { buildCentreProfitLoss, centreBalanceRows, centreProfitLoss, combineCentreReports } from './centreReportModel';

describe('combined centre analysis', () => {
  it('combines both roles of a shared centre without duplicating unallocated lines', () => {
    const income = { journalLineId: 'income-1', accountType: 'INCOME', amount: 125 };
    const expense = { journalLineId: 'expense-1', accountType: 'EXPENSE', amount: 40 };
    const result = combineCentreReports([
      { centres: [{ id: 'cost-id', sharedKey: 'same-centre', name: 'Operations' }], entries: [{ ...income, dimensionId: null }, { ...expense, dimensionId: 'cost-id' }] },
      { centres: [{ id: 'profit-id', sharedKey: 'same-centre', name: 'Operations' }], entries: [{ ...income, dimensionId: 'profit-id' }, { ...expense, dimensionId: null }] },
    ]);
    expect(result.centres).toHaveLength(1);
    expect(result.entries).toHaveLength(2);
    expect(result.summary).toEqual([{ centreKey: 'same-centre', name: 'Operations', income: 125, expense: 40, net: 85 }]);
  });

  it('reports unallocated P&L lines once', () => {
    const entry = { journalLineId: 'line-1', dimensionId: null, accountType: 'EXPENSE', amount: 20 };
    const result = combineCentreReports([{ entries: [entry] }, { entries: [entry] }]);
    expect(result.summary).toEqual([{ centreKey: 'UNALLOCATED', name: 'Unallocated', income: 0, expense: 20, net: -20 }]);
  });

  it('carries prior postings into opening and separates debit from credit', () => {
    const centres = [{ id: 'centre-1', name: 'Operations' }, { id: 'centre-2', name: 'Unused' }];
    const entries = [
      { centreKey: 'centre-1', date: '2026-01-10', accountType: 'EXPENSE', amount: 80 },
      { centreKey: 'centre-1', date: '2026-02-01', accountType: 'INCOME', amount: 100 },
      { centreKey: 'centre-1', date: '2026-02-02', accountType: 'EXPENSE', amount: 25 },
      { centreKey: 'centre-1', date: '2026-02-03', accountType: 'INCOME', amount: -10 },
    ];
    expect(centreBalanceRows(centres, entries, { start: '2026-02-01', end: '2026-02-28' })).toEqual([
      { centreKey: 'centre-1', name: 'Operations', opening: 80, debit: 35, credit: 100, closing: 15 },
      { centreKey: 'centre-2', name: 'Unused', opening: 0, debit: 0, credit: 0, closing: 0 },
    ]);
  });

  it('uses the existing P&L group structure for a selected centre', () => {
    const db = { accountGroups: [
      { id: 1, companyId: 7, name: 'Sales Accounts' },
      { id: 2, companyId: 7, name: 'Purchase Accounts' },
    ], chartOfAccounts: [
      { id: 11, companyId: 7, code: 'SALES', name: 'Product sales', groupId: 1 },
      { id: 12, companyId: 7, code: 'BUY', name: 'Purchases', groupId: 2 },
    ] };
    const entries = [
      { centreKey: 'centre-1', date: '2026-02-01', ledgerCode: 'SALES', ledgerName: 'Product sales', accountType: 'INCOME', amount: 200 },
      { centreKey: 'centre-1', date: '2026-02-02', ledgerCode: 'BUY', ledgerName: 'Purchases', accountType: 'EXPENSE', amount: 70 },
      { centreKey: 'centre-2', date: '2026-02-02', ledgerCode: 'BUY', ledgerName: 'Purchases', accountType: 'EXPENSE', amount: 50 },
    ];
    const result = centreProfitLoss(entries, db, 7, 'centre-1', { start: '2026-02-01', end: '2026-02-28' });
    expect(result.sections.sales[0].amount).toBe(200);
    expect(result.sections.purchases[0].amount).toBe(70);
    expect(result.totals).toEqual({ sales: 200, cogs: 70, grossProfit: 130, netProfit: 130 });
    const comparison = buildCentreProfitLoss(db, 7, entries, 'centre-1', { start: '2026-02-01', end: '2026-02-28' }, { start: '2026-01-01', end: '2026-01-31' });
    expect(comparison.current.netProfit).toBe(130);
    expect(comparison.previous.netProfit).toBe(0);
    expect(comparison.sections.sales[0]).toMatchObject({ name: 'Product sales', current: 200, previous: 0 });
  });

  it('excludes unallocated postings from All centres while retaining them in Unallocated', () => {
    const db = { accountGroups: [{ id: 1, companyId: 7, name: 'Sales Accounts' }], chartOfAccounts: [{ id: 11, companyId: 7, code: 'SALES', name: 'Sales', groupId: 1 }] };
    const entries = [
      { centreKey: 'UNALLOCATED', date: '2026-02-01', ledgerCode: 'SALES', ledgerName: 'Sales', accountType: 'INCOME', amount: 300 },
      { centreKey: 'centre-1', date: '2026-02-01', ledgerCode: 'SALES', ledgerName: 'Sales', accountType: 'INCOME', amount: 50 },
    ];
    const range = { start: '2026-02-01', end: '2026-02-28' };
    expect(centreProfitLoss(entries, db, 7, 'ALL', range).totals.sales).toBe(50);
    expect(centreProfitLoss(entries, db, 7, 'UNALLOCATED', range).totals.sales).toBe(300);
    expect(centreProfitLoss(entries.slice(0, 1), db, 7, 'ALL', range).totals.sales).toBe(0);
  });

  it('treats a closing stock credit as a reduction of cost of goods sold', () => {
    const db = { accountGroups: [{ id: 3, companyId: 7, name: 'Closing Stock' }], chartOfAccounts: [{ id: 13, companyId: 7, code: 'CLOSE', name: 'Closing Stock', groupId: 3 }] };
    const result = centreProfitLoss([{ centreKey: 'c1', date: '2026-02-01', ledgerCode: 'CLOSE', ledgerName: 'Closing Stock', accountType: 'EXPENSE', amount: -25 }], db, 7, 'c1', { start: '2026-02-01', end: '2026-02-28' });
    expect(result.sections.closingStock[0].amount).toBe(25);
    expect(result.totals.cogs).toBe(-25);
  });
});


it('reconciles separately allocated and unallocated postings to the company profit and loss', () => {
  const companyId = 7;
  const date = '2026-02-04';
  const range = { start: '2026-02-01', end: '2026-02-28' };
  const db = {
    accountGroups: [
      { id: 1, companyId, name: 'Sales Accounts' },
      { id: 2, companyId, name: 'Purchase Accounts' },
    ],
    chartOfAccounts: [
      { id: 11, companyId, type: 'Income', groupId: 1, code: 'SALES', name: 'Sales' },
      { id: 12, companyId, type: 'Expense', groupId: 2, code: 'BUY', name: 'Purchases' },
    ],
    journalEntries: [{ id: 91, companyId, date, status: 'Posted', lines: [
      { accountId: 11, credit: 1232 }, { accountId: 12, debit: 304 }, { accountId: 13, debit: 928 },
    ] }],
  };
  const entries = [
    { centreKey: 'c1', date, ledgerCode: 'SALES', accountType: 'INCOME', amount: 1000 },
    { centreKey: 'UNALLOCATED', date, ledgerCode: 'SALES', accountType: 'INCOME', amount: 232 },
    { centreKey: 'c1', date, ledgerCode: 'BUY', accountType: 'EXPENSE', amount: 300 },
    { centreKey: 'UNALLOCATED', date, ledgerCode: 'BUY', accountType: 'EXPENSE', amount: 4 },
  ];
  const allocated = centreProfitLoss(entries, db, companyId, 'ALL', range).totals;
  const unallocated = centreProfitLoss(entries, db, companyId, 'UNALLOCATED', range).totals;
  const company = buildProfitLoss(db, companyId, range, range).current;
  expect(company).toMatchObject({ sales: 1232, netProfit: 928 });
  expect(allocated.sales + unallocated.sales).toBe(company.sales);
  expect(allocated.netProfit + unallocated.netProfit).toBe(company.netProfit);
});
