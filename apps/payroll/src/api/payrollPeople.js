import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/**
 * The people payroll pays, and what each of them is paid.
 *
 * Two resources, one screen. A roster answers "who is paid what", and that
 * question spans both — so the screen fetches them together rather than making
 * somebody visit two places to learn one thing.
 *
 * Bank account numbers and PANs arrive masked unless the caller holds the field
 * level for them, and `sensitiveVisible` says which it was. The masking is the
 * server's: a value masked in the browser has already crossed the network.
 */

const base = () => `/orgs/${encodeURIComponent(orgId())}/payroll`;
const opts = { skipWarehouseHeader: true };

// ---- people ----------------------------------------------------------------

export async function listEmployees({ q = '', status = '' } = {}) {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (status) query.set('status', status);
  const data = await apiFetch(`${base()}/employees${query.toString() ? `?${query}` : ''}`, opts);
  return { employees: Array.isArray(data.employees) ? data.employees : [], sensitiveVisible: !!data.sensitiveVisible };
}

/** One person, with the work site's state their professional tax follows (`ptFromSite`). */
export const getEmployee = (id) => apiFetch(`${base()}/employees/${encodeURIComponent(id)}`, opts);

export async function createEmployee(payload) {
  const { employee } = await apiFetch(`${base()}/employees`, { ...opts, method: 'POST', body: payload });
  return employee;
}

export async function updateEmployee(id, payload) {
  const { employee, bankChangePending } = await apiFetch(`${base()}/employees/${encodeURIComponent(id)}`, {
    ...opts,
    method: 'PUT',
    body: payload,
  });
  /* A change to bank details on file waits for approval instead of applying. */
  return { ...employee, bankChangePending: Boolean(bankChangePending) };
}

/** Bank detail changes: waiting by default, `status: 'ALL'` for the history. */
export const listBankChanges = ({ status = 'PENDING', employeeId = '' } = {}) => {
  const q = new URLSearchParams({ status, ...(employeeId ? { employeeId } : {}) });
  return apiFetch(`${base()}/bank-changes?${q}`, opts).then((r) => r?.changes || []);
};
export const approveBankChange = (id) => apiFetch(`${base()}/bank-changes/${encodeURIComponent(id)}/approve`, { ...opts, method: 'POST' });
export const rejectBankChange = (id, note) => apiFetch(`${base()}/bank-changes/${encodeURIComponent(id)}/reject`, { ...opts, method: 'POST', body: { note } });

// ---- what they are paid ----------------------------------------------------

export async function listAssignments({ employeeId = '', status = '', currentOrUpcoming = false } = {}) {
  const query = new URLSearchParams();
  if (employeeId) query.set('employeeId', employeeId);
  if (status) query.set('status', status);
  if (currentOrUpcoming) query.set('currentOrUpcoming', 'true');
  const { assignments } = await apiFetch(`${base()}/assignments${query.toString() ? `?${query}` : ''}`, opts);
  return Array.isArray(assignments) ? assignments : [];
}

/** Round 66: `{ minimumWage }`, null when the salary meets the state's minimum wage (or no rate is on file). */
export async function checkMinimumWage(payload) {
  const { minimumWage } = await apiFetch(`${base()}/assignments/minimum-wage-check`, { ...opts, method: 'POST', body: payload });
  return minimumWage || null;
}

export async function createAssignment(payload) {
  const { assignment, minimumWage } = await apiFetch(`${base()}/assignments`, { ...opts, method: 'POST', body: payload });
  /* Round 66: below the state's minimum wage is said, not refused. */
  return minimumWage ? { ...assignment, minimumWage } : assignment;
}
