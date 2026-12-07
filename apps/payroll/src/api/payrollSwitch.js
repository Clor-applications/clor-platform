import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/** Move your payroll to CLOR: each step's state and the recent imports that can be undone. */
const base = () => `/orgs/${encodeURIComponent(orgId())}/payroll/switch`;

/** `{ steps: [{ key, status, at, lastBatch }], registerStored, batches }`. */
export const getPayrollSwitch = () => apiFetch(base());

/** Undo one import of the path. `{ restored, removed, skipped: [{ table, id, reason }] }`. */
export const undoPayrollSwitchBatch = (batchId) => apiFetch(`${base()}/batches/${encodeURIComponent(batchId)}/undo`, { method: 'POST' });

/** Saved column mappings of one kind (people, register or ytd): `{ mappings: [{ id, name, kind, mapping }] }`. */
export const listSwitchMappings = (kind) => apiFetch(`${base()}/mappings?kind=${encodeURIComponent(kind)}`);

/** Save a mapping by name for the whole company. */
export const saveSwitchMapping = (body) => apiFetch(`${base()}/mappings`, { method: 'POST', body });

/**
 * The People step: rows keyed by field (name, code, pan, bankIfsc…). With `dryRun` nothing is written.
 * `{ imported, failed, results: [{ row, ok, name, code, error, note, bank, pan, bankAccountNumber }], incomplete, batchId }`.
 */
export const importSwitchPeople = (rows, dryRun) => apiFetch(`${base()}/people`, { method: 'POST', body: { rows, dryRun } });

/** The company's salary components for pairing register columns: `{ components: [{ code, name, type }] }`. */
export const listSwitchComponents = () => apiFetch(`${base()}/salaries/components`);

/**
 * The Salaries step. `registerRows`: [{ employeeCode, lines: { CODE: amount }, gross, net }], only mapped pay columns.
 * Preview saves nothing: `{ suggestions: [{ componentCode, name, rule, fits, of, differ }], results, ok, failed, belowMinimumWage }`.
 * `rules`: [{ componentCode, accepted }].
 */
export const previewSwitchSalaries = (body) => apiFetch(`${base()}/salaries/preview`, { method: 'POST', body });
export const saveSwitchSalaries = (body) => apiFetch(`${base()}/salaries`, { method: 'POST', body });

/**
 * The year-to-date step: rows of totals keyed by field (code, grossPay, tds, throughMonth…). With `dryRun` nothing is written.
 * All or nothing: one wrong row saves nothing. `{ financialYear, ok, failed, saved, results: [{ row, ok, name, code, action, figures, error }], batchId }`.
 */
export const importSwitchYtd = (rows, dryRun) => apiFetch(`${base()}/ytd`, { method: 'POST', body: { rows, dryRun } });

/**
 * The check step. `{ run: { id, number, month, calculatedAt } | null, differences: [{ key, name, employeeCode, component,
 * componentName, register, clor, difference, reason, accepted: { note, at } | null }], total, open, current, stale }`.
 */
export const getSwitchCheck = () => apiFetch(`${base()}/check`);
/** Work out the register's month again as the unpaid test run and compare it. Earlier acceptances are cleared. */
export const runSwitchCheck = () => apiFetch(`${base()}/check/run`, { method: 'POST' });
/** Accept one difference with a note (required). */
export const acceptSwitchDifference = (key, note) => apiFetch(`${base()}/check/differences/${encodeURIComponent(key)}/accept`, { method: 'POST', body: { note } });
