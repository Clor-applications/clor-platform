/**
 * Status page (server: routes/opsStatus.ts). clor.in/status checks CLOR's
 * databases by itself; what it cannot know — e-invoices failing at the
 * government portal, Payroll down tonight for an upgrade — Support posts here,
 * updates as it goes, and resolves. Each post asks for the authenticator code
 * and is audited.
 *
 * Each post also says who at CLOR is handling it and which customers are known
 * to be hit. Both stay inside Ops: the public page never shows them. A hit
 * customer's own page in Ops shows the open post.
 */
export const PART_NAMES = { platform: 'Sign-in and Admin center', accounting: 'Books', people: 'People and Attendance', payroll: 'Payroll' };

export const STATE_WORD = {
  INVESTIGATING: 'Looking into it',
  IDENTIFIED: 'Cause found',
  MONITORING: 'Fixed, watching',
  RESOLVED: 'Resolved',
  SCHEDULED: 'Planned',
  IN_PROGRESS: 'Under way',
  COMPLETED: 'Done',
};
