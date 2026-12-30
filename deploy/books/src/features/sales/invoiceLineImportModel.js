import { parseCsv } from '../../utils/csv';

export const LINE_IMPORT_COLUMNS = ['Item Code', 'Item Name', 'Quantity', 'Rate', 'Discount %', 'Tax %', 'Description', 'Unit', 'HSN/SAC'];
const key = value => String(value ?? '').trim().toLowerCase();
const headerKey = value => key(value).replace(/[^a-z0-9]/g, '');
const aliases = { itemcode: 'code', code: 'code', sku: 'code', itemname: 'name', item: 'name', name: 'name', quantity: 'quantity', qty: 'quantity', rate: 'rate', price: 'rate', unitprice: 'rate', discount: 'discountPct', discountpct: 'discountPct', disc: 'discountPct', tax: 'gstRate', taxpct: 'gstRate', gst: 'gstRate', gstrate: 'gstRate', description: 'description', unit: 'unit', uom: 'unit', hsnsac: 'hsnSac', hsn: 'hsnSac' };

/** Validate the entire file before changing any invoice lines or item masters. */
export function parseInvoiceLines(text, items, { sections = [] } = {}) {
  if ((String(text).match(/"/g) || []).length % 2) return { lines: [], errors: ['The CSV has an unfinished quoted field. Save it as CSV UTF-8 and choose it again.'] };
  const { headers, rows } = parseCsv(text);
  const errors = [];
  const fields = headers.map(header => {
    const normalized = headerKey(header);
    return sections.length && normalized === 'section' ? 'section' : aliases[normalized];
  });
  headers.forEach((header, index) => { if (!fields[index]) errors.push(`Unrecognised column: ${header || '(blank)'}. Use the template headers.`); });
  if (!fields.includes('code') && !fields.includes('name')) errors.push('Include an Item Code or Item Name column.');
  if (sections.length && !fields.includes('section')) errors.push('Include a Section column.');
  if (!fields.includes('quantity')) errors.push('Include a Quantity column.');
  const known = fields.filter(Boolean);
  if (new Set(known).size !== known.length) errors.push('Two columns refer to the same field. Keep only one of each.');
  if (!rows.length) errors.push('The file has no line items.');
  if (rows.length > 1000) errors.push('Import up to 1,000 lines at a time.');
  if (errors.length) return { lines: [], errors };
  const codes = new Map(), names = new Map();
  for (const item of items.filter(item => item.isActive !== false && item.active !== false)) {
    for (const [map, value] of [[codes, item.code || item.itemCode], [names, item.name]]) {
      const normalized = key(value);
      if (normalized) map.set(normalized, [...(map.get(normalized) || []), item]);
    }
  }
  const lines = [];
  rows.forEach((source, index) => {
    const row = Object.fromEntries(headers.map((header, i) => [fields[i] || `ignored-${i}`, source[header]]));
    const label = `Row ${index + 2}`;
    const section = sections.find((name) => key(name) === key(row.section));
    if (sections.length) {
      if (section && [row.code, row.name, row.quantity, row.rate].every((value) => !key(value))) return;
      if (!section) { errors.push(`${label}: Section must be ${sections.join(' or ')}.`); return; }
    }
    const matches = key(row.code) ? codes.get(key(row.code)) || [] : names.get(key(row.name)) || [];
    if (matches.length !== 1) { errors.push(`${label}: ${matches.length ? 'item matches more than one record; use a unique item code' : 'item not found in the current company'}.`); return; }
    const item = matches[0];
    if (key(row.code) && key(row.name) && key(item.name) !== key(row.name)) { errors.push(`${label}: item code and name do not match.`); return; }
    const line = { itemId: String(item.id), itemName: item.name, ...(section ? { section } : {}) };
    const before = errors.length;
    for (const [field, title, required, max] of [['quantity', 'Quantity', true], ['rate', 'Rate', false], ['discountPct', 'Discount %', false, 100], ['gstRate', 'Tax %', false, 100]]) {
      const raw = String(row[field] ?? '').trim();
      if (!raw && !required) continue;
      const number = Number(raw);
      if (!raw || !Number.isFinite(number) || number < 0 || (field === 'quantity' && number === 0) || (max !== undefined && number > max)) errors.push(`${label}: enter a valid ${title}${field === 'quantity' ? ' greater than zero' : max ? ' between 0 and 100' : ' of zero or more'}.`);
      else line[field] = number;
    }
    if (row.unit && key(row.unit) !== key(item.unit)) errors.push(`${label}: unit must match the item's unit (${item.unit || 'not set'}).`);
    for (const field of ['description', 'hsnSac']) if (row[field]) line[field] = row[field];
    if (before === errors.length) lines.push(line);
  });
  if (!lines.length && !errors.length) errors.push('Enter at least one line item.');
  return { lines, errors };
}

export function mergeInvoiceLines(existing, imported, replace = false) {
  if (replace) return imported;
  const entered = existing.filter(line => line.itemId || String(line.description || '').trim() || Number(line.rate) || Number(line.amount) || Number(line.discountPct) || Number(line.discountAmount) || Number(line.quantity ?? 1) !== 1);
  return [...entered, ...imported];
}
