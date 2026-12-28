import { replyConfig } from '../services/aiWorkspace/whatsappReply.js';
import { whatsappConfig } from '../services/aiWorkspace/communications.js';
import { activityToday } from '../services/aiWorkspace/support.js';
import { insightRecords } from '../services/ops/insightRecords.js';
import { currentPrice, monthlyPaise } from '../services/ops/recurringRevenue.js';
import { istDate } from '../utils/istDate.js';
import { collectedInvoiceRows, missingRegularPrice } from '../billing/invoices.js';
import { graceFor } from '../billing/standing.js';
import { inGoodStanding } from '../services/subscriptions.js';
import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { allSwitches, setSwitch, SWITCH_NAMES, type SwitchName } from '../services/platformSwitches.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { audit } from './ops.js';

/**
 * Insights and platform switches on the operator console (OPS_PORTAL_GAPS #4, #5).
 *
 * Insights: how the business is doing, from what is stored — recurring
 * revenue from the subscriptions staff priced, customers by state and by app,
 * and twelve months of sign-ups, money collected and cancellations. Every
 * operator may read it.
 *
 * Switches: pause new trials or demo requests from clor.in. The owner only,
 * with a fresh authenticator code, audited.
 */
export const opsInsightsRouter = Router();
opsInsightsRouter.use('/ops/insights', requireAuth, requireOperator);
opsInsightsRouter.use('/ops/switches', requireAuth, requireOperator);

opsInsightsRouter.get('/ops/insights/ai-workspace', async (_req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await activityToday());
});

const MONTHS = 12;
const monthKey = (d: Date) => istDate(d).slice(0, 7);
export { monthlyPaise };

/** Calendar months in India, oldest first. */
export function lastMonths(now = new Date(), n = MONTHS) {
  const [year, month] = monthKey(now).split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(year, month - n + i, 1)).toISOString().slice(0, 7));
}

opsInsightsRouter.get('/ops/insights', (req, res) =>
  outsideTenant('ops: insights', async () => {
    res.setHeader('Cache-Control', 'private, no-store');
    const query = z.object({ records: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      offset: z.coerce.number().int().nonnegative().safe().default(0) }).strict().safeParse(req.query);
    if (!query.success || (query.data.offset && !query.data.records)) return res.status(400).json({ error: 'Choose a total from Insights.' });
    const records = insightRecords();
    const now = new Date();
    const months = lastMonths(now);
    const since = new Date(`${months[0]}-01T00:00:00+05:30`);
    const [subs, accounts, paid, cancelled] = await Promise.all([
      platformPrisma.subscription.findMany({ select: { id: true, accountId: true, status: true, periodAmount: true, listAmount: true, offerEndsAt: true, billingInterval: true, planName: true, trialEndsAt: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, items: { select: { appCode: true } } } }),
      platformPrisma.account.findMany({ where: { createdAt: { gte: since, lte: now } }, select: { id: true, createdAt: true } }),
      collectedInvoiceRows(since, new Date(+now + 1)),
      platformPrisma.operatorAuditEvent.findMany({ where: { action: 'SUBSCRIPTION_CANCELLED', at: { gte: since, lte: now } }, select: { id: true, targetAccountId: true, at: true } }),
    ]);

    const byState: Record<string, number> = { trialing: 0, active: 0, past_due: 0, paused: 0, cancelled: 0 };
    const byApp: Record<string, { customers: number; mrr: number; needsPrice: number }> = Object.create(null);
    const byPlan: Record<string, { customers: number; mrr: number }> = Object.create(null);
    /* A paid period that ended with nothing owed on a renewal is not revenue, whatever the stored status says. */
    const grace = await graceFor(subs, now);
    let mrr = 0;
    let paying = 0;
    let needsPrice = 0;
    let trialsEndingSoon = 0;
    for (const s of subs) {
      byState[s.status] = (byState[s.status] || 0) + 1;
      if (s.status === 'trialing' && s.trialEndsAt && s.trialEndsAt.getTime() - now.getTime() <= 7 * 86_400_000 && s.trialEndsAt >= now) trialsEndingSoon += 1;
      const live = s.status === 'active' && (inGoodStanding(s) || grace.has(s.accountId));
      const m = live ? monthlyPaise({ periodAmount: currentPrice(s, now), billingInterval: s.billingInterval }) : 0;
      const plan = s.planName || 'Priced by hand';
      // Keep a missing rate distinct from a confirmed zero even when both add nothing to totals.
      const pending = (s.status === 'active' || s.status === 'past_due') && missingRegularPrice(s, now);
      const subscription = { id: s.id, accountId: s.accountId, status: s.status, plan,
        amount: pending ? null : m, ...(pending ? { needsPrice: true } : {}) };
      if (pending) {
        needsPrice += 1;
        records.add('prices', { ...subscription, at: s.offerEndsAt! });
      }
      records.add('state.' + s.status, subscription);
      if (m) {
        mrr += m;
        paying += 1;
        records.add('paying', subscription);
        records.add('plan.' + plan, subscription);
        byPlan[plan] = { customers: (byPlan[plan]?.customers || 0) + 1, mrr: (byPlan[plan]?.mrr || 0) + m };
      }
      if (!live && s.status !== 'trialing') continue;
      /* A subscription's money is shared evenly across its apps: there is no price per app on a bundle. */
      const apps = [...new Set(s.items.map((i) => i.appCode))].sort();
      if (!apps.length && m) apps.push('unassigned');
      // Give leftover paise to the first apps in a stable order so the breakdown reconciles.
      for (const [index, app] of apps.entries()) {
        const share = Math.floor(m / apps.length) + (index < m % apps.length ? 1 : 0);
        records.add('app.' + app, { ...subscription, amount: pending ? null : share });
        byApp[app] = { customers: (byApp[app]?.customers || 0) + 1, mrr: (byApp[app]?.mrr || 0) + share,
          needsPrice: (byApp[app]?.needsPrice || 0) + Number(pending) };
      }
    }

    const series = months.map((month) => ({ month, signups: 0, collected: 0, cancellations: 0 }));
    const at = new Map(series.map((r) => [r.month, r]));
    for (const a of accounts) {
      const r = at.get(monthKey(a.createdAt));
      if (r) {
        r.signups += 1;
        records.add('signups.' + r.month, { id: a.id, accountId: a.id, at: a.createdAt });
      }
    }
    for (const p of paid) {
      const r = p.paidAt && at.get(monthKey(p.paidAt));
      if (r) {
        const amount = p.paidAmount ?? p.total;
        r.collected += amount;
        records.add('collected.' + r.month, { id: p.id, accountId: p.accountId, invoice: p.number, at: p.paidAt, amount });
      }
    }
    for (const c of cancelled) {
      const r = at.get(monthKey(c.at));
      if (r) {
        r.cancellations += 1;
        records.add('cancellations.' + r.month, { id: c.id, accountId: c.targetAccountId, at: c.at });
      }
    }

    const checks = records.versions(months);
    if (query.data.records) {
      const detail = await records.page(checks, query.data.records, query.data.offset);
      if (!detail) return res.status(409).json({ error: 'The records behind this total changed. Refresh Insights before continuing.' });
      return res.json(detail);
    }
    res.json({
      checks,
      currency: 'INR',
      mrr,
      arr: mrr * 12,
      paying,
      averagePerCustomer: paying ? Math.round(mrr / paying) : 0,
      trialsEndingSoon,
      needsPrice,
      byState,
      byApp: Object.entries(byApp).map(([app, v]) => ({ app, ...v })).sort((a, b) => b.customers - a.customers),
      byPlan: Object.entries(byPlan).map(([plan, v]) => ({ plan, ...v })).sort((a, b) => b.mrr - a.mrr),
      months: series,
      asOf: now.toISOString(),
    });
  }),
);

opsInsightsRouter.get('/ops/switches', async (_req, res) => {
  res.json({ switches: await allSwitches() });
});

const switchBody = z.object({
  open: z.boolean(),
  message: z.string().trim().max(300, 'Keep the message under 300 characters.').nullable().optional(),
});

opsInsightsRouter.put('/ops/switches/:name', requireOperatorRole(), requireOperatorStepUp, async (req, res) => {
  const name = String(req.params.name) as SwitchName;
  if (!SWITCH_NAMES.includes(name)) return res.status(404).json({ error: 'No such switch.' });
  const parsed = switchBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the fields.', code: 'INVALID' });
  if (name === 'opsWhatsApp' && parsed.data.open && !whatsappConfig()) {
    return res.status(409).json({ error: 'Configure the WhatsApp number ID, app secret and verification token first.' });
  }
  if (name === 'opsWhatsAppReplies' && parsed.data.open && !replyConfig()) {
    return res.status(409).json({ error: 'Configure the WhatsApp inbox, access token and Graph version first.' });
  }
  await setSwitch(name, parsed.data.open, parsed.data.message ?? null, req.auth!.userId);
  await outsideTenant('ops: audit a switch', () => audit(req, parsed.data.open ? 'SWITCH_OPENED' : 'SWITCH_PAUSED', {}, { switch: name, message: parsed.data.message || null }));
  res.json({ switches: await allSwitches() });
});
