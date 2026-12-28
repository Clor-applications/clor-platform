import { publicLogin } from '../utils/staffLogin.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { resolveAccess } from './access.js';
import { appsOfPermissions, branchReview } from './accountMembers.js';
import { enabledAppsByCompany } from './companyApps.js';
import { appsOf, refusalOf } from './outsideAccess.js';

/**
 * One list of people (docs/admin-center/people-merge-plan-2026-11-30.md, S1).
 *
 * Admin center had two lists of the same people: the account's members
 * (AccountMembership) and one company's users (UserOrgMembership). This reads
 * both, one row per person, so a screen needs one list.
 *
 * Two reaches, decided by the route, never by the caller:
 *
 *   wide     an account Owner or Administrator: every company of the account,
 *            account members who are in no company, account role, sign-in facts.
 *   company  someone holding "Users: view" in the company in scope: that
 *            company's people only. No account role, no sign-in facts, no other
 *            company. This is what the company's own users list already showed.
 *
 * Nobody is shown more here than the two lists showed them before.
 *
 * Status is one of three words here (the fourth, Invited, is an invitation,
 * not a person yet):
 *   LEFT       the person's own login is marked as left
 *   SUSPENDED  suspended in the account, or their login is switched off, or
 *              (someone from outside) no company lets them in now
 *   ACTIVE     otherwise
 * A person from another account keeps their own login: this account cannot
 * mark it left, so "left" is never told about them.
 */

export type PeopleReach = { accountId: string; wide: boolean; orgId: string };

type Company = { id: string; name: string };

const outsideState = (row: { status: string; expiresAt: Date | null } | null | undefined) => {
  const refused = refusalOf((row as any) || null);
  if (!refused) return 'ACTIVE';
  return refused.code === 'OUTSIDE_ACCESS_SUSPENDED' ? 'SUSPENDED' : 'ENDED';
};

export async function peopleList({ accountId, wide, orgId }: PeopleReach) {
  return outsideTenant('account people: one list', async () => {
    const orgs: Company[] = await platformPrisma.org.findMany({
      where: wide ? { accountId } : { accountId, id: orgId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const orgIds = orgs.map((o) => o.id);

    const inCompanies = orgIds.length
      ? await platformPrisma.userOrgMembership.findMany({ where: { accountId, orgId: { in: orgIds } }, select: { userId: true, orgId: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const companyUserIds = [...new Set(inCompanies.map((m) => m.userId))];

    /* Wide: every account member, in a company or not. Company: only the memberships of the people already listed, for their status. */
    const accountRows = await platformPrisma.accountMembership.findMany({
      where: wide ? { accountId } : { accountId, userId: { in: companyUserIds } },
      select: { userId: true, role: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    const accountRowOf = new Map(accountRows.map((r) => [r.userId, r]));

    const userIds = wide ? [...new Set([...accountRows.map((r) => r.userId), ...companyUserIds])] : companyUserIds;
    if (!userIds.length) return { reach: wide ? 'account' : 'company', companies: orgs.map((o) => ({ orgId: o.id, name: o.name })), people: [] };

    const [users, assignments, branchRows, outsideRows, appsByOrg, directoryHistory] = await Promise.all([
      platformPrisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, accountId: true, code: true, fullName: true, email: true, phone: true, isActive: true, leftAt: true, leftReason: true, lastWorkingDay: true, lastLoginAt: true, totpEnabledAt: true, smsTwoFactorEnabledAt: true },
      }),
      platformPrisma.userRoleAssignment.findMany({
        where: { accountId, orgId: { in: orgIds }, userId: { in: userIds } },
        select: { userId: true, orgId: true, branchId: true, role: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      platformPrisma.userBranchMembership.findMany({
        where: { accountId, orgId: { in: orgIds }, userId: { in: userIds } },
        select: { userId: true, orgId: true, branch: { select: { id: true, branchName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      platformPrisma.outsideAccess.findMany({ where: { accountId, orgId: { in: orgIds }, userId: { in: userIds } }, select: { userId: true, orgId: true, status: true, expiresAt: true, apps: true } }),
      enabledAppsByCompany(accountId, orgIds),
      // The directory records account-level activity. A past change doesn't
      // prove the sync is still connected or applies to a specific company.
      wide ? platformPrisma.authEvent.groupBy({
        by: ['userId'], where: { accountId, userId: { in: userIds }, detail: { startsWith: 'SCIM directory sync' },
          eventType: { in: ['USER_PROVISIONED', 'USER_UPDATED', 'USER_DEACTIVATED', 'USER_REACTIVATED', 'USER_DEPROVISIONED'] } },
        _max: { createdAt: true },
      }) : [],
    ]);
    const synced = new Map(directoryHistory.map(row => [row.userId, row._max.createdAt]));
    const userOf = new Map(users.map((u) => [u.id, u]));
    const key = (userId: string, org: string) => `${userId}|${org}`;
    const group = <T extends { userId: string; orgId: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(key(r.userId, r.orgId), [...(m.get(key(r.userId, r.orgId)) || []), r]);
      return m;
    };
    const rolesOf = group(assignments);
    const branchesOf = group(branchRows);
    const outsideOf = new Map(outsideRows.map((r) => [key(r.userId, r.orgId), r]));
    const orgOf = new Map(orgs.map((o) => [o.id, o]));

    const companiesOfUser = new Map<string, string[]>();
    for (const m of inCompanies) companiesOfUser.set(m.userId, [...(companiesOfUser.get(m.userId) || []), m.orgId]);

    const review = wide ? await branchReview(accountId, orgIds, userIds) : null;
    const people = [];
    for (const userId of userIds) {
      const u = userOf.get(userId);
      if (!u) continue;
      const own = u.accountId === accountId;
      const member = accountRowOf.get(userId);

      const companies = [];
      for (const id of (companiesOfUser.get(userId) || []).sort((a, b) => orgOf.get(a)!.name.localeCompare(orgOf.get(b)!.name))) {
        /* The same resolveAccess every request uses, so the list cannot disagree with what the server allows. */
        const access = await runInTenant(id, () => resolveAccess(accountId, id, userId));
        const enabled = appsByOrg.get(id) || [];
        const engagement = outsideOf.get(key(userId, id));
        const outside = own ? null : outsideState(engagement);
        const allowed = own ? null : outside === 'ACTIVE' ? appsOf(engagement ?? null) : [];
        const apps = appsOfPermissions(access.permissions, access.isAdmin).filter(app => enabled.includes(app) && (!allowed || allowed.includes(app)));
        const branchIssue = review && own && member?.status === 'ACTIVE' && u.isActive
          ? await runInTenant(id, () => review(id, userId, access.isAdmin, apps)) : null;
        companies.push({
          orgId: id,
          name: orgOf.get(id)!.name,
          isAdmin: access.isAdmin,
          roles: (rolesOf.get(key(userId, id)) || []).map((a) => ({ id: a.role.id, name: a.role.name, branchId: a.branchId })),
          branches: (branchesOf.get(key(userId, id)) || []).map((b) => ({ id: b.branch.id, name: b.branch.branchName })),
          apps, ...(branchIssue && { branchIssue }),
          /* Only for someone from another account: whether this company lets them in now. */
          ...(own ? {} : { outsideAccess: outside, outsideExpiresAt: engagement?.expiresAt ?? null }),
        });
      }

      const left = own && u.leftAt ? { at: u.leftAt, reason: u.leftReason, lastWorkingDay: u.lastWorkingDay } : null;
      const status = left
        ? 'LEFT'
        : member?.status === 'SUSPENDED' || !u.isActive || (!own && !companies.some((c) => c.outsideAccess === 'ACTIVE'))
          ? 'SUSPENDED'
          : 'ACTIVE';

      people.push({
        userId,
        name: u.fullName || null,
        ...publicLogin(u.email),
        code: u.code || null,
        mobile: u.phone || null,
        home: own ? 'own' : 'outside',
        status,
        left,
        companies,
        /* Account-wide facts: for the account's administrators only. */
        ...(wide
          ? {
              ...(own && synced.has(userId) ? { directoryActivityAt: synced.get(userId) } : {}),
              accountRole: member?.role || null,
              authenticator: own || member ? Boolean(u.totpEnabledAt || u.smsTwoFactorEnabledAt) : null,
              lastSignInAt: own || member ? u.lastLoginAt || null : null,
            }
          : {}),
      });
    }
    return { reach: wide ? 'account' : 'company', companies: orgs.map((o) => ({ orgId: o.id, name: o.name })), people };
  });
}
