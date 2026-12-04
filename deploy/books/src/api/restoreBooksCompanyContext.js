export function restoreBooksCompanyContext(context, storage) {
  const activeOrg = String(context.activeOrgId || '');
  const firstAvailable = (context.orgs || []).find((membership) =>
    membership.orgId && !membership.org?.archivedAt && !membership.supportGrant
  );
  const org = activeOrg || String(firstAvailable?.orgId || '');
  const existingOrg = String(storage.getItem('activeOrgId') || '');
  const allowed = Array.isArray(context.allowedBranchIds) ? context.allowedBranchIds.map(String) : [];
  const existingBranch = String(storage.getItem('activeBranchId') || '');
  const branch = org && org === activeOrg
    ? (allowed.includes(existingBranch) ? existingBranch : allowed[0] || '')
    : '';
  if (org !== existingOrg || branch !== existingBranch) {
    storage.removeItem('activeWarehouseId');
  }
  if (org) storage.setItem('activeOrgId', org);
  else storage.removeItem('activeOrgId');
  if (branch) {
    storage.setItem('activeBranchId', branch);
    storage.setItem('branchId', branch);
  } else {
    storage.removeItem('activeBranchId');
    storage.removeItem('branchId');
  }
  return { org, branch, warehouse: storage.getItem('activeWarehouseId') || '' };
}
