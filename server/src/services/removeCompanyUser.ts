import type { Request } from 'express';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { AccountMembershipError, accountRoleOf, recordAccountEvent } from './accountMembership.js';
import { actorFrom } from './credentials.js';
import { flagCreatorRemoved } from './credentialReview.js';
import { adminUserIds, availableAdmins } from './roleGuards.js';

/** Shared by the account and company routes, which apply their own route permissions. */
export async function removeCompanyUser(req: Request, userId: string, orgId: string, reach: 'account' | 'company') {
  const { accountId, orgId: currentOrgId, branchId: currentBranchId } = req.tenant!;
  const actorUserId = req.auth!.userId;
  const requestId = req.get('x-request-id') || null;
  const event = { accountId, actorUserId, action: 'MEMBER_REMOVED_FROM_COMPANY', targetType: 'AccountMembership', targetId: userId, requestId };
  const where = { accountId, orgId, userId };

  try {
    if (userId === actorUserId) {
      throw new AccountMembershipError(409, 'You cannot remove yourself. Ask another administrator.', 'SELF');
    }
    const [actorRole, targetRole, org] = await Promise.all([
      accountRoleOf(accountId, actorUserId),
      outsideTenant('company removal: target account role', () => platformPrisma.accountMembership.findUnique({
        where: { accountId_userId: { accountId, userId } }, select: { role: true },
      })),
      outsideTenant('company removal: target company', () => platformPrisma.org.findFirst({
        where: { id: orgId, accountId }, select: { name: true },
      })),
    ]);
    if (!org) {
      if (!targetRole) throw new AccountMembershipError(404, 'This person does not belong to this account.', 'NOT_A_MEMBER');
      throw new AccountMembershipError(404, 'No such company in this account.', 'FOREIGN_COMPANY');
    }

    await runInTenant(orgId, () => platformPrisma.$transaction(async (tx) => {
      // Serialize both removal routes for a company before counting its administrators.
      await tx.$queryRaw`SELECT "id" FROM "Org" WHERE "id" = ${orgId} AND "accountId" = ${accountId} FOR UPDATE`;
      const member = await tx.userOrgMembership.findFirst({ where, select: { id: true } });
      if (!member) {
        throw new AccountMembershipError(404, 'This person is not in that company.', 'NOT_IN_COMPANY');
      }
      if (targetRole?.role === 'OWNER' && actorRole !== 'OWNER') {
        throw new AccountMembershipError(403, 'Only an owner of this account can remove an owner.', 'ACCOUNT_OWNER_ONLY');
      }
      const admins = await adminUserIds(tx, accountId, orgId);
      const available = admins.has(userId) ? await availableAdmins(tx, accountId, orgId) : null;
      if (available?.has(userId) && available.size === 1) {
        throw new AccountMembershipError(409, 'This is the company’s only administrator. Make someone else an administrator there first.', 'LAST_COMPANY_ADMIN');
      }
      if (admins.has(userId) && !admins.has(actorUserId)) {
        throw new AccountMembershipError(403, 'Only an administrator of this company can remove another company administrator.', 'admin_only');
      }
      if (targetRole?.role === 'ADMIN' && actorRole !== 'ADMIN' && actorRole !== 'OWNER') {
        throw new AccountMembershipError(403, 'Only an owner or administrator of this account can remove an account administrator.', 'ACCOUNT_ADMIN_ONLY');
      }

      await tx.userRoleAssignment.deleteMany({ where });
      await tx.userRoleProfile.deleteMany({ where });
      await tx.userPermission.deleteMany({ where });
      await tx.userWarehouseRoleAssignment.deleteMany({ where });
      await tx.userWarehouseAccess.deleteMany({ where });
      await tx.userBranchMembership.deleteMany({ where });
      await tx.userOrgMembership.deleteMany({ where });
      await tx.outsideAccess.updateMany({
        where: { ...where, status: { not: 'REVOKED' } },
        data: { status: 'REVOKED', endedByUserId: actorUserId, endedAt: new Date(), reason: 'Removed from the company' },
      });

      const branchId = orgId === currentOrgId ? currentBranchId : (await tx.branch.findFirst({
        where: { accountId, orgId }, orderBy: { id: 'asc' }, select: { id: true },
      }))?.id;
      await tx.auditLog.create({
        data: {
          accountId, orgId, branchId: branchId || '',
          entity: 'User', entityId: userId, action: 'REMOVE',
          message: `Removed from ${org.name}`, createdByUserId: actorUserId, correlationId: requestId,
        },
      });
      await recordAccountEvent({ ...event, message: `Removed from ${org.name}`, metadata: { orgId } }, tx);
    }));
  } catch (err) {
    if (reach === 'account' && err instanceof AccountMembershipError) {
      await recordAccountEvent({ ...event, result: 'DENIED', message: err.message, metadata: { orgId, code: err.code } });
    }
    throw err;
  }

  if (req.res) req.res.locals.audited = true;
  clearAccessCache();
  await flagCreatorRemoved({ accountId, userId, orgIds: [orgId] }, 'The person who made it was removed from this company', actorFrom(req));
}
