import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

const base = () => `/orgs/${encodeURIComponent(orgId())}`;
const opts = { skipWarehouseHeader: true };

/**
 * Reading the audit trail. There is deliberately no writer here — the trail is
 * written by the routes that change things, and a trail its own product can
 * edit is evidence of nothing.
 */
export const listAudit = (filters = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    const s = String(v ?? '').trim();
    if (s) q.set(k, s);
  }
  const qs = q.toString();
  return apiFetch(`${base()}/audit${qs ? `?${qs}` : ''}`, opts);
};

export const listAuditFacets = ({ app, branchId } = {}) => {
  const query = new URLSearchParams();
  if (app) query.set('app', app);
  if (branchId) query.set('branchId', branchId);
  return apiFetch(`${base()}/audit/facets${query.size ? '?' + query : ''}`, opts);
};

const deliveryPath = () => base() + '/activity-deliveries';
export const activityDeliveries = branchId => apiFetch(deliveryPath() + '?branchId=' + encodeURIComponent(branchId), opts);
export const scheduleActivity = body => apiFetch(deliveryPath(), { ...opts, method: 'POST', body });
export const pauseActivity = (id, body) => apiFetch(deliveryPath() + '/' + encodeURIComponent(id) + '/pause', { ...opts, method: 'POST', body });
