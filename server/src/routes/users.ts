import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcrypt';
import { prisma } from '../utils/prisma.js';
import { userLimitReason } from '../services/entitlements.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { sendTemplate } from '../services/mailer.js';
import { resolveAccess } from '../services/access.js';

export const usersRouter = Router();
usersRouter.use(requireAuth, requireTenantContext);

const updateUserSchema = z
  .object({
    email: z.string().email().optional(),
    fullName: z.string().min(1).max(120).optional(),
    mobile: z.string().max(30).optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

const setPrimaryRoleSchema = z.object({
  roleId: z.string().min(1).optional().nullable(),
});

async function canDelegateRole(accountId: string, orgId: string, managerId: string, roleId: string, branchId: string) {
  const manager = await resolveAccess(accountId, orgId, managerId, branchId);
  if (!manager.permissions.has('SETTINGS::Users::EDIT')) return false;
  const grants = await prisma.rolePermission.findMany({ where: { roleId, allowed: true }, select: { permission: { select: { module: true, subModule: true, action: true } } } });
  return grants.every((grant) => manager.permissions.has(`${grant.permission.module}::${grant.permission.subModule || ''}::${grant.permission.action}`));
}

const changePasswordSchema = z.object({
  password: z.string().min(8).max(200),
});

usersRouter.get('/orgs/:orgId/users', requirePermission('SETTINGS', PermissionAction.VIEW, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const memberships = await prisma.userOrgMembership.findMany({
    where: { accountId, orgId },
    include: {
      user: { select: { id: true, email: true, fullName: true, phone: true, isActive: true } },
    },
    orderBy: [{ createdAt: 'asc' }],
  });

  const userIds = memberships.map((m) => m.userId);
  const assignments = userIds.length
    ? await prisma.userRoleAssignment.findMany({
        where: { accountId, orgId, userId: { in: userIds }, OR: [{ branchId: null }, { branchId: req.tenant!.branchId }] },
        select: { userId: true, roleId: true, branchId: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }],
      })
    : [];

  const roleIdByUserId = new Map<string, string>();
  for (const a of [...assignments].sort((a, b) => Number(Boolean(b.branchId)) - Number(Boolean(a.branchId)))) {
    if (!roleIdByUserId.has(a.userId)) roleIdByUserId.set(a.userId, a.roleId);
  }

  const users = memberships.map((m) => ({
    id: m.user.id,
    email: m.user.email,
    fullName: m.user.fullName,
    mobile: m.user.phone,
    // legacy compatibility for older UI code
    name: m.user.fullName,
    isActive: m.user.isActive,
    roleId: roleIdByUserId.get(m.user.id) || null,
  }));

  res.json({ users });
});

usersRouter.patch('/orgs/:orgId/users/:userId', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  const createdByUserId = req.auth!.userId;

  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = updateUserSchema.parse(req.body);

  // Ensure target user is a member of this org.
  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in org' });

  // Same global-uniqueness rule as user creation: login resolves by email
  // across every account, so an email may not be moved onto a taken address.
  if ('email' in body && body.email) {
    const nextEmail = body.email.toLowerCase();
    const clash = await prisma.user.findFirst({
      where: { email: nextEmail, NOT: { id: userId } },
      select: { id: true },
    });
    if (clash) return res.status(409).json({ error: 'That email address is already registered' });
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...('email' in body ? { email: body.email!.toLowerCase() } : {}),
      ...('fullName' in body ? { fullName: body.fullName! } : {}),
      ...('mobile' in body ? { phone: body.mobile?.trim() || null } : {}),
      ...('isActive' in body ? { isActive: Boolean(body.isActive) } : {}),
    },
    select: { id: true, email: true, fullName: true, isActive: true },
  });

  await prisma.auditLog.create({
    data: {
      accountId,
      orgId: req.tenant!.orgId,
      branchId: req.tenant!.branchId,
      entity: 'User',
      entityId: updated.id,
      action: 'EDIT',
      message: `User updated: ${updated.email}`,
      createdByUserId,
    },
  });

  res.json({ user: updated });
});

// Replace the user's org-wide (branchId null) role assignment.
/* ------------------------------------------------- a person's companies */

/**
 * Which companies one person can work in, seen and set in one place.
 *
 * Access was granted a company at a time: switch to that company, invite the
 * same email again, pick a role. It worked, and it made the answer to "what can
 * this person see?" a thing you could only find by visiting every company and
 * looking. For a CA firm assigning ten clients to an intern that is ten trips
 * and no way to check the result.
 *
 * Scoped to the caller's own account throughout. A membership is a key to a
 * company's books, and the one thing this must never do is hand out a key to a
 * company the caller does not own.
 */
usersRouter.get('/users/:userId/companies', requirePermission('SETTINGS', PermissionAction.VIEW, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const userId = String(req.params.userId);

  const target = await prisma.user.findFirst({ where: { id: userId, accountId }, select: { id: true } });
  if (!target) return res.status(404).json({ error: 'User not found' });

  const [orgs, memberships, assignments] = await Promise.all([
    prisma.org.findMany({ where: { accountId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.userOrgMembership.findMany({ where: { accountId, userId }, select: { orgId: true } }),
    prisma.userRoleAssignment.findMany({
      where: { accountId, userId, branchId: null },
      select: { orgId: true, roleId: true, role: { select: { id: true, name: true } } },
    }),
  ]);

  const member = new Set(memberships.map((m) => m.orgId));
  const roleByOrg = new Map(assignments.map((a) => [a.orgId, a.role]));

  res.json({
    companies: orgs.map((o) => ({
      orgId: o.id,
      name: o.name,
      hasAccess: member.has(o.id),
      role: roleByOrg.get(o.id) || null,
    })),
  });
});

const companyAccessSchema = z.object({
  /** The complete set. A company left out is access taken away. */
  orgIds: z.array(z.string().min(1)).max(500),
});

usersRouter.put('/users/:userId/companies', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const userId = String(req.params.userId);
  const body = companyAccessSchema.parse(req.body);

  const target = await prisma.user.findFirst({ where: { id: userId, accountId }, select: { id: true } });
  if (!target) return res.status(404).json({ error: 'User not found' });

  // Only companies in this account, and only ones that exist. Anything else in
  // the request is dropped rather than trusted.
  const owned = await prisma.org.findMany({ where: { accountId, id: { in: body.orgIds } }, select: { id: true } });
  const wanted = new Set(owned.map((o) => o.id));

  const current = await prisma.userOrgMembership.findMany({ where: { accountId, userId }, select: { orgId: true } });
  const have = new Set(current.map((m) => m.orgId));

  const toAdd = [...wanted].filter((id) => !have.has(id));
  const toRemove = [...have].filter((id) => !wanted.has(id));

  /*
   * Removing access removes the role with it.
   *
   * A role assignment left behind on a company the person can no longer open is
   * a permission waiting to come back the moment anybody re-adds them, silently
   * and at whatever level they had before.
   */
  await prisma.$transaction([
    ...(toRemove.length
      ? [
          prisma.userRoleAssignment.deleteMany({ where: { accountId, userId, orgId: { in: toRemove } } }),
          prisma.userOrgMembership.deleteMany({ where: { accountId, userId, orgId: { in: toRemove } } }),
        ]
      : []),
    ...toAdd.map((orgId) =>
      prisma.userOrgMembership.create({ data: { accountId, orgId, userId } })
    ),
  ]);

  res.json({ ok: true, added: toAdd.length, removed: toRemove.length });
});

usersRouter.put('/orgs/:orgId/users/:userId/role', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  const createdByUserId = req.auth!.userId;

  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = setPrimaryRoleSchema.parse(req.body);
  const owner = await prisma.org.findFirst({ where: { accountId, id: orgId }, select: { createdByUserId: true } });
  if (owner?.createdByUserId !== createdByUserId) return res.status(403).json({ error: 'Org-wide roles can only be assigned by the company owner' });
  if (owner?.createdByUserId === userId) return res.status(403).json({ error: 'The company owner’s role cannot be changed here' });
  if (body.roleId) {
    const candidate = await prisma.role.findFirst({ where: { id: body.roleId, accountId, orgId, branchId: null }, select: { id: true } });
    if (!candidate || !(await canDelegateRole(accountId, orgId, createdByUserId, candidate.id, req.tenant!.branchId))) return res.status(403).json({ error: 'Cannot assign this role' });
  }

  // org membership required
  await prisma.userOrgMembership.upsert({
    where: { accountId_orgId_userId: { accountId, orgId, userId } },
    update: {},
    create: { accountId, orgId, userId },
  });

  // Clear org-wide roles
  await prisma.userRoleAssignment.deleteMany({ where: { accountId, orgId, userId, branchId: null } });

  if (body.roleId) {
    const role = await prisma.role.findFirst({ where: { id: body.roleId, accountId, orgId } });
    if (!role) return res.status(404).json({ error: 'Role not found' });

    await prisma.userRoleAssignment.create({
      data: {
        accountId,
        orgId,
        branchId: null,
        userId,
        roleId: role.id,
        createdByUserId,
      },
    });
  }

  res.json({ ok: true });
});

usersRouter.post('/orgs/:orgId/users/:userId/password', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  const createdByUserId = req.auth!.userId;

  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = changePasswordSchema.parse(req.body);

  // Ensure target user is a member of this org.
  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in org' });

  const rounds = Number(process.env.BCRYPT_ROUNDS || 12);
  const passwordHash = await bcrypt.hash(body.password, rounds);

  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash },
    select: { id: true },
  });

  await prisma.auditLog.create({
    data: {
      accountId,
      orgId: req.tenant!.orgId,
      branchId: req.tenant!.branchId,
      entity: 'User',
      entityId: userId,
      action: 'PASSWORD',
      message: `Password changed for user: ${userId}`,
      createdByUserId,
    },
  });

  res.json({ ok: true });
});

const createUserSchema = z.object({
  email: z.string().email(),
  username: z.string().max(80).optional().nullable(),
  fullName: z.string().min(1).max(120),
  mobile: z.string().max(30).optional().nullable(),
  password: z.string().min(8).max(200),
  // allow initial memberships
  orgIds: z.array(z.string()).default([]),
  branchIdsByOrg: z.record(z.array(z.string())).default({}),
});

usersRouter.post('/users', requirePermission('SETTINGS', PermissionAction.CREATE, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const createdByUserId = req.auth!.userId;

  const body = createUserSchema.parse(req.body);
  const email = body.email.toLowerCase();

  /*
   * The plan's seat allowance. Checked before anything is written, and before
   * the invitation branch below, so an account at its limit is told so rather
   * than being allowed to add a person and discover it later.
   *
   * An account with no entitlement row is on the default plan, which is
   * unlimited, so this refuses nobody until a plan is deliberately assigned.
   */
  const seatsFull = await userLimitReason(accountId);
  if (seatsFull) return res.status(403).json({ error: seatsFull, code: 'USER_LIMIT' });

  /*
   * An email is one person, everywhere.
   *
   * A person already registered is INVITED into this company rather than
   * refused: the accountant a client brings in, or a colleague who already has
   * a login from another business, should not need a second identity with the
   * same address. Their existing login is given a membership here.
   *
   * This used to answer 409 for an email registered under another account, so
   * the only person who could ever be added to a company was somebody who had
   * never used the product before.
   *
   * The reply deliberately does NOT echo the existing user's details when they
   * come from elsewhere. Confirming that an address is registered is a small
   * leak, and returning the name attached to it is a larger one.
   */
  const existing = await prisma.user.findFirst({
    where: { email },
    select: { id: true, email: true, fullName: true, accountId: true, isActive: true },
  });

  let invited: { id: string; email: string; fullName: string | null; accountId: string } | null = null;
  if (existing) {
    if (!existing.isActive) {
      return res.status(409).json({ error: 'That email address belongs to a deactivated user.' });
    }
    const already = await prisma.userOrgMembership.findFirst({
      where: { orgId: req.tenant!.orgId, userId: existing.id },
      select: { id: true },
    });
    if (already) {
      return res.status(409).json({ error: 'That person already has access to this company.' });
    }
    invited = {
      id: existing.id,
      email: existing.email,
      fullName: existing.accountId === accountId ? existing.fullName : null,
      accountId: existing.accountId,
    };
  }

  if (!invited && body.username) {
    const usernameTaken = await prisma.user.findFirst({
      where: { username: body.username.trim() },
      select: { id: true },
    });
    if (usernameTaken) return res.status(409).json({ error: 'That username is already taken' });
  }

  /*
   * An invited person keeps the login they already have. Setting a password for
   * somebody else's existing identity would be an account takeover dressed as
   * an invitation.
   */
  const user =
    invited ??
    (await prisma.user.create({
      data: {
        accountId,
        email,
        username: body.username ? body.username.trim() : null,
        fullName: body.fullName,
        phone: body.mobile?.trim() || null,
        passwordHash: await bcrypt.hash(body.password, Number(process.env.BCRYPT_ROUNDS || 12)),
      },
      select: { id: true, email: true, fullName: true, accountId: true },
    }));

  // memberships
  const orgIds = body.orgIds.length ? Array.from(new Set(body.orgIds)) : [req.tenant!.orgId];

  // C-8: body-supplied org/branch ids must belong to the caller's account —
  // otherwise this is an unvalidated cross-account foreign key.
  const ownedOrgs = await prisma.org.findMany({ where: { accountId, id: { in: orgIds } }, select: { id: true } });
  const ownedOrgIds = new Set(ownedOrgs.map((o) => o.id));
  for (const orgId of orgIds) {
    if (!ownedOrgIds.has(orgId)) {
      return res.status(400).json({ error: `Org ${orgId} does not belong to this account` });
    }
    const requestedBranches = Array.from(new Set(body.branchIdsByOrg[orgId] || []));
    if (requestedBranches.length) {
      const ownedBranches = await prisma.branch.findMany({
        where: { accountId, orgId, id: { in: requestedBranches } },
        select: { id: true },
      });
      if (ownedBranches.length !== requestedBranches.length) {
        return res.status(400).json({ error: `One or more branches do not belong to org ${orgId}` });
      }
    }
  }

  for (const orgId of orgIds) {
    await prisma.userOrgMembership.upsert({
      where: { accountId_orgId_userId: { accountId, orgId, userId: user.id } },
      update: {},
      create: { accountId, orgId, userId: user.id },
    });

    let branchIds = body.branchIdsByOrg[orgId] || [];
    if (!branchIds.length && orgId === req.tenant!.orgId) branchIds = [req.tenant!.branchId];
    branchIds = Array.from(new Set(branchIds));

    for (const branchId of branchIds) {
      await prisma.userBranchMembership.upsert({
        where: { accountId_orgId_branchId_userId: { accountId, orgId, branchId, userId: user.id } },
        update: {},
        create: { accountId, orgId, branchId, userId: user.id },
      });
    }
  }

  await prisma.auditLog.create({
    data: {
      accountId,
      orgId: req.tenant!.orgId,
      branchId: req.tenant!.branchId,
      entity: 'User',
      entityId: user.id,
      action: 'CREATE',
      message: `User created: ${user.email}`,
      createdByUserId,
    },
  });

  const [inviter, org] = await Promise.all([
    prisma.user.findUnique({ where: { id: createdByUserId }, select: { fullName: true } }),
    prisma.org.findUnique({ where: { id: req.tenant!.orgId }, select: { name: true } }),
  ]);

  await sendTemplate({
    templateKey: 'auth.user_invited',
    to: user.email,
    toName: user.fullName ?? undefined,
    accountId,
    orgId: req.tenant!.orgId,
    transactional: true,
    relatedType: 'User',
    relatedId: user.id,
    data: {
      userName: user.fullName,
      email: user.email,
      orgName: org?.name || '',
      inviterName: inviter?.fullName || 'An administrator',
    },
  });

  res.status(201).json({ user });
});

usersRouter.delete('/orgs/:orgId/users/:userId', requirePermission('SETTINGS', PermissionAction.DELETE, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  const createdByUserId = req.auth!.userId;

  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  // Remove user from this org (do not delete the global user record)
  await prisma.userRoleAssignment.deleteMany({ where: { accountId, orgId, userId } });
  await prisma.userWarehouseAccess.deleteMany({ where: { accountId, orgId, userId } });
  await prisma.userBranchMembership.deleteMany({ where: { accountId, orgId, userId } });
  await prisma.userOrgMembership.deleteMany({ where: { accountId, orgId, userId } });

  await prisma.auditLog.create({
    data: {
      accountId,
      orgId: req.tenant!.orgId,
      branchId: req.tenant!.branchId,
      entity: 'User',
      entityId: userId,
      action: 'REMOVE',
      message: `User removed from org: ${userId}`,
      createdByUserId,
    },
  });

  res.json({ ok: true });
});

const assignBranchesSchema = z.object({
  branchIds: z.array(z.string()).min(1),
});

usersRouter.get('/orgs/:orgId/users/:userId/branches', requirePermission('SETTINGS', PermissionAction.VIEW, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  // Ensure target user is a member of this org.
  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in org' });

  const rows = await prisma.userBranchMembership.findMany({
    where: { accountId, orgId, userId },
    select: { branchId: true },
    orderBy: [{ createdAt: 'asc' }],
  });

  res.json({ branchIds: rows.map((r) => r.branchId) });
});

usersRouter.post('/orgs/:orgId/users/:userId/branches', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = assignBranchesSchema.parse(req.body);
  const branchIds = Array.from(new Set(body.branchIds));
  const valid = await prisma.branch.count({ where: { accountId, orgId, id: { in: branchIds } } });
  if (valid !== branchIds.length) return res.status(400).json({ error: 'Invalid branch' });
  const owner = await prisma.org.findFirst({ where: { accountId, id: orgId }, select: { createdByUserId: true } });
  if (owner?.createdByUserId === userId) return res.status(403).json({ error: 'The company owner’s branches cannot be changed here' });
  const existingBranches = await prisma.userBranchMembership.findMany({ where: { accountId, orgId, userId }, select: { branchId: true } });
  for (const branchId of new Set([...branchIds, ...existingBranches.map((row) => row.branchId)])) {
    const manager = await resolveAccess(accountId, orgId, req.auth!.userId, branchId);
    if (!manager.permissions.has('SETTINGS::Users::EDIT')) return res.status(403).json({ error: 'Cannot assign users in this branch' });
  }

  // ensure org membership exists
  await prisma.userOrgMembership.upsert({
    where: { accountId_orgId_userId: { accountId, orgId, userId } },
    update: {},
    create: { accountId, orgId, userId },
  });

  // replace branch membership for this org
  await prisma.userBranchMembership.deleteMany({ where: { accountId, orgId, userId } });
  for (const branchId of branchIds) {
    await prisma.userBranchMembership.create({ data: { accountId, orgId, branchId, userId } });
  }

  res.json({ ok: true });
});

const userScopeSchema = z.object({
  branches: z.array(z.object({ branchId: z.string().min(1), roleId: z.string().min(1) })).min(1),
  warehouseIds: z.array(z.string()).default([]),
  warehouseRoles: z.array(z.object({ warehouseId: z.string().min(1), roleId: z.string().min(1) })).default([]),
});

usersRouter.get('/orgs/:orgId/users/:userId/access', requirePermission('SETTINGS', PermissionAction.VIEW, 'Users'), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const userId = String(req.params.userId);
  if (String(req.params.orgId) !== orgId) return res.status(403).json({ error: 'orgId mismatch' });
  const membership = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!membership) return res.status(404).json({ error: 'User not found in company' });
  const [branches, assignments, warehouses, warehouseRoles] = await Promise.all([
    prisma.userBranchMembership.findMany({ where: { accountId, orgId, userId }, select: { branchId: true } }),
    prisma.userRoleAssignment.findMany({ where: { accountId, orgId, userId }, select: { branchId: true, roleId: true } }),
    prisma.userWarehouseAccess.findMany({ where: { accountId, orgId, userId }, select: { warehouseId: true } }),
    prisma.userWarehouseRoleAssignment.findMany({ where: { accountId, orgId, userId }, select: { warehouseId: true, roleId: true } }),
  ]);
  res.json({ branchIds: branches.map((row) => row.branchId), roles: assignments, warehouseIds: warehouses.map((row) => row.warehouseId), warehouseRoles });
});

usersRouter.put('/orgs/:orgId/users/:userId/access', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const userId = String(req.params.userId);
  if (String(req.params.orgId) !== orgId) return res.status(403).json({ error: 'orgId mismatch' });
  const body = userScopeSchema.parse(req.body);
  const branchIds = body.branches.map((row) => row.branchId);
  if (new Set(branchIds).size !== branchIds.length) return res.status(400).json({ error: 'Each branch may have one role' });
  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in company' });
  const org = await prisma.org.findFirst({ where: { accountId, id: orgId }, select: { createdByUserId: true } });
  if (org?.createdByUserId === userId) return res.status(403).json({ error: 'The company owner’s access cannot be reduced here' });
  const [validBranches, validRoles, validWarehouses, managerBranches] = await Promise.all([
    prisma.branch.findMany({ where: { accountId, orgId, id: { in: branchIds } }, select: { id: true } }),
    prisma.role.findMany({ where: { accountId, orgId, id: { in: [...body.branches.map((row) => row.roleId), ...body.warehouseRoles.map((row) => row.roleId)] } }, select: { id: true, branchId: true } }),
    prisma.warehouse.findMany({ where: { accountId, orgId, id: { in: body.warehouseIds } }, select: { id: true, branchId: true } }),
    prisma.userBranchMembership.findMany({ where: { accountId, orgId, userId: req.auth!.userId }, select: { branchId: true } }),
  ]);
  if (validBranches.length !== branchIds.length) return res.status(400).json({ error: 'Invalid branch' });
  const roleById = new Map(validRoles.map((role) => [role.id, role]));
  if (body.branches.some((row) => !roleById.has(row.roleId) || (roleById.get(row.roleId)!.branchId && roleById.get(row.roleId)!.branchId !== row.branchId))) {
    return res.status(400).json({ error: 'Role is not available for its selected branch' });
  }
  if (validWarehouses.length !== new Set(body.warehouseIds).size || validWarehouses.some((row) => !branchIds.includes(row.branchId))) {
    return res.status(400).json({ error: 'Every warehouse must belong to a selected branch' });
  }
  const warehouseById = new Map(validWarehouses.map((warehouse) => [warehouse.id, warehouse]));
  if (new Set(body.warehouseRoles.map((row) => row.warehouseId)).size !== body.warehouseRoles.length || body.warehouseRoles.some((row) => {
    const warehouse = warehouseById.get(row.warehouseId);
    const role = roleById.get(row.roleId);
    return !warehouse || !role || (role.branchId && role.branchId !== warehouse.branchId);
  })) return res.status(400).json({ error: 'Warehouse roles require an assigned warehouse and a role in its branch' });
  // Delegation cannot grant an action the manager does not hold in that branch.
  const managerBranchIds = new Set(managerBranches.map((row) => row.branchId));
  const existingTargetBranches = await prisma.userBranchMembership.findMany({ where: { accountId, orgId, userId }, select: { branchId: true } });
  for (const oldBranch of existingTargetBranches) {
    const manager = await resolveAccess(accountId, orgId, req.auth!.userId, oldBranch.branchId);
    if (!manager.permissions.has('SETTINGS::Users::EDIT')) return res.status(403).json({ error: 'Cannot remove access from another branch' });
  }
  for (const assignment of body.branches) {
    if (!managerBranchIds.has(assignment.branchId) && org?.createdByUserId !== req.auth!.userId) return res.status(403).json({ error: 'No access to assigned branch' });
    const manager = await resolveAccess(accountId, orgId, req.auth!.userId, assignment.branchId);
    if (!manager.permissions.has('SETTINGS::Users::EDIT')) return res.status(403).json({ error: 'Cannot assign users in this branch' });
    const grants = await prisma.rolePermission.findMany({ where: { roleId: assignment.roleId, allowed: true }, select: { permission: { select: { module: true, subModule: true, action: true } } } });
    if (grants.some((grant) => !manager.permissions.has(`${grant.permission.module}::${grant.permission.subModule || ''}::${grant.permission.action}`))) {
      return res.status(403).json({ error: 'Cannot assign a role with permissions you do not hold' });
    }
  }
  for (const assignment of body.warehouseRoles) {
    const warehouse = warehouseById.get(assignment.warehouseId)!;
    const manager = await resolveAccess(accountId, orgId, req.auth!.userId, warehouse.branchId, warehouse.id);
    if (!manager.permissions.has('SETTINGS::Users::EDIT')) return res.status(403).json({ error: 'Cannot assign warehouse roles here' });
    const grants = await prisma.rolePermission.findMany({ where: { roleId: assignment.roleId, allowed: true }, select: { permission: { select: { module: true, subModule: true, action: true } } } });
    if (grants.some((grant) => !manager.permissions.has(`${grant.permission.module}::${grant.permission.subModule || ''}::${grant.permission.action}`))) {
      return res.status(403).json({ error: 'Cannot assign a warehouse role with permissions you do not hold' });
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.userWarehouseRoleAssignment.deleteMany({ where: { accountId, orgId, userId } });
    await tx.userWarehouseAccess.deleteMany({ where: { accountId, orgId, userId } });
    await tx.userRoleAssignment.deleteMany({ where: { accountId, orgId, userId } });
    await tx.userBranchMembership.deleteMany({ where: { accountId, orgId, userId } });
    for (const { branchId, roleId } of body.branches) {
      await tx.userBranchMembership.create({ data: { accountId, orgId, branchId, userId } });
      await tx.userRoleAssignment.create({ data: { accountId, orgId, branchId, userId, roleId, createdByUserId: req.auth!.userId } });
    }
    for (const warehouse of validWarehouses) await tx.userWarehouseAccess.create({ data: { accountId, orgId, branchId: warehouse.branchId, warehouseId: warehouse.id, userId } });
    for (const { warehouseId, roleId } of body.warehouseRoles) await tx.userWarehouseRoleAssignment.create({ data: { accountId, orgId, branchId: warehouseById.get(warehouseId)!.branchId, warehouseId, userId, roleId, createdByUserId: req.auth!.userId } });
  });
  res.json({ ok: true });
});

const assignRoleSchema = z.object({
  roleId: z.string().min(1),
  branchId: z.string().optional().nullable(),
});

usersRouter.post('/orgs/:orgId/users/:userId/roles', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  const createdByUserId = req.auth!.userId;

  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = assignRoleSchema.parse(req.body);

  // org membership required
  await prisma.userOrgMembership.upsert({
    where: { accountId_orgId_userId: { accountId, orgId, userId } },
    update: {},
    create: { accountId, orgId, userId },
  });

  const role = await prisma.role.findFirst({ where: { id: body.roleId, accountId, orgId } });
  if (!role) return res.status(404).json({ error: 'Role not found' });

  const scopeBranchId = body.branchId ?? null;
  const owner = await prisma.org.findFirst({ where: { accountId, id: orgId }, select: { createdByUserId: true } });
  if (owner?.createdByUserId === userId) return res.status(403).json({ error: 'The company owner’s role cannot be changed here' });
  if (!scopeBranchId && owner?.createdByUserId !== createdByUserId) return res.status(403).json({ error: 'Org-wide roles can only be assigned by the company owner' });
  if (role.branchId && role.branchId !== scopeBranchId) return res.status(400).json({ error: 'Role belongs to another branch' });
  if (scopeBranchId) {
    const member = await prisma.userBranchMembership.findFirst({ where: { accountId, orgId, branchId: scopeBranchId, userId }, select: { id: true } });
    if (!member) return res.status(400).json({ error: 'User has no access to this branch' });
  }
  if (!(await canDelegateRole(accountId, orgId, createdByUserId, role.id, scopeBranchId || req.tenant!.branchId))) return res.status(403).json({ error: 'Cannot assign a role with permissions you do not hold' });

  // Enforce a single role per scope (org-wide when branchId=null, or per-branch when provided)
  await prisma.userRoleAssignment.deleteMany({ where: { accountId, orgId, userId, branchId: scopeBranchId } });

  try {
    await prisma.userRoleAssignment.create({
      data: {
        accountId,
        orgId,
        branchId: scopeBranchId,
        userId,
        roleId: role.id,
        createdByUserId,
      },
    });
  } catch (err: any) {
    // If the client sent duplicates or raced, keep endpoint idempotent.
    if (!(String(err?.name || '') === 'PrismaClientKnownRequestError' && String(err?.code || '') === 'P2002')) throw err;
  }

  res.status(201).json({ ok: true });
});

const assignWarehousesSchema = z.object({
  warehouseIds: z.array(z.string()).min(1),
});

usersRouter.post('/orgs/:orgId/users/:userId/warehouses', requirePermission('SETTINGS', PermissionAction.EDIT, 'Users'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = String(req.params.userId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const body = assignWarehousesSchema.parse(req.body);
  const warehouseIds = Array.from(new Set(body.warehouseIds));
  const warehouses = await prisma.warehouse.findMany({ where: { accountId, orgId, id: { in: warehouseIds } }, select: { id: true, branchId: true } });
  if (warehouses.length !== warehouseIds.length) return res.status(400).json({ error: 'Invalid warehouse' });
  const existingWarehouses = await prisma.userWarehouseAccess.findMany({ where: { accountId, orgId, userId }, select: { warehouse: { select: { id: true, branchId: true } } } });
  for (const warehouse of [...warehouses, ...existingWarehouses.map((row) => row.warehouse)]) {
    const [member, manager] = await Promise.all([
      prisma.userBranchMembership.findFirst({ where: { accountId, orgId, branchId: warehouse.branchId, userId }, select: { id: true } }),
      resolveAccess(accountId, orgId, req.auth!.userId, warehouse.branchId),
    ]);
    if (!member) return res.status(400).json({ error: 'User has no access to the warehouse branch' });
    if (!manager.permissions.has('SETTINGS::Users::EDIT')) return res.status(403).json({ error: 'Cannot assign this warehouse' });
  }

  // clear then assign
  await prisma.userWarehouseAccess.deleteMany({ where: { accountId, orgId, userId } });

  for (const warehouseId of warehouseIds) {
    const wh = await prisma.warehouse.findFirst({ where: { accountId, orgId, id: warehouseId } });
    if (!wh) return res.status(400).json({ error: `Invalid warehouse ${warehouseId}` });
    await prisma.userWarehouseAccess.create({
      data: {
        accountId,
        orgId,
        branchId: wh.branchId,
        warehouseId,
        userId,
      },
    });
  }

  res.json({ ok: true });
});
