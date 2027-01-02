import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { effectiveFor, parseOption, paymentOptionsFor } from '../services/posPaymentOptions.js';
import { ensureLedgerSetup } from '../services/ledger.js';
import {
  IneligibleAccount,
  POS_TENDERS,
  assertAccountUsableForTender,
  isPosTender,
  receiptAccountsFor,
} from '../services/receiptAccounts.js';

/**
 * Where this branch's counter takings post.
 *
 * A till knows it took "Cash"; a receipt needs a ledger account. Until these
 * rows exist there is no honest way for a point of sale to record the money it
 * has taken, which is why a POS sale currently debits receivables and leaves
 * them there.
 *
 * Nothing here posts, allocates or settles anything. It records a choice, and
 * refuses choices that could not be honoured.
 */
export const posTenderAccountsRouter = Router();
posTenderAccountsRouter.use(requireAuth, requireTenantContext);

/* Payment accounts are a finance setting, so they answer to the same
   permission as the company's other financial configuration. */
const MODULE = 'SETTINGS';
const RESOURCE = 'Company Profile';

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

const putSchema = z.object({
  tender: z.enum(POS_TENDERS),
  ledgerAccountId: z.string().min(1),
});

/**
 * This branch's configuration, and the accounts it may choose from.
 *
 * The eligible list rides along so a settings screen never has to work out
 * eligibility for itself — the server decides, and the picker shows what the
 * server would accept.
 */
posTenderAccountsRouter.get(
  '/orgs/:orgId/pos/tender-accounts',
  requirePermission(MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!orgOk(req, res)) return;
    const { accountId, orgId, branchId } = req.tenant!;
    await ensureLedgerSetup(accountId, orgId, req.auth!.userId);

    const [tenders, eligible, paymentOptions] = await Promise.all([
      effectiveFor(prisma, { orgId, branchId }),
      receiptAccountsFor(prisma, { orgId, branchId }),
      paymentOptionsFor(prisma, { orgId, branchId }),
    ]);

    res.json({
      paymentOptions,
      branchId,
      tenders,
      eligibleAccounts: eligible.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        controlKind: a.controlKind,
        /** Shared across the organisation, rather than owned by this branch. */
        shared: a.branchId === null,
      })),
    });
  }
);

/** Point one tender at one account. Refuses anything the money could not follow. */
posTenderAccountsRouter.put(
  '/orgs/:orgId/pos/tender-accounts',
  requirePermission(MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!orgOk(req, res)) return;
    const { accountId, orgId, branchId } = req.tenant!;
    const body = putSchema.parse(req.body);

    try {
      /* The server decides, never the caller. A screen that filters its
         dropdown is a convenience; this is the rule. */
      await assertAccountUsableForTender(prisma, {
        orgId,
        branchId,
        tender: body.tender,
        ledgerAccountId: body.ledgerAccountId,
      });
    } catch (e: any) {
      if (e instanceof IneligibleAccount) return res.status(e.status).json({ error: e.message });
      throw e;
    }

    await prisma.posTenderAccount.upsert({
      where: { orgId_branchId_tender: { orgId, branchId, tender: body.tender } },
      create: {
        accountId,
        orgId,
        branchId,
        tender: body.tender,
        ledgerAccountId: body.ledgerAccountId,
        createdByUserId: req.auth!.userId,
      },
      update: { ledgerAccountId: body.ledgerAccountId },
    });

    res.json({ branchId, tenders: await effectiveFor(prisma, { orgId, branchId }) });
  }
);

/**
 * Stop taking this tender.
 *
 * The row goes; the tender reports UNCONFIGURED. Removal is the absence of a
 * row rather than a sentinel account id, so there is no value anyone has to
 * remember means "none".
 */
posTenderAccountsRouter.delete(
  '/orgs/:orgId/pos/tender-accounts/:tender',
  requirePermission(MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!orgOk(req, res)) return;
    const { orgId, branchId } = req.tenant!;
    const tender = String(req.params.tender).toUpperCase();
    if (!isPosTender(tender)) return res.status(400).json({ error: 'Unknown tender' });

    await prisma.posTenderAccount.deleteMany({ where: { orgId, branchId, tender } });
    res.json({ branchId, tenders: await effectiveFor(prisma, { orgId, branchId }) });
  }
);

const optionsPath = '/orgs/:orgId/pos/tender-accounts/options';
const editOptions = requirePermission(MODULE, PermissionAction.EDIT, RESOURCE);
const optionSchema = putSchema.extend({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(40).regex(/^[^\x00-\x1f\x7f]+$/).transform(s => s.replace(/\s+/g, ' ')),
});

posTenderAccountsRouter.put(optionsPath, editOptions, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const parsed = optionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a name, payment type and ledger.' });
  const { id, name, tender, ledgerAccountId } = parsed.data;
  if (isPosTender(name.toUpperCase())) return res.status(409).json({ error: 'Payment name already in use.' });
  const scope = { accountId, orgId, branchId };
  try {
    const result = await prisma.$transaction(async tx => {
      const current = await paymentOptionsFor(tx, scope);
      const previous = current.find(option => option.id === id);
      if (id && !previous) return { error: 'Payment account not found.', status: 404 };
      if (current.some(option => option.id !== id && option.name.toLowerCase() === name.toLowerCase()))
        return { error: 'Payment name already in use.', status: 409 };
      await assertAccountUsableForTender(tx, { orgId, branchId, tender, ledgerAccountId });
      // Issue a new id on remapping, so an old open till cannot silently
      // charge the replacement ledger. Both writes commit together.
      if (id) await tx.posTenderAccount.delete({ where: { id } });
      await tx.posTenderAccount.create({ data: { ...scope, enabled: previous?.enabled ?? true, tender: tender + ':' + name,
        ledgerAccountId, createdByUserId: req.auth!.userId } });
      return { paymentOptions: await paymentOptionsFor(tx, scope) };
    });
    if ('error' in result) return res.status(result.status!).json({ error: result.error });
    res.json(result);
  } catch (error: any) {
    if (error instanceof IneligibleAccount) return res.status(error.status).json({ error: error.message });
    if (error.code === 'P2002') return res.status(409).json({ error: 'Payment name already in use.' });
    throw error;
  }
});

posTenderAccountsRouter.delete(optionsPath + '/:id', editOptions, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const where = { accountId, orgId, branchId, id: String(req.params.id) };
  const existing = await prisma.posTenderAccount.findFirst({ where, select: { tender: true } });
  if (!existing || !parseOption(existing.tender)) return res.status(404).json({ error: 'Payment account not found.' });
  await prisma.posTenderAccount.deleteMany({ where });
  res.json({ paymentOptions: await paymentOptionsFor(prisma, { orgId, branchId }) });
});

const toggleSchema = z.object({
  tender: z.enum(POS_TENDERS),
  id: z.string().min(1).optional(),
  enabled: z.boolean(),
});

posTenderAccountsRouter.patch('/orgs/:orgId/pos/tender-accounts', editOptions, async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const { tender, id, enabled } = toggleSchema.parse(req.body);
  const scope = { accountId, orgId, branchId };
  const mapping = await prisma.posTenderAccount.findFirst({
    where: { ...scope, ...(id ? { id } : { tender }) },
  });
  if (!mapping || (id && parseOption(mapping.tender)?.tender !== tender))
    return res.status(404).json({ error: 'Configure a payment account first.' });
  if (enabled) {
    try {
      await assertAccountUsableForTender(prisma, { orgId, branchId, tender, ledgerAccountId: mapping.ledgerAccountId });
    } catch (error) {
      if (error instanceof IneligibleAccount) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  const changed = await prisma.posTenderAccount.updateMany({
    where: { ...scope, id: mapping.id, ledgerAccountId: mapping.ledgerAccountId }, data: { enabled },
  });
  if (!changed.count) return res.status(409).json({ error: 'Payment account changed. Refresh and try again.' });
  res.json({ tenders: await effectiveFor(prisma, scope), paymentOptions: await paymentOptionsFor(prisma, scope) });
});
