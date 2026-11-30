import { activeCompanyBranches, companyMemberIds } from '../services/companyDirectory.js';
import { syncCentreReference } from '../services/centreReference.js';
import { dimensionSettingsFor } from '../services/dimensionSettings.js';
import { Router } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission, requireAnyPermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { validCriteria } from '../services/dimensionRules.js';
import { resolveDimensionAllocations, DimensionAllocationError } from '../services/dimensionAllocation.js';

export const dimensionsRouter = Router();
dimensionsRouter.use(requireAuth, requireTenantContext);

const kinds = ['COST_CENTRE', 'PROFIT_CENTRE'] as const;
const kindOf = (value: unknown) => kinds.find((kind) => kind === value);
const permit = (action: typeof PermissionAction[keyof typeof PermissionAction]) => (req: any, res: any, next: any) => {
  return requirePermission('MASTERS', action, 'Cost Centers')(req, res, next);
};
const read = permit(PermissionAction.VIEW);
const create = permit(PermissionAction.CREATE);
const edit = permit(PermissionAction.EDIT);
const rulesRead = requirePermission('MASTERS', PermissionAction.VIEW, 'Centre Rules');
const rulesCreate = requirePermission('MASTERS', PermissionAction.CREATE, 'Centre Rules');
const rulesEdit = requirePermission('MASTERS', PermissionAction.EDIT, 'Centre Rules');
const settingsEdit = requirePermission('SETTINGS', PermissionAction.EDIT, 'Centre Settings');
const reportRead = requirePermission('REPORTS', PermissionAction.VIEW, 'Centre Analysis');
const entryRead = requireAnyPermission(
  ['SALES', PermissionAction.CREATE, 'Invoices'], ['SALES', PermissionAction.EDIT, 'Invoices'],
  ['SALES', PermissionAction.CREATE, 'Credit Notes'], ['PURCHASE', PermissionAction.CREATE, 'Bills'],
  ['SALES', PermissionAction.EDIT, 'Credit Notes'],
  ['SALES', PermissionAction.CREATE, 'Receipts'], ['SALES', PermissionAction.EDIT, 'Receipts'],
  ['SALES', PermissionAction.CREATE, 'Estimates'], ['SALES', PermissionAction.EDIT, 'Estimates'],
  ['SALES', PermissionAction.CREATE, 'Sales Orders'], ['SALES', PermissionAction.EDIT, 'Sales Orders'],
  ['SALES', PermissionAction.CREATE, 'Delivery Challans'], ['SALES', PermissionAction.EDIT, 'Delivery Challans'],
  ['PURCHASE', PermissionAction.EDIT, 'Bills'], ['PURCHASE', PermissionAction.CREATE, 'Debit Notes'],
  ['PURCHASE', PermissionAction.EDIT, 'Debit Notes'],
  ['PURCHASE', PermissionAction.CREATE, 'Payments'], ['PURCHASE', PermissionAction.EDIT, 'Payments'],
  ['PURCHASE', PermissionAction.CREATE, 'Purchase Orders'], ['PURCHASE', PermissionAction.EDIT, 'Purchase Orders'],
  ['EXPENSES', PermissionAction.CREATE, 'Expenses'], ['ACCOUNTING', PermissionAction.CREATE, 'Ledger'],
  ['EXPENSES', PermissionAction.EDIT, 'Expenses'],
  ['CASHBANK', PermissionAction.CREATE, 'Cash & Bank'], ['CASHBANK', PermissionAction.CREATE, 'Bank Transactions'],
  ['MASTERS', PermissionAction.VIEW, 'Cost Centers'],
);

const masterSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).nullish(),
  parentId: z.string().nullish(),
  branchId: z.string().nullish(),
  responsibleUserId: z.string().nullish(),
  isActive: z.boolean().optional(),
});
const centreRecordSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).nullish(),
  type: z.enum(['COST_CENTRE', 'PROFIT_CENTRE', 'BOTH']),
  branchIds: z.array(z.string().min(1)).nullable(),
  groupId: z.string().min(1),
});
const centreGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullish(),
  parentGroupId: z.string().nullish(),
});

function centreKinds(type: z.infer<typeof centreRecordSchema>['type']) {
  return type === 'BOTH' ? ['COST_CENTRE', 'PROFIT_CENTRE'] as const : [type];
}

function hasCentrePermission(req: any, _type: z.infer<typeof centreRecordSchema>['type'], action: string) {
  return req.permissions?.has(`MASTERS::Cost Centers::${action}`);
}

async function validateCentreBranches(s: NonNullable<ReturnType<typeof scope>>, branchIds: string[] | null) {
  if (branchIds === null) return null;
  if (!branchIds.length || new Set(branchIds).size !== branchIds.length) return 'Choose one or more distinct branches, or All branches';
  const count = (await activeCompanyBranches(s)).filter((branch) => branchIds.includes(branch.id)).length;
  return count === branchIds.length ? null : 'Choose active branches in this company';
}
const settingsSchema = z.object({
  enabled: z.boolean(),
  mandatory: z.boolean(),
  headerAllocation: z.boolean(),
  lineAllocation: z.boolean(),
  multipleAllocations: z.boolean(),
  automaticRules: z.boolean(),
  defaultDimensionId: z.string().nullish(),
});
const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  priority: z.number().int().min(1).max(10000),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  criteria: z.record(z.string(), z.union([z.string(), z.boolean()])),
  allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().positive().max(100) })).min(1),
  isActive: z.boolean().optional(),
});

function scope(req: any, res: any) {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'Company mismatch' });
    return null;
  }
  const kind = kindOf(req.params.kind);
  if (!kind) {
    res.status(400).json({ error: 'Unknown dimension type' });
    return null;
  }
  return { accountId: req.tenant!.accountId as string, orgId: req.tenant!.orgId as string, kind };
}

async function validateReferences(s: NonNullable<ReturnType<typeof scope>>, body: z.infer<typeof masterSchema>, id?: string) {
  if (body.parentId) {
    const parent = await prisma.accountingDimension.findFirst({ where: { id: body.parentId, ...s } });
    if (!parent || !parent.isActive || parent.id === id) return 'Choose an active parent in this company and dimension type';
    const seen = new Set([id]);
    let cursor = parent;
    while (cursor.parentId) {
      if (seen.has(cursor.parentId)) return 'A centre cannot be its own ancestor';
      seen.add(cursor.parentId);
      const next = await prisma.accountingDimension.findFirst({ where: { id: cursor.parentId, ...s } });
      if (!next) return 'Invalid parent centre';
      cursor = next;
    }
  }
  if (body.branchId && !(await activeCompanyBranches(s)).some((branch) => branch.id === body.branchId)) {
    return 'Choose an active branch in this company';
  }
  if (body.responsibleUserId && !(await companyMemberIds(s)).some((member) => member.userId === body.responsibleUserId)) {
    return 'Choose a user in this company';
  }
  return null;
}

dimensionsRouter.get('/orgs/:orgId/dimensions/:kind/options', entryRead, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const settings = (await dimensionSettingsFor(prisma, s.accountId, s.orgId)).find(row => row.kind === s.kind);
  const rows = settings?.enabled ? await prisma.accountingDimension.findMany({ where: { ...s, isActive: true }, orderBy: { name: 'asc' } }) : [];
  const centres = rows.filter(row => {
    const branches = row.branchIdsJson ? JSON.parse(row.branchIdsJson) : row.branchId ? [row.branchId] : null;
    return !branches || branches.includes(req.tenant!.branchId);
  });
  res.json({ centres, settings });
});

dimensionsRouter.get('/orgs/:orgId/dimensions/:kind', read, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const [centres, settings] = await Promise.all([
    prisma.accountingDimension.findMany({ where: s, orderBy: [{ name: 'asc' }] }),
    dimensionSettingsFor(prisma, s.accountId, s.orgId).then(rows => rows.find(row => row.kind === s.kind)),
  ]);
  res.json({ centres, settings: settings ?? { enabled: false, mandatory: false, headerAllocation: true, lineAllocation: true, multipleAllocations: false, automaticRules: false, defaultDimensionId: null } });
});

dimensionsRouter.get('/orgs/:orgId/dimensions/:kind/groups', read, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const groups = await prisma.centreGroup.findMany({ where: { accountId: s.accountId, orgId: s.orgId }, orderBy: { name: 'asc' } });
  res.json({ groups });
});

async function validateCentreGroupParent(s: NonNullable<ReturnType<typeof scope>>, parentGroupId: string | null | undefined, currentId?: string) {
  if (!parentGroupId) return null;
  const seen = new Set([currentId]);
  let cursor = await prisma.centreGroup.findFirst({ where: { id: parentGroupId, accountId: s.accountId, orgId: s.orgId } });
  if (!cursor) return 'Choose a group in this company';
  while (cursor) {
    if (seen.has(cursor.id)) return 'A group cannot be under itself or its descendants';
    seen.add(cursor.id);
    cursor = cursor.parentGroupId ? await prisma.centreGroup.findFirst({ where: { id: cursor.parentGroupId, accountId: s.accountId, orgId: s.orgId } }) : null;
  }
  return null;
}

dimensionsRouter.post('/orgs/:orgId/dimensions/:kind/groups', create, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = centreGroupSchema.parse(req.body);
  const error = await validateCentreGroupParent(s, body.parentGroupId);
  if (error) return res.status(400).json({ error });
  try {
    const group = await prisma.centreGroup.create({ data: { accountId: s.accountId, orgId: s.orgId, name: body.name, description: body.description || null, parentGroupId: body.parentGroupId || null } });
    res.status(201).json({ group });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A group with this name already exists in this company' });
    throw error;
  }
});

dimensionsRouter.patch('/orgs/:orgId/dimensions/:kind/groups/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.centreGroup.findFirst({ where: { id: String(req.params.id), accountId: s.accountId, orgId: s.orgId } });
  if (!current) return res.status(404).json({ error: 'Group not found' });
  const body = centreGroupSchema.parse(req.body);
  const error = await validateCentreGroupParent(s, body.parentGroupId, current.id);
  if (error) return res.status(400).json({ error });
  try {
    const group = await prisma.centreGroup.update({ where: { id: current.id }, data: { name: body.name, description: body.description || null, parentGroupId: body.parentGroupId || null } });
    res.json({ group });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A group with this name already exists in this company' });
    throw error;
  }
});

dimensionsRouter.delete('/orgs/:orgId/dimensions/:kind/groups/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.centreGroup.findFirst({ where: { id: String(req.params.id), accountId: s.accountId, orgId: s.orgId } });
  if (!current) return res.status(404).json({ error: 'Group not found' });
  if (await prisma.centreGroup.findFirst({ where: { accountId: s.accountId, orgId: s.orgId, parentGroupId: current.id }, select: { id: true } })) return res.status(409).json({ error: 'Move child groups first' });
  if (await prisma.accountingDimension.findFirst({ where: { accountId: s.accountId, orgId: s.orgId, groupId: current.id }, select: { id: true } })) return res.status(409).json({ error: 'Move centres out of this group first' });
  await prisma.centreGroup.delete({ where: { id: current.id } });
  res.json({ ok: true });
});

dimensionsRouter.post('/orgs/:orgId/dimensions/:kind/centre-records', create, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = centreRecordSchema.parse(req.body);
  if (body.type !== 'BOTH' && body.type !== s.kind) return res.status(400).json({ error: 'Centre type does not match the selected route' });
  if (!hasCentrePermission(req, body.type, 'CREATE')) return res.status(403).json({ error: 'Centre creation permission is required' });
  const branchError = await validateCentreBranches(s, body.branchIds);
  if (branchError) return res.status(400).json({ error: branchError });
  if (body.groupId && !await prisma.centreGroup.findFirst({ where: { id: body.groupId, accountId: s.accountId, orgId: s.orgId } })) return res.status(400).json({ error: 'Choose a group in this company' });
  try {
    const centres = await prisma.$transaction(async (tx) => {
      const sharedKey = body.type === 'BOTH' ? randomUUID() : null;
      const records = [];
      for (const kind of centreKinds(body.type)) {
        records.push(await tx.accountingDimension.create({ data: {
          accountId: s.accountId, orgId: s.orgId, kind,
          name: body.name, description: body.description || null, groupId: body.groupId, sharedKey,
          branchId: body.branchIds?.length === 1 ? body.branchIds[0] : null,
          branchIdsJson: body.branchIds === null ? null : JSON.stringify(body.branchIds),
          createdByUserId: req.auth!.userId,
        } }));
      }
      await syncCentreReference(tx, records[0]);
      return records;
    });
    res.status(201).json({ centres });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A centre with this name already exists in this company and type' });
    throw error;
  }
});

dimensionsRouter.patch('/orgs/:orgId/dimensions/:kind/centre-records/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = centreRecordSchema.parse(req.body);
  const current = await prisma.accountingDimension.findFirst({ where: { id: String(req.params.id), accountId: s.accountId, orgId: s.orgId, kind: s.kind } });
  if (!current) return res.status(404).json({ error: 'Centre not found' });
  const records = current.sharedKey
    ? await prisma.accountingDimension.findMany({ where: { accountId: s.accountId, orgId: s.orgId, sharedKey: current.sharedKey } })
    : [current];
  const actualType = records.length === 2 ? 'BOTH' : current.kind as 'COST_CENTRE' | 'PROFIT_CENTRE';
  if (body.type !== actualType) return res.status(409).json({ error: 'Centre type cannot be changed after creation' });
  if (!hasCentrePermission(req, actualType, 'EDIT')) return res.status(403).json({ error: 'Centre edit permission is required' });
  const branchError = await validateCentreBranches(s, body.branchIds);
  if (branchError) return res.status(400).json({ error: branchError });
  if (body.groupId && !await prisma.centreGroup.findFirst({ where: { id: body.groupId, accountId: s.accountId, orgId: s.orgId } })) return res.status(400).json({ error: 'Choose a group in this company' });
  try {
    const centres = await prisma.$transaction(async (tx) => {
      const data = {
        name: body.name, description: body.description || null, groupId: body.groupId,
        branchId: body.branchIds?.length === 1 ? body.branchIds[0] : null,
        branchIdsJson: body.branchIds === null ? null : JSON.stringify(body.branchIds),
      };
      for (const record of records) await tx.accountingDimension.update({ where: { id: record.id }, data });
      await syncCentreReference(tx, { ...records[0], ...data });
      return tx.accountingDimension.findMany({ where: { id: { in: records.map((record) => record.id) } } });
    });
    res.json({ centres });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A centre with this name already exists in this company and type' });
    throw error;
  }
});

dimensionsRouter.delete('/orgs/:orgId/dimensions/:kind/centre-records/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.accountingDimension.findFirst({ where: { id: String(req.params.id), accountId: s.accountId, orgId: s.orgId, kind: s.kind } });
  if (!current) return res.status(404).json({ error: 'Centre not found' });
  const records = current.sharedKey
    ? await prisma.accountingDimension.findMany({ where: { accountId: s.accountId, orgId: s.orgId, sharedKey: current.sharedKey } })
    : [current];
  const type = records.length === 2 ? 'BOTH' : current.kind as 'COST_CENTRE' | 'PROFIT_CENTRE';
  if (!hasCentrePermission(req, type, 'EDIT')) return res.status(403).json({ error: 'Centre edit permission is required' });
  const ids = records.map((record) => record.id);
  if (await prisma.accountingDimension.findFirst({ where: { accountId: s.accountId, orgId: s.orgId, parentId: { in: ids }, isActive: true }, select: { id: true } })) return res.status(409).json({ error: 'Deactivate child centres first' });
  if (await prisma.dimensionSetting.findFirst({ where: { accountId: s.accountId, orgId: s.orgId, defaultDimensionId: { in: ids } }, select: { id: true } })) return res.status(409).json({ error: 'Change the default centre before deactivating this one' });
  await prisma.$transaction(async (tx) => {
    await tx.accountingDimension.updateMany({ where: { id: { in: ids }, accountId: s.accountId, orgId: s.orgId }, data: { isActive: false } });
    await syncCentreReference(tx, { ...current, isActive: false });
  });
  res.json({ ok: true });
});

dimensionsRouter.patch('/orgs/:orgId/dimensions/:kind/centre-records/:id/activate', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.accountingDimension.findFirst({ where: { id: String(req.params.id), accountId: s.accountId, orgId: s.orgId, kind: s.kind } });
  if (!current) return res.status(404).json({ error: 'Centre not found' });
  const records = current.sharedKey
    ? await prisma.accountingDimension.findMany({ where: { accountId: s.accountId, orgId: s.orgId, sharedKey: current.sharedKey } })
    : [current];
  const type = records.length === 2 ? 'BOTH' : current.kind as 'COST_CENTRE' | 'PROFIT_CENTRE';
  if (!hasCentrePermission(req, type, 'EDIT')) return res.status(403).json({ error: 'Centre edit permission is required' });
  await prisma.$transaction(async (tx) => {
    await tx.accountingDimension.updateMany({ where: { id: { in: records.map((record) => record.id) }, accountId: s.accountId, orgId: s.orgId }, data: { isActive: true } });
    await syncCentreReference(tx, { ...current, isActive: true });
  });
  res.json({ ok: true });
});

const importSchema = z.object({ rows: z.array(z.object({
  name: z.string().trim().min(1).max(160),
  groupName: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  branchCode: z.string().trim().optional(),
  responsibleUserId: z.string().trim().optional(),
  status: z.enum(['Active', 'Inactive']).optional(),
})).min(1).max(500) });

dimensionsRouter.post('/orgs/:orgId/dimensions/:kind/import', create, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const { rows } = importSchema.parse(req.body);
  const byName = new Map<string, typeof rows[number]>();
  for (const row of rows) {
    const name = row.name.toLowerCase();
    if (byName.has(name)) return res.status(400).json({ error: `Duplicate centre in file: ${row.name}` });
    byName.set(name, row);
  }
  const [existing, branches, memberships, groups] = await Promise.all([
    prisma.accountingDimension.findMany({ where: s, select: { id: true, name: true } }),
    activeCompanyBranches(s),
    companyMemberIds(s),
    prisma.centreGroup.findMany({ where: { accountId: s.accountId, orgId: s.orgId }, select: { id: true, name: true } }),
  ]);
  const existingByName = new Set(existing.map((row) => row.name.toLowerCase()));
  const branchByCode = new Map(branches.map((row) => [row.branchCode.toUpperCase(), row.id]));
  const memberIds = new Set(memberships.map((row) => row.userId));
  const groupByName = new Map(groups.map((group) => [group.name.toLowerCase(), group.id]));
  for (const [name, row] of byName) {
    if (existingByName.has(name)) return res.status(409).json({ error: `Centre already exists: ${row.name}` });
    if (!groupByName.has(row.groupName.toLowerCase())) return res.status(400).json({ error: `Unknown centre group: ${row.groupName}` });
    if (row.branchCode && !branchByCode.has(row.branchCode.toUpperCase())) return res.status(400).json({ error: `Unknown active branch: ${row.branchCode}` });
    if (row.responsibleUserId && !memberIds.has(row.responsibleUserId)) return res.status(400).json({ error: `User is not in this company: ${row.responsibleUserId}` });
  }
  try {
    const created = await prisma.$transaction(async (tx) => {
      const result = [];
      for (const row of byName.values()) {
        const centre = await tx.accountingDimension.create({ data: {
          ...s, name: row.name, description: row.description || null,
          groupId: groupByName.get(row.groupName.toLowerCase())!,
          branchId: row.branchCode ? branchByCode.get(row.branchCode.toUpperCase())! : null,
          responsibleUserId: row.responsibleUserId || null,
          isActive: row.status !== 'Inactive', createdByUserId: req.auth!.userId,
        } });
        result.push(centre);
      }
      return result;
    }, { timeout: 120000 });
    res.status(201).json({ centres: created });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'One or more centre names already exist' });
    throw error;
  }
});

dimensionsRouter.post('/orgs/:orgId/dimensions/:kind', create, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = masterSchema.parse(req.body);
  const error = await validateReferences(s, body);
  if (error) return res.status(400).json({ error });
  try {
    const centre = await prisma.accountingDimension.create({ data: { ...s, ...body, description: body.description ?? null, parentId: body.parentId ?? null, branchId: body.branchId ?? null, responsibleUserId: body.responsibleUserId ?? null, createdByUserId: req.auth!.userId } });
    res.status(201).json({ centre });
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'A centre with this name already exists in this company and type' });
    throw e;
  }
});

dimensionsRouter.patch('/orgs/:orgId/dimensions/:kind/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.accountingDimension.findFirst({ where: { id: String(req.params.id), ...s } });
  if (!current) return res.status(404).json({ error: 'Centre not found' });
  const body = masterSchema.partial().parse(req.body);
  const merged = { ...current, ...body };
  const error = await validateReferences(s, merged, current.id);
  if (error) return res.status(400).json({ error });
  try {
    const centre = await prisma.accountingDimension.update({ where: { id: current.id }, data: body });
    res.json({ centre });
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'A centre with this name already exists in this company and type' });
    throw e;
  }
});

dimensionsRouter.delete('/orgs/:orgId/dimensions/:kind/:id', edit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.accountingDimension.findFirst({ where: { id: String(req.params.id), ...s } });
  if (!current) return res.status(404).json({ error: 'Centre not found' });
  if (await prisma.accountingDimension.findFirst({ where: { ...s, parentId: current.id, isActive: true }, select: { id: true } })) {
    return res.status(409).json({ error: 'Deactivate child centres first' });
  }
  if (await prisma.dimensionSetting.findFirst({ where: { accountId: s.accountId, orgId: s.orgId, kind: s.kind, defaultDimensionId: current.id }, select: { id: true } })) {
    return res.status(409).json({ error: 'Change the default centre before deactivating this one' });
  }
  const centre = await prisma.accountingDimension.update({ where: { id: current.id }, data: { isActive: false } });
  res.json({ centre });
});

dimensionsRouter.put('/orgs/:orgId/dimensions/:kind/settings', settingsEdit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = settingsSchema.parse(req.body);
  const current = (await dimensionSettingsFor(prisma, s.accountId, s.orgId)).find(row => row.kind === s.kind);
  if (body.enabled !== Boolean(current?.enabled)) return res.status(409).json({ error: 'Enable or disable centres under Features → Organisation' });
  if (body.enabled && !body.headerAllocation && !body.lineAllocation) return res.status(400).json({ error: 'Enable header or line allocation' });
  if (body.mandatory && !body.enabled) return res.status(400).json({ error: 'Enable the dimension before making it mandatory' });
  if (body.defaultDimensionId && !await prisma.accountingDimension.findFirst({ where: { id: body.defaultDimensionId, ...s, isActive: true } })) {
    return res.status(400).json({ error: 'Choose an active default centre in this company' });
  }
  const settings = await prisma.dimensionSetting.upsert({
    where: { orgId_kind: { orgId: s.orgId, kind: s.kind } },
    create: { ...s, ...body, defaultDimensionId: body.defaultDimensionId ?? null },
    update: { ...body, defaultDimensionId: body.defaultDimensionId ?? null },
  });
  res.json({ settings });
});

const outRule = (row: any) => ({ ...row, criteria: JSON.parse(row.criteriaJson), allocations: JSON.parse(row.allocationJson).allocations });
async function validateRule(s: NonNullable<ReturnType<typeof scope>>, body: z.infer<typeof ruleSchema>) {
  if (!validCriteria(body.criteria)) return 'Choose valid rule criteria';
  if (body.effectiveFrom && body.effectiveTo && body.effectiveFrom > body.effectiveTo) return 'Effective end date must follow start date';
  try { resolveDimensionAllocations(100000, 'percentage', body.allocations); }
  catch (error) { if (error instanceof DimensionAllocationError) return error.message; throw error; }
  const centres = await prisma.accountingDimension.findMany({ where: { id: { in: body.allocations.map((row) => row.dimensionId) }, ...s, isActive: true }, select: { id: true } });
  if (centres.length !== body.allocations.length) return 'Choose active centres in this company and dimension type';
  return null;
}

dimensionsRouter.get('/orgs/:orgId/dimensions/:kind/rules', rulesRead, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const rows = await prisma.dimensionRule.findMany({ where: s, orderBy: [{ priority: 'asc' }, { name: 'asc' }] });
  res.json({ rules: rows.map(outRule) });
});

dimensionsRouter.post('/orgs/:orgId/dimensions/:kind/rules', rulesCreate, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const body = ruleSchema.parse(req.body);
  const error = await validateRule(s, body); if (error) return res.status(400).json({ error });
  try {
    const row = await prisma.dimensionRule.create({ data: { ...s, name: body.name, priority: body.priority, effectiveFrom: body.effectiveFrom ?? null, effectiveTo: body.effectiveTo ?? null, criteriaJson: JSON.stringify(body.criteria), allocationJson: JSON.stringify({ mode: 'percentage', allocations: body.allocations }), isActive: body.isActive ?? true, createdByUserId: req.auth!.userId } });
    res.status(201).json({ rule: outRule(row) });
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'A rule with this name already exists' });
    throw e;
  }
});

dimensionsRouter.patch('/orgs/:orgId/dimensions/:kind/rules/:id', rulesEdit, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const current = await prisma.dimensionRule.findFirst({ where: { id: String(req.params.id), ...s } });
  if (!current) return res.status(404).json({ error: 'Rule not found' });
  const body = ruleSchema.partial().parse(req.body);
  const merged = { ...outRule(current), ...body };
  const error = await validateRule(s, merged); if (error) return res.status(400).json({ error });
  try {
    const row = await prisma.dimensionRule.update({ where: { id: current.id }, data: { name: merged.name, priority: merged.priority, effectiveFrom: merged.effectiveFrom ?? null, effectiveTo: merged.effectiveTo ?? null, criteriaJson: JSON.stringify(merged.criteria), allocationJson: JSON.stringify({ mode: 'percentage', allocations: merged.allocations }), isActive: merged.isActive } });
    res.json({ rule: outRule(row) });
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'A rule with this name already exists' });
    throw e;
  }
});

const reportQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  branchId: z.string().optional(),
  dimensionId: z.string().optional(),
  ledgerAccountId: z.string().optional(),
  sourceDocType: z.string().optional(),
});

dimensionsRouter.get('/orgs/:orgId/dimensions/:kind/report', reportRead, async (req, res) => {
  const s = scope(req, res); if (!s) return;
  const query = reportQuery.parse(req.query);
  if (query.from && query.to && query.from > query.to) return res.status(400).json({ error: 'End date must follow start date' });
  const allowed = req.tenant!.allowedBranchIds;
  if (query.branchId && !allowed.includes(query.branchId)) return res.status(403).json({ error: 'Branch access denied' });
  const centres = await prisma.accountingDimension.findMany({ where: s, orderBy: { name: 'asc' } });
  if (query.dimensionId && !centres.some((row) => row.id === query.dimensionId)) return res.status(400).json({ error: 'Centre not in this company' });
  const readBatch = (afterId?: string) => prisma.journalLine.findMany({
    where: {
      accountId: s.accountId, orgId: s.orgId, branchId: query.branchId || { in: allowed },
      ...(afterId ? { id: { gt: afterId } } : {}),
      ...(query.ledgerAccountId ? { ledgerAccountId: query.ledgerAccountId } : {}),
      entry: { status: { in: ['POSTED', 'REVERSED'] }, ...(query.from || query.to ? { date: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } } : {}), ...(query.sourceDocType ? { sourceDocType: query.sourceDocType } : {}) },
      ledgerAccount: { accountType: { in: ['INCOME', 'EXPENSE'] } },
    },
    include: { entry: { select: { date: true, entryNo: true, sourceDocType: true, sourceDocId: true, narration: true } }, ledgerAccount: { select: { code: true, name: true, accountType: true } }, dimensionAllocations: { where: { dimension: { kind: s.kind } }, select: { dimensionId: true, amount: true, source: true } } },
    orderBy: { id: 'asc' },
    take: 1000,
  });
  const lines = await readBatch();
  let batch = lines;
  while (batch.length === 1000) {
    batch = await readBatch(batch[batch.length - 1].id);
    lines.push(...batch);
  }
  lines.sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.id.localeCompare(b.id));
  const documentNumbers = new Map<string, string>();
  const sources: Array<[string, any]> = [['INVOICE', prisma.invoice], ['BILL', prisma.bill], ['EXPENSE', prisma.expense], ['CREDIT_NOTE', prisma.creditNote], ['DEBIT_NOTE', prisma.debitNote], ['PAYMENT', prisma.payment], ['RECEIPT', prisma.payment]];
  await Promise.all(sources.map(async ([type, model]) => {
    const ids = [...new Set(lines.filter(line => line.entry.sourceDocType === type).map(line => line.entry.sourceDocId).filter(Boolean))];
    if (!ids.length) return;
    const documents: Array<{ id: string; number: string }> = await model.findMany({ where: { accountId: s.accountId, orgId: s.orgId, branchId: { in: allowed }, id: { in: ids } }, select: { id: true, number: true } });
    for (const document of documents) documentNumbers.set(`${type}:${document.id}`, document.number);
  }));
  const descendants = new Map(centres.map((centre) => [centre.id, new Set([centre.id])]));
  for (const centre of centres) {
    let parentId = centre.parentId;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      descendants.get(parentId)?.add(centre.id);
      parentId = centres.find((row) => row.id === parentId)?.parentId ?? null;
    }
  }
  const selectedIds = query.dimensionId ? descendants.get(query.dimensionId) : null;
  const entries = lines.flatMap((line) => {
    const sign = line.ledgerAccount.accountType === 'INCOME' ? 1 : -1;
    const full = Math.round((Number(line.credit) - Number(line.debit)) * sign * 100);
    const allocated = line.dimensionAllocations.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
    const direction = full < 0 ? -1 : 1;
    const rows = line.dimensionAllocations.map((allocation) => ({ dimensionId: allocation.dimensionId as string | null, amountPaise: direction * Math.round(Number(allocation.amount) * 100), source: allocation.source }));
    if (full && allocated < Math.abs(full)) rows.push({ dimensionId: null, amountPaise: direction * (Math.abs(full) - allocated), source: 'UNALLOCATED' });
    return rows.filter((row) => !selectedIds || (row.dimensionId && selectedIds.has(row.dimensionId))).map((row) => ({
      journalLineId: line.id, date: line.entry.date, documentNo: documentNumbers.get(`${line.entry.sourceDocType}:${line.entry.sourceDocId}`) || line.entry.entryNo, transactionType: line.entry.sourceDocType || 'JOURNAL', sourceDocId: line.entry.sourceDocId,
      branchId: line.branchId, ledgerAccountId: line.ledgerAccountId, ledgerCode: line.ledgerAccount.code, ledgerName: line.ledgerAccount.name, accountType: line.ledgerAccount.accountType,
      dimensionId: row.dimensionId, source: row.source, amount: row.amountPaise / 100, debit: Number(line.debit), credit: Number(line.credit),
    }));
  });
  const totals = new Map<string, { incomePaise: number; expensePaise: number }>();
  for (const entry of entries) {
    const key = entry.dimensionId || 'UNALLOCATED';
    const total = totals.get(key) || { incomePaise: 0, expensePaise: 0 };
    if (entry.accountType === 'INCOME') total.incomePaise += Math.round(entry.amount * 100);
    else total.expensePaise += Math.round(entry.amount * 100);
    totals.set(key, total);
  }
  const summary = [...totals].map(([dimensionId, value]) => ({ dimensionId: dimensionId === 'UNALLOCATED' ? null : dimensionId, income: value.incomePaise / 100, expense: value.expensePaise / 100, net: (value.incomePaise - value.expensePaise) / 100 }));
  res.json({ centres, summary, entries });
});
