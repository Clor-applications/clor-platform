import { booksGstExportRoute } from './complianceGst.js';
import type { Prisma } from '@prisma/client';
import { checkDocTotals, totalsRefusal } from '../services/docTotals.js';
import { actorFrom } from '../services/credentials.js';
import { invoiceStatusChanged, revokeInvoiceLink } from '../services/shareLinks.js';
import { Router, type Request } from 'express';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext, warehouseRefusal } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { ensureLedgerSetup, invoicePostingLines, otherChargesFromExtras, postEntry, reverseEntry } from '../services/ledger.js';
import { PosCheckoutError, assertPosSaleCancellable } from '../services/posCheckout.js';
import { recalcDocumentSettlement } from '../services/settlement.js';
import { MutationBlocked, assertInvoiceMutationAllowed } from '../services/invoiceMutation.js';
import { allowsEntity, filterFieldsByLevel, levelFor, ownDocsWhere, resolveUserPermissions, accessForRequest } from '../services/access.js';
import { ApprovalError, evaluateApproval, isPending } from '../services/approvals.js';
import { fieldsFor } from '../constants/permissionCatalog.js';
import { dueDateFor } from './parties.js';
import { allocateNumber, ensureDefaultSeries } from '../services/numbering.js';
import { isFeatureEnabled } from '../services/features.js';
import { FxError, baseCurrencyFor, isBase, rateFor, toBase } from '../services/fx.js';
import { SettledDocument, assertInvoiceCancellable } from '../services/settledDocGuard.js';
import { refuseUnknownLineItems } from '../services/lineItems.js';
import { InsufficientStock, withStockCheck } from '../services/stockLedger.js';
import { assertPeriodUnlocked } from '../services/periodLock.js';
import { reportError } from '../utils/log.js';
import { irnUnsettled } from '../services/irnRegistration.js';
import { sentOnly } from '../utils/sentOnly.js';

/** An invoice's stored lines, or none if the text is not a list. */
const safeParseLines = (json: string | null | undefined): unknown[] => {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
import { toBaseDimensionGroups } from '../services/dimensionCurrency.js';

export const invoicesRouter = Router();
invoicesRouter.use(requireAuth, requireTenantContext);
booksGstExportRoute(invoicesRouter);

const INVOICE_MODULE = 'SALES';
const INVOICE_SUBMODULE = 'Invoices';

const invoiceDimensionSchema = z.object({
  kind: z.enum(['COST_CENTRE', 'PROFIT_CENTRE']),
  mode: z.enum(['percentage', 'amount']),
  allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().optional(), amount: z.number().optional() })).min(1),
  source: z.enum(['MANUAL', 'HEADER']).optional(),
  sourceLineKey: z.string().max(100).optional(),
});

const invoiceItemSchema = z.object({
  itemId: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .optional()
    .nullable(),
  description: z.string().optional().nullable(),
  quantity: z.number().optional().nullable(),
  rate: z.number().optional().nullable(),
  gstRate: z.number().optional().nullable(),
  hsnSac: z.string().optional().nullable(),
  amount: z.number().optional().nullable(),
  taxableAmount: z.number().optional().nullable(),
  gstAmount: z.number().optional().nullable(),
  cgstAmount: z.number().optional().nullable(),
  sgstAmount: z.number().optional().nullable(),
  igstAmount: z.number().optional().nullable(),
  lineTotal: z.number().optional().nullable(),
  taxType: z.string().optional().nullable(),
  // Batch-tracked lines carry their batch identity; without these the
  // write-through dropped them and hydration lost batch detail.
  batchId: z.union([z.string(), z.number()]).optional().nullable(),
  batchNo: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  serials: z.array(z.string()).optional(),
  // Line discounts (same silent-strip class as batch fields).
  discountPct: z.union([z.string(), z.number()]).optional().nullable(),
  discountAmount: z.union([z.string(), z.number()]).optional().nullable(),
  discountManual: z.boolean().optional(),
  dimensions: z.array(invoiceDimensionSchema).max(2).optional(),
});

const invoiceUpsertSchema = z.object({
  branchId: z.string().min(1).optional(),
  seriesId: z.string().optional().nullable(),
  warehouseId: z.string().optional().nullable(),
  // Omit to have the server allocate from the series.
  number: z.string().min(1).optional(),
  date: z.string().min(1),
  dueDate: z.string().optional().nullable(),
  refNo: z.string().optional().nullable(),
  refDate: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  customerName: z.string().min(1),
  /// Omit for the base currency.
  currency: z.string().length(3).optional(),
  exchangeRate: z.number().positive().optional(),
  customerGstin: z.string().optional().nullable(),
  placeOfSupplyState: z.string().optional().nullable(),
  taxType: z.string().optional().nullable(),
  reverseCharge: z.boolean().optional(),
  subtotal: z.number().optional(),
  cgstTotal: z.number().optional(),
  sgstTotal: z.number().optional(),
  igstTotal: z.number().optional(),
  gstTotal: z.number().optional(),
  total: z.number().optional(),
  paidAmount: z.number().optional(),
  status: z.string().optional(),
  sourceEstimateId: z.string().optional().nullable(),
  notesText: z.string().optional(),
  customFields: z.record(z.string(), z.any()).optional(),
  // Everything the entry forms collect that has no column of its own. Kept
  // together so the server stops silently discarding them.
  salesmanId: z.union([z.string(), z.number()]).optional().nullable(),
  costCenterId: z.union([z.string(), z.number()]).optional().nullable(),
  dimensions: z.array(invoiceDimensionSchema.refine((group) => group.mode === 'percentage', 'Use percentage allocations at invoice header')).max(2).optional(),
  invoiceDiscountType: z.string().optional().nullable(),
  invoiceDiscountValue: z.union([z.string(), z.number()]).optional().nullable(),
  invoiceDiscountApplied: z.number().optional().nullable(),
  otherCharges: z.array(z.record(z.string(), z.any())).optional(),
  otherChargesTotal: z.number().optional().nullable(),
  shipToAddressId: z.union([z.string(), z.number()]).optional().nullable(),
  sourceChallanId: z.union([z.string(), z.number()]).optional().nullable(),
  sourceSalesOrderId: z.union([z.string(), z.number()]).optional().nullable(),
  posSale: z.boolean().optional(),
  tender: z.string().optional().nullable(),
  customerMobile: z.string().optional().nullable(),
  /// e-invoice supply type when the buyer alone does not decide it (deemed export, SEZ or export with/without IGST).
  supplyType: z.enum(['B2B', 'SEZWP', 'SEZWOP', 'EXPWP', 'EXPWOP', 'DEXP']).optional().nullable(),
  items: z.array(invoiceItemSchema).default([]),
});

/** The extras, as stored: absent keys stay absent rather than becoming nulls. */
const EXTRA_KEYS = [
  'notesText',
  'customFields',
  'salesmanId',
  'costCenterId',
  'dimensions',
  'invoiceDiscountType',
  'invoiceDiscountValue',
  'invoiceDiscountApplied',
  'otherCharges',
  'otherChargesTotal',
  'shipToAddressId',
  'sourceChallanId',
  'sourceSalesOrderId',
  'posSale',
  'tender',
  'customerMobile',
  'supplyType',
] as const;

/** The fields that carry a document's lines and figures: an edit that sends any of them is checked whole. */
const FIGURE_KEYS = ['items', 'subtotal', 'cgstTotal', 'sgstTotal', 'igstTotal', 'gstTotal', 'total', 'otherCharges', 'otherChargesTotal', 'invoiceDiscountApplied'] as const;

const extrasFrom = (body: any) => {
  const out: Record<string, unknown> = {};
  for (const k of EXTRA_KEYS) {
    if (body?.[k] !== undefined && body?.[k] !== null && body?.[k] !== '') out[k] = body[k];
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
};

/**
 * Extras survive a partial edit.
 *
 * `extrasFrom` builds the blob from scratch out of whatever the body carries,
 * which is right on create and wrong on a patch — a request naming only a note
 * would drop the salesman, the cost centre and the ship-to address that were
 * stored beside it. Only the keys the caller actually sent are replaced.
 */
const mergedExtras = (currentJson: string | null, body: any, sent: Set<string>) => {
  let current: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(currentJson || '{}');
    if (parsed && typeof parsed === 'object') current = parsed as Record<string, unknown>;
  } catch {
    current = {};
  }
  for (const k of EXTRA_KEYS) {
    if (!sent.has(k)) continue;
    const v = body?.[k];
    if (v === undefined || v === null || v === '') delete current[k];
    else current[k] = v;
  }
  return Object.keys(current).length ? JSON.stringify(current) : null;
};

/** Draft and Cancelled are not in the books; Pending Approval is posted when it is released (governance.ts). */
const inBooks = (status: unknown) => !['draft', 'cancelled', 'pending approval'].includes(String(status || '').trim().toLowerCase());

/**
 * Post an invoice, as it is stored, to the ledger.
 *
 * Used when it is raised as issued, when a draft is finalised and when a
 * cancelled invoice is put back. Until 17 Nov 2026 only raising posted, and it
 * posted drafts too: a draft's sale and output GST were in the books before
 * anything was issued, a recurring draft (made by the schedule, not by this
 * route) never reached them at all, and an invoice put back from Cancelled
 * kept its reversal and stayed out for good.
 */
export async function postInvoice(row: any, userId: string, tx?: Prisma.TransactionClient) {
  if (!tx) await ensureLedgerSetup(row.accountId, row.orgId, userId);
  const fxRate = Number(row.exchangeRate) > 0 ? Number(row.exchangeRate) : 1;
  const extras = JSON.parse(row.extrasJson || '{}');
  await postEntry({
    accountId: row.accountId,
    orgId: row.orgId,
    branchId: row.branchId,
    userId,
    date: String(row.date).trim(),
    journalCode: 'SAL',
    narration: `Invoice ${row.number} - ${String(row.customerName || '').trim()}` + (fxRate === 1 ? '' : ` (${row.currency} at ${fxRate})`),
    sourceDocType: 'INVOICE',
    sourceDocId: row.id,
    lines: invoicePostingLines({
      customerId: row.customerId ?? null,
      customerName: row.customerName,
      subtotal: toBase(Number(row.subtotal ?? 0), fxRate),
      cgstTotal: toBase(Number(row.cgstTotal ?? 0), fxRate),
      sgstTotal: toBase(Number(row.sgstTotal ?? 0), fxRate),
      igstTotal: toBase(Number(row.igstTotal ?? 0), fxRate),
      total: toBase(Number(row.total ?? 0), fxRate),
      otherChargesTotal: toBase(otherChargesFromExtras(row.extrasJson), fxRate),
      reverseCharge: Boolean(row.reverseCharge),
      warehouseId: row.warehouseId,
      salespersonId: extras.salesmanId == null ? null : String(extras.salesmanId),
      dimensions: extras.dimensions,
      items: safeParseLines(row.itemsJson).map((raw) => {
        const item = raw as any;
        const amount = Number(item.taxableAmount ?? item.amount ?? Number(item.quantity || 0) * Number(item.rate || 0));
        const baseAmount = toBase(amount, fxRate);
        return { ...item, itemId: item.itemId == null ? null : String(item.itemId), taxableAmount: baseAmount, dimensions: toBaseDimensionGroups(item.dimensions, amount, baseAmount, fxRate) };
      }),
    }),
  }, tx);
}

const statusSchema = z.object({
  status: z.string().min(1),
  paidAmount: z.number().optional(),
});

/*
 * Money arrives as a Prisma Decimal now that these rows are read through the
 * client rather than as raw SQL. Decimal converts through Number cleanly; the
 * signature is widened rather than the values cast, so the next Decimal that
 * turns up here is handled rather than silently coerced at the call site.
 */
const toNumber = (v: number | string | { toString(): string } | null | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const normalizeInvoiceResponse = (row: any) => {
  let items: any[] = [];
  try {
    const parsed = JSON.parse(String(row?.itemsJson || '[]'));
    if (Array.isArray(parsed)) items = parsed;
  } catch {
    items = [];
  }

  return {
    id: row.id,
    accountId: row.accountId,
    orgId: row.orgId,
    branchId: row.branchId,
    warehouseId: row.warehouseId || '',
    number: row.number,
    date: row.date,
    dueDate: row.dueDate || '',
    refNo: row.refNo || '',
    refDate: row.refDate || '',
    customerId: row.customerId || '',
    customerName: row.customerName || '',
    customerGstin: row.customerGstin || '',
    placeOfSupplyState: row.placeOfSupplyState || '',
    taxType: row.taxType || '',
    reverseCharge: !!row.reverseCharge,
    subtotal: toNumber(row.subtotal),
    cgstTotal: toNumber(row.cgstTotal),
    sgstTotal: toNumber(row.sgstTotal),
    igstTotal: toNumber(row.igstTotal),
    gstTotal: toNumber(row.gstTotal),
    total: toNumber(row.total),
    paidAmount: toNumber(row.paidAmount),
    status: row.status || 'Draft',
    sourceEstimateId: row.sourceEstimateId || null,
    ...(() => {
      try {
        const parsed = JSON.parse(String(row?.extrasJson || 'null'));
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    })(),
    items,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

// Financial fields whose changes are recorded field-by-field in AuditLog.
const AUDITED_FIELDS = [
  'number', 'date', 'dueDate', 'customerId', 'customerName', 'customerGstin',
  'placeOfSupplyState', 'taxType', 'reverseCharge', 'subtotal', 'cgstTotal',
  'sgstTotal', 'igstTotal', 'gstTotal', 'total', 'paidAmount', 'status',
  'warehouseId', 'itemsJson',
] as const;

/**
 * An invoice that was raised, recorded.
 *
 * The trail carried edits, status changes and deletions and not the creation
 * itself — so a document appearing out of nowhere, which is the first thing an
 * auditor asks about, had no entry at all. There is nothing to diff on a
 * create, so this records what the document was raised as.
 */
async function auditInvoiceCreated(req: Request, row: any) {
  const status = String(row?.status || '').toLowerCase();
  const event = status === 'draft' ? 'saved as draft' : status === 'pending approval' ? 'submitted for approval' : 'issued';
  try {
    /* Written by name here; the general recorder (auditMutations) leaves it. */
    if (req.res) req.res.locals.audited = true;
    await platformPrisma.auditLog.create({
      data: {
        accountId: req.tenant!.accountId,
        orgId: req.tenant!.orgId,
        branchId: req.tenant!.branchId,
        entity: 'INVOICE',
        entityId: String(row?.id || ''),
        action: 'CREATE',
        message: `Invoice ${row?.number || ''} ${event} for ${row?.customerName || 'a customer'} (total ${toNumber(row?.total)})`,
        metadata: JSON.stringify({
          number: row?.number,
          date: row?.date,
          customerName: row?.customerName,
          total: toNumber(row?.total),
          status: row?.status,
        }),
        createdByUserId: req.auth!.userId,
      },
    });
  } catch {
    // Same rule as every other write here: the trail never fails the request.
    // An invoice that saved and went unlogged is bad; an invoice refused
    // because the log was busy is worse.
  }
}

/** Write a per-field diff of an invoice mutation. Never fails the request. */
async function auditInvoiceChange(
  req: Request,
  action: 'UPDATE' | 'STATUS' | 'DELETE',
  before: any,
  after: any | null,
) {
  try {
    const issued = action === 'STATUS' && ['draft', 'pending approval'].includes(String(before?.status || '').toLowerCase()) && inBooks(after?.status);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (after) {
      for (const f of AUDITED_FIELDS) {
        const a = before?.[f];
        const b = after?.[f];
        // Decimal columns come back as objects/strings; compare numerically
        // when both sides are numeric, as strings otherwise.
        const bothNumeric =
          a !== null && a !== undefined && a !== '' && !isNaN(Number(a)) &&
          b !== null && b !== undefined && b !== '' && !isNaN(Number(b));
        const same = bothNumeric ? toNumber(a) === toNumber(b) : String(a ?? '') === String(b ?? '');
        if (!same) changes[f] = { from: a ?? null, to: b ?? null };
      }
      if (!Object.keys(changes).length) return;
    }
    /* Written by name here; the general recorder (auditMutations) leaves it. */
    if (req.res) req.res.locals.audited = true;
    await platformPrisma.auditLog.create({
      data: {
        accountId: req.tenant!.accountId,
        orgId: req.tenant!.orgId,
        branchId: req.tenant!.branchId,
        entity: 'INVOICE',
        entityId: String(before?.id || ''),
        action,
        message:
          action === 'DELETE'
            ? `Invoice ${before?.number || ''} deleted (total ${toNumber(before?.total)})`
            : `Invoice ${before?.number || ''} ${issued ? 'issued' : action === 'STATUS' ? 'status changed' : 'edited'}`,
        metadata: JSON.stringify(after ? { changes } : { number: before?.number, total: toNumber(before?.total) }),
        createdByUserId: req.auth!.userId,
      },
    });
  } catch {
    // Audit is best-effort; the financial write itself already succeeded.
  }
}

invoicesRouter.get('/orgs/:orgId/invoices', requirePermission(INVOICE_MODULE, PermissionAction.VIEW, INVOICE_SUBMODULE), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const branchId = req.tenant!.branchId;
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  // Typed + bounded: ?limit (default 500, max 1000) and ?offset page through
  // large books instead of returning every row ever written (S-3/C-9).
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 500));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const rows = await prisma.invoice.findMany({
    where: { accountId, orgId, branchId, ...ownDocsWhere(req) },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
    skip: offset,
  });

  res.json({ invoices: rows.map((r: any) => normalizeInvoiceResponse(r)) });
});

invoicesRouter.post('/orgs/:orgId/invoices', requirePermission(INVOICE_MODULE, PermissionAction.CREATE, INVOICE_SUBMODULE), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const userId = req.auth!.userId;
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const parsed = invoiceUpsertSchema.parse(req.body);
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'sales', date: parsed.date });
  const branchId = String(parsed.branchId || req.tenant!.branchId || '').trim();
  if (!branchId) return res.status(400).json({ error: 'Missing branchId' });
  if (await refuseUnknownLineItems(res, accountId, orgId, parsed.items)) return;
  const warehouseRefused = await warehouseRefusal(req, parsed.warehouseId);
  if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);

  // Document restrictions: a user limited to certain customers may not raise an
  // invoice for anyone else.
  const userPerms = await resolveUserPermissions(accountId, orgId, userId);
  if (!allowsEntity(userPerms, 'CUSTOMER', parsed.customerId)) {
    return res.status(403).json({ error: 'You are not permitted to raise documents for this customer' });
  }

  // Field-level permissions: silently drop fields above the caller's level
  // rather than failing the whole request, as ERPNext does.
  const access = await accessForRequest(req, branchId);
  const grantedLevel = levelFor(access, INVOICE_MODULE, INVOICE_SUBMODULE, PermissionAction.CREATE);
  const { value: body, stripped } = filterFieldsByLevel(
    parsed,
    fieldsFor(INVOICE_MODULE, INVOICE_SUBMODULE),
    grantedLevel
  );

  // Requirement 12: the due date comes from the customer's payment terms, on
  // the server, so it cannot be quietly extended in the browser.
  // Gated on the paymentTerms feature: an org that switches it off keeps the
  // due date the operator typed instead of having it recomputed underneath
  // them.
  let resolvedDueDate = String(body.dueDate || '').trim() || null;
  if (body.customerId && (await isFeatureEnabled(accountId, orgId, 'paymentTerms'))) {
    const party = await prisma.party.findFirst({
      where: { id: String(body.customerId), accountId, orgId },
      select: { paymentTermDays: true },
    });
    if (party && party.paymentTermDays > 0) {
      resolvedDueDate = dueDateFor(String(body.date).trim(), party.paymentTermDays) || resolvedDueDate;
    }
  }

  /* The figures must agree with the lines before anything is kept, and before a number is taken for it. */
  const totalsProblem = checkDocTotals({ ...(body as any), reverseCharge: Boolean((body as any).reverseCharge) });
  if (totalsProblem) return res.status(422).json(totalsRefusal(totalsProblem));

  /* The currency and rate are checked before a number is taken, so a refusal here leaves no gap in the series. */
  const baseCurrency = await baseCurrencyFor(accountId, orgId);
  const multiCurrencyOn = await isFeatureEnabled(accountId, orgId, 'multiCurrency');
  const docCurrency = multiCurrencyOn ? String(body.currency || baseCurrency).toUpperCase() : baseCurrency;
  const fxRate = isBase(docCurrency, baseCurrency) ? 1 : Number(body.exchangeRate || 0);
  if (!isBase(docCurrency, baseCurrency) && !(fxRate > 0)) {
    return res.status(400).json({ error: `Invoice not saved: Enter the conversion rate from ${docCurrency} to ${baseCurrency}` });
  }

  // Requirement 2: the number comes from the configured series, allocated on
  // the server. Two browsers cannot mint the same one. It is taken in the same
  // transaction as the invoice is kept (audit, 17 Nov 2026): a save refused for
  // stock or anything else rolls the series back too, so no number goes missing.
  const status = String(body.status || 'Draft').trim() || 'Draft';
  let invoiceNumber = String(body.number || '').trim();
  const typedNumber = Boolean(invoiceNumber);
  if (!typedNumber) await ensureDefaultSeries({ accountId, orgId, branchId, docType: 'INVOICE', userId });

  const id = randomUUID();
  try {
    /*
     * Prisma's own create rather than raw SQL.
     *
     * The placeholders below were SQLite's `?`, which Postgres does not accept,
     * and the duplicate-number check read SQLite's error text. Prisma writes
     * the right placeholder for whichever datasource is configured and reports
     * a duplicate as P2002 either way, so this is the change that lets the
     * provider move at all.
     */
    /* Under the stock check: the items are held, and a sale that would take
       a warehouse below nothing is refused before it is kept. */
    await prisma.$transaction(async (tx) => {
      if (!typedNumber) {
        invoiceNumber = (
          await allocateNumber(tx, { accountId, orgId, branchId, docType: 'INVOICE', userId, date: String(body.date).trim(), seriesId: body.seriesId || null })
        ).number;
      }
      return withStockCheck(tx, { orgId, lines: inBooks(status) ? body.items : [], warehouseId: body.warehouseId }, () =>
        tx.invoice.create({
      data: {
        id,
        accountId,
        orgId,
        branchId,
        warehouseId: String(body.warehouseId || '').trim() || null,
        number: invoiceNumber,
        date: String(body.date).trim(),
        dueDate: resolvedDueDate,
        refNo: String(body.refNo || '').trim() || null,
        refDate: String(body.refDate || '').trim() || null,
        customerId: String(body.customerId || '').trim() || null,
        customerName: String(body.customerName || '').trim(),
        customerGstin: String(body.customerGstin || '').trim() || null,
        placeOfSupplyState: String(body.placeOfSupplyState || '').trim() || null,
        taxType: String(body.taxType || '').trim() || null,
        reverseCharge: Boolean(body.reverseCharge),
        subtotal: body.subtotal ?? 0,
        cgstTotal: body.cgstTotal ?? 0,
        sgstTotal: body.sgstTotal ?? 0,
        igstTotal: body.igstTotal ?? 0,
        gstTotal: body.gstTotal ?? 0,
        total: body.total ?? 0,
        paidAmount: body.paidAmount ?? 0,
        status: status.toLowerCase() === 'draft' ? 'Draft' : status,
        sourceEstimateId: String(body.sourceEstimateId || '').trim() || null,
        itemsJson: JSON.stringify(body.items || []),
        extrasJson: extrasFrom(body),
        createdByUserId: userId,
        currency: docCurrency,
        exchangeRate: fxRate,
        baseTotal: toBase(Number(body.total ?? 0), fxRate),
      },
        })
      );
    });
  } catch (e: any) {
    if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
    // P2002 is Prisma's duplicate, whatever the database calls it. The string
    // this used to match was SQLite's own wording.
    if (String(e?.code) === 'P2002') {
      return res.status(409).json({ error: 'That invoice number is already used. Numbers are unique across every branch.' });
    }
    throw e;
  }

  const row = await prisma.invoice.findUnique({ where: { id } });
  if (!row) return res.status(500).json({ error: 'Failed to create invoice' });

  // The currency and rate were fixed on the document as it was kept, before any approval hold,
  // so an approver's release posts the same translated amounts.

  /* A draft is not issued, so it is not in the books: it is posted when it is finalised (the status route). */
  if (String(row.status).trim().toLowerCase() === 'draft') {
    await auditInvoiceCreated(req, row);
    return res.status(201).json({ invoice: normalizeInvoiceResponse(row), strippedFields: stripped });
  }

  // Approval thresholds are evaluated before anything reaches the ledger: an
  // invoice awaiting sign-off must not appear in the books.
  let approval;
  try {
    approval = await evaluateApproval({
      accountId, orgId, branchId, userId, docType: 'INVOICE', docId: id,
      amount: Number(body.total ?? 0),
    });
  } catch (e: any) {
    await prisma.invoice.delete({ where: { id } });
    if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
    throw e;
  }

  if (approval.required) {
    await prisma.invoice.update({ where: { id }, data: { status: 'Pending Approval' } });
    const held = await prisma.invoice.findUnique({ where: { id } });
    await auditInvoiceCreated(req, held);
    return res.status(201).json({
      invoice: normalizeInvoiceResponse(held),
      approval: { required: true, rule: approval.ruleName },
      strippedFields: stripped,
    });
  }

  if (!inBooks(row.status)) {
    await auditInvoiceCreated(req, row);
    return res.status(201).json({ invoice: normalizeInvoiceResponse(row), strippedFields: stripped });
  }

  // Post the invoice to the general ledger. A failure here is not silent: the
  // invoice row is removed so the books and the document list cannot diverge.
  // The ledger is kept in one currency: postInvoice translates at the rate
  // stored on the invoice.
  try {
    /* Read again: the currency and its rate were saved after `row` was read, and posting from the earlier copy booked a foreign invoice at face value. */
    await postInvoice((await prisma.invoice.findUnique({ where: { id } })) ?? row, userId);
  } catch (e: any) {
    await prisma.invoice.delete({ where: { id } });
    /*
     * The ledger's own refusals carry a status and say what to fix. Anything
     * else is ours, and its text (a database error, say) is not for the
     * person saving the invoice: log it, answer plainly, give the request id.
     */
    if (e?.status) return res.status(Number(e.status)).json({ error: `Invoice not saved: ${String(e.message || e)}` });
    reportError(e, req);
    return res.status(500).json({ error: 'Invoice not saved. Please try again; if it keeps failing, contact support.', requestId: res.getHeader('X-Request-Id') || undefined });
  }

  await auditInvoiceCreated(req, row);
  res.status(201).json({ invoice: normalizeInvoiceResponse(row), strippedFields: stripped });
});


/**
 * Settlement belongs to the allocations, not to whatever the caller sent.
 *
 * A browser holding a stale `paidAmount` used to be able to write it back over
 * a value the receipts had already decided. So once an invoice has been
 * settled by anything, its own allocations get the last word.
 *
 * Only once it has been settled, though: an invoice carrying an opening
 * balance from an import has no allocations behind it, and recomputing that to
 * zero would erase a real figure this phase is not meant to touch.
 */
async function reassertSettlement(accountId: string, orgId: string, invoiceId: string) {
  const allocated = await prisma.paymentAllocation.count({
    where: { accountId, orgId, docType: 'INVOICE', docId: invoiceId },
  });
  if (!allocated) return;
  await recalcDocumentSettlement(prisma, { accountId, orgId, docType: 'INVOICE', docId: invoiceId });
}

invoicesRouter.patch('/orgs/:orgId/invoices/:invoiceId', requirePermission(INVOICE_MODULE, PermissionAction.EDIT, INVOICE_SUBMODULE), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const invoiceId = String(req.params.invoiceId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const existing = await prisma.invoice.findFirst({
    where: { id: invoiceId, accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) },
  });
  if (!existing) return res.status(404).json({ error: 'Invoice not found' });

  /*
   * What the caller actually sent, before Zod fills in its defaults.
   *
   * This used to write every column from the parsed body with `?? 0` behind
   * it, so a request carrying nothing but a note set subtotal, every tax total
   * and the invoice total to zero — while the ledger, which this route never
   * touched, kept the original figures. An omitted field now keeps what is
   * stored, which is what makes this a PATCH rather than a replace.
   */
  const sent = new Set(Object.keys((req.body ?? {}) as Record<string, unknown>));
  const parsedPatch = sentOnly(invoiceUpsertSchema.partial().parse(req.body), req.body);
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'sales', date: existing.date });
  if (parsedPatch.date && parsedPatch.date !== existing.date) await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'sales', date: parsedPatch.date });
  if (parsedPatch.items !== undefined && (await refuseUnknownLineItems(res, accountId, orgId, parsedPatch.items))) return;
  if (parsedPatch.warehouseId !== undefined && (parsedPatch.warehouseId || null) !== (existing.warehouseId || null)) {
    const warehouseRefused = await warehouseRefusal(req, parsedPatch.warehouseId);
    if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);
  }
  const editAccess = await accessForRequest(req, req.tenant!.branchId);
  const { value: body, stripped } = filterFieldsByLevel(
    parsedPatch,
    fieldsFor(INVOICE_MODULE, INVOICE_SUBMODULE),
    levelFor(editAccess, INVOICE_MODULE, INVOICE_SUBMODULE, PermissionAction.EDIT)
  );

  if (await isPending(accountId, orgId, 'INVOICE', existing.id)) {
    return res.status(409).json({ error: 'This invoice is awaiting approval and cannot be edited' });
  }

  /* An invoice that has reached the books is no longer financially editable.
     Nothing is written if this throws. */
  try {
    await assertInvoiceMutationAllowed({ existing: existing as any, body: body as any, sent });
  } catch (e: any) {
    if (e instanceof MutationBlocked) return res.status(e.status).json({ error: e.message, field: e.field });
    throw e;
  }

  /** Supplied by the caller, and allowed through by the field-level filter. */
  const given = (key: string) => sent.has(key) && (body as any)[key] !== undefined;
  const keepText = (key: string, current: string | null) =>
    given(key) ? String((body as any)[key] || '').trim() || null : current;
  const keepNumber = (key: string, current: unknown) => (given(key) ? (body as any)[key] : toNumber(current as any));

  const nextWarehouseId = keepText('warehouseId', existing.warehouseId);
  const nextItems = given('items') ? (body as any).items || [] : safeParseLines(existing.itemsJson);
  /*
   * An edit that touches the lines or any figure must leave them agreeing.
   * What was not sent is taken from the invoice as it stands; an edit of a
   * note or a due date checks nothing, so an old invoice can still be opened
   * and annotated.
   */
  if (FIGURE_KEYS.some((k) => given(k))) {
    let extras: Record<string, unknown> = {};
    try {
      extras = JSON.parse(mergedExtras(existing.extrasJson, body, sent) || '{}') || {};
    } catch {
      extras = {};
    }
    const totalsProblem = checkDocTotals({
      items: nextItems,
      subtotal: keepNumber('subtotal', existing.subtotal),
      cgstTotal: keepNumber('cgstTotal', existing.cgstTotal),
      sgstTotal: keepNumber('sgstTotal', existing.sgstTotal),
      igstTotal: keepNumber('igstTotal', existing.igstTotal),
      gstTotal: keepNumber('gstTotal', existing.gstTotal),
      total: keepNumber('total', existing.total),
      reverseCharge: given('reverseCharge') ? Boolean((body as any).reverseCharge) : Boolean(existing.reverseCharge),
      otherCharges: extras.otherCharges as any,
      otherChargesTotal: extras.otherChargesTotal,
      invoiceDiscountApplied: extras.invoiceDiscountApplied,
    });
    if (totalsProblem) return res.status(422).json(totalsRefusal(totalsProblem));
  }

  try {
    await prisma.$transaction((tx) =>
      withStockCheck(tx, { orgId, lines: inBooks(existing.status) ? nextItems : [], warehouseId: nextWarehouseId }, () =>
        tx.invoice.update({
      where: { id: existing.id, status: existing.status },
      data: {
        warehouseId: nextWarehouseId,
        number: given('number') ? String((body as any).number).trim() : existing.number,
        date: given('date') ? String((body as any).date).trim() : existing.date,
        dueDate: keepText('dueDate', existing.dueDate),
        refNo: keepText('refNo', existing.refNo),
        refDate: keepText('refDate', existing.refDate),
        customerId: keepText('customerId', existing.customerId),
        customerName: given('customerName') ? String((body as any).customerName || '').trim() : existing.customerName,
        customerGstin: keepText('customerGstin', existing.customerGstin),
        placeOfSupplyState: keepText('placeOfSupplyState', existing.placeOfSupplyState),
        taxType: keepText('taxType', existing.taxType),
        reverseCharge: given('reverseCharge') ? Boolean((body as any).reverseCharge) : existing.reverseCharge,
        subtotal: keepNumber('subtotal', existing.subtotal),
        cgstTotal: keepNumber('cgstTotal', existing.cgstTotal),
        sgstTotal: keepNumber('sgstTotal', existing.sgstTotal),
        igstTotal: keepNumber('igstTotal', existing.igstTotal),
        gstTotal: keepNumber('gstTotal', existing.gstTotal),
        total: keepNumber('total', existing.total),
        paidAmount: keepNumber('paidAmount', existing.paidAmount),
        /* Lifecycle transitions belong to the status route; anything that
           differs was already refused above, so this only ever re-writes what
           is already there. */
        status: existing.status || 'Draft',
        sourceEstimateId: keepText('sourceEstimateId', existing.sourceEstimateId),
        itemsJson: given('items') ? JSON.stringify((body as any).items || []) : existing.itemsJson,
        /* Extras are merged, not replaced: a note-only edit must not drop the
           salesman and the shipping address stored beside it. */
        extrasJson: mergedExtras(existing.extrasJson, body, sent),
      },
        })
      )
    );
  } catch (e: any) {
    if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
    if (e?.code === 'P2025') return res.status(409).json({ error: 'This invoice changed. Reload it before trying again.' });
    const msg = String(e?.message || '');
    if (msg.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'That invoice number is already used. Numbers are unique across every branch.' });
    }
    throw e;
  }

  const row = await prisma.invoice.findUnique({ where: { id: existing.id } });
  if (!row) return res.status(500).json({ error: 'Failed to update invoice' });

  await auditInvoiceChange(req, 'UPDATE', existing, row);

  await reassertSettlement(accountId, orgId, existing.id);
  const settled = await prisma.invoice.findUnique({ where: { id: existing.id } });
  res.json({ invoice: normalizeInvoiceResponse(settled ?? row), strippedFields: stripped });
});

invoicesRouter.patch('/orgs/:orgId/invoices/:invoiceId/status', requirePermission(INVOICE_MODULE, PermissionAction.EDIT, INVOICE_SUBMODULE), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const invoiceId = String(req.params.invoiceId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const existing = await prisma.invoice.findFirst({
    where: { id: invoiceId, accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) },
  });
  if (!existing) return res.status(404).json({ error: 'Invoice not found' });

  const body = statusSchema.parse(req.body);
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'sales', date: existing.date });
  const nextStatus = String(body.status || existing.status).trim();
  const wasCancelled = String(existing.status || '').toLowerCase() === 'cancelled';
  const nowCancelled = nextStatus.toLowerCase() === 'cancelled';

  const wasDraft = String(existing.status || '').trim().toLowerCase() === 'draft';
  if (nextStatus.toLowerCase() === 'draft' && !wasDraft) {
    return res.status(409).json({ error: 'An issued invoice cannot be returned to draft' });
  }
  if (wasDraft && inBooks(nextStatus)) {
    try {
      await ensureLedgerSetup(accountId, orgId, req.auth!.userId);
      let notifyApproval: (() => Promise<void>) | undefined;
      const result = await prisma.$transaction(async (tx) => {
        // Claim this transition before approval or posting. A repeat request
        // cannot post again, and a failed posting rolls the status back.
        const claimed = await tx.invoice.updateMany({
          where: { id: existing.id, status: existing.status },
          data: { status: 'Pending Approval' },
        });
        if (!claimed.count) return null;

        const userId = req.auth!.userId;
        const draft = await tx.invoice.findUniqueOrThrow({ where: { id: existing.id } });
        const approval = await evaluateApproval({
          accountId, orgId, branchId: draft.branchId, userId, docType: 'INVOICE', docId: draft.id,
          amount: toNumber(draft.total),
        }, tx);
        if (approval.required) {
          notifyApproval = approval.notifyAfterCommit;
          return draft;
        }

        return withStockCheck(tx, { orgId, lines: safeParseLines(draft.itemsJson), warehouseId: draft.warehouseId }, async () => {
          const row = await tx.invoice.update({
            where: { id: draft.id },
            data: { status: nextStatus, paidAmount: body.paidAmount ?? draft.paidAmount },
          });
          const standing = await tx.journalEntry.findFirst({
            where: { accountId, orgId, sourceDocType: 'INVOICE', sourceDocId: draft.id, status: 'POSTED', reversesId: null },
            select: { id: true },
          });
          if (!standing) await postInvoice(row, userId, tx);
          return row;
        });
      }, { timeout: 20_000 });
      if (result) {
        await notifyApproval?.();
        await auditInvoiceChange(req, 'STATUS', existing, result);
      }
      const persisted = result ?? await prisma.invoice.findUnique({ where: { id: existing.id } });
      if (!persisted) return res.status(404).json({ error: 'Invoice not found' });
      return res.json({ invoice: normalizeInvoiceResponse(persisted), reversedEntries: 0 });
    } catch (e: any) {
      if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
      if (e?.status) return res.status(Number(e.status)).json({ error: `Not changed: ${String(e.message || e)}` });
      reportError(e, req);
      return res.status(500).json({ error: 'Not changed. Please try again; if it keeps failing, contact support.', requestId: res.getHeader('X-Request-Id') || undefined });
    }
  }
  if (String(existing.status || '').trim().toLowerCase() === 'pending approval' && await isPending(accountId, orgId, 'INVOICE', existing.id)) {
    return res.status(409).json({ error: 'This invoice is awaiting approval and cannot be edited' });
  }


  /*
   * Cancelling an invoice has to take its ledger entry with it.
   *
   * Deleting an invoice already reversed the posted entry; cancelling did not,
   * so the safer of the two actions was the one that left the books wrong. A
   * cancelled invoice kept its sales revenue and its output GST sitting in the
   * trial balance, overstating both the P&L and the tax liability, with nothing
   * on any screen to explain the difference.
   *
   * Reversed with a contra entry rather than by editing the original: a posted
   * row is immutable, and the audit trail should hold both halves.
   *
   * Guarded on the transition, not on the destination. Setting the status to
   * Cancelled twice must not post a second reversal.
   */
  let reversedEntries = 0;
  if (nowCancelled && !wasCancelled) {
    /* A counter sale that has been paid needs a refund, not a cancellation:
       this route reverses the sale and would leave the receipt standing. */
    try {
      await assertPosSaleCancellable(prisma, {
        accountId,
        orgId,
        invoiceId: existing.id,
        invoiceNumber: existing.number,
      });
    } catch (e: any) {
      if (e instanceof PosCheckoutError) return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }

    /*
     * Registered on the IRP: the IRN has to go first (audit, 17 Nov 2026). Cancelling here left it live on the GST
     * network while the books said no sale. Within 24 hours the IRN is cancelled from the invoice's e-invoice
     * panel; after that only a credit note undoes the supply.
     */
    const irnHeld = irnUnsettled(existing);
    if (irnHeld) return res.status(409).json({ error: irnHeld, code: 'IRN_UNSETTLED' });
    if (existing.irn && existing.irnStatus === 'REGISTERED') {
      return res.status(409).json({ error: 'This invoice has a live IRN. Cancel the IRN first (within 24 hours of registering), or raise a credit note against it.', code: 'IRN_LIVE' });
    }

    /* Nor may any other invoice something already leans on: a receipt
       allocated to it, or a credit note raised against it. Cancelling would
       take the sale out of the ledger and leave those standing. */
    try {
      await assertInvoiceCancellable({ accountId, orgId, invoice: existing });
    } catch (e: any) {
      if (e instanceof SettledDocument) return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }

    const posted = await prisma.journalEntry.findMany({
      where: {
        accountId,
        orgId,
        sourceDocType: 'INVOICE',
        sourceDocId: existing.id,
        status: 'POSTED', reversesId: null,
      },
      select: { id: true },
    });
    for (const p of posted) {
      await reverseEntry({
        accountId,
        orgId,
        branchId: req.tenant!.branchId,
        userId: req.auth!.userId,
        entryId: p.id,
        narration: `Invoice ${existing.number || ''} cancelled`.trim(),
      });
      reversedEntries += 1;
    }
  }

  /* Reinstating a cancelled invoice takes stock again. */
  try {
    await prisma.$transaction((tx) =>
      withStockCheck(tx, { orgId, lines: wasCancelled && inBooks(nextStatus) ? safeParseLines(existing.itemsJson) : [], warehouseId: existing.warehouseId }, () =>
        tx.invoice.update({
          where: { id: existing.id, status: existing.status },
          data: { status: nextStatus, paidAmount: body.paidAmount ?? toNumber(existing.paidAmount) },
        })
      )
    );
  } catch (e: any) {
    if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
    if (e?.code === 'P2025') return res.status(409).json({ error: 'This invoice changed. Reload it before trying again.' });
    throw e;
  }
  let row = await prisma.invoice.findUnique({ where: { id: existing.id } });
  if (!row) return res.status(500).json({ error: 'Failed to update invoice status' });

  /*
   * Finalised from a draft, or put back from Cancelled: it enters the books
   * now. Only when it has no posting standing, so a draft posted under the
   * old rule is not posted a second time. If the ledger refuses (a closed
   * period, say), the status goes back to what it was.
   */
  const was = String(existing.status || '').trim().toLowerCase();
  if (inBooks(row.status) && was === 'cancelled') {
    const standing = await prisma.journalEntry.findFirst({
      where: { accountId, orgId, sourceDocType: 'INVOICE', sourceDocId: existing.id, status: 'POSTED', reversesId: null },
      select: { id: true },
    });
    if (!standing) {
      try {
        await postInvoice(row, req.auth!.userId);
      } catch (e: any) {
        await prisma.invoice.update({ where: { id: existing.id }, data: { status: existing.status, paidAmount: existing.paidAmount } });
        if (e?.status) return res.status(Number(e.status)).json({ error: `Not changed: ${String(e.message || e)}` });
        reportError(e, req);
        return res.status(500).json({ error: 'Not changed. Please try again; if it keeps failing, contact support.', requestId: res.getHeader('X-Request-Id') || undefined });
      }
      row = (await prisma.invoice.findUnique({ where: { id: existing.id } })) ?? row;
    }
  }

  await auditInvoiceChange(req, 'STATUS', existing, row);
  /* A-32 / Batch 5: cancelled, its customer link is paused and an open payment link closed; reinstated, the same link works again. */
  await invoiceStatusChanged({ accountId, orgId }, existing.id, String(existing.status || ''), String(row.status || ''), actorFrom(req));

  await reassertSettlement(accountId, orgId, existing.id);
  const settled = await prisma.invoice.findUnique({ where: { id: existing.id } });
  res.json({ invoice: normalizeInvoiceResponse(settled ?? row), reversedEntries });
});

invoicesRouter.delete('/orgs/:orgId/invoices/:invoiceId', requirePermission(INVOICE_MODULE, PermissionAction.DELETE, INVOICE_SUBMODULE), async (req, res) => {
  const accountId = req.tenant!.accountId;
  const orgId = String(req.params.orgId);
  const invoiceId = String(req.params.invoiceId);
  if (orgId !== req.tenant!.orgId) return res.status(403).json({ error: 'orgId mismatch' });

  const existing = await prisma.invoice.findFirst({
    where: { id: invoiceId, accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) },
    select: { id: true, number: true, total: true, status: true, date: true, irn: true, irnStatus: true, irnAttemptAt: true },
  });
  if (!existing) return res.status(404).json({ error: 'Invoice not found' });
  /* Registered on the IRP: deleting it would leave the IRN live with nothing behind it in the books. */
  const irnHeld = irnUnsettled(existing);
  if (irnHeld) return res.status(409).json({ error: irnHeld, code: 'IRN_UNSETTLED' });
  if (existing.irn && existing.irnStatus === 'REGISTERED') {
    return res.status(409).json({ error: 'This invoice has a live IRN. Cancel the IRN first (within 24 hours of registering), or raise a credit note against it.', code: 'IRN_LIVE' });
  }
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'sales', date: existing.date });

  /*
   * An issued invoice is cancelled, never deleted.
   *
   * Rule 46(b) requires a consecutive serial number unique to the financial
   * year, and an invoice already reported in GSTR-1 has to be amended or
   * credit-noted — deleting it leaves a hole in the series that has to be
   * explained at assessment. A cancelled invoice keeps its number and stays on
   * the list, which is the whole point of it.
   *
   * A draft is different: it was never issued, holds no number the return has
   * seen, and deleting one destroys nothing.
   *
   * This is a business rule rather than a permission, deliberately. Holding
   * SALES::Invoices::DELETE should not make an issued document destroyable —
   * it governs drafts, and the law governs the rest.
   */
  const status = String(existing.status || '').trim();
  if (status.toLowerCase() !== 'draft') {
    return res.status(409).json({
      error:
        status.toLowerCase() === 'cancelled'
          ? 'A cancelled invoice is kept for the record and cannot be deleted.'
          : `Invoice ${existing.number || ''} has been issued and cannot be deleted. Cancel it instead — the number stays with the record.`.trim(),
      code: 'INVOICE_ISSUED',
      status,
    });
  }

  // Reverse any posted entry with a contra entry. Posted rows stay immutable,
  // so the audit trail keeps both the original and its reversal.
  const posted = await prisma.journalEntry.findMany({
    where: {
      accountId,
      orgId,
      sourceDocType: 'INVOICE',
      sourceDocId: existing.id,
      status: 'POSTED', reversesId: null,
    },
    select: { id: true },
  });
  for (const p of posted) {
    await reverseEntry({
      accountId,
      orgId,
      branchId: req.tenant!.branchId,
      userId: req.auth!.userId,
      entryId: p.id,
      narration: 'Invoice deleted',
    });
  }

  /* A-32: a deleted draft's link, if one was made, is revoked rather than left pointing at nothing. */
  await revokeInvoiceLink({ orgId }, existing.id, actorFrom(req), 'draft deleted');
  await prisma.invoice.delete({ where: { id: existing.id } });
  await auditInvoiceChange(req, 'DELETE', existing, null);
  res.json({ ok: true, reversedEntries: posted.length });
});
