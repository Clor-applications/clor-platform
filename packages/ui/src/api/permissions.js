import { getAccessToken } from '@platform/accessToken';
import { apiFetch } from '@platform/http';
import { branchId, requireOrgId as orgId } from '@platform/context';
import { shareWhile } from '../utils/shareWhile';

export const getPermissionCatalog = () =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/permissions/catalog`, { skipWarehouseHeader: true });

const askMyPermissions = () =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/permissions/me`, { skipWarehouseHeader: true });

/**
 * What the signed-in person may do here. The frame, the page and the menu counts all ask as a company opens, so a
 * question already on its way is shared between them; an answer is never kept. After a role change ask with
 * `getMyPermissionsAgain`, which never joins an earlier question.
 */
export const getMyPermissions = () =>
  shareWhile(`permissions|${orgId()}|${branchId() || ''}|${getAccessToken() || ''}`, askMyPermissions);
export const getMyPermissionsAgain = () => askMyPermissions();

export const getRolePermissions = (roleId) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/roles/${encodeURIComponent(roleId)}/permissions`, {
    skipWarehouseHeader: true,
  });

/**
 * Replaces a role's grants. `levels` carries the field level of every grant
 * above 0: the server writes an absent level as 0, so a save that left them
 * out quietly took discount and amount-paid rights away from the role.
 */
export const setRolePermissions = (roleId, permissions, levels = {}) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/roles/${encodeURIComponent(roleId)}/permissions`, {
    method: 'PUT',
    body: { permissions, levels },
    skipWarehouseHeader: true,
  });

export const expandPreset = (roleId, preset) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/roles/${encodeURIComponent(roleId)}/permissions/preset`, {
    method: 'POST',
    body: { preset },
    skipWarehouseHeader: true,
  });
