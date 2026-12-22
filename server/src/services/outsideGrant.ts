import { z } from 'zod';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { assignedAccess } from './assignedAccess.js';
import { userLimitReason } from './entitlements.js';
import { lockQuota } from './quotaLock.js';
import { domainRefusalForPerson } from './signInRules.js';
import { OUTSIDE_APPS, OutsideAccessError, checkOutsideTerms, checkReview } from './outsideAccess.js';
import { userIsAdmin } from './roleGuards.js';

export const outsideGrant = z.object({
  email: z.string().trim().email().toLowerCase(),
  branchId: z.string().min(1),
  apps: z.array(z.enum(OUTSIDE_APPS)).min(1),
  expiresAt: z.string().datetime(),
  previous: z.object({ id: z.string().min(1), reviewedAt: z.string().datetime(), version: z.string().min(1) }).strict().optional(),
}).strict();

const changed = () => new OutsideAccessError(409, 'Check the latest entry in Accountants before making another change.', 'ACCESS_CHANGED');

// A verified sign-in only. No password, new identity, automatic invitation or
// account membership. A missing address can never fall through to staff setup.
export async function saveOutsideGrant(
  { accountId, orgId, branchId }: { accountId: string; orgId: string; branchId: string },
  byUserId: string, body: z.infer<typeof outsideGrant>
) {
  const { apps, expiresAt, email, previous } = body;
  checkOutsideTerms(apps, expiresAt);
  const release = await lockQuota(accountId, 'USERS');
  try {
    const full = await userLimitReason(accountId);
    if (full) throw new OutsideAccessError(403, full, 'USER_LIMIT');
    const identity = { email, isActive: true, accountId: { not: accountId }, leftAt: null, emailVerifiedAt: { not: null } };
    const person = await db.user.findFirst({ where: identity, select: { id: true, accountId: true } });
    if (!person || person.id === byUserId) throw new OutsideAccessError(409,
      'Ask the accountant to confirm their verified CLOR email at their own firm. For staff, use Members.', 'OUTSIDE_EMAIL');
    const refused = await domainRefusalForPerson(person.id, accountId, [orgId], email);
    if (refused) throw new OutsideAccessError(400, refused);
    // A fresh grant can revive retained roles. Only a company administrator
    // may do this, after reviewing them in the current company.
    if (previous && !(await userIsAdmin(accountId, orgId, byUserId))) {
      throw new OutsideAccessError(403, 'Ask a company administrator to review the previous roles and grant access again.');
    }
    const scope = { accountId, orgId, userId: person.id };
    return await db.$transaction(async tx => {
      const stillVerified = await tx.user.findFirst({ where: { ...identity, id: person.id, accountId: person.accountId }, select: { id: true } });
      if (!stillVerified) throw changed();
      const member = await tx.userOrgMembership.findFirst({ where: scope });
      const row = await tx.outsideAccess.findFirst({ where: scope });
      const state = await assignedAccess(tx, accountId, orgId, person.id);
      const terms = { status: 'ACTIVE', apps: [...new Set(apps)].join(','), expiresAt: new Date(expiresAt), approvedByUserId: byUserId, approvedAt: new Date() };
      checkOutsideTerms(apps, expiresAt);
      const empty = !member && !state.direct.length && !state.profiles.length && !state.memberships.length && !state.warehouses.length && !state.warehouseRoles.length;
      const join = async () => {
        await tx.userOrgMembership.create({ data: scope });
        await tx.userBranchMembership.create({ data: { ...scope, branchId } });
      };
      let id: string;
      if (previous) {
        if (!row || row.status !== 'REVOKED' || row.id !== previous.id || row.homeAccountId !== person.accountId) throw changed();
        checkReview(row, previous.reviewedAt);
        if (empty && previous.version === 'removed') {
          await join();
        } else if (!member || previous.version !== state.version) {
          throw changed();
        } else if (state.memberships.length !== 1 || state.memberships[0].branchId !== branchId || state.warehouses.length || state.warehouseRoles.length) {
          throw new OutsideAccessError(409, 'Review the existing branch and warehouse access with your company administrator before granting access again.');
        }
        const saved = await tx.outsideAccess.updateMany({
          where: { ...scope, id: row.id, status: 'REVOKED', updatedAt: row.updatedAt },
          data: { ...terms, endedAt: null, endedByUserId: null, reason: null },
        });
        if (!saved.count) throw changed();
        id = row.id;
      } else {
        if (row || !empty) throw changed();
        await join();
        id = (await tx.outsideAccess.create({ data: { ...scope, homeAccountId: person.accountId, ...terms } })).id;
      }
      await tx.auditLog.create({ data: { accountId, orgId, branchId, entity: 'OutsideAccess', entityId: id, createdByUserId: byUserId,
        action: 'OUTSIDE_ACCESS_GRANTED', message: (previous ? 'Renewed' : 'Granted') + ' outside access for ' + email + ' to ' + terms.apps + ' until ' + expiresAt } });
      return { id };
    }, { isolationLevel: 'Serializable' });
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && (e.code === 'P2002' || e.code === 'P2034')) throw changed();
    throw e;
  } finally {
    await release();
  }
}
