import { recalcDocumentSettlement } from '../services/settlement.js';
import { checkDocTotals, totalsRefusal } from '../services/docTotals.js';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext, warehouseRefusal } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { ownDocsWhere } from '../services/access.js';
import { recordAudit } from '../services/auditTrail.js';
import { PermissionAction } from '../constants/enums.js';
import { billPostingLines,
  creditNotePostingLines,
  debitNotePostingLines,
  ensureLedgerSetup,
  postEntry,
  reverseEntry, expensePostingLines } from '../services/ledger.js';
import { allocateNumber, ensureDefaultSeries } from '../services/numbering.js';
import { isFeatureEnabled } from '../services/features.js';
import { FxError, baseCurrencyFor, isBase, rateFor, toBase } from '../services/fx.js';
import { SettledDocument, assertPurchaseDocRemovable } from '../services/settledDocGuard.js';
import { refuseUnknownLineItems } from '../services/lineItems.js';
import { InsufficientStock, withStockCheck } from '../services/stockLedger.js';
import { assertPeriodUnlocked, periodLockModuleForSource } from '../services/periodLock.js';
import { ApprovalError, evaluateApproval, isPending } from '../services/approvals.js';
import { toBaseDimensionGroups } from '../services/dimensionCurrency.js';

/**
 * Bills, credit notes and debit notes.
 *
 * One module rather than three: the documents differ only in which accounts
 * they touch and which party they name, and triplicating the number
 * allocation, currency translation and posting-failure handling is how those
 * three copies drift apart.
 *
 * Every one of them posts to the general ledger on create and reverses on
 * delete, exactly as invoices do — a document type that quietly skips the
 * ledger is how a set of books stops agreeing with the document list.
 */
export const purchaseDocsRouter = Router();
purchaseDocsRouter.use(requireAuth, requireTenantContext);

type DocKind = 'BILL' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'EXPENSE';

const CONFIG: Record<
  DocKind,
  {
    path: string;
    model: 'bill' | 'creditNote' | 'debitNote';
    module: string;
    resource: string;
    feature: string | null;
    journalCode: string;
    partyLabel: 'CUSTOMER' | 'VENDOR';
    lines: (doc: any) => ReturnType<typeof billPostingLines>;
    /** Columns beyond the shared document shape (expense category etc). */
    extraData?: (body: any) => Record<string, unknown>;
  }
> = {
  BILL: {
    path: 'bills',
    model: 'bill',
    module: 'PURCHASE',
    resource: 'Bills',
    feature: null,
    journalCode: 'PUR',
    partyLabel: 'VENDOR',
    lines: billPostingLines,
  },
  CREDIT_NOTE: {
    path: 'credit-notes',
    model: 'creditNote',
    module: 'SALES',
    resource: 'Credit Notes',
    feature: 'creditNotes',
    journalCode: 'SAL',
    partyLabel: 'CUSTOMER',
    lines: creditNotePostingLines,
  },
  DEBIT_NOTE: {
    path: 'debit-notes',
    model: 'debitNote',
    module: 'PURCHASE',
    resource: 'Debit Notes',
    feature: 'debitNotes',
    journalCode: 'PUR',
    partyLabel: 'VENDOR',
    lines: debitNotePostingLines,
  },
  EXPENSE: {
    path: 'expenses',
    model: 'expense' as any,
    module: 'EXPENSES',
    resource: 'Expenses',
    feature: 'expenses',
    journalCode: 'PUR',
    partyLabel: 'VENDOR',
    lines: expensePostingLines,
    extraData: (body) => ({ category: body.category ?? null, description: body.description ?? null }),
  },
};

const itemSchema = z.object({
  /**
   * Item ids arrive as numbers from the browser book, where records are keyed
   * by an incrementing integer, and as strings from anything server-issued.
   * Demanding a string rejected the browser's own payload: raising a credit
   * note against an invoice failed outright with "Expected string, received
   * number", which is a sentence about a schema shown to somebody trying to
   * take goods back.
   */
  itemId: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .optional()
    .nullable(),
  ledgerAccountId: z.string().min(1).optional().nullable(),
  description: z.string().optional().nullable(),
  quantity: z.number().optional().nullable(),
  rate: z.number().optional().nullable(),
  gstRate: z.number().optional().nullable(),
  hsnSac: z.string().optional().nullable(),
  taxableAmount: z.number().optional().nullable(),
  gstAmount: z.number().optional().nullable(),
  lineTotal: z.number().optional().nullable(),
  // Batch-tracked receipts: zod strips unknown keys, so without these the
  // write-through silently dropped batch detail entered on the bill.
  batchNo: z.string().optional().nullable(),
  mfgDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  serials: z.array(z.string()).optional(),
  dimensions: z.array(z.object({ kind: z.enum(['COST_CENTRE', 'PROFIT_CENTRE']), mode: z.enum(['percentage', 'amount']), allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().optional(), amount: z.number().optional() })).min(1), source: z.enum(['MANUAL', 'HEADER']).optional() })).max(2).optional(),
});

const docSchema = z.object({
  seriesId: z.string().optional(),
  number: z.string().min(1).optional(),
  date: z.string().min(1),
  dueDate: z.string().optional().nullable(),
  refNo: z.string().optional().nullable(),
  refDate: z.string().optional().nullable(),
  againstDocId: z.string().optional().nullable(),
  partyId: z.string().optional().nullable(),
  partyName: z.string().min(1),
  partyGstin: z.string().optional().nullable(),
  placeOfSupplyState: z.string().optional().nullable(),
  taxType: z.string().optional().nullable(),
  currency: z.string().length(3).optional(),
  exchangeRate: z.number().positive().optional(),
  subtotal: z.number().optional(),
  cgstTotal: z.number().optional(),
  sgstTotal: z.number().optional(),
  igstTotal: z.number().optional(),
  gstTotal: z.number().optional(),
  total: z.number().optional(),
  status: z.string().optional(),
  issueDraft: z.boolean().optional(),
  category: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  /** Where the goods came in, or went back out. Dropped before, so every
      purchase landed in no warehouse at all. */
  warehouseId: z.string().optional().nullable(),
  dimensions: z.array(z.object({ kind: z.enum(['COST_CENTRE', 'PROFIT_CENTRE']), mode: z.literal('percentage'), allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().positive().max(100) })).min(1), source: z.enum(['MANUAL', 'HEADER']).optional() })).max(2).optional(),
  items: z.array(itemSchema).default([]),
});

const settlementSchema = z.object({
  settlementMode: z.string().optional(),
  billIds: z.array(z.string()).optional(),
  invoiceIds: z.array(z.string()).optional(),
  allocations: z
    .array(
      z.object({
        docId: z.string().min(1),
        amount: z.number().positive(),
        date: z.string().optional(),
      })
    )
    .default([]),
});

const num = (v: any) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const KNOWN_BODY_KEYS = Object.keys(docSchema.shape);
const isDraft = (status: unknown) => String(status || '').trim().toLowerCase() === 'draft';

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
  if (Array.isArray(body?.dimensions) && body.dimensions.length) out.dimensions = body.dimensions;
  return Object.keys(out).length ? JSON.stringify(out) : null;
};

const spreadExtras = (row: any) => {
  try {
    const parsed = JSON.parse(String(row?.extrasJson || 'null'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const baseDocItems = (items: any[], rate: number) => (items || []).map((item) => {
  const amount = num(item.taxableAmount ?? item.amount ?? (num(item.quantity) * num(item.rate)));
  const baseAmount = toBase(amount, rate);
  return { ...item, itemId: item.itemId == null ? null : String(item.itemId), taxableAmount: baseAmount, dimensions: toBaseDimensionGroups(item.dimensions, amount, baseAmount, rate) };
});
const storedItems = (row: any): any[] => {
  try { const items = JSON.parse(String(row?.itemsJson || '[]')); return Array.isArray(items) ? items : []; }
  catch { return []; }
};

const creditable = (status: unknown) =>
  !['draft', 'cancelled', 'pending approval', 'rejected'].includes(String(status || '').trim().toLowerCase());

async function checkCreditSource(
  tx: Prisma.TransactionClient,
  scope: { accountId: string; orgId: string },
  body: z.infer<typeof docSchema>,
  existingId?: string,
) {
  if (!body.againstDocId) return body;
  // Lock the source across the remaining-quantity check and note write.
  await tx.$queryRaw`SELECT id FROM "Invoice"
    WHERE id = ${body.againstDocId} AND "accountId" = ${scope.accountId} AND "orgId" = ${scope.orgId}
    FOR UPDATE`;
  const invoice = await tx.invoice.findFirst({ where: { ...scope, id: body.againstDocId } });
  if (!invoice || !creditable(invoice.status)) {
    throw new ApprovalError('Select an issued invoice before creating a credit note.', 409);
  }
  const notes = await tx.creditNote.findMany({
    where: { ...scope, againstDocId: invoice.id, ...(existingId ? { id: { not: existingId } } : {}) },
  });
  const liveNotes = notes.filter((note) => !['cancelled', 'rejected'].includes(String(note.status || '').trim().toLowerCase()));
  const remaining = new Map<string, number>();
  const add = (line: { itemId?: string | null; quantity?: number | null }, factor: number) => {
    const key = String(line.itemId || '');
    remaining.set(key, (remaining.get(key) || 0) + factor * num(line.quantity));
    return key;
  };
  for (const line of storedItems(invoice)) add(line, 1);
  for (const note of liveNotes) for (const line of storedItems(note)) add(line, -1);
  for (const line of body.items) {
    if (num(line.quantity) <= 0 || (remaining.get(add(line, -1)) ?? 0) < -0.0001) {
      throw new ApprovalError(`The credit exceeds the remaining quantity on invoice ${invoice.number}.`, 409);
    }
  }
  const originalPaise = Math.round(num(invoice.total) * 100);
  const creditedPaise = liveNotes.reduce((sum, note) => sum + Math.round(num(note.total) * 100), 0);
  if (Math.round(num(body.total) * 100) > originalPaise - creditedPaise) {
    throw new ApprovalError(`The credit exceeds the remaining amount on invoice ${invoice.number}.`, 409);
  }
  return {
    ...body,
    refNo: invoice.number,
    refDate: invoice.date,
    partyId: invoice.customerId || body.partyId,
    partyName: invoice.customerName || body.partyName,
  };
}

const inheritedGroups = (groups: any[]) => (groups || []).flatMap((group) => {
  if (!group || !Array.isArray(group.allocations) || !group.allocations.length) return [];
  if (group.mode === 'percentage') return [{ ...group, source: 'INHERITED' }];
  const total = group.allocations.reduce((sum: number, allocation: any) => sum + num(allocation.amount), 0);
  if (total <= 0) return [];
  let used = 0;
  return [{ kind: group.kind, mode: 'percentage', source: 'INHERITED', allocations: group.allocations.map((allocation: any, index: number) => {
    const percentage = index === group.allocations.length - 1 ? 100 - used : Math.round(num(allocation.amount) / total * 1_000_000) / 10_000;
    used += percentage;
    return { dimensionId: allocation.dimensionId, percentage };
  }) }];
});

async function withReturnDimensions(kind: DocKind, accountId: string, orgId: string, body: any) {
  if (!body.againstDocId || !['CREDIT_NOTE', 'DEBIT_NOTE'].includes(kind)) return body;
  const source = kind === 'CREDIT_NOTE'
    ? await prisma.invoice.findFirst({ where: { id: body.againstDocId, accountId, orgId } })
    : await prisma.bill.findFirst({ where: { id: body.againstDocId, accountId, orgId } });
  if (!source) return body;
  const originals = storedItems(source);
  const header = inheritedGroups((spreadExtras(source) as any).dimensions || []);
  const used = new Set<number>();
  const items = (body.items || []).map((item: any, index: number) => {
    let sourceIndex = originals.findIndex((candidate, i) => !used.has(i) && item.itemId != null && String(candidate.itemId) === String(item.itemId));
    if (sourceIndex < 0 && originals[index] && !used.has(index)) sourceIndex = index;
    if (sourceIndex >= 0) used.add(sourceIndex);
    const originalGroups = sourceIndex >= 0 ? originals[sourceIndex]?.dimensions : null;
    const inherited = inheritedGroups(Array.isArray(originalGroups) && originalGroups.length ? originalGroups : header);
    const selected = [...(body.dimensions || []), ...(item.dimensions || [])];
    const selectedKinds = new Set(selected.map((group: any) => group.kind));
    const groups = [...inherited.filter((group: any) => !selectedKinds.has(group.kind)), ...selected.filter((group: any, i: number) => !selected.slice(i + 1).some((later: any) => later.kind === group.kind))];
    return groups.length ? { ...item, dimensions: groups } : item;
  });
  const selectedHeaderKinds = new Set((body.dimensions || []).map((group: any) => group.kind));
  return { ...body, items, dimensions: [...header.filter((group: any) => !selectedHeaderKinds.has(group.kind)), ...(body.dimensions || [])] };
}

export { normalize as normalizePurchaseDoc };
const normalize = (row: any) => ({
  ...row,
  subtotal: num(row.subtotal),
  cgstTotal: num(row.cgstTotal),
  sgstTotal: num(row.sgstTotal),
  igstTotal: num(row.igstTotal),
  gstTotal: num(row.gstTotal),
  total: num(row.total),
  settledAmount: num(row.settledAmount),
  exchangeRate: num(row.exchangeRate),
  baseTotal: num(row.baseTotal),
  items: (() => {
    try {
      const parsed = JSON.parse(String(row.itemsJson || '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })(),
  itemsJson: undefined,
  ...spreadExtras(row),
  extrasJson: undefined,
  heldStatus: undefined,
});

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

/** Registers list, create and delete for one document type. */
function register(kind: DocKind) {
  const cfg = CONFIG[kind];
  const table = () => (prisma as any)[cfg.model];

  const featureOn = async (req: any, res: any) => {
    if (!cfg.feature) return true;
    const { accountId, orgId } = req.tenant!;
    if (await isFeatureEnabled(accountId, orgId, cfg.feature)) return true;
    res.status(400).json({ error: `${cfg.resource} are switched off for this company` });
    return false;
  };

  purchaseDocsRouter.get(
    `/orgs/:orgId/${cfg.path}/numbers`,
    requirePermission(cfg.module, PermissionAction.VIEW, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId } = req.tenant!;
      // Number uniqueness is organisation-wide, including other branches, so
      // this is deliberately not narrowed by branch or by own-documents-only:
      // it returns numbers alone, never a document.
      const rows = await table().findMany({ where: { accountId, orgId }, select: { number: true } });
      res.json({ numbers: rows.map((row: { number: string }) => row.number) });
    }
  );

  purchaseDocsRouter.get(
    `/orgs/:orgId/${cfg.path}`,
    requirePermission(cfg.module, PermissionAction.VIEW, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId, branchId } = req.tenant!;

      const rows = await table().findMany({
        where: { accountId, orgId, branchId, ...ownDocsWhere(req) },
        /* ?limit (default 200, most 500) and ?offset page through every document; `id` settles the order of two made in the same instant, so no row is skipped or repeated between pages. */
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: Math.min(500, Math.max(1, Number(req.query.limit) || 200)),
        skip: Math.max(0, Number(req.query.offset) || 0),
      });

      let documents = rows.map(normalize);
      if (kind === 'CREDIT_NOTE') {
        const missing = [...new Set<string>(rows.flatMap((row: any) => !row.refNo && row.againstDocId ? [row.againstDocId] : []))];
        if (missing.length) {
          const sources = await prisma.invoice.findMany({
            where: { accountId, orgId, id: { in: missing } },
            select: { id: true, number: true, date: true },
          });
          const byId = new Map(sources.map((invoice) => [invoice.id, invoice]));
          documents = documents.map((document: any) => {
            const source = byId.get(document.againstDocId);
            return source ? { ...document, refNo: source.number, refDate: document.refDate || source.date } : document;
          });
        }
      }
      res.json({ [cfg.path.replace(/-/g, '_')]: documents, documents });
    }
  );

  purchaseDocsRouter.post(
    `/orgs/:orgId/${cfg.path}`,
    requirePermission(cfg.module, PermissionAction.CREATE, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      if (!(await featureOn(req, res))) return;
      const { accountId, orgId, branchId } = req.tenant!;
      const userId = req.auth!.userId;
      const parsed = docSchema.parse(req.body);
      if (kind === 'CREDIT_NOTE' && req.body?.settlementMode === 'DOCUMENT' && !parsed.againstDocId) {
        const number = String(parsed.refNo || '').trim();
        const source = number && await prisma.invoice.findFirst({ where: { accountId, orgId, number }, select: { id: true } });
        if (!source) return res.status(409).json({ error: 'Select an issued invoice before creating a credit note.' });
        parsed.againstDocId = source.id;
      }
      const body = await withReturnDimensions(kind, accountId, orgId, parsed);
      const draftBill = kind === 'BILL' && isDraft(body.status);
      const warehouseRefused = await warehouseRefusal(req, body.warehouseId);
      if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);
      if (await refuseUnknownLineItems(res, req.tenant!.accountId, req.tenant!.orgId, body.items)) return;
      /* The figures must agree with the lines before anything is kept or posted. */
      const totalsProblem = checkDocTotals({ ...body, otherCharges: req.body?.otherCharges, otherChargesTotal: req.body?.otherChargesTotal, invoiceDiscountApplied: req.body?.invoiceDiscountApplied });
      if (totalsProblem) return res.status(422).json(totalsRefusal(totalsProblem));

      const createPeriodModule = periodLockModuleForSource(kind);
      if (createPeriodModule) await assertPeriodUnlocked({ accountId, orgId, userId, module: createPeriodModule, date: body.date });

      if (!draftBill) await ensureLedgerSetup(accountId, orgId, userId);

      // The ledger is single-currency: resolve the rate before writing, so a
      // document whose rate is unknown never reaches the books at a wrong
      // number.
      const baseCurrency = await baseCurrencyFor(accountId, orgId);
      const multiCurrencyOn = await isFeatureEnabled(accountId, orgId, 'multiCurrency');
      const docCurrency = multiCurrencyOn ? String(body.currency || baseCurrency).toUpperCase() : baseCurrency;
      let fxRate = 1;
      try {
        fxRate = isBase(docCurrency, baseCurrency) ? 1 : Number(body.exchangeRate || 0);
        if (!isBase(docCurrency, baseCurrency) && !(fxRate > 0)) throw new FxError(`Enter the conversion rate from ${docCurrency} to ${baseCurrency}`);
      } catch (e: any) {
        if (e instanceof FxError) return res.status(400).json({ error: e.message });
        throw e;
      }

      await ensureDefaultSeries({ accountId, orgId, branchId, docType: kind, userId });

      let created: any;
      try {
      created = await prisma.$transaction(async (tx) => {
        const doc = kind === 'CREDIT_NOTE' ? await checkCreditSource(tx, { accountId, orgId }, body) : body;
        const number =
          String(body.number || '').trim() ||
          (await allocateNumber(tx as any, { accountId, orgId, branchId, docType: kind, userId, date: body.date, seriesId: body.seriesId }))
            .number;

        /* A debit note sends goods back out: checked like a sale. Bills and
           credit notes only bring stock in, so they pass straight through. */
        return withStockCheck<any>(
          tx,
          { orgId, lines: cfg.model === 'debitNote' ? body.items : [], warehouseId: body.warehouseId },
          () => (tx as any)[cfg.model].create({
          data: {
            accountId,
            orgId,
            branchId,
            warehouseId: String(body.warehouseId || '').trim() || null,
            number,
            date: body.date,
            dueDate: body.dueDate ?? null,
            refNo: doc.refNo ?? null,
            refDate: doc.refDate ?? null,
            againstDocId: body.againstDocId ?? null,
            partyId: doc.partyId ?? null,
            partyName: doc.partyName,
            partyGstin: body.partyGstin ?? null,
            placeOfSupplyState: body.placeOfSupplyState ?? null,
            taxType: body.taxType ?? null,
            subtotal: new Prisma.Decimal(num(body.subtotal).toFixed(2)),
            cgstTotal: new Prisma.Decimal(num(body.cgstTotal).toFixed(2)),
            sgstTotal: new Prisma.Decimal(num(body.sgstTotal).toFixed(2)),
            igstTotal: new Prisma.Decimal(num(body.igstTotal).toFixed(2)),
            gstTotal: new Prisma.Decimal(num(body.gstTotal).toFixed(2)),
            total: new Prisma.Decimal(num(body.total).toFixed(2)),
            status: draftBill ? 'Draft' : body.status || 'Unpaid',
            itemsJson: JSON.stringify(body.items || []),
            extrasJson: extrasOf({ ...req.body, dimensions: body.dimensions }),
            currency: docCurrency,
            exchangeRate: new Prisma.Decimal(String(fxRate)),
            baseTotal: new Prisma.Decimal(toBase(num(body.total), fxRate).toFixed(2)),
            createdByUserId: userId,
            ...(cfg.extraData ? cfg.extraData(body) : {}),
          },
          })
        );
      });
      } catch (e: any) {
        if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
        if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
        throw e;
      }

      if (draftBill) return res.status(201).json({ document: normalize(created) });

      let approval;
      try {
        approval = await evaluateApproval({
          accountId, orgId, branchId, userId, docType: kind, docId: created.id,
          amount: num(body.total),
        });
      } catch (e: any) {
        await table().delete({ where: { id: created.id } });
        if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
        throw e;
      }
      if (approval.required) {
        // The status the raiser chose comes back when the approver releases it.
        const held = await table().update({ where: { id: created.id }, data: {
          status: 'Pending Approval',
          extrasJson: JSON.stringify({ ...spreadExtras(created), heldStatus: created.status }),
        } });
        return res.status(201).json({ document: normalize(held), approval: { required: true, rule: approval.ruleName } });
      }

      // Posting failure removes the document: the books and the list must not
      // disagree.
      try {
        await postEntry({
          accountId,
          orgId,
          branchId,
          userId,
          date: body.date,
          journalCode: cfg.journalCode,
          narration: `${cfg.resource} ${created.number} - ${created.partyName}${
            fxRate === 1 ? '' : ` (${docCurrency} at ${fxRate})`
          }`,
          sourceDocType: kind,
          sourceDocId: created.id,
          lines: cfg.lines({
            partyId: created.partyId ?? null,
            partyName: created.partyName,
            subtotal: toBase(num(body.subtotal), fxRate),
            cgstTotal: toBase(num(body.cgstTotal), fxRate),
            sgstTotal: toBase(num(body.sgstTotal), fxRate),
            igstTotal: toBase(num(body.igstTotal), fxRate),
            total: toBase(num(body.total), fxRate),
            /* Read from the raw body on purpose: kept out of docSchema so it
               still round-trips through extrasJson with the rest of the TDS
               snapshot, while the posting reads it here. Only the bill and
               expense builders act on it; the others ignore it. */
            tdsAmount: toBase(num((req.body as any)?.tdsAmount), fxRate),
            tdsLedgerAccountId: req.body?.tdsLedgerAccountId,
            dimensions: body.dimensions,
            items: baseDocItems(body.items, fxRate),
          }),
        });
      } catch (e: any) {
        await table().delete({ where: { id: created.id } });
        return res.status(Number(e?.status || 400)).json({ error: `Not saved: ${String(e?.message || e)}` });
      }

      if (kind === 'CREDIT_NOTE') await recordAudit(req, { entity: 'CREDIT_NOTE', entityId: created.id, action: 'CREATE', message: `Created credit note ${created.number}`, metadata: { creditNoteNumber: created.number } });
      res.status(201).json({ document: normalize(created) });
    }
  );

  /**
   * Changing a saved document.
   *
   * A posted document is never edited in place: its entry is reversed, the
   * row is updated, and a fresh entry is posted, all in one transaction so the
   * books cannot be left holding neither (they were three separate steps, so
   * a failed re-post left a reversed entry and no replacement). A document
   * with payments against it may still be changed, but not reduced below what
   * has been settled. A locked period refuses on its own, because both the
   * reversal and the new posting go through the ledger.
   */
  purchaseDocsRouter.patch(
    `/orgs/:orgId/${cfg.path}/:docId`,
    requirePermission(cfg.module, PermissionAction.EDIT, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      if (!(await featureOn(req, res))) return;
      const { accountId, orgId, branchId } = req.tenant!;
      const userId = req.auth!.userId;
      const docId = String(req.params.docId);
      const existing = await table().findFirst({ where: { id: docId, accountId, orgId, branchId, ...ownDocsWhere(req) } });
      if (!existing) return res.status(404).json({ error: `${cfg.resource} not found` });
      if (await isPending(accountId, orgId, kind, docId)) {
        return res.status(409).json({ error: 'This document is awaiting approval and cannot be edited' });
      }

      const parsed = docSchema.parse(req.body);
      if (kind === 'CREDIT_NOTE' && existing.againstDocId) parsed.againstDocId = existing.againstDocId;
      const body = await withReturnDimensions(kind, accountId, orgId, parsed);
      const wasDraft = kind === 'BILL' && isDraft(existing.status);
      const issuing = wasDraft && body.issueDraft === true;
      if (kind === 'BILL' && body.issueDraft && !wasDraft) {
        if (!['unpaid', 'partial', 'partially paid', 'paid', 'overdue'].includes(String(existing.status).toLowerCase())) {
          return res.status(409).json({ error: 'Only a draft bill can be issued' });
        }
        return res.json({ document: normalize(existing) });
      }
      const remainsDraft = wasDraft && !issuing;
      if (await refuseUnknownLineItems(res, accountId, orgId, body.items)) return;
      /* The figures must agree with the lines before anything is kept or posted. */
      const totalsProblem = checkDocTotals({ ...body, otherCharges: req.body?.otherCharges, otherChargesTotal: req.body?.otherChargesTotal, invoiceDiscountApplied: req.body?.invoiceDiscountApplied });
      if (totalsProblem) return res.status(422).json(totalsRefusal(totalsProblem));
      if (body.warehouseId !== undefined && (body.warehouseId || null) !== (existing.warehouseId || null)) {
        const warehouseRefused = await warehouseRefusal(req, body.warehouseId);
        if (warehouseRefused) return res.status(warehouseRefused.status).json(warehouseRefused.body);
      }
      const periodModule = periodLockModuleForSource(kind);
      if (periodModule) {
        await assertPeriodUnlocked({ accountId, orgId, userId, module: periodModule, date: existing.date });
        if (body.date !== existing.date) await assertPeriodUnlocked({ accountId, orgId, userId, module: periodModule, date: body.date });
      }
      const settledAmount = num(existing.settledAmount);
      if (num(body.total) + 0.0001 < settledAmount) {
        return res.status(409).json({
          error: `This document has ${settledAmount.toFixed(2)} settled against it. Reverse the payment before reducing its total.`,
        });
      }

      const requestedNumber = String(body.number || existing.number).trim();
      if (requestedNumber !== String(existing.number)) {
        const duplicate = await table().findFirst({
          where: { accountId, orgId, number: requestedNumber, id: { not: existing.id } },
          select: { id: true },
        });
        if (duplicate) {
          return res.status(409).json({ error: `Number "${requestedNumber}" is already used by another document.` });
        }
      }

      if (!remainsDraft) await ensureLedgerSetup(accountId, orgId, userId);
      const baseCurrency = await baseCurrencyFor(accountId, orgId);
      const multiCurrencyOn = await isFeatureEnabled(accountId, orgId, 'multiCurrency');
      const docCurrency = multiCurrencyOn ? String(body.currency || existing.currency || baseCurrency).toUpperCase() : baseCurrency;
      let fxRate = 1;
      try {
        fxRate = isBase(docCurrency, baseCurrency) ? 1 : Number(body.exchangeRate || 0);
        if (!isBase(docCurrency, baseCurrency) && !(fxRate > 0)) throw new FxError(`Enter the conversion rate from ${docCurrency} to ${baseCurrency}`);
      } catch (e: any) {
        if (e instanceof FxError) return res.status(400).json({ error: e.message });
        throw e;
      }

      const rawExtras = extrasOf({ ...req.body, dimensions: body.dimensions });
      const nextExtras = {
        ...spreadExtras(existing),
        ...(rawExtras ? JSON.parse(rawExtras) : {}),
      };

      try {
        let notifyApproval: (() => Promise<void>) | undefined;
        const updated = await prisma.$transaction(
          async (tx) => {
            const doc = kind === 'CREDIT_NOTE' ? await checkCreditSource(tx, { accountId, orgId }, body, existing.id) : body;
            const entries = await tx.journalEntry.findMany({
              where: { accountId, orgId, sourceDocType: kind, sourceDocId: existing.id, status: 'POSTED', reversesId: null },
              select: { id: true },
            });
            for (const entry of entries) {
              await reverseEntry(
                { accountId, orgId, branchId, userId, entryId: entry.id, narration: `${cfg.resource} ${existing.number} amended` },
                tx as any
              );
            }

            const nextWarehouseId =
              body.warehouseId === undefined ? existing.warehouseId ?? null : String(body.warehouseId || '').trim() || null;
            const row = await withStockCheck<any>(
              tx,
              { orgId, lines: cfg.model === 'debitNote' ? body.items : [], warehouseId: nextWarehouseId },
              () =>
                (tx as any)[cfg.model].update({
                  where: { id: existing.id, ...(wasDraft ? { status: existing.status } : {}) },
                  data: {
                    warehouseId: nextWarehouseId,
                    number: requestedNumber,
                    date: body.date,
                    dueDate: body.dueDate ?? null,
                    refNo: doc.refNo ?? null,
                    refDate: doc.refDate ?? null,
                    againstDocId: body.againstDocId ?? null,
                    partyId: doc.partyId ?? null,
                    partyName: doc.partyName,
                    partyGstin: body.partyGstin ?? null,
                    placeOfSupplyState: body.placeOfSupplyState ?? null,
                    taxType: body.taxType ?? null,
                    subtotal: new Prisma.Decimal(num(body.subtotal).toFixed(2)),
                    cgstTotal: new Prisma.Decimal(num(body.cgstTotal).toFixed(2)),
                    sgstTotal: new Prisma.Decimal(num(body.sgstTotal).toFixed(2)),
                    igstTotal: new Prisma.Decimal(num(body.igstTotal).toFixed(2)),
                    gstTotal: new Prisma.Decimal(num(body.gstTotal).toFixed(2)),
                    total: new Prisma.Decimal(num(body.total).toFixed(2)),
                    status: issuing ? 'Unpaid' : existing.status,
                    itemsJson: JSON.stringify(body.items || []),
                    extrasJson: Object.keys(nextExtras).length ? JSON.stringify(nextExtras) : null,
                    currency: docCurrency,
                    exchangeRate: new Prisma.Decimal(String(fxRate)),
                    baseTotal: new Prisma.Decimal(toBase(num(body.total), fxRate).toFixed(2)),
                    ...(cfg.extraData ? cfg.extraData(body) : {}),
                  },
                })
            );

            if (remainsDraft) return row;
            if (issuing) {
              const approval = await evaluateApproval({
                accountId, orgId, branchId, userId, docType: kind, docId: row.id, amount: num(body.total),
              }, tx);
              if (approval.required) {
                notifyApproval = approval.notifyAfterCommit;
                return tx.bill.update({
                  where: { id: row.id },
                  data: { status: 'Pending Approval', extrasJson: JSON.stringify({ ...nextExtras, heldStatus: 'Unpaid' }) },
                });
              }
            }

            await postEntry(
              {
                accountId,
                orgId,
                branchId,
                userId,
                date: body.date,
                journalCode: cfg.journalCode,
                narration: `${cfg.resource} ${requestedNumber} - ${doc.partyName}${fxRate === 1 ? '' : ` (${docCurrency} at ${fxRate})`}`,
                sourceDocType: kind,
                sourceDocId: existing.id,
                lines: cfg.lines({
                  partyId: doc.partyId ?? null,
                  partyName: doc.partyName,
                  subtotal: toBase(num(body.subtotal), fxRate),
                  cgstTotal: toBase(num(body.cgstTotal), fxRate),
                  sgstTotal: toBase(num(body.sgstTotal), fxRate),
                  igstTotal: toBase(num(body.igstTotal), fxRate),
                  total: toBase(num(body.total), fxRate),
                  tdsAmount: toBase(num((req.body as any)?.tdsAmount), fxRate),
                  tdsLedgerAccountId: req.body?.tdsLedgerAccountId,
                  dimensions: body.dimensions,
                  items: baseDocItems(body.items, fxRate),
                }),
              },
              tx as any
            );
            return row;
          },
          { timeout: 20_000 }
        );
        await notifyApproval?.();
        res.json({ document: normalize(updated) });
      } catch (e: any) {
        if (e instanceof InsufficientStock) return res.status(e.status).json({ error: e.message, code: e.code, shortages: e.shortages });
        if (wasDraft && String(e?.code) === 'P2025') {
          const latest = await table().findFirst({ where: { id: existing.id, accountId, orgId, branchId, ...ownDocsWhere(req) } });
          if (issuing && latest && !isDraft(latest.status) && latest.status !== 'Cancelled') {
            return res.json({ document: normalize(latest) });
          }
          return res.status(409).json({ error: 'This draft changed. Reload the bill before trying again.' });
        }
        if (String(e?.code) === 'P2002') return res.status(409).json({ error: `Number "${requestedNumber}" is already used by another document.` });
        return res.status(Number(e?.status || 400)).json({ error: `Not saved: ${String(e?.message || e)}` });
      }
    }
  );

  /**
   * Settlement detail — which bills a note raised on account has been knocked
   * off against, and how much against each.
   *
   * This changes no amount and no account, so it posts nothing: the note's
   * own entry already moved the money on the party's control account. What is
   * recorded here is which documents that value answers, which is sub-ledger
   * detail rather than a fact about the books.
   */
  purchaseDocsRouter.patch(
    `/orgs/:orgId/${cfg.path}/:docId/settlement`,
    requirePermission(cfg.module, PermissionAction.EDIT, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId, branchId } = req.tenant!;

      const doc = await table().findFirst({ where: { id: String(req.params.docId), accountId, orgId, branchId, ...ownDocsWhere(req) } });
      if (!doc) return res.status(404).json({ error: `${cfg.resource} not found` });
      if (await isPending(accountId, orgId, kind, doc.id)) {
        return res.status(409).json({ error: 'This document is awaiting approval and cannot be settled' });
      }
      const periodModule = periodLockModuleForSource(kind);
      if (periodModule) await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: periodModule, date: doc.date });

      const parsed = settlementSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Allocations must each name a document and an amount above zero.' });
      }

      const allocated = parsed.data.allocations.reduce((t, a) => t + a.amount, 0);
      if (allocated > num(doc.total) + 0.0001) {
        return res.status(400).json({ error: 'Allocated more than this note is worth.' });
      }

      const extras = { ...spreadExtras(doc), ...parsed.data };
      const before = (spreadExtras(doc) as any)?.allocations || [];
      const updated = await table().update({
        where: { id: doc.id },
        data: { extrasJson: JSON.stringify(extras) },
      });

      /* The documents knocked off against, before and after: their settlement reads the note now (services/settlement.ts). */
      const docType = cfg.model === 'creditNote' ? 'INVOICE' : cfg.model === 'debitNote' ? 'BILL' : null;
      if (docType) {
        const touched = new Set([...before, ...parsed.data.allocations].map((a: any) => String(a?.docId || '')).filter(Boolean));
        for (const docId of touched) await recalcDocumentSettlement(prisma, { accountId, orgId, docType, docId });
      }

      res.json({ document: normalize(updated) });
    }
  );

  /**
   * Cancelling: the document stays, marked Cancelled, and its entry is
   * reversed. The bills list offered Cancel and changed only the browser's
   * copy, so a cancelled bill went on sitting in the server's payables.
   * Refused while something leans on the document, as delete is.
   */
  purchaseDocsRouter.post(
    `/orgs/:orgId/${cfg.path}/:docId/cancel`,
    requirePermission(cfg.module, PermissionAction.EDIT, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId, branchId } = req.tenant!;
      const doc = await table().findFirst({ where: { id: String(req.params.docId), accountId, orgId, ...ownDocsWhere(req) } });
      if (!doc) return res.status(404).json({ error: `${cfg.resource} not found` });
      if (String(doc.status || '').toLowerCase() === 'cancelled') return res.status(409).json({ error: 'Already cancelled' });

      try {
        await assertPurchaseDocRemovable({ accountId, orgId, kind, doc, verb: 'cancel' });
      } catch (e: any) {
        if (e instanceof SettledDocument) return res.status(e.status).json({ error: e.message, code: e.code });
        throw e;
      }

      try {
        const updated = await prisma.$transaction(async (tx) => {
          const entries = await tx.journalEntry.findMany({
            where: { accountId, orgId, sourceDocType: kind, sourceDocId: doc.id, status: 'POSTED', reversesId: null },
            select: { id: true },
          });
          for (const e of entries) {
            await reverseEntry(
              { accountId, orgId, branchId, userId: req.auth!.userId, entryId: e.id, narration: `${cfg.resource} ${doc.number} cancelled` },
              tx as any
            );
          }
          return (tx as any)[cfg.model].update({ where: { id: doc.id }, data: { status: 'Cancelled' } });
        });
        res.json({ document: normalize(updated) });
      } catch (e: any) {
        return res.status(Number(e?.status || 400)).json({ error: `Not cancelled: ${String(e?.message || e)}` });
      }
    }
  );

  /** Removal reverses the posting by contra entry; posted history is never edited. */
  purchaseDocsRouter.delete(
    `/orgs/:orgId/${cfg.path}/:docId`,
    requirePermission(cfg.module, PermissionAction.DELETE, cfg.resource),
    async (req, res) => {
      if (!orgOk(req, res)) return;
      const { accountId, orgId, branchId } = req.tenant!;

      const doc = await table().findFirst({ where: { id: String(req.params.docId), accountId, orgId, branchId, ...ownDocsWhere(req) } });
      if (!doc) return res.status(404).json({ error: `${cfg.resource} not found` });
      if (await isPending(accountId, orgId, kind, doc.id)) {
        return res.status(409).json({ error: 'This document is awaiting approval and cannot be deleted' });
      }
      const periodModule = periodLockModuleForSource(kind);
      if (periodModule) await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: periodModule, date: doc.date });

      // Not while a payment, a note or a settlement still leans on it.
      try {
        await assertPurchaseDocRemovable({ accountId, orgId, kind, doc });
      } catch (e: any) {
        if (e instanceof SettledDocument) return res.status(e.status).json({ error: e.message, code: e.code });
        throw e;
      }

      const entries = await prisma.journalEntry.findMany({
        where: { accountId, orgId, sourceDocType: kind, sourceDocId: doc.id, status: 'POSTED', reversesId: null },
        select: { id: true },
      });
      for (const e of entries) {
        await reverseEntry({
          accountId,
          orgId,
          branchId,
          userId: req.auth!.userId,
          entryId: e.id,
          narration: `${cfg.resource} ${doc.number} removed`,
        });
      }

      await table().delete({ where: { id: doc.id } });
      res.json({ ok: true, reversedEntries: entries.length });
    }
  );
}

(['BILL', 'CREDIT_NOTE', 'DEBIT_NOTE', 'EXPENSE'] as DocKind[]).forEach(register);

/** Release a held purchase-side document only after its final approval. */
export async function postApprovedPurchaseDoc(opts: {
  accountId: string; orgId: string; branchId: string; userId: string;
  kind: DocKind; docId: string;
}) {
  const cfg = CONFIG[opts.kind];
  const table = (prisma as any)[cfg.model];
  const doc = await table.findFirst({ where: {
    id: opts.docId, accountId: opts.accountId, orgId: opts.orgId, branchId: opts.branchId,
  } });
  if (!doc) throw new Error('Approval document not found');
  if (doc.status !== 'Pending Approval') throw new Error('Document is not pending approval');
  const existing = await prisma.journalEntry.findFirst({ where: {
    accountId: opts.accountId, orgId: opts.orgId, sourceDocType: opts.kind,
    sourceDocId: doc.id, status: 'POSTED', reversesId: null,
  } });
  const periodModule = periodLockModuleForSource(opts.kind);
  if (periodModule) await assertPeriodUnlocked({ accountId: opts.accountId, orgId: opts.orgId,
    userId: opts.userId, module: periodModule, date: doc.date });
  if (!existing) {
    await ensureLedgerSetup(opts.accountId, opts.orgId, opts.userId);
    const fxRate = num(doc.exchangeRate) || 1;
    const extras = spreadExtras(doc);
    await postEntry({
    accountId: opts.accountId, orgId: opts.orgId, branchId: opts.branchId, userId: opts.userId,
    date: doc.date, journalCode: cfg.journalCode,
    narration: `${cfg.resource} ${doc.number} - ${doc.partyName} (approved)`,
    sourceDocType: opts.kind, sourceDocId: doc.id,
    lines: cfg.lines({
      partyId: doc.partyId, partyName: doc.partyName,
      subtotal: toBase(num(doc.subtotal), fxRate),
      cgstTotal: toBase(num(doc.cgstTotal), fxRate), sgstTotal: toBase(num(doc.sgstTotal), fxRate),
      igstTotal: toBase(num(doc.igstTotal), fxRate), total: toBase(num(doc.total), fxRate),
      tdsAmount: toBase(num(extras.tdsAmount), fxRate),
      tdsLedgerAccountId: extras.tdsLedgerAccountId,
      dimensions: extras.dimensions,
      items: baseDocItems(storedItems(doc), fxRate),
    }),
    });
  }
  const { heldStatus, ...restExtras } = spreadExtras(doc);
  await table.update({ where: { id: doc.id }, data: {
    status: typeof heldStatus === 'string' && heldStatus ? heldStatus : 'Unpaid',
    extrasJson: Object.keys(restExtras).length ? JSON.stringify(restExtras) : null,
  } });
}
