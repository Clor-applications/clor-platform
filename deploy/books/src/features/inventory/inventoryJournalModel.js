import { buildItemStockLedger, isStockItem, roundStockQty } from '../../utils/inventory';
import { itemQuantityPrecision, quantityFitsUnit } from '../../data/uoms';
import { round2 } from '../../utils/money';
import { blockIfClosed } from '../../utils/bookClose';

export const isInventoryJournal = (row) => row?.kind === 'inventoryJournal';

export const materialAmount = (line) => round2(Number(line.quantity || 0) * Number(line.rate || 0));
export const materialTotal = (lines) => round2(lines.reduce((sum, line) => sum + materialAmount(line), 0));

export const conversionTotal = (materials, expenses = []) =>
  round2(materialTotal(materials) + expenses.reduce((sum, line) => sum + round2(Number(line.amount || 0)), 0));

export function prepareInventoryJournal(db, companyId, form) {
  const { date, warehouseId, consumption, production, expenses = [] } = form;
  const fail = (message) => ({ error: message });
  if (!date) return fail('Choose a journal date.');
  const closed = blockIfClosed(db, companyId, date, 'This inventory journal');
  if (closed) return fail(closed);
  if (!warehouseId) return fail('Choose a warehouse.');

  const items = new Map((db.items || [])
    .filter((item) => String(item.companyId) === String(companyId) && isStockItem(item))
    .map((item) => [String(item.id), item]));
  for (const [label, lines] of [['Consumption', consumption], ['Production', production]]) {
    if (!lines.length) return fail(`Add at least one ${label.toLowerCase()} item.`);
    for (const [index, line] of lines.entries()) {
      const row = `${label} line ${index + 1}`;
      const item = items.get(String(line.itemId));
      if (!item || item.trackInventory === false) return fail(`${row}: select an inventory item.`);
      if (['BATCH', 'BATCH_EXPIRY', 'SERIAL', 'BATCH_SERIAL'].includes(String(item.trackingType || '').toUpperCase())) {
        return fail(`${row}: batch- and serial-tracked items require lot allocation.`);
      }
      if (!(Number(line.quantity) > 0) || !quantityFitsUnit(line.quantity, itemQuantityPrecision(db, companyId, line) ?? 6)) {
        return fail(`${row}: enter a positive quantity within the unit's decimal precision.`);
      }
      if (String(line.rate ?? '').trim() === '' || !Number.isFinite(Number(line.rate)) || Number(line.rate) < 0 || !Number.isFinite(materialAmount(line))) {
        return fail(`${row}: enter a valid, nonnegative rate.`);
      }
    }
  }
  const expenseLines = [];
  for (const [index, line] of expenses.entries()) {
    const name = String(line.name || '').trim();
    const amount = Number(line.amount);
    if (!name) return fail(`Expense line ${index + 1}: enter an expense name.`);
    if (!Number.isFinite(amount) || round2(amount) <= 0) return fail(`Expense line ${index + 1}: enter a positive amount.`);
    expenseLines.push({ name, amount: round2(amount) });
  }
  if (conversionTotal(consumption, expenseLines) !== materialTotal(production)) {
    return fail('Production value must equal total consumption and expenses.');
  }

  const required = new Map();
  for (const line of consumption) {
    const id = String(line.itemId);
    required.set(id, roundStockQty((required.get(id) || 0) + Number(line.quantity)));
  }
  for (const [itemId, quantity] of required) {
    const dated = buildItemStockLedger({ db, companyId, itemId, warehouseId, toDate: date });
    const available = dated.rows.at(-1)?.balanceQty ?? dated.openingQty;
    if (available < quantity) return fail(`${items.get(itemId).name}: ${available} available in this warehouse on the journal date.`);
    const produced = production.filter((line) => String(line.itemId) === itemId).reduce((sum, line) => sum + Number(line.quantity), 0);
    const future = buildItemStockLedger({ db, companyId, itemId, warehouseId, fromDate: date });
    if (future.rows.some((row) => row.date > date && roundStockQty(row.balanceQty + produced - quantity) < 0)) {
      return fail(`${items.get(itemId).name}: this journal would leave insufficient stock for a later transaction.`);
    }
  }

  const snapshot = (lines) => lines.map((line) => ({
    itemId: String(line.itemId),
    itemName: items.get(String(line.itemId)).name,
    unit: items.get(String(line.itemId)).unit || '',
    quantity: Number(line.quantity),
    rate: Number(line.rate),
    amount: materialAmount(line),
  }));
  return { consumption: snapshot(consumption), production: snapshot(production), expenses: expenseLines };
}
