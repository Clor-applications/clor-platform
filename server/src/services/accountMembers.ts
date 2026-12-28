import { publicLogin } from '../utils/staffLogin.js';
import type { Request } from 'express';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { resolveAccess } from './access.js';
import { availableAdmins, guardAdminDeparture, LastAdminError, userIsAdmin } from './roleGuards.js';
import { appsForModule } from '../middleware/rbac.js';
import { accessInWords } from './accessWords.js';
import { setupStepKeys } from './companySetup/setupTasks.js';
import { enabledAppsByCompany } from './companyApps.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { revokeAllSessions } from './auth.js';
import { ACCOUNT_ADMINS, AccountMembershipError, accountRoleOf, recordAccountEvent, requireAnotherOwner } from './accountMembership.js';

/**
 * Workspace W-4: the account's people — who they are, where they can go, and
 * the separate things an administrator can do about it (spec §9):
 *
 *   suspend / reinstate in the account   (every company of it, at once)
 *   remove from one company              (that company's memberships and roles)
 *
 * Changing an account role is W-1 (accountMembership.setAccountRole). Taking
 * one app's roles away is done in that company's Roles. Deleting a person's
 * global login is not offered here: it is theirs, and they may belong to
 * other accounts.
 *
 * "Effective access" is computed, not remembered: the roles a person holds in
 * each company (directly or through a role profile) resolved to permissions,
 * and those permissions to the apps they open — the same resolveAccess every
 * request uses, so this page cannot disagree with what the server allows.
 */

const SENSITIVE = /^(PAYROLL|PEOPLE)::|Salary|Bank|Payslip|Statutory|Document/i;

/** The apps a set of permission keys (MODULE::Sub::ACTION) opens. */
export function appsOfPermissions(permissions: Iterable<string>, isAdmin = false): string[] {
  if (isAdmin) return ['accounting', 'payroll', 'people', 'attendance'];
  const apps = new Set<string>();
  for (const key of permissions) {
    const [mod, sub] = String(key).split('::');
    for (const a of appsForModule(mod, sub) || []) apps.add(a);
  }
  return [...apps].sort();
}

// A role in one branch and a membership in another must not pass setup.
// Keep assigned apps intact for seat reports. Read the scope data once for
// the whole list and use the normal access resolver for mixed grants.
export async function branchReview(accountId: string, orgIds: string[], userIds: string[]) {
  const company = { accountId, orgId: { in: orgIds } };
  const members = { ...company, userId: { in: userIds } };
  const scoped = { ...members, branchId: { not: null } };
  const select = { orgId: true, userId: true, branchId: true };
  const [active, memberships, direct, profiles] = await Promise.all([
    platformPrisma.branch.findMany({ where: { accountId, orgId: company.orgId, isActive: true }, select: { id: true, orgId: true } }),
    platformPrisma.userBranchMembership.findMany({ where: members, select }),
    platformPrisma.userRoleAssignment.findMany({ where: scoped, select }),
    platformPrisma.userRoleProfile.findMany({ where: scoped, select }),
  ]);
  const activeOrg = new Map(active.map(b => [b.id, b.orgId]));
  const companies = new Set(active.map(b => b.orgId));
  const key = (org: string, user: string) => JSON.stringify([org, user]);
  function index(rows: { orgId: string; userId: string; branchId: string | null }[]) {
    const result = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.branchId) continue;
      const id = key(row.orgId, row.userId);
      const ids = result.get(id) ?? new Set<string>();
      ids.add(row.branchId);
      result.set(id, ids);
    }
    return result;
  }
  const places = index(memberships.filter(m => activeOrg.get(m.branchId) === m.orgId));
  const limited = index([...direct, ...profiles]);
  return async (orgId: string, userId: string, isAdmin: boolean, apps: string[]) => {
    const id = key(orgId, userId);
    const branches = places.get(id);
    const grants = limited.get(id);
    // A company-wide administrator can enter new branches before their
    // first visit creates an explicit membership. This check writes nothing.
    if (!branches?.size) {
      if (companies.has(orgId) && isAdmin && await userIsAdmin(accountId, orgId, userId)) return null;
      return 'NO_ACTIVE_BRANCH' as const;
    }
    if (!apps.length || !grants || [...grants].every(b => branches.has(b))) return null;
    // Company-wide permissions are identical across unscoped branches.
    // Resolve one such branch and each distinct reachable assignment.
    const candidates = new Set<string>([branches.values().next().value!]);
    for (const b of grants) if (branches.has(b)) candidates.add(b);
    for (const branchId of candidates) {
      const access = await resolveAccess(accountId, orgId, userId, branchId);
      if (appsOfPermissions(access.permissions, access.isAdmin).some(app => apps.includes(app))) return null;
    }
    return 'ROLE_ELSEWHERE' as const;
  };
}

async function companiesOf(accountId: string) {
  return platformPrisma.org.findMany({ where: { accountId }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } });
}

/** One person's footprint in each company of the account they belong to: roles and the apps those open. */
async function footprint(accountId: string, userId: string, orgs: Array<{ id: string; name: string; code: string | null }>, appsByOrg: Map<string, string[]>, review: Awaited<ReturnType<typeof branchReview>>) {
  const memberOf = new Set(
    (await platformPrisma.userOrgMembership.findMany({ where: { accountId, userId, orgId: { in: orgs.map((o) => o.id) } }, select: { orgId: true } })).map((m) => m.orgId)
  );
  const out = [];
  for (const o of orgs) {
    if (!memberOf.has(o.id)) continue;
    const row = await runInTenant(o.id, async () => {
      const access = await resolveAccess(accountId, o.id, userId);
      const roles = access.roleIds.length ? await platformPrisma.role.findMany({ where: { id: { in: access.roleIds } }, select: { id: true, name: true, roleType: true } }) : [];
      const enabled = appsByOrg.get(o.id) || [];
      const apps = appsOfPermissions(access.permissions, access.isAdmin).filter(app => enabled.includes(app));
      return { orgId: o.id, name: o.name, code: o.code, isAdmin: access.isAdmin, roles: roles.map(r => r.name), apps,
        branchIssue: await review(o.id, userId, access.isAdmin, apps) };
    });
    out.push(row);
  }
  return out;
}

/** GET /account/members/directory — everyone in the account, with companies, roles and apps. */
export async function memberDirectory(accountId: string) {
  return outsideTenant('account members: directory', async () => {
    const [rows, orgs] = await Promise.all([
      platformPrisma.accountMembership.findMany({ where: { accountId }, orderBy: { createdAt: 'asc' } }),
      companiesOf(accountId),
    ]);
    const people = await platformPrisma.user.findMany({
      where: { id: { in: rows.map((r) => r.userId) } },
      select: { id: true, fullName: true, email: true, isActive: true, lastLoginAt: true, totpEnabledAt: true, smsTwoFactorEnabledAt: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    const appsByOrg = await enabledAppsByCompany(accountId, orgs.map((org) => org.id));
    const review = await branchReview(accountId, orgs.map(o => o.id), rows.map(r => r.userId));
    const members = [];
    for (const r of rows) {
      const p = byId.get(r.userId);
      members.push({
        userId: r.userId,
        name: p?.fullName || null,
        email: p?.email || null,
        canSignIn: p?.isActive ?? false,
        lastSignInAt: p?.lastLoginAt || null,
        accountRole: r.role,
        status: r.status,
        /* W-7.1: whether they sign in with a second step (app or SMS code) — the security centre's first question about privileged people. */
        authenticator: Boolean(p?.totpEnabledAt || p?.smsTwoFactorEnabledAt),
        companies: await footprint(accountId, r.userId, orgs, appsByOrg, review),
      });
    }
    return { companies: orgs.map((o) => ({ orgId: o.id, name: o.name })), members };
  });
}

/**
 * GET /account/members/:userId/access — the spec's "member access detail":
 * account role, and per company: roles with who gave them and when, the apps
 * they open, branches, and which of their permissions are sensitive.
 */
export async function memberAccess(accountId: string, userId: string) {
  return outsideTenant('account members: one person’s access', async () => {
    const m = await platformPrisma.accountMembership.findUnique({ where: { accountId_userId: { accountId, userId } } });
    if (!m) throw new AccountMembershipError(404, 'This person does not belong to this account.', 'NOT_A_MEMBER');
    const user = await platformPrisma.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true, lastLoginAt: true, totpEnabledAt: true, smsTwoFactorEnabledAt: true } });
    const orgs = await companiesOf(accountId);
    const memberOf = new Set((await platformPrisma.userOrgMembership.findMany({ where: { accountId, userId }, select: { orgId: true } })).map((x) => x.orgId));
    // Explicit setup responsibilities can outlast company access. Read only
    // step keys for this account member, never the saved issue or ticket.
    const assigned = await platformPrisma.companySetupWork.findMany({
      where: { accountId, ownerId: userId, org: { accountId, archivedAt: null } },
      select: { orgId: true, step: true },
    });
    const byCompany = new Map<string, Set<string>>();
    for (const row of assigned) {
      const steps = byCompany.get(row.orgId) ?? new Set<string>();
      steps.add(row.step);
      byCompany.set(row.orgId, steps);
    }
    const appsByOrg = await enabledAppsByCompany(accountId, [...new Set([...memberOf, ...byCompany.keys()])]);
    const review = await branchReview(accountId, [...memberOf], [userId]);
    const handover = await memberHandover(accountId, userId, orgs.filter(o => memberOf.has(o.id)));
    for (const o of orgs) {
      const steps = byCompany.get(o.id);
      if (!steps) continue;
      const count = setupStepKeys(appsByOrg.get(o.id) || []).filter(key => steps.has(key)).length;
      if (count) handover.push({ key: 'setup:' + o.id, screen: 'home', orgId: o.id,
        text: many(count, 'setup step is', 'setup steps are') + ' assigned to this person in ' + o.name + '. Review who should take over.' });
    }
    const companies = [];
    for (const o of orgs) {
      if (!memberOf.has(o.id)) continue;
      companies.push(
        await runInTenant(o.id, async () => {
          const access = await resolveAccess(accountId, o.id, userId);
          const direct = await platformPrisma.userRoleAssignment.findMany({ where: { accountId, orgId: o.id, userId }, select: { roleId: true, branchId: true, createdAt: true, createdByUserId: true } });
          const profiles = await platformPrisma.userRoleProfile.findMany({ where: { accountId, orgId: o.id, userId }, select: { profile: { select: { name: true } }, createdAt: true } });
          const roles = access.roleIds.length ? await platformPrisma.role.findMany({ where: { id: { in: access.roleIds } }, select: { id: true, name: true, roleType: true } }) : [];
          const branchIds = (await platformPrisma.userBranchMembership.findMany({ where: { accountId, orgId: o.id, userId }, select: { branchId: true } })).map((b) => b.branchId);
          const branches = await platformPrisma.branch.findMany({ where: { accountId, orgId: o.id, id: { in: branchIds } }, select: { branchName: true } });
          const granters = await platformPrisma.user.findMany({ where: { id: { in: direct.map((d) => d.createdByUserId).filter(Boolean) as string[] } }, select: { id: true, fullName: true } });
          const who = new Map(granters.map((g) => [g.id, g.fullName]));
          const enabled = appsByOrg.get(o.id) || [];
          const apps = appsOfPermissions(access.permissions, access.isAdmin).filter(app => enabled.includes(app));
          return {
            orgId: o.id,
            name: o.name,
            isAdmin: access.isAdmin,
            apps, branchIssue: await review(o.id, userId, access.isAdmin, apps),
            /* The same permissions as sentences, app by app (services/accessWords.ts). */
            words: accessInWords(access.permissions, access.isAdmin).filter(({ app }) => app === 'all' || app === 'company' || enabled.includes(app)),
            branches: branches.map((b) => b.branchName).filter(Boolean),
            roles: roles.map((r) => {
              const d = direct.find((x) => x.roleId === r.id);
              return {
                name: r.name,
                admin: r.roleType === 'ADMIN',
                /* Why it is held: given directly (by whom, when), or through a role profile. */
                via: d ? 'direct' : 'profile',
                grantedBy: d?.createdByUserId ? who.get(d.createdByUserId) || null : null,
                grantedAt: d?.createdAt || null,
                branchOnly: Boolean(d?.branchId),
              };
            }),
            profiles: profiles.map((p) => ({ name: p.profile?.name, since: p.createdAt })),
            sensitive: [...access.permissions].filter((k) => SENSITIVE.test(k)).sort(),
            permissionCount: access.permissions.size,
          };
        })
      );
    }
    return {
      userId,
      name: user?.fullName || null,
      email: user?.email || null,
      lastSignInAt: user?.lastLoginAt || null,
      authenticator: Boolean(user?.totpEnabledAt || user?.smsTwoFactorEnabledAt),
      accountRole: m.role,
      status: m.status,
      memberSince: m.createdAt,
      companies,
      handover,
    };
  });
}

/**
 * What would be left without anybody if this person went: read before somebody is marked as left,
 * suspended or removed. Each line is one thing they alone hold or started, with the screen where it
 * is put right. Nothing here stops the leaving; it says what to do first. An empty list means there
 * is nothing to hand over.
 */
export type HandoverItem = { key: string; text: string; screen: string; orgId: string | null };
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

async function memberHandover(accountId: string, userId: string, orgs: Array<{ id: string; name: string }>): Promise<HandoverItem[]> {
  const items: HandoverItem[] = [];
  const owners = await platformPrisma.accountMembership.findMany({ where: { accountId, role: 'OWNER', status: 'ACTIVE' }, select: { userId: true } });
  if (owners.length === 1 && owners[0].userId === userId) {
    items.push({ key: 'sole-owner', text: 'The only owner of this account. Make somebody else an owner first, or nobody can change the plan or the owners.', screen: 'members', orgId: null });
  }
  const invites = await platformPrisma.accountInvitation.count({ where: { accountId, invitedByUserId: userId, status: 'PENDING', expiresAt: { gt: new Date() } } });
  if (invites) items.push({ key: 'invitations', text: `${many(invites, 'invitation they sent is', 'invitations they sent are')} still waiting. Whoever looks after access should follow them up.`, screen: 'invitations', orgId: null });
  for (const o of orgs) {
    await runInTenant(o.id, async () => {
      const admins = await availableAdmins(platformPrisma, accountId, o.id);
      if (admins.has(userId) && admins.size === 1) {
        items.push({ key: `sole-admin:${o.id}`, text: `The only administrator of ${o.name}. Give somebody else the administrator role there first.`, screen: 'users', orgId: o.id });
      }
      const keys = await platformPrisma.credential.count({ where: { accountId, orgId: o.id, createdByUserId: userId, status: 'ACTIVE', kind: { in: ['API_KEY', 'SCIM', 'AGENT'] }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
      if (keys) items.push({ key: `keys:${o.id}`, text: `${many(keys, 'key they created is', 'keys they created are')} still in use in ${o.name}. Check who looks after ${keys === 1 ? 'it' : 'them'} now.`, screen: 'credentials', orgId: o.id });
      /* Automations that name this person as the one to tell (services/people/engagement/automations.ts: `PERSON:<userId>`). */
      const settings = await peoplePrisma.engagementSettings.findUnique({ where: { orgId: o.id }, select: { automations: true } }).catch(() => null);
      const named = Object.values((settings?.automations as Record<string, { on?: boolean; to?: string[] }> | null) || {}).filter((a) => a?.on !== false && Array.isArray(a?.to) && a.to.includes(`PERSON:${userId}`)).length;
      if (named) items.push({ key: `automations:${o.id}`, text: `${many(named, 'automation tells', 'automations tell')} this person in ${o.name}. Choose somebody else, or ${named === 1 ? 'it goes' : 'they go'} to the owner.`, screen: 'automations', orgId: o.id });
    });
  }
  return items;
}

/** The caller may manage people in the account; an owner is touched only by an owner; nobody acts on themself. */
async function guard(req: Request, targetUserId: string, action: string) {
  const accountId = String(req.tenant?.accountId || '');
  const actorUserId = String(req.auth?.userId || '');
  const refuse = async (status: number, message: string, code: string) => {
    await recordAccountEvent({ accountId, actorUserId, action, targetType: 'AccountMembership', targetId: targetUserId, result: 'DENIED', message, metadata: { code } });
    throw new AccountMembershipError(status, message, code);
  };
  const actorRole = await accountRoleOf(accountId, actorUserId);
  if (!actorRole || !ACCOUNT_ADMINS.includes(actorRole)) await refuse(403, 'Only an owner or administrator of this account can do this.', 'ACCOUNT_ROLE_REQUIRED');
  if (targetUserId === actorUserId) await refuse(409, 'You cannot do this to yourself. Ask another owner or administrator.', 'SELF');
  const target = await outsideTenant('account members: the person', () => platformPrisma.accountMembership.findUnique({ where: { accountId_userId: { accountId, userId: targetUserId } } }));
  if (!target) await refuse(404, 'This person does not belong to this account.', 'NOT_A_MEMBER');
  if (target!.role === 'OWNER' && actorRole !== 'OWNER') await refuse(403, 'Only an owner of this account can do this to an owner.', 'ACCOUNT_OWNER_ONLY');
  return { accountId, actorUserId, target: target! };
}

/** Suspend or reinstate a person in the whole account. A suspended owner cannot be the last owner standing. */
export async function setMemberStatus(req: Request, targetUserId: string, status: 'ACTIVE' | 'SUSPENDED') {
  const action = status === 'SUSPENDED' ? 'MEMBER_SUSPENDED' : 'MEMBER_REINSTATED';
  const { accountId, actorUserId } = await guard(req, targetUserId, action);
  const event = { accountId, actorUserId, action, targetType: 'AccountMembership', targetId: targetUserId };
  try {
    const changed = await outsideTenant('account members: suspend or reinstate', () =>
      platformPrisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "AccountMembership" WHERE "accountId" = ${accountId}
          AND ("role" = 'OWNER' OR "userId" IN (${actorUserId}, ${targetUserId})) ORDER BY "id" FOR UPDATE`;
        const get = (userId: string) => tx.accountMembership.findUnique({ where: { accountId_userId: { accountId, userId } } });
        const actor = await get(actorUserId);
        const target = await get(targetUserId);
        if (actor?.status !== 'ACTIVE' || (actor.role !== 'OWNER' && actor.role !== 'ADMIN'))
          throw new AccountMembershipError(403, 'Ask an active owner or administrator to change access.', 'ACCOUNT_ROLE_REQUIRED');
        if (!target) throw new AccountMembershipError(404, 'This person no longer belongs to the account.', 'NOT_A_MEMBER');
        if (target.role === 'OWNER' && actor.role !== 'OWNER') throw new AccountMembershipError(403, 'Only an owner can change another owner’s access.', 'ACCOUNT_OWNER_ONLY');
        if (target.status === status) return false;
        if (status === 'SUSPENDED') {
          if (target.role === 'OWNER') await requireAnotherOwner(tx, accountId, targetUserId);
          await guardAdminDeparture(tx, targetUserId, accountId);
        }
        await tx.accountMembership.update({ where: { id: target.id }, data: { status } });
        await recordAccountEvent({ ...event, message: status === 'SUSPENDED' ? 'Suspended in the account' : 'Reinstated in the account' }, tx);
        return true;
      })
    );
    if (changed) clearAccessCache();
    return { changed, status };
  } catch (e) {
    const error = e instanceof LastAdminError
      ? new AccountMembershipError(409, 'This would leave a company without an active administrator. Give someone else the administrator role there first.', 'LAST_COMPANY_ADMIN')
      : e;
    if (error instanceof AccountMembershipError) await recordAccountEvent({ ...event, result: 'DENIED', message: error.message, metadata: { code: error.code } });
    throw error;
  }
}

/**
 * W-7.1: sign a member out everywhere (every session, every device). For a
 * lost laptop or a person leaving; their access is unchanged and they can sign
 * in again — suspend them for that. Owners only by owners; not oneself (use
 * "sign out everywhere" in your own security page).
 */
export async function signOutMember(req: Request, targetUserId: string) {
  const { accountId, actorUserId } = await guard(req, targetUserId, 'MEMBER_SIGNED_OUT');
  const result = await revokeAllSessions(targetUserId, 'ADMIN_REVOKED_ALL');
  clearAccessCache();
  await recordAccountEvent({ accountId, actorUserId, action: 'MEMBER_SIGNED_OUT', targetType: 'AccountMembership', targetId: targetUserId, message: `Signed out of ${result.count} session${result.count === 1 ? '' : 's'}` });
  return { revoked: result.count };
}
