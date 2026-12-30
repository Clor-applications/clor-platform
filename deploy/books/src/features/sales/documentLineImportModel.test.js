import { expect, it } from 'vitest';
import { prepareDocumentImport } from './documentLineImportModel';
const items = [{ id: 1, name: 'Consulting', unit: 'Nos', salePrice: 100, purchasePrice: 60, gstRate: 18 }];
const source = { id: 10, items: [{ itemId: 1, quantity: 5, rate: 80, gstRate: 18, discountPct: 10 }] };
const row = { itemId: '1', quantity: 2 };
const options = { items, existing: [], isIntra: true, getDefaults: item => ({ rate: item.purchasePrice, gstRate: item.gstRate }), dimensions: [{ kind: 'COST_CENTRE', allocations: [{ dimensionId: 'centre-1', percentage: 100 }] }] };
it('uses bill purchase pricing, applies CSV overrides and inherits centres', () => {
  const [line] = prepareDocumentImport([{ ...row, rate: 50, discountPct: 10 }], options);
  expect(line.amount).toBe(90);
  expect(line.gstAmount).toBe(16.2);
  expect(line.dimensions).toEqual(options.dimensions);
  expect(prepareDocumentImport([row], options)[0].rate).toBe(60);
});
it('uses original return prices and discounts with proportionate fixed discounts', () => {
  const [line] = prepareDocumentImport([row], { ...options, source: { ...source, items: [{ ...source.items[0], discountAmount: 10 }] } });
  expect(line.rate).toBe(80);
  expect(line.discountPct).toBe(10);
  expect(line.discountAmount).toBe(4);
  expect(line.amount).toBe(140);
});
it('does not add tax for a bill when GST is disabled', () => expect(prepareDocumentImport([row], { ...options, taxEnabled: false })[0].gstAmount).toBe(0));
it('requires the original document for linked returns', () => expect(() => prepareDocumentImport([row], { ...options, requireSource: true })).toThrow(/Select the original/));
it('rejects items not on the source', () => expect(() => prepareDocumentImport([row], { ...options, source: { id: 10, items: [] } })).toThrow(/not on/));
it('counts earlier returns plus repeated imported and existing lines', () => {
  const context = { ...options, source, linkKey: 'originalBillId', notes: [{ id: 20, originalBillId: 10, items: [{ itemId: 1, quantity: 2 }] }] };
  expect(() => prepareDocumentImport([row, row], context)).toThrow(/only 3/);
  expect(() => prepareDocumentImport([row], { ...context, existing: [{ itemId: '1', quantity: 2 }] })).toThrow(/only 3/);
  expect(prepareDocumentImport([row], { ...context, existing: [{ itemId: '1', quantity: 2 }], replace: true })).toHaveLength(1);
});
it('ignores cancelled returns and excludes the current return when editing', () => {
  const notes = [{ id: 20, originalBillId: 10, items: [{ itemId: 1, quantity: 4 }] }, { id: 21, originalBillId: 10, status: 'Cancelled', items: [{ itemId: 1, quantity: 5 }] }];
  expect(prepareDocumentImport([row], { ...options, source, notes, linkKey: 'originalBillId', excludeNoteId: 20 })).toHaveLength(1);
});
it('requires explicit economics when the original repeats an item at different prices', () => expect(() => prepareDocumentImport([row], { ...options, source: { ...source, items: [...source.items, { ...source.items[0], rate: 90 }] } })).toThrow(/different prices/));
