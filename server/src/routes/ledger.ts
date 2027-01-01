import { Router, type Request } from 'express';
import { fromPaise, toPaise } from '../utils/money.js';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { accessForRequest, COMPANY_WIDE } from '../services/access.js';
import { permKey } from '../constants/permissionCatalog.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import {
  balanceSheet,
  ensureLedgerSetup,
  fiscalYearFor,
  postManualEntry,
  profitAndLoss,
  reverseEntry,
  trialBalance,
  verifyHashChain,
} from '../services/ledger.js';
import { recordAudit } from '../services/auditTrail.js';
import { recordBankDateChange } from '../services/bankDateAudit.js';
import { PAYROLL_SOURCES } from '../services/integrity/crossStore.js';
import { assertPeriodUnlocked, getPeriodLockPolicy, normalisePeriodLockPolicy, PERIOD_LOCK_MODULES } from '../services/periodLock.js';
import { codeFormatFor, reservePartyCode } from '../services/partyCodeNumbering.js';
import { isFeatureEnabled } from '../services/features.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { allocateNumber, ensureDefaultSeries } from '../services/numbering.js';
import { evaluateApproval, findMatchingRules } from '../services/approvals.js';

export const ledgerRouter = Router();
ledgerRouter.use(requireAuth, requireTenantContext);

const MODULE = 'ACCOUNTING';
const SUB = 'Ledger';

const manualEntrySchema = z.object({
  seriesId: z.string().optional(),
  number: z.string().trim().min(1).max(200).optional(),
  date: z.string().min(1),
  journalCode: z.string().min(1).default('JV'),
  narration: z.string().max(500).optional().nullable(),
  refNo: z.string().trim().max(200).optional().nullable(),
  refDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().nullable(),
  replacesEntryId: z.string().min(1).optional(),
  requestId: z.string().uuid().optional(),
  entryNo: z.string().trim().min(1).max(80).optional(),
  lines: z
    .array(
      z.object({
        ledgerAccountId: z.string().optional(),
        chartAccount: z.object({
          name: z.string().trim().min(1).max(160),
          code: z.string().trim().max(40).optional(),
          accountType: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
        }).optional(),
        controlKind: z.string().optional(),
        debit: z.number().optional(),
        credit: z.number().optional(),
        partyType: z.enum(['CUSTOMER', 'VENDOR']).optional().nullable(),
        partyId: z.string().optional().nullable(),
        description: z.string().max(300).optional().nullable(),
        dimensions: z.array(z.object({ kind: z.enum(['COST_CENTRE', 'PROFIT_CENTRE']), mode: z.enum(['percentage', 'amount']), allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().optional(), amount: z.number().optional() })).min(1) })).max(2).optional(),
      })
    )
    .min(2),
});

const requireOrgMatch = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

// Idempotent: creates the default chart of accounts + journals for the org.
ledgerRouter.post('/orgs/:orgId/ledger/setup', requirePermission(MODULE, PermissionAction.CREATE, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  await ensureLedgerSetup(req.tenant!.accountId, req.tenant!.orgId, req.auth!.userId);
  const accounts = await prisma.ledgerAccount.findMany({
    where: { orgId: req.tenant!.orgId },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, name: true, accountType: true, controlKind: true },
  });
  res.json({ accounts });
});

// Create one ledger account. Exists so client-side chart entries (a bank
// account added under "Bank Accounts", a new cash box) become real server
// ledgers — with controlKind CASH/BANK they immediately appear as payment
// modes in receipt/payment entry.
const accountCreateSchema = z.object({
  useLedgerSeries: z.boolean().optional(),
  unavailableCodes: z.array(z.string().trim().toUpperCase()).optional(),
  code: z.string().max(40).optional(),
  name: z.string().min(1).max(160),
  accountType: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
  controlKind: z.enum(['CASH', 'BANK']).optional().nullable(),
  sourceKey: z.string().max(120).optional().nullable(),
});

ledgerRouter.get('/orgs/:orgId/ledger/code-format', requirePermission(MODULE, PermissionAction.CREATE, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const [org, counter] = await Promise.all([
    platformPrisma.org.findFirstOrThrow({ where: { accountId, id: orgId }, select: { profileJson: true } }),
    prisma.partyCodeCounter.findFirst({ where: { accountId, orgId, kind: 'LEDGER', branchScope: '' } }),
  ]);
  const format = codeFormatFor(org.profileJson, 'LEDGER');
  res.json({ format: { ...format, nextNumber: Number(counter?.nextNumber ?? format.nextNumber) } });
});

ledgerRouter.post('/orgs/:orgId/ledger/accounts', requirePermission(MODULE, PermissionAction.CREATE, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = accountCreateSchema.parse(req.body);
  await ensureLedgerSetup(accountId, orgId, req.auth!.userId);

  // Same client chart row re-synced (e.g. rename) updates instead of duplicating.
  const sourceKey = String(body.sourceKey || '').trim() || null;
  // Only new chart ledgers use this series. Re-syncs, imports and built-in
  // accounts keep their original codes without advancing the counter.
  if (body.useLedgerSeries) {
    if (!sourceKey) return res.status(400).json({ error: 'A ledger creation key is required' });
    const account = await prisma.$transaction(async tx => {
      const select = { id: true, code: true, name: true, accountType: true, controlKind: true } as const;
      const existing = await tx.ledgerAccount.findFirst({ where: { orgId, sourceSystem: 'client-chart', sourceKey }, select });
      if (existing) return existing;
      const org = await platformPrisma.org.findFirstOrThrow({ where: { accountId, id: orgId }, select: { profileJson: true } });
      const format = codeFormatFor(org.profileJson, 'LEDGER');
      const requested = String(body.code || '').trim().toUpperCase();
      if (format.mode === 'manual' && !requested) throw Object.assign(new Error('Enter a ledger code.'), { status: 400 });
      if (format.mode === 'automatic' && requested) throw Object.assign(new Error('Manual ledger codes are disabled.'), { status: 400 });
      if (requested && (!/^[A-Z0-9_/-]+$/.test(requested) || (requested.match(/\d/g) || []).length > 10)) {
        throw Object.assign(new Error('Invalid ledger code.'), { status: 400 });
      }
      if (requested && await tx.ledgerAccount.findFirst({ where: { orgId, code: requested }, select: { id: true } })) {
        throw Object.assign(new Error('This ledger code is already in use.'), { status: 409 });
      }
      const code = requested || await reservePartyCode(tx, accountId, orgId, 'LEDGER', format, new Set(body.unavailableCodes));
      return tx.ledgerAccount.create({
        data: {
          accountId, orgId, code, name: body.name, accountType: body.accountType,
          controlKind: body.controlKind ?? null, sourceSystem: 'client-chart', sourceKey, createdByUserId: req.auth!.userId,
        },
        select,
      });
    });
    return res.status(201).json({ account });
  }
  if (sourceKey) {
    const existing = await prisma.ledgerAccount.findFirst({
      where: { orgId, sourceSystem: 'client-chart', sourceKey },
      select: { id: true, code: true, accountType: true },
    });
    /* A ledger that already carries postings keeps its type: retyping it would
       move every past line to another statement (an asset into expenses). */
    const postedTo = (ledgerAccountId: string) => prisma.journalLine.count({ where: { orgId, ledgerAccountId } });
    if (existing) {
      if (body.accountType && body.accountType !== existing.accountType && await postedTo(existing.id)) {
        return res.status(409).json({ error: `Ledger ${existing.code} has postings, so its type cannot change from ${existing.accountType} to ${body.accountType}` });
      }
      const requestedCode = String(body.code || '').trim();
      const codeOwner = requestedCode && requestedCode !== existing.code
        ? await prisma.ledgerAccount.findFirst({ where: { orgId, branchId: null, code: requestedCode }, select: { id: true } }) : null;
      const updated = await prisma.ledgerAccount.update({
        where: { id: existing.id },
        data: { name: body.name, accountType: body.accountType, code: requestedCode && !codeOwner ? requestedCode : existing.code, controlKind: body.controlKind ?? undefined, isActive: true },
        select: { id: true, code: true, name: true, accountType: true, controlKind: true },
      });
      return res.json({ account: updated });
    }
    const matchingCode = String(body.code || '').trim() ? await prisma.ledgerAccount.findFirst({
      where: { orgId, branchId: null, code: String(body.code).trim() },
      select: { id: true, sourceKey: true, accountType: true, controlKind: true },
    }) : null;
    /* A control ledger (receivables, tax, stock …) is the system's own and is
       never taken over by an imported chart row, and a posted ledger keeps
       its type. */
    if (matchingCode && !matchingCode.sourceKey && matchingCode.controlKind) {
      return res.status(409).json({ error: `Ledger code ${body.code} is a system ledger; give this row another code` });
    }
    if (matchingCode && !matchingCode.sourceKey && body.accountType && body.accountType !== matchingCode.accountType && await postedTo(matchingCode.id)) {
      return res.status(409).json({ error: `Ledger code ${body.code} has postings as ${matchingCode.accountType}; give this row another code` });
    }
    if (matchingCode && !matchingCode.sourceKey) {
      const updated = await prisma.ledgerAccount.update({
        where: { id: matchingCode.id },
        data: { name: body.name, accountType: body.accountType, sourceSystem: 'client-chart', sourceKey, isActive: true },
        select: { id: true, code: true, name: true, accountType: true, controlKind: true },
      });
      return res.json({ account: updated });
    }
    if (matchingCode) return res.status(409).json({ error: `Ledger code ${body.code} belongs to another chart ledger` });
  }

  // Allocate the next free code in the account-type's range when none given.
  let code = String(body.code || '').trim();
  if (!code) {
    const prefix = body.controlKind === 'BANK' ? '12' : body.controlKind === 'CASH' ? '11' : '19';
    const peers = await prisma.ledgerAccount.findMany({
      where: { orgId, code: { startsWith: prefix } },
      select: { code: true },
    });
    const max = peers.reduce((m, p) => Math.max(m, Number(p.code) || 0), Number(`${prefix}00`));
    code = String(max + 1);
  }

  const account = await prisma.ledgerAccount.create({
    data: {
      accountId,
      orgId,
      branchId: null,
      code,
      name: body.name,
      accountType: body.accountType,
      controlKind: body.controlKind ?? null,
      sourceSystem: sourceKey ? 'client-chart' : null,
      sourceKey,
      createdByUserId: req.auth!.userId,
    },
    select: { id: true, code: true, name: true, accountType: true, controlKind: true },
  });

  res.status(201).json({ account });
});

// requirePermission has checked the active branch. Other memberships can
// have different roles and must never inherit the active warehouse's rights.
async function reportBranchIds(req: Request, all = req.query.allBranches === 'true') {
  const { branchId, allowedBranchIds } = req.tenant!;
  if (!all) return [branchId];
  if (allowedBranchIds.length <= 1) return allowedBranchIds;
  const view = permKey(MODULE, SUB, PermissionAction.VIEW);
  const company = await accessForRequest(req, COMPANY_WIDE);
  if (company.permissions.has(view)) return allowedBranchIds;
  const visible: string[] = [];
  for (const id of allowedBranchIds) {
    if (id === branchId || (await accessForRequest(req, id)).permissions.has(view)) visible.push(id);
  }
  return visible;
}

ledgerRouter.get('/orgs/:orgId/ledger/accounts', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const allowedBranchIds = await reportBranchIds(req, true);
  const accounts = await prisma.ledgerAccount.findMany({
    where: {
      accountId,
      orgId,
      ...(req.query.includeInactive === 'true' ? {} : { isActive: true }),
      OR: [{ branchId: null }, { branchId: { in: allowedBranchIds } }],
    },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, name: true, accountType: true, controlKind: true, branchId: true, isActive: true },
  });
  res.json({ accounts });
});

ledgerRouter.get('/orgs/:orgId/ledger/trial-balance', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const result = await trialBalance({
    accountId: req.tenant!.accountId,
    orgId: req.tenant!.orgId,
    branchIds: await reportBranchIds(req),
    fromDate: req.query.from ? String(req.query.from) : undefined,
    toDate: req.query.to ? String(req.query.to) : undefined,
  });
  res.json(result);
});

/**
 * Profit and loss, and the balance sheet, from posted journal lines.
 *
 * They were added up in the browser from the balances its own copy of the
 * books held, so anything posted on the server alone — a payroll journal, an
 * entry made on another machine — was missing from them while the trial
 * balance, which is computed here, showed it. Both are now the trial balance
 * rearranged (services/ledger.ts), with the same branch scope and dates.
 */
ledgerRouter.get('/orgs/:orgId/ledger/profit-loss', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  res.json(
    await profitAndLoss({
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      branchIds: await reportBranchIds(req),
      fromDate: req.query.from ? String(req.query.from) : undefined,
      toDate: req.query.to ? String(req.query.to) : undefined,
    })
  );
});

ledgerRouter.get('/orgs/:orgId/ledger/balance-sheet', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  res.json(
    await balanceSheet({
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      branchIds: await reportBranchIds(req),
      asOf: req.query.asOf ? String(req.query.asOf) : undefined,
    })
  );
});

/**
 * Checks the tamper-evidence the ledger has always written and never read:
 * every posted entry's hash recomputed from its lines, and every link to the
 * entry before it found. `ok: false` means an entry was changed or removed
 * after posting.
 */
ledgerRouter.get('/orgs/:orgId/ledger/verify-chain', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  res.json(
    await verifyHashChain({
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      branchIds: await reportBranchIds(req),
    })
  );
});

/**
 * One account's ledger: every posted line, oldest first, with a running
 * balance — the drill-down a trial balance row opens into. REVERSED entries
 * are included alongside POSTED because their contras are, and hiding one
 * side of a reversal would make the running balance lie.
 */
ledgerRouter.get('/orgs/:orgId/ledger/accounts/:ledgerAccountId/lines', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;

  const branchIds = await reportBranchIds(req);
  const account = await prisma.ledgerAccount.findFirst({
    where: {
      id: String(req.params.ledgerAccountId), accountId: req.tenant!.accountId, orgId: req.tenant!.orgId,
      OR: [{ branchId: null }, { branchId: { in: branchIds } }],
    },
    select: { id: true, code: true, name: true, accountType: true },
  });
  if (!account) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }

  const from = req.query.from ? String(req.query.from) : undefined;
  const to = req.query.to ? String(req.query.to) : undefined;

  const lines = await prisma.journalLine.findMany({
    where: {
      ledgerAccountId: account.id,
      entry: {
        accountId: req.tenant!.accountId,
        orgId: req.tenant!.orgId,
        branchId: { in: branchIds },
        status: { in: ['POSTED', 'REVERSED'] },
        ...(from || to
          ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
    },
    orderBy: [{ entry: { date: 'asc' } }, { id: 'asc' }],
    take: 1000,
    include: {
      entry: {
        select: { id: true, entryNo: true, date: true, narration: true, sourceDocType: true, sourceDocId: true, status: true },
      },
    },
  });

  let runningPaise = 0;
  const rows = lines.map((l) => {
    const debit = Number(l.debit);
    const credit = Number(l.credit);
    runningPaise += toPaise(debit) - toPaise(credit);
    return {
      id: l.id,
      date: l.entry.date,
      entryNo: l.entry.entryNo,
      narration: l.description || l.entry.narration || '',
      sourceDocType: l.entry.sourceDocType,
      sourceDocId: l.entry.sourceDocId,
      status: l.entry.status,
      debit,
      credit,
      running: fromPaise(runningPaise),
    };
  });

  res.json({ account, rows, truncated: lines.length === 1000 });
});

ledgerRouter.get('/orgs/:orgId/ledger/entries', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  /* ?limit (default 50, most 500) and ?offset page through every entry. */
  const take = Math.min(500, Math.max(1, Number(req.query.limit || 50)));
  const skip = Math.max(0, Number(req.query.offset) || 0);
  const cursor = String(req.query.cursor || "").trim();
  const branchIds = await reportBranchIds(req);
  const entries = await prisma.journalEntry.findMany({
    where: {
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      branchId: { in: branchIds },
      ...(req.query.docType ? { sourceDocType: String(req.query.docType) } : {}),
      ...(req.query.docId ? { sourceDocId: String(req.query.docId) } : {}),
    },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    skip: cursor ? 1 : skip,
    ...(cursor ? { cursor: { id: cursor } } : {}),
    include: {
      lines: {
        select: {
          id: true,
          // The browser keeps this against its own chart row, so a journal it
          // hydrated can later be edited against the same server account.
          ledgerAccountId: true,
          partyId: true,
          partyType: true,
          debit: true,
          credit: true,
          description: true,
          ledgerAccount: { select: { code: true, name: true, controlKind: true } },
          dimensionAllocations: { select: { dimensionId: true, amount: true, dimension: { select: { kind: true } } } },
        },
      },
    },
  });

  const page = entries.slice(0, take);
  const sourceIds = (type: string) => page.filter(entry => entry.sourceDocType === type).map(entry => entry.sourceDocId).filter((id): id is string => Boolean(id));
  const scope = { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId, branchId: { in: branchIds } };
  const [invoices, bills, expenses, credits, debits] = await Promise.all([
    prisma.invoice.findMany({ where: { ...scope, id: { in: sourceIds('INVOICE') } }, select: { id: true, number: true, customerName: true, customerId: true } }),
    prisma.bill.findMany({ where: { ...scope, id: { in: sourceIds('BILL') } }, select: { id: true, number: true, partyName: true, partyId: true } }),
    prisma.expense.findMany({ where: { ...scope, id: { in: sourceIds('EXPENSE') } }, select: { id: true, number: true, partyName: true, partyId: true } }),
    prisma.creditNote.findMany({ where: { ...scope, id: { in: sourceIds('CREDIT_NOTE') } }, select: { id: true, number: true, partyName: true, partyId: true } }),
    prisma.debitNote.findMany({ where: { ...scope, id: { in: sourceIds('DEBIT_NOTE') } }, select: { id: true, number: true, partyName: true, partyId: true } }),
  ]);
  const parties = new Map<string, { name: string; id: string | null; number: string }>([...invoices.map(doc => [doc.id, { name: doc.customerName, id: doc.customerId, number: doc.number }] as const), ...[...bills, ...expenses, ...credits, ...debits].map(doc => [doc.id, { name: doc.partyName, id: doc.partyId, number: doc.number }] as const)]);
  res.json({
    nextCursor: entries.length > take ? page[page.length - 1]?.id : null,
    entries: page.map((e) => ({
      ...e,
      sourcePartyName: parties.get(e.sourceDocId || '')?.name || null,
      sourcePartyId: parties.get(e.sourceDocId || '')?.id || null,
      sourceNumber: parties.get(e.sourceDocId || '')?.number || null,
      lines: e.lines.map(({ dimensionAllocations, ...l }) => ({ ...l, debit: Number(l.debit), credit: Number(l.credit),
        dimensions: (['COST_CENTRE', 'PROFIT_CENTRE'] as const).flatMap(kind => {
          const allocations = dimensionAllocations.filter(row => row.dimension.kind === kind);
          if (!allocations.length) return [];
          return [{ kind, mode: allocations.length === 1 ? 'percentage' : 'amount', allocations: allocations.map(row => allocations.length === 1 ? { dimensionId: row.dimensionId, percentage: 100 } : { dimensionId: row.dimensionId, amount: Number(row.amount) }) }];
        }),
      })),
    })),
  });
});

ledgerRouter.post('/orgs/:orgId/ledger/entries', requirePermission(MODULE, PermissionAction.CREATE, SUB), (req, res, next) => {
  if (req.body?.replacesEntryId) return requirePermission(MODULE, PermissionAction.EDIT, SUB)(req, res, next);
  next();
}, async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const body = manualEntrySchema.parse(req.body);
  const { accountId, orgId, branchId } = req.tenant!;
  const userId = req.auth!.userId;
  const debit = body.lines.reduce((sum, line) => sum + Math.round(Number(line.debit || 0) * 100), 0);
  const credit = body.lines.reduce((sum, line) => sum + Math.round(Number(line.credit || 0) * 100), 0);
  if (debit <= 0 || debit !== credit || body.lines.some(line => Number(line.debit || 0) < 0 || Number(line.credit || 0) < 0 || (Number(line.debit || 0) > 0) === (Number(line.credit || 0) > 0))) {
    return res.status(400).json({ error: 'Journal entry does not balance. Enter non-zero debit and credit lines.' });
  }
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'journal', date: body.date });
  const amount = debit / 100;
  if (await isFeatureEnabled(accountId, orgId, 'approvals') && (await findMatchingRules({ accountId, orgId, branchId, docType: 'JOURNAL', amount })).length) {
    const ids = body.lines.flatMap(line => line.ledgerAccountId ? [line.ledgerAccountId] : []);
    const accounts = await prisma.ledgerAccount.count({ where: { accountId, orgId, id: { in: [...new Set(ids)] }, isActive: true, OR: [{ branchId: null }, { branchId }] } });
    if (accounts !== new Set(ids).size) return res.status(400).json({ error: 'Choose active ledgers from this company and branch.' });
    await ensureDefaultSeries({ accountId, orgId, branchId, docType: 'JOURNAL', userId });
    const pending = await prisma.$transaction(async tx => {
      const assigned = body.entryNo ? { number: body.entryNo } : await allocateNumber(tx, { accountId, orgId, branchId, docType: 'JOURNAL', userId, date: body.date, seriesId: body.seriesId });
      return tx.pendingApprovalDoc.create({ data: { accountId, orgId, branchId, docType: 'JOURNAL', dataJson: JSON.stringify({ ...body, entryNo: assigned.number }), createdByUserId: userId } });
    });
    try {
      const outcome = await evaluateApproval({ accountId, orgId, branchId, userId, docType: 'JOURNAL', docId: pending.id, amount });
      if (outcome.required) return res.status(202).json({ approvalRequired: true, docId: pending.id, number: JSON.parse(pending.dataJson).entryNo, ruleName: outcome.ruleName });
      const entry = await postManualEntry({ accountId, orgId, branchId, userId, ...body, entryNo: JSON.parse(pending.dataJson).entryNo, sourceDocType: 'MANUAL', sourceDocId: pending.id, lines: body.lines as any });
      await prisma.pendingApprovalDoc.update({ where: { id: pending.id }, data: { status: 'POSTED' } });
      return res.status(201).json({ entry });
    } catch (error) {
      await prisma.pendingApprovalDoc.update({ where: { id: pending.id }, data: { status: 'CANCELLED' } });
      throw error;
    }
  }
  const entry = await postManualEntry({
    accountId: req.tenant!.accountId,
    orgId: req.tenant!.orgId,
    branchId: req.tenant!.branchId,
    userId: req.auth!.userId,
    date: body.date,
    journalCode: body.journalCode,
    narration: body.narration ?? null,
    refNo: body.refNo,
    refDate: body.refDate,
    sourceDocType: 'MANUAL',
    sourceDocId: body.requestId ? `manual:${userId}:${body.requestId}` : undefined,
    entryNo: body.entryNo,
    seriesId: body.seriesId,
    replacesEntryId: body.replacesEntryId,
    lines: body.lines as any,
  });
  res.status(201).json({ entry });
});

/**
 * Reconciling a contra entry against the bank statement.
 *
 * A contra (money between two of the company's own cash or bank accounts) is
 * a journal entry, and journals had nowhere on the server to hold reconciled
 * state, so a reconciled contra read unreconciled after every reload. The
 * posting is untouched — reconciling states what the bank shows — and the
 * bank-date history is written in the same transaction.
 */
const reconcileEntrySchema = z.object({
  reconciled: z.boolean(),
  bankDate: z.string().optional().nullable(),
  statementRef: z.string().max(120).optional().nullable(),
});

ledgerRouter.patch(
  '/orgs/:orgId/ledger/entries/:entryId/reconcile',
  requirePermission('CASHBANK', PermissionAction.EDIT, 'Bank Transactions'),
  async (req, res) => {
    const { accountId, orgId, branchId } = req.tenant!;
    if (String(req.params.orgId) !== orgId) return res.status(403).json({ error: 'orgId mismatch' });
    const entry = await prisma.journalEntry.findFirst({ where: { id: String(req.params.entryId), accountId, orgId, branchId } });
    if (!entry) return res.status(404).json({ error: 'Entry not found' });
    if (entry.status !== 'POSTED') return res.status(409).json({ error: 'Only a posted entry can be reconciled' });

    const body = reconcileEntrySchema.parse(req.body);
    const next = {
      reconciled: body.reconciled,
      bankDate: body.bankDate ? new Date(body.bankDate) : body.reconciled ? new Date() : null,
      statementRef: body.statementRef ?? null,
    };
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.journalEntry.update({ where: { id: entry.id }, data: next });
      await recordBankDateChange(tx, {
        accountId,
        orgId,
        kind: 'CONTRA',
        sourceId: entry.id,
        voucherNo: entry.entryNo,
        transactionDate: entry.date,
        before: { reconciled: entry.reconciled, bankDate: entry.bankDate },
        after: next,
        userId: req.auth!.userId,
      });
      return updated;
    });
    res.json({ entry: { id: row.id, reconciled: row.reconciled, bankDate: row.bankDate, statementRef: row.statementRef } });
  }
);

ledgerRouter.post('/orgs/:orgId/ledger/entries/:entryId/reverse', requirePermission(MODULE, PermissionAction.EDIT, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  /* GAP-010: Payroll records that it posted this; reversed here, Payroll would go on saying so. */
  const { accountId, orgId, branchId } = req.tenant!;
  const source = await prisma.journalEntry.findFirst({
    where: { id: String(req.params.entryId), accountId, orgId, branchId }, select: { sourceDocType: true },
  });
  if (!source) return res.status(404).json({ error: 'Journal entry not found' });
  if (source.sourceDocType && PAYROLL_SOURCES.has(source.sourceDocType)) {
    return res.status(409).json({ code: 'POSTED_BY_PAYROLL', error: 'Payroll posted this journal. Correct it in Payroll, so Payroll and the books agree.' });
  }
  const reversal = await reverseEntry({
    accountId: req.tenant!.accountId,
    orgId: req.tenant!.orgId,
    branchId: req.tenant!.branchId,
    userId: req.auth!.userId,
    entryId: String(req.params.entryId),
    date: req.body?.date ? String(req.body.date) : undefined,
    narration: req.body?.narration ? String(req.body.narration) : undefined,
  });
  res.status(201).json({ entry: reversal });
});

// ---- period lock -----------------------------------------------------------

const moduleRuleSchema = z.object({
  enabled: z.boolean(),
  manualThrough: z.string().date().or(z.literal('')),
  exemptUserIds: z.array(z.string().min(1)).default([]),
}).strict().refine(rule => !rule.enabled || !!rule.manualThrough, {
  path: ['manualThrough'], message: 'Choose a date for each locked module.',
});
const periodPolicySchema = z.object({ enabled: z.boolean(), modules: z.object(Object.fromEntries(PERIOD_LOCK_MODULES.map((key) => [key, moduleRuleSchema])) as Record<typeof PERIOD_LOCK_MODULES[number], typeof moduleRuleSchema>), exemptUserIds: z.array(z.string().min(1)) });

// Entry forms need the cutoffs even for members without company settings access.
// Only return exceptions belonging to the authenticated member.
ledgerRouter.get('/orgs/:orgId/ledger/period-lock-policy/mine', async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const policy = await getPeriodLockPolicy(accountId, orgId);
  const mine = (id: string) => id === req.auth!.userId;
  policy.exemptUserIds = policy.exemptUserIds.filter(mine);
  for (const rule of Object.values(policy.modules)) rule.exemptUserIds = rule.exemptUserIds.filter(mine);
  res.json({ policy });
});

ledgerRouter.get('/orgs/:orgId/ledger/period-lock-policy', requirePermission('SETTINGS', PermissionAction.VIEW, 'Company Profile'), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  res.json({ policy: await getPeriodLockPolicy(req.tenant!.accountId, req.tenant!.orgId) });
});

ledgerRouter.put('/orgs/:orgId/ledger/period-lock-policy', requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile'), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  if (!(await isFeatureEnabled(req.tenant!.accountId, req.tenant!.orgId, 'periodLock'))) return res.status(409).json({ error: 'Enable Period Lock under Features → Organisation before saving its rules.' });
  const policy = normalisePeriodLockPolicy(periodPolicySchema.parse(req.body));
  const { accountId, orgId } = req.tenant!;
  const exceptionIds = [...new Set([...policy.exemptUserIds, ...PERIOD_LOCK_MODULES.flatMap((key) => policy.modules[key].exemptUserIds)])];
  const members = await platformPrisma.userOrgMembership.findMany({ where: { accountId, orgId, userId: { in: exceptionIds } }, select: { userId: true } });
  if (members.length !== exceptionIds.length) return res.status(400).json({ error: 'An exception user is not a member of this organization.' });
  const row = await prisma.orgMaster.upsert({
    where: { accountId_orgId_kind_name: { accountId, orgId, kind: 'PERIOD_LOCK', name: 'Organization' } },
    create: { accountId, orgId, kind: 'PERIOD_LOCK', name: 'Organization', dataJson: JSON.stringify(policy), createdByUserId: req.auth!.userId },
    update: { dataJson: JSON.stringify(policy) },
  });
  await recordAudit(req, {
    entity: 'PeriodLockPolicy',
    entityId: row.id,
    action: 'PERIOD_LOCK_POLICY_SAVED',
    message: `Period lock rules ${policy.enabled ? 'saved' : 'saved (switched off)'}`,
    metadata: { policy },
  });
  res.json({ policy, updatedAt: row.updatedAt });
});

const lockSchema = z.object({
  lockedThrough: z.string().min(1).nullable(),
  /* Required to reopen: removing a lock, or moving it to an earlier date. */
  reason: z.string().trim().max(500).optional().nullable(),
});

/** What a change to a lock does: closes books, closes more of them, or reopens some. */
const lockAction = (previous: string | null, next: string | null) =>
  !next || (previous && next < previous) ? 'REOPEN' : !previous ? 'LOCK' : 'EXTEND';

ledgerRouter.get('/orgs/:orgId/ledger/fiscal-years', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const years = await prisma.fiscalYear.findMany({
    where: { orgId: req.tenant!.orgId },
    orderBy: { name: 'desc' },
  });
  res.json({ fiscalYears: years });
});

ledgerRouter.post('/orgs/:orgId/ledger/fiscal-years/:name/lock', requirePermission(MODULE, PermissionAction.APPROVE, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const body = lockSchema.parse(req.body);
  const name = String(req.params.name);

  const fy =
    (await prisma.fiscalYear.findFirst({ where: { orgId: req.tenant!.orgId, name } })) ||
    (await (async () => {
      const spec = fiscalYearFor(`${name.slice(0, 4)}-04-01`);
      return prisma.fiscalYear.create({
        data: {
          accountId: req.tenant!.accountId,
          orgId: req.tenant!.orgId,
          name: spec.name,
          startDate: spec.startDate,
          endDate: spec.endDate,
          createdByUserId: req.auth!.userId,
        },
      });
    })());

  if (body.lockedThrough && (body.lockedThrough < fy.startDate || body.lockedThrough > fy.endDate)) {
    return res.status(400).json({ error: 'Lock date must be within the selected financial year.' });
  }

  const previous = fy.lockedThrough ?? null;
  const next = body.lockedThrough ?? null;
  if (previous === next) return res.json({ fiscalYear: fy });

  /*
   * Reopening closed books is logged with its reason, in the same
   * transaction as the change, so a period can never have been reopened
   * without the record saying who did it and why. Anyone with the approve
   * right may still do it; what changed is that it is never silent.
   */
  const action = lockAction(previous, next);
  const reason = body.reason ? String(body.reason).trim() : '';
  if (action === 'REOPEN' && reason.length < 3) {
    return res.status(400).json({ code: 'REASON_REQUIRED', error: 'Say why the books are being reopened.' });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.fiscalYear.update({ where: { id: fy.id }, data: { lockedThrough: next } });
    await tx.periodLockChange.create({
      data: {
        accountId: req.tenant!.accountId,
        orgId: req.tenant!.orgId,
        fiscalYearId: fy.id,
        fiscalYearName: fy.name,
        previousLockedThrough: previous,
        lockedThrough: next,
        action,
        reason: reason || null,
        byUserId: req.auth!.userId,
      },
    });
    return row;
  });

  await recordAudit(req, {
    entity: 'FiscalYear',
    entityId: fy.id,
    action: `PERIOD_${action}`,
    message:
      action === 'REOPEN'
        ? `Books for ${fy.name} reopened${next ? ` back to ${next}` : ''} (were closed through ${previous}): ${reason}`
        : `Books for ${fy.name} closed through ${next}`,
    metadata: { fiscalYear: fy.name, previousLockedThrough: previous, lockedThrough: next, reason: reason || null },
  });

  res.json({ fiscalYear: updated });
});

/** Every change to the locks, newest first: the record an auditor reads. */
ledgerRouter.get('/orgs/:orgId/ledger/period-lock-changes', requirePermission(MODULE, PermissionAction.VIEW, SUB), async (req, res) => {
  if (!requireOrgMatch(req, res)) return;
  const changes = await prisma.periodLockChange.findMany({
    where: { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId },
    orderBy: { at: 'desc' },
    take: 200,
  });
  res.json({ changes });
});
