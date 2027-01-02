import { Router } from 'express';
import { effectiveFor, paymentOptionsFor } from '../services/posPaymentOptions.js';
import { isMobile } from '../utils/contactValidation.js';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { prisma } from '../utils/prisma.js';
import { ensureDefaultSeries, previewSeriesNumber } from '../services/numbering.js';
import { posInvoiceSeries, locationPosSeries, posWarehouses, getSettings, configKey, settingsSchema, customerBalances, customerSelect, partyFilter, phoneKey } from '../services/posSettings.js';

export const posSettingsRouter = Router();
const path = '/orgs/:orgId/pos';
posSettingsRouter.use(path, requireAuth, requireTenantContext, (req, res, next) => {
  if (String(req.params.orgId) !== req.tenant!.orgId || !req.tenant!.branchId)
    return res.status(403).json({ error: 'Select a permitted location.' });
  next();
});
const view = requirePermission('SALES', PermissionAction.VIEW, 'Invoices');
const edit = requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile');
const photoKey = z.string().regex(/^(id|code|local):.{1,150}$/);
const thumbnail = z.string().max(90000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);

posSettingsRouter.get(path + '/settings', view, async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const settings = await getSettings(prisma, req.tenant!);
  const images = await prisma.orgMaster.findMany({ where: { accountId, orgId, kind: 'POS_PHOTO' },
    select: { name: true, dataJson: true } });
  const source = await posWarehouses(prisma, req.tenant!, req.auth!.userId);
  const [options, tenders] = await Promise.all([
    paymentOptionsFor(prisma, req.tenant!), effectiveFor(prisma, req.tenant!),
  ]);
  const configuredTenders = Object.entries(tenders).filter(([, t]) => t.enabled).map(([key]) => key);
  const paymentOptions = options.filter(o => o.enabled && o.ledgerAccountId).map(({ id, name, tender }) => ({ id, name, tender }));
  res.json({ settings, configuredTenders, paymentOptions, ...source, photos: Object.fromEntries(images.map(i => [i.name, JSON.parse(i.dataJson).src])) });
});

posSettingsRouter.get(path + '/series', view, async (req, res) => {
  const { accountId, orgId, branchId } = req.tenant!;
  await ensureDefaultSeries({ accountId, orgId, branchId, userId: req.auth!.userId, docType: 'POS' });
  res.json({ series: await posInvoiceSeries(prisma, req.tenant!) });
});

posSettingsRouter.get(path + '/next-invoice', view, async (req, res) => {
  const date = z.string().date().parse(req.query.date);
  const settings = await getSettings(prisma, req.tenant!);
  const { accountId, orgId, branchId } = req.tenant!;
  const scope = { accountId, orgId, branchId, userId: req.auth!.userId };
  if (!settings.seriesId) await ensureDefaultSeries({ ...scope, docType: 'POS' });
  const series = await locationPosSeries(prisma, scope, settings.seriesId);
  if (!series) return res.status(409).json({ error: 'Choose an active invoice series under POS Settings > General.' });
  res.json(await previewSeriesNumber(series, date));
});

posSettingsRouter.put(path + '/settings', edit, async (req, res) => {
  if (req.body?.terminals !== undefined)
    return res.status(400).json({ error: 'Refresh POS and save settings for the selected location.' });
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { warehouses, defaultWarehouseId } = await posWarehouses(prisma, req.tenant!, req.auth!.userId);
  const settings = parsed.data;
  // The old text label is retained for existing locations, never used as a party ID.
  settings.walkInCustomer = (await getSettings(prisma, req.tenant!)).walkInCustomer;
  if (settings.walkInCustomerId && !await prisma.party.findFirst({
    where: { ...partyFilter(req.tenant!), id: settings.walkInCustomerId }, select: { id: true },
  })) return res.status(400).json({ error: 'Select an active customer ledger for this location.' });
  if (!settings.warehouseId && defaultWarehouseId) settings.warehouseId = defaultWarehouseId;
  if (!settings.warehouseId && warehouses.length)
    return res.status(400).json({ error: 'Choose a warehouse for this location.' });
  if (settings.warehouseId && !warehouses.some(w => w.id === settings.warehouseId))
    return res.status(403).json({ error: 'Choose an active, permitted warehouse at this location.' });
  if (settings.seriesId && !(await locationPosSeries(prisma, { ...req.tenant!, userId: req.auth!.userId }, settings.seriesId)))
    return res.status(400).json({ error: 'Choose an active, automatic POS series at this location.' });
  const key = configKey(req.tenant!);
  const dataJson = JSON.stringify(parsed.data);
  await prisma.orgMaster.upsert({ where: { accountId_orgId_kind_name: key },
    create: { ...key, dataJson, createdByUserId: req.auth!.userId }, update: { dataJson } });
  res.json({ settings: parsed.data });
});

posSettingsRouter.put(path + '/photo', edit, async (req, res) => {
  const { key, src } = z.object({ key: photoKey, src: thumbnail.nullable() }).parse(req.body);
  const { accountId, orgId } = req.tenant!;
  const where = { accountId, orgId, kind: 'POS_PHOTO', name: key };
  if (src === null) await prisma.orgMaster.deleteMany({ where });
  else {
    const dataJson = JSON.stringify({ src });
    await prisma.orgMaster.upsert({ where: { accountId_orgId_kind_name: where },
      create: { ...where, dataJson, createdByUserId: req.auth!.userId }, update: { dataJson } });
  }
  res.json({ ok: true });
});

posSettingsRouter.post(path + '/customer-lookup', view, async (req, res) => {
  const { mobile: raw, id } = z.object({ mobile: z.string().max(20).optional(), id: z.string().min(1).max(100).optional() }).parse(req.body);
  const mobile = raw ?? '';
  if ((!id || raw !== undefined) && !isMobile(mobile))
    return res.status(400).json({ error: 'Enter exactly 10 digits for the mobile number.' });
  const { accountId, orgId, branchId } = req.tenant!;
  // Filter before applying the limit so old numbers with spaces, 0 or +91
  // and alternate contacts remain searchable even in large catalogues.
  const numbers = [mobile, '0' + mobile, '91' + mobile];
  const ids = id ? [id] : (await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM "Party" p
    WHERE p."accountId" = ${accountId} AND p."orgId" = ${orgId}
      AND (p."branchId" IS NULL OR p."branchId" = ${branchId})
      AND p."isActive" AND p."partyType" IN ('CUSTOMER', 'BOTH')
      AND ((trim(p.phone) ~ '^[+]?[0-9 ()-]+$'
            AND regexp_replace(p.phone, '[^0-9]', '', 'g') = ANY(${numbers}::text[]))
        OR EXISTS (
          SELECT 1 FROM "PartyContact" c WHERE c."partyId" = p.id
            AND c."accountId" = p."accountId" AND c."orgId" = p."orgId" AND c."isActive"
            AND trim(c.mobile) ~ '^[+]?[0-9 ()-]+$'
            AND regexp_replace(c.mobile, '[^0-9]', '', 'g') = ANY(${numbers}::text[])
        ))
    ORDER BY p.name, p.id LIMIT 50
  `).map(row => row.id);
  const matches = await prisma.party.findMany({
    where: { ...partyFilter(req.tenant!), id: { in: ids } }, select: customerSelect,
    orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 50,
  });
  const points = await customerBalances(prisma, req.tenant!, matches.map(p => p.id));
  res.json({ customers: matches.map(p => ({ backendPartyId: p.id, name: p.name, code: p.code,
    mobile: mobile || [p.phone, ...p.contacts.map(c => c.mobile)].map(phoneKey).find(isMobile) || '',
    gstin: p.gstin, state: p.billingState || p.placeOfSupplyState, rewardBalance: points.get(p.id) || 0 })) });
});
