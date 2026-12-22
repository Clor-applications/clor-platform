import { apiFetch } from '@platform/http';

export function reviewAdminImport(orgId, kind, details) {
  const path = kind === 'invitations' ? '/account/invitations' : `/orgs/${encodeURIComponent(orgId)}/branches`;
  return apiFetch(`${path}/import-review`, { method: 'POST', body: { ...details, orgId }, skipWarehouseHeader: true });
}

// Branches
export function listBranches(orgId, { download = false } = {}) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches${download ? '?download=1' : ''}`, { skipWarehouseHeader: true });
}

export function createBranch(orgId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}

export function updateBranch(orgId, branchId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches/${encodeURIComponent(branchId)}`, { method: 'PATCH', body: payload, skipWarehouseHeader: true });
}

export function deleteBranch(orgId, branchId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches/${encodeURIComponent(branchId)}`, { method: 'DELETE', skipWarehouseHeader: true });
}

// Roles
export function listRoles(orgId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/roles`, { skipWarehouseHeader: true });
}

export function createRole(orgId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/roles`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}

export function updateRole(orgId, roleId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/roles/${encodeURIComponent(roleId)}`, { method: 'PATCH', body: payload, skipWarehouseHeader: true });
}

export function deleteRole(orgId, roleId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/roles/${encodeURIComponent(roleId)}`, { method: 'DELETE', skipWarehouseHeader: true });
}

// Users
export function listUsers(orgId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users`, { skipWarehouseHeader: true });
}

export function createUser(payload) {
  return apiFetch(`/users`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}

export function deleteUser(orgId, userId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}`, { method: 'DELETE', skipWarehouseHeader: true });
}

export function updateUser(orgId, userId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: payload, skipWarehouseHeader: true });
}

/* Somebody has left (server: services/leavers.ts): reasons and what was waiting on them, then mark, or bring back. */
export function getLeaving(orgId, userId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/leaving`, { skipWarehouseHeader: true });
}
export function markUserLeft(orgId, userId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/leave`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}
export function reactivateUser(orgId, userId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/reactivate`, { method: 'POST', skipWarehouseHeader: true });
}

/* A company that has stopped trading (server: services/companyArchive.ts): read-only, reversible. */
export function getArchiveReasons() {
  return apiFetch('/account/companies/archive-reasons', { skipWarehouseHeader: true });
}
export function archiveCompany(orgId, payload) {
  return apiFetch(`/account/companies/${encodeURIComponent(orgId)}/archive`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}
export function reactivateCompany(orgId) {
  return apiFetch(`/account/companies/${encodeURIComponent(orgId)}/reactivate`, { method: 'POST', skipWarehouseHeader: true });
}

export function reviewUserPrimaryRole(orgId, userId, roleId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/role-review?roleId=${encodeURIComponent(roleId || '')}`, {
    skipWarehouseHeader: true,
  });
}

export function setUserPrimaryRole(orgId, userId, roleId, expected) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/role`, {
    method: 'PUT',
    body: { roleId: roleId || null, expected },
    skipWarehouseHeader: true,
  });
}

export function changeUserPassword(orgId, userId, password) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/password`, {
    method: 'POST',
    body: { password },
    skipWarehouseHeader: true,
  });
}

export function assignUserBranches(orgId, userId, branchIds, expectedBranchIds) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/branches`, {
    method: 'POST',
    body: { branchIds, expectedBranchIds },
    skipWarehouseHeader: true,
  });
}

/** Every role a person holds here, and the permissions they add up to. */
export function getUserAccess(orgId, userId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/access`, {
    skipWarehouseHeader: true,
  });
}

/**
 * Where a person works and as what, saved in one go: their branches with a
 * role in each, the warehouses they may use, and any role held at one
 * warehouse. It replaces their branches and directly assigned roles here.
 */
export function setUserAccess(orgId, userId, access) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/access`, {
    method: 'PUT',
    body: access,
    skipWarehouseHeader: true,
  });
}

export function getUserBranches(orgId, userId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/branches`, {
    skipWarehouseHeader: true,
  });
}

export function assignUserRole(orgId, userId, roleId, branchId = null) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/users/${encodeURIComponent(userId)}/roles`, {
    method: 'POST',
    body: { roleId, branchId },
    skipWarehouseHeader: true,
  });
}

// Warehouses
const warehouseLoads = new Map();

export function listWarehouses(orgId) {
  const key = String(orgId || '').trim();
  if (warehouseLoads.has(key)) return warehouseLoads.get(key);

  const request = apiFetch(`/orgs/${encodeURIComponent(key)}/warehouses`, { skipWarehouseHeader: true })
    .finally(() => warehouseLoads.delete(key));
  warehouseLoads.set(key, request);
  return request;
}

export function createWarehouse(orgId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/warehouses`, { method: 'POST', body: payload, skipWarehouseHeader: true });
}

export function updateWarehouse(orgId, warehouseId, payload) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/warehouses/${encodeURIComponent(warehouseId)}`, {
    method: 'PATCH',
    body: payload,
    skipWarehouseHeader: true,
  });
}

export function deleteWarehouse(orgId, warehouseId) {
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/warehouses/${encodeURIComponent(warehouseId)}`, {
    method: 'DELETE',
    skipWarehouseHeader: true,
  });
}

/**
 * Which companies one person can work in.
 *
 * Access used to be granted a company at a time — switch company, invite the
 * same email, pick a role — which made "what can this person see?" a question
 * you could only answer by visiting every company and looking.
 */
export function getUserCompanies(userId) {
  return apiFetch(`/users/${encodeURIComponent(userId)}/companies`, { skipWarehouseHeader: true });
}

/** The complete set. A company left out of the list is access taken away. */
export function setUserCompanies(userId, orgIds) {
  return apiFetch(`/users/${encodeURIComponent(userId)}/companies`, {
    method: 'PUT',
    body: { orgIds },
    skipWarehouseHeader: true,
  });
}

/**
 * The account, above any one company.
 *
 * Everything else in this product is scoped to a company, which is right for
 * doing the work and wrong for running the business that does it.
 */
export function getAccountOverview() {
  return apiFetch('/account/overview', { skipWarehouseHeader: true });
}
