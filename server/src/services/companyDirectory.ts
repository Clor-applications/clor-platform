import { platformPrisma } from '../utils/platformPrisma.js';

/** Platform-owned company references exposed to Books without accounting foreign keys. */
type CompanyScope = { accountId: string; orgId: string };
export const activeCompanyBranches = (scope: CompanyScope) => platformPrisma.branch.findMany({
  where: { accountId: scope.accountId, orgId: scope.orgId, isActive: true }, select: { id: true, branchCode: true },
});
export const companyMemberIds = (scope: CompanyScope) => platformPrisma.userOrgMembership.findMany({
  where: { accountId: scope.accountId, orgId: scope.orgId }, select: { userId: true },
});

export const companyUserNames = (scope: CompanyScope, ids: string[]) => platformPrisma.user.findMany({
  where: { accountId: scope.accountId, id: { in: ids }, orgMemberships: { some: { orgId: scope.orgId } } },
  select: { id: true, fullName: true },
});
