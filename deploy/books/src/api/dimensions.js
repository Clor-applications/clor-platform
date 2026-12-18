import { apiFetch } from './http';

export const selectedDimensionOrg = (company) =>
  String(company?.profile?.backendCompanyId || localStorage.getItem('activeOrgId') || '').trim();

const request = async (kind, suffix = '', options = {}, orgId = selectedDimensionOrg()) => {
  if (!orgId) throw new Error('Select a company first');
  if (!['COST_CENTRE', 'PROFIT_CENTRE'].includes(kind)) throw new Error('Unknown centre type');
  return apiFetch(`/orgs/${encodeURIComponent(orgId)}/dimensions/${kind}${suffix}`, {
    skipWarehouseHeader: true,
    skipBranchHeader: selectedDimensionOrg() !== orgId,
    ...options,
    headers: { 'x-org-id': orgId },
  });
};

export const listDimensions = (kind, orgId) => request(kind, '', {}, orgId);
export const listDimensionOptions = (kind, orgId) => request(kind, '/options', {}, orgId);
export const listCentreGroups = (kind, orgId) => request(kind, '/groups', {}, orgId);
export const createCentreGroup = (kind, body, orgId) => request(kind, '/groups', { method: 'POST', body }, orgId);
export const updateCentreGroup = (kind, id, body, orgId) => request(kind, `/groups/${encodeURIComponent(id)}`, { method: 'PATCH', body }, orgId);
export const deleteCentreGroup = (kind, id, orgId) => request(kind, `/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }, orgId);
export const createCentreRecord = (kind, body, orgId) => request(kind, '/centre-records', { method: 'POST', body }, orgId);
export const updateCentreRecord = (kind, id, body, orgId) => request(kind, `/centre-records/${encodeURIComponent(id)}`, { method: 'PATCH', body }, orgId);
export const deactivateCentreRecord = (kind, id, orgId) => request(kind, `/centre-records/${encodeURIComponent(id)}`, { method: 'DELETE' }, orgId);
export const activateCentreRecord = (kind, id, orgId) => request(kind, `/centre-records/${encodeURIComponent(id)}/activate`, { method: 'PATCH' }, orgId);
export const createDimension = (kind, body, orgId) => request(kind, '', { method: 'POST', body }, orgId);
export const importDimensions = (kind, rows, orgId) => request(kind, '/import', { method: 'POST', body: { rows } }, orgId);
export const updateDimension = (kind, id, body, orgId) => request(kind, `/${encodeURIComponent(id)}`, { method: 'PATCH', body }, orgId);
export const deactivateDimension = (kind, id, orgId) => request(kind, `/${encodeURIComponent(id)}`, { method: 'DELETE' }, orgId);
export const saveDimensionSettings = (kind, body, orgId) => request(kind, '/settings', { method: 'PUT', body }, orgId);
export const listDimensionRules = (kind, orgId) => request(kind, '/rules', {}, orgId);
export const createDimensionRule = (kind, body, orgId) => request(kind, '/rules', { method: 'POST', body }, orgId);
export const updateDimensionRule = (kind, id, body, orgId) => request(kind, `/rules/${encodeURIComponent(id)}`, { method: 'PATCH', body }, orgId);
export const getDimensionReport = (kind, query = {}, orgId) => {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '' && value !== null && value !== undefined));
  return request(kind, `/report${params.size ? `?${params}` : ''}`, {}, orgId);
};
