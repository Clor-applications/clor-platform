import { describe, expect, it } from 'vitest';
import { computeGstForLines } from '../../utils/gst';
import { cashJournalRows, documentJournalRows, invoiceJournalRows } from './InvoiceJournal';

describe('invoice journal preview', () => {
  it('balances the discounted receivable, individual sales lines and split GST', () => {
    const dimensions = [{ kind: 'PROFIT_CENTRE', allocations: [{ dimensionId: 'operations' }] }];
    const override = [{ kind: 'PROFIT_CENTRE', allocations: [{ dimensionId: 'retail' }] }];
    const invoice = computeGstForLines({
      lines: [
        { description: 'Service', rate: 100, quantity: 1, gstRate: 18 },
        { description: 'Goods', rate: 50, quantity: 2, gstRate: 18, dimensions: override },
      ],
      isIntra: true,
      invoiceDiscount: { type: 'pct', value: 10 },
    });

    expect(invoiceJournalRows(invoice, 'Acme', dimensions)).toEqual([
      { kind: 'AR', description: 'Invoice to Acme', debit: 21240 },
      { kind: 'SALES', description: 'Service', credit: 9000, dimensions },
      { kind: 'SALES', description: 'Goods', credit: 9000, dimensions: override },
      { kind: 'CGST_OUT', description: 'Output CGST', credit: 1620 },
      { kind: 'SGST_OUT', description: 'Output SGST', credit: 1620 },
    ]);
  });

  it('reflects IGST and both sides of the rounding rule', () => {
    const invoice = { subtotal: 100, igstTotal: 18, total: 118.01 };
    const credit = invoiceJournalRows(invoice);
    expect(credit.at(-2)).toMatchObject({ kind: 'IGST_OUT', credit: 1800 });
    expect(credit.at(-1)).toMatchObject({ kind: 'ROUNDING', credit: 1 });
    const debit = invoiceJournalRows({ ...invoice, total: 117.99 });
    expect(debit.at(-1)).toMatchObject({ kind: 'ROUNDING', debit: 1 });
    expect(invoiceJournalRows({ total: 0 })).toEqual([]);
  });
});

describe('transaction journal previews', () => {
  const centre = [{ kind: 'COST_CENTRE', allocations: [{ dimensionId: '1' }] }];
  const document = { subtotal: 100, igstTotal: 18, total: 118, lines: [{ taxableAmount: 100 }] };

  it('shows the bill vendor on its credit with notes or a purchase description', () => {
    const bill = { subtotal: 13100, total: 15458, cgstTotal: 1179, sgstTotal: 1179 };
    for (const notes of ['', 'November maintenance']) {
      const rows = documentJournalRows('bill', { ...bill, notes }, 'Sample Office Services');
      expect(rows.find(row => row.kind === 'AP')).toMatchObject({
        ledger: 'Sample Office Services', credit: 1545800, description: notes || 'Purchase Accounts',
      });
    }
  });

  it.each([
    ['bill', 'PURCHASES', 'IGST_IN', 'AP', 'debit', 'credit', 5],
    ['expense', 'EXPENSES', 'IGST_IN', 'AP', 'debit', 'credit', 5],
    ['creditNote', 'SALES', 'IGST_OUT', 'AR', 'debit', 'credit', 0],
    ['debitNote', 'PURCHASES', 'IGST_IN', 'AP', 'credit', 'debit', 0],
  ])('balances the %s journal with GST, party and centre details', (type, ledger, gst, party, side, opposite, tds) => {
    const rows = documentJournalRows(type, document, 'Acme', centre, tds);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: ledger, [side]: 10000, dimensions: centre }),
      expect.objectContaining({ kind: gst, [side]: 1800 }),
      expect.objectContaining({ kind: party, [opposite]: 11800 - tds * 100 }),
      ...(tds ? [expect.objectContaining({ kind: 'TDS_PAYABLE', credit: tds * 100 })] : []),
    ]));
  });

  it.each([
    ['IN', 'debit', 'credit', 'TDS_RECEIVABLE', 'AR'],
    ['OUT', 'credit', 'debit', 'TDS_PAYABLE', 'AP'],
  ])('reflects the cash leg, deductions and ledger allocations for %s', (direction, bankSide, partySide, tds, party) => {
    const rows = cashJournalRows({
      direction,
      directLines: [{ accountName: 'Services', [partySide]: 30, dimensions: centre }],
      bank: 'Main Bank',
      party: 'Acme',
      payment: { totalAmount: 100, netCash: 90, tds: 8, bankCharges: 2 },
    });
    for (const side of ['debit', 'credit']) {
      expect(rows.reduce((sum, row) => sum + (row[side] || 0), 0)).toBe(10000);
    }
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ledger: 'Main Bank', [bankSide]: 9000 }),
      expect.objectContaining({ kind: party, ledger: 'Acme', [partySide]: 7000 }),
      expect.objectContaining({ kind: tds, [bankSide]: 800 }),
      expect.objectContaining({ kind: 'BANK_CHARGES', [bankSide]: 200 }),
      expect.objectContaining({ ledger: 'Services', [partySide]: 3000, dimensions: centre }),
    ]));
  });
});

it('shows the selected expense and withholding accounts separately from narration', () => {
  const document = { subtotal: 100000, total: 118000, cgstTotal: 9000, sgstTotal: 9000,
    tdsLedgerName: 'Professional fees TDS', lines: [{ ledgerName: 'Professional fees', description: 'Consultation', amount: 100000 }] };
  const rows = documentJournalRows('expense', document, 'Vendor', [], 10000);
  expect(rows[0]).toMatchObject({ ledger: 'Professional fees', description: 'Consultation', debit: 10000000 });
  expect(rows.find(row => row.kind === 'TDS_PAYABLE')).toMatchObject({ ledger: 'Professional fees TDS', credit: 1000000 });
  expect(rows.at(-1)).toMatchObject({ ledger: 'Vendor', credit: 10800000 });
});
