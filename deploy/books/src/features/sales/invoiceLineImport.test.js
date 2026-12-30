import { describe, expect, it } from 'vitest';
import { LINE_IMPORT_COLUMNS, mergeInvoiceLines, parseInvoiceLines } from './invoiceLineImportModel';
const items = [{ id: 1, code: 'IT-01', name: 'Service Alpha', unit: 'Nos' }, { id: 2, code: 'IT-02', name: 'Service Beta', unit: 'Nos' }];
describe('invoice line import validation', () => {
  it('imports codes as strings, quoted descriptions and explicit zero prices', () => {
    const result = parseInvoiceLines('Item Code,Quantity,Rate,Discount %,Tax %,Description\nIT-01,2,0,10,18,"Work, phase one"', items);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]).toMatchObject({ itemId: '1', quantity: 2, rate: 0, discountPct: 10, gstRate: 18, description: 'Work, phase one' });
  });
  it('allows exact name matching and leaves blank optional fields for normal pricing', () => {
    const result = parseInvoiceLines('Item Name,Qty,Rate\nservice alpha,2,', items);
    expect(result.errors).toEqual([]);
    expect(result.lines[0].rate).toBeUndefined();
  });
  it.each([
    ['Item Code,Quantity\nMISSING,1', /not found/],
    ['Item Code,Quantity\nIT-01,0', /greater than zero/],
    ['Item Code,Quantity,Rate\nIT-01,1,-5', /Rate/],
    ['Item Code,Quantity,Discount %\nIT-01,1,101', /Discount/],
    ['Item Code,Quantity,Tax %\nIT-01,1,NaN', /Tax/],
    ['Item Code,Item Name,Quantity\nIT-01,Service Beta,1', /do not match/],
    ['Item Code,Quantity,Unit\nIT-01,1,Kg', /unit must match/],
    ['Item Code,Quantity,Qty\nIT-01,1,2', /same field/],
  ])('rejects invalid rows: %s', (text, expected) => expect(parseInvoiceLines(text, items).errors.join(' ')).toMatch(expected));
  it('does not resolve ambiguous names or inactive items', () => {
    expect(parseInvoiceLines('Item Name,Quantity\nService Alpha,1', [...items, { id: 3, name: 'Service Alpha' }]).errors.join()).toMatch(/more than one/);
    expect(parseInvoiceLines('Item Code,Quantity\nIT-01,1', [{ ...items[0], isActive: false }]).errors.join()).toMatch(/not found/);
  });
  it('accepts 1,000 rows but rejects larger files', () => {
    const csv = 'Item Code,Quantity\n' + Array(1000).fill('IT-01,1').join('\n');
    expect(parseInvoiceLines(csv, items).lines).toHaveLength(1000);
    expect(parseInvoiceLines(csv + '\nIT-01,1', items).errors.join()).toMatch(/1,000/);
  });
  it('has round-trip-compatible template headers', () => expect(parseInvoiceLines(LINE_IMPORT_COLUMNS.join(',') + '\nIT-01,,2,,,,,,', items).errors).toEqual([]));
  it('appends without retaining the untouched placeholder or losing entered lines', () => {
    const existing = { itemId: '2', quantity: 1, rate: 20 };
    const imported = [{ itemId: '1', quantity: 2, rate: 30 }];
    expect(mergeInvoiceLines([existing, { itemId: '', quantity: 1, rate: 0 }], imported)).toEqual([existing, ...imported]);
    expect(mergeInvoiceLines([existing], imported, true)).toEqual(imported);
  });
});
