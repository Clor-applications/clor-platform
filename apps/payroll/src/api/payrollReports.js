import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/**
 * Payroll reports.
 *
 * Every figure is read from payslips, which do not change. A month nobody has
 * run comes back empty rather than estimated.
 */

const base = () => `/orgs/${encodeURIComponent(orgId())}/payroll/reports`;
const opts = { skipWarehouseHeader: true };
export const listReportPeriods = () => apiFetch(`${base()}/periods`, opts);

const get = (name, { periodId = '', from = '', to = '', threshold = '' } = {}) => {
  const query = new URLSearchParams();
  if (periodId) query.set('periodId', periodId);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  if (threshold !== '' && threshold != null) query.set('threshold', String(threshold));
  const suffix = query.toString() ? `?${query}` : '';
  return apiFetch(`${base()}/${name}${suffix}`, opts);
};

/** One row per person, one column per component — the register an auditor asks for. */
export const getSalaryRegister = (filters) => get('register', filters);
/** What is owed to each scheme, with the identifiers a return asks for. */
export const getStatutoryReport = (filters) => get('statutory', filters);
/** Who moved more than the threshold since last month, and every new joiner. */
export const getVarianceReport = (filters) => get('variance', filters);
/** What payroll cost, by department. */
export const getCostReport = (filters) => get('cost', filters);
/** The month's PF ECR, ESIC contribution rows and PT counts, with whoever a file cannot carry. */
export const getFilings = (filters) => get('filings', filters);
/** Salary TDS deposits for a financial year: a row per month with its challans. */
export const getTdsChallans = (fy) => apiFetch(`${base()}/tds-challans?fy=${encodeURIComponent(fy)}`, opts);
const challans = () => `/orgs/${encodeURIComponent(orgId())}/payroll/tds-challans`;
export const addTdsChallan = (body) => apiFetch(challans(), { ...opts, method: 'POST', body });
export const removeTdsChallan = (id) => apiFetch(`${challans()}/${encodeURIComponent(id)}`, { ...opts, method: 'DELETE' });
