import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/** Move your payroll to CLOR: each step's state and the recent imports that can be undone. */
const base = () => `/orgs/${encodeURIComponent(orgId())}/payroll/switch`;

/** `{ steps: [{ key, status, at, lastBatch }], registerStored, batches }`. */
export const getPayrollSwitch = () => apiFetch(base());

/** Undo one import of the path. `{ restored, removed, skipped: [{ table, id, reason }] }`. */
export const undoPayrollSwitchBatch = (batchId) => apiFetch(`${base()}/batches/${encodeURIComponent(batchId)}/undo`, { method: 'POST' });
