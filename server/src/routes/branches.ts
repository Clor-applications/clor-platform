import { authoriseImportReview, directoryDownload, importReview } from '../services/adminImport.js';
import { userIsAdmin } from '../services/roleGuards.js';
import { inheritLocationSeries } from '../services/numbering.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { validateGstinOrThrow } from '../utils/gstin.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize, requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { sentOnly } from '../utils/sentOnly.js';
import { otherCompany } from '../utils/companyWords.js';

export const branchesRouter = Router();

// Uses tenant context headers for isolation.
branchesRouter.use(requireAuth, requireTenantContext);

const branchSchema = z.object({
  branchCode: z.string().trim().min(1).max(20),
  branchName: z.string().min(1).max(200),
  branchType: z.enum(['SERVICE', 'TRADING', 'BOTH']).default('SERVICE'),
  warehouse: z.object({
    code: z.string().trim().min(1).max(20),
    name: z.string().trim().min(1).max(200),
    addressLine1: z.string().trim().min(1).max(250),
    addressLine2: z.string().max(250).optional().nullable(),
    city: z.string().max(100).optional().nullable(),
    state: z.string().min(1).max(100),
    country: z.string().min(1).max(100),
  }).optional(),
  addressLine1: z.string().min(1).max(250),
  addressLine2: z.string().max(250).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  state: z.string().min(1).max(100),
  country: z.string().min(1).max(100).default('India'),
  gstin: z.string().max(15).optional().nullable(),
  gstRegistrationType: z.enum(['REGULAR', 'COMPOSITION', 'UNREGISTERED']).default('UNREGISTERED'),
  phone: z.string().max(30).optional().nullable(),
  email: z.string().email().optional().nullable(),
  contactPerson: z.string().max(100).optional().nullable(),
  isActive: z.boolean().optional(),
  parentBranchId: z.string().optional().nullable(),
  shareHeadOfficeSettings: z.boolean().optional().default(false),
});

// Reference data, not administration: every document form (invoice, transfer,
// stock entry) needs the branch and warehouse lists to render its location
// pickers. Gating the READ behind MASTERS::Company/Branch setup meant any role
// without that grant saw empty mandatory dropdowns and could not raise a
// document at all. Creating or editing a branch/warehouse is still gated
// below; membership already limits which rows a user may act on.
branchesRouter.get('/orgs/:orgId/branches', async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);

  if (orgId !== req.tenant!.orgId) return otherCompany(res);

  if (req.query.download === '1') {
    const refusal = await authorize(req, 'MASTERS', PermissionAction.VIEW, 'Company/Branch setup');
    if (refusal) return res.status(refusal.status).json(refusal.body);
  }
  const allBranches = req.tenant!.supportGrant || await userIsAdmin(accountId, orgId, req.auth!.userId);
  const rows = await platformPrisma.branch.findMany({
    where: { accountId, orgId, ...(allBranches ? {} : { id: { in: req.tenant!.allowedBranchIds } }) },
    orderBy: [{ branchCode: 'asc' }],
  });

  if (req.query.download !== '1') return res.json({ branches: rows });
  res.set('Cache-Control', 'private, no-store');
  res.json({ branches: rows, download: await directoryDownload(req, 'branches') });
});

branchesRouter.post('/orgs/:orgId/branches/import-review', requirePermission('MASTERS', PermissionAction.CREATE, 'Company/Branch setup'), async (req, res) => {
  const { orgId } = req.tenant!;
  const review = importReview.parse(req.body);
  if (orgId !== String(req.params.orgId) || orgId !== review.orgId) return otherCompany(res);
  res.locals.audited = true;
  res.json(await authoriseImportReview(req, 'branches', review));
});

branchesRouter.post('/orgs/:orgId/branches', requirePermission('MASTERS', PermissionAction.CREATE, 'Company/Branch setup'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const userId = req.auth!.userId;
  const orgId = String(req.params.orgId);

  if (orgId !== req.tenant!.orgId) return otherCompany(res);

  if (req.body?.reviewedBy !== undefined && (req.body.reviewedBy !== userId || req.body.createOnly !== true)) {
    return res.status(403).json({ error: 'The sign-in changed. Review the file again.' });
  }
  const body = branchSchema.parse(req.body);
  if (body.branchType === 'SERVICE' && body.warehouse) return res.status(400).json({ error: 'A service branch has no warehouses. Make it a Trading or Both branch first.' });
  if (body.branchType !== 'SERVICE' && !body.warehouse) return res.status(400).json({ error: 'A Trading or Both branch needs its first warehouse. Add its details.' });
  const warehouseInput = body.warehouse;
  if (warehouseInput) {
    // Same rule as the warehouse form: one code per company.
    const duplicateCode = await prisma.warehouse.findFirst({ where: { accountId, orgId, code: warehouseInput.code.toUpperCase() }, select: { id: true } });
    if (duplicateCode) return res.status(409).json({ error: 'Another warehouse already has this code. Choose another.' });
  }

  // GST rules
  if (body.gstRegistrationType !== 'UNREGISTERED') {
    validateGstinOrThrow(String(body.gstin || ''), body.state);
  }

  /*
   * Creating a branch also joins you to it.
   *
   * It did not, so the person who had just added a branch got 403 "No access
   * to branch" the moment they switched to it — the warehouses under it would
   * not list, and no document could be raised there. A branch you cannot enter
   * is not a branch, and the creator is the one person certain to want in.
   *
   * Both writes or neither: a branch with no membership is the broken state
   * this is fixing, so it must not be reachable by a half-failed create.
   */
  const created = await platformPrisma.$transaction(async (tx) => {
    // Manual entry and imports must serialise on the same code. Older branches
    // may have surrounding spaces. Compare literally, including % and _.
    const code = body.branchCode.toUpperCase();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`branch-import:${orgId}:${code}`}, 0))`;
    const matches = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Branch"
      WHERE "accountId" = ${accountId} AND "orgId" = ${orgId}
        AND upper(btrim("branchCode")) = ${code}
      LIMIT 1
    `;
    if (matches.length) return null;
    const branch = await tx.branch.create({
    data: {
      accountId,
      orgId,
      branchCode: body.branchCode,
      branchName: body.branchName,
      branchType: body.branchType,
      addressLine1: body.addressLine1,
      addressLine2: body.addressLine2 ?? null,
      city: body.city ?? null,
      state: body.state,
      country: body.country,
      gstin: body.gstin ? String(body.gstin).toUpperCase() : null,
      gstRegistrationType: body.gstRegistrationType as any,
      phone: body.phone ?? null,
      email: body.email ?? null,
      contactPerson: body.contactPerson ?? null,
      isActive: body.isActive ?? true,
      parentBranchId: body.parentBranchId ?? null,
      shareHeadOfficeSettings: Boolean(body.shareHeadOfficeSettings),
      createdByUserId: userId,
    } as any,
    });

    await tx.userBranchMembership.create({
      data: { accountId, orgId, branchId: branch.id, userId },
    });

    return branch;
  });
  if (!created) return res.status(409).json({ error: 'This branch code is already in use.', code: 'BRANCH_EXISTS' });

  /*
   * A trading or mixed branch is created together with its first warehouse.
   *
   * The warehouse lives in the Books database and the branch in the platform
   * one, so the two cannot share a transaction. If the warehouse cannot be
   * saved the new branch is removed again, so nobody is left with a trading
   * branch that has nowhere to keep stock.
   */
  if (warehouseInput) {
    try {
      const warehouse = await prisma.warehouse.create({ data: {
        accountId, orgId, branchId: created.id,
        code: warehouseInput.code.toUpperCase(),
        name: warehouseInput.name,
        addressLine1: warehouseInput.addressLine1,
        addressLine2: warehouseInput.addressLine2 ?? null,
        city: warehouseInput.city ?? null,
        state: warehouseInput.state,
        country: warehouseInput.country,
        gstin: created.gstin,
        gstRegistrationType: created.gstRegistrationType,
        createdByUserId: userId,
      } });
      await platformPrisma.userWarehouseAccess.create({ data: { accountId, orgId, branchId: created.id, warehouseId: warehouse.id, userId } });
    } catch (error) {
      await prisma.warehouse.deleteMany({ where: { accountId, orgId, branchId: created.id } }).catch(() => {});
      await platformPrisma.$transaction([
        platformPrisma.userBranchMembership.deleteMany({ where: { accountId, orgId, branchId: created.id } }),
        platformPrisma.branch.delete({ where: { id: created.id } }),
      ]).catch(() => {});
      throw error;
    }
  }

  await logBranchChange(req, null, created);
  const series = await prisma.$transaction(tx => inheritLocationSeries(tx, created, userId));
  res.status(201).json({ branch: created, series });
});

branchesRouter.patch('/orgs/:orgId/branches/:branchId', requirePermission('MASTERS', PermissionAction.EDIT, 'Company/Branch setup'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const userId = req.auth!.userId;
  const orgId = String(req.params.orgId);
  const branchId = String(req.params.branchId);

  if (orgId !== req.tenant!.orgId) return otherCompany(res);

  /* The first warehouse travels with the branch: on create, or here when a
     service branch becomes Trading or Both (it holds no warehouse yet, and a
     warehouse cannot be added to a service branch, so it must come together). */
  const { warehouse: firstWarehouse, ...rest } = branchSchema.partial().parse(req.body);
  const body = sentOnly(rest, req.body);

  const existing = await platformPrisma.branch.findFirst({
    where: { accountId, orgId, id: branchId },
  });
  if (!existing) return res.status(404).json({ error: 'No such branch.' });

  /* Retiring a branch people still work at would leave them at a place in nobody's lists; People → Branches moves them first. */
  if (body.isActive === false && existing.isActive) {
    const { peopleAtBranch } = await import('../services/people/organization.js');
    /* Fail closed: a count that could not be read is not "nobody works there". */
    const working = await peopleAtBranch(orgId, branchId).catch(() => -1);
    if (working < 0) return res.status(503).json({ error: 'Could not check who works at this branch. Try again in a moment.' });
    if (working) return res.status(409).json({ error: `${working === 1 ? '1 person works' : `${working} people work`} at ${existing.branchName}. Move them to another branch under People → Branches, then retire it.`, code: 'IN_USE', count: working });
  }

  const nextState = body.state ?? existing.state;
  const nextGstin = body.gstin ?? existing.gstin;
  const nextRegType = body.gstRegistrationType ?? existing.gstRegistrationType;
  const nextBranchType = body.branchType ?? existing.branchType;
  // Checked only when the type is being changed, so a branch saved before
  // branch types existed can still have its phone or address edited.
  const needsFirstWarehouse = 'branchType' in body && nextBranchType !== existing.branchType && nextBranchType !== 'SERVICE'
    && !await prisma.warehouse.count({ where: { accountId, orgId, branchId } });
  if (needsFirstWarehouse && !firstWarehouse) {
    return res.status(400).json({ error: 'Give the first warehouse when changing this branch to Trading or Both.' });
  }
  if (firstWarehouse && !needsFirstWarehouse) {
    return res.status(400).json({ error: 'A warehouse is given here only when a service branch becomes Trading or Both. Add others under Warehouses.' });
  }
  if (firstWarehouse && await prisma.warehouse.findFirst({ where: { accountId, orgId, code: firstWarehouse.code.toUpperCase() }, select: { id: true } })) {
    return res.status(409).json({ error: 'Another warehouse already has this code. Choose another.' });
  }

  // Legacy branches may contain a GSTIN saved before checksum validation.
  // Editing a phone or address must not force a tax identifier change; any
  // change to GSTIN, registration type, or state still receives full checks.
  if (nextRegType !== 'UNREGISTERED' && ('gstin' in body || 'state' in body || 'gstRegistrationType' in body)) {
    validateGstinOrThrow(String(nextGstin || ''), nextState);
  }

  /* Books database first, then the branch: if the branch cannot be saved the
     warehouse is removed again, as on create. */
  let firstWarehouseId: string | null = null;
  if (firstWarehouse) {
    const wh = await prisma.warehouse.create({ data: {
      accountId, orgId, branchId,
      code: firstWarehouse.code.toUpperCase(),
      name: firstWarehouse.name,
      addressLine1: firstWarehouse.addressLine1,
      addressLine2: firstWarehouse.addressLine2 ?? null,
      city: firstWarehouse.city ?? null,
      state: firstWarehouse.state,
      country: firstWarehouse.country,
      gstin: existing.gstin,
      gstRegistrationType: existing.gstRegistrationType as any,
      createdByUserId: userId,
    } });
    firstWarehouseId = wh.id;
  }

  const updated = await platformPrisma.branch.update({
    where: { id: branchId },
    data: {
      // Branch code is a permanent accounting identity after creation.
      ...('branchName' in body ? { branchName: body.branchName } : {}),
      ...('branchType' in body ? { branchType: body.branchType } : {}),
      ...('addressLine1' in body ? { addressLine1: body.addressLine1 } : {}),
      ...('addressLine2' in body ? { addressLine2: body.addressLine2 ?? null } : {}),
      ...('city' in body ? { city: body.city ?? null } : {}),
      ...('state' in body ? { state: body.state } : {}),
      ...('country' in body ? { country: body.country } : {}),
      ...('gstin' in body ? { gstin: body.gstin ? String(body.gstin).toUpperCase() : null } : {}),
      ...('gstRegistrationType' in body ? { gstRegistrationType: body.gstRegistrationType as any } : {}),
      ...('phone' in body ? { phone: body.phone ?? null } : {}),
      ...('email' in body ? { email: body.email ?? null } : {}),
      ...('contactPerson' in body ? { contactPerson: body.contactPerson ?? null } : {}),
      ...('isActive' in body ? { isActive: body.isActive } : {}),
      ...('parentBranchId' in body ? { parentBranchId: body.parentBranchId ?? null } : {}),
      ...('shareHeadOfficeSettings' in body ? { shareHeadOfficeSettings: Boolean(body.shareHeadOfficeSettings) } : {}),
      // update audit via updatedAt (Prisma @updatedAt)
      createdByUserId: existing.createdByUserId || userId,
    } as any,
  }).catch(async (error) => {
    if (firstWarehouseId) await prisma.warehouse.delete({ where: { id: firstWarehouseId } }).catch(() => {});
    throw error;
  });
  if (firstWarehouseId) {
    await platformPrisma.userWarehouseAccess.create({ data: { accountId, orgId, branchId, warehouseId: firstWarehouseId, userId } }).catch(() => {});
  }

  await logBranchChange(req, existing, updated);
  res.json({ branch: updated });
});

/** The branch's line in People's structure history (Organization → Changes). Never blocks the save. */
async function logBranchChange(req: any, before: any, after: any) {
  try {
    const { logBranch } = await import('../services/people/organization.js');
    await logBranch({ accountId: req.tenant!.accountId, orgId: req.tenant!.orgId, userId: req.auth?.userId || null, source: 'FORM', correlationId: String(req.id || `corr_${Date.now().toString(36)}`), reason: null }, before, after);
  } catch (e) {
    console.error('[branches] history:', e instanceof Error ? e.message : e);
  }
}

branchesRouter.delete('/orgs/:orgId/branches/:branchId', requirePermission('MASTERS', PermissionAction.DELETE, 'Company/Branch setup'), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const branchId = String(req.params.branchId);

  if (orgId !== req.tenant!.orgId) return otherCompany(res);

  const existing = await platformPrisma.branch.findFirst({ where: { accountId, orgId, id: branchId } });
  if (!existing) return res.status(404).json({ error: 'No such branch.' });

  const transactionCounts = await Promise.all([
    prisma.invoice.count({ where: { accountId, orgId, branchId } }),
    prisma.bill.count({ where: { accountId, orgId, branchId } }),
    prisma.estimate.count({ where: { accountId, orgId, branchId } }),
    prisma.purchaseOrderDoc.count({ where: { accountId, orgId, branchId } }),
    prisma.salesOrderDoc.count({ where: { accountId, orgId, branchId } }),
    prisma.deliveryChallan.count({ where: { accountId, orgId, branchId } }),
    prisma.expense.count({ where: { accountId, orgId, branchId } }),
    prisma.creditNote.count({ where: { accountId, orgId, branchId } }),
    prisma.debitNote.count({ where: { accountId, orgId, branchId } }),
    prisma.journalEntry.count({ where: { accountId, orgId, branchId } }),
    prisma.payment.count({ where: { accountId, orgId, branchId } }),
    prisma.inventoryAdjustment.count({ where: { accountId, orgId, branchId } }),
    prisma.interBranchTransfer.count({ where: { accountId, orgId, OR: [{ branchId }, { sourceBranchId: branchId }, { targetBranchId: branchId }] } }),
  ]);
  if (transactionCounts.some((count) => count > 0)) {
    return res.status(409).json({ error: 'This branch cannot be deleted because transactions are associated with it. Mark it inactive instead.' });
  }

  /* People's records point at the branch from another schema with no foreign key: refuse while anyone (working or gone) is filed there. */
  {
    const { peoplePrisma } = await import('../utils/peoplePrisma.js');
    const filed = await peoplePrisma.employee.count({ where: { orgId, branchId } }).catch(() => -1);
    if (filed < 0) return res.status(503).json({ error: 'Could not check who works at this branch. Try again in a moment.' });
    if (filed) return res.status(409).json({ error: `${filed === 1 ? '1 person is' : `${filed} people are`} filed at ${existing.branchName}. Move them under People → Branches, or retire the branch instead.`, code: 'IN_USE', count: filed });
  }

  const childBranch = await platformPrisma.branch.findFirst({ where: { accountId, orgId, parentBranchId: branchId }, select: { id: true } });
  if (childBranch) {
    return res.status(409).json({ error: 'This branch cannot be deleted while another branch is linked below it.' });
  }

  try {
    await platformPrisma.branch.delete({ where: { id: branchId } });
  } catch (error: any) {
    if (error?.code === 'P2003') {
      return res.status(409).json({ error: 'This branch cannot be deleted because records are associated with it. Mark it inactive instead.' });
    }
    throw error;
  }
  res.json({ ok: true });
});
