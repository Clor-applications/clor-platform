export const branchOptionLabel = (branch) => branch?.name || branch?.branchName || branch?.code || branch?.branchCode || '';

export function branchLabel(record, branches = [], warehouses = []) {
  const warehouse = warehouses.find((row) => String(row?.id) === String(record?.warehouseId || ''));
  const branchId = String(record?.branchId || warehouse?.branchId || '').trim();
  const branch = branches.find((row) => String(row?.id) === branchId);
  return branchOptionLabel(branch) || record?.branchName || '—';
}
