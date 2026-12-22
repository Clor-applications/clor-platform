import { createHash } from 'node:crypto';
import type { PlatformDb } from '../utils/platformPrisma.js';

// Bind the review to the actual assignments, including multiple direct and
// inherited roles that cannot all be represented by one branch selector.
export async function assignedAccess(db: PlatformDb, accountId: string, orgId: string, userId: string) {
  const [direct, profiles, memberships, warehouses, warehouseRoles] = await Promise.all([
    db.userRoleAssignment.findMany({
      where: { accountId, orgId, userId }, orderBy: { id: 'asc' },
      select: { branchId: true, role: { select: { id: true, name: true, roleType: true, ownDocumentsOnly: true } } },
    }),
    db.userRoleProfile.findMany({
      where: { accountId, orgId, userId }, orderBy: { id: 'asc' },
      select: { branchId: true, profile: { select: { id: true, name: true, roles: { orderBy: { roleId: 'asc' }, select: { roleId: true } } } } },
    }),
    db.userBranchMembership.findMany({ where: { accountId, orgId, userId }, select: { branchId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    db.userWarehouseAccess.findMany({ where: { accountId, orgId, userId }, orderBy: { id: 'asc' }, select: { warehouseId: true } }),
    db.userWarehouseRoleAssignment.findMany({ where: { accountId, orgId, userId }, orderBy: { id: 'asc' }, select: { warehouseId: true, roleId: true } }),
  ]);
  const state = { direct, profiles, memberships, warehouses, warehouseRoles };
  const version = createHash('sha256').update(JSON.stringify([accountId, orgId, userId, state])).digest('hex');
  return { ...state, version };
}
