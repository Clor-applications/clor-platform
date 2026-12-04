export const booksCompanyCode = (pathname = '') =>
  /^\/o\/([A-Za-z0-9][A-Za-z0-9-]{0,39})(?:\/|$)/.exec(pathname)?.[1].toUpperCase() || '';

export function resolveBooksOrg(context, code = '', requestedOrgId = '') {
  const activeOrg = String(context.activeOrgId || '');
  const firstAvailable = (context.orgs || []).find((membership) =>
    membership.orgId && !membership.org?.archivedAt && !membership.supportGrant
  );
  const linked = (context.orgs || []).find((membership) => {
    if (!code) return requestedOrgId && String(membership.orgId) === requestedOrgId;
    return [membership.org?.code, membership.org?.legacyCode].some((value) => String(value || '').toUpperCase() === code);
  });
  if ((code || requestedOrgId) && !linked?.orgId) throw new Error('You do not have access to the company in this link.');
  return String(linked?.orgId || activeOrg || firstAvailable?.orgId || '');
}

export function restoreBooksCompanyContext(context, storage, code = '', requestedOrgId = '') {
  const activeOrg = String(context.activeOrgId || '');
  const org = resolveBooksOrg(context, code, requestedOrgId);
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
