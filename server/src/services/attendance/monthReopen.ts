import type { Request } from 'express';

import { peoplePrisma, peopleWrite } from '../../utils/peoplePrisma.js';
import { recordAudit } from '../auditTrail.js';
import { workOutPendingDays } from './punches.js';
import { emit as emitWebhook } from './webhooks.js';

/**
 * Reopen a closed attendance month: the effect, without the checks. Called by
 * the reopen route and, with Compliance on, by an approved reopen request
 * (services/compliance/reopen.ts). Payroll already taken from the month is not
 * changed, so the reason and who closed it go in the audit log.
 */
export async function reopenAttendanceMonth(req: Request, input: { accountId: string; orgId: string; month: string; reason: string; extra?: Record<string, unknown> }) {
  const { accountId, orgId, month, reason } = input;
  const lock = await peoplePrisma.attendanceMonthLock.findUnique({ where: { orgId_month: { orgId, month } } });
  if (!lock) return null;
  /*
   * Reader punches counted while it was closed left their days alone: work those days out now (final review of #144),
   * in the same transaction, so a reopen that fails leaves the month closed with its marks rather than open without them.
   */
  const pendingDays = await peopleWrite(orgId, async () => {
    await peoplePrisma.attendanceMonthLock.deleteMany({ where: { orgId, month } });
    return workOutPendingDays(orgId, month);
  });
  /* The month is open again: days the old full-day rule held in it are corrected now, not at the next daily run (fullDayFix.ts). */
  const { fixFullDaysQuietly } = await import('./fullDayFix.js');
  await fixFullDaysQuietly({ accountId, orgId });
  await recordAudit(req, { entity: 'ATTENDANCE_MONTH', entityId: month, action: 'REOPEN', message: `Reopened ${month}: ${reason}`, metadata: { month, reason, closedAt: lock.lockedAt, closedByUserId: lock.lockedByUserId, pendingDays, ...(input.extra || {}) } });
  emitWebhook(orgId, 'month.reopened', { month, byUserId: req.auth!.userId });
  return { pendingDays };
}
