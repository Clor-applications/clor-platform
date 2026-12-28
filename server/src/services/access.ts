import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { permKey } from '../constants/permissionCatalog.js';
import { RoleType } from '../constants/enums.js';
import { cachedAccess } from '../utils/accessCache.js';

/**
 * The field level an administrator holds.
 *
 * Higher than anything the catalogue declares, so a level added later does not
 * silently start stripping fields from the account owner's own requests.
 */
const ADMIN_FIELD_LEVEL = 99;

/**
 * One place that answers "what may this user do here".
 *
 * Every caller — the requirePermission middleware, /permissions/me, and the
 * write-time field filter — resolves through this, so direct role assignments
 * and role profiles can never drift apart.
 */

export type EffectiveAccess = {
  roleIds: string[];
  /** Holds at least one ADMIN-type role: field levels do not apply, and ADMIN roles may be administered. */
  isAdmin: boolean;
  /**
   * Every held role is limited to the holder's own documents, so reads are
   * filtered to rows they created. One unrestricted role lifts it; so does
   * an ADMIN role.
   */
  ownDocumentsOnly: boolean;
  /** "MODULE::Resource::ACTION" */
  permissions: Set<string>;
  /** Highest field level granted per "MODULE::Resource::ACTION". */
  levels: Map<string, number>;
};

/**
 * Which assignments count: those for one branch plus the company-wide ones,
 * only the company-wide ones (COMPANY_WIDE), or — no branch given — all.
 */
export const COMPANY_WIDE = 'company-wide' as const;
type BranchScope = string | typeof COMPANY_WIDE | undefined;
const branchWhere = (branchId: BranchScope) =>
  branchId === COMPANY_WIDE ? { branchId: null } : branchId ? { OR: [{ branchId: null }, { branchId }] } : {};

/**
 * Role ids from direct assignments plus every role inside assigned profiles.
 *
 * With a warehouse named, the roles the user holds at that one warehouse count
 * too. They add to the branch roles and only while working in that warehouse
 * of that branch; they are never read for a company-wide question.
 */
export async function resolveRoleIds(accountId: string, orgId: string, userId: string, branchId?: BranchScope, warehouseId?: string) {
  const direct = await platformPrisma.userRoleAssignment.findMany({
    where: { accountId, orgId, userId, ...branchWhere(branchId) },
    select: { roleId: true },
  });

  const profileAssignments = await platformPrisma.userRoleProfile.findMany({
    where: { accountId, orgId, userId, ...branchWhere(branchId) },
    select: { profileId: true },
  });

  let fromProfiles: Array<{ roleId: string }> = [];
  if (profileAssignments.length) {
    fromProfiles = await platformPrisma.roleProfileRole.findMany({
      where: { accountId, orgId, profileId: { in: profileAssignments.map((p) => p.profileId) } },
      select: { roleId: true },
    });
  }

  const atWarehouse =
    branchId && branchId !== COMPANY_WIDE && warehouseId
      ? await platformPrisma.userWarehouseRoleAssignment.findMany({
          where: { accountId, orgId, userId, branchId, warehouseId },
          select: { roleId: true },
        })
      : [];

  return Array.from(new Set([...direct, ...fromProfiles, ...atWarehouse].map((r) => r.roleId)));
}

/**
 * Cached per user, org, branch and warehouse for a few seconds (see
 * utils/accessCache.ts). The result is shared between requests: callers must
 * not mutate it.
 */
export function resolveAccess(
  accountId: string,
  orgId: string,
  userId: string,
  branchId?: BranchScope,
  warehouseId?: string
): Promise<EffectiveAccess> {
  return cachedAccess(`access|${accountId}|${orgId}|${userId}|${branchId || ''}|${warehouseId || ''}`, () =>
    resolveAccessUncached(accountId, orgId, userId, branchId, warehouseId)
  );
}

/**
 * What CLOR staff on a support grant hold: the company's own administrator
 * roles, company-wide (docs/workspace/SUPPORT_GRANTS.md). They hold no role of
 * their own, so without this every screen would refuse them. It is not the
 * last word: `supportGrantLimits` still keeps a read-only grant from writing,
 * keeps salary, documents and bank details shut, and keeps access changes out
 * of reach whatever the scope.
 */
export function resolveGrantAccess(accountId: string, orgId: string): Promise<EffectiveAccess> {
  return cachedAccess(`grant-access|${accountId}|${orgId}`, async () => {
    const admin = await platformPrisma.role.findMany({ where: { accountId, orgId, roleType: RoleType.ADMIN, branchId: null }, select: { id: true } });
    return accessFromRoles(admin.map((r) => r.id));
  });
}

/** The caller's own access: their roles, or the grant's when CLOR staff are on one. */
export function accessForRequest(
  req: { tenant?: { accountId: string; orgId: string; supportGrant?: unknown }; auth?: { userId: string } },
  branchId?: BranchScope,
  warehouseId?: string
): Promise<EffectiveAccess> {
  const { accountId, orgId } = req.tenant!;
  return req.tenant!.supportGrant ? resolveGrantAccess(accountId, orgId) : resolveAccess(accountId, orgId, req.auth!.userId, branchId, warehouseId);
}

/** For irreversible handovers, re-read assignments even when the short-lived access cache is warm. */
export async function resolveAccessUncached(
  accountId: string,
  orgId: string,
  userId: string,
  branchId?: BranchScope,
  warehouseId?: string
): Promise<EffectiveAccess> {
  const branchRoles = await resolveRoleIds(accountId, orgId, userId, branchId);
  const withWarehouse = warehouseId ? await resolveRoleIds(accountId, orgId, userId, branchId, warehouseId) : branchRoles;
  const warehouseOnly = withWarehouse.filter((id) => !branchRoles.includes(id));
  if (!warehouseOnly.length) return accessFromRoles(branchRoles);
  return accessFromRoles(branchRoles, warehouseOnly);
}

/*
 * What a role held only at a warehouse may add.
 *
 * The warehouse being worked in is chosen by the caller, and nothing narrows
 * journals, payments, settings or users to one warehouse. So a role given at
 * a warehouse adds only the stock-moving document families (sales, purchase,
 * inventory), never administration, and never makes its holder an
 * administrator: "Accountant at Store W" cannot reach the ledger or settings
 * through it.
 */
const WAREHOUSE_ROLE_MODULES = new Set(['SALES', 'PURCHASE', 'INVENTORY']);

async function accessFromRoles(roleIds: string[], warehouseRoleIds: string[] = []): Promise<EffectiveAccess> {
  if (warehouseRoleIds.length) {
    const base = await accessFromRoles(roleIds);
    const extra = await platformPrisma.rolePermission.findMany({
      where: { roleId: { in: warehouseRoleIds }, allowed: true, permission: { module: { in: [...WAREHOUSE_ROLE_MODULES] } } },
      select: { permLevel: true, permission: { select: { module: true, subModule: true, action: true } } },
    });
    const permissions = new Set(base.permissions);
    const levels = new Map(base.levels);
    for (const r of extra) {
      const k = permKey(r.permission.module, r.permission.subModule, r.permission.action);
      permissions.add(k);
      if (base.isAdmin) continue;
      if (r.permLevel > (levels.get(k) ?? -1)) levels.set(k, r.permLevel);
    }
    const warehouseRoles = await platformPrisma.role.findMany({ where: { id: { in: warehouseRoleIds } }, select: { ownDocumentsOnly: true } });
    /* Own-documents-only holds if every role the person holds says so. */
    const ownDocumentsOnly = !base.isAdmin && (base.roleIds.length ? base.ownDocumentsOnly : true) && warehouseRoles.every((r) => r.ownDocumentsOnly);
    return { roleIds: [...base.roleIds, ...warehouseRoleIds], isAdmin: base.isAdmin, ownDocumentsOnly, permissions, levels };
  }

  if (!roleIds.length) {
    return { roleIds, isAdmin: false, ownDocumentsOnly: false, permissions: new Set(), levels: new Map() };
  }

  const rows = await platformPrisma.rolePermission.findMany({
    where: { roleId: { in: roleIds }, allowed: true },
    select: {
      permLevel: true,
      permission: { select: { module: true, subModule: true, action: true } },
    },
  });

  /*
   * An administrator holds every field level, not level 0.
   *
   * Grants are written at level 0 — the seeder has no reason to pick anything
   * else — while the catalogue puts an invoice's status, its discount and its
   * paid amount at level 1, so a clerk may raise an invoice without settling
   * it. `filterFieldsByLevel` then dropped those three fields from EVERY
   * request, the account owner's included, and the server fell back to its
   * default: every invoice raised through the product was stored as a Draft
   * whatever the screen said, and the discount and paid amount never arrived
   * at all.
   *
   * An ADMIN role is the one that is not meant to be restricted by anything,
   * so it carries the maximum level rather than the level somebody remembered
   * to type. Restricted roles are unaffected: they keep exactly the level they
   * were granted.
   */
  const heldRoles = await platformPrisma.role.findMany({
    where: { id: { in: roleIds } },
    select: { roleType: true, ownDocumentsOnly: true },
  });
  const isAdmin = heldRoles.some((r) => r.roleType === RoleType.ADMIN);
  const ownDocumentsOnly = !isAdmin && heldRoles.length > 0 && heldRoles.every((r) => r.ownDocumentsOnly);

  const permissions = new Set<string>();
  const levels = new Map<string, number>();

  for (const r of rows) {
    const k = permKey(r.permission.module, r.permission.subModule, r.permission.action);
    permissions.add(k);
    if (isAdmin) {
      levels.set(k, ADMIN_FIELD_LEVEL);
      continue;
    }
    // Several roles may grant the same permission at different levels; the
    // highest wins, exactly as overlapping roles are additive elsewhere.
    const current = levels.get(k) ?? 0;
    if (r.permLevel > current) levels.set(k, r.permLevel);
    else if (!levels.has(k)) levels.set(k, r.permLevel);
  }

  return { roleIds, isAdmin, ownDocumentsOnly, permissions, levels };
}

/**
 * The extra `where` a document query needs for a caller limited to their own
 * documents. Spread it into every list and single-document lookup of a
 * document family; for everyone else it is empty.
 */
export function ownDocsWhere(req: { ownDocumentsOnly?: boolean; auth?: { userId: string } }) {
  return req.ownDocumentsOnly && req.auth?.userId ? { createdByUserId: req.auth.userId } : {};
}

/** The field level this user holds for a given permission. */
export function levelFor(access: EffectiveAccess, module: string, resource: string, action: string) {
  return access.levels.get(permKey(module, resource, action)) ?? -1;
}

/**
 * Strips fields the caller may not write.
 *
 * Fields declared above level 0 in the catalog require a rule granting at least
 * that level. Rather than rejecting the whole request, the field is dropped and
 * reported, which matches how ERPNext ignores out-of-level fields.
 */
export function filterFieldsByLevel<T extends Record<string, any>>(
  body: T,
  fields: Array<{ key: string; permLevel?: number }> | undefined,
  grantedLevel: number
): { value: T; stripped: string[] } {
  if (!fields?.length) return { value: body, stripped: [] };

  const stripped: string[] = [];
  const value: Record<string, any> = { ...body };

  for (const f of fields) {
    const required = Number(f.permLevel || 0);
    if (required <= 0) continue;
    if (grantedLevel >= required) continue;
    if (value[f.key] === undefined) continue;
    delete value[f.key];
    stripped.push(f.key);
  }

  return { value: value as T, stripped };
}

/** Document-level restrictions for a user, keyed by entity type. */
export async function resolveUserPermissions(accountId: string, orgId: string, userId: string) {
  const rows = await platformPrisma.userPermission.findMany({
    where: { accountId, orgId, userId },
    select: { entityType: true, entityId: true },
  });

  const byType = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!byType.has(r.entityType)) byType.set(r.entityType, new Set());
    byType.get(r.entityType)!.add(r.entityId);
  }
  return byType;
}

/**
 * True when the user may touch this document.
 *
 * A user with no restriction rows for an entity type is unrestricted on it —
 * the same default as ERPNext, where User Permissions narrow rather than grant.
 */
export function allowsEntity(byType: Map<string, Set<string>>, entityType: string, entityId?: string | null) {
  const allowed = byType.get(entityType);
  if (!allowed || allowed.size === 0) return true;
  if (!entityId) return false;
  return allowed.has(String(entityId));
}
