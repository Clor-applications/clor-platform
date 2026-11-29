import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { ApprovalError, decide, notifyDecision } from '../services/approvals.js';
import { resolveRoleIds, resolveAccess } from '../services/access.js';
import { ensureLedgerSetup, invoicePostingLines, postEntry, type PostingRequest } from '../services/ledger.js';
import { postApprovedPurchaseDoc } from './purchaseDocs.js';
import { assertPeriodUnlocked, periodLockModuleForSource } from '../services/periodLock.js';
import { getApprovalPolicy } from '../services/approvalPolicy.js';
import { findManyPendingApprovalDocs, findPendingApprovalDoc } from '../utils/pendingApprovalDoc.js';
import { toBase } from '../services/fx.js';
import { toBaseDimensionGroups } from '../services/dimensionCurrency.js';

/**
 * Administration surfaces layered on top of roles: role profiles, approval
 * thresholds, and document-level user permissions.
 */
export const governanceRouter = Router();
governanceRouter.use(requireAuth, requireTenantContext);

const ROLES_VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Roles');
const ROLES_EDIT = requirePermission('SETTINGS', PermissionAction.EDIT, 'Roles');
const USERS_VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Users');
const USERS_EDIT = requirePermission('SETTINGS', PermissionAction.EDIT, 'Users');

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

// ---------------------------------------------------------------------------
// Role profiles
// ---------------------------------------------------------------------------

const profileSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(300).optional().nullable(),
  roleIds: z.array(z.string()).default([]),
});

governanceRouter.get('/orgs/:orgId/role-profiles', ROLES_VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;

  const profiles = await prisma.roleProfile.findMany({
    where: { accountId, orgId },
    orderBy: { name: 'asc' },
    include: { roles: { select: { roleId: true } }, _count: { select: { assignments: true } } },
  });

  const roleIds = Array.from(new Set(profiles.flatMap((p) => p.roles.map((r) => r.roleId))));
  const roles = roleIds.length
    ? await prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } })
    : [];
  const roleById = new Map(roles.map((r) => [r.id, r]));

  res.json({
    profiles: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      assignedUsers: p._count.assignments,
      roles: p.roles.map((r) => roleById.get(r.roleId) || { id: r.roleId, name: '(deleted role)' }),
    })),
  });
});

governanceRouter.post('/orgs/:orgId/role-profiles', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = profileSchema.parse(req.body);

  const owned = await prisma.role.findMany({
    where: { id: { in: body.roleIds }, accountId, orgId },
    select: { id: true },
  });
  if (owned.length !== body.roleIds.length) {
    return res.status(400).json({ error: 'One or more roles do not belong to this organisation' });
  }

  const profile = await prisma.roleProfile.create({
    data: {
      accountId,
      orgId,
      name: body.name.trim(),
      description: body.description ?? null,
      createdByUserId: req.auth!.userId,
      roles: { create: owned.map((r) => ({ accountId, orgId, roleId: r.id })) },
    },
    include: { roles: true },
  });

  res.status(201).json({ profile });
});

governanceRouter.put('/orgs/:orgId/role-profiles/:profileId', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const profileId = String(req.params.profileId);
  const body = profileSchema.parse(req.body);

  const existing = await prisma.roleProfile.findFirst({ where: { id: profileId, accountId, orgId } });
  if (!existing) return res.status(404).json({ error: 'Role profile not found' });

  const owned = await prisma.role.findMany({
    where: { id: { in: body.roleIds }, accountId, orgId },
    select: { id: true },
  });
  if (owned.length !== body.roleIds.length) {
    return res.status(400).json({ error: 'One or more roles do not belong to this organisation' });
  }

  await prisma.$transaction(async (tx) => {
    await tx.roleProfile.update({
      where: { id: profileId },
      data: { name: body.name.trim(), description: body.description ?? null },
    });
    await tx.roleProfileRole.deleteMany({ where: { profileId } });
    for (const r of owned) {
      await tx.roleProfileRole.create({ data: { accountId, orgId, profileId, roleId: r.id } });
    }
  });

  res.json({ ok: true });
});

governanceRouter.delete('/orgs/:orgId/role-profiles/:profileId', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const existing = await prisma.roleProfile.findFirst({
    where: { id: String(req.params.profileId), accountId, orgId },
  });
  if (!existing) return res.status(404).json({ error: 'Role profile not found' });

  await prisma.roleProfile.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});

const assignProfileSchema = z.object({ profileIds: z.array(z.string()).default([]) });

governanceRouter.post('/orgs/:orgId/users/:userId/role-profiles', USERS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const userId = String(req.params.userId);
  const body = assignProfileSchema.parse(req.body);

  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in org' });

  const owned = await prisma.roleProfile.findMany({
    where: { id: { in: body.profileIds }, accountId, orgId },
    select: { id: true },
  });
  if (owned.length !== body.profileIds.length) {
    return res.status(400).json({ error: 'One or more profiles do not belong to this organisation' });
  }

  await prisma.$transaction(async (tx) => {
    await tx.userRoleProfile.deleteMany({ where: { accountId, orgId, userId } });
    for (const p of owned) {
      await tx.userRoleProfile.create({
        data: { accountId, orgId, userId, profileId: p.id, createdByUserId: req.auth!.userId },
      });
    }
  });

  res.json({ ok: true, assigned: owned.length });
});

// ---------------------------------------------------------------------------
// Approval thresholds
// ---------------------------------------------------------------------------

const approvalPolicySchema = z.object({
  allowSelfApproval: z.boolean(), requireApprovalRemarks: z.boolean(),
});

governanceRouter.get('/orgs/:orgId/approval-settings', ROLES_VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  res.json({ policy: await getApprovalPolicy(req.tenant!.accountId, req.tenant!.orgId) });
});

governanceRouter.put('/orgs/:orgId/approval-settings', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const policy = approvalPolicySchema.parse(req.body);
  await prisma.orgMaster.upsert({
    where: { accountId_orgId_kind_name: { accountId, orgId, kind: 'APPROVAL_POLICY', name: 'Organization' } },
    create: { accountId, orgId, kind: 'APPROVAL_POLICY', name: 'Organization', dataJson: JSON.stringify(policy), createdByUserId: req.auth!.userId },
    update: { dataJson: JSON.stringify(policy) },
  });
  res.json({ policy });
});

const ruleSchema = z.object({
  docType: z.enum(['INVOICE', 'BILL', 'EXPENSE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'PAYMENT', 'JOURNAL']),
  name: z.string().min(1).max(80),
  minAmount: z.number().nonnegative().default(0),
  maxAmount: z.number().positive().optional().nullable(),
  approverRoleId: z.string().min(1),
  sequence: z.number().int().min(1).default(1),
  blocksPosting: z.boolean().default(true),
  isActive: z.boolean().default(true),
  branchId: z.string().optional().nullable(),
});

governanceRouter.get('/orgs/:orgId/approval-rules', ROLES_VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;

  const rules = await prisma.approvalRule.findMany({
    where: { accountId, orgId },
    orderBy: [{ docType: 'asc' }, { sequence: 'asc' }],
  });
  const roles = await prisma.role.findMany({ where: { accountId, orgId }, select: { id: true, name: true } });
  const roleById = new Map(roles.map((r) => [r.id, r.name]));

  res.json({
    rules: rules.map((r) => ({
      ...r,
      minAmount: Number(r.minAmount),
      maxAmount: r.maxAmount === null ? null : Number(r.maxAmount),
      approverRoleName: roleById.get(r.approverRoleId) || '(deleted role)',
    })),
  });
});

governanceRouter.post('/orgs/:orgId/approval-rules', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = ruleSchema.parse(req.body);

  if (await prisma.approvalRequest.count({ where: { accountId, orgId, docType: body.docType, status: 'PENDING' } })) {
    return res.status(409).json({ error: 'Finish pending approvals for this transaction type before changing its workflow.' });
  }

  if (body.maxAmount !== null && body.maxAmount !== undefined && body.maxAmount <= body.minAmount) {
    return res.status(400).json({ error: 'Maximum must be greater than minimum' });
  }

  const role = await prisma.role.findFirst({ where: { id: body.approverRoleId, accountId, orgId }, select: { id: true } });
  if (!role) return res.status(400).json({ error: 'Approver role does not belong to this organisation' });
  if (body.branchId && !(await prisma.branch.findFirst({ where: { id: body.branchId, accountId, orgId } }))) {
    return res.status(400).json({ error: 'Branch does not belong to this organisation' });
  }

  const rule = await prisma.approvalRule.create({
    data: {
      accountId,
      orgId,
      branchId: body.branchId ?? null,
      docType: body.docType,
      name: body.name.trim(),
      minAmount: new Prisma.Decimal(body.minAmount.toFixed(2)),
      maxAmount:
        body.maxAmount === null || body.maxAmount === undefined
          ? null
          : new Prisma.Decimal(body.maxAmount.toFixed(2)),
      approverRoleId: body.approverRoleId,
      sequence: body.sequence,
      blocksPosting: body.blocksPosting,
      isActive: body.isActive,
      createdByUserId: req.auth!.userId,
    },
  });

  res.status(201).json({ rule });
});

governanceRouter.put('/orgs/:orgId/approval-rules/:ruleId', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const body = ruleSchema.parse(req.body);
  const old = await prisma.approvalRule.findFirst({ where: { id: String(req.params.ruleId), accountId, orgId } });
  if (!old) return res.status(404).json({ error: 'Rule not found' });
  if (await prisma.approvalRequest.count({ where: { accountId, orgId, docType: old.docType, status: 'PENDING' } })) {
    return res.status(409).json({ error: 'Finish pending approvals for this transaction type before changing its workflow.' });
  }
  if (body.maxAmount != null && body.maxAmount <= body.minAmount) {
    return res.status(400).json({ error: 'Maximum must be greater than minimum' });
  }
  if (!(await prisma.role.findFirst({ where: { id: body.approverRoleId, accountId, orgId } }))) {
    return res.status(400).json({ error: 'Approver role does not belong to this organisation' });
  }
  if (body.branchId && !(await prisma.branch.findFirst({ where: { id: body.branchId, accountId, orgId } }))) {
    return res.status(400).json({ error: 'Branch does not belong to this organisation' });
  }
  const used = await prisma.approvalRequest.count({ where: { ruleId: old.id } });
  if (used && (
    body.docType !== old.docType || body.name.trim() !== old.name ||
    body.branchId !== old.branchId || body.approverRoleId !== old.approverRoleId ||
    body.sequence !== old.sequence || body.blocksPosting !== old.blocksPosting ||
    body.minAmount !== Number(old.minAmount) ||
    (body.maxAmount ?? null) !== (old.maxAmount == null ? null : Number(old.maxAmount))
  )) return res.status(409).json({ error: 'This rule has approval history. Deactivate it and create a new rule to change its terms.' });
  const rule = await prisma.approvalRule.update({
    where: { id: old.id },
    data: {
      name: body.name.trim(), docType: body.docType, branchId: body.branchId ?? null,
      minAmount: new Prisma.Decimal(body.minAmount.toFixed(2)),
      maxAmount: body.maxAmount == null ? null : new Prisma.Decimal(body.maxAmount.toFixed(2)),
      approverRoleId: body.approverRoleId, sequence: body.sequence,
      blocksPosting: body.blocksPosting, isActive: body.isActive,
    },
  });
  res.json({ rule });
});

governanceRouter.delete('/orgs/:orgId/approval-rules/:ruleId', ROLES_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const rule = await prisma.approvalRule.findFirst({ where: { id: String(req.params.ruleId), accountId, orgId } });
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  if (await prisma.approvalRequest.count({ where: { accountId, orgId, docType: rule.docType, status: 'PENDING' } })) {
    return res.status(409).json({ error: 'Finish pending approvals for this transaction type before changing its workflow.' });
  }
  if (await prisma.approvalRequest.count({ where: { ruleId: rule.id } })) {
    return res.status(409).json({ error: 'This rule has approval history. Deactivate it instead of deleting it.' });
  }
  await prisma.approvalRule.delete({ where: { id: rule.id } });
  res.json({ ok: true });
});

/** Company requests, narrowed to the caller's role or own submissions. */
governanceRouter.get('/orgs/:orgId/approvals', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;

  const scope = String(req.query.scope || 'mine');
  if (!['mine', 'requested', 'all'].includes(scope)) return res.status(400).json({ error: 'Invalid approval scope' });
  const access = await resolveAccess(accountId, orgId, req.auth!.userId, branchId);
  if (scope === 'all' && !access.permissions.has('SETTINGS::Roles::VIEW')) {
    return res.status(403).json({ error: 'Company-wide approvals require governance access' });
  }
  const allBranches = scope === 'all' && String(req.query.allBranches || '') === 'true';
  const requests = await prisma.approvalRequest.findMany({
    where: {
      accountId,
      orgId,
      ...(String(req.query.status || 'PENDING') === 'ALL' ? {} : { status: String(req.query.status || 'PENDING') }),
      ...(scope === 'requested' || allBranches ? {} : { branchId }),
      ...(scope === 'requested' ? { requestedByUserId: req.auth!.userId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { rule: { select: { name: true, approverRoleId: true, docType: true } } },
  });
  const roleIds = scope === 'mine' ? await resolveRoleIds(accountId, orgId, req.auth!.userId, branchId) : [];
  const policy = scope === 'mine' ? await getApprovalPolicy(accountId, orgId) : null;
  const visible = scope === 'mine'
    ? requests.filter((r) => roleIds.includes(r.rule.approverRoleId) && (policy?.allowSelfApproval || r.requestedByUserId !== req.auth!.userId))
    : requests;
  const invoiceIds = visible.filter((r) => r.docType === 'INVOICE').map((r) => r.docId);
  const invoices = invoiceIds.length ? await prisma.invoice.findMany({
    where: { accountId, orgId, id: { in: invoiceIds } },
    select: { id: true, number: true, customerName: true, date: true, status: true },
  }) : [];
  const invoicesById = new Map(invoices.map((i) => [i.id, i]));
  const otherModels = { BILL: prisma.bill, CREDIT_NOTE: prisma.creditNote, DEBIT_NOTE: prisma.debitNote, EXPENSE: prisma.expense, PAYMENT: prisma.payment };
  const otherDocuments = new Map<string, unknown>();
  for (const kind of Object.keys(otherModels) as Array<keyof typeof otherModels>) {
    const ids = visible.filter((r) => r.docType === kind).map((r) => r.docId);
    if (!ids.length) continue;
    const rows: Array<{ id: string; number: string; partyName: string; date: string; status: string }> = await (otherModels[kind] as any).findMany({ where: { accountId, orgId, id: { in: ids } } });
    for (const row of rows) otherDocuments.set(`${kind}:${row.id}`, row);
  }
  const journalIds = visible.filter((r) => r.docType === 'JOURNAL').map((r) => r.docId);
  if (journalIds.length) {
    const pending = await findManyPendingApprovalDocs({ accountId, orgId, ids: journalIds });
    const ledgerIds = [...new Set(pending.flatMap((row) => {
      if (row.docType !== 'JOURNAL') return [];
      try { return (JSON.parse(row.dataJson).lines || []).map((line: { ledgerAccountId?: string }) => line.ledgerAccountId).filter(Boolean); }
      catch { return []; }
    }))] as string[];
    const ledgers = ledgerIds.length ? await prisma.ledgerAccount.findMany({ where: { accountId, orgId, id: { in: ledgerIds } }, select: { id: true, code: true, name: true } }) : [];
    const ledgerById = new Map(ledgers.map((ledger) => [ledger.id, ledger]));
    for (const row of pending) {
      if (row.docType !== 'JOURNAL') continue;
      const payload = JSON.parse(row.dataJson) as { date?: string; narration?: string; journalCode?: string; entryNo?: string; lines?: Array<{ accountName?: string; ledgerAccountId?: string; description?: string; debit?: number; credit?: number }> };
      const requestStatus = visible.find((request) => request.docId === row.id)?.status;
      otherDocuments.set(`JOURNAL:${row.id}`, { number: payload.entryNo || payload.journalCode || 'Journal Entry', date: payload.date, narration: payload.narration,
        status: requestStatus === 'REJECTED' ? 'Cancelled' : requestStatus === 'APPROVED' ? 'Posted' : 'Pending Approval',
        lines: (payload.lines || []).map((line) => ({ ...line, accountName: ledgerById.get(line.ledgerAccountId || '')?.name || line.accountName,
          accountCode: ledgerById.get(line.ledgerAccountId || '')?.code })) });
    }
    const journals = await prisma.journalEntry.findMany({ where: { accountId, orgId, id: { in: journalIds } }, include: { lines: { include: { ledgerAccount: { select: { code: true, name: true } } } } } });
    for (const row of journals) otherDocuments.set(`JOURNAL:${row.id}`, { ...row, number: row.entryNo, date: row.date,
      lines: row.lines.map((line) => ({ accountCode: line.ledgerAccount.code, accountName: line.ledgerAccount.name, description: line.description,
        debit: Number(line.debit), credit: Number(line.credit) })) });
  }
  const requesterIds = [...new Set(visible.map((r) => r.requestedByUserId))];
  const requesters = requesterIds.length ? await prisma.user.findMany({ where: { accountId, id: { in: requesterIds } }, select: { id: true, fullName: true } }) : [];
  const requesterById = new Map(requesters.map((user) => [user.id, user.fullName]));
  res.json({ requests: visible.map((r) => ({
    ...r, amount: Number(r.amount),
    requestedByName: requesterById.get(r.requestedByUserId) || '—',
    document: r.docType === 'INVOICE' ? invoicesById.get(r.docId) || null : otherDocuments.get(`${r.docType}:${r.docId}`) || null,
  })) });
});

const decideSchema = z.object({ approve: z.boolean(), comment: z.string().max(300).optional() });

async function releaseApprovedDocument(opts: {
  accountId: string; orgId: string; branchId: string; userId: string; docType: string; docId: string;
}) {
  const existing = await prisma.journalEntry.findFirst({ where: {
    accountId: opts.accountId, orgId: opts.orgId, sourceDocType: opts.docType, sourceDocId: opts.docId,
    status: 'POSTED',
  } });
  if (opts.docType === 'INVOICE') {
    const inv = await prisma.invoice.findFirst({ where: {
      id: opts.docId, accountId: opts.accountId, orgId: opts.orgId, branchId: opts.branchId,
    } });
    if (!inv) throw new ApprovalError('Approval document not found', 404);
    if (inv.status !== 'Pending Approval') return Boolean(existing);
    if (!existing) {
      await ensureLedgerSetup(opts.accountId, opts.orgId, opts.userId);
      let items: any[] = [];
      let extras: Record<string, any> = {};
      try { items = JSON.parse(inv.itemsJson || '[]'); } catch { /* legacy document */ }
      try { extras = JSON.parse(inv.extrasJson || '{}'); } catch { /* legacy document */ }
      const rate = Number(inv.exchangeRate || 1);
      await postEntry({
        accountId: opts.accountId, orgId: opts.orgId, branchId: inv.branchId, userId: opts.userId,
        date: String(inv.date), journalCode: 'SAL',
        narration: `Invoice ${inv.number} (approved)`,
        sourceDocType: 'INVOICE', sourceDocId: inv.id,
        lines: invoicePostingLines({
          customerId: inv.customerId, customerName: inv.customerName,
          subtotal: toBase(Number(inv.subtotal), rate), cgstTotal: toBase(Number(inv.cgstTotal), rate),
          sgstTotal: toBase(Number(inv.sgstTotal), rate), igstTotal: toBase(Number(inv.igstTotal), rate), total: toBase(Number(inv.total), rate),
          warehouseId: inv.warehouseId, salespersonId: extras.salesmanId == null ? null : String(extras.salesmanId),
          dimensions: extras.dimensions,
          items: items.map((item) => {
            const amount = Number(item.taxableAmount ?? item.amount ?? (Number(item.quantity || 0) * Number(item.rate || 0)));
            const baseAmount = toBase(amount, rate);
            return { ...item, itemId: item.itemId == null ? null : String(item.itemId), taxableAmount: baseAmount, dimensions: toBaseDimensionGroups(item.dimensions, amount, baseAmount, rate) };
          }),
        }),
      });
    }
    await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'Unpaid' } });
    return true;
  }
  if (['BILL', 'CREDIT_NOTE', 'DEBIT_NOTE', 'EXPENSE'].includes(opts.docType)) {
    await postApprovedPurchaseDoc({
      ...opts, kind: opts.docType as 'BILL' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'EXPENSE',
    });
    return true;
  }
  if (opts.docType === 'JOURNAL') {
    const pending = await findPendingApprovalDoc({ id: opts.docId, accountId: opts.accountId, orgId: opts.orgId, docType: 'JOURNAL' });
    if (!pending) throw new ApprovalError('Pending journal not found', 404);
    const payload = JSON.parse(pending.dataJson) as { date: string; journalCode: string; entryNo?: string; narration?: string | null; lines: Array<{ ledgerAccountId?: string; controlKind?: string; debit?: number; credit?: number; description?: string | null }> };
    const alreadyPosted = await prisma.journalEntry.findFirst({ where: { accountId: opts.accountId, orgId: opts.orgId, sourceDocType: 'JOURNAL', sourceDocId: opts.docId } });
    if (alreadyPosted) return true;
    await postEntry({ accountId: opts.accountId, orgId: opts.orgId, branchId: pending.branchId, userId: opts.userId,
      date: payload.date, journalCode: payload.journalCode, entryNo: payload.entryNo,
      narration: payload.narration, sourceDocType: 'JOURNAL', sourceDocId: pending.id, lines: payload.lines as PostingRequest['lines'] });
    return true;
  }
  throw new ApprovalError('Unsupported approval document type', 400);
}

governanceRouter.post('/orgs/:orgId/approvals/:requestId/decide', async (req, res) => {
  if (!orgOk(req, res)) return;
  const body = decideSchema.parse(req.body);

  try {
    if (body.approve) {
      const pending = await prisma.approvalRequest.findFirst({ where: {
        id: String(req.params.requestId), accountId: req.tenant!.accountId,
        orgId: req.tenant!.orgId, branchId: req.tenant!.branchId, status: 'PENDING',
      } });
      if (pending) {
        let date: string | undefined;
        if (pending.docType === 'INVOICE') date = (await prisma.invoice.findFirst({ where: { id: pending.docId }, select: { date: true } }))?.date;
        else if (pending.docType === 'BILL') date = (await prisma.bill.findFirst({ where: { id: pending.docId }, select: { date: true } }))?.date;
        else if (pending.docType === 'EXPENSE') date = (await prisma.expense.findFirst({ where: { id: pending.docId }, select: { date: true } }))?.date;
        else if (pending.docType === 'CREDIT_NOTE') date = (await prisma.creditNote.findFirst({ where: { id: pending.docId }, select: { date: true } }))?.date;
        else if (pending.docType === 'DEBIT_NOTE') date = (await prisma.debitNote.findFirst({ where: { id: pending.docId }, select: { date: true } }))?.date;
        const module = periodLockModuleForSource(pending.docType);
        if (date && module) await assertPeriodUnlocked({ accountId: pending.accountId, orgId: pending.orgId,
          userId: req.auth!.userId, module, date });
      }
    }
    const decided = await decide({
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      branchId: req.tenant!.branchId,
      userId: req.auth!.userId,
      requestId: String(req.params.requestId),
      approve: body.approve,
      comment: body.comment,
    });
    // Approval is what releases the document into the books. Until now the
    // invoice existed as a row but had no journal entry.
    let posted = false;
    if (body.approve && !decided.nextLevel) posted = await releaseApprovedDocument({
      accountId: req.tenant!.accountId, orgId: req.tenant!.orgId,
      branchId: decided.branchId, userId: req.auth!.userId,
      docType: decided.docType, docId: decided.docId,
    });

    if (!body.approve && decided.docType === 'INVOICE') {
      await prisma.invoice.update({ where: { id: decided.docId }, data: { status: 'Cancelled' } });
    }
    if (!body.approve && ['BILL', 'CREDIT_NOTE', 'DEBIT_NOTE', 'EXPENSE'].includes(decided.docType)) {
      const model = { BILL: prisma.bill, CREDIT_NOTE: prisma.creditNote, DEBIT_NOTE: prisma.debitNote, EXPENSE: prisma.expense }[decided.docType as 'BILL' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'EXPENSE'];
      await (model as any).update({ where: { id: decided.docId }, data: { status: 'Cancelled' } });
    }

    try { await notifyDecision({
      accountId: req.tenant!.accountId,
      orgId: req.tenant!.orgId,
      requestedByUserId: decided.requestedByUserId,
      deciderUserId: req.auth!.userId,
      docType: decided.docType,
      docId: decided.docId,
      amount: Number(decided.amount),
      approved: body.approve,
      comment: body.comment,
    }); } catch (error) { console.error('Approval decision notification failed', error); }

    res.json({ request: { ...decided, amount: Number(decided.amount) }, posted, nextLevel: decided.nextLevel });
  } catch (e: any) {
    if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

/** Retry ledger release if a final decision succeeded but posting failed. */
governanceRouter.post('/orgs/:orgId/approvals/:requestId/retry-post', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const row = await prisma.approvalRequest.findFirst({ where: {
    id: String(req.params.requestId), accountId, orgId, branchId, status: 'APPROVED',
  }, include: { rule: { select: { approverRoleId: true } } } });
  if (!row) return res.status(404).json({ error: 'Approved request not found' });
  const later = await prisma.approvalRequest.count({ where: {
    accountId, orgId, branchId, docType: row.docType, docId: row.docId, sequence: { gt: row.sequence },
  } });
  if (later) return res.status(409).json({ error: 'A later approval level must finish first' });
  const roles = await resolveRoleIds(accountId, orgId, req.auth!.userId, branchId);
  if (!roles.includes(row.rule.approverRoleId)) return res.status(403).json({ error: 'Approver role required' });
  try {
    const posted = await releaseApprovedDocument({
      accountId, orgId, branchId, userId: req.auth!.userId, docType: row.docType, docId: row.docId,
    });
    res.json({ posted });
  } catch (e: any) {
    if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

governanceRouter.get('/orgs/:orgId/approvals/:requestId/history', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const row = await prisma.approvalRequest.findFirst({
    where: { id: String(req.params.requestId), accountId, orgId },
    include: { rule: { select: { approverRoleId: true } } },
  });
  if (!row) return res.status(404).json({ error: 'Approval request not found' });
  const roles = await resolveRoleIds(accountId, orgId, req.auth!.userId, row.branchId);
  const access = await resolveAccess(accountId, orgId, req.auth!.userId, row.branchId);
  if (row.requestedByUserId !== req.auth!.userId && !roles.includes(row.rule.approverRoleId) && !access.permissions.has('SETTINGS::Roles::VIEW')) {
    return res.status(403).json({ error: 'You cannot view this approval' });
  }
  const events = await prisma.auditLog.findMany({
    where: { accountId, orgId, entity: 'APPROVAL_REQUEST', entityId: row.id },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ events: [
    { action: 'SUBMITTED', createdAt: row.createdAt, createdByUserId: row.requestedByUserId, message: null },
    ...events,
  ] });
});

// ---------------------------------------------------------------------------
// User permissions (document restrictions)
// ---------------------------------------------------------------------------

const ENTITY_TYPES = ['CUSTOMER', 'VENDOR', 'COST_CENTRE', 'ITEM_GROUP'] as const;

const userPermissionSchema = z.object({
  entityType: z.enum(ENTITY_TYPES),
  entityId: z.string().min(1),
  label: z.string().max(200).optional().nullable(),
});

governanceRouter.get('/orgs/:orgId/users/:userId/permissions', USERS_VIEW, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const rows = await prisma.userPermission.findMany({
    where: { accountId, orgId, userId: String(req.params.userId) },
    orderBy: [{ entityType: 'asc' }, { createdAt: 'asc' }],
  });
  res.json({ entityTypes: ENTITY_TYPES, permissions: rows });
});

governanceRouter.post('/orgs/:orgId/users/:userId/permissions', USERS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const userId = String(req.params.userId);
  const body = userPermissionSchema.parse(req.body);

  const member = await prisma.userOrgMembership.findFirst({ where: { accountId, orgId, userId }, select: { id: true } });
  if (!member) return res.status(404).json({ error: 'User not found in org' });

  try {
    const row = await prisma.userPermission.create({
      data: {
        accountId,
        orgId,
        userId,
        entityType: body.entityType,
        entityId: body.entityId.trim(),
        label: body.label ?? null,
        createdByUserId: req.auth!.userId,
      },
    });
    res.status(201).json({ permission: row });
  } catch (err: any) {
    if (String(err?.code || '') === 'P2002') {
      return res.status(409).json({ error: 'That restriction already exists' });
    }
    throw err;
  }
});

governanceRouter.delete('/orgs/:orgId/users/:userId/permissions/:id', USERS_EDIT, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const row = await prisma.userPermission.findFirst({
    where: { id: String(req.params.id), accountId, orgId, userId: String(req.params.userId) },
  });
  if (!row) return res.status(404).json({ error: 'Restriction not found' });
  await prisma.userPermission.delete({ where: { id: row.id } });
  res.json({ ok: true });
});
