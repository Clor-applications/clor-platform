import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/* Compliance plugin, period locks (server: routes/compliance.ts). */
const base = () => `/orgs/${encodeURIComponent(orgId())}/compliance`;
const opts = { skipWarehouseHeader: true };

export const listLocks = () => apiFetch(`${base()}/locks`, opts);
export const askReopen = (body) => apiFetch(`${base()}/reopen-requests`, { ...opts, method: 'POST', body });
export const approveReopen = (id, note = '') => apiFetch(`${base()}/reopen-requests/${encodeURIComponent(id)}/approve`, { ...opts, method: 'POST', body: { note } });
export const refuseReopen = (id, note) => apiFetch(`${base()}/reopen-requests/${encodeURIComponent(id)}/refuse`, { ...opts, method: 'POST', body: { note } });
export const withdrawReopen = (id) => apiFetch(`${base()}/reopen-requests/${encodeURIComponent(id)}/withdraw`, { ...opts, method: 'POST', body: {} });
