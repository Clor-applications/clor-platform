import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { isKnownFeature } from '../constants/featureCatalog.js';
import { featureDisableBlocker, getFeatureCatalogWithValues, getFeatures } from '../services/features.js';
import { entitlementFor, upgradeHintFor } from '../services/entitlements.js';
import { MODULE_PACKS } from '../constants/planCatalog.js';
import { backfillPartyCodes } from '../services/partyCodeNumbering.js';

export const featuresRouter = Router();
featuresRouter.use(requireAuth, requireTenantContext);

const companyProfileSchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  legalName: z.string().trim().min(1).max(200),
  companySettings: z.record(z.unknown()),
});

const partyCodeFormatSchema = z.object({
  prefix: z.string().max(12).regex(/^[A-Za-z0-9_-]*$/),
  suffix: z.string().max(12).regex(/^[A-Za-z0-9_-]*$/),
  separator: z.enum(['', '-', '/', '_']),
  digits: z.number().int().min(1).max(10),
  nextNumber: z.number().int().min(1).max(9999999999),
  mode: z.enum(['automatic', 'manual', 'override']),
  includeBranchCode: z.boolean(),
  includeYear: z.boolean(),
  componentOrder: z.array(z.enum(['prefix', 'branch', 'year', 'sequence', 'suffix'])).length(5).refine((order) => new Set(order).size === 5, 'Each code component must appear once').optional(),
});

featuresRouter.get('/orgs/:orgId/party-code-settings', requirePermission('SETTINGS', PermissionAction.VIEW, 'Company Profile'), async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;
  const org = await prisma.org.findFirst({ where: { accountId, id: orgId }, select: { profileJson: true } });
  if (!org) return res.status(404).json({ error: 'Company not found' });
  let profile: Record<string, any> = {};
  try { profile = JSON.parse(org.profileJson || '{}'); } catch { /* defaults */ }
  const counters = await prisma.partyCodeCounter.findMany({ where: { accountId, orgId }, select: { kind: true, branchScope: true, nextNumber: true } });
  res.json({ partyCodeSettings: profile.partyCodeSettings || {}, counters: counters.map((row) => ({ ...row, nextNumber: Number(row.nextNumber) })) });
});

featuresRouter.patch('/orgs/:orgId/party-code-settings', requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile'), async (req, res) => {
  if (!orgOk(req, res)) return;
  const { kind, format } = z.object({ kind: z.enum(['customer', 'vendor']), format: partyCodeFormatSchema }).parse(req.body);
  if (String(format.nextNumber).length > format.digits) return res.status(400).json({ error: 'Next number must fit the selected number of digits' });
  if ((format.prefix.match(/\d/g) || []).length + (format.suffix.match(/\d/g) || []).length + Math.max(format.digits, String(format.nextNumber).length) > 10) return res.status(400).json({ error: 'Code format may contain at most 10 digits in total' });
  const org = await prisma.org.findFirst({ where: { id: req.tenant!.orgId, accountId: req.tenant!.accountId } });
  if (!org) return res.status(404).json({ error: 'Company not found' });
  let profile: Record<string, any> = {};
  try { profile = JSON.parse(org.profileJson || '{}'); } catch { /* use fresh settings */ }
  const partyCodeSettings = { ...(profile.partyCodeSettings || {}), [kind]: format };
  const otherKind = kind === 'customer' ? 'vendor' : 'customer';
  const otherFormat = { prefix: otherKind === 'customer' ? 'CUST' : 'VEND', suffix: '', separator: '-', digits: 5, includeBranchCode: false, includeYear: false, componentOrder: ['prefix', 'branch', 'year', 'sequence', 'suffix'], ...(partyCodeSettings[otherKind] || {}) };
  const signature = (value: typeof otherFormat) => JSON.stringify([value.prefix, value.suffix, value.separator, value.digits, value.includeBranchCode, value.includeYear, value.componentOrder]);
  if (signature({ ...otherFormat, ...format }) === signature(otherFormat)) return res.status(409).json({ error: 'Customer and vendor code series must use different formats' });
  await prisma.$transaction(async (tx) => {
    await tx.org.update({ where: { id: org.id }, data: { profileJson: JSON.stringify({ ...profile, partyCodeSettings }) } });
    await tx.partyCodeCounter.updateMany({ where: { orgId: org.id, kind: kind.toUpperCase() }, data: { nextNumber: BigInt(format.nextNumber) } });
  });
  res.json({ partyCodeSettings });
});

featuresRouter.patch('/orgs/:orgId/profile', requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile'), async (req, res) => {
  if (!orgOk(req, res)) return;
  const body = companyProfileSchema.parse(req.body);
  const org = await prisma.org.findFirst({ where: { id: req.tenant!.orgId, accountId: req.tenant!.accountId } });
  if (!org) return res.status(404).json({ error: 'Company not found' });
  let previous: Record<string, unknown> = {};
  try { previous = JSON.parse(org.profileJson || '{}'); } catch { /* preserve a usable profile */ }
  const settings = body.companySettings;
  const profile = {
    ...previous,
    companySettings: settings,
    state: String(settings.regStateName || previous.state || ''),
    gstin: String(settings.gstin || ''),
    baseCurrency: String(settings.baseCurrency || org.baseCurrency),
  };
  const updated = await prisma.org.update({
    where: { id: org.id },
    data: {
      name: body.companyName,
      legalName: body.legalName,
      pan: String(settings.pan || ''),
      baseCurrency: String(settings.baseCurrency || org.baseCurrency),
      profileJson: JSON.stringify(profile),
    },
    select: { id: true, name: true, legalName: true, profileJson: true },
  });
  res.json({ company: updated });
});

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

/**
 * Effective flags for the active org. Deliberately readable by any member:
 * the client needs it to render, and knowing that warehouses are switched off
 * is not privileged information.
 */
featuresRouter.get('/orgs/:orgId/features', async (req, res) => {
  if (!orgOk(req, res)) return;
  const values = await getFeatures(req.tenant!.accountId, req.tenant!.orgId);
  res.json({ features: values });
});

/** Catalog plus values, for the Settings screen. */
featuresRouter.get(
  '/orgs/:orgId/features/catalog',
  requirePermission('SETTINGS', PermissionAction.VIEW, 'Company Profile'),
  async (req, res) => {
    if (!orgOk(req, res)) return;
    const data = await getFeatureCatalogWithValues(req.tenant!.accountId, req.tenant!.orgId);
    res.json(data);
  }
);

/**
 * What this account is entitled to, and what it has spent of its limits.
 *
 * Readable by any member: the client needs it to decide whether a sidebar
 * entry offers "turn on" or "on the Growth plan", and knowing which plan you
 * are on is not privileged.
 */
featuresRouter.get('/orgs/:orgId/entitlement', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId } = req.tenant!;
  const e = await entitlementFor(accountId);
  const [companies, users] = await Promise.all([
    prisma.org.count({ where: { accountId } }),
    prisma.user.count({ where: { accountId, isActive: true } }),
  ]);
  /*
   * Packs go out with the entitlement because they are the same question asked
   * at the level a business thinks in. A shop owner cannot answer "do you want
   * batchSerial"; they can answer "do you hold stock".
   */
  const packs = MODULE_PACKS.map((p) => ({
    ...p,
    entitled: p.features.some((k) => e.features.has(k)),
    fullyEntitled: p.features.every((k) => e.features.has(k)),
    upgradeHint: p.features.every((k) => e.features.has(k)) ? null : upgradeHintFor(p.features[0]),
  }));

  res.json({
    plan: { key: e.planKey, name: e.planName, status: e.status, inGoodStanding: e.inGoodStanding },
    features: [...e.features],
    packs,
    limits: e.limits,
    usage: { companies, users },
  });
});

const putSchema = z.object({ features: z.record(z.boolean()), confirmCodeBackfill: z.boolean().optional() });

featuresRouter.put(
  '/orgs/:orgId/features',
  requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile'),
  async (req, res) => {
    if (!orgOk(req, res)) return;
    const { accountId, orgId } = req.tenant!;
    const body = putSchema.parse(req.body);

    for (const key of Object.keys(body.features)) {
      if (!isKnownFeature(key)) return res.status(400).json({ error: `Unknown feature: ${key}` });
    }

    /*
     * The ceiling is enforced here as well as when features are read. Reading
     * alone would let a switch be stored for something the account cannot have,
     * which then turns itself on the moment anyone upgrades — a surprise, and
     * not the one they paid for.
     *
     * Turning something OFF is always allowed, whatever the plan says.
     */
    const entitlement = await entitlementFor(accountId);
    for (const [key, enabled] of Object.entries(body.features)) {
      if (enabled && !entitlement.features.has(key)) {
        return res.status(403).json({
          error: `${key} is not included in the ${entitlement.planName} plan.`,
          code: 'NOT_ENTITLED',
          feature: key,
          upgradeHint: upgradeHintFor(key),
        });
      }
    }

    const current = await getFeatures(accountId, orgId);
    if (current.periodLock && body.features.periodLock === false) {
      return res.status(409).json({ error: 'Period Lock cannot be disabled after it has been enabled.', code: 'PERIOD_LOCK_PERMANENT', feature: 'periodLock' });
    }
    for (const key of ['customerCodes', 'vendorCodes']) {
      if (current[key] && body.features[key] === false) return res.status(409).json({ error: `${key === 'customerCodes' ? 'Customer' : 'Vendor'} Code Numbering cannot be disabled after it has been enabled.`, code: 'CODE_NUMBERING_PERMANENT', feature: key });
    }
    const newlyEnabledCodes = (['customerCodes', 'vendorCodes'] as const).filter((key) => !current[key] && body.features[key] === true);
    if (newlyEnabledCodes.length && !body.confirmCodeBackfill) {
      return res.status(409).json({ error: 'Confirm automatic numbering of existing customers and vendors before enabling code numbering.', code: 'CODE_BACKFILL_CONFIRMATION_REQUIRED' });
    }
    for (const [key, enabled] of Object.entries(body.features)) {
      if (!enabled && current[key]) {
        const blocker = await featureDisableBlocker(accountId, orgId, key);
        if (blocker) {
          return res.status(409).json({ error: blocker, code: 'FEATURE_IN_USE', feature: key });
        }
      }
    }

    const backfilled = await prisma.$transaction(async (tx) => {
      const assigned = [];
      if (newlyEnabledCodes.length) {
        const org = await tx.org.findFirst({ where: { id: orgId, accountId }, select: { profileJson: true } });
        if (!org) throw new Error('Company not found');
        for (const key of newlyEnabledCodes) {
          const kind = key === 'customerCodes' ? 'CUSTOMER' : 'VENDOR';
          assigned.push(...await backfillPartyCodes(tx, accountId, orgId, kind, org.profileJson));
        }
      }
      for (const [key, enabled] of Object.entries(body.features)) {
        await tx.featureSetting.upsert({
          where: { orgId_key: { orgId, key } },
          update: { enabled, updatedByUserId: req.auth!.userId },
          create: { accountId, orgId, key, enabled, updatedByUserId: req.auth!.userId },
        });
        if (key === 'centres') {
          for (const kind of ['COST_CENTRE', 'PROFIT_CENTRE']) {
            await tx.dimensionSetting.upsert({
              where: { orgId_kind: { orgId, kind } },
              create: { accountId, orgId, kind, enabled },
              update: { enabled },
            });
          }
        }
      }
      await tx.auditLog.create({
        data: {
          accountId,
          orgId,
          branchId: req.tenant!.branchId,
          entity: 'Features',
          entityId: orgId,
          action: 'EDIT',
          message: `Features updated: ${Object.keys(body.features).join(', ')}. Existing party codes assigned: ${assigned.length}`,
          createdByUserId: req.auth!.userId,
        },
      });
      return assigned;
    }, { timeout: 120000 });

    // Dependencies mean the stored value is not always the effective one.
    const values = await getFeatures(accountId, orgId);
    res.json({ features: values, backfilled });
  }
);
