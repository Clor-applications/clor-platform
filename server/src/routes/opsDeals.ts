import { nextPlanAmount, estimateFields } from '../services/ops/planEstimate.js';
import type { Offer, Prisma } from '../generated/platform/index.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { changedPrice, checkQuote, expired, priceTerms, quoteExpiry, type SavedQuote } from '../services/ops/demoQuotes.js';
import { currentPrice, monthlyPaise } from '../services/ops/recurringRevenue.js';
import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { getSubscription, setSubscription } from '../services/subscriptions.js';
import { demoPlans } from '../services/ops/demoPricing.js';
import { samplePlans } from '../services/pricing/seed.js';
import { publishedBook } from '../services/pricing/books.js';
import { taxSetting } from '../services/pricing/settings.js';
import { PRICE_PERIODS, PRICE_UNITS, PRICEABLE_APPS, appName, rupees, type PricePeriod } from '../services/pricing/engine.js';
import { DealError, fromBookPlan, fromCustom, offerProblem, offerWords, periodEnd, priceDeal, unitWord, type DealOffer, type DealPlan } from '../services/pricing/deals.js';
import { ALREADY_WAITING, approvalSettings, askApproval, lockApprovalAccount, saveApprovalDecision, type ApprovalDecision, waitingFor } from '../services/ops/approvals.js';
import { expectPlanUnchanged } from '../services/ops/grants.js';
import { buyerFor, createDraft, missingRegularPrice } from '../billing/invoices.js';
import { SELLABLE_APP_CODES } from '../constants/appCatalog.js';
import { isPlugin, pluginHostIn } from '../constants/pluginCatalog.js';
import { audit, customerTitle } from './ops.js';

/**
 * Offers, custom plans and paid subscriptions on the operator console (Money).
 *
 * - Offers: a code that takes a percent or an amount off, for chosen plans and
 *   periods, for a number of periods, between dates, up to a number of
 *   customers.
 * - Custom plans: a deal's own apps, unit and prices, never on clor.in; for one
 *   customer or any.
 * - A subscription deal: a published or custom plan, a period, a number of
 *   units and maybe an offer, priced to the paisa, set on a customer with the
 *   first invoice drafted if asked.
 *
 * Everyone on the console reads; Billing writes, each with a fresh
 * authenticator code and a reason on the record. Offers and plans are CLOR's
 * own data (customerLog false); a subscription deal is also written to the
 * customer's security log.
 */
export const opsDealsRouter = Router();
opsDealsRouter.use(['/ops/demo-pricing', '/ops/offers', '/ops/custom-plans', '/ops/subscriptions', '/ops/accounts/:id/deal-options', '/ops/accounts/:id/deal'], requireAuth, requireOperator);
const BILLING = [requireOperatorRole('BILLING'), requireOperatorStepUp] as const;

const SAY_WHY = 'Say why, in a sentence.';
const reason = z.string().trim().min(3, SAY_WHY).max(500);
const optionalReason = z.string().trim().max(500).optional();
const paise = z.number().int().min(0).max(1_000_000_000);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')
  .refine((s) => {
    const date = new Date(`${s}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s;
  }, 'Pick a valid calendar date.')
  .transform((s) => new Date(`${s}T00:00:00.000Z`));
const fail = (res: any, e: unknown) => {
  if (e instanceof DealError) return res.status(e.status).json({ error: e.message });
  throw e;
};

/* ------------------------------------------------------------------ offers */

export function offerStatus(o: Pick<Offer, 'archivedAt' | 'pausedAt' | 'endsAt' | 'maxRedemptions' | 'redemptions' | 'startsAt'>, now = new Date()) {
  if (o.archivedAt) return 'archived';
  if (o.pausedAt) return 'paused';
  if (o.endsAt && o.endsAt <= now) return 'ended';
  if (o.maxRedemptions != null && o.redemptions >= o.maxRedemptions) return 'used-up';
  if (o.startsAt > now) return 'scheduled';
  return 'active';
}

const offerFields = z.object({
  code: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, 'A code is 3 to 24 capitals, digits or dashes, like DIWALI25.')),
  name: z.string().trim().min(3, 'Give it a name staff will recognise.').max(80),
  description: z.string().trim().max(300).nullable().optional(),
  kind: z.enum(['PERCENT', 'AMOUNT']),
  value: z.number().int().min(1),
  planCodes: z.array(z.string().trim().min(1).max(32)).max(30),
  periods: z.array(z.enum(PRICE_PERIODS)).max(2),
  durationPeriods: z.number().int().min(1).max(60).nullable(),
  startsOn: day.nullable().optional(),
  endsOn: day.nullable().optional(),
  maxRedemptions: z.number().int().min(1).max(100000).nullable(),
});
/* Defaults only when making one: a change leaves what it does not name alone. */
const newOffer = offerFields.extend({
  planCodes: offerFields.shape.planCodes.default([]),
  periods: offerFields.shape.periods.default([]),
  durationPeriods: offerFields.shape.durationPeriods.default(null),
  maxRedemptions: offerFields.shape.maxRedemptions.default(null),
});

const offerShape = (o: Offer, now = new Date()) => ({
  id: o.id,
  code: o.code,
  name: o.name,
  description: o.description,
  kind: o.kind,
  value: o.value,
  planCodes: o.planCodes,
  periods: o.periods,
  durationPeriods: o.durationPeriods,
  startsAt: o.startsAt,
  endsAt: o.endsAt,
  maxRedemptions: o.maxRedemptions,
  redemptions: o.redemptions,
  updatedAt: o.updatedAt,
  status: offerStatus(o, now),
  words: offerWords(o),
  createdAt: o.createdAt,
});

/** The end date is the last day it can be used: it stops at the end of that day (UTC). */
const endOfDay = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 86_400_000 - 1) : null);

function offerChecks(v: { kind: string; value: number; startsAt: Date; endsAt: Date | null }) {
  if (v.kind === 'PERCENT' && v.value > 100) return 'A percent is at most 100.';
  if (v.kind === 'AMOUNT' && v.value > 1_000_000_000) return 'That amount is too large.';
  if (v.endsAt && v.endsAt <= v.startsAt) return 'The last day must come after the first.';
  return null;
}

const offerQuery = z.object({
  tab: z.enum(['active', 'scheduled', 'paused', 'over']).optional(),
  q: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(0).max(1000000).default(0),
}).strict();

async function offerPage(db: PlatformDb, { tab, q, page }: z.infer<typeof offerQuery>) {
  const now = new Date();
  // Match offerStatus precedence even for a paused offer past its end or limit.
  const open = { archivedAt: null, pausedAt: null };
  const current = { ...open, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
  const limit = db.offer.fields.maxRedemptions;
  const available = { ...current, AND: [{ OR: [{ maxRedemptions: null }, { redemptions: { lt: limit } }] }] };
  const states = {
    archived: { archivedAt: { not: null } },
    paused: { archivedAt: null, pausedAt: { not: null } },
    ended: { ...open, endsAt: { lte: now } },
    'used-up': { ...current, maxRedemptions: { not: null }, redemptions: { gte: limit } },
    scheduled: { ...available, startsAt: { gt: now } },
    active: { ...available, startsAt: { lte: now } },
  } satisfies Record<ReturnType<typeof offerStatus>, Prisma.OfferWhereInput>;
  const match = { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
  const search = q ? { OR: [{ code: match }, { name: match }] } : {};
  const counts = Object.fromEntries(await Promise.all(Object.entries(states).map(async ([status, where]) =>
    [status, await db.offer.count({ where: { AND: [search, where] } })] as const)));
  const filter = tab === 'over' ? { OR: [states.ended, states['used-up'], states.archived] } : tab ? states[tab] : {};
  // Older clients request one mixed list. The tabbed client pages within a state.
  const pageSize = tab ? 25 : 300;
  const total = tab === 'over' ? counts.ended + counts['used-up'] + counts.archived
    : tab ? counts[tab] : Object.values(counts).reduce((sum, n) => sum + n, 0);
  const index = Math.min(page, Math.max(0, Math.ceil(total / pageSize) - 1));
  const rows = await db.offer.findMany({
    where: { AND: [search, filter] }, skip: index * pageSize, take: pageSize,
    orderBy: tab === 'active' ? [{ endsAt: { sort: 'asc', nulls: 'last' } }, { code: 'asc' }]
      : tab === 'scheduled' ? [{ startsAt: 'asc' }, { code: 'asc' }] : [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  return { offers: rows.map(o => offerShape(o, now)), counts, total, page: index, pageSize, checkedAt: now };
}

opsDealsRouter.get('/ops/offers', (req, res) =>
  outsideTenant('ops: offers', async () => {
    const query = offerQuery.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: 'Check the offer search and page.' });
    const [result, book] = await Promise.all([
      platformPrisma.$transaction(db => offerPage(db, query.data), { isolationLevel: 'RepeatableRead' }),
      publishedBook(),
    ]);
    res.json({ ...result, plans: (book?.plans || []).map((p) => ({ code: p.code, name: p.name })) });
  }),
);

const offerReview = z.string().datetime().optional();
const changedOffer = 'This offer changed while you were reviewing it. Close this panel, refresh offers and check the current terms before trying again.';

// Older clients omit reviewedAt. Always protect the interval between validation
// and writing, including a concurrent redemption that locks the price.
async function updateOffer(was: Offer, data: Prisma.OfferUpdateInput) {
  try {
    return await platformPrisma.offer.update({
      where: { id: was.id, updatedAt: was.updatedAt, redemptions: was.redemptions, archivedAt: null },
      data: { ...data, updatedAt: new Date(Math.max(Date.now(), was.updatedAt.getTime() + 1)) },
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2025') return null;
    throw error;
  }
}

opsDealsRouter.post('/ops/offers', ...BILLING, (req, res) =>
  outsideTenant('ops: make an offer', async () => {
    const p = newOffer.extend({ reason: optionalReason }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Check the offer.' });
    const v = p.data;
    const startsAt = v.startsOn || new Date();
    const endsAt = endOfDay(v.endsOn);
    const problem = offerChecks({ kind: v.kind, value: v.value, startsAt, endsAt });
    if (problem) return res.status(400).json({ error: problem });
    if (await platformPrisma.offer.findUnique({ where: { code: v.code } })) return res.status(409).json({ error: `${v.code} is taken. Choose another code.` });
    const o = await platformPrisma.offer.create({
      data: {
        code: v.code,
        name: v.name,
        description: v.description || null,
        kind: v.kind,
        value: v.value,
        planCodes: [...new Set(v.planCodes)],
        periods: [...new Set(v.periods)],
        durationPeriods: v.durationPeriods,
        startsAt,
        endsAt,
        maxRedemptions: v.maxRedemptions,
        createdByUserId: req.auth!.userId,
      },
    });
    await audit(req, 'OFFER_MADE', {}, { code: o.code, offer: offerWords(o), ...(v.reason ? { reason: v.reason } : {}) }, { customerLog: false });
    res.status(201).json({ offer: offerShape(o) });
  }),
);

/** Before anyone takes it, anything changes; after, only its name, description, last day and how many may take it. */
opsDealsRouter.patch('/ops/offers/:id', ...BILLING, (req, res) =>
  outsideTenant('ops: change an offer', async () => {
    const was = await platformPrisma.offer.findUnique({ where: { id: String(req.params.id) } });
    if (!was) return res.status(404).json({ error: 'No such offer.' });
    if (was.archivedAt) return res.status(409).json({ error: 'It is archived. Make a new one instead.' });
    const p = offerFields.partial().extend({ reason: optionalReason, reviewedAt: offerReview }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Check the offer.' });
    const v = p.data;
    if (v.reviewedAt !== undefined && v.reviewedAt !== was.updatedAt.toISOString()) return res.status(409).json({ error: changedOffer });
    const taken = was.redemptions > 0;
    const locked = (['code', 'kind', 'value', 'planCodes', 'periods', 'durationPeriods', 'startsOn'] as const).filter((k) => v[k] !== undefined && taken);
    if (locked.length) return res.status(409).json({ error: `${was.redemptions} ${was.redemptions === 1 ? 'customer has' : 'customers have'} taken it, so its price and rules stay. Change the name, last day or limit, or make a new offer.` });
    const next = {
      kind: v.kind ?? was.kind,
      value: v.value ?? was.value,
      startsAt: v.startsOn === undefined ? was.startsAt : v.startsOn || new Date(),
      endsAt: v.endsOn === undefined ? was.endsAt : endOfDay(v.endsOn),
    };
    const problem = offerChecks(next);
    if (problem) return res.status(400).json({ error: problem });
    if (v.maxRedemptions != null && v.maxRedemptions < was.redemptions) return res.status(400).json({ error: `${was.redemptions} have taken it already; the limit cannot be lower.` });
    if (v.code && v.code !== was.code && (await platformPrisma.offer.findUnique({ where: { code: v.code } }))) return res.status(409).json({ error: `${v.code} is taken. Choose another code.` });
    const o = await updateOffer(was, {
      ...(v.code !== undefined ? { code: v.code } : {}),
      ...(v.name !== undefined ? { name: v.name } : {}),
      ...(v.description !== undefined ? { description: v.description || null } : {}),
      ...(v.planCodes !== undefined ? { planCodes: [...new Set(v.planCodes)] } : {}),
      ...(v.periods !== undefined ? { periods: [...new Set(v.periods)] } : {}),
      ...(v.durationPeriods !== undefined ? { durationPeriods: v.durationPeriods } : {}),
      ...(v.maxRedemptions !== undefined ? { maxRedemptions: v.maxRedemptions } : {}),
      kind: next.kind,
      value: next.value,
      startsAt: next.startsAt,
      endsAt: next.endsAt,
      updatedByUserId: req.auth!.userId,
    });
    if (!o) return res.status(409).json({ error: changedOffer });
    await audit(req, 'OFFER_CHANGED', {}, { code: o.code, offer: offerWords(o), ...(v.reason ? { reason: v.reason } : {}) }, { customerLog: false });
    res.json({ offer: offerShape(o) });
  }),
);

const offerStep = (action: 'pause' | 'resume' | 'archive') =>
  opsDealsRouter.post(`/ops/offers/:id/${action}`, ...BILLING, (req, res) =>
    outsideTenant(`ops: ${action} an offer`, async () => {
      const was = await platformPrisma.offer.findUnique({ where: { id: String(req.params.id) } });
      if (!was) return res.status(404).json({ error: 'No such offer.' });
      const review = offerReview.safeParse(req.body?.reviewedAt);
      if (!review.success) return res.status(400).json({ error: 'Refresh offers and check the current terms.' });
      if (review.data !== undefined && review.data !== was.updatedAt.toISOString()) return res.status(409).json({ error: changedOffer });
      if (was.archivedAt) return res.status(409).json({ error: 'It is archived already.' });
      if (action === 'pause' && was.pausedAt) return res.status(409).json({ error: 'It is paused already.' });
      if (action === 'resume' && !was.pausedAt) return res.status(409).json({ error: 'It is not paused.' });
      const now = new Date();
      const data = action === 'pause' ? { pausedAt: now } : action === 'resume' ? { pausedAt: null } : { archivedAt: now };
      const o = await updateOffer(was, { ...data, updatedByUserId: req.auth!.userId });
      if (!o) return res.status(409).json({ error: changedOffer });
      const why = typeof req.body?.reason === 'string' && req.body.reason.trim() ? { reason: req.body.reason.trim().slice(0, 300) } : {};
      await audit(req, { pause: 'OFFER_PAUSED', resume: 'OFFER_RESUMED', archive: 'OFFER_ARCHIVED' }[action], {}, { code: o.code, ...why }, { customerLog: false });
      res.json({ offer: offerShape(o) });
    }),
  );
offerStep('pause');
offerStep('resume');
offerStep('archive');

/* ------------------------------------------------------------ custom plans */

const money = paise.nullable();
const planFields = z.object({
  accountId: z.string().trim().min(1).nullable(),
  name: z.string().trim().min(3, 'Give the plan a name.').max(80),
  description: z.string().trim().max(300).nullable().optional(),
  apps: z
    .array(z.string())
    .min(1, 'Pick at least one app.')
    .max(10)
    .refine((a) => a.every((x) => SELLABLE_APP_CODES.includes(x)), 'Pick apps from the list.'),
  unit: z.enum(PRICE_UNITS),
  includedUnits: z.number().int().min(1).max(100000),
  monthlyPrice: money,
  monthlyExtra: paise,
  yearlyPrice: money,
  yearlyExtra: paise,
  gstApplies: z.boolean(),
});
const newPlan = planFields.extend({
  accountId: planFields.shape.accountId.default(null),
  monthlyPrice: money.default(null),
  monthlyExtra: paise.default(0),
  yearlyPrice: money.default(null),
  yearlyExtra: paise.default(0),
  gstApplies: z.boolean().default(true),
});

const planShape = (p: any, names: Map<string, string>) => ({
  id: p.id,
  accountId: p.accountId,
  accountName: p.accountId ? names.get(p.accountId) || 'A customer' : null,
  name: p.name,
  description: p.description,
  apps: p.apps,
  unit: p.unit,
  includedUnits: p.includedUnits,
  monthlyPrice: p.monthlyPrice,
  monthlyExtra: p.monthlyExtra,
  yearlyPrice: p.yearlyPrice,
  yearlyExtra: p.yearlyExtra,
  gstApplies: p.gstApplies,
  archivedAt: p.archivedAt,
  createdAt: p.createdAt,
  inUse: 0,
});

/** Customers by the name the console shows them under: their first company, unless the account was named. */
export const accountNames = async (ids: Array<string | null>, db: PlatformDb = platformPrisma) => {
  const list = [...new Set(ids.filter(Boolean))] as string[];
  if (!list.length) return new Map<string, string>();
  const [rows, owners] = await Promise.all([
    db.account.findMany({ where: { id: { in: list } }, select: { id: true, name: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
    db.accountMembership.findMany({ where: { accountId: { in: list }, role: 'OWNER' }, select: { accountId: true, userId: true } }),
  ]);
  const users = owners.length ? await db.user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, fullName: true } }) : [];
  const fullName = new Map(users.map((u) => [u.id, u.fullName]));
  const owner = new Map(owners.map((o) => [o.accountId, fullName.get(o.userId)]));
  return new Map(rows.map((r) => [r.id, customerTitle(r.name, owner.get(r.id), r.orgs[0]?.name)]));
};

opsDealsRouter.get('/ops/custom-plans', (req, res) =>
  outsideTenant('ops: custom plans', async () => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;
    const rows = await platformPrisma.customPlan.findMany({ where: accountId ? { OR: [{ accountId }, { accountId: null }] } : {}, orderBy: { createdAt: 'desc' }, take: 300 });
    const names = await accountNames(rows.map((r) => r.accountId));
    const used = await platformPrisma.subscription.groupBy({ by: ['planRef'], where: { planSource: 'custom', planRef: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
    const uses = new Map(used.map((u) => [u.planRef, u._count._all]));
    res.json({ plans: rows.map((r) => ({ ...planShape(r, names), inUse: uses.get(r.id) || 0 })), apps: PRICEABLE_APPS.filter((a) => SELLABLE_APP_CODES.includes(a.code)) });
  }),
);

function planChecks(v: { monthlyPrice: number | null; yearlyPrice: number | null }) {
  if (v.monthlyPrice == null && v.yearlyPrice == null) return 'Give it a monthly price, a yearly price, or both.';
  return null;
}

opsDealsRouter.post('/ops/custom-plans', ...BILLING, (req, res) =>
  outsideTenant('ops: make a custom plan', async () => {
    const p = newPlan.extend({ reason: optionalReason }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Check the plan.' });
    const { reason: why, ...v } = p.data;
    const problem = planChecks(v);
    if (problem) return res.status(400).json({ error: problem });
    if (v.accountId && !(await platformPrisma.account.findUnique({ where: { id: v.accountId }, select: { id: true } }))) return res.status(404).json({ error: 'No such customer.' });
    const row = await platformPrisma.customPlan.create({ data: { ...v, apps: [...new Set(v.apps)], description: v.description || null, createdByUserId: req.auth!.userId } });
    await audit(req, 'CUSTOM_PLAN_MADE', { accountId: row.accountId }, { plan: row.name, ...(why ? { reason: why } : {}) }, { customerLog: false });
    res.status(201).json({ plan: planShape(row, await accountNames([row.accountId])) });
  }),
);

/** A subscription copied the price when it was set, so a change here reaches only deals made after it. */
opsDealsRouter.patch('/ops/custom-plans/:id', ...BILLING, (req, res) =>
  outsideTenant('ops: change a custom plan', async () => {
    const was = await platformPrisma.customPlan.findUnique({ where: { id: String(req.params.id) } });
    if (!was) return res.status(404).json({ error: 'No such plan.' });
    if (was.archivedAt) return res.status(409).json({ error: 'It is archived. Make a new one instead.' });
    const p = planFields.partial().extend({ reason: optionalReason }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Check the plan.' });
    const { reason: why, ...v } = p.data;
    const problem = planChecks({ monthlyPrice: v.monthlyPrice === undefined ? was.monthlyPrice : v.monthlyPrice, yearlyPrice: v.yearlyPrice === undefined ? was.yearlyPrice : v.yearlyPrice });
    if (problem) return res.status(400).json({ error: problem });
    const row = await platformPrisma.customPlan.update({ where: { id: was.id }, data: { ...v, ...(v.apps ? { apps: [...new Set(v.apps)] } : {}), updatedByUserId: req.auth!.userId } });
    await audit(req, 'CUSTOM_PLAN_CHANGED', { accountId: row.accountId }, { plan: row.name, ...(why ? { reason: why } : {}) }, { customerLog: false });
    res.json({ plan: planShape(row, await accountNames([row.accountId])) });
  }),
);

opsDealsRouter.post('/ops/custom-plans/:id/archive', ...BILLING, (req, res) =>
  outsideTenant('ops: archive a custom plan', async () => {
    const was = await platformPrisma.customPlan.findUnique({ where: { id: String(req.params.id) } });
    if (!was) return res.status(404).json({ error: 'No such plan.' });
    if (was.archivedAt) return res.status(409).json({ error: 'It is archived already.' });
    const row = await platformPrisma.customPlan.update({ where: { id: was.id }, data: { archivedAt: new Date(), updatedByUserId: req.auth!.userId } });
    await audit(req, 'CUSTOM_PLAN_ARCHIVED', { accountId: row.accountId }, { plan: row.name }, { customerLog: false });
    res.json({ plan: planShape(row, await accountNames([row.accountId])) });
  }),
);

/* ------------------------------------------------------- subscription deal */

const dealFields = z.object({
  source: z.enum(['book', 'custom']),
  ref: z.string().trim().min(1),
  period: z.enum(PRICE_PERIODS),
  quantity: z.number().int().min(1).max(100000),
  offerCode: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .nullable()
    .optional(),
});

/** The plan a deal names: in the published book, or a custom plan for this customer or any. */
async function dealPlan(accountId: string, source: 'book' | 'custom', ref: string): Promise<DealPlan> {
  if (source === 'book') {
    const book = await publishedBook();
    const p = book?.plans.find((x) => x.code === ref);
    if (!p) throw new DealError('That plan is not in the published price list.', 404);
    return fromBookPlan(p);
  }
  const c = await platformPrisma.customPlan.findUnique({ where: { id: ref } });
  if (!c || c.archivedAt) throw new DealError('No such custom plan.', 404);
  if (c.accountId && c.accountId !== accountId) throw new DealError('That custom plan was made for another customer.', 409);
  return fromCustom(c);
}

async function findOffer(code: string | null | undefined) {
  if (!code) return null;
  return await platformPrisma.offer.findUnique({ where: { code } }) as DealOffer | null;
}

async function dealOffer(code: string | null | undefined) {
  if (!code) return null;
  const o = await findOffer(code);
  if (!o) throw new DealError(`There is no offer ${code}.`, 404);
  return o;
}

// A demonstration has no customer, private plan, held discount or invoice.
// Only server-owned price books and currently redeemable offers are eligible.
const demoQuote = dealFields.pick({ ref: true, period: true, quantity: true, offerCode: true }).extend({
  sample: z.boolean(),
  requestId: z.string().min(1).max(100).optional(),
  version: z.number().int().nullable(),
}).strict();
opsDealsRouter.get('/ops/demo-pricing', (_req, res) =>
  outsideTenant('ops: demo price options', async () => {
    const [book, offers] = await Promise.all([
      publishedBook(),
      platformPrisma.offer.findMany({ where: { archivedAt: null, pausedAt: null }, orderBy: { code: 'asc' } }),
    ]);
    const now = new Date();
    res.json({
      version: book?.version ?? null,
      plans: demoPlans(book?.plans || []),
      samples: demoPlans(samplePlans()),
      offers: offers.filter((o) => offerStatus(o as DealOffer, now) === 'active')
        .map((o) => ({ code: o.code, words: offerWords(o), planCodes: o.planCodes, periods: o.periods })),
    });
  }),
);

async function calculateDemo({ sample, version, ref, period, quantity, offerCode, requestId }: z.infer<typeof demoQuote>) {
  if (sample && (offerCode || version !== null)) throw new DealError('Sample prices cannot use live offers or a published version.', 400);
  const book = sample ? null : await publishedBook();
  if (!sample && (!book || version !== book.version)) throw new DealError('The price list changed. Refresh prices before quoting.', 409);
  const plan = demoPlans(sample ? samplePlans() : book?.plans || []).find((p) => p.ref === ref);
  if (!plan) throw new DealError('Choose a plan from this price list.', 404);
  const [offer, gst, settings] = await Promise.all([dealOffer(offerCode), taxSetting(), approvalSettings()]);
  const request = !sample && requestId ? await platformPrisma.demoRequest.findUnique({ where: { id: requestId }, select: { accountId: true } }) : null;
  const buyerStateCode = request?.accountId ? (await buyerFor(request.accountId)).stateCode : null;
  const pricing = { plan, period, quantity, gst, buyerStateCode };
  const deal = priceDeal({ ...pricing, offer });
  const renewal = deal.offer?.periodsLeft != null ? priceDeal(pricing).total : null;
  return { deal, renewal, sample, version, needsApproval: overLimit(deal, settings.discountPercent) };
}

opsDealsRouter.post('/ops/demo-pricing/quote', (req, res) =>
  outsideTenant('ops: preview demo price', async () => {
    const parsed = demoQuote.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a plan, billing period and a quantity from 1 to 100,000.' });
    try {
      res.json(await calculateDemo(parsed.data));
    } catch (e) {
      return fail(res, e);
    }
  }),
);

const saveQuote = demoQuote.omit({ requestId: true }).extend({
  sample: z.literal(false), version: z.number().int(), previousId: z.string().uuid().nullable(),
  validThrough: z.string().date(), reviewed: z.unknown(), reviewedRenewal: z.number().int().nullable(),
});
opsDealsRouter.post('/ops/demo-pricing/requests/:id', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: save demo quote', async () => {
    const id = String(req.params.id);
    const p = saveQuote.safeParse(req.body);
    if (!p.success || expired(p.data.validThrough)) return res.status(400).json({ error: 'Choose a published price and a valid end date, today or later in India.' });
    try {
      const { version, previousId, validThrough, reviewed } = p.data;
      const lead = await platformPrisma.demoRequest.findUnique({ where: { id }, select: { accountId: true } });
      if (!lead) throw new DealError('No such request.', 404);
      const { deal, renewal, needsApproval } = await calculateDemo({ ...p.data, requestId: id });
      if (p.data.reviewedRenewal !== renewal || !isDeepStrictEqual(reviewed, deal)) throw changedPrice();
      const quoteId = randomUUID();
      const quote: SavedQuote = { version, deal, renewal, needsApproval, validThrough, createdAt: new Date().toISOString() };
      const saved = await platformPrisma.$transaction(async tx => {
        if (lead.accountId) {
          await lockApprovalAccount(tx, lead.accountId);
          if (await waitingFor(lead.accountId, tx)) throw new DealError(ALREADY_WAITING, 409);
        }
        return tx.demoRequest.updateMany({
          where: { id, accountId: lead.accountId, quoteId: previousId, quoteConvertedAt: null, status: { not: 'NOT_A_FIT' } },
          data: { quoteId, quote },
        });
      });
      if (!saved.count) throw new DealError('The request or quote changed. Reopen the request to review it.', 409);
      await audit(req, 'DEMO_QUOTE_SAVED', {}, { demoRequestId: id, quoteId, previousId, ...quote }, { customerLog: false });
      res.status(201).json({ quoteId });
    } catch (e) {
      return fail(res, e);
    }
  }),
);

async function accountPricing(accountId: string, body: z.infer<typeof dealFields>) {
  const [plan, offer, gst, buyer, sub] = await Promise.all([
    dealPlan(accountId, body.source, body.ref),
    findOffer(body.offerCode),
    taxSetting(),
    buyerFor(accountId),
    platformPrisma.subscription.findUnique({ where: { accountId }, select: { offerId: true, status: true, updatedAt: true, items: { select: { appCode: true } } } }),
  ]);
  /*
   * A customer who already holds the offer keeps it when their deal changes:
   * their place is taken, and a pause or an end date stops new customers, not
   * them. The plan and period rules still apply.
   */
  const held = Boolean(offer && sub?.offerId === offer.id);
  const asked = offer && held ? { ...offer, pausedAt: null, endsAt: null, maxRedemptions: null, startsAt: new Date(0) } : offer;
  const pricing = { plan, period: body.period as PricePeriod, quantity: body.quantity, gst, buyerStateCode: buyer.stateCode };
  const current = sub ? { updatedAt: sub.updatedAt, status: sub.status, apps: sub.items.map(i => i.appCode) } : null;
  return { plan, offer, held, asked, pricing, current };
}

function pricedAccount({ plan, offer, held, asked, pricing }: Awaited<ReturnType<typeof accountPricing>>, now: Date) {
  const deal = priceDeal({ ...pricing, offer: asked, now });
  const renewal = deal.offer?.periodsLeft != null ? priceDeal(pricing).total : null;
  return { plan, offer, held, deal, renewal };
}

export async function quoteFor(accountId: string, body: z.infer<typeof dealFields>) {
  const input = await accountPricing(accountId, body);
  if (body.offerCode && !input.offer) throw new DealError(`There is no offer ${body.offerCode}.`, 404);
  return { ...pricedAccount(input, new Date()), current: input.current };
}

/** What can be sold to this customer now: published plans, custom plans for them or anyone, and offers in force. */
opsDealsRouter.get('/ops/accounts/:id/deal-options', (req, res) =>
  outsideTenant('ops: deal options', async () => {
    const id = String(req.params.id);
    if (!(await platformPrisma.account.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: 'No such customer' });
    const [book, custom, offers, sub] = await Promise.all([
      publishedBook(),
      platformPrisma.customPlan.findMany({ where: { archivedAt: null, OR: [{ accountId: id }, { accountId: null }] }, orderBy: { createdAt: 'desc' } }),
      platformPrisma.offer.findMany({ where: { archivedAt: null }, orderBy: { createdAt: 'desc' } }),
      getSubscription(id),
    ]);
    const now = new Date();
    const plans = [...(book?.plans || []).filter((p) => p.apps.every((a) => SELLABLE_APP_CODES.includes(a))).map(fromBookPlan), ...custom.map(fromCustom)];
    res.json({
      plans: plans.map((p) => ({ ...p, appNames: p.apps.map(appName), forThisCustomer: p.source === 'custom' && custom.find((c) => c.id === p.ref)?.accountId === id })),
      offers: offers.filter((o) => offerStatus(o as DealOffer, now) === 'active').map((o) => ({ code: o.code, name: o.name, words: offerWords(o), planCodes: o.planCodes, periods: o.periods })),
      current: sub ? { status: sub.status, apps: sub.items.map((i) => i.appCode), planSource: sub.planSource, planRef: sub.planRef, quantity: sub.quantity, interval: sub.billingInterval } : null,
      priceListPublished: Boolean(book),
    });
  }),
);

opsDealsRouter.post('/ops/accounts/:id/deal/quote', (req, res) =>
  outsideTenant('ops: price a deal', async () => {
    const id = String(req.params.id);
    const p = dealFields.extend({ quoteId: z.string().uuid().optional() }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Pick a plan, a period and how many.' });
    try {
      const limit = (await approvalSettings()).discountPercent;
      const result = (deal: ReturnType<typeof priceDeal>) => ({ deal, needsApproval: overLimit(deal, limit), limit });
      if (!p.data.quoteId) {
        const { deal, renewal, current } = await quoteFor(id, p.data);
        return res.json({ ...result(deal), current, renewal });
      }

      // Only this read-only comparison may show a price without the saved discount.
      const row = await availableQuote(platformPrisma, id, p.data.quoteId);
      const saved = row?.quote as SavedQuote | null;
      if (!saved) throw new DealError('This quote was replaced, used or belongs to another account. Reopen the demo request.', 409);
      const { plan, period, quantity, offer } = saved.deal;
      if (p.data.source !== 'book' || p.data.ref !== plan.ref || p.data.period !== period ||
          p.data.quantity !== quantity || (p.data.offerCode ?? null) !== (offer?.code ?? null)) throw changedPrice();
      const input = await accountPricing(id, p.data);
      const now = new Date();
      const unavailable = input.asked ? offerProblem(input.asked, input.plan, period, now)
        : offer ? `${offer.code} is no longer available.` : null;
      const quoteExpired = expired(saved.validThrough);
      if (unavailable) {
        const deal = priceDeal(input.pricing);
        return res.json({ ...result(deal), matches: false, unavailable, quoteExpired, renewal: null });
      }
      const q = pricedAccount(input, now);
      const matches = !quoteExpired && checkQuote(saved, q.deal, q.renewal);
      const current = await platformPrisma.subscription.findUnique({
        where: { accountId: id }, select: { status: true, trialEndsAt: true, updatedAt: true, items: { select: { appCode: true } } },
      });
      res.json({ ...result(q.deal), matches, quoteExpired, current, renewal: q.renewal });
    } catch (e) {
      return fail(res, e);
    }
  }),
);

// Match the date the operator chose, even if a later change moved the account to a different period.
const firstInvoices = (accountId: string, periodStart: string) => ({
  accountId, periodStart, source: { not: 'ADDON' as const }, status: { not: 'VOID' as const },
});

opsDealsRouter.get('/ops/accounts/:id/deal/check', requireOperatorRole('BILLING'), (req, res) =>
  outsideTenant('ops: check subscription and first invoice', async () => {
    const accountId = String(req.params.id);
    const date = day.safeParse(req.query.startsOn);
    if (!date.success) return res.status(400).json({ error: 'Choose the start date to check.' });
    if (!(await platformPrisma.account.findUnique({ where: { id: accountId }, select: { id: true } }))) return res.status(404).json({ error: 'No such customer' });
    const [plan, pending, invoices] = await Promise.all([
      platformPrisma.subscription.findUnique({
        where: { accountId }, select: { status: true, planName: true, quantity: true, periodAmount: true,
          billingInterval: true, currentPeriodStart: true, trialEndsAt: true, offerCode: true },
      }),
      waitingFor(accountId),
      platformPrisma.billingInvoice.findMany({
        where: firstInvoices(accountId, date.data.toISOString().slice(0, 10)),
        select: { id: true, status: true, total: true, periodEnd: true }, orderBy: { id: 'desc' }, take: 6,
      }),
    ]);
    res.set('Cache-Control', 'no-store').json({ plan, pending, invoices: invoices.slice(0, 5), more: invoices.length > 5 });
  }),
);

function availableQuote(tx: PlatformDb, accountId: string, quoteId: string) {
  return tx.demoRequest.findFirst({
    where: { accountId, quoteId, quoteConvertedAt: null, status: { not: 'NOT_A_FIT' } },
    select: { quote: true },
  });
}

export const dealBody = dealFields.extend({
  quoteId: z.string().uuid().optional(),
  reviewedSubscription: z.string().datetime().nullable().optional(),
  reviewedApproval: z.boolean().optional(),
  status: z.enum(['active', 'trialing']).default('active'),
  trialDays: z.number().int().min(1).max(365).nullable().optional(),
  startsOn: day.nullable().optional(),
  draftInvoice: z.boolean().default(false),
  reason,
});
export type DealBody = z.infer<typeof dealBody>;

// Older clients submit without a preview. Never accept a partial comparison from a newer client.
const submission = dealBody.extend({
  review: z.object({
    accountId: z.string(), deal: z.unknown(), renewal: z.number().int().nullable(),
    needsApproval: z.boolean(), subscriptionUpdatedAt: z.string().datetime().nullable(),
  }).strict().optional(),
});

/** One line naming a deal, for the approvals list and the audit log. */
export const dealSummary = (q: { deal: { plan: { name: string; unit: string }; quantity: number; period: string; offer: { code: string; words: string } | null; periodAmount: number; listAmount: number } }) =>
  `${q.deal.plan.name}, ${unitWord(q.deal.plan.unit, q.deal.quantity)}, ${q.deal.period === 'YEARLY' ? 'yearly' : 'monthly'}, ${rupees(q.deal.periodAmount)} instead of ${rupees(q.deal.listAmount)}${q.deal.offer ? ` (${q.deal.offer.code}: ${q.deal.offer.words})` : ''}`.slice(0, 300);

/**
 * Whether a deal takes more off the list price than the limit (Approvals), so
 * a second person must approve it. Every time it is set, also for a customer
 * who already holds the offer: more units at the same share is more money off.
 */
export const overLimit = (d: { discount: number; listAmount: number }, limit: number) => d.discount > 0 && d.discount * 100 > limit * d.listAmount;

/** The share of the list price a deal takes off, in percent (two decimals). */
export const discountShare = (d: { discount: number; listAmount: number }) => (d.listAmount > 0 ? Math.round((d.discount * 10000) / d.listAmount) / 100 : 0);

/**
 * Set the deal: the subscription carries the plan's apps, the units, the
 * period and the price, from the start date. An offer counts one customer the
 * first time it is set on them. With draftInvoice, the first period's invoice
 * is drafted for Billing to check and issue. Priced again here, so a deal
 * approved later uses the offer and plan as they are then.
 *
 * All or nothing. Every write a deal makes is in the platform database (the
 * offer's count, the plan, its apps, the entitlement, the app switches and the
 * price), so they are made in one transaction: a step that fails leaves the
 * customer's plan and the offer's count exactly as they were. Nothing here
 * calls outside CLOR: no payment gateway is asked, as a deal set by staff is
 * paid by invoice. The access cache is cleared only after the commit, and the
 * first invoice is drafted after it too: a draft is its own document, and one
 * that cannot be made is said, not a reason to undo a deal that is set.
 *
 * `basedOn`: for a deal approved after it was asked, the plan's version then
 * (services/ops/grants.ts). A plan changed directly since is refused, 409,
 * and nothing is written.
 */
export async function applyDeal(id: string, v: DealBody, operatorUserId: string, opts: { basedOn?: string | null; reviewedPrice?: unknown; reviewedRenewal?: unknown; approval?: ApprovalDecision } = {}) {
  const q = await quoteFor(id, v);
  const { plan, offer, deal, held: sameOffer } = q;

  if (opts.reviewedPrice !== undefined && !isDeepStrictEqual(opts.reviewedPrice, priceTerms(deal))) throw changedPrice();
  if (opts.reviewedRenewal !== undefined && opts.reviewedRenewal !== q.renewal) throw changedPrice();
  let demoRequestId: string | undefined;
  /* Today as it is in India, not in UTC: a deal set at 1 am IST starts that day. */
  const start = v.startsOn || new Date(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const firstDay = v.status === 'trialing' ? new Date(start.getTime() + v.trialDays! * 86_400_000) : start;
  const end = periodEnd(firstDay, deal.period);
  /*
   * Counted period by period, as renewals move on (each from the last one's
   * end), so a start on the 31st ends the offer on the day a renewal starts.
   */
  let offerEndsAt: Date | null = null;
  if (offer && offer.durationPeriods != null) {
    offerEndsAt = firstDay;
    for (let i = 0; i < offer.durationPeriods; i++) offerEndsAt = periodEnd(offerEndsAt, deal.period);
  }

  await platformPrisma.$transaction(
    async (tx) => {
      if (v.quoteId || opts.basedOn !== undefined || v.draftInvoice) {
        await lockApprovalAccount(tx, id);
        if (!opts.approval && await waitingFor(id, tx)) throw new DealError(ALREADY_WAITING, 409);
      }
      if (opts.basedOn !== undefined) await expectPlanUnchanged(tx, id, opts.basedOn);
      if (v.draftInvoice && await tx.billingInvoice.findFirst({
        where: firstInvoices(id, firstDay.toISOString().slice(0, 10)), select: { id: true },
      })) throw new DealError('An invoice already starts on this date. Check it before setting the subscription.', 409);
      if (v.quoteId) {
        // Claim inside the subscription transaction. Any later failure releases the quote too.
        const where = { accountId: id, quoteId: v.quoteId };
        const claimed = await tx.demoRequest.updateMany({ where: { ...where, quoteConvertedAt: null, status: { not: 'NOT_A_FIT' } }, data: { quoteConvertedAt: new Date() } });
        if (!claimed.count) throw new DealError('This quote changed or has already been used. Reopen the request.', 409);
        const saved = await tx.demoRequest.findFirstOrThrow({ where, select: { id: true, quote: true } });
        if (!checkQuote(saved.quote, deal, q.renewal)) throw changedPrice();
        demoRequestId = saved.id;
      }
      /* Seats the customer added and has not paid for yet sit on the count: a new deal would bury them. */
      const open = await tx.subscriptionChange.findFirst({ where: { accountId: id, status: 'OPEN' }, select: { added: true } });
      if (open) throw new DealError(`The customer added ${open.added} seats that are waiting to be paid. Wait for the payment, or take them back on the Subscription tab, then set the deal.`, 409);
      const before = await getSubscription(id, tx);

      /* Count the customer on the offer first, conditionally, so the last place cannot be taken twice. */
      if (offer && !sameOffer) {
        // Pricing happened before the transaction. Check the actual terms
        // at redemption without rejecting another eligible customer's use.
        const at = new Date();
        const taken = await tx.offer.updateMany({
          where: {
            id: offer.id, code: offer.code, kind: offer.kind, value: offer.value, durationPeriods: offer.durationPeriods,
            planCodes: { equals: offer.planCodes }, periods: { equals: offer.periods },
            archivedAt: null, pausedAt: null, startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }],
            maxRedemptions: offer.maxRedemptions,
            ...(offer.maxRedemptions != null ? { redemptions: { lt: offer.maxRedemptions } } : {}),
          },
          data: { redemptions: { increment: 1 } },
        });
        if (!taken.count) throw new DealError(`${offer.code} changed or is no longer available. Check the current offer before trying again.`, 409);
      }

      const keep = new Map((before?.items || []).map((i) => [i.appCode, i]));
      /*
       * A deal prices apps, never add-ons. One staff put on a running plan stays
       * beside an app it works with. One given on a trial ends with the trial:
       * keeping it free for good is asked for again under Change apps.
       */
      const addOns = ['active', 'past_due'].includes(before?.status || '') ? (before?.items || []).filter((i) => isPlugin(i.appCode) && pluginHostIn(i.appCode, plan.apps)) : [];
      await setSubscription(
        id,
        {
          /* People carries Attendance, as everywhere else a plan is set. */
          apps: [...new Set([...plan.apps, ...(plan.apps.includes('people') ? ['attendance'] : [])])].map((appCode) => ({ appCode, tier: keep.get(appCode)?.tier ?? null, seats: deal.quantity, priceModel: 'plan', unitAmount: null as number | null }))
            .concat(addOns.map((i) => ({ appCode: i.appCode, tier: i.tier, seats: i.seats as number, priceModel: i.priceModel as string, unitAmount: i.unitAmount }))),
          status: v.status,
          billingInterval: deal.period === 'YEARLY' ? 'year' : 'month',
          trialEndsAt: v.status === 'trialing' ? firstDay : null,
          currentPeriodEnd: end,
        },
        tx,
      );
      await tx.subscription.update({
        where: { accountId: id },
        data: {
          planSource: plan.source,
          planRef: plan.ref,
          planName: plan.name,
          planUnit: plan.unit,
          quantity: deal.quantity,
          listAmount: deal.listAmount,
          periodAmount: deal.periodAmount,
          offerId: offer?.id ?? null,
          offerCode: offer?.code ?? null,
          offerEndsAt,
          currentPeriodStart: firstDay,
          ...(v.status === 'active' ? { trialEndsAt: null } : {}),
        },
      });
      // A draft is produced after commit. If that step is interrupted, the
      // decision still shows that Billing must check for an existing invoice.
      if (opts.approval) await saveApprovalDecision(tx, id, opts.approval, { invoiceId: null, invoiceCheck: v.draftInvoice });
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
  clearAccessCache();

  /* The deal is set by now; a draft that cannot be made is said, not a reason to call the deal failed. */
  let invoice: { id: string } | null = null;
  let invoiceProblem: string | null = null;
  if (v.draftInvoice) {
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const lastDay = new Date(end.getTime() - 86_400_000);
    try {
      invoice = await createDraft({ accountId: id, lines: [deal.line], periodStart: iso(firstDay), periodEnd: iso(lastDay), months: deal.period === 'YEARLY' ? 12 : 1 }, operatorUserId);
    } catch (e) {
      invoiceProblem = `The first invoice was not drafted: ${String(e instanceof Error ? e.message : e).slice(0, 200)} Draft it under Invoices.`;
    }
  }
  const record = {
    ...(v.quoteId ? { quoteId: v.quoteId, demoRequestId } : {}),
    plan: plan.name,
    units: deal.quantity,
    period: deal.period === 'YEARLY' ? 'yearly' : 'monthly',
    price: rupees(deal.periodAmount),
    ...(offer ? { offer: `${offer.code} (${deal.offer?.words})` } : {}),
    ...(v.status === 'trialing' ? { trial: `${v.trialDays} days` } : {}),
    reason: v.reason,
    ...(invoiceProblem ? { invoice: invoiceProblem } : {}),
  };
  return { deal, invoiceId: invoice?.id ?? null, invoiceProblem, subscription: await getSubscription(id), record };
}

/**
 * Set a deal, or, when its discount is above the limit (Approvals), ask a
 * second person: 202 with the request, and nothing changes until someone
 * else approves it. One waiting request per customer.
 */
opsDealsRouter.post('/ops/accounts/:id/deal', ...BILLING, (req, res) =>
  outsideTenant('ops: set a subscription deal', async () => {
    const id = String(req.params.id);
    const p = submission.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Check the subscription.' });
    const { review, ...v } = p.data;
    if (!(await platformPrisma.account.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: 'No such customer' });
    if (v.status === 'trialing' && !v.trialDays) return res.status(400).json({ error: 'Say how many days the trial lasts.' });
    try {
      const q = await quoteFor(id, v);
      const limit = (await approvalSettings()).discountPercent;
      const reviewedPrice = priceTerms(q.deal);
      if (review) {
        if (v.quoteId || review.accountId !== id || !isDeepStrictEqual(review.deal, q.deal) || review.renewal !== q.renewal) throw changedPrice();
        if (review.needsApproval !== overLimit(q.deal, limit))
          throw new DealError('The approval rule changed. Review this subscription again before continuing.', 409);
      }
      // Preserve null (no plan yet) as a version. The account lock protects concurrent first saves.
      const basedOn = review ? review.subscriptionUpdatedAt : v.quoteId ? v.reviewedSubscription : q.current?.updatedAt.toISOString() ?? null;
      if (!v.quoteId && (q.deal.total === 0 || v.status === 'trialing')) v.draftInvoice = false;
      if (v.quoteId) {
        if (v.status !== 'active' || v.startsOn || v.trialDays || v.draftInvoice || v.reviewedSubscription === undefined)
          throw new DealError('Review the current trial before starting the subscription.', 400);
        if (v.reviewedApproval !== overLimit(q.deal, limit))
          throw new DealError('The approval rule changed. Review this subscription again before continuing.', 409);
        const row = await availableQuote(platformPrisma, id, v.quoteId);
        if (!checkQuote(row?.quote, q.deal, q.renewal)) throw changedPrice();
        const sub = await platformPrisma.subscription.findUnique({ where: { accountId: id }, select: { updatedAt: true, status: true } });
        if (!sub || sub.status !== 'trialing' || sub.updatedAt.toISOString() !== v.reviewedSubscription)
          throw new DealError('The trial changed or ended. Check the account before changing its subscription.', 409);
        if (await waitingFor(id)) throw new DealError(ALREADY_WAITING, 409);
      }
      if (overLimit(q.deal, limit)) {
        /* One change to the plan waiting at a time per customer, so two cannot both be approved and set. */
        if (await waitingFor(id)) return res.status(409).json({ error: ALREADY_WAITING });
        const customerName = (await accountNames([id])).get(id) || 'A customer';
        /* With the plan's version now, so one changed directly before it is approved is refused then. */
        const payload = { ...v, startsOn: v.startsOn?.toISOString().slice(0, 10) ?? null, reviewedPrice, reviewedRenewal: q.renewal, basedOn: { subscriptionUpdatedAt: basedOn } };
        const summary = v.quoteId
          ? `End trial. ${rupees(q.deal.total)} including GST where applicable${q.renewal != null ? ', then ' + rupees(q.renewal) : ''}. ${dealSummary(q)}`.slice(0, 300)
          : dealSummary(q);
        const { quoteId } = v;
        const approval = await askApproval(req, {
          kind: 'DEAL', accountId: id, customerName, payload, summary, discountPercent: Math.round(discountShare(q.deal)), reason: v.reason,
        }, async tx => {
          await expectPlanUnchanged(tx, id, basedOn ?? null);
          // An existing customer keeps this offer when it closes to new customers.
          // For a new redemption, recheck eligibility after the account lock.
          let offerEnd: Date | null = null;
          if (q.offer && !q.held) {
            const fresh = await tx.offer.findUnique({ where: { id: q.offer.id } });
            if (!fresh) throw changedPrice();
            const problem = offerProblem(fresh as DealOffer, q.plan, q.deal.period);
            if (problem) throw new DealError(problem, 409);
            offerEnd = fresh.endsAt;
          }
          if (quoteId) {
            const latest = await availableQuote(tx, id, quoteId);
            const saved = latest?.quote as SavedQuote | null;
            if (!checkQuote(saved, q.deal, q.renewal)) throw changedPrice();
            const end = quoteExpiry(saved!.validThrough);
            if (!offerEnd || end <= offerEnd) return { at: end, source: 'quote' };
          }
          return offerEnd ? { at: offerEnd, source: 'offer' } : null;
        });
        /* The check above is a quick answer; askApproval makes it again under a lock, for two asking at once. */
        if (!approval) return res.status(409).json({ error: ALREADY_WAITING });
        return res.status(202).json({ needsApproval: true, approval, limit });
      }
      const r = await applyDeal(id, v, req.auth!.userId, { reviewedPrice, reviewedRenewal: q.renewal, basedOn });
      await audit(req, 'SUBSCRIPTION_DEAL_SET', { accountId: id }, r.record);
      res.json({ deal: r.deal, invoiceId: r.invoiceId, invoiceProblem: r.invoiceProblem, subscription: r.subscription });
    } catch (e) {
      return fail(res, e);
    }
  }),
);

/* ------------------------------------------------------- subscriptions list */

/** Every customer with a plan, what they pay and when it renews; the monthly total of what active ones pay (before GST). */
opsDealsRouter.get('/ops/subscriptions', (req, res) =>
  outsideTenant('ops: subscriptions', async () => {
    const filter = z.object({
      status: z.enum(['active', 'trialing', 'past_due', 'paused', 'cancelled', 'renewing', 'ending', '']).optional(),
      page: z.coerce.number().int().min(0).max(10000).optional(),
      q: z.string().trim().max(120).optional(),
      exportCount: z.coerce.number().int().positive().safe().optional(),
      exportScope: z.enum(['page', 'all']).optional(),
      reviewedVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    }).strict().safeParse(req.query);
    if (!filter.success) return res.status(400).json({ error: 'Check the subscription filters.' });
    const { status, q, page, exportCount, exportScope, reviewedVersion } = filter.data;
    if ((!exportScope && reviewedVersion) || Boolean(exportCount) !== Boolean(exportScope) || (exportScope && page == null) ||
        (exportScope === 'all' && exportCount! > 5000)) {
      return res.status(400).json({ error: 'Check the download scope and number of subscriptions.' });
    }
    const read = async (db: PlatformDb) => {
      const now = new Date();
      const upcoming = (days: number) => ({ gte: now, lte: new Date(now.getTime() + days * 86_400_000) });
      const match = { contains: q, mode: 'insensitive' as const };
      const accounts = q ? await db.account.findMany({
        where: { OR: [{ name: match }, { code: match }, { orgs: { some: { name: match } } }] }, select: { id: true },
      }) : [];
      const where = {
        ...(status === 'renewing' ? { status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: upcoming(30) }
          : status === 'ending' ? { status: 'trialing', trialEndsAt: upcoming(7) } : status ? { status } : {}),
        ...(q ? { OR: [{ accountId: { in: accounts.map(a => a.id) } }, { planName: match }] } : {}),
      };
      const pageSize = page == null ? 500 : 50;
      const total = await db.subscription.count({ where });
      if (exportScope && (!reviewedVersion || total !== exportCount)) return null;
      const start = (page ?? 0) * pageSize;
      // Only a paged review within the export limit needs the off-screen rows.
      const all = exportScope === 'all' || (!exportScope && page != null && total <= 5000);
      const rows = await db.subscription.findMany({
        where, skip: all ? 0 : start, take: all ? total : pageSize,
        orderBy: [status === 'renewing' ? { currentPeriodEnd: 'asc' } : status === 'ending' ? { trialEndsAt: 'asc' } : { updatedAt: 'desc' }, { accountId: 'asc' }],
        select: {
          ...estimateFields, updatedAt: true, trialEndsAt: true, planSource: true, gatewayName: true,
          items: { select: { appCode: true }, orderBy: { appCode: 'asc' } },
        },
      });
      if (exportScope && (!rows.length || start >= total)) return null;
      const [codes, titles] = await Promise.all([db.account.findMany({ where: { id: { in: rows.map((r) => r.accountId) } }, select: { id: true, code: true, suspendedAt: true } }), accountNames(rows.map((r) => r.accountId), db)]);
      const byId = new Map(codes.map((n) => [n.id, { code: n.code, name: titles.get(n.id), suspended: !!n.suspendedAt }]));
      const charged = (r: (typeof rows)[number]) => currentPrice(r, now);
      const matched = rows.map((r) => ({
        id: r.accountId,
        updatedAt: r.updatedAt,
        accountId: r.accountId,
        name: byId.get(r.accountId)?.name || 'A customer',
        code: byId.get(r.accountId)?.code || null,
        status: r.status,
        apps: r.items.map((i) => i.appCode),
        planName: r.planName,
        planSource: r.planSource,
        unit: r.planUnit,
        quantity: r.quantity,
        interval: r.billingInterval,
        amount: r.currency === 'INR' ? charged(r) : null,
        nextPlanAmount: byId.get(r.accountId)?.suspended === false ? nextPlanAmount(r, now) : null,
        listAmount: r.listAmount,
        offerCode: r.offerCode,
        offerEndsAt: r.offerEndsAt,
        trialEndsAt: r.trialEndsAt,
        renewsAt: r.currentPeriodEnd,
        cancelAtPeriodEnd: r.cancelAtPeriodEnd,
        byHand: !r.gatewayName,
      }));
      const version = (index: number | null, items: typeof matched) => createHash('sha256')
        .update(JSON.stringify([req.auth!.userId, res.locals.operatorRole, status || '', q || '', index, items])).digest('hex');
      if (exportScope) {
        if (version(all ? null : page!, matched) !== reviewedVersion) return null;
        await db.operatorAuditEvent.create({ data: {
          operatorUserId: req.auth!.userId, action: 'SUBSCRIPTION_LIST_EXPORTED',
          detail: { status: status || 'all', scope: exportScope, rows: rows.length, searched: Boolean(q), ...(exportScope === 'page' && { page }) },
        } });
        return { rows: matched.map(({ id, updatedAt, name, code, planName, interval, apps, amount, nextPlanAmount, status, trialEndsAt, renewsAt, cancelAtPeriodEnd }) =>
          ({ id, updatedAt, name, code, planName, interval, apps, amount, nextPlanAmount, status, trialEndsAt, renewsAt, cancelAtPeriodEnd })) };
      }
      const subscriptions = all ? matched.slice(start, start + pageSize) : matched;
      const monthly = subscriptions.reduce((sum, sub) => sub.status === 'active'
        ? sum + monthlyPaise({ periodAmount: sub.amount, billingInterval: sub.interval }) : sum, 0);
      return {
        total, page: page ?? 0, pageSize, subscriptions, monthly, summary: await subscriptionSummary(now, db),
        checkedAt: now, exportReview: page != null && subscriptions.length ? {
          page: version(page, subscriptions), all: all ? version(null, matched) : undefined,
        } : undefined,
      };
    };
    // Keep the matched accounts, prices, displayed names and audit count in one snapshot.
    const result = await platformPrisma.$transaction(read, { isolationLevel: 'RepeatableRead' });
    if (!result) return res.status(409).json({ error: 'The list changed. Refresh and check it again.' });
    res.json(result);
  }),
);

/**
 * The four figures above the Subscriptions list (OPS-07), over every
 * subscription whatever the tab: what active customers bring in a month,
 * payments late and what they are worth, trials ending in the next seven
 * days, and older accounts still on the fail-open rule (every app, no plan).
 */
async function subscriptionSummary(now: Date, db: PlatformDb) {
  const week = new Date(now.getTime() + 7 * 86_400_000);
  const [active, late, trialsEnding, legacy] = await Promise.all([
    db.subscription.findMany({ where: { status: 'active' }, select: { periodAmount: true, listAmount: true, offerEndsAt: true, billingInterval: true } }),
    db.subscription.findMany({ where: { status: 'past_due' }, select: { periodAmount: true, listAmount: true, offerEndsAt: true, billingInterval: true } }),
    db.subscription.count({ where: { status: 'trialing', trialEndsAt: { gte: now, lte: week } } }),
    db.account.findMany({ where: { legacyUnrestrictedAt: { not: null }, suspendedAt: null }, select: { id: true } }),
  ]);
  const charged = (r: (typeof active)[number]) => currentPrice(r, now);
  const perMonth = (r: (typeof active)[number]) => monthlyPaise({ periodAmount: charged(r), billingInterval: r.billingInterval });
  const legacyWithPlan = legacy.length ? await db.subscription.count({ where: { accountId: { in: legacy.map((a) => a.id) } } }) : 0;
  return {
    mrr: active.reduce((n, r) => n + perMonth(r), 0),
    activeCount: active.length,
    activeNeedsPrice: active.filter(r => missingRegularPrice(r, now)).length,
    pastDue: late.length,
    pastDueNeedsPrice: late.filter(r => missingRegularPrice(r, now)).length,
    pastDueAtRisk: late.reduce((n, r) => n + (charged(r) ?? 0), 0),
    trialsEndingThisWeek: trialsEnding,
    legacyFailOpen: legacy.length - legacyWithPlan,
  };
}
