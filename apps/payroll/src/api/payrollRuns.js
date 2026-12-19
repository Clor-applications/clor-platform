import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/**
 * A payroll run, stage by stage.
 *
 * Each stage is its own call rather than one "run payroll" button, because each
 * is a decision somebody makes: who is included, what days they worked, what
 * the validation says, and only then the arithmetic. The screen follows the
 * same shape.
 */

const base = () => `/orgs/${encodeURIComponent(orgId())}/payroll/runs`;
const opts = { skipWarehouseHeader: true };

export async function listPayrollRuns({ status = '' } = {}) {
  const { runs } = await apiFetch(`${base()}${status ? `?status=${encodeURIComponent(status)}` : ''}`, opts);
  return Array.isArray(runs) ? runs : [];
}

/** The run, who is in it, their days, and the payslips if it has been calculated. */
export async function getPayrollRun(id) {
  return apiFetch(`${base()}/${encodeURIComponent(id)}`, opts);
}

/** A note this payroll leaves for next month's (picks round 32); an empty note clears it. */
export const saveNoteForNext = (id, note) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/note-for-next`, { ...opts, method: 'PUT', body: { note } });

export async function createPayrollRun(payload) {
  return apiFetch(base(), { ...opts, method: 'POST', body: payload });
}

/** On an extra pay run: put somebody in, what they are in it for (SALARY or EXTRA), and the amounts; the list replaces what was there. */
export const saveExtraPay = (id, { employeeId, pays, items }) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/extra-pay`, { ...opts, method: 'PUT', body: { employeeId, pays, items } });

export const setRunEmployeeIncluded = (id, employeeId, include) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/employees`, { ...opts, method: 'POST', body: { employeeId, include } });

export const saveRunInputs = (id, inputs) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/inputs`, { ...opts, method: 'PUT', body: { inputs } });

/** Payable days and loss of pay from Attendance; days typed by hand are kept unless `overwrite`. */
export const takeDaysFromAttendance = (id, overwrite = false) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/inputs/from-attendance`, { ...opts, method: 'POST', body: { overwrite } });

/** Without Attendance: approved unpaid leave in People is loss of pay; days typed by hand are kept unless `overwrite`. */
export const takeDaysFromLeave = (id, overwrite = false) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/inputs/from-leave`, { ...opts, method: 'POST', body: { overwrite } });

/**
 * Loss of pay three ways, per person: approved unpaid leave, the day records,
 * and this run. Lists who disagrees; locking waits for those to be corrected
 * or acknowledged with a reason. Also says whether the days came from an
 * Attendance month still open, and whether a closed month moved since.
 */
export const getRunLopCheck = (id) => apiFetch(`${base()}/${encodeURIComponent(id)}/lop-check`, opts);

/** What would stop this payroll producing a payslip somebody could defend. */
export const validatePayrollRun = (id) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/validate`, { ...opts, method: 'POST' });

export const calculatePayrollRun = (id) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/calculate`, { ...opts, method: 'POST' });

const stage = (path) => (id, body) =>
  apiFetch(`${base()}/${encodeURIComponent(id)}/${path}`, { ...opts, method: 'POST', body });

/**
 * What this payroll would write to the books, before it writes it.
 *
 * Payroll is usually the largest entry a company makes each month, and finance
 * seeing it only afterwards is how a misconfigured component becomes a
 * correcting journal. Read-only: asking costs nothing and changes nothing.
 */
export async function previewPayrollPosting(id) {
  const { preview } = await apiFetch(`${base()}/${encodeURIComponent(id)}/posting-preview`, opts);
  return preview;
}

/** The same entry as Tally import XML: { filename, xml, … }. */
export const payrollTallyXml = (id) => apiFetch(`${base()}/${encodeURIComponent(id)}/tally`, opts);
/** Hand the entry to an on-site connector that posts it into Tally. */
export const sendPayrollToTally = (id, agentId) => apiFetch(`${base()}/${encodeURIComponent(id)}/tally/send`, { ...opts, method: 'POST', body: { agentId } });
/** Connectors with a Tally address (Attendance → Integrations); empty when attendance is not on. */
export const tallyConnectors = () => apiFetch(`/orgs/${encodeURIComponent(orgId())}/attendance/integrations/agents`, opts).then((r) => (r?.agents || []).filter((a) => a.tally && a.isActive)).catch(() => []);

export const submitRunForReview = stage('submit-review');
export const approvePayrollRun = stage('approve');
export const rejectPayrollRun = stage('reject');
export const lockPayrollRun = stage('lock');
/* Idempotent: pressing it twice replays rather than posting twice. */
export const postPayrollRun = stage('post');
export const reversePayrollPosting = stage('posting/reverse');
/** Why entered deductions past the share of wages stand: recorded on the run, and then it can be sent for review. */
export const recordOverLimitReason = (id, reason) => stage('over-limit-reason')(id, { reason });
/** The owner's record that PF, ESI or LWF on these payslips does not apply to the company (this calculation only). */
export const recordStatutoryWaiver = (id, schemes, reason) => stage('statutory-waiver')(id, { schemes, reason });
