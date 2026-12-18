export function isDocumentInBooksLocation(row, {
  activeWarehouseId = '', activeBranchId = '', warehouseBranch, hasBranchRestriction,
  allowedWarehouseIdSet, allowedBranchIdSet,
}) {
  const warehouseId = String(row?.warehouseId || '').trim();
  const branchId = String(row?.branchId || '').trim() || warehouseBranch.get(warehouseId) || '';

  if (hasBranchRestriction) {
    if (warehouseId && !allowedWarehouseIdSet.has(warehouseId)) return false;
    if (!branchId || !allowedBranchIdSet.has(branchId)) return false;
  }

  // Older rows without a location remain visible to unrestricted users.
  if (!warehouseId && !branchId) return true;
  if (activeWarehouseId) {
    return warehouseId ? warehouseId === activeWarehouseId : branchId === warehouseBranch.get(activeWarehouseId);
  }
  return !activeBranchId || branchId === activeBranchId;
}
