import { apiFetch } from '@platform/http';

const path = (kind) => {
  const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!orgId) throw new Error('Select a company first');
  if (!['COST_CENTRE', 'PROFIT_CENTRE'].includes(kind)) throw new Error('Unknown centre type');
  return `/orgs/${encodeURIComponent(orgId)}/dimensions/${kind}`;
};
const opts = { skipWarehouseHeader: true };

export const listDimensions = async (kind) => apiFetch(path(kind), opts);
export const listDimensionOptions = async (kind) => apiFetch(`${path(kind)}/options`, opts);
export const listCentreGroups = (kind) => apiFetch(`${path(kind)}/groups`, opts);
export const createCentreGroup = (kind, body) => apiFetch(`${path(kind)}/groups`, { ...opts, method: 'POST', body });
export const updateCentreGroup = (kind, id, body) => apiFetch(`${path(kind)}/groups/${encodeURIComponent(id)}`, { ...opts, method: 'PATCH', body });
export const deleteCentreGroup = (kind, id) => apiFetch(`${path(kind)}/groups/${encodeURIComponent(id)}`, { ...opts, method: 'DELETE' });
export const createCentreRecord = (kind, body) => apiFetch(`${path(kind)}/centre-records`, { ...opts, method: 'POST', body });
export const updateCentreRecord = (kind, id, body) => apiFetch(`${path(kind)}/centre-records/${encodeURIComponent(id)}`, { ...opts, method: 'PATCH', body });
export const deactivateCentreRecord = (kind, id) => apiFetch(`${path(kind)}/centre-records/${encodeURIComponent(id)}`, { ...opts, method: 'DELETE' });
export const activateCentreRecord = (kind, id) => apiFetch(`${path(kind)}/centre-records/${encodeURIComponent(id)}/activate`, { ...opts, method: 'PATCH' });
export const createDimension = (kind, body) => apiFetch(path(kind), { ...opts, method: 'POST', body });
export const importDimensions = (kind, rows) => apiFetch(`${path(kind)}/import`, { ...opts, method: 'POST', body: { rows } });
export const updateDimension = (kind, id, body) => apiFetch(`${path(kind)}/${encodeURIComponent(id)}`, { ...opts, method: 'PATCH', body });
export const deactivateDimension = (kind, id) => apiFetch(`${path(kind)}/${encodeURIComponent(id)}`, { ...opts, method: 'DELETE' });
export const saveDimensionSettings = (kind, body) => apiFetch(`${path(kind)}/settings`, { ...opts, method: 'PUT', body });
export const listDimensionRules = (kind) => apiFetch(`${path(kind)}/rules`, opts);
export const createDimensionRule = (kind, body) => apiFetch(`${path(kind)}/rules`, { ...opts, method: 'POST', body });
export const updateDimensionRule = (kind, id, body) => apiFetch(`${path(kind)}/rules/${encodeURIComponent(id)}`, { ...opts, method: 'PATCH', body });
export const getDimensionReport = (kind, query = {}) => {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '' && value !== null && value !== undefined));
  return apiFetch(`${path(kind)}/report${params.size ? `?${params}` : ''}`, opts);
};
