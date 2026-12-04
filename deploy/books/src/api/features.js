import { apiFetch } from './http';

const orgId = () => {
  const id = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!id) throw new Error('Missing active org. Please select an organization.');
  return id;
};

export const getFeatures = () =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/features`, { skipWarehouseHeader: true });

export const getFeatureCatalog = () =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/features/catalog`, { skipWarehouseHeader: true });

export const setFeatures = (features, { confirmCodeBackfill = false } = {}) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/features`, {
    method: 'PUT',
    body: { features, confirmCodeBackfill },
    skipWarehouseHeader: true,
  });

/**
 * The plan, what it entitles, the module packs and what the account has spent
 * of its limits. Read by the module picker and by anything that has to say
 * "on the Growth plan" rather than hiding a module outright.
 */
export const getEntitlement = () =>
  apiFetch(`/orgs/${encodeURIComponent(orgId())}/entitlement`, { skipWarehouseHeader: true });
