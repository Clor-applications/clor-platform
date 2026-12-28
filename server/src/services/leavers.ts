import { staffUsernameOf } from '../utils/staffLogin.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { HandoverRefused, peopleHandover, type Workload } from './people/handoverAdapter.js';
import { guardOwnerDeparture } from './accountMembership.js';
import { guardAdminDeparture, LastAdminError } from './roleGuards.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { revokeAllSessions } from './auth.js';
import { userLimitReason } from './entitlements.js';

/**
 * Somebody has left the business.
 *
 * Deleting them would take their name off every invoice, approval and audit
 * line they ever touched, so nobody is deleted for leaving: they are marked
 * as left. Their sign-in stops at once (isActive false, every session ended),
 * the reason, last working day and a note are kept, and the seat is free for
 * whoever replaces them (the plan counts active users only).
 *
 * What was waiting on them is handed to someone named: their waiting approval
 * steps (marked as stood in for the leaver), open HR desk requests and open
 * attendance exceptions — in every company of this account they worked in.
 *
 * A shared address (accounts@…) can be released for the successor: the
 * leaver's address is kept in releasedEmail and the login gets a placeholder
 * that can never receive mail. Reactivating gives it back if it is still free.
 *
 * Only a person of this account can be marked as left; someone who signs in
 * with their own account (a CA, say) is removed from the company instead.
 */

export const LEAVE_REASONS = ['RESIGNED', 'TERMINATED', 'ROLE_CHANGED', 'CONTRACT_ENDED', 'RETIRED', 'OTHER'] as const;
export type LeaveReason = (typeof LEAVE_REASONS)[number];
export const LEAVE_REASON_LABEL: Record<LeaveReason, string> = {
  RESIGNED: 'Resigned',
  TERMINATED: 'Employment ended by the business',
  ROLE_CHANGED: 'Moved to a role without access',
  CONTRACT_ENDED: 'Contract ended',
  RETIRED: 'Retired',
  OTHER: 'Other',
};

export class LeaverError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

const placeholderEmail = (userId: string) => `left.${userId}@deactivated.invalid`;
export type Handover = Workload & { companies: number; skippedCompanies: number };

/** The same company scope and People adapter are used again when saving. */
export async function pendingFor(accountId: string, userId: string) {
  const [user, rows] = await outsideTenant('leaver preview: memberships in the authorised account', () => Promise.all([
    platformPrisma.user.findFirst({ where: { id: userId, accountId }, select: { updatedAt: true, leftAt: true } }),
    platformPrisma.userOrgMembership.findMany({ where: { accountId, userId }, select: { orgId: true } }),
  ]));
  if (!user) throw new LeaverError(403, 'Remove their outside access to this company instead.', 'foreign_identity');
  const orgIds = rows.map(row => row.orgId);
  const { pending, review } = await peopleHandover({ accountId, orgIds, userId, userVersion: user.updatedAt }, 'inspect');
  return { pending: { ...pending, companies: orgIds.length }, departed: Boolean(user.leftAt), review };
}

export async function markLeft(args: {
  accountId: string;
  orgId: string;
  actorUserId: string;
  userId: string;
  reason: LeaveReason;
  review?: string;
  lastWorkingDay: string;
  note?: string | null;
  handoverUserId?: string | null;
  releaseEmail?: boolean;
}) {
  const { accountId, orgId, actorUserId, userId } = args;
  if (userId === actorUserId) throw new LeaverError(400, 'You cannot mark yourself as left. Ask another administrator.', 'SELF');
  if (!LEAVE_REASONS.includes(args.reason)) throw new LeaverError(400, 'Choose why they left.', 'BAD_REASON');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.lastWorkingDay || ''))) throw new LeaverError(400, 'Enter their last working day.', 'BAD_DATE');

  const user = await platformPrisma.user.findUnique({ where: { id: userId }, select: { id: true, accountId: true, email: true, isActive: true, leftAt: true } });
  if (!user || user.accountId !== accountId) {
    throw new LeaverError(403, 'This person signs in with their own account. Remove their access to this company instead.', 'foreign_identity');
  }
  if (user.leftAt) throw new LeaverError(409, 'Already marked as left.', 'ALREADY_LEFT');
  const releaseEmail = args.releaseEmail && !staffUsernameOf(user.email);

  const to = args.handoverUserId || null;
  const handover = await outsideTenant('leaver: check all affected companies before ending sign-in', () =>
    platformPrisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" IN (${userId}, ${to}) ORDER BY "id" FOR NO KEY UPDATE`;
      const current = await tx.user.findUnique({ where: { id: userId }, select: { leftAt: true, email: true, updatedAt: true } });
      if (!current || current.leftAt || current.email !== user.email) throw new LeaverError(409, 'Their details changed. Check the person again.', 'LEAVER_CHANGED');
      const orgsFor = async (id: string) => (await tx.userOrgMembership.findMany({ where: { accountId, userId: id }, select: { orgId: true } })).map(m => m.orgId);
      await guardOwnerDeparture(tx, actorUserId, userId);
      await guardAdminDeparture(tx, userId);
      const orgIds = await orgsFor(userId);
      if (!orgIds.includes(orgId)) throw new LeaverError(409, 'This person no longer works in this company.', 'LEAVER_CHANGED');
      const coverage = to ? await orgsFor(to) : [];
      if (to) {
        const next = await tx.user.findUnique({ where: { id: to }, select: { isActive: true, accountId: true } });
        const member = await tx.accountMembership.findUnique({ where: { accountId_userId: { accountId, userId: to } }, select: { status: true } });
        if (to === userId || next?.accountId !== accountId || !next.isActive || !coverage.includes(orgId) || member?.status === 'SUSPENDED')
          throw new LeaverError(400, 'Hand over to an active person in this company.', 'BAD_HANDOVER');
      }
      // The People operation is conditional on the original assignee. A retry
      // after a platform commit failure cannot transfer the same work twice.
      const { pending: moved } = await peopleHandover({ accountId, userId, orgIds, userVersion: current.updatedAt },
        'transfer', to ? { userId: to, orgIds: coverage } : undefined, args.review);
      await tx.user.update({
        where: { id: userId },
        data: {
          isActive: false, leftAt: new Date(), leftReason: args.reason,
          leftNote: args.note ? String(args.note).slice(0, 1000) : null,
          lastWorkingDay: args.lastWorkingDay, leftByUserId: actorUserId,
          ...(releaseEmail ? { releasedEmail: user.email, email: placeholderEmail(userId), emailVerifiedAt: null } : {}),
        },
      });
      const companies = orgIds.filter(id => coverage.includes(id)).length;
      return { ...moved, companies, skippedCompanies: to ? orgIds.length - companies : 0 };
    })
  ).catch(err => {
    if (err instanceof LastAdminError) throw new LeaverError(409, 'Assign another active administrator in every company this person runs first.', 'last_admin');
    if (err instanceof HandoverRefused) throw new LeaverError(409, err.message, err.code);
    throw err;
  });
  await revokeAllSessions(userId, 'left');
  return { handover, releasedEmail: releaseEmail ? user.email : null };
}

export async function reactivate(args: { accountId: string; actorUserId: string; userId: string }) {
  const user = await platformPrisma.user.findUnique({ where: { id: args.userId }, select: { id: true, accountId: true, isActive: true, releasedEmail: true } });
  if (!user || user.accountId !== args.accountId) throw new LeaverError(403, 'This person signs in with their own account.', 'foreign_identity');
  if (user.isActive) throw new LeaverError(409, 'This person is already active.', 'ALREADY_ACTIVE');
  const full = await userLimitReason(args.accountId);
  if (full) throw new LeaverError(409, `${full} Free a seat first, or move to a larger plan.`, 'USER_LIMIT');

  /* Their old address back, if nobody has taken it since. */
  let emailRestored: boolean | null = null;
  let email: string | undefined;
  if (user.releasedEmail) {
    const taken = await platformPrisma.user.findFirst({ where: { email: user.releasedEmail, NOT: { id: user.id } }, select: { id: true } });
    emailRestored = !taken;
    if (!taken) email = user.releasedEmail;
  }
  await platformPrisma.user.update({
    where: { id: user.id },
    data: {
      isActive: true,
      leftAt: null,
      leftReason: null,
      leftNote: null,
      lastWorkingDay: null,
      leftByUserId: null,
      lockedUntil: null,
      failedLoginCount: 0,
      ...(email ? { email, releasedEmail: null } : {}),
    },
  });
  return { emailRestored };
}
