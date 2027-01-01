import { getAccessToken } from '@platform/accessToken';
import { formatDateIn, todayIst } from '@ui/utils/dates';
import { API_BASE, apiFetch } from '@platform/http';
import { branchId, requireOrgId as orgId } from '@platform/context';
import { queryString as query } from '@platform/query';
export { todayIst };

/** The native attendance API (server: routes/attendance.ts). */
const opts = { skipWarehouseHeader: true };
const base = () => `/orgs/${encodeURIComponent(orgId())}/attendance`;
const get = (path) => apiFetch(`${base()}${path}`, opts);
const send = (path, method, body) => apiFetch(`${base()}${path}`, { method, body, ...opts });

export const getOverview = (date) => get(`/overview${query({ date })}`);
export const listEmployees = () => get('/employees').then((r) => r?.employees || []);
export const exportEmployeeRoster = () => get('/employees?fields=export').then((r) => r?.employees || []);

export const listRecords = (params) => get(`/records${query(params)}`);
/* Bulk imports (the Import screen): rows in, a verdict per failed row out. */
/* dryRun: every row checked the same way, nothing saved — the preview before an import. */
export const importRecords = (rows, dryRun = false) => send('/records/import', 'POST', { rows, dryRun });
export const importHolidays = (rows, dryRun = false) => send('/holidays/import', 'POST', { rows, dryRun });
export const importAssignments = (rows, dryRun = false) => send('/shift-assignments/import', 'POST', { rows, dryRun });
/* AT-02: opening leave balances and leave already taken. */
export const importLeaveBalances = (rows, dryRun = false) => send('/leave/allocations/import', 'POST', { rows, dryRun });
export const importLeaveHistory = (rows, dryRun = false) => send('/leave/requests/import', 'POST', { rows, dryRun });
export const markDay = (body) => send('/records', 'PUT', body);
export const deleteDay = (id) => send(`/records/${encodeURIComponent(id)}`, 'DELETE');
export const validateDays = (ids) => send('/records/validate', 'POST', { ids });
export const approveOvertime = (id, approved = true) => send(`/records/${encodeURIComponent(id)}/overtime`, 'POST', { approved });

export const getMe = () => get('/me');
export const clock = (kind) => send('/clock', 'POST', kind ? { kind } : {});
/** A punch from the phone: position (and an optional selfie) checked against the work sites. */
export const phonePunch = (body) => send('/me/punch', 'POST', body);
export const requestCorrection = (body) => send('/me/requests', 'POST', body);

export const listShifts = () => get('/shifts').then((r) => r?.shifts || []);
export const createShift = (body) => send('/shifts', 'POST', body);
export const updateShift = (id, body) => send(`/shifts/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteShift = (id) => send(`/shifts/${encodeURIComponent(id)}`, 'DELETE');
export const listAssignments = (employeeId) => get(`/shift-assignments${query({ employeeId })}`).then((r) => r?.assignments || []);
export const assignShift = (body) => send('/shift-assignments', 'POST', body);
export const removeAssignment = (id) => send(`/shift-assignments/${encodeURIComponent(id)}`, 'DELETE');

export const listHolidays = (year) => get(`/holidays${query({ year })}`).then((r) => r?.holidays || []);
/** The year's holidays with each branch's state minimum checked (services/attendance/holidayMinimum.ts). */
export const getHolidayYear = (year) => get(`/holidays${query({ year })}`).then((r) => ({ holidays: r?.holidays || [], stateMinimum: r?.stateMinimum || [] }));
export const createHoliday = (body) => send('/holidays', 'POST', body);
export const updateHoliday = (id, body) => send(`/holidays/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteHoliday = (id) => send(`/holidays/${encodeURIComponent(id)}`, 'DELETE');
/* Built-in calendars (national, a state's own days) for everyone or one branch, and who picked which restricted holiday (time depth, gaps 17 and 22). */
export const getHolidayCalendars = (year) => get(`/holidays/calendars${query({ year })}`);
export const importHolidayCalendar = (body) => send('/holidays/calendars/import', 'POST', body);
export const getRestrictedPicks = (year) => get(`/leave/holidays/restricted/picks${query({ year })}`);

export const getSummary = (month) => get(`/summary${query({ month })}`);
/** Close a month (its days become final) or reopen it. */
/* `acknowledge`: the month-close checklist has open items and the person closing has seen them. */
/* `confirm`: the readiness's `noRecordConfirm`, the count and token of the no-record days the closer was shown and confirmed as unpaid absence (audit #5). */
export const closeMonth = (month, acknowledge = false, confirm = undefined) =>
  send(`/months/${encodeURIComponent(month)}/close`, 'POST', { ...(acknowledge ? { acknowledge: true } : {}), ...(confirm || {}) });
/** The first day the company kept attendance on CLOR; days before it with no record are not counted (audit #5). */
export const setAttendanceStartDate = (date) => send('/start-date', 'PUT', { date: date || null });
/** Browser clock-in: the company switch and the address allow-list (audit #6). */
export const getWebClock = () => get('/clock/settings');
export const saveWebClock = (body) => send('/clock/settings', 'PUT', body);
/** Reader punches held for review (a time ahead of the server's) and lines with a date that does not exist (audit #11). */
export const getHeldPunches = (month) => get(`/held-punches${month ? `?month=${encodeURIComponent(month)}` : ''}`);
export const decideHeldPunch = (id, action) => send(`/held-punches/${encodeURIComponent(id)}/${action}`, 'POST', {});
/** Count or discard every held punch from one reader, optionally one month's only (review of #144). */
export const decideHeldPunches = ({ action, deviceId, month = null, shiftMinutes = 0 }) =>
  send('/held-punches/bulk', 'POST', { action, deviceId, month, ...(shiftMinutes ? { shiftMinutes } : {}) });
/** Reopen a closed month; `reason` (5+ characters) goes in the audit log. */
export const reopenMonth = (month, reason) => send(`/months/${encodeURIComponent(month)}/reopen`, 'POST', { reason });

/** IST "today", the attendance day. */
/**
 * A calendar date as people read it: the platform's dd/mm/yyyy (formatDateIn,
 * as Accounting shows dates), or "Fri, 16 Oct" with `weekday` for a list of
 * days. Read as UTC so the date never moves a day with the browser's time zone.
 */
export const dayLabel = (iso, { weekday = false, year = true } = {}) => {
  if (!iso) return '—';
  if (!weekday) return formatDateIn(iso);
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', weekday: 'short', ...(year ? { year: 'numeric' } : {}) });
};
export const hm = (minutes) => {
  const m = Math.max(0, Number(minutes) || 0);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
export const STATUS = {
  PRESENT: { label: 'Present', pill: 'ui-pill-pos' },
  HALF_DAY: { label: 'Half day', pill: 'ui-pill-warn' },
  ABSENT: { label: 'Absent', pill: 'ui-pill-neg' },
  ON_LEAVE: { label: 'On leave', pill: 'ui-pill-neutral' },
  HOLIDAY: { label: 'Holiday', pill: 'ui-pill-neutral' },
  WEEKLY_OFF: { label: 'Weekly off', pill: 'ui-pill-neutral' },
};

// Leave (server: routes/leave.ts)
export const listLeaveTypes = () => get('/leave/types').then((r) => r?.types || []);
export const listLeaveRequests = (params) => get(`/leave/requests${query(params)}`).then((r) => r?.requests || []);
export const getMyLeave = (year) => get(`/me/leave${query({ year })}`);
export const applyLeave = (body) => send('/me/leave', 'POST', body);
export const cancelMyLeave = (id) => send(`/me/leave/${encodeURIComponent(id)}/cancel`, 'POST', {});
/** Remind whoever my waiting request waits on (once a day). */
export const remindMyLeave = (id) => send(`/me/leave/${encodeURIComponent(id)}/remind`, 'POST', {});
/** Answer the question an approver sent back with my request. */
export const answerMyLeave = (id, note) => send(`/me/leave/${encodeURIComponent(id)}/answer`, 'POST', { note });
/** Change a waiting request of one's own (same body as applyLeave). */
export const editMyLeave = (id, body) => send(`/me/leave/${encodeURIComponent(id)}`, 'PUT', body);
/** Came back early: approved leave that has started now ends on `toDate`. */
export const shortenMyLeave = (id, toDate) => send(`/me/leave/${encodeURIComponent(id)}/shorten`, 'POST', { toDate });
/** Restricted holidays for a calendar year: { quota, picked, left, holidays: [{ id, date, name, picked, past }] }. */
export const getMyRestrictedHolidays = (year) => get(`/me/holidays/restricted${query({ year })}`);
export const pickMyRestrictedHoliday = (holidayId, picked) => send(`/me/holidays/restricted/${encodeURIComponent(holidayId)}`, 'POST', { picked });

export const LEAVE_STATUS = {
  PENDING: 'ui-pill-warn',
  APPROVED: 'ui-pill-pos',
  REJECTED: 'ui-pill-neg',
  CANCELLED: 'ui-pill-neutral',
};

// Biometric readers (server: routes/devices.ts; the readers talk to /iclock)
export const listDevices = () => get('/devices');
export const addDevice = (body) => send('/devices', 'POST', body);
export const updateDevice = (id, body) => send(`/devices/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteDevice = (id) => send(`/devices/${encodeURIComponent(id)}`, 'DELETE');
/* Readers of any vendor: HTTP push (own URL) and file import, read through a field mapping. */
export const previewMapping = (id, body) => send(`/devices/${encodeURIComponent(id)}/preview`, 'POST', body);
export const rotatePushToken = (id) => send(`/devices/${encodeURIComponent(id)}/rotate-token`, 'POST', {});
/** Signing for a push reader: on returns the secret once; off stops requiring it. */
export const setPushSigning = (id, on) => send(`/devices/${encodeURIComponent(id)}/signing`, 'POST', { on });
export const getReaderCertification = (id) => get(`/devices/${encodeURIComponent(id)}/certification`);
export const getReaderEvents = (id, outcome = '') => get(`/devices/${encodeURIComponent(id)}/events${outcome ? `?outcome=${outcome}` : ''}`);
export const getReaderCompatibility = () => get('/reader-compatibility');
export const lastPayload = (id) => get(`/devices/${encodeURIComponent(id)}/last-payload`);
export const approveDeviceNetwork = (id) => send(`/devices/${encodeURIComponent(id)}/approve-network`, 'POST', {});
export const deviceCommand = (id, action, extra = {}) => send(`/devices/${encodeURIComponent(id)}/commands`, 'POST', { action, ...extra });
export const listDeviceCommands = (id, status) => get(`/devices/${encodeURIComponent(id)}/commands${query({ status })}`);
export const retryDeviceCommands = (id, ids) => send(`/devices/${encodeURIComponent(id)}/commands/retry`, 'POST', ids ? { ids } : {});
export const cancelDeviceCommands = (id, ids) => send(`/devices/${encodeURIComponent(id)}/commands/cancel`, 'POST', ids ? { ids } : {});
// Running the fleet (server: routes/readerOps.ts)
export const getReaderHealth = () => get('/reader-health');
export const saveReaderAlertSettings = (body) => send('/reader-alerts/settings', 'PUT', body);
export const getReaderSync = () => get('/reader-sync');
export const fixReaderGaps = (body = {}) => send('/reader-sync/fix', 'POST', body);
export const removeReaderExtras = (deviceId) => send('/reader-sync/remove-extras', 'POST', { deviceId });
export const listDeviceUsers = (id) => get(`/devices/${encodeURIComponent(id)}/users`).then((r) => r?.users || []);
export const listUnmatchedPunches = () => get('/punches/unmatched').then((r) => r?.pins || []);
/** areaId: the ID is theirs only at that site's readers (a site ID), not company-wide. */
export const matchPunches = (pin, employeeId, areaId = null) => send('/punches/match', 'POST', { pin, employeeId, ...(areaId ? { areaId } : {}) });
export const listSiteReaderIds = () => get('/reader-ids/sites').then((r) => r?.sites || []);
export const getEmployeeReaderIds = (id) => get(`/employees/${encodeURIComponent(id)}/reader-ids`);
export const saveEmployeeReaderIds = (id, sites) => send(`/employees/${encodeURIComponent(id)}/reader-ids`, 'PUT', { sites });

/**
 * What to type into the reader's Cloud Server Setting: the API's own host and
 * port. Readers add the /iclock path themselves.
 */
export const readerServer = () => {
  try {
    const u = new URL(API_BASE, window.location.origin);
    return { host: u.hostname, port: u.port || (u.protocol === 'https:' ? '443' : '80'), https: u.protocol === 'https:' };
  } catch {
    return { host: window.location.hostname, port: '80', https: false };
  }
};
export const listBiometrics = () => get('/biometrics').then((r) => r?.people || []);
/** The photo a reader holds for a Reader ID (USERPIC), as a data URL. */
export const getReaderPhoto = (pin) => get(`/biometrics/photo${query({ pin })}`);
export const listTransactions = (params) => get(`/transactions${query(params)}`);
export const listDeviceLogs = (params) => get(`/device-logs${query(params)}`);
export const listReports = () => get('/reports');
export const runReport = (id, params) => get(`/reports/${encodeURIComponent(id)}${query(params)}`);
/** Insights: recent months' rates and this month by department and person (server: reports/insights). */
export const getReportInsights = (params) => get(`/reports/insights${query(params)}`);
/* Reports that go out by email on their own. */
export const listReportSchedules = () => get('/reports/schedules').then((r) => r?.schedules || []);
export const createReportSchedule = (body) => send('/reports/schedules', 'POST', body);
export const updateReportSchedule = (id, body) => send(`/reports/schedules/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteReportSchedule = (id) => send(`/reports/schedules/${encodeURIComponent(id)}`, 'DELETE');
export const sendReportSchedule = (id) => send(`/reports/schedules/${encodeURIComponent(id)}/send`, 'POST', {});
/** The month as a calendar: per-day counts (ClorTime's Attendance Calendar). */
export const getCalendar = (params) => get(`/calendar${query(params)}`);
export const testEtimeOffice = (body) => send('/devices/test-etimeoffice', 'POST', body);
export const testPull = (body) => send('/devices/test-pull', 'POST', body);
export const syncConnection = (id, from) => send(`/devices/${encodeURIComponent(id)}/sync`, 'POST', from ? { from } : {});

// Integrations (server: routes/integrations.ts; the outside API is routes/publicApi.ts at /v1)
export const listWebhooks = () => get('/integrations/webhooks');
/* HR tools (greytHR, Keka, …): connections the company runs alongside CLOR. */
export const listHrAdapters = () => get('/integrations/hr/adapters').then((r) => r?.adapters || []);
export const listHrConnections = () => get('/integrations/hr').then((r) => r?.connections || []);
export const createHrConnection = (body) => send('/integrations/hr', 'POST', body);
export const updateHrConnection = (id, body) => send(`/integrations/hr/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteHrConnection = (id) => send(`/integrations/hr/${encodeURIComponent(id)}`, 'DELETE');
export const testHrConnection = (id) => send(`/integrations/hr/${encodeURIComponent(id)}/test`, 'POST', {});
export const pullHrConnection = (id) => send(`/integrations/hr/${encodeURIComponent(id)}/pull`, 'POST', {});
export const flushHrConnection = (id) => send(`/integrations/hr/${encodeURIComponent(id)}/flush`, 'POST', {});
/* On-site connectors. */
export const listAgents = () => get('/integrations/agents');
export const createAgent = (body) => send('/integrations/agents', 'POST', body);
export const updateAgent = (id, body) => send(`/integrations/agents/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteAgent = (id) => send(`/integrations/agents/${encodeURIComponent(id)}`, 'DELETE');
export const rotateAgentToken = (id) => send(`/integrations/agents/${encodeURIComponent(id)}/rotate`, 'POST', {});
export const listAgentJobs = (id) => get(`/integrations/agents/${encodeURIComponent(id)}/jobs`);
export const hrConnectionLog = (id) => get(`/integrations/hr/${encodeURIComponent(id)}/log`);
export const createWebhook = (body) => send('/integrations/webhooks', 'POST', body);
export const updateWebhook = (id, body) => send(`/integrations/webhooks/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteWebhook = (id) => send(`/integrations/webhooks/${encodeURIComponent(id)}`, 'DELETE');
export const listWebhookDeliveries = (id, status) => get(`/integrations/webhooks/${encodeURIComponent(id)}/deliveries${query({ status })}`);
export const resendWebhookDelivery = (id, deliveryId) => send(`/integrations/webhooks/${encodeURIComponent(id)}/deliveries/${encodeURIComponent(deliveryId)}/resend`, 'POST', {});
export const testWebhook = (id) => send(`/integrations/webhooks/${encodeURIComponent(id)}/test`, 'POST', {});
/** A new signing secret, shown once; the old one is still signed with for a day. */
export const rotateWebhookSecret = (id) => send(`/integrations/webhooks/${encodeURIComponent(id)}/rotate-secret`, 'POST', {});
/** Where outside systems call: the API host's /v1. */
export const publicApiBase = () => {
  try {
    const u = new URL(API_BASE, window.location.origin);
    return `${u.origin}/v1`;
  } catch {
    return '/v1';
  }
};

// Scheduling (server: routes/scheduling.ts)
export const listTemporarySchedules = (from) => get(`/temporary-schedules${query({ from })}`).then((r) => r?.schedules || []);
export const addTemporarySchedule = (body) => send('/temporary-schedules', 'POST', body);
export const removeTemporarySchedule = (id) => send(`/temporary-schedules/${encodeURIComponent(id)}`, 'DELETE');
export const listDepartmentSchedules = () => get('/department-schedules').then((r) => r?.schedules || []);
export const addDepartmentSchedule = (body) => send('/department-schedules', 'POST', body);
export const removeDepartmentSchedule = (id) => send(`/department-schedules/${encodeURIComponent(id)}`, 'DELETE');
export const listRotations = () => get('/rotations').then((r) => r?.rotations || []);
export const createRotation = (body) => send('/rotations', 'POST', body);
export const updateRotation = (id, body) => send(`/rotations/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteRotation = (id) => send(`/rotations/${encodeURIComponent(id)}`, 'DELETE');
export const listRotationPeople = (id) => get(`/rotations/${encodeURIComponent(id)}/assignments`).then((r) => r?.assignments || []);
export const assignRotation = (id, body) => send(`/rotations/${encodeURIComponent(id)}/assignments`, 'POST', body);
export const removeRotationAssignment = (id) => send(`/rotation-assignments/${encodeURIComponent(id)}`, 'DELETE');
export const getRules = () => get('/rules').then((r) => r?.rules);
/* Both unwrap { rules }: the screen keeps what it gets back as the form. */
export const saveRules = (body) => send('/rules', 'PUT', body).then((r) => r?.rules);
export const getSchedule = (params) => get(`/schedule${query(params)}`);
/* The roster planner: the grid, its draft, and publishing it. */
export const getRoster = (params) => get(`/roster${query(params)}`);
export const setRosterDraft = (body) => send('/roster/draft', 'POST', body);
export const copyRosterWeek = (body) => send('/roster/draft/copy-week', 'POST', body);
export const discardRosterDraft = () => send('/roster/draft', 'DELETE');
export const publishRoster = () => send('/roster/publish', 'POST', {});
export const recompute = (body) => send('/recompute', 'POST', body);
export const SCHEDULE_SOURCE = { TEMPORARY: 'Temporary', ROSTER: 'Roster', EMPLOYEE: 'Own schedule', ROTATION: 'Rotation', DEPARTMENT: 'Department', DEFAULT: 'Company default' };

/* Employee portal: who may sign in, activation codes, phone punching, work sites. */
export const getPortalAccess = () => get('/portal-access');
export const issuePortalCodes = (employeeIds, email = false) => send('/portal-access/codes', 'POST', { employeeIds, email });
export const setPortalAccess = (body) => send('/portal-access', 'PUT', body);
export const resetPortalPassword = (employeeId) => send(`/portal-access/${encodeURIComponent(employeeId)}/reset`, 'POST', {});
/** A-33: sign someone out of the employee app on every device; their password still works. */
export const signOutPortalEverywhere = (employeeId) => send(`/portal-access/${encodeURIComponent(employeeId)}/sign-out-everywhere`, 'POST', {});
export const listGeofences = () => get('/geofences').then((r) => r?.geofences || []);
export const createGeofence = (body) => send('/geofences', 'POST', body);
export const updateGeofence = (id, body) => send(`/geofences/${encodeURIComponent(id)}`, 'PUT', body);
export const deleteGeofence = (id) => send(`/geofences/${encodeURIComponent(id)}`, 'DELETE');
/** Address suggestions for a work site, and what is at a point the pin was moved to. */
export const searchPlaces = (q) => get(`/geocode?q=${encodeURIComponent(q)}`).then((r) => r?.places || []);
export const placeAt = (lat, lon) => get(`/geocode/reverse?lat=${lat}&lon=${lon}`).then((r) => r?.place || null);
/** Approve or refuse a field punch; and whether field punches wait for approval. */
export const reviewFieldPunch = (id, approve) => send(`/phone-punches/${encodeURIComponent(id)}/review`, 'POST', { approve });
export const setFieldPunchApproval = (on) => send('/phone-punches/settings', 'PUT', { fieldPunchApproval: on });
export const getPunchPhoto = (id) => get(`/punch-photos/${encodeURIComponent(id)}`);

/* --- Attendance you can trust (server: routes/attendanceInsights.ts) --- */
/** Why a day says what it says: shift, grace, punches, the rule applied, its history. */
export const explainDay = (employeeId, date) => get(`/days/explain${query({ employeeId, date })}`);
export const explainMyDay = (date) => get(`/me/days/explain${query({ date })}`);
/** What is unsettled: missing check-outs, unmarked days, queues, reader problems, clashing schedules. */
export const listExceptions = (params) => get(`/exceptions${query(params)}`);
export const setExceptionState = (body) => send('/exceptions/state', 'POST', body);
export const setExceptionStates = (body) => send('/exceptions/state/bulk', 'POST', body);
/** The month-close checklist, and the figures Payroll took when it closed. */
export const getMonthReadiness = (month) => get(`/months/${encodeURIComponent(month)}/readiness`);
/* HR answers an employee who says their month is wrong; seenAt is when the note HR read was written. */
export const resolveMonthDispute = (month, employeeId, reply, seenAt) => send(`/months/${encodeURIComponent(month)}/confirmations/${encodeURIComponent(employeeId)}/resolve`, 'POST', { reply, seenAt });
/* Payroll readiness across Attendance and People / Payroll data, with money at stake (server: services/payroll/readinessTower.ts). */
export const getPayrollReadiness = (month) => get(`/months/${encodeURIComponent(month)}/payroll-readiness`);
export const getMonthSnapshot = (month, version) => get(`/months/${encodeURIComponent(month)}/snapshots/${encodeURIComponent(version)}`);
/**
 * A closed month for a payroll outside CLOR (server: services/attendance/payrollExport.ts).
 * The layouts it can be taken in, each with what it is for and the files it comes as.
 */
export const listPayrollExportLayouts = () => get('/payroll-export/layouts').then((r) => r?.layouts || []);
/**
 * The file itself, built by the server and saved by the browser under the
 * server's name for it. apiFetch reads text, and a workbook is bytes, so this
 * asks with the same headers and keeps them. A sign-in that has just run out
 * is renewed by one ordinary call, then the file is asked for once more.
 */
export async function downloadPayrollExport(month, layout, format, { retried = false } = {}) {
  let token = '';
  try { token = String(getAccessToken() || '').trim(); } catch { /* private window */ }
  const branch = branchId();
  const res = await fetch(`${API_BASE}${base()}/months/${encodeURIComponent(month)}/payroll-export${query({ layout, format })}`, {
    credentials: 'include',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'x-org-id': orgId(), ...(branch ? { 'x-branch-id': branch } : {}) },
  });
  if (res.status === 401 && !retried) {
    await listPayrollExportLayouts();
    return downloadPayrollExport(month, layout, format, { retried: true });
  }
  if (!res.ok) {
    let message = 'Could not make the file.';
    let code = null;
    try { const data = await res.json(); message = data?.error || message; code = data?.code || null; } catch { /* not JSON */ }
    throw Object.assign(new Error(message), { status: res.status, code });
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `CLOR attendance ${month}.${format}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
/** What a schedule change would do, before it is saved. */
export const checkSchedule = (body) => send('/schedule/check', 'POST', body);
/** Many days at once: preview first (`preview: true`), then apply. */
export const bulkChangeDays = (body) => send('/records/bulk', 'POST', body);
export const listRuleVersions = () => get('/rules/versions').then((r) => r?.versions || []);
export const simulateRules = (body) => send('/rules/simulate', 'POST', body);
export const getMappingAudit = () => get('/mapping-audit');
export const getReaderTimeline = (id, days = 7) => get(`/devices/${encodeURIComponent(id)}/timeline${query({ days })}`);
export const explainMyLeave = (leaveTypeId, year) => get(`/me/leave/explain${query({ leaveTypeId, year })}`);
export const getEvidence = (employeeId, from, to) => get(`/evidence${query({ employeeId, from, to })}`);
/* Reader trust (O-11): every punch of a person's period with reader, serial, made and received, method, work site and the day's trust. */
export const getPunchEvidence = (employeeId, from, to) => get(`/evidence/punches${query({ employeeId, from, to })}`);
export const getPunchEvidenceCsv = (employeeId, from, to) => apiFetch(`${base()}/evidence/punches${query({ employeeId, from, to, format: 'csv' })}`, { ...opts, asText: true });
export const recomputeTrust = (from, to) => send('/trust/recompute', 'POST', { from, to });
export const getPhonePunches = (params) => get(`/phone-punches${query(params)}`);
export const listScheduleRuns = (id) => get(`/reports/schedules/${encodeURIComponent(id)}/runs`).then((r) => r?.runs || []);

/** Reason categories for a correction (the free-text reason stays required). */
export const REASON_CODES = [
  { value: 'FORGOT_PUNCH', label: 'Forgot to punch' },
  { value: 'READER_DOWN', label: 'Reader not working' },
  { value: 'ON_DUTY', label: 'On duty elsewhere' },
  { value: 'WRONG_SHIFT', label: 'Wrong shift' },
  { value: 'OTHER', label: 'Other' },
];


/* Data protection (DPDP): settings, the employee notice, status, and the breach register. */
export const getDataProtection = () => get('/data-protection');
export const saveDataProtection = (body) => send('/data-protection', 'PUT', body);
export const listBreaches = () => get('/data-protection/breaches').then((r) => r?.breaches || []);
export const recordBreach = (body) => send('/data-protection/breaches', 'POST', body);
export const updateBreach = (id, body) => send(`/data-protection/breaches/${encodeURIComponent(id)}`, 'PUT', body);
export const notifyBreach = (id) => send(`/data-protection/breaches/${encodeURIComponent(id)}/notify`, 'POST', {});

// Overtime and comp-off: the company's rules and the requests waiting on HR.
export const getOvertimeRules = () => get('/overtime/rules');
export const saveOvertimeRules = (rules) => send('/overtime/rules', 'PUT', rules);
export const listOvertimeRequests = (status = 'PENDING') => get(`/overtime/requests${query({ status })}`);
export const decideOvertimeRequest = (id, approve, note) => send(`/overtime/requests/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, 'POST', { note });

/* The recycle bin (server: routes/recycleBin.ts) and the audit log (routes/audit.ts), both company-wide. */
const orgPath = (path) => `/orgs/${encodeURIComponent(orgId())}${path}`;
export const listRecycleBin = () => apiFetch(orgPath('/recycle-bin'), opts);
export const restoreFromBin = (id) => apiFetch(orgPath(`/recycle-bin/${encodeURIComponent(id)}/restore`), { method: 'POST', body: {}, ...opts });
export const deleteFromBin = (id) => apiFetch(orgPath(`/recycle-bin/${encodeURIComponent(id)}`), { method: 'DELETE', ...opts });

/* Today's "Get started" list, worked out on the server from the company's records (services/attendance/setup.ts). */
export const getAttendanceSetup = () => get('/setup');
export const changeAttendanceSetup = (body) => send('/setup', 'POST', body);
