import { evaluateApproval, ApprovalError } from '../services/approvals.js';
import { assertPeriodUnlocked } from '../services/periodLock.js';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext, warehouseRefusal } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { ownDocsWhere } from '../services/access.js';
import { PermissionAction } from '../constants/enums.js';
import { isFeatureEnabled } from '../services/features.js';
import { ensureDefaultSeries, allocateNumber } from '../services/numbering.js';
import { refuseUnknownLineItems } from '../services/lineItems.js';
import { sentOnly } from '../utils/sentOnly.js';
import { resolveDimensionAllocations } from '../services/dimensionAllocation.js';

/**
 * Quote-stage documents: estimates and purchase orders.
 *
 * Deliberately simpler than the purchase-docs surface — these are intentions,
 * not liabilities, so there is no ledger posting, no FX translation and no
 * reversal machinery. What they need from the server is the same thing the
 * money documents needed: to survive the browser profile.
 */
export const quoteDocsRouter = Router();
// Explicit, not inherited: until now this router relied on being mounted
// after purchaseDocs (whose router-level requireAuth ran first on /api).
quoteDocsRouter.use(requireAuth, requireTenantContext);

type QuoteKind = 'ESTIMATE' | 'PURCHASE_ORDER' | 'SALES_ORDER' | 'DELIVERY_CHALLAN';

const CONFIG: Record<
  QuoteKind,
  {
    path: string;
    model: 'estimate' | 'purchaseOrderDoc' | 'salesOrderDoc' | 'deliveryChallan';
    module: string;
    resource: string;
    feature: string;
  }
> = {
  ESTIMATE: { path: 'estimates', model: 'estimate', module: 'SALES', resource: 'Estimates', feature: 'estimates' },
  PURCHASE_ORDER: {
    path: 'purchase-orders',
    model: 'purchaseOrderDoc',
    module: 'PURCHASE',
    resource: 'Purchase Orders',
    feature: 'purchaseOrders',
  },
  SALES_ORDER: {
    path: 'sales-orders',
    model: 'salesOrderDoc',
    module: 'SALES',
    resource: 'Sales Orders',
    feature: 'salesOrders',
  },
  /*
   * A challan is not really a quote-stage document, but it is the same shape —
   * a numbered header, a party, lines, and a status that says whether it has
   * been billed. Giving it its own file would have duplicated the numbering,
   * the permission wiring and the extras handling to no end.
   */
  DELIVERY_CHALLAN: {
    path: 'delivery-challans',
    model: 'deliveryChallan',
    module: 'SALES',
    resource: 'Delivery Challans',
    feature: 'deliveryChallans',
  },
};

// Older clients can still send allocations on non-posting documents.
const withoutAllocations = (value: any) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { dimensions: _legacyAllocation, ...fields } = value;
  return fields;
};

const bodySchema = z.object({
  seriesId: z.string().optional(),
  number: z.string().min(1).optional(),
  date: z.string().min(1),
  validUntil: z.string().optional().nullable(),
  expectedDate: z.string().optional().nullable(),
  partyId: z.string().optional().nullable(),
  partyName: z.string().min(1),
  partyGstin: z.string().optional().nullable(),
  warehouseId: z.string().optional().nullable(),
  subtotal: z.number().optional(),
  gstTotal: z.number().optional(),
  total: z.number().optional(),
  status: z.string().optional(),
  notes: z.string().optional().nullable(),
  items: z.array(z.any().transform(withoutAllocations)).default([]),
  /* Challan only. */
  purpose: z.string().max(30).optional().nullable(),
  ewayBillNo: z.string().max(40).optional().nullable(),
  convertedInvoiceId: z.string().optional().nullable(),
});

const num = (v: any) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const KNOWN_BODY_KEYS = [...Object.keys(bodySchema.shape), 'dimensions'];

/**
 * Fields an entry form collects that the document has no column for.
 * Without this the request schema silently dropped them and a browser that
 * had never seen the document rebuilt it incomplete — the same class of loss
 * that lost batch numbers on bills.
 */
const extrasOf = (body: any) => {
  const known = new Set(KNOWN_BODY_KEYS);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body || {})) {
    if (known.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
};

const spreadExtras = (row: any) => {
  try {
    const parsed = JSON.parse(String(row?.extrasJson || 'null'));
    return parsed && typeof parsed === 'object' ? withoutAllocations(parsed) : {};
  } catch {
    return {};
  }
};

export async function validateDraftDimensions(raw: any, items: any[], scope: { accountId: string; orgId: string; branchId: string }): Promise<string | null> {
  const header = raw?.dimensions;
  const groups = [...(Array.isArray(header) ? header.map((group) => ({ group, amount: 100, location: 'header' })) : []),
    ...items.flatMap((item, index) => Array.isArray(item?.dimensions) ? item.dimensions.map((group: any) => ({ group, amount: Number(item.taxableAmount ?? item.amount ?? Number(item.quantity || 0) * Number(item.rate || 0)), location: `line ${index + 1}` })) : [])];
  if (!groups.length) return null;
  const seen = new Set<string>();
  const settings = await prisma.dimensionSetting.findMany({ where: { accountId: scope.accountId, orgId: scope.orgId, enabled: true } });
  for (const { group, amount, location } of groups) {
    if (!['COST_CENTRE', 'PROFIT_CENTRE'].includes(group?.kind)) return `Invalid centre type on ${location}`;
    const key = `${location}:${group.kind}`;
    if (seen.has(key)) return `Choose ${group.kind} only once on ${location}`;
    seen.add(key);
    const setting = settings.find((row) => row.kind === group.kind);
    if (!setting) return `${group.kind} is not enabled for this company`;
    if (location === 'header' && !setting.headerAllocation) return 'Header allocation is not enabled';
    if (location !== 'header' && !setting.lineAllocation && group.source !== 'HEADER') return 'Line allocation is not enabled';
    if (!setting.multipleAllocations && group.allocations?.length > 1) return 'Multiple allocations are not enabled';
    let resolved;
    try { resolved = resolveDimensionAllocations(amount, group.mode, group.allocations); }
    catch (error: any) { return String(error?.message || error); }
    const centres = await prisma.accountingDimension.findMany({ where: { id: { in: resolved.map((row) => row.dimensionId) }, accountId: scope.accountId, orgId: scope.orgId, kind: group.kind, isActive: true } });
    if (centres.length !== resolved.length || centres.some((centre) => centre.branchId && centre.branchId !== scope.branchId)) return `Choose active centres in this company and branch for ${location}`;
  }
  return null;
}

export { normalize as normalizeQuote };
const normalize = (row: any) => ({
  ...row,
  ...spreadExtras(row),
  extrasJson: undefined,
  subtotal: num(row.subtotal),
  gstTotal: num(row.gstTotal),
  total: num(row.total),
  items: (() => {
    try {
      const parsed = JSON.parse(String(row.itemsJson || '[]'));
      return Array.isArray(parsed) ? parsed.map(withoutAllocations) : [];
    } catch {
      return [];
    }
  })(),
  itemsJson: undefined,
});

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

function register(kind: QuoteKind) {
  const cfg = CONFIG[kind];
  const module = cfg.module === 'PURCHASE' ? 'purchases' : 'sales';
  const table = () => (prisma as any)[cfg.model];

  const featureOn = async (req: any, res: any) => {
    const { accountId, orgId } = req.tenant!;
    if (await isFeatureEnabled(accountId, orgId, cfg.feature)) return true;
    res.status(400).json({ error: `${cfg.resource} are switched off for this company` });
    return false;
  };

  quoteDocsRouter.get(
    `/orgs/:orgId/${cfg.path}`,
    requirePermission(cfg.module, PermissionAction.VIEW, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId, branchId } = req.tenant!;
      const rows = await table().findMany({
        where: { accountId, orgId, branchId, ...ownDocsWhere(req), ...(kind === 'ESTIMATE' ? { status: { not: 'Pending Approval' } } : {}) },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: Math.min(500, Math.max(1, Number(req.query.limit) || 200)),
        skip: Math.max(0, Number(req.query.offset) || 0),
      });
      res.json({ documents: rows.map(normalize) });
    }
  );

  quoteDocsRouter.post(
    `/orgs/:orgId/${cfg.path}`,
    requirePermission(cfg.module, PermissionAction.CREATE, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      if (!(await featureOn(req, res))) return;
      const { accountId, orgId, branchId } = req.tenant!;
      const userId = req.auth!.userId;
      const body = bodySchema.parse(req.body);
      if (kind === 'PURCHASE_ORDER' && req.body.sourceReorderAlert === true) body.status = 'Draft';
      const warehouseRefused = await warehouseRefusal(req, body.warehouseId);
      if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);
      if (await refuseUnknownLineItems(res, req.tenant!.accountId, req.tenant!.orgId, body.items)) return;
      const dimensionError = await validateDraftDimensions(req.body, body.items, { accountId, orgId, branchId });
      if (dimensionError) return res.status(400).json({ error: dimensionError });
      await assertPeriodUnlocked({ accountId, orgId, userId, module, date: body.date });

      const explicitNumber = String(body.number || '').trim();
      if (!explicitNumber) await ensureDefaultSeries({ accountId, orgId, branchId, docType: kind, userId });

      if (body.status === 'Pending Approval') return res.status(400).json({ error: 'The approval policy determines this status.' });
      let approval: Awaited<ReturnType<typeof evaluateApproval>> | undefined;
      let created;
      try { created = await prisma.$transaction(async (tx) => {
        const number = explicitNumber || (await allocateNumber(tx, {
          accountId, orgId, branchId, docType: kind, userId, date: body.date, seriesId: body.seriesId,
        })).number;
        const entry = await (tx as any)[cfg.model].create({
          data: {
            accountId,
            orgId,
            branchId,
            number,
            date: body.date,
            ...(kind === 'ESTIMATE' ? { validUntil: body.validUntil ?? null } : {}),
            ...(kind === 'PURCHASE_ORDER' || kind === 'SALES_ORDER'
              ? { expectedDate: body.expectedDate ?? null, warehouseId: body.warehouseId ?? null }
              : {}),
            ...(kind === 'DELIVERY_CHALLAN'
              ? {
                  warehouseId: body.warehouseId ?? null,
                  purpose: body.purpose || 'SUPPLY',
                  ewayBillNo: body.ewayBillNo ?? null,
                  convertedInvoiceId: body.convertedInvoiceId ?? null,
                }
              : {}),
            partyId: body.partyId ?? null,
            partyName: body.partyName,
            partyGstin: body.partyGstin ?? null,
            subtotal: new Prisma.Decimal(num(body.subtotal).toFixed(2)),
            gstTotal: new Prisma.Decimal(num(body.gstTotal).toFixed(2)),
            total: new Prisma.Decimal(num(body.total).toFixed(2)),
            status: body.status || (kind === 'DELIVERY_CHALLAN' ? 'Open' : 'Draft'),
            notes: body.notes ?? null,
            itemsJson: JSON.stringify(body.items || []),
            extrasJson: extrasOf(req.body),
            createdByUserId: userId,
          },
        });
        if (kind === 'ESTIMATE') {
          approval = await evaluateApproval({ accountId, orgId, branchId, userId, docType: 'QUOTE', docId: entry.id, amount: Number(entry.total) }, tx);
          if (approval.required) return tx.estimate.update({ where: { id: entry.id }, data: { status: 'Pending Approval' } });
        }
        return entry;
      }); } catch (error: any) {
        if (error instanceof ApprovalError) return res.status(error.status).json({ error: error.message });
        if (String(error?.code || '') === 'P2002') return res.status(409).json({ error: `Number is already used for ${cfg.resource} in this company.` });
        throw error;
      }

      await approval?.notifyAfterCommit?.();
      res.status(201).json({ document: normalize(created), ...(approval?.required ? { approval: { required: true, rule: approval.ruleName } } : {}) });
    }
  );

  quoteDocsRouter.patch(
    `/orgs/:orgId/${cfg.path}/:docId`,
    requirePermission(cfg.module, PermissionAction.EDIT, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId } = req.tenant!;
      const doc = await table().findFirst({ where: { id: String(req.params.docId), accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) } });
      if (!doc) return res.status(404).json({ error: `${cfg.resource} not found` });
      if (doc.status === 'Pending Approval' || req.body.status === 'Pending Approval') return res.status(409).json({ error: 'A quotation under review cannot be edited.' });
      await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module, date: doc.date });
      const body = sentOnly(bodySchema.partial().parse(req.body), req.body);
      if (body.date && body.date !== doc.date) await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module, date: body.date });
      const isReorderDraft = kind === 'PURCHASE_ORDER' && doc.status === 'Draft' && (
        spreadExtras(doc).sourceReorderAlert === true || /^Auto-drafted from reorder alert/i.test(doc.notes || '') ||
        (!doc.partyId && doc.partyName === 'To be decided')
      );
      if (isReorderDraft && body.status && !['draft', 'cancelled'].includes(body.status.trim().toLowerCase())) {
        const vendorId = body.partyId === undefined ? doc.partyId : body.partyId;
        const vendor = await prisma.party.findFirst({
          where: { id: vendorId || '', accountId, orgId, isActive: true, partyType: { in: ['VENDOR', 'BOTH'] } },
          select: { name: true },
        });
        if (!vendor || !(num(body.total ?? doc.total) > 0)) {
          return res.status(400).json({ error: 'Choose a vendor and enter an order amount before submitting.' });
        }
        body.partyName = vendor.name;
      }
      if ((kind === 'SALES_ORDER' || kind === 'PURCHASE_ORDER') && body.warehouseId !== undefined) {
        const warehouseRefused = await warehouseRefusal(req, body.warehouseId);
        if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);
      }
      if (body.items !== undefined && (await refuseUnknownLineItems(res, req.tenant!.accountId, req.tenant!.orgId, body.items))) return;
      const dimensionError = req.body.items !== undefined || req.body.dimensions !== undefined
        ? await validateDraftDimensions(req.body, body.items ?? [], { accountId, orgId, branchId: doc.branchId }) : null;
      if (dimensionError) return res.status(400).json({ error: dimensionError });

      let approval: Awaited<ReturnType<typeof evaluateApproval>> | undefined;
      let updated;
      try {
        updated = await prisma.$transaction(async tx => {
        const entry = await (tx as any)[cfg.model].update({
        where: { id: doc.id, updatedAt: doc.updatedAt },
        data: {
          ...(body.date !== undefined ? { date: body.date } : {}),
          ...(kind === 'ESTIMATE' && body.validUntil !== undefined ? { validUntil: body.validUntil } : {}),
          ...(kind === 'SALES_ORDER' || kind === 'PURCHASE_ORDER' ? {
            ...(body.expectedDate !== undefined ? { expectedDate: body.expectedDate } : {}),
            ...(body.warehouseId !== undefined ? { warehouseId: body.warehouseId } : {}),
            ...(kind === 'PURCHASE_ORDER' && body.partyId !== undefined ? { partyId: body.partyId } : {}),
          } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.partyName !== undefined ? { partyName: body.partyName } : {}),
          ...(body.notes !== undefined ? { notes: body.notes ?? null } : {}),
          ...(body.subtotal !== undefined ? { subtotal: new Prisma.Decimal(num(body.subtotal).toFixed(2)) } : {}),
          ...(body.gstTotal !== undefined ? { gstTotal: new Prisma.Decimal(num(body.gstTotal).toFixed(2)) } : {}),
          ...(body.total !== undefined ? { total: new Prisma.Decimal(num(body.total).toFixed(2)) } : {}),
          ...(body.items !== undefined ? { itemsJson: JSON.stringify(body.items || []) } : {}),
          /*
           * The challan's own fields. `convertedInvoiceId` matters most: it is
           * what stops the same consignment being billed twice, and holding it
           * only in the browser meant the guard vanished on another device.
           */
          ...(kind === 'DELIVERY_CHALLAN'
            ? {
                ...(body.purpose !== undefined ? { purpose: body.purpose || 'SUPPLY' } : {}),
                ...(body.ewayBillNo !== undefined ? { ewayBillNo: body.ewayBillNo ?? null } : {}),
                ...(body.convertedInvoiceId !== undefined
                  ? { convertedInvoiceId: body.convertedInvoiceId ?? null }
                  : {}),
              }
            : {}),
          extrasJson: extrasOf({ ...spreadExtras(doc), ...req.body }),
        },
      });
        if (kind === 'ESTIMATE' && !['Cancelled','Converted'].includes(entry.status)) {
          approval = await evaluateApproval({ accountId, orgId, branchId: doc.branchId, userId: req.auth!.userId, docType: 'QUOTE', docId: entry.id, amount: Number(entry.total) }, tx);
          if (approval.required) return tx.estimate.update({ where: { id: entry.id }, data: { status: 'Pending Approval' } });
        }
        return entry;
      });
      } catch (error) {
        if (error instanceof ApprovalError) return res.status(error.status).json({ error: error.message });
        throw error;
      }
      await approval?.notifyAfterCommit?.();
      res.json({ document: normalize(updated), ...(approval?.required ? { approval: { required: true, rule: approval.ruleName } } : {}) });
    }
  );

  quoteDocsRouter.delete(
    `/orgs/:orgId/${cfg.path}/:docId`,
    requirePermission(cfg.module, PermissionAction.DELETE, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId } = req.tenant!;
      const doc = await table().findFirst({ where: { id: String(req.params.docId), accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) } });
      if (!doc) return res.status(404).json({ error: `${cfg.resource} not found` });
      await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module, date: doc.date });
      if (doc.status === 'Pending Approval') return res.status(409).json({ error: 'A quotation under review cannot be deleted.' });
      await table().delete({ where: { id: doc.id, updatedAt: doc.updatedAt } });
      res.json({ ok: true });
    }
  );
}

(['ESTIMATE', 'PURCHASE_ORDER', 'SALES_ORDER', 'DELIVERY_CHALLAN'] as QuoteKind[]).forEach(register);
