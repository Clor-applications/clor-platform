import { apiFetch } from './http';

const path = () => `/orgs/${encodeURIComponent(String(localStorage.getItem('activeOrgId') || ''))}/ledger/period-lock-policy`;
const opts = { skipWarehouseHeader: true };

export const getMyPeriodLocks = () => apiFetch(path() + '/mine', opts);
export const getPeriodLockPolicy = () => apiFetch(path(), opts);
export const savePeriodLockPolicy = (policy) => apiFetch(path(), { ...opts, method: 'PUT', body: policy });
