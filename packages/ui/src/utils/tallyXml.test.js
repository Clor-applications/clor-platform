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
