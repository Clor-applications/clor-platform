export const branchOptionLabel = (branch) => {
  const name = String(branch?.branchName || branch?.name || '').trim();
  const code = String(branch?.branchCode || branch?.code || '').trim();
  return name && code ? `${code} · ${name}` : name || code;
};

export function branchLabel(record, branches = [], warehouses = []) {
  const warehouse = warehouses.find((row) => String(row?.id) === String(record?.warehouseId || ''));
  const branchId = String(record?.branchId || warehouse?.branchId || '').trim();
  const branch = branches.find((row) => String(row?.id) === branchId);
  return branchOptionLabel(branch) || record?.branchName || '—';
}
