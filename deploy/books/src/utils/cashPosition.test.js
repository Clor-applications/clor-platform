import { describe, expect, it } from 'vitest';
import { payables, receivables } from './cashPosition';

const date = '2026-12-12';
const doc = { companyId: 1, id: 11, date, total: 1000, paidAmount: 400, status: 'Partially Paid' };

describe('dashboard open balances', () => {
  it('uses the same posted customer credits for the total, ageing and customer row', () => {
    const credit = { companyId: 1, againstDocId: 'sale-1', total: 100, status: 'Open' };
    const db = {
      invoices: [{ ...doc, backendInvoiceId: 'sale-1', customerName: 'Retail' }],
      creditNotes: [credit, { ...credit, companyId: 2 }, { ...credit, status: 'Draft' }],
    };
    expect(receivables(db, 1, '2026-12-19')).toMatchObject({
      total: 500, overdue: 500, buckets: { d30: 500 }, byCustomer: [{ name: 'Retail', amount: 500 }],
    });
  });

  it('counts an allocated credit only once and drops fully settled and unposted sales', () => {
    const db = {
      invoices: [doc, { ...doc, id: 12, status: 'Pending Approval' }],
      creditNotes: [{ companyId: 1, originalInvoiceId: 11, total: 600, allocations: [{ docId: 11, amount: 600 }] }],
    };
    expect(receivables(db, 1, date)).toMatchObject({ total: 0, count: 0, byCustomer: [] });
    db.creditNotes[0].allocations[0].amount = 50;
    expect(receivables(db, 1, date).total).toBe(550);
  });

  it('deducts vendor returns and source tax without applying bill notes to an expense with the same local ID', () => {
    const db = {
      bills: [{ ...doc, tdsAmount: 20 }],
      debitNotes: [{ companyId: 1, originalBillId: 11, total: 100 }],
      expenses: [{ ...doc, total: 60, paidAmount: 0, tdsAmount: 10 }],
    };
    expect(payables(db, 1, date)).toMatchObject({ total: 530, count: 2, dueThisWeek: 530 });
  });
});
