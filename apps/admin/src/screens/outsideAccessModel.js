/** Words and rules the Outside access screen shows (GAP-006). */

export const APP_LABEL = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance' };

/** A status is a pill with its word (DESIGN: never colour alone). */
export const STATUS = {
  ACTIVE: ['Active', 'ui-pill-pos'],
  SUSPENDED: ['Paused', 'ui-pill-neutral'],
  EXPIRED: ['Expired', 'ui-pill-warn'],
  ENDED: ['Ended', 'ui-pill-neutral'],
};

/** What can be done to a row, in the order shown. Ended is final: adding the person again grants afresh. */
export function actionsFor(row) {
  if (row.status === 'REVOKED') return [];
  return [row.status === 'SUSPENDED' ? 'resume' : 'pause', 'change', 'end'];
}

export const appsText = (apps) => (apps ? apps.map((a) => APP_LABEL[a] || a).join(', ') : 'Everything the company has');

export const actionLabel = { add: 'Grant access', renew: 'Grant again', pause: 'Pause', resume: 'Resume', change: 'Change', end: 'End' };
export const indiaDay = value => value ? new Date(+new Date(value) + 330 * 60000).toISOString().slice(0, 10) : '';
export const endOfDay = day => day ? new Date(day + 'T23:59:59.999+05:30').toISOString() : null;
export const indiaTime = value => value
  ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) + ' IST'
  : 'No end date';
