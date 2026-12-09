import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/* Analytics plugin, Workforce (server: routes/analytics.ts). */
const base = () => `/orgs/${encodeURIComponent(orgId())}/analytics`;
const opts = { skipWarehouseHeader: true };

export const getWorkforce = (months = 12) => apiFetch(`${base()}/workforce?months=${months}`, opts);
export const workforceCsv = (months = 12) => apiFetch(`${base()}/workforce.csv?months=${months}`, { ...opts, asText: true });
