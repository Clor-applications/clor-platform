import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext, userMayUseBranch, warehouseRefusal } from '../middleware/tenantContext.js';
import { authorizeAny, requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { ensureDefaultSeries, peekNumber } from '../services/numbering.js';
import { sentOnly } from '../utils/sentOnly.js';

/** Item master, and the numbering series administration that sits beside it. */
export const itemsRouter = Router();
itemsRouter.use(requireAuth, requireTenantContext);

const VIEW = requirePermission('MASTERS', PermissionAction.VIEW, 'Items');
const CREATE = requirePermission('MASTERS', PermissionAction.CREATE, 'Items');
const EDIT = requirePermission('MASTERS', PermissionAction.EDIT, 'Items');
const DELETE = requirePermission('MASTERS', PermissionAction.DELETE, 'Items');

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

const itemSchema = z.object({
  code: z.string().max(40).optional().nullable(),
  name: z.string().min(1).max(200),
  description: z.string().max(500).optional().nullable(),
  category: z.string().trim().max(200).optional(),
  itemType: z.enum(['STOCK', 'SERVICE', 'CAPITAL_ASSET']).optional(),
  unit: z.string().max(20).optional(),
  hsnSac: z.string().max(10).optional().nullable(),
  gstRate: z.number().min(0).max(100).optional(),
  salePrice: z.number().min(0).optional(),
  purchasePrice: z.number().min(0).optional(),
  openingQty: z.number().optional(),
  /** Where the opening quantity sits; see ItemMaster.openingWarehouseId. */
  openingWarehouseId: z.string().optional().nullable(),
  openingBranchId: z.string().trim().optional().nullable(),
  openingRate: z.number().min(0).optional(),
  openingDate: z.union([z.iso.date(), z.literal('')]).optional(),
  reorderLevel: z.number().min(0).optional(),
  trackBy: z.enum(['NONE', 'BATCH', 'SERIAL']).optional(),
  isActive: z.boolean().optional(),
});

const dec = (v: number | undefined, fallback = 0) => new Prisma.Decimal(Number(v ?? fallback).toFixed(4));

async function openingLocation(req: Request, branchId: string | null | undefined, warehouseId: string | null | undefined) {
  const { accountId, orgId } = req.tenant!;
  const warehouseError = await warehouseRefusal(req, warehouseId);
  if (warehouseError) return { error: warehouseError };
  if (warehouseId) {
    const warehouse = await prisma.warehouse.findFirst({ where: { id: warehouseId, accountId, orgId }, select: { branchId: true } });
    if (!warehouse || (branchId && warehouse.branchId !== branchId)) {
      return { error: { status: 400, body: { error: 'Choose a warehouse in the opening stock branch.' } } };
    }
    return { branchId: warehouse.branchId };
  }
  if (branchId && !(await userMayUseBranch(accountId, orgId, req.auth!.userId, branchId))) {
    return { error: { status: 403, body: { error: 'You do not have access to the opening stock branch.' } } };
  }
  return { branchId: branchId ?? null };
}

const validItemCode = (itemType: string, code: string) =>
  itemType === 'SERVICE' ? /^1\d{4}$/.test(code) : /^[2-9]\d{4}$/.test(code);

async function nextItemCode(accountId: string, orgId: string, itemType: string) {
  const start = itemType === 'SERVICE' ? 10000 : 20000;
  const end = itemType === 'SERVICE' ? 19999 : 99999;

  /* The highest code in this range, not every code in the org — see the same
     change in routes/parties.ts for why reading them all was refused, and why
     a `take` would have been the wrong way to quieten it. */
  const highest = await prisma.itemMaster.findFirst({
    where: { accountId, orgId, code: { gte: String(start), lte: String(end) } },
    select: { code: true },
    orderBy: { code: 'desc' },
  });

  const last = Number(highest?.code);
  const next = Number.isFinite(last) && last >= start ? last + 1 : start;
  if (next > end) {
    throw new Error(`No ${itemType === 'SERVICE' ? 'service' : 'goods'} item codes remain in the configured range`);
  }
  return String(next);
}

const normalize = (row: any) => ({
  ...row,
  gstRate: Number(row.gstRate),
  salePrice: Number(row.salePrice),
  purchasePrice: Number(row.purchasePrice),
  openingQty: Number(row.openingQty),
  openingRate: row.openingRate == null ? null : Number(row.openingRate),
  reorderLevel: Number(row.reorderLevel),
});

itemsRouter.get('/orgs/:orgId/items', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const search = String(req.query.search || '').trim();

  const rows = await prisma.itemMaster.findMany({
    where: {
      accountId,
      orgId,
      ...(String(req.query.includeInactive || '') === 'true' ? {} : { isActive: true }),
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { code: { contains: search } },
              { hsnSac: { contains: search } },
            ],
          }
        : {}),
    },
    orderBy: { name: 'asc' },
    take: Math.min(500, Number(req.query.limit || 200)),
  });

  res.json({ items: rows.map(normalize) });
});

async function itemIsUsed(tx: Prisma.TransactionClient, item: { id: string; accountId: string; orgId: string; code: string | null; sourceKey: string | null }) {
  const scope = { accountId: item.accountId, orgId: item.orgId };
  const aliases = item.code ? await tx.item.findMany({ where: { ...scope, sku: item.code }, select: { id: true } }) : [];
  const ids = [item.id, ...aliases.map(row => row.id), ...(item.sourceKey ? [item.sourceKey] : [])];
  const where = { ...scope, itemId: { in: ids } };
  const select = { id: true };
  const refs = await Promise.all([
    tx.journalLine.findFirst({ where, select }), tx.stockBalance.findFirst({ where, select }),
    tx.interBranchTransferLine.findFirst({ where, select }), tx.inventoryAdjustment.findFirst({ where, select }),
    tx.batch.findFirst({ where, select }), tx.serialNumber.findFirst({ where, select }),
  ]);
  if (refs.some(Boolean)) return true;
  const keys = [...ids, ...(item.code ? [item.code] : [])];
  const query = { where: { ...scope, OR: keys.map(key => ({ itemsJson: { contains: key } })) }, select: { itemsJson: true } };
  const docs = await Promise.all([
    tx.invoice.findMany(query), tx.bill.findMany(query), tx.creditNote.findMany(query), tx.debitNote.findMany(query),
    tx.estimate.findMany(query), tx.salesOrderDoc.findMany(query), tx.purchaseOrderDoc.findMany(query),
    tx.deliveryChallan.findMany(query), tx.expense.findMany(query),
  ]);
  return docs.flat().some(doc => {
    const lines = JSON.parse(doc.itemsJson);
    return Array.isArray(lines) && lines.some(line => ids.includes(String(line?.itemId)) ||
      (item.code && line?.itemCode === item.code));
  });
}

itemsRouter.get('/orgs/:orgId/items/:itemId/usage', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const item = await prisma.itemMaster.findFirst({ where: { accountId, orgId, id: String(req.params.itemId) } });
  if (!item) return res.status(404).json({ error: 'Item not found' });
  res.json({ used: await itemIsUsed(prisma, item) });
});

itemsRouter.get('/orgs/:orgId/items/:itemId/activity', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const item = await prisma.itemMaster.findFirst({ where: { accountId, orgId, id: String(req.params.itemId) } });
  if (!item) return res.status(404).json({ error: 'Item not found' });
  const creator = await prisma.user.findUnique({ where: { id: item.createdByUserId }, select: { fullName: true } });
  const logs = await prisma.auditLog.findMany({
    where: { accountId, orgId, entity: 'ITEM_MASTER', entityId: item.id },
    orderBy: { createdAt: 'desc' }, include: { createdBy: { select: { fullName: true } } },
  });
  const entries = logs.flatMap(log => {
    const details = JSON.parse(log.metadata || '{}');
    if (log.action === 'PRICE_CHANGE' && details[0]?.includedInActivity) return [];
    const metadata = log.action === 'PRICE_CHANGE' ? { changes: Object.fromEntries(details.map(
      (change: { field: string; previous: number; next: number }) => [change.field, { from: change.previous, to: change.next }]
    )) } : details;
    return [{ id: log.id, at: log.createdAt, by: { name: log.createdBy.fullName }, action: log.action,
      message: log.action === 'PRICE_CHANGE' ? 'Item price updated.' : 'Item updated.', metadata }];
  });
  res.json({ entries: [...entries, { id: item.id, at: item.createdAt, by: { name: creator?.fullName },
    action: 'CREATE', message: 'Item created.' }], nextCursor: null });
});

itemsRouter.get('/orgs/:orgId/items/:itemId/price-history', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const itemId = String(req.params.itemId);
  const item = await prisma.itemMaster.findFirst({ where: { id: itemId, accountId, orgId }, select: { id: true } });
  if (!item) return res.status(404).json({ error: 'Item not found' });

  const entries = await prisma.auditLog.findMany({
    where: { accountId, orgId, entity: 'ITEM_MASTER', entityId: itemId, action: 'PRICE_CHANGE' },
    orderBy: { createdAt: 'desc' },
    include: { createdBy: { select: { fullName: true } } },
  });
  res.json({ entries: entries.flatMap((entry) => {
    const changes = JSON.parse(entry.metadata || '[]') as Array<{ field: string; previous: number; next: number }>;
    return changes.map((change) => ({ ...change, at: entry.createdAt, by: entry.createdBy.fullName }));
  }) });
});

itemsRouter.post('/orgs/:orgId/items', CREATE, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = itemSchema.parse(req.body);
  const itemType = body.itemType || 'STOCK';
  const requestedCode = String(body.code || '').trim();
  if (requestedCode && !validItemCode(itemType, requestedCode)) {
    return res.status(400).json({
      error: itemType === 'SERVICE'
        ? 'Service item code must be 5 digits and start with 1'
        : 'Goods item code must be 5 digits and start with 2 through 9',
    });
  }
  /* As for parties: an allotted code that a concurrent create took first is allotted again, not refused. */
  let itemCode = requestedCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = requestedCode || (await nextItemCode(accountId, orgId, itemType));
    const taken = await prisma.itemMaster.findFirst({ where: { accountId, orgId, code: candidate }, select: { id: true } });
    if (!taken) {
      itemCode = candidate;
      break;
    }
    if (requestedCode) return res.status(409).json({ error: `Item code ${candidate} is already in use` });
    itemCode = '';
  }
  if (!itemCode) return res.status(409).json({ error: 'Could not allot an item code; try again' });

  // Batch and serial tracking only makes sense for something that moves.
  if (body.trackBy && body.trackBy !== 'NONE' && (body.itemType || 'STOCK') !== 'STOCK') {
    return res.status(400).json({ error: 'Only goods can be tracked by batch or serial number' });
  }

  const warehouseId = body.openingWarehouseId?.trim() || null;
  const location = await openingLocation(req, body.openingBranchId, warehouseId);
  if (location.error) return res.status(location.error.status).json(location.error.body);

  try {
    const created = await prisma.itemMaster.create({
      data: {
        accountId,
        orgId,
        code: itemCode,
        name: body.name.trim(),
        description: body.description ?? null,
        category: body.category ?? null,
        itemType,
        unit: body.unit || 'Pcs',
        hsnSac: body.hsnSac ?? null,
        gstRate: dec(body.gstRate),
        salePrice: dec(body.salePrice),
        purchasePrice: dec(body.purchasePrice),
        openingQty: dec(body.openingQty),
        openingWarehouseId: warehouseId,
        openingBranchId: location.branchId,
        openingRate: body.openingRate == null ? null : dec(body.openingRate),
        openingDate: body.openingDate ?? null,
        reorderLevel: dec(body.reorderLevel),
        trackBy: body.trackBy || 'NONE',
        isActive: body.isActive ?? true,
        createdByUserId: req.auth!.userId,
      },
    });
    res.status(201).json({ item: normalize(created) });
  } catch (err: any) {
    if (String(err?.code || '') === 'P2002') {
      return res.status(409).json({ error: 'An item with that name and unit already exists' });
    }
    throw err;
  }
});

itemsRouter.patch('/orgs/:orgId/items/:itemId', EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.itemMaster.findFirst({
    where: { id: String(req.params.itemId), accountId, orgId },
  });
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  const { priceSource, priceRemarks, ...parsed } = itemSchema.partial().extend({
    priceSource: z.literal('Edit Item').optional(),
    priceRemarks: z.string().trim().max(500).optional(),
  }).parse(req.body);
  const body = sentOnly(parsed, req.body);
  const nextType = body.itemType || existing.itemType;
  if (body.code != null && !validItemCode(nextType, String(body.code).trim())) {
    return res.status(400).json({
      error: nextType === 'SERVICE'
        ? 'Service item code must be 5 digits and start with 1'
        : 'Goods item code must be 5 digits and start with 2 through 9',
    });
  }
  if (body.code != null) {
    const code = String(body.code).trim();
    const duplicateCode = await prisma.itemMaster.findFirst({
      where: { accountId, orgId, code, id: { not: existing.id } },
      select: { id: true },
    });
    if (duplicateCode) return res.status(409).json({ error: `Item code ${code} is already in use` });
  }
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    if (['gstRate', 'salePrice', 'purchasePrice', 'openingQty', 'openingRate', 'reorderLevel'].includes(k)) {
      data[k] = dec(v as number);
    } else if (k === 'name') data[k] = String(v).trim();
    else data[k] = v;
  }

  if (body.openingWarehouseId !== undefined || body.openingBranchId !== undefined) {
    const warehouseId = body.openingWarehouseId === undefined ? existing.openingWarehouseId : body.openingWarehouseId?.trim() || null;
    const location = await openingLocation(req, body.openingBranchId, warehouseId);
    if (location.error) return res.status(location.error.status).json(location.error.body);
    data.openingWarehouseId = warehouseId;
    data.openingBranchId = location.branchId;
  }

  const changes = (['salePrice', 'purchasePrice'] as const).flatMap((field) => {
    if (data[field] === undefined || Number(data[field]) === Number(existing[field])) return [];
    return [{ field, previous: Number(existing[field]), next: Number(data[field]), source: priceSource || 'API update', remarks: priceRemarks || '' }];
  });
  const updated = await prisma.$transaction(async (tx) => {
    const structuralChange = (['code', 'itemType', 'unit', 'trackBy'] as const)
      .some(key => body[key] !== undefined && body[key] !== existing[key]) ||
      (body.openingQty !== undefined && Number(body.openingQty) !== Number(existing.openingQty));
    if (structuralChange && await itemIsUsed(tx, existing)) return 'used' as const;
    const result = await tx.itemMaster.updateMany({
      where: { id: existing.id, accountId, orgId, updatedAt: existing.updatedAt },
      data,
    });
    if (!result.count) return null;
    const fieldChanges = Object.fromEntries(Object.entries(data).flatMap(([field, next]) => {
      const previous = existing[field as keyof typeof existing];
      return String(previous ?? '') === String(next ?? '') ? [] : [[field, { from: previous, to: next }]];
    }));
    if (Object.keys(fieldChanges).length) await tx.auditLog.create({ data: {
      accountId, orgId, branchId: req.tenant!.branchId, createdByUserId: req.auth!.userId,
      entity: 'ITEM_MASTER', entityId: existing.id, action: 'UPDATE', metadata: JSON.stringify({ changes: fieldChanges }),
    } });
    if (changes.length) {
      await tx.auditLog.create({ data: {
        accountId, orgId, branchId: req.tenant!.branchId, createdByUserId: req.auth!.userId,
        entity: 'ITEM_MASTER', entityId: existing.id, action: 'PRICE_CHANGE', metadata: JSON.stringify(changes.map(change => ({ ...change, includedInActivity: true }))),
      } });
    }
    return tx.itemMaster.findUniqueOrThrow({ where: { id: existing.id } });
  });
  if (updated === 'used') return res.status(409).json({ error: 'This item is already in use. Its code, type, unit, tracking and opening stock are locked.' });
  if (!updated) return res.status(409).json({ error: 'Item was updated by another user. Refresh and try again.' });
  res.json({ item: normalize(updated), priceHistoryRecorded: true });
});

itemsRouter.delete('/orgs/:orgId/items/:itemId', DELETE, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.itemMaster.findFirst({
    where: { id: String(req.params.itemId), accountId, orgId },
  });
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  // An item named on a posted document is deactivated, not removed, so the
  // document keeps meaning what it meant.
  const used = await itemIsUsed(prisma, existing);
  if (used) {
    const deactivated = await prisma.$transaction(async tx => {
      const result = await tx.itemMaster.updateMany({ where: { id: existing.id, isActive: true }, data: { isActive: false } });
      if (result.count) await tx.auditLog.create({ data: { accountId, orgId, branchId: req.tenant!.branchId,
        createdByUserId: req.auth!.userId, entity: 'ITEM_MASTER', entityId: existing.id, action: 'UPDATE',
        metadata: JSON.stringify({ changes: { isActive: { from: true, to: false } } }) } });
      return { ...existing, isActive: false };
    });
    return res.json({ ok: true, deactivated: true, item: normalize(deactivated) });
  }

  await prisma.itemMaster.delete({ where: { id: existing.id } });
  res.json({ ok: true, deactivated: false });
});

// ---------------------------------------------------------------------------
// Number series
// ---------------------------------------------------------------------------

const SETTINGS_VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Document Numbering');
const SETTINGS_EDIT = requirePermission('SETTINGS', PermissionAction.EDIT, 'Document Numbering');

const VOUCHER_SERIES_KIND = 'VOUCHER_NUMBER_SERIES';
const voucherFormatSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  name: z.string().trim().min(1).max(120),
  nextNumber: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  digits: z.number().int().min(0).max(10),
  mode: z.enum(['auto', 'manual']).optional(),
  enabled: z.boolean().optional(),
  prefix: z.string().max(120).optional(),
  suffix: z.string().max(120).optional(),
  dateFormat: z.enum(['none', 'yyyy', 'yy', 'yyyy-mm', 'yy-mm', 'fy']).optional(),
  separator: z.enum(['-', '/', '.', '']).optional(),
  resetFrequency: z.enum(['never', 'yearly', 'financial-year', 'monthly']).optional(),
  includeBranchCode: z.boolean().optional(),
  includeDocumentTypeCode: z.boolean().optional(),
  documentTypeCode: z.string().max(40).optional(),
  includeLocationCode: z.boolean().optional(),
  locationCode: z.string().max(40).optional(),
  allowManualOverride: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
const voucherFormatKeySchema = z.enum([
  'invoice', 'estimate', 'bill', 'purchaseOrder', 'debitNote', 'expense', 'creditNote', 'journalEntry',
  'warehouseTransfer', 'branchTransfer', 'salesOrder', 'pos', 'deliveryChallan', 'receipt', 'payment', 'stockAdjustment',
]);

// These formats are reference data for transaction forms. The separate server
// number-series routes continue to own automatic allocation for server-numbered documents.
itemsRouter.get('/orgs/:orgId/voucher-formats', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const rows = await prisma.orgMaster.findMany({
    where: { accountId, orgId, kind: VOUCHER_SERIES_KIND }, orderBy: { createdAt: 'asc' },
  });
  res.json({ formats: rows.map((row) => ({ ...JSON.parse(row.dataJson), updatedAt: row.updatedAt })) });
});

itemsRouter.put('/orgs/:orgId/voucher-formats/:voucherKey', SETTINGS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const voucherKey = voucherFormatKeySchema.parse(req.params.voucherKey);
  const series = voucherFormatSchema.parse(req.body);
  const name = `${voucherKey}:${series.id}`;
  const dataJson = JSON.stringify({ voucherKey, series });
  const row = await prisma.orgMaster.upsert({
    where: { accountId_orgId_kind_name: { accountId, orgId, kind: VOUCHER_SERIES_KIND, name } },
    create: { accountId, orgId, kind: VOUCHER_SERIES_KIND, name, dataJson, createdByUserId: req.auth!.userId },
    update: { dataJson },
  });
  res.json({ format: { voucherKey, series, updatedAt: row.updatedAt } });
});

const seriesSchema = z.object({
  docType: z.string().min(1).max(30),
  name: z.string().min(1).max(60),
  prefix: z.string().max(20).optional(),
  suffix: z.string().max(20).optional(),
  padding: z.number().int().min(1).max(12).optional(),
  nextNumber: z.number().int().min(1).optional(),
  resetPolicy: z.enum(['NEVER', 'FISCAL_YEAR', 'MONTH']).optional(),
  allowManual: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  branchId: z.string().optional().nullable(),
});

const seriesFormatIsTaken = async (orgId: string, docType: string, format: { prefix: string; suffix: string; padding: number; resetPolicy: string }, excludeId?: string) => {
  const rows = await prisma.numberSeries.findMany({ where: { orgId, docType, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { prefix: true, suffix: true, padding: true, resetPolicy: true } });
  return rows.some((row) => row.prefix === format.prefix && row.suffix === format.suffix && row.padding === format.padding && row.resetPolicy === format.resetPolicy);
};

itemsRouter.get('/orgs/:orgId/number-series', SETTINGS_VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const rows = await prisma.numberSeries.findMany({
    where: { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId },
    orderBy: [{ docType: 'asc' }, { isDefault: 'desc' }],
  });
  res.json({ series: rows });
});

itemsRouter.post('/orgs/:orgId/number-series', SETTINGS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = seriesSchema.parse(req.body);
  if (await seriesFormatIsTaken(orgId, body.docType, { prefix: body.prefix ?? '', suffix: body.suffix ?? '', padding: body.padding ?? 5, resetPolicy: body.resetPolicy ?? 'FISCAL_YEAR' })) return res.status(409).json({ error: 'Another series for this document type already uses this format' });

  try {
    const created = await prisma.numberSeries.create({
      data: {
        accountId,
        orgId,
        branchId: body.branchId ?? null,
        docType: body.docType,
        name: body.name.trim(),
        prefix: body.prefix ?? '',
        suffix: body.suffix ?? '',
        padding: body.padding ?? 5,
        nextNumber: body.nextNumber ?? 1,
        resetPolicy: body.resetPolicy ?? 'FISCAL_YEAR',
        allowManual: body.allowManual ?? false,
        isDefault: body.isDefault ?? false,
        isActive: body.isActive ?? true,
        createdByUserId: req.auth!.userId,
      },
    });
    res.status(201).json({ series: created });
  } catch (err: any) {
    if (String(err?.code || '') === 'P2002') {
      return res.status(409).json({ error: 'A series with that name already exists for this document type' });
    }
    throw err;
  }
});

itemsRouter.patch('/orgs/:orgId/number-series/:seriesId', SETTINGS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.numberSeries.findFirst({
    where: { id: String(req.params.seriesId), accountId, orgId },
  });
  if (!existing) return res.status(404).json({ error: 'Series not found' });

  const body = sentOnly(seriesSchema.partial().parse(req.body), req.body);
  if (await seriesFormatIsTaken(orgId, body.docType ?? existing.docType, { prefix: body.prefix ?? existing.prefix, suffix: body.suffix ?? existing.suffix, padding: body.padding ?? existing.padding, resetPolicy: body.resetPolicy ?? existing.resetPolicy }, existing.id)) return res.status(409).json({ error: 'Another series for this document type already uses this format' });
  const updated = await prisma.numberSeries.update({
    where: { id: existing.id },
    data: { ...body, branchId: body.branchId ?? existing.branchId, name: body.name?.trim() ?? existing.name },
  });
  res.json({ series: updated });
});

/** What the next number will be, for a blank form. */
/**
 * Whose next number it is (A-22): whoever may raise that document, or whoever
 * looks after numbering. It used to answer anybody signed in — for any
 * docType at all, creating a numbering series for whatever string was sent.
 */
const SERIES_RAISED_BY: Record<string, Array<[string, string]>> = {
  INVOICE: [['SALES', 'Invoices']],
  POS: [['SALES', 'Invoices']],
  RECEIPT: [['SALES', 'Receipts']],
  ESTIMATE: [['SALES', 'Estimates']],
  SALES_ORDER: [['SALES', 'Sales Orders']],
  CREDIT_NOTE: [['SALES', 'Credit Notes']],
  DELIVERY_CHALLAN: [['SALES', 'Delivery Challans']],
  BILL: [['PURCHASE', 'Bills']],
  PAYMENT: [['PURCHASE', 'Payments']],
  PURCHASE_ORDER: [['PURCHASE', 'Purchase Orders']],
  DEBIT_NOTE: [['PURCHASE', 'Debit Notes']],
  EXPENSE: [['EXPENSES', 'Expenses']],
  JOURNAL: [['ACCOUNTING', 'Journal Entries']],
  TRANSFER: [['INVENTORY', 'Stock Transfer'], ['INVENTORY', 'Inter-branch transfer']],
};

itemsRouter.get('/orgs/:orgId/number-series/next/:docType', async (req, res) => {
  if (!orgOk(req, res)) return;
  const raisedBy = SERIES_RAISED_BY[String(req.params.docType)];
  if (!raisedBy) return res.status(400).json({ error: `Unknown document type: ${String(req.params.docType).slice(0, 40)}` });
  const refused = await authorizeAny(req, [
    ...raisedBy.map(([m, r]) => [m, PermissionAction.CREATE, r] as [string, typeof PermissionAction.CREATE, string]),
    ['SETTINGS', PermissionAction.VIEW, 'Document Numbering'],
  ]);
  if (refused) return res.status(refused.status).json(refused.body);
  const { accountId, orgId, branchId } = req.tenant!;
  await ensureDefaultSeries({ accountId, orgId, branchId, docType: String(req.params.docType), userId: req.auth!.userId });
  const preview = await peekNumber({
    accountId,
    orgId,
    branchId,
    docType: String(req.params.docType),
    userId: req.auth!.userId,
    date: String(req.query.date || new Date().toISOString().slice(0, 10)),
  });
  res.json(preview);
});
