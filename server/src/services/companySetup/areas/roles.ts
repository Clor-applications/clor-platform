import { platformPrisma } from '../../../utils/platformPrisma.js';
import { permKey } from '../../../constants/permissionCatalog.js';
import { ensurePermissionCatalog } from '../../permissionCatalogSeed.js';
import { counter, type AreaModule } from '../types.js';

/**
 * Company roles and what each allows. Permissions travel by their key
 * (module, sub-module, action), never by catalog id. The Owner role is left
 * out: createCompany makes it for the new owner. Branch roles are left out:
 * branches are not copied.
 */
const SKIP = new Set(['owner']);

export const rolesArea: AreaModule = {
  key: 'roles',
  label: 'Roles',
  description: 'The roles and what each one may see and do.',
  db: 'platform',
  after: [],
  tables: ['platform.Role', 'platform.RolePermission', 'platform.Permission'],
  offered: true,
  async capture(source) {
    const roles = await platformPrisma.role.findMany({
      where: { orgId: source.orgId, branchId: null },
      select: { id: true, name: true, description: true, roleType: true, ownDocumentsOnly: true, permissions: { select: { allowed: true, permLevel: true, permission: { select: { module: true, subModule: true, action: true } } } } },
      orderBy: { name: 'asc' },
    });
    return {
      roles: roles
        .filter((r) => !SKIP.has(r.name.trim().toLowerCase()))
        .map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          roleType: r.roleType,
          ownDocumentsOnly: r.ownDocumentsOnly,
          permissions: r.permissions.map((p) => ({ module: p.permission.module, subModule: p.permission.subModule, action: p.permission.action, allowed: p.allowed, permLevel: p.permLevel })),
        })),
    };
  },
  async apply(tx, target, data, idMap) {
    const c = counter();
    await ensurePermissionCatalog();
    const catalog = await tx.permission.findMany({ select: { id: true, module: true, subModule: true, action: true } });
    const byKey = new Map<string, string>(catalog.map((p: any) => [permKey(p.module, p.subModule, p.action), p.id]));
    for (const r of (data?.roles || []) as any[]) {
      if (SKIP.has(String(r.name).trim().toLowerCase())) continue;
      let role = await tx.role.findFirst({ where: { orgId: target.orgId, branchId: null, name: r.name }, select: { id: true } });
      if (role) c.reused++;
      else {
        role = await tx.role.create({
          data: { accountId: target.accountId, orgId: target.orgId, branchId: null, name: r.name, description: r.description ?? null, roleType: r.roleType, ownDocumentsOnly: Boolean(r.ownDocumentsOnly), createdByUserId: target.userId },
          select: { id: true },
        });
        c.created++;
      }
      idMap[r.id] = role!.id;
      const rows = (r.permissions || [])
        .map((p: any) => ({ permissionId: byKey.get(permKey(p.module, p.subModule ?? null, p.action)), allowed: p.allowed !== false, permLevel: Number(p.permLevel || 0) }))
        .filter((p: any) => p.permissionId);
      if (rows.length) {
        await tx.rolePermission.createMany({
          data: rows.map((p: any) => ({ accountId: target.accountId, orgId: target.orgId, roleId: role!.id, ...p })),
          skipDuplicates: true,
        });
      }
    }
    return c;
  },
};
