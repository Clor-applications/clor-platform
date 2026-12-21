import { createHash } from 'node:crypto';
import { RoleType } from '../constants/enums.js';
import { fieldsFor, PERMISSION_CATALOG, permKey } from '../constants/permissionCatalog.js';
import { appsForModule } from '../middleware/rbac.js';
import type { PlatformDb } from '../utils/platformPrisma.js';
import { assignedAccess } from './assignedAccess.js';
import { appsOf, refusalOf } from './outsideAccess.js';

type Scope = { accountId: string; orgId: string; userId: string };

// Read only the roles involved. Bind the decision to the target, scope and
// actual grants. Editing permissions need not touch the parent Role row.
export async function companyRoleSnapshot(db: PlatformDb, scope: Scope, roleId: string | null) {
  const { accountId, orgId, userId } = scope;
  const state = await assignedAccess(db, accountId, orgId, userId);
  const ids = [...new Set([
    ...state.direct.map(a => a.role.id), ...state.profiles.flatMap(p => p.profile.roles.map(r => r.roleId)),
    ...state.warehouseRoles.map(r => r.roleId), ...(roleId ? [roleId] : []),
  ])];
  const [member, roles, branches, outside, restrictions] = await Promise.all([
    db.userOrgMembership.findFirst({ where: scope, select: { id: true, user: { select: { fullName: true, isActive: true, accountId: true } } } }),
    db.role.findMany({ where: { accountId, orgId, id: { in: ids } }, orderBy: { id: 'asc' }, select: {
      id: true, name: true, branchId: true, roleType: true, ownDocumentsOnly: true,
      permissions: { where: { allowed: true }, orderBy: { permissionId: 'asc' }, select: {
        permLevel: true, permission: { select: { module: true, subModule: true, action: true } },
      } },
    } }),
    db.branch.findMany({ where: { accountId, orgId, id: { in: state.memberships.map(m => m.branchId) } },
      orderBy: { id: 'asc' }, select: { id: true, branchName: true } }),
    db.outsideAccess.findFirst({ where: scope }),
    db.userPermission.findMany({ where: scope, orderBy: { id: 'asc' }, select: { entityType: true, entityId: true } }),
  ]);
  const foreign = member && member.user.accountId !== accountId;
  const limit = foreign ? { apps: appsOf(outside), until: outside?.expiresAt, stopped: Boolean(refusalOf(outside)), updatedAt: outside?.updatedAt } : null;
  const selected = roleId ? roles.find(r => r.id === roleId) : null;
  if (!member || roles.length !== ids.length || selected?.branchId || branches.length !== state.memberships.length) return null;
  const version = createHash('sha256').update(JSON.stringify([state.version, roleId, member, roles, branches, limit, restrictions])).digest('hex');
  return { version, state, member, roles, branches, limit, selected, restrictionCount: restrictions.length };
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof companyRoleSnapshot>>>;
type Grant = Snapshot['roles'][number]['permissions'][number]['permission'];
const actionWord: Record<string, string> = { VIEW: 'View', CREATE: 'Create', EDIT: 'Edit', DELETE: 'Delete', APPROVE: 'Approve', EXPORT: 'Export' };
function label(p: Grant) {
  const area = PERMISSION_CATALOG.find(m => m.key === p.module);
  const resource = area?.resources.find(r => r.key === p.subModule);
  return (actionWord[p.action] || p.action.toLowerCase()) + ' ' + (resource?.label || p.subModule || area?.label || p.module) +
    (p.subModule ? ' · ' + (area?.label || p.module) : '');
}

export function describeCompanyRole(snapshot: Snapshot) {
  const { state, member, roles, selected, limit, branches, version, restrictionCount } = snapshot;
  const replaced = state.direct.filter(a => !a.branchId).map(a => a.role);
  const unchanged = selected ? replaced.length === 1 && replaced[0].id === selected.id : !replaced.length;
  const outsideLimit = new Set<string>();
  // Compare the union in each branch. A permission retained through a profile
  // or a direct branch role must not appear as lost. Warehouse roles add
  // separately and are never changed by this operation.
  function rights(ids: string[], companyOnly: boolean) {
    const held = roles.filter(r => ids.includes(r.id));
    const admin = held.some(r => r.roleType === RoleType.ADMIN);
    const own = !admin && held.length > 0 && held.every(r => r.ownDocumentsOnly);
    const keys = new Map<string, string>();
    for (const role of held) for (const { permission: p, permLevel } of role.permissions) {
      const backup = p.module === 'SETTINGS' && p.subModule === 'Company data' && p.action === 'EXPORT';
      if (backup && !companyOnly) continue;
      const apps = appsForModule(p.module, p.subModule);
      if (limit?.apps && apps && !apps.some(app => limit.apps!.includes(app))) {
        if (selected?.id === role.id) outsideLimit.add(label(p));
        continue;
      }
      const key = permKey(p.module, p.subModule, p.action);
      keys.set(key, label(p));
      for (const field of fieldsFor(p.module, p.subModule || '')) {
        if (field.permLevel > 0 && (admin || field.permLevel <= permLevel)) keys.set(key + '::' + field.key, label(p) + ' · ' + field.label);
      }
    }
    return { keys, admin, own };
  }
  const difference = (a: Map<string, string>, b: Map<string, string>) =>
    [...a].filter(([key]) => !b.has(key)).map(([, name]) => name).sort();
  const compare = (branchId: string | null) => {
    const retained = [
      ...state.profiles.filter(p => !p.branchId || p.branchId === branchId).flatMap(p => p.profile.roles.map(r => r.roleId)),
      ...state.direct.filter(a => a.branchId && a.branchId === branchId).map(a => a.role.id),
    ];
    const before = rights([...retained, ...replaced.map(r => r.id)], !branchId);
    const after = rights([...retained, ...(selected ? [selected.id] : [])], !branchId);
    return { gain: difference(after.keys, before.keys), lose: difference(before.keys, after.keys),
      adminBefore: before.admin, adminAfter: after.admin, ownBefore: before.own, ownAfter: after.own };
  };
  const company = compare(null);
  const groups = new Map<string, { branches: string[]; changes: typeof company }>();
  for (const branch of branches) {
    const changes = compare(branch.id);
    const key = JSON.stringify(changes);
    const group = groups.get(key) || { branches: [], changes };
    group.branches.push(branch.branchName);
    groups.set(key, group);
  }
  return {
    version, unchanged, name: member.user.fullName, active: member.user.isActive, limit,
    from: replaced.map(r => r.name), to: selected?.name || null, company, groups: [...groups.values()],
    profiles: state.profiles.map(p => p.profile.name), branchRoles: state.direct.filter(a => a.branchId).map(a => a.role.name),
    warehouseRoles: state.warehouseRoles.length, restrictionCount, excluded: [...outsideLimit].sort(),
  };
}
