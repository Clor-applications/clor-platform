// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildTallyMastersXml, buildTallyVouchersXml } from './tallyXml';
import * as standalone from '../../../../deploy/books/src/utils/tallyXml';

const company = { id: 8 };
const posting = {
  companyId: 8, branchId: 'north', date: '2026-09-30', sourceDocType: 'PAYROLL_RUN',
  backendEntryId: 'pay-1', number: 'PAY-1', status: 'POSTED',
  lines: [{ accountName: 'Salary & bonus', debit: 1500 }, { accountName: 'Salary payable', credit: 1500 }],
};
const september = { from: '2026-09-01', to: '2026-09-30' };
const unrelated = { ...posting, lines: [{ accountName: 'Private payroll', debit: 500 }] };

for (const [name, api] of Object.entries({ shared: { buildTallyMastersXml, buildTallyVouchersXml }, standalone })) {
  describe(name + ' Books journal exports', () => {
    it('includes one balanced voucher and its masters, excluding other companies and unposted journals', () => {
      const db = {
        payrollJournalEntries: [posting, posting, { ...unrelated, companyId: 9, backendEntryId: 'other' },
          { ...unrelated, backendEntryId: 'draft', status: 'DRAFT' }],
        journalEntries: [{ ...unrelated, sourceDocType: 'MANUAL', status: 'Draft', backendEntryId: null }],
      };
      const result = api.buildTallyVouchersXml(db, company, september);
      expect(result.counts.Journal).toBe(1);
      expect(result.xml.match(/<VOUCHERNUMBER>PAY-1<\/VOUCHERNUMBER>/g)).toHaveLength(1);
      expect(result.xml).toContain('<AMOUNT>-1500</AMOUNT>');
      expect(result.xml).toContain('<AMOUNT>1500</AMOUNT>');
      expect(result.xml).not.toContain('Private payroll');
      const masters = api.buildTallyMastersXml(db, company);
      expect(masters).toContain('Salary &amp; bonus');
      expect(masters).not.toContain('Private payroll');
      expect(api.buildTallyVouchersXml(db, company, { types: ['Sales'] }).counts.Journal).toBe(0);
    });
    it('keeps the original, its reversal and a manual journal distinct across posting periods', () => {
      const original = { ...posting, status: 'REVERSED', reversedById: 'pay-2' };
      const reversal = { ...posting, date: '2026-10-01', backendEntryId: 'pay-2', number: 'PAY-2',
        reversesId: 'pay-1', lines: posting.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) };
      const db = { journalEntries: [{ ...posting, number: 'JV-1', sourceDocType: 'MANUAL', backendEntryId: 'manual' }],
        payrollJournalEntries: [original, reversal] };
      const prior = api.buildTallyVouchersXml(db, company, september);
      expect(prior.counts.Journal).toBe(2);
      expect(prior.xml).toContain('PAY-1');
      expect(prior.xml).not.toContain('PAY-2');
      expect(api.buildTallyVouchersXml(db, company, { from: '2026-10-01' }).xml).toContain('PAY-2');
      expect(api.buildTallyVouchersXml(db, company).counts.Journal).toBe(3);
    });
  });
}

it('respects selected and permitted branches, including a warehouse without an accessible parent', async () => {
  const { payrollForLocation } = await import('./bookJournals');
  const rows = [posting, { ...posting, branchId: 'south' }, { ...posting, branchId: null }];
  const scope = { warehouseBranch: new Map([['stock', 'north']]), allowedBranchIdSet: new Set(['north']), hasBranchRestriction: true };
  expect(payrollForLocation(rows, scope)).toEqual([posting]);
  expect(payrollForLocation(rows, { ...scope, activeWh: 'stock' })).toEqual([posting]);
  expect(payrollForLocation(rows, { ...scope, activeWh: 'missing' })).toEqual([]);
  expect(payrollForLocation(rows, { ...scope, activeBr: 'south' })).toEqual([]);
  expect(payrollForLocation(rows, { ...scope, activeBr: 'south', hasBranchRestriction: false })).toEqual([rows[1]]);
});

for (const [name, api] of Object.entries({ shared: { buildTallyMastersXml, buildTallyVouchersXml }, standalone })) {
  it(name + ' keeps posted voucher numbers and bank postings through a fresh sync', () => {
    const payment = { id: 'remote-id', companyId: 8, date: '2026-09-10', amount: 15000, ledgerAccountId: 'server-bank',
      ledgerAccountName: 'Old name', cashBankAccountId: 17, voucherType: 'payment', vendorName: 'Office Supplies', number: '22' };
    const db = {
      chartOfAccounts: [
        { id: 17, companyId: 9, serverLedgerAccountId: 'server-bank', name: 'Other company bank' },
        { id: 17, companyId: 8, serverLedgerAccountId: 'server-bank', name: 'Cashback & Co', controlKind: 'BANK' },
      ],
      payments: [payment, { ...payment, id: 'rc', customerName: 'Customer', voucherType: 'receipt', number: '15' }],
      journalEntries: [{ ...posting, lines: [{ accountName: 'Cashback & Co', debit: 1 }, { accountName: 'Float', credit: 1 }] }],
    };
    const { xml } = api.buildTallyVouchersXml(db, company, { types: ['Payment', 'Receipt'] });
    expect(xml).toContain('<VOUCHERNUMBER>22</VOUCHERNUMBER>');
    expect(xml).toContain('<VOUCHERNUMBER>15</VOUCHERNUMBER>');
    expect(xml.match(/<LEDGERNAME>Cashback &amp; Co<\/LEDGERNAME>/g)).toHaveLength(2);
    expect(xml).not.toMatch(/Other company|Old name|PAY-remote-id/);
    const masters = api.buildTallyMastersXml(db, company);
    expect(masters.match(/<LEDGER NAME="Cashback &amp; Co"/g)).toHaveLength(1);
    expect(masters).toContain('<PARENT>Bank Accounts</PARENT>');
  });

  it(name + ' preserves legacy voucher IDs and payment ledger names when chart data is missing', () => {
    const db = { cashBankAccounts: [{ companyId: 8, id: 7, name: 'Old bank' }],
      payments: [
        { companyId: 8, voucherType: 'receipt', receiptNo: 'R-7', cashBankAccountId: 7, amount: 42, customerName: 'Customer' },
        { companyId: 8, voucherType: 'payment', paymentNo: 'P-8', ledgerAccountName: 'Online bank', amount: 40, vendorName: 'Vendor' },
      ] };
    const { xml } = api.buildTallyVouchersXml(db, company);
    for (const value of ['R-7', 'P-8', 'Online bank', 'Old bank']) expect(xml).toContain('>' + value + '<');
    expect(api.buildTallyMastersXml(db, company)).toContain('NAME="Online bank"');
  });
}
