import { computeGstForLine } from '../../utils/gst';
import { returnedQtyByItem } from '../../utils/returns';
import { mergeInvoiceLines } from './invoiceLineImportModel';

/** Build lines atomically; document posting and stock checks remain in the form's save flow. */
export function prepareDocumentImport(rows, { items, existing, replace, dimensions, isIntra, taxEnabled = true, getDefaults, source, requireSource = false, notes = [], linkKey, excludeNoteId }) {
  if (requireSource && !source) throw new Error('Select the original document first, or choose the on-account option.');
  const sourceItems = source?.items || [];
  const imported = rows.map(({ itemName: _itemName, ...row }) => {
    const item = items.find(item => String(item.id) === row.itemId && item.isActive !== false && item.active !== false);
    if (!item) throw new Error('An imported item is no longer available. Choose the file again.');
    const originals = sourceItems.filter(line => String(line.itemId) === row.itemId);
    if (source && !originals.length) throw new Error(`${item.name} is not on the selected original document.`);
    const defaults = originals[0] || getDefaults(item);
    if (originals.length > 1 && new Set(originals.map(line => JSON.stringify([line.rate, line.discountPct || 0, line.gstRate || 0, Number(line.discountAmount || 0) / Number(line.quantity || 1)]))).size > 1 && [row.rate, row.discountPct, row.gstRate].some(value => value === undefined)) throw new Error(`${item.name} has different prices or taxes on the original document. Enter Rate, Discount % and Tax % explicitly.`);
    const rate = row.rate ?? Number(defaults.rate || 0);
    const gstRate = row.gstRate ?? Number(defaults.gstRate ?? item.gstRate ?? 0);
    const discountPct = row.discountPct ?? Number(defaults.discountPct || 0);
    const discountAmount = row.discountPct === undefined ? Number(defaults.discountAmount || 0) * row.quantity / Number(defaults.quantity || row.quantity) : 0;
    const line = { ...row, discountAmount, description: row.description ?? defaults.description ?? item.name, rate, gstRate, discountPct, unit: item.unit || '', hsnSac: row.hsnSac ?? defaults.hsnSac ?? item.hsnSac ?? '', ...(dimensions ? { dimensions } : {}) };
    const totals = computeGstForLine({ ...line, gstRate: taxEnabled ? gstRate : 0, isIntra });
    return { ...line, ...totals, amount: totals.taxableAmount };
  });
  const merged = mergeInvoiceLines(existing, imported, replace);
  if (source) {
    const sold = new Map(), quantities = new Map();
    const returned = returnedQtyByItem(notes, linkKey, source.id, { excludeNoteId });
    sourceItems.forEach(line => sold.set(String(line.itemId), (sold.get(String(line.itemId)) || 0) + Number(line.quantity || 0)));
    merged.forEach(line => { if (line.itemId) quantities.set(String(line.itemId), (quantities.get(String(line.itemId)) || 0) + Number(line.quantity || 0)); });
    for (const [id, quantity] of quantities) {
      const remaining = Math.max(0, (sold.get(id) || 0) - (returned.get(id) || 0));
      if (!sold.has(id) || quantity > remaining + 0.0001) throw new Error(`${items.find(item => String(item.id) === id)?.name || 'Item'}: only ${remaining} can be returned. Reduce quantities or choose Replace existing lines.`);
    }
  }
  return merged;
}
