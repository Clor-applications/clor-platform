import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';

const api = {
  listCustomers: vi.fn(),
  listVendors: vi.fn(),
  listItems: vi.fn(),
  listDeliveryChallans: vi.fn(),
  listSalesmen: vi.fn(),
  listFixedAssets: vi.fn(),
  listOrgMasters: vi.fn(),
  listSchedules: vi.fn(),
};
const listPayments = vi.fn();
const listPaymentModes = vi.fn();
const listDocsApi = vi.fn();
const listInvoicesApi = vi.fn();
const getJournalEntries = vi.fn();
const getFiscalYears = vi.fn();
const getLedgerAccounts = vi.fn(async () => ({ accounts: [] }));
const listPosDayCloses = vi.fn();
const listBankBook = vi.fn();

vi.mock('../components/useAttachmentStatus', () => ({ default: () => 0 }));

vi.mock('../api/masters', () => ({
  COLLECTION_FOR_KIND: { UOM: 'uoms', PRICE_LIST: 'priceLists' },
  listCustomers: (...a) => api.listCustomers(...a),
  listVendors: (...a) => api.listVendors(...a),
  listItems: (...a) => api.listItems(...a),
  listDeliveryChallans: (...a) => api.listDeliveryChallans(...a),
  listSalesmen: (...a) => api.listSalesmen(...a),
  listFixedAssets: (...a) => api.listFixedAssets(...a),
  listOrgMasters: (...a) => api.listOrgMasters(...a),
}));
vi.mock('../api/payments', () => ({ listPayments: (...a) => listPayments(...a), listPaymentModes: () => listPaymentModes() }));
vi.mock('../api/bankBook', () => ({ listBankBook: (...args) => listBankBook(...args) }));
vi.mock('../api/posDayClose', () => ({ listPosDayCloses: (...a) => listPosDayCloses(...a) }));
vi.mock('../api/recurring', () => ({ listSchedules: (...a) => api.listSchedules(...a) }));
vi.mock('../api/ledger', () => ({
  getJournalEntries: (...a) => getJournalEntries(...a),
  getFiscalYears: (...a) => getFiscalYears(...a),
  getLedgerAccounts: (...a) => getLedgerAccounts(...a),
}));
vi.mock('../api/purchaseDocs', () => ({
  hasApiSession: () => true,
  listDocsApi: (...a) => listDocsApi(...a),
}));
vi.mock('../api/invoices', () => ({ listInvoicesApi: (...a) => listInvoicesApi(...a) }));

import CustomersList from '../features/crm/CustomersList';
import { PermissionContext } from '../permissions/context';
import { isDocumentInBooksLocation } from '../utils/documentLocation';
import { useServerDocSync } from './useServerDocSync';
import { buildLedgerStatement } from '../data/db';
import { buildCatalogReport } from '../features/reports/reportCatalogModel';
import { buildTrialBalance } from '../features/reports/trialBalanceModel';
import { buildProfitLoss } from '../features/reports/profitLossModel';

const Harness = ({ setDb, companyId = 1 }) => {
  useServerDocSync({ enabled: true, currentCompanyId: companyId, setDb });
  return null;
};

/** Runs the hook once and returns the book it produced from `start`. */
const hydrate = async (start = {}) => {
  let book = start;
  const setDb = (fn) => {
    book = typeof fn === 'function' ? fn(book) : fn;
  };
  render(<Harness setDb={setDb} />);
  await waitFor(() => expect(book).not.toBe(start));
  return book;
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue({});
  listPayments.mockReset().mockResolvedValue([]);
  listPaymentModes.mockReset().mockResolvedValue([]);
  listDocsApi.mockReset().mockResolvedValue([]);
  listInvoicesApi.mockReset().mockResolvedValue([]);
  getJournalEntries.mockReset().mockResolvedValue({ entries: [] });
  getLedgerAccounts.mockReset().mockResolvedValue({ accounts: [] });
  getFiscalYears.mockReset().mockResolvedValue({ fiscalYears: [] });
  getLedgerAccounts.mockReset().mockResolvedValue({ accounts: [] });
  listPosDayCloses.mockReset().mockResolvedValue({ dayCloses: [] });
  listBankBook.mockReset().mockResolvedValue({ entries: [] });
  api.listOrgMasters.mockResolvedValue({ masters: [] });
  api.listSchedules.mockResolvedValue({ schedules: [] });
});

/*
 * Three collections were given a table so they would stop living in one
 * browser, and then nothing fetched them — which fixes half the problem it was
 * meant to fix. Payments were the worst: created through the API and never read
 * back, so a new machine showed no receipts, no payments, and an empty book
 * side against a full bank statement.
 */
describe('collections that were written through but never read back', () => {
  it('opens a named standalone cash ledger by the ID from the account list', async () => {
    listPaymentModes.mockResolvedValue([{ id: 'cash-ledger-server', code: '1204', name: 'QA Synthetic Cash Ledger', controlKind: 'CASH' }]);
    listPayments.mockImplementation(async ({ direction }) => direction === 'RECEIPT' ? [{
      id: 'payment', number: 'RCPT-1', direction: 'RECEIPT', ledgerAccountId: 'cash-ledger-server', date: '2026-12-03', amount: 5,
    }] : []);
    const book = await hydrate();
    expect(book.chartOfAccounts).toContainEqual(expect.objectContaining({
      backendLedgerId: 'cash-ledger-server', name: 'QA Synthetic Cash Ledger', code: '1204', controlKind: 'CASH',
    }));
    const statement = buildLedgerStatement(book, 1, 'cash-ledger-server');
    expect(statement.account?.name).toBe('QA Synthetic Cash Ledger');
    expect(statement.rows).toContainEqual(expect.objectContaining({ voucherNo: 'RCPT-1', debit: 5 }));
  });

  it('restores a cash receipt and its invoice allocation on reload', async () => {
    listInvoicesApi.mockResolvedValue([{ id: 'saved-invoice', number: 'INV-2', status: 'Partially Paid', paidAmount: 5 }]);
    listPayments.mockImplementation(async ({ direction }) => direction === 'RECEIPT' ? [{
      id: 'cash-receipt', number: 'RCPT-1', direction: 'RECEIPT', date: '2026-12-03', branchId: 'branch-1',
      status: 'POSTED', amount: 5, ledgerAccountId: 'cash-server', ledgerAccountName: 'QA Cash Ledger',
      ledgerControlKind: 'CASH', partyName: 'QA Customer', partyType: 'CUSTOMER',
      allocations: [{ docType: 'INVOICE', docId: 'saved-invoice', amount: 5 }],
    }] : []);
    const book = await hydrate({
      chartOfAccounts: [{ id: 80, companyId: 1, name: 'QA Cash Ledger', type: 'asset', serverLedgerAccountId: 'cash-server' }],
      payments: [{ id: 8, companyId: 1, backendPaymentId: 'cash-receipt', number: 'RCPT-1' }],
    });
    expect(book.payments).toEqual([expect.objectContaining({
      id: 8, receiptNo: 'RCPT-1', direction: 'IN', branchId: 'branch-1', status: 'POSTED',
      amount: 5, netCashAmount: 5, mode: 'Cash', ledgerAccountName: 'QA Cash Ledger',
      advanceAmount: 0, allocations: [expect.objectContaining({ voucherId: book.invoices[0].id, documentNumber: 'INV-2', amount: 5 })],
    })]);
    expect(buildLedgerStatement(book, 1, 80).rows).toContainEqual(expect.objectContaining({ voucherNo: 'RCPT-1', debit: 5 }));
  });


  it('keeps the fields required to edit a hydrated expense', async () => {
    listDocsApi.mockImplementation(async (kind) => kind === 'expense' ? [{
      id: 'expense-server-1',
      number: 'EXP-1',
      date: '2026-09-19',
      dueDate: '2026-09-19',
      partyId: 'vendor-server-1',
      partyName: 'ABCDEF',
      refNo: 'V-19',
      description: 'Office expense',
      subtotal: 1000,
      gstTotal: 180,
      total: 1180,
      tdsAmount: 20,
      tdsLedgerId: 'tds-ledger-1',
      tdsLedgerName: 'TDS 194C',
      items: [{ description: 'Office Expenses — Stationery', taxableAmount: 1000, gstRate: 18 }],
    }] : []);

    const book = await hydrate();
    expect(book.expenses[0]).toMatchObject({
      backendDocId: 'expense-server-1',
      partyId: 'vendor-server-1',
      vendorName: 'ABCDEF',
      description: 'Office expense',
      tdsAmount: 20,
      tdsLedgerId: 'tds-ledger-1',
    });
    expect(book.expenses[0].items[0].description).toBe('Office Expenses — Stationery');
  });

  it('brings delivery challans back', async () => {
    api.listDeliveryChallans.mockResolvedValue({
      documents: [
        { id: 'dc1', number: 'DC-1', date: '2026-09-01', partyName: 'Acme', purpose: 'JOB_WORK', total: 400, items: [], status: 'Open' },
      ],
    });
    const book = await hydrate();
    expect(book.deliveryChallans).toHaveLength(1);
    expect(book.deliveryChallans[0].number).toBe('DC-1');
    expect(book.deliveryChallans[0].customerName).toBe('Acme');
    // The server's SCREAMING_SNAKE becomes what the form shows.
    expect(book.deliveryChallans[0].purpose).toBe('Job Work');
  });

  it('brings salesmen back with their commission', async () => {
    api.listSalesmen.mockResolvedValue({ salesmen: [{ id: 's1', name: 'Ravi', commissionRate: 2.5, isActive: true }] });
    const book = await hydrate();
    expect(book.salesmen[0].name).toBe('Ravi');
    expect(book.salesmen[0].commissionPct).toBe(2.5);
  });

  it('hydrates the vendor MSME registration and refreshes a known vendor by its saved party ID', async () => {
    api.listVendors.mockResolvedValue({ vendors: [
      { id: 'qa-vendor', displayName: 'QA Vendor', msmeNumber: 'UDYAM-QA-01' },
      { id: 'unregistered-vendor', displayName: 'Other Vendor', msmeNumber: null },
    ] });
    const book = await hydrate({ vendors: [
      { id: 84, companyId: 1, backendPartyId: 'unregistered-vendor', name: 'Other Vendor', msmeNumber: 'OLD', msmeRegistered: true },
    ] });
    expect(book.vendors).toContainEqual(expect.objectContaining({ companyId: 1, backendPartyId: 'qa-vendor', msmeNumber: 'UDYAM-QA-01', msmeRegistered: true }));
    expect(book.vendors).toContainEqual(expect.objectContaining({ id: 84, backendPartyId: 'unregistered-vendor', msmeNumber: '', msmeRegistered: false }));
  });

  it('brings fixed assets back', async () => {
    api.listFixedAssets.mockResolvedValue({
      assets: [{ id: 'a1', name: 'Lathe', cost: 100000, accumulatedDepreciation: 20000, depreciationRate: 15 }],
    });
    const book = await hydrate();
    expect(book.fixedAssets[0].name).toBe('Lathe');
    expect(book.fixedAssets[0].cost).toBe(100000);
  });

  /*
   * Asking once would hydrate the money coming in and quietly leave out the
   * money going out — `listPayments` defaults to receipts.
   */
  it('asks for both directions of payment', async () => {
    listPayments.mockImplementation(({ direction }) =>
      Promise.resolve(
        direction === 'RECEIPT'
          ? [{ id: 'p1', number: 'RCP-1', date: '2026-09-01', direction: 'RECEIPT', amount: 5000, partyType: 'CUSTOMER', partyName: 'Acme' }]
          : [{ id: 'p2', number: 'PAY-1', date: '2026-09-02', direction: 'PAYMENT', amount: 1200, partyType: 'VENDOR', partyName: 'Steel Co' }]
      )
    );
    const book = await hydrate();
    expect(listPayments).toHaveBeenCalledTimes(2);
    expect(book.payments).toHaveLength(2);
    expect(book.payments.find((p) => p.number === 'RCP-1').voucherType).toBe('receipt');
    expect(book.payments.find((p) => p.number === 'PAY-1').voucherType).toBe('payment');
  });

  /*
   * A payment already tied off against a statement must not be offered again on
   * the next machine that opens the book.
   */
  it('carries the reconciled flag across', async () => {
    listPayments.mockImplementation(({ direction }) =>
      Promise.resolve(
        direction === 'RECEIPT'
          ? [{ id: 'p1', number: 'RCP-1', date: '2026-09-01', direction: 'RECEIPT', amount: 5000, reconciled: true, statementRef: 'HDFC · NEFT' }]
          : []
      )
    );
    const book = await hydrate();
    expect(book.payments[0].reconciled).toBe(true);
    expect(book.payments[0].statementRef).toBe('HDFC · NEFT');
  });
});

describe('hydration never duplicates what the browser already has', () => {
  it('recognises a challan the browser wrote by its server id', async () => {
    api.listDeliveryChallans.mockResolvedValue({
      documents: [{ id: 'dc1', number: 'DC-1', date: '2026-09-01', partyName: 'Acme', total: 400, items: [] }],
    });
    const book = await hydrate({
      deliveryChallans: [{ id: 1, companyId: 1, backendDocId: 'dc1', number: 'DC-1', date: '2026-09-01' }],
    });
    expect(book.deliveryChallans).toHaveLength(1);
  });

  /* Written on another machine, so the browser has no server id for it — the
     number is what says it is the same document. */
  it('recognises a challan by its number when it has no server id', async () => {
    api.listDeliveryChallans.mockResolvedValue({
      documents: [{ id: 'dc9', number: 'DC-7', date: '2026-09-01', partyName: 'Acme', total: 400, items: [] }],
    });
    const book = await hydrate({
      deliveryChallans: [{ id: 1, companyId: 1, number: 'DC-7', date: '2026-09-01' }],
    });
    expect(book.deliveryChallans).toHaveLength(1);
  });

  /* The same person under two ids means a commission report counts their
     invoices once each. */
  it('recognises a salesman by name', async () => {
    api.listSalesmen.mockResolvedValue({ salesmen: [{ id: 's1', name: 'Ravi', commissionRate: 2 }] });
    const book = await hydrate({ salesmen: [{ id: 1, companyId: 1, name: 'Ravi' }] });
    expect(book.salesmen).toHaveLength(1);
  });

  it('keeps a local row the server has never seen', async () => {
    api.listSalesmen.mockResolvedValue({ salesmen: [{ id: 's1', name: 'Ravi', commissionRate: 2 }] });
    const book = await hydrate({ salesmen: [{ id: 1, companyId: 1, name: 'Only here' }] });
    expect(book.salesmen).toHaveLength(2);
  });
});

/*
 * Schedules used to live in localStorage and run only when somebody signed in.
 * They are the server's now, so a second device has to see them — otherwise
 * pausing a schedule on one machine leaves the other showing it as live.
 */
describe('recurring schedules', () => {
  it('come back from the server', async () => {
    api.listSchedules.mockResolvedValue({
      schedules: [
        {
          id: 'sch1',
          name: 'Monthly retainer',
          partyName: 'Acme',
          frequency: 'MONTHLY',
          interval: 1,
          nextRunDate: '2026-10-01',
          dueDays: 15,
          isActive: true,
          generatedCount: 3,
          template: { items: [{ description: 'Retainer' }], total: 11800 },
        },
      ],
    });
    const book = await hydrate();
    const [t] = book.recurringTemplates;
    expect(t.name).toBe('Monthly retainer');
    expect(t.nextRunDate).toBe('2026-10-01');
    expect(t.total).toBe(11800);
    // The screen has always called it `active`.
    expect(t.active).toBe(true);
    expect(t.generatedCount).toBe(3);
  });

  it('carries a paused schedule across as paused', async () => {
    api.listSchedules.mockResolvedValue({
      schedules: [{ id: 'sch2', name: 'Paused', partyName: 'Acme', nextRunDate: '2026-10-01', isActive: false, template: {} }],
    });
    const book = await hydrate();
    expect(book.recurringTemplates[0].active).toBe(false);
  });
});

it('restores bank statement evidence and selects it with the local bank ledger after reload', async () => {
  getLedgerAccounts.mockResolvedValueOnce({ accounts: [
    { id: 'srv-bank', code: '1300', name: 'Bank Accounts', accountType: 'ASSET', controlKind: 'BANK' },
  ] });
  listBankBook.mockResolvedValueOnce({ entries: [{
    id: 'statement-row', ledgerAccountId: 'srv-bank', branchId: 'head-office', date: '2026-12-02',
    direction: 'OUT', amount: 11.23, reference: 'QA-RECO-OUT-01', source: 'STATEMENT',
    statementImport: { batchId: 'statement-batch', fileName: 'December.csv', row: 2, originalDate: '02-12-2026' },
  }] });
  const book = await hydrate({ chartOfAccounts: [{ id: 42, companyId: 1, name: 'Bank Accounts', code: '1300', type: 'Asset' }] });
  expect(book.bankTransactions).toEqual([expect.objectContaining({
    backendBankEntryId: 'statement-row', cashBankAccountId: '42', date: '2026-12-02', amount: 11.23,
    reference: 'QA-RECO-OUT-01', imported: true, importBatchId: 'statement-batch', importFileName: 'December.csv',
    sourceRow: 2, originalDate: '02-12-2026', branchId: 'head-office',
  })]);
});

describe('journal entries', () => {
  const serverJv = {
    id: 'srv-jv-1',
    entryNo: 'JV/2026/0007',
    date: '2026-09-10T00:00:00.000Z',
    narration: 'September rent',
    refNo: 'RENT-41',
    refDate: '2026-09-01',
    sourceDocType: 'MANUAL',
    status: 'POSTED',
    lines: [
      { ledgerAccountId: 'srv-rent', debit: 25000, credit: 0, description: 'rent', ledgerAccount: { code: '5100', name: 'Rent' } },
      { ledgerAccountId: 'srv-bank', debit: 0, credit: 25000, ledgerAccount: { code: '1100', name: 'Bank' } },
    ],
  };

  it('projects Payroll into branch and period reports by ledger ID, once per voucher', async () => {
    const payroll = {
      ...serverJv,
      id: 'salary-post',
      entryNo: 'PAY-000001',
      date: '2026-12-31',
      branchId: 'head-office',
      sourceDocType: 'PAYROLL_RUN',
      status: 'REVERSED',
      reversedById: 'salary-reversal',
      lines: [
        { ledgerAccountId: 'pay-expense', debit: 25000, credit: 0, ledgerAccount: { code: '5100', name: 'Indirect Expenses' } },
        { ledgerAccountId: 'pay-payable', debit: 0, credit: 25000, ledgerAccount: { code: '2000', name: 'Accounts Payable' } },
      ],
    };
    const contra = {
      ...payroll, id: 'salary-reversal', entryNo: 'PAY-000002', date: '2027-01-01', status: 'POSTED', reversedById: null,
      reversesId: payroll.id, lines: payroll.lines.map(line => ({ ...line, debit: line.credit, credit: line.debit })),
    };
    getLedgerAccounts.mockResolvedValueOnce({ accounts: [
      { id: 'pay-expense', code: '5100', name: 'Indirect Expenses', accountType: 'EXPENSE', controlKind: 'EXPENSES' },
      { id: 'pay-payable', code: '2000', name: 'Accounts Payable', accountType: 'LIABILITY' },
    ] });
    getJournalEntries.mockImplementation(async (_limit, type) => ({ entries: type === 'MANUAL' ? [] : [payroll, payroll, contra] }));
    const book = await hydrate({ chartOfAccounts: [
      { id: 1, companyId: 1, code: '5100', name: 'Operating Expenses', type: 'Expense', main: 'P&L', isSystem: true },
      { id: 2, companyId: 1, code: '2000', name: 'Accounts Payable', type: 'Liability', main: 'Balance Sheet' },
    ] });

    const december = { start: '2026-12-01', end: '2026-12-31' };
    const january = { start: '2027-01-01', end: '2027-01-31' };
    expect(getJournalEntries).toHaveBeenCalledWith(500, 'PAYROLL_RUN', 0, true);
    expect(book.journalEntries).toEqual([]);
    expect(book.payrollJournalEntries).toHaveLength(2);
    expect(buildLedgerStatement(book, 1, 1).rows).toEqual([]);
    const ledgerSummary = buildCatalogReport(book, 1, 'Ledger Summary', december);
    expect(ledgerSummary.rows.filter((row) => row.code === '5100')).toEqual([
      expect.objectContaining({ ledger: 'Indirect Expenses', debit: 25000 }),
    ]);
    expect(ledgerSummary.rows.find((row) => row.ledger === 'Operating Expenses')?.code).toBe('SYS-OPERATING-EXPENSES');
    expect(buildLedgerStatement(book, 1, 2).rows.map(row => [row.voucherNo, row.debit, row.credit])).toEqual([
      ['PAY-000001', 0, 25000], ['PAY-000002', 25000, 0],
    ]);
    expect(buildTrialBalance(book, 1, december).totals).toMatchObject({ debit: 25000, credit: 25000 });
    expect(buildProfitLoss(book, 1, december, january, ['head-office']).current.indirectExpenses).toBe(25000);
    expect(buildProfitLoss(book, 1, december, january, ['head-office']).previous.indirectExpenses).toBe(-25000);
    expect(buildProfitLoss(book, 1, december, january, ['other-branch']).current.indirectExpenses).toBe(0);
  });

  it('shows a hydrated manual journal in December and in the same expense drilldown', async () => {
    const entry = {
      ...serverJv,
      branchId: 'head-office',
      date: '2026-12-04',
      entryNo: 'JE-1',
      lines: [
        { ledgerAccountId: 'expense-5100', debit: 17.35, credit: 0, ledgerAccount: { code: '5100', name: 'Indirect Expenses' } },
        { ledgerAccountId: 'outstanding', debit: 0, credit: 17.35, ledgerAccount: { code: '1901', name: 'Outstanding Expenses' } },
      ],
    };
    getJournalEntries.mockImplementation(async (_limit, type) => ({ entries: type === 'MANUAL' ? [entry] : [] }));
    getLedgerAccounts.mockResolvedValueOnce({ accounts: [
      { id: 'expense-5100', code: '5100', name: 'Indirect Expenses', accountType: 'EXPENSE' },
      { id: 'outstanding', code: '1901', name: 'Outstanding Expenses', accountType: 'LIABILITY' },
      { id: 'tds-payable', code: '2050', name: 'TDS Payable', accountType: 'LIABILITY' },
    ] });
    const book = await hydrate({ chartOfAccounts: [{ id: 1, companyId: 1, code: '2050', name: 'Outstanding Expenses', type: 'Liability' }] });
    expect(book.chartOfAccounts.find(a => a.id === 1)).toMatchObject({ code: '1901', serverLedgerAccountId: 'outstanding' });
    expect(book.chartOfAccounts.filter(a => a.code === '2050').map(a => a.name)).toEqual(['TDS Payable']);
    expect(book.journalEntries[0].lines.find(l => l.credit === 17.35).accountCode).toBe('1901');
    const december = { start: '2026-12-01', end: '2026-12-31' };
    expect(buildLedgerStatement(book, 1, 1).rows).toEqual([expect.objectContaining({ voucherNo: 'JE-1', credit: 17.35 })]);
    const model = buildProfitLoss(book, 1, december, december, ['head-office']);
    expect(model.current.indirectExpenses).toBe(17.35);
    const expense = model.sections.indirectExpenses.find((ledger) => ledger.current === 17.35);
    expect(buildLedgerStatement(book, 1, expense.id).rows).toEqual([expect.objectContaining({ voucherNo: 'JE-1', debit: 17.35 })]);
    expect(buildProfitLoss(book, 1, december, december, ['other-branch']).current.indirectExpenses).toBe(0);
  });

  it('brings a journal raised on another machine into this book', async () => {
    getJournalEntries.mockResolvedValue({ entries: [serverJv] });

    const book = await hydrate();

    expect(book.journalEntries).toHaveLength(1);
    const jv = book.journalEntries[0];
    expect(jv.number).toBe('JV/2026/0007');
    expect(jv.date).toBe('2026-09-10');
    expect(jv.narration).toBe('September rent');
    expect(jv.refNo).toBe('RENT-41');
    expect(jv.refDate).toBe('2026-09-01');
    expect(jv.totalDebit).toBe(25000);
    expect(jv.totalCredit).toBe(25000);
    expect(jv.lines[0]).toMatchObject({ accountName: 'Rent', accountCode: '5100', debit: 25000, credit: 0 });
    expect(jv.lines[1]).toMatchObject({ accountName: 'Bank', serverLedgerAccountId: 'srv-bank', credit: 25000 });
  });

  it('refreshes released documents without duplicating them after approval', async () => {
    let book = {};
    const update = vi.fn(fn => { book = fn(book); });
    render(<Harness setDb={update} />);
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    listInvoicesApi.mockResolvedValue([{ id: 'released', number: 'INV-123', status: 'Unpaid', total: 500 }]);
    getJournalEntries.mockResolvedValue({ entries: [{ ...serverJv, sourceDocType: 'JOURNAL' }] });
    for (const count of [2, 3]) {
      act(() => { window.dispatchEvent(new Event('books:approval-changed')); });
      await waitFor(() => expect(update).toHaveBeenCalledTimes(count));
      expect(book.invoices.map(row => row.backendInvoiceId)).toEqual(['released']);
      expect(book.journalEntries.map(row => row.backendEntryId)).toEqual(['srv-jv-1']);
    }
  });

  it('leaves out postings a document already made, so nothing is listed twice', async () => {
    // An invoice posts to the ledger too. That posting arrives with the
    // invoice; listing it on the Journal screen as well would show the same
    // transaction as two entries.
    getJournalEntries.mockResolvedValue({
      entries: [serverJv, { ...serverJv, id: 'srv-jv-2', sourceDocType: 'SALES_INVOICE' }],
    });

    const book = await hydrate();

    expect(book.journalEntries.map((j) => j.backendEntryId)).toEqual(['srv-jv-1']);
  });

  it('does not list the same journal twice once it comes back from the server', async () => {
    getJournalEntries.mockResolvedValue({ entries: [serverJv] });

    const book = await hydrate({
      journalEntries: [{ id: 4, companyId: 1, backendEntryId: 'srv-jv-1', number: 'JV/2026/0007', lines: [] }],
    });

    expect(book.journalEntries).toHaveLength(1);
  });
});

describe('how far the books are closed', () => {
  it('takes the server\'s answer, since that is what refuses a posting', async () => {
    getFiscalYears.mockResolvedValue({
      fiscalYears: [
        // Newest first, the way the route orders them. Each year's state stays separate.
        { name: '2027-28', lockedThrough: null },
        { name: '2026-27', lockedThrough: '2026-09-30' },
        { name: '2025-26', lockedThrough: '2026-03-31' },
      ],
    });

    const book = await hydrate({ fyLocks: [{ companyId: 1, upTo: '2026-03-31' }, { companyId: 2, upTo: '2020-03-31' }] });

    expect(book.fyLocks).toEqual([
      { companyId: 2, upTo: '2020-03-31' },
      { companyId: 1, fyName: '2026-27', upTo: '2026-09-30' },
      { companyId: 1, fyName: '2025-26', upTo: '2026-03-31' },
    ]);
  });

  it('clears local locks when the server has none', async () => {
    const book = await hydrate({ fyLocks: [{ companyId: 1, upTo: '2026-03-31' }] });
    expect(book.fyLocks).toEqual([]);
  });
});

describe('till counts', () => {
  const close = {
    id: 'srv-z-1',
    date: '2026-09-09',
    invoices: 12,
    cash: 4300.5,
    upi: 1200,
    card: 800,
    total: 6300.5,
    countedCash: 4250.5,
    overShort: -50,
    denomCounts: { 500: 8 },
  };

  it('brings a day closed at the counter to the back office', async () => {
    listPosDayCloses.mockResolvedValue({ dayCloses: [close] });

    const book = await hydrate();

    expect(book.posDayCloses).toHaveLength(1);
    expect(book.posDayCloses[0]).toMatchObject({
      backendDayCloseId: 'srv-z-1',
      date: '2026-09-09',
      overShort: -50,
      countedCash: 4250.5,
      denomCounts: { 500: 8 },
    });
    expect(book.posDayCloses[0].id).toBeGreaterThan(0);
  });

  it('does not close the same day twice when the count comes back', async () => {
    // The till that made the close has it already. Arriving again would show
    // the day counted twice and double the takings on any total over them.
    listPosDayCloses.mockResolvedValue({ dayCloses: [close] });

    const book = await hydrate({
      posDayCloses: [{ id: 3, companyId: 1, date: '2026-09-09', cash: 4300.5, overShort: -50 }],
    });

    expect(book.posDayCloses).toHaveLength(1);
  });
});

/*
 * Settlement convergence.
 *
 * Hydration is insert-only by design, which left a browser that already knew
 * an invoice showing whatever it was paid the last time it looked. A receipt
 * recorded on another device, or reversed there, never reached it — the server
 * was right and the screen was not.
 *
 * These pin the narrow exception: how much a document has been paid converges
 * on every sync, in both directions, and nothing else about the local copy is
 * disturbed.
 */
describe('settlement convergence', () => {
  const localInvoice = (over = {}) => ({
    id: 7,
    companyId: 1,
    backendInvoiceId: 'srv-inv-1',
    number: 'INV-001',
    total: 118000,
    paidAmount: 0,
    status: 'Unpaid',
    customerName: 'Bengaluru Industrial Supplies',
    notes: 'deliver to gate 3',
    ...over,
  });

  const serverInvoice = (over = {}) => ({
    id: 'srv-inv-1',
    number: 'INV-001',
    date: '2026-06-10',
    total: 118000,
    paidAmount: 0,
    status: 'Unpaid',
    partyName: 'Bengaluru Industrial Supplies',
    items: [],
    ...over,
  });

  it('raises a known invoice when another device recorded a receipt', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 50000, status: 'Partially Paid' })]);
    const book = await hydrate({ invoices: [localInvoice()] });

    expect(book.invoices).toHaveLength(1);
    const row = book.invoices[0];
    expect(row.paidAmount).toBe(50000);
    expect(row.status).toBe('Partially Paid');
    expect(Number(row.total) - Number(row.paidAmount)).toBe(68000);
  });

  it('keeps the buyer GSTIN, supply type and reverse charge the GST returns read', async () => {
    const tax = { customerGstin: '29AWGPV7107B1ZF', supplyType: 'SEZWP', reverseCharge: true };
    listInvoicesApi.mockResolvedValue([serverInvoice(tax)]);
    expect((await hydrate({ invoices: [] })).invoices[0]).toMatchObject(tax);
    /* And puts them back on an invoice this browser loaded without them. */
    expect((await hydrate({ invoices: [localInvoice()] })).invoices[0]).toMatchObject(tax);
  });

  it('lowers it again when that receipt is reversed — never a max()', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 0, status: 'Unpaid' })]);
    const book = await hydrate({ invoices: [localInvoice({ paidAmount: 50000, status: 'Partially Paid' })] });

    const row = book.invoices[0];
    expect(row.paidAmount).toBe(0);
    expect(row.status).toBe('Unpaid');
    expect(Number(row.total) - Number(row.paidAmount)).toBe(118000);
  });

  it('converges a bill through settledAmount', async () => {
    listDocsApi.mockImplementation(async (kind) =>
      kind === 'bill'
        ? [{ id: 'srv-bill-1', number: 'BILL-001', date: '2026-06-10', total: 118000, settledAmount: 50000, status: 'Partially Paid', partyName: 'KIS', items: [] }]
        : []
    );
    const book = await hydrate({
      bills: [{ id: 3, companyId: 1, backendDocId: 'srv-bill-1', number: 'BILL-001', total: 118000, paidAmount: 0, status: 'Unpaid' }],
    });

    const row = book.bills.find((b) => b.backendDocId === 'srv-bill-1');
    expect(row.paidAmount).toBe(50000);
    expect(row.status).toBe('Partially Paid');
    expect(Number(row.total) - Number(row.paidAmount)).toBe(68000);
  });

  it('leaves a document that was never sent to the server completely alone', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 50000, status: 'Partially Paid' })]);
    const draft = { id: 99, companyId: 1, number: 'LOCAL-DRAFT', total: 5000, paidAmount: 0, status: 'Draft', notes: 'not sent yet' };
    const book = await hydrate({ invoices: [localInvoice(), draft] });

    const stillThere = book.invoices.find((i) => i.number === 'LOCAL-DRAFT');
    expect(stillThere).toEqual(draft);
  });

  it('touches only the settlement fields, never the rest of the local row', async () => {
    listInvoicesApi.mockResolvedValue([
      serverInvoice({ paidAmount: 50000, status: 'Partially Paid', number: 'RENAMED-ON-SERVER', total: 999999 }),
    ]);
    const book = await hydrate({ invoices: [localInvoice({ notes: 'local edit nobody has pushed' })] });

    const row = book.invoices[0];
    expect(row.paidAmount).toBe(50000);
    expect(row.notes).toBe('local edit nobody has pushed');
    expect(row.number).toBe('INV-001');
    expect(row.total).toBe(118000);
    expect(row.id).toBe(7);
  });

  it('does not reopen a locally cancelled document', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 0, status: 'Unpaid' })]);
    const book = await hydrate({ invoices: [localInvoice({ status: 'Cancelled' })] });
    expect(book.invoices[0].status).toBe('Cancelled');
  });

  it('is idempotent — a second sync of the same state changes nothing', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 50000, status: 'Partially Paid' })]);
    const first = await hydrate({ invoices: [localInvoice()] });
    const second = await hydrate(first);
    expect(second.invoices).toEqual(first.invoices);
  });

  it('hydrates a brand-new invoice with what it has actually been paid', async () => {
    listInvoicesApi.mockResolvedValue([serverInvoice({ paidAmount: 50000, status: 'Partially Paid' })]);
    const book = await hydrate({ invoices: [] });
    expect(book.invoices[0].paidAmount).toBe(50000);
  });
});

it('reconciles a Viewer’s customer balance, all-period statement, and receivables after hydration', async () => {
  const company = { id: 1, name: 'QA Company', currency: 'INR' };
  const customer = { id: 98, companyId: 1, backendPartyId: 'qa-customer', name: 'QA Customer' };
  const invoice = (id, number, total, fields = {}) => ({
    id, number, total, customerId: 'qa-customer', customerName: 'Historical customer name',
    branchId: 'head-office', warehouseId: 'main-store', date: '2026-12-02', status: 'Unpaid', ...fields,
  });
  listInvoicesApi.mockResolvedValue([
    invoice('invoice-1', 'INV-1', 1250),
    invoice('invoice-2', 'INV-2', 150, { paidAmount: 44, status: 'Partially Paid' }),
    invoice('legacy', 'QA-KB-001', 111, { customerId: '3', customerName: '  QA CUSTOMER ', warehouseId: '' }),
    invoice('draft', 'DRAFT-1', 900, { status: 'Draft' }),
    invoice('restricted', 'OTHER-BRANCH', 800, { branchId: 'other-office', warehouseId: 'other-store' }),
    invoice('different-party', 'OTHER-CUSTOMER', 600, { customerId: 'unrelated-customer', customerName: customer.name }),
  ]);
  listPayments.mockImplementation(async ({ direction }) => direction === 'RECEIPT' ? [{
    id: 'receipt-2', number: 'RCPT-2', direction: 'RECEIPT', date: '2026-12-03', amount: 44,
    partyId: 'qa-customer', partyType: 'CUSTOMER', status: 'POSTED',
    allocations: [{ docType: 'INVOICE', docId: 'invoice-2', amount: 44 }],
  }] : []);

  const book = await hydrate({
    companies: [company], customers: [customer, { id: 3, companyId: 1, name: 'Another customer' }],
    invoices: [{ id: 5, companyId: 1, backendInvoiceId: 'invoice-2', number: 'INV-2',
      customerId: 3, customerName: 'Historical customer name', date: '2026-12-02',
      total: 150, paidAmount: 44, status: 'Partially Paid' }],
  });
  expect(book.invoices.find((row) => row.number === 'INV-2')).toMatchObject({
    id: 5, customerId: customer.id, partyId: customer.backendPartyId,
    branchId: 'head-office', warehouseId: 'main-store', paidAmount: 44,
  });

  const location = {
    hasBranchRestriction: true, activeBranchId: 'head-office', activeWarehouseId: 'main-store',
    warehouseBranch: new Map([['main-store', 'head-office'], ['other-store', 'other-office']]),
    allowedBranchIdSet: new Set(['head-office']), allowedWarehouseIdSet: new Set(['main-store']),
  };
  const scoped = { ...book, invoices: book.invoices.filter((row) => isDocumentInBooksLocation(row, location)) };
  expect(scoped.invoices.map((row) => row.number)).not.toContain('OTHER-BRANCH');
  expect(scoped.invoices.map((row) => row.number)).toContain('QA-KB-001');
  const report = buildCatalogReport(scoped, company.id, 'Outstanding Receivables');
  const customerRows = report.rows.filter((row) => row.raw.customerId === customer.id);
  expect(customerRows.map((row) => [row.number, row.outstanding]).sort()).toEqual([
    ['INV-1', 1250], ['INV-2', 106], ['QA-KB-001', 111],
  ]);

  render(<PermissionContext.Provider value={{
    loading: false, permissions: new Set(['MASTERS::Customers::VIEW', 'SALES::Invoices::VIEW']),
    can: (permission) => permission.endsWith('::VIEW'),
  }}>
    <CustomersList db={scoped} currentCompany={company} setDb={() => {}} />
  </PermissionContext.Provider>);
  const customerRow = screen.getByText('QA Customer').closest('tr');
  expect(customerRow).toHaveTextContent('1,467.00');
  fireEvent.click(customerRow);
  fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
  expect(screen.getByText('3 sales invoices')).toBeInTheDocument();
  expect(screen.getByText(/1,467\.00 currently due/)).toBeInTheDocument();
  expect(within(screen.getByText('INV-2').closest('tr')).getByText(/106\.00/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Statement' }));
  expect(screen.getByLabelText('Transaction period')).toHaveDisplayValue('All periods');
  for (const number of ['INV-1', 'INV-2', 'QA-KB-001', 'RCPT-2']) {
    expect(screen.getByRole('button', { name: number })).toBeInTheDocument();
  }
  expect(screen.queryByText('OTHER-CUSTOMER')).not.toBeInTheDocument();
  expect(screen.queryByText('DRAFT-1')).not.toBeInTheDocument();
  expect(screen.getAllByText(/1,467\.00/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Customers', exact: true }));
  expect(screen.getByRole('button', { name: 'QA Customer', exact: true })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(screen.getByRole('tab', { name: 'Statement' })).toBeInTheDocument();

});

describe('sales order conversion after reopening Books', () => {
  it('uses the saved party in this company, including for a cached order', async () => {
    listDocsApi.mockImplementation(async (kind) => kind === 'salesOrder' ? [
      { id: 'so1', number: 'SO-1', partyId: 'p1', partyName: 'Paper' },
      { id: 'so2', number: 'SO-2', partyId: 'p1', partyName: 'Old name' },
      { id: 'so3', number: 'SO-3', partyId: 'missing', partyName: 'Paper' },
      { id: 'so4', number: 'SO-4', partyName: 'Paper' },
      { id: 'so5', number: 'SO-5', partyName: 'Stationery' },
    ] : []);
    const book = await hydrate({
      customers: [
        { id: 2, companyId: 2, backendPartyId: 'p1', name: 'Paper' },
        { id: 3, companyId: 1, backendPartyId: 'p2', name: 'Paper' },
        { id: 4, companyId: 1, backendPartyId: 'p1', name: 'Paper' },
        { id: 5, companyId: 1, displayName: 'Stationery' },
      ],
      salesOrders: [{ id: 22, companyId: 1, backendDocId: 'so1', number: 'SO-1', customerId: 3 }],
    });
    expect(book.salesOrders.map((row) => row.customerId)).toEqual([4, 4, '', '', 5]);
    expect(book.salesOrders[0].id).toBe(22);
  });
});

it('keeps reopened invoice, bill and order lines linked to the local stock item', async () => {
  const items = [{ itemId: 'stock-1', quantity: 2 }, { description: 'Freight' }];
  listDocsApi.mockImplementation(async (kind) => ['bill', 'salesOrder'].includes(kind)
    ? [{ id: kind, number: '1', items }] : []);
  listInvoicesApi.mockResolvedValue([{ id: 'inv', number: '2', items }]);
  const book = await hydrate({ items: [
    { id: 3, companyId: 2, backendItemId: 'stock-1' },
    { id: 9, companyId: 1, backendItemId: 'stock-1' },
  ] });
  for (const rows of [book.invoices, book.salesOrders, book.bills]) {
    expect(rows[0].items).toEqual([{ itemId: 9, quantity: 2 }, { description: 'Freight' }]);
  }
});

it('matches a statement to the local voucher by server ID after a fresh login', async () => {
  listPayments.mockImplementation(async ({ direction }) => direction === 'PAYMENT' ? [{
    id: 'pay-remote', number: 'PAY-1', amount: 13.47, date: '2026-12-15', direction, status: 'POSTED',
  }] : []);
  listBankBook.mockResolvedValueOnce({ entries: [{
    id: 'row-remote', ledgerAccountId: 'bank', direction: 'OUT', source: 'STATEMENT',
    date: '2026-12-15', amount: 13.47, linkedPaymentId: 'pay-remote',
  }] });
  const result = await hydrate({ payments: [{ companyId: 2, id: 8, backendPaymentId: 'pay-other' }] });
  const local = result.payments.find((row) => row.backendPaymentId === 'pay-remote');
  expect(local.id).toBe(9);
  expect(result.bankTransactions[0].linkedPaymentId).toBe(local.id);
});


describe('ledger identity integration', () => {
  it('binds existing masters and restores payment direction and bank IDs without changing saved amounts', async () => {
    api.listVendors.mockResolvedValue({ vendors: [{ id: 'vendor-server', name: 'ABC' }] });
    getLedgerAccounts.mockResolvedValue({ accounts: [{ id: 'bank-server', name: 'Current Bank', accountType: 'ASSET', controlKind: 'BANK' }] });
    listPayments.mockImplementation(async ({ direction }) => direction === 'PAYMENT' ? [{ id: 'payment-server', number: 'PAY-1', direction: 'PAYMENT', partyType: 'VENDOR', partyId: 'vendor-server', ledgerAccountId: 'bank-server', amount: 90 }] : []);
    const book = await hydrate({ chartOfAccounts: [{ id: 1, companyId: 1, name: 'Current Bank' }], vendors: [{ id: 2, companyId: 1, name: 'ABC', accountId: 3 }], payments: [{ id: 4, companyId: 1, number: 'PAY-1', amount: 100, backendPaymentId: 'payment-server' }] });
    expect(book.chartOfAccounts).toHaveLength(1);
    expect(book.chartOfAccounts[0].serverLedgerAccountId).toBe('bank-server');
    expect(book.vendors[0]).toMatchObject({ id: 2, backendPartyId: 'vendor-server', accountId: 3 });
    expect(book.payments[0]).toMatchObject({ id: 4, amount: 100, direction: 'OUT', partyId: 'vendor-server', vendorId: 'vendor-server', ledgerAccountId: 'bank-server' });
  });
  it('keeps document postings separately from the manual journal list', async () => {
    getJournalEntries.mockResolvedValue({ entries: [{ id: 'sale-entry', sourceDocType: 'INVOICE', sourceDocId: 'sale-server', status: 'POSTED', lines: [] }] });
    const book = await hydrate();
    expect(book.journalEntries || []).toHaveLength(0);
    expect(book.postedLedgerEntries[0]).toMatchObject({ id: 'sale-entry', companyId: 1, sourceDocId: 'sale-server' });
  });
  it('retains the selected receipt ledgers and deductions across hydration', async () => {
    getLedgerAccounts.mockResolvedValue({ accounts: [{ id: 'rent-server', name: 'Rent', accountType: 'EXPENSE' }] });
    listPayments.mockImplementation(async ({ direction }) => direction === 'RECEIPT' ? [{ id: 'receipt-server', number: 'RCPT-1', direction: 'RECEIPT', amount: 90, deductions: [{ kind: 'TDS', amount: 10 }], ledgerAllocations: [{ ledgerAccountId: 'rent-server', amount: 100 }] }] : []);
    const book = await hydrate({ chartOfAccounts: [{ id: 7, companyId: 1, name: 'Rent' }] });
    expect(book.payments[0]).toMatchObject({ direction: 'IN', amount: 100, netCashAmount: 90, tdsAmount: 10 });
    expect(book.payments[0].ledgerAllocations[0].ledgerId).toBe('7');
  });
});

it('loads every journal page across permitted locations before replacing the snapshot',async()=>{
 getJournalEntries.mockResolvedValueOnce({entries:[{id:'first',sourceDocType:'IMPORT_JOURNAL',lines:[]}],nextCursor:'first'}).mockResolvedValueOnce({entries:[{id:'older',sourceDocType:'INVOICE',lines:[]}],nextCursor:null});
 const book=await hydrate();
 expect(book.postedLedgerEntries.map(entry=>entry.id)).toEqual(['first','older']);
 expect(getJournalEntries).toHaveBeenNthCalledWith(1,200,'',{allBranches:true,cursor:''});
 expect(getJournalEntries).toHaveBeenNthCalledWith(2,200,'',{allBranches:true,cursor:'first'});
});

it('places backend income and expense ledgers in their proper groups and repairs prior generated cash placement',async()=>{
 getLedgerAccounts.mockResolvedValue({accounts:[{id:'professional',name:'Professional fees',accountType:'EXPENSE'},{id:'sales',name:'Sales Accounts',accountType:'INCOME',controlKind:'SALES'}]});
 const book=await hydrate({accountTypes:[{id:1,companyId:1,name:'Assets',accountClass:'Asset'},{id:2,companyId:1,name:'Expenses',accountClass:'Expense',main:'P&L'},{id:3,companyId:1,name:'Income',accountClass:'Income',main:'P&L'}],accountGroups:[{id:10,companyId:1,name:'Cash-in-Hand',typeId:1},{id:20,companyId:1,name:'Indirect Expenses',typeId:2},{id:30,companyId:1,name:'Sales Accounts',typeId:3}],chartOfAccounts:[{id:1,companyId:1,name:'Professional fees',serverLedgerAccountId:'professional',type:'Asset',groupId:10,hydratedFromServer:true}]});
 expect(book.chartOfAccounts.find(account=>account.name==='Professional fees')).toMatchObject({id:1,type:'Expense',groupId:20,main:'P&L'});
 expect(book.chartOfAccounts.find(account=>account.name==='Sales Accounts')).toMatchObject({type:'Income',groupId:30,main:'P&L'});
});

it.each([{}, { backendItemId: 'cycle' }])('refreshes cached item type during company sync', async (link) => {
  api.listItems.mockResolvedValue({ items: [{ id: 'cycle', code: '20000', name: 'Cycle 14m', itemType: 'STOCK' }] });
  const local = { companyId: 1, id: 17, code: '20000', name: 'Cycle 14m', type: 'Service', ...link };
  const book = await hydrate({ items: [local] });
  expect(book.items).toEqual([{ ...local, backendItemId: 'cycle', type: 'Goods' }]);
});

it.each([{}, { backendItemId: 'cmuhdyc970005glg6mykesktb' }])('repairs stale Cycle 14m inventory tracking on refresh', async (link) => {
  const server = { id: 'cmuhdyc970005glg6mykesktb', name: 'Cycle 14m', code: '20000', itemType: 'STOCK' };
  api.listItems.mockResolvedValue({ items: [server, { ...server, id: 'other', code: '20001', name: 'Other' }] });
  const local = { companyId: 1, id: 17, name: server.name, code: server.code, type: 'Goods', trackInventory: false, ...link };
  const other = { ...local, id: 18, name: 'Other', code: '20001', backendItemId: 'other' };
  const book = await hydrate({ items: [local, other] });
  expect(book.items[0]).toMatchObject({ id: 17, type: 'Goods', trackInventory: true, backendItemId: server.id });
  expect(book.items[1]).toEqual(other);
});
