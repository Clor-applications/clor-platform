export function purchaseOverviewRows(rows, companyId, restricted, branchIds, warehouseIds) {
  if (companyId == null) return [];
  return (rows || []).filter(row => {
    if (String(row.companyId) !== String(companyId)) return false;
    if (!restricted) return true;
    if (row.branchId != null && row.branchId !== '') return branchIds.has(String(row.branchId));
    return warehouseIds.has(String(row.warehouseId));
  });
}
