import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';

import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { recordBankDateChange } from '../services/bankDateAudit.js';
import { sentOnly } from '../utils/sentOnly.js';
import { assertPeriodUnlocked } from '../services/periodLock.js';

/**
 * The cash and bank book.
 *
 * The last collection that lived only in a browser. Money moving through a bank
 * account was recorded here and nowhere else, so clearing site data lost the
 * cash book — and the reconciliation screen, which reads these for the book
 * side, could match a statement line against one and then had nothing to mark.
 *
 * Deliberately not Payment. A payment is a voucher against a party with
 * allocations behind it; these are the account's own movements — a bank charge,
 * interest, a transfer between two of your own accounts — which have no party
 * and settle nothing.
 */
export const bankBookRouter = Router();
bankBookRouter.use(requireAuth, requireTenantContext);

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

const VIEW = requirePermission('CASHBANK', PermissionAction.VIEW, 'Cash & Bank');
const EDIT = requirePermission('CASHBANK', PermissionAction.CREATE, 'Cash & Bank');

const dec = (v: number | null | undefined) =>
  v === null || v === undefined ? null : new Prisma.Decimal(Number(v).toFixed(2));

const entrySchema = z.object({
  ledgerAccountId: z.string().min(1),
  contraLedgerAccountId: z.string().optional().nullable(),
  direction: z.enum(['IN', 'OUT']),
  date: z.string().min(1),
  amount: z.number(),
  narration: z.string().max(500).optional().nullable(),
  reference: z.string().max(200).optional().nullable(),
  source: z.enum(['MANUAL', 'STATEMENT']).optional(),
  linkedPaymentId: z.string().optional().nullable(),
  statementImport: z.object({
    batchId: z.string().trim().min(1).max(120),
    fileName: z.string().trim().min(1).max(500),
    row: z.number().int().positive(),
    originalDate: z.string().trim().min(1).max(100),
  }).optional(),
});

const out = (r: any) => ({
  ...r,
  amount: Number(r.amount),
});

bankBookRouter.get('/orgs/:orgId/bank-book', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, allowedBranchIds } = req.tenant!;
  const ledgerAccountId = String(req.query.ledgerAccountId || '').trim();

  const rows = await prisma.bankBookEntry.findMany({
    where: {
      accountId, orgId,
      OR: [{ branchId: null }, { branchId: { in: allowedBranchIds } }],
      ...(ledgerAccountId ? { ledgerAccountId } : {}),
    },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: Math.min(2000, Math.max(1, Number(req.query.limit) || 1000)),
    skip: Math.max(0, Number(req.query.offset) || 0),
  });
  res.json({ entries: rows.map(out) });
});

bankBookRouter.post('/orgs/:orgId/bank-book', EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const body = entrySchema.parse(req.body);
  const userId = req.auth!.userId;
  if (body.source === 'STATEMENT' && body.linkedPaymentId) {
    return res.status(409).json({ error: 'Allocate the imported row by recording a payment or receipt.' });
  }
  const data = {
    accountId,
    orgId,
    branchId,
    ledgerAccountId: body.ledgerAccountId,
    contraLedgerAccountId: body.contraLedgerAccountId ?? null,
    direction: body.direction,
    date: body.date,
    amount: dec(Math.abs(body.amount))!,
    narration: body.narration ?? null,
    reference: body.reference ?? null,
    source: body.source ?? 'MANUAL',
    linkedPaymentId: body.linkedPaymentId ?? null,
    createdByUserId: userId,
  };

  if (body.source === 'STATEMENT' && body.statementImport) {
    const date = new Date(`${body.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== body.date || !data.amount.greaterThan(0)) {
      return res.status(400).json({ error: 'Statement rows require a valid date and positive amount.' });
    }
    const account = await prisma.ledgerAccount.findFirst({
      where: { accountId, orgId, id: body.ledgerAccountId, isActive: true, controlKind: { in: ['BANK', 'CASH'] }, OR: [{ branchId: null }, { branchId }] },
      select: { id: true },
    });
    if (!account) return res.status(400).json({ error: 'Choose an active bank or cash ledger in this company and branch.' });

    const normalized = (value?: string | null) => (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const reference = normalized(body.reference) || normalized(body.narration);
    const statementKey = createHash('sha256').update(JSON.stringify([body.date, body.direction, data.amount.toFixed(2), reference])).digest('hex');
    const identity = { orgId, ledgerAccountId: body.ledgerAccountId, statementKey };
    const { row, duplicate } = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`statement:${orgId}:${body.ledgerAccountId}:${statementKey}`}, 0))`;
      const existing = await tx.bankBookEntry.findUnique({ where: { orgId_ledgerAccountId_statementKey: identity } });
      if (existing) return { row: existing, duplicate: true };
      await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date, db: tx });
      const row = await tx.bankBookEntry.create({ data: { ...data, statementKey, statementImport: body.statementImport } });
      return { row, duplicate: false };
    });
    const entry = row.branchId == null || req.tenant!.allowedBranchIds.includes(row.branchId) ? out(row) : undefined;
    return res.status(duplicate ? 200 : 201).json({ entry, duplicate });
  }

  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date });
  const row = await prisma.bankBookEntry.create({ data });
  res.status(201).json({ entry: out(row) });
});

bankBookRouter.patch('/orgs/:orgId/bank-book/:id', EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.bankBookEntry.findFirst({
    where: { id: String(req.params.id), accountId, orgId,
      OR: [{ branchId: null }, { branchId: { in: req.tenant!.allowedBranchIds } }] },
  });
  if (!existing) return res.status(404).json({ error: 'Entry not found' });

  const body = sentOnly(entrySchema.partial().parse(req.body), req.body);
  if (existing.source === 'STATEMENT' && (
    (body.linkedPaymentId !== undefined && body.linkedPaymentId !== existing.linkedPaymentId)
    || (existing.linkedPaymentId && body.contraLedgerAccountId)
  )) {
    return res.status(409).json({ error: 'A statement allocation must be changed through its payment or receipt.' });
  }
  if (existing.source === 'STATEMENT' && (
    (body.ledgerAccountId !== undefined && body.ledgerAccountId !== existing.ledgerAccountId)
    || (body.direction !== undefined && body.direction !== existing.direction)
    || (body.date !== undefined && body.date !== existing.date)
    || (body.amount !== undefined && !existing.amount.equals(dec(Math.abs(body.amount))!))
    || (body.narration !== undefined && (body.narration || null) !== existing.narration)
    || (body.reference !== undefined && (body.reference || null) !== existing.reference)
  )) return res.status(409).json({ error: 'The original statement date, amount and reference cannot be changed. Update the allocation instead.' });
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'cashBank', date: existing.date });
  if (body.date && body.date !== existing.date) await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'cashBank', date: body.date });
  const row = await prisma.bankBookEntry.update({
    // Do not let a stale edit overwrite a voucher claimed while the period was checked.
    where: { id: existing.id, accountId, orgId, linkedPaymentId: existing.linkedPaymentId },
    data: {
      ...(body.ledgerAccountId !== undefined ? { ledgerAccountId: body.ledgerAccountId } : {}),
      ...(body.contraLedgerAccountId !== undefined ? { contraLedgerAccountId: body.contraLedgerAccountId ?? null } : {}),
      ...(body.direction !== undefined ? { direction: body.direction } : {}),
      ...(body.date !== undefined ? { date: body.date } : {}),
      ...(body.amount !== undefined ? { amount: dec(Math.abs(body.amount))! } : {}),
      ...(body.narration !== undefined ? { narration: body.narration ?? null } : {}),
      ...(body.reference !== undefined ? { reference: body.reference ?? null } : {}),
      ...(body.linkedPaymentId !== undefined ? { linkedPaymentId: body.linkedPaymentId ?? null } : {}),
    },
  }).catch((error) => {
    if (error?.code === 'P2025') return null;
    throw error;
  });
  if (!row) return res.status(409).json({ error: 'The allocation changed. Refresh Cash & Bank and try again.' });
  res.json({ entry: out(row) });
});

bankBookRouter.delete('/orgs/:orgId/bank-book/:id', EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.bankBookEntry.findFirst({
    where: { id: String(req.params.id), accountId, orgId,
      OR: [{ branchId: null }, { branchId: { in: req.tenant!.allowedBranchIds } }] },
  });
  if (!existing) return res.status(404).json({ error: 'Entry not found' });
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'cashBank', date: existing.date });
  const deleted = await prisma.bankBookEntry.deleteMany({
    where: { id: existing.id, accountId, orgId, OR: [{ source: { not: 'STATEMENT' } }, { linkedPaymentId: null }] },
  });
  if (!deleted.count) return res.status(409).json({ error: 'Reverse the linked voucher before deleting this statement row.' });
  res.json({ deleted: true, id: existing.id });
});

const reconcileSchema = z.object({
  reconciled: z.boolean(),
  bankDate: z.string().optional().nullable(),
  statementRef: z.string().max(120).optional().nullable(),
});

/**
 * Marking a book line against the statement.
 *
 * The same three columns a Payment carries, so the reconciliation screen can
 * tie off both sides of its list. Until this existed it could only save the
 * matches whose book side happened to be a receipt or a payment, and said so on
 * screen rather than quietly tying off half of what was on it.
 */
bankBookRouter.patch('/orgs/:orgId/bank-book/:id/reconcile', EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.bankBookEntry.findFirst({
    where: { id: String(req.params.id), accountId, orgId,
      OR: [{ branchId: null }, { branchId: { in: req.tenant!.allowedBranchIds } }] },
  });
  if (!existing) return res.status(404).json({ error: 'Entry not found' });

  const body = reconcileSchema.parse(req.body);
  const next = {
    reconciled: body.reconciled,
    bankDate: body.bankDate ? new Date(body.bankDate) : body.reconciled ? new Date() : null,
    statementRef: body.statementRef ?? null,
  };
  const row = await prisma.$transaction(async (tx) => {
    const updated = await tx.bankBookEntry.update({
      where: { id: existing.id, accountId, orgId, linkedPaymentId: existing.linkedPaymentId, reconciled: existing.reconciled },
      data: next,
    });
    await recordBankDateChange(tx, {
      accountId,
      orgId,
      kind: 'STATEMENT',
      sourceId: existing.id,
      voucherNo: existing.reference ?? null,
      ledgerAccountId: existing.ledgerAccountId,
      transactionDate: existing.date,
      before: { reconciled: existing.reconciled, bankDate: existing.bankDate },
      after: next,
      userId: req.auth!.userId,
    });
    return updated;
  }).catch((error) => {
    if (error?.code === 'P2025') return null;
    throw error;
  });
  if (!row) return res.status(409).json({ error: 'The bank entry changed. Refresh reconciliation and try again.' });
  res.json({ entry: out(row) });
});

/**
 * The bank-date history, for the reconciliation screen: who confirmed which
 * movement against which bank date, and what it said before. Newest first.
 */
bankBookRouter.get('/orgs/:orgId/bank-date-audit', VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const rows = await prisma.bankDateAudit.findMany({
    where: { accountId, orgId },
    orderBy: { at: 'desc' },
    take: 5000,
  });
  // Named, not ids: the screen says "reconciled by Priya".
  const users = await platformPrisma.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.byUserId))] } },
    select: { id: true, fullName: true, email: true },
  });
  const nameOf = new Map(users.map((u) => [u.id, u.fullName || u.email]));
  res.json({ audit: rows.map((r) => ({ ...r, by: nameOf.get(r.byUserId) || 'User' })) });
});

export default bankBookRouter;
