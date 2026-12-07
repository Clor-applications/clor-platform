import { createItem, updateItem } from '../api/masters';
import { hasApiSession } from '../api/purchaseDocs';
import { notify } from '../components/ui/notify';

/** The item as the server stores it. */
export const toServerItem = (item, { preserveOpening = false } = {}) => ({
  code: String(item?.code || '').trim() || undefined,
  name: String(item?.name || '').trim(),
  itemType: String(item?.type || 'Goods').toLowerCase().replace(/[_\s-]+/g, '') === 'capitalasset' ? 'CAPITAL_ASSET' : String(item?.type || 'Goods').toLowerCase() === 'service' ? 'SERVICE' : 'STOCK',
  unit: String(item?.unit || 'Pcs'),
  hsnSac: String(item?.hsnSac || '').trim() || undefined,
  description: String(item?.description || '').trim() || undefined,
  category: item?.category == null ? undefined : String(item.category).trim(),
  gstRate: Number(item?.gstRate) || 0,
  salePrice: Number(item?.salePrice) || 0,
  purchasePrice: Number(item?.purchasePrice) || 0,
  ...(!preserveOpening && {
    openingQty: Number(item?.openingQty) || 0,
    openingRate: item?.openingRate == null ? undefined : Number(item.openingRate),
    openingDate: item?.openingDate == null ? undefined : String(item.openingDate).slice(0, 10),
    openingWarehouseId: Number(item?.openingQty) > 0 ? String(item?.openingWarehouseId || '').trim() || null : null,
    openingBranchId: Number(item?.openingQty) > 0 ? String(item?.openingBranchId || '').trim() || null : null,
  }),
  reorderLevel: item?.reorderLevel === undefined ? undefined : Number(item.reorderLevel) || 0,
  trackBy: String(item?.trackingType || 'NONE') === 'NONE' ? 'NONE' : 'BATCH',
  isActive: item?.isActive !== false,
});


/**
 * Write-through for the item master.
 *
 * An item created from the Items screen was written to the browser and nowhere
 * else. The identical item created from the picker on an invoice line — the
 * "create it while typing" path — was written through, so whether a company's
 * catalogue survived a change of machine depended on which screen somebody
 * happened to use to add it.
 *
 * It is worse than a lost master. Hydration matches a server item to the local
 * one by `backendItemId`, so a browser-only item is invisible to it: the
 * catalogue on a second device comes back missing exactly the items the first
 * device typed into the Items screen, and an invoice line pointing at one of
 * them has no server item behind it.
 *
 * The rule is the one every other master follows: the row is kept locally
 * whatever the server says, so nothing typed is lost, and a refusal is
 * reported rather than swallowed.
 */
export const saveItemToServer = async (item) => {
  if (!hasApiSession()) return {};
  try {
    const saved = await createItem(toServerItem(item));
    const id = saved?.item?.id;
    // The item is known by its server id from here on (utils/itemIdentity.js).
    return id ? { backendItemId: String(id), id: String(id) } : {};
  } catch (e) {
    notify.error(`Saved on this device only — the server refused it: ${String(e?.message || e)}`);
    return {};
  }
};

/**
 * An edit, written through.
 *
 * Edits stayed in the browser, so a corrected opening quantity or a changed
 * type never reached the server — and the server's stock ledger, which counts
 * opening stock from the item, kept the old figure. Returns false when the
 * server refused; the local edit stands either way, as on create.
 */
export const updateItemOnServer = async (item, options) => {
  if (!item?.backendItemId || !hasApiSession()) return true;
  try {
    await updateItem(item.backendItemId, toServerItem(item, options));
    return true;
  } catch (e) {
    notify.error(`Changed on this device only — the server refused it: ${String(e?.message || e)}`);
    return false;
  }
};

export default saveItemToServer;
