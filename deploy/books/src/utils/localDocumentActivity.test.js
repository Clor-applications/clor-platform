import { describe, expect, it } from 'vitest';
import { localDocumentActivities, recordLocalActivities } from './localDocumentActivity';
describe('local document activity', () => {
 it('records creation and actual changes without duplicates on unchanged saves', () => {
  const row = { id: 1, companyId: 2, number: 'I-1', total: 100 };
  const created = recordLocalActivities({ invoices: [] }, { invoices: [row] }, { name: 'Anand' }, '2026-12-05T10:00:00Z');
  expect(created.documentActivityHistory).toHaveLength(1);
  expect(created.documentActivityHistory[0].by.name).toBe('Anand');
  const unchanged = recordLocalActivities(created, { ...created, invoices: [{ ...row }] });
  expect(unchanged.documentActivityHistory).toHaveLength(1);
  const updated = recordLocalActivities(created, { ...created, invoices: [{ ...row, total: 200 }] }, { name: 'Suresh' });
  expect(updated.documentActivityHistory[1].metadata.changes.total).toEqual({ from: 100, to: 200 });
 });
 it('uses sample-generation evidence and finds receipt allocations in payments', () => {
  const db = { invoices: [{ id: 1, companyId: 2, sampleScenarioKey: 'sample' }], sampleScenarioSets: [{ key: 'sample', companyId: 2, createdAt: '2026-11-01T10:00:00Z' }], payments: [
   { id: 3, companyId: 2, number: 'R-3', direction: 'IN', date: '2026-11-02', allocations: [{ voucherType: 'invoice', voucherId: 1, amount: 40 }] },
   { id: 4, companyId: 99, date: '2026-11-02', allocations: [{ voucherType: 'invoice', voucherId: 1, amount: 999 }] },
  ] };
  const entries = localDocumentActivities(db, 2, 'invoice', 1);
  expect(entries).toHaveLength(2);
  expect(entries.find(event => event.action === 'CREATE').by.name).toBe('Sample data');
  expect(entries.find(event => event.action === 'PAYMENT_ALLOCATED').message).toContain('R-3 · 40 allocated');
  expect(entries.find(event => event.action === 'PAYMENT_ALLOCATED').metadata.dateOnly).toBe(true);
  expect(localDocumentActivities(db, 99, 'invoice', 1)).toEqual([]);
 });
 it('keeps server-linked documents on the server audit trail', () => {
  const row = { id: 1, companyId: 2, backendInvoiceId: 'server-id' };
  expect(recordLocalActivities({ invoices: [] }, { invoices: [row] }).documentActivityHistory).toBeUndefined();
  expect(localDocumentActivities({ invoices: [row] }, 2, 'invoice', 1)).toEqual([]);
 });
 it('does not invent a creator or recording timestamp for legacy records', () => {
  expect(localDocumentActivities({ invoices: [{ id: 1, companyId: 2 }] }, 2, 'invoice', 1)).toEqual([]);
 });
});
