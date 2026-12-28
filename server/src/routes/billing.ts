import { renewalForCustomer } from '../billing/renewalWork.js';
import { reminderSettings, savePreferences } from '../billing/reminderPolicy.js';
import { seesAccountInvoices } from '../billing/invoiceAccess.js';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { APP_CATALOG } from '../constants/appCatalog.js';
import { PLAN_CATALOG } from '../constants/planCatalog.js';
import { getSubscription, appAccess, lapseReason } from '../services/subscriptions.js';
import { applyGatewayEvent, recordRejected } from '../billing/events.js';
import { standingNotice } from '../billing/standing.js';
import { tellPaymentFailed } from '../billing/paymentFailed.js';
import { activeGateway, isCode, manualPayTo, webhookGateway } from '../billing/providers.js';
import { rawText } from '../billing/webhookKit.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { clientIp, recordAuthEvent } from '../services/auth.js';
import { acrossCompanies, outsideTenant } from '../utils/tenantScope.js';
import { openTicket, ticketCode, TicketError } from '../services/support/tickets.js';
import { publishedBook } from '../services/pricing/books.js';
import { taxSetting } from '../services/pricing/settings.js';
import { publicPricing } from './pricing.js';
import { invoiceForAccount, invoicesForAccount } from '../billing/invoices.js';
import { addPurchaseOrder, listPurchaseOrders, listVendorDocuments, makeProforma, proformaForAccount, proformasForAccount, removePurchaseOrder, vendorDocumentFile } from '../billing/round67.js';
import { checkPayLink, onlinePayment, payLinkFor } from '../billing/payLinks.js';
import { PaymentsError } from '../billing/providers.js';
import { DealError } from '../services/pricing/deals.js';
import { addSeats, changesFor, eligibility, quoteSeats } from '../billing/selfServe.js';
import { addApp, appOptions, quoteApp } from '../billing/selfServeApps.js';
import { applyGrant, askForGrant, recordGrant, type PlanGrant } from '../services/ops/grants.js';

export const billingRouter = Router();
/** CLOR operators acting on an account from outside it. See app.ts for where it is mounted. */
export const billingOperatorRouter = Router();
/* A CLOR operator acts on a customer's account, not inside one of its companies (A-35). */
/* On its own paths only. Mounted bare, this ran for every later request under
   /api and switched the fail-closed company scope off for all of them. */
billingOperatorRouter.use('/billing/accounts', acrossCompanies('billing operator: a customer account, across its companies'));

/**
 * The payment gateway's webhook (A-16).
 *
 * The comment here said "mounted PUBLIC and BEFORE auth", but it was mounted
 * on billingRouter after routers that put requireAuth on everything under
 * /api, so a gateway's call got 401 and never arrived. It is now its own
 * handler, mounted in app.ts on its exact path ahead of every router and of
 * the global JSON parser, with the raw body — what a signature is computed
 * over. Under the manual gateway it still does nothing (202 ignored); a real
 * gateway adapter verifies the signature in verifyWebhook.
 */
const rawBody = (req: Request) => (Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})));

export async function billingWebhook(req: Request, res: Response) {
  const raw = rawBody(req);
  const ev = (await activeGateway()).verifyWebhook(raw, req.headers as Record<string, unknown>);
  if (!ev) return res.status(202).json({ ignored: true });
  const r = await applyGatewayEvent(ev);
  res.json({ applied: r.applied });
}

/**
 * One provider's webhook: POST /api/billing/webhook/cashfree or /razorpay,
 * the address the operator console shows with a Copy button. The signature is
 * checked over the exact bytes received, with that provider's saved secret.
 * A refused event is kept (with why) for the Payments log and answered 400,
 * so it shows as failed in the provider's dashboard too. A replay is answered
 * 200 and changes nothing. An event kept but not applied is answered 200: it
 * waits in the Payments log for Retry, and the provider need not resend it.
 */
export async function providerWebhook(req: Request, res: Response) {
  const code = String(req.params.provider || '');
  if (!isCode(code) || code === 'manual') return res.status(404).json({ error: 'No such payment provider.' });
  const raw = rawBody(req);
  const found = await webhookGateway(code);
  if ('reason' in found) {
    await recordRejected(code, found.reason, rawText(raw));
    return res.status(400).json({ error: found.reason });
  }
  const check = found.gateway.checkWebhook
    ? found.gateway.checkWebhook(raw, req.headers as Record<string, unknown>)
    : ((ev) => (ev ? { ok: true as const, event: ev } : { ok: false as const, reason: 'The signature did not match.' }))(found.gateway.verifyWebhook(raw, req.headers as Record<string, unknown>));
  if (!check.ok) {
    await recordRejected(code, check.reason, rawText(raw));
    return res.status(400).json({ error: check.reason });
  }
  const r = await applyGatewayEvent(check.event);
  /* Told after the event is kept. A mail problem never makes the provider send the event again. */
  if (!r.duplicate) await tellPaymentFailed(check.event).catch((e) => console.error('[billing] failed-payment email:', e instanceof Error ? e.message : e));
  res.json({ received: true, duplicate: Boolean(r.duplicate) });
}

const setSchema = z.object({
  apps: z
    .array(
      z.object({
        appCode: z.string(),
        tier: z.string().nullish(),
        seats: z.number().int().positive().nullish(),
        priceModel: z.enum(['free', 'per_seat', 'per_app', 'flat']).nullish(),
        unitAmount: z.number().int().nonnegative().nullish(),
      }),
    )
    .min(1),
  status: z.enum(['trialing', 'active', 'past_due', 'paused', 'cancelled']).optional(),
  reason: z.string().trim().max(500).optional(),
  billingInterval: z.enum(['month', 'year']).nullish(),
  trialDays: z.number().int().positive().nullish(),
});

/**
 * Set/replace an account's subscription by hand: free grants and offline/
 * invoice deals. CLOR operators only (CLOR_OPERATOR_USER_IDS) — the
 * subscription decides which apps every company in the account may open and
 * switches them on, so a customer's own owner or admin must never reach it.
 * The operator is not a member of the account they act on, so the account is
 * named in the path and this router is mounted ahead of every router that
 * demands tenant headers (app.ts). The gateway path (webhook ->
 * applyGatewayEvent) is the only other writer.
 */
billingOperatorRouter.post('/billing/accounts/:accountId/subscription', requireAuth, requireOperator, requireOperatorRole('BILLING'), requireOperatorStepUp, async (req, res) => {
  const accountId = String(req.params.accountId || '');
  const account = await platformPrisma.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!account) return res.status(404).json({ error: 'No such account' });
  const parsed = setSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Some of the subscription details are not right. Check them and try again.', details: parsed.error.flatten() });
  const grant: PlanGrant = { route: 'plan', body: parsed.data };
  /*
   * Apps given away for good, or for less than the customer pays now, over
   * the limit deals use: a second person approves it first (services/ops/grants.ts).
   */
  const asked = await askForGrant(req, accountId, grant, parsed.data.reason);
  if (asked) return res.status(asked.status).json(asked.body);
  try {
    const r = await applyGrant(accountId, grant);
    /*
     * A-17: what CLOR changed on a customer's account, by whom, from what to
     * what — recorded against the customer's account, where their own security
     * activity is listed, and on CLOR's own operator record (Audit log).
     */
    await recordGrant(req, accountId, grant, r);
    res.json({ subscription: r.after });
  } catch (e) {
    if (e instanceof DealError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

// Everything else is tenant-scoped.
billingRouter.use(requireAuth, requireTenantContext);

/** The catalog: which apps can be bought, the accounting plans, and the published price list (services/pricing/). */
billingRouter.get('/billing/catalog', async (_req, res) => {
  const [book, gst, gateway] = await Promise.all([publishedBook(), taxSetting(), activeGateway()]);
  /* With manual payments active, how to pay: CLOR's UPI ID, a QR and the bank account. */
  const payTo = gateway.name === 'manual' ? await manualPayTo(gateway) : null;
  res.json({ apps: APP_CATALOG, accountingPlans: PLAN_CATALOG, gateway: gateway.name, payTo, pricing: book ? publicPricing(book, gst) : null });
});

/** This account's subscription + the apps it may currently open. */
billingRouter.get('/billing/subscription', async (req, res) => {
  const accountId = req.tenant!.accountId;
  const [sub, access] = await Promise.all([getSubscription(accountId), appAccess(accountId)]);
  /*
   * Everybody's shell needs which apps the account has and its standing. The
   * plan itself — line items, amounts, the payment gateway's customer and
   * subscription ids — is for whoever looks after the account (A-22), and the
   * gateway ids are for nobody's browser.
   */
  const mayViewPlan = !(await authorize(req, 'SETTINGS', PermissionAction.VIEW, 'Company Profile'));
  const plan = mayViewPlan && sub ? (({ gatewayCustomerId: _c, gatewaySubscriptionId: _s, ...rest }) => rest)(sub) : null;
  /* `reason`: why the apps are read-only when they are (a trial that ended), in the sentence the shell shows. */
  /* Who may ask for a change (anyone who may change settings) and who may stop the plan (the account owner). */
  const [mayChange, owner] = mayViewPlan ? await Promise.all([mayPayInvoices(req), isOwner(accountId, req.auth!.userId)]) : [false, false];
  /* `notice`: the trial's last days, or an unpaid renewal, for the people who can do something about it. */
  const { grace, ...standing } = access;
  const notice = mayChange ? standingNotice(sub, grace) : null;
  res.json({ subscription: plan, ...standing, subscribedApps: access.entitledApps, reason: access.inGoodStanding ? null : lapseReason(sub), notice, mayChangePlan: mayChange, planChangeReceipts: true, mayStopPlan: owner });
});

/**
 * A customer cannot set their own subscription — read it above, buy through the
 * gateway, or ask CLOR. Answered explicitly so the old route does not fall
 * through to whatever is mounted next.
 */
billingRouter.post('/billing/subscription', (_req, res) => {
  res.status(403).json({ error: 'Only CLOR can change a subscription by hand.', code: 'OPERATOR_ONLY' });
});

/**
 * This account's invoices from CLOR (roadmap item 8): issued, paid and
 * cancelled, never a draft. An unpaid one carries how to pay it: a UPI QR
 * with the amount and invoice number, and CLOR's bank account. For whoever
 * may see the plan.
 */
/** Paying makes a payment link, so it needs the right to change the account's settings, not only to see them. */
const mayPayInvoices = async (req: Parameters<typeof authorize>[0]) => !(await authorize(req, 'SETTINGS', PermissionAction.EDIT, 'Company Profile'));

billingRouter.get('/billing/renewal', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Ask the account owner or billing administrator to check the next bill.' });
  const accountId = req.tenant!.accountId;
  const mayEdit = await mayPayInvoices(req) && await isOwner(accountId, req.auth!.userId);
  const renewal = await outsideTenant('billing: own renewal', () => renewalForCustomer(accountId));
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ ...renewal, mayEdit });
});

billingRouter.put('/billing/renewal/reminders', async (req, res) => {
  const accountId = req.tenant!.accountId;
  if (!(await seesAccountInvoices(req)) || !(await mayPayInvoices(req)) || !(await isOwner(accountId, req.auth!.userId)))
    return res.status(403).json({ error: 'Only the account owner can change reminder delivery.' });
  const parsed = reminderSettings.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a start and a later end between 9 am and 7 pm India time.' });
  const saved = await outsideTenant('billing: save own reminder choices', () => savePreferences(accountId, req.auth!.userId, parsed.data));
  if (!saved) return res.status(409).json({ error: 'Someone changed the reminder settings. Reload before saving.' });
  res.json({ preferences: saved });
});

billingRouter.get('/billing/invoices', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Only the people who look after this account see its invoices.' });
  const after = req.query.after;
  if (after !== undefined && (typeof after !== 'string' || !after)) return res.status(400).json({ error: 'Reload the invoice list.' });
  const [page, online, mayPay] = await Promise.all([invoicesForAccount(req.tenant!.accountId, after), onlinePayment(), mayPayInvoices(req)]);
  if (!page) return res.status(400).json({ error: 'Reload the invoice list.' });
  res.json({ ...page, payOnline: online.available && mayPay });
});

billingRouter.get('/billing/invoices/:id', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Only the people who look after this account see its invoices.' });
  try {
    const [inv, online, mayPay] = await Promise.all([invoiceForAccount(req.tenant!.accountId, String(req.params.id)), onlinePayment(), mayPayInvoices(req)]);
    res.json({ ...inv, payOnline: online.available && mayPay && inv.status === 'ISSUED' && !inv.checkingPayment });
  } catch (e) {
    if (e instanceof PaymentsError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

/**
 * Pay online: the active gateway's page for exactly this invoice's total
 * (billing/payLinks.ts). Answers the address to send the customer to; the
 * provider sends them back to `returnTo` when it is CLOR's own page.
 */
billingRouter.post('/billing/invoices/:id/pay', async (req, res) => {
  if (!(await seesAccountInvoices(req)) || !(await mayPayInvoices(req)))
    return res.status(403).json({ error: 'Ask an account owner or billing administrator with permission to pay this invoice.' });
  try {
    res.json(await payLinkFor(req.tenant!.accountId, String(req.params.id), { returnTo: req.body?.returnTo, userId: req.auth?.userId ?? null }));
  } catch (e) {
    if (e instanceof PaymentsError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

/** Back from the payment page: whether the invoice is paid now (asks the provider, so it does not wait for the webhook). */
billingRouter.post('/billing/invoices/:id/pay/check', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Only the people who look after this account see its invoices.' });
  try {
    res.json(await checkPayLink(req.tenant!.accountId, String(req.params.id)));
  } catch (e) {
    if (e instanceof PaymentsError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

/*
 * Changing the plan from Workspace (platform audit, 11 Nov 2026: "no way for a
 * customer to upgrade, add an app or cancel"). Prices are set by CLOR staff
 * (routes/opsDeals.ts), so a change of apps or seats is a request: it opens a
 * Plan-or-billing ticket that sales answers with the new price, and nothing
 * is charged until the customer agrees. Stopping is the customer's own: the
 * account owner turns renewal off, the plan runs to the end of the period it
 * is paid for, and they can turn it back on until then.
 */
const CHANGE = {
  UPGRADE_PEOPLE: 'Move from Attendance to People',
  ADD_APP: 'Add an app',
  REMOVE_APP: 'Remove an app',
  SEATS: 'Change the number of users or employees',
  OTHER: 'Another change to the plan',
} as const;
const changeSchema = z.object({
  submissionId: z.uuid().optional(),
  kind: z.enum(Object.keys(CHANGE) as [keyof typeof CHANGE, ...(keyof typeof CHANGE)[]]),
  app: z.string().trim().max(40).optional().nullable(),
  note: z.string().trim().max(2000).optional().nullable(),
});

const mayChangePlan = mayPayInvoices;
const isOwner = (accountId: string, userId: string) =>
  outsideTenant('billing: is the account owner', () => platformPrisma.accountMembership.count({ where: { accountId, userId, role: 'OWNER', status: 'ACTIVE' } })).then((n) => n > 0);
const appName = (code: string | null | undefined) => APP_CATALOG.find((a) => a.code === code)?.name || code || '';

billingRouter.post('/billing/plan-change', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: 'Only the people who may change this account’s settings ask for a plan change.' });
  const parsed = changeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Say what to change.' });
  const { kind, note } = parsed.data;
  const accountId = req.tenant!.accountId;
  const access = await appAccess(accountId);
  const app = kind === 'UPGRADE_PEOPLE' ? 'people' : parsed.data.app || null;
  if ((kind === 'ADD_APP' || kind === 'REMOVE_APP') && !APP_CATALOG.some((a) => a.code === app)) return res.status(400).json({ error: 'Choose the app.' });
  if (kind === 'UPGRADE_PEOPLE' && access.ownedApps.includes('people')) return res.status(409).json({ error: 'People is already on this plan.' });
  if (kind === 'ADD_APP' && access.ownedApps.includes(app!)) return res.status(409).json({ error: `${appName(app)} is already on this plan.` });
  if (kind === 'REMOVE_APP' && !access.ownedApps.includes(app!)) return res.status(409).json({ error: `${appName(app)} is not on this plan.` });
  const what = kind === 'ADD_APP' || kind === 'REMOVE_APP' ? `${CHANGE[kind]}: ${appName(app)}` : CHANGE[kind];
  const body = [
    `Plan change asked from the Admin center: ${what}.`,
    `Apps now: ${access.ownedApps.map(appName).join(', ') || 'none'}.`,
    kind === 'UPGRADE_PEOPLE' ? 'People includes everything in Attendance; the Attendance line comes off the bill when People is on.' : '',
    note ? `\nFrom the customer:\n${note}` : '',
  ].filter(Boolean).join('\n');
  try {
    const t = await openTicket({ accountId, orgId: req.tenant?.orgId ?? null, userId: req.auth!.userId, subject: `Plan change: ${what}`, body, category: 'BILLING', app, urgent: false, requestId: null, submissionId: parsed.data.submissionId });
    res.status(t.replayed ? 200 : 201).json({
      ticket: { id: t.id, code: ticketCode(t.number), subject: t.subject },
      ...(t.replayed && { replayed: true }),
    });
  } catch (e) {
    if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

/*
 * Seats the customer adds themselves (billing/selfServe.ts): on at once, a
 * prorated invoice due in the days to pay. Whoever may pay the account's
 * invoices may add them. Off until CLOR staff switch it on.
 */
const seatsFail = (res: Response, e: unknown) => {
  if (e instanceof PaymentsError) return res.status(e.status).json({ error: e.message, problems: e.problems });
  throw e;
};

billingRouter.get('/billing/seats', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: 'Only the people who may change this account’s settings add seats.' });
  const accountId = req.tenant!.accountId;
  const [e, changes] = await Promise.all([eligibility(accountId), changesFor(accountId, 5)]);
  const sub = e.ok ? e.sub : null;
  res.json({
    open: e.settings.on,
    eligible: e.ok,
    reason: e.ok ? null : e.refusal.reason,
    code: e.ok ? null : e.refusal.code,
    invoiceId: e.ok ? null : (e.refusal.invoiceId ?? null),
    unit: sub?.planUnit ?? null,
    quantity: sub?.quantity ?? null,
    maxPerChange: e.settings.maxPerChange,
    payDays: e.settings.payDays,
    changes,
  });
});

billingRouter.get('/billing/seats/quote', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: 'Only the people who may change this account’s settings add seats.' });
  try {
    const { line: _l, deltaList: _d, deltaPeriod: _p, ...q } = await quoteSeats(req.tenant!.accountId, Number(req.query.add));
    res.json({ quote: q });
  } catch (e) {
    seatsFail(res, e);
  }
});

const seatsSchema = z.object({ add: z.number().int().min(1).max(10000), total: z.number().int().min(0).optional().nullable() });

billingRouter.post('/billing/seats', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: 'Only the people who may change this account’s settings add seats.' });
  const p = seatsSchema.safeParse(req.body ?? {});
  if (!p.success) return res.status(400).json({ error: 'Say how many to add.' });
  try {
    const r = await addSeats(req.tenant!.accountId, p.data.add, req.auth!.userId, p.data.total ?? null);
    res.status(201).json({
      change: { id: r.change.id, status: r.change.status, added: r.change.added, toQuantity: r.change.toQuantity, dueAt: r.change.dueAt },
      invoice: r.invoice ? { id: r.invoice.id, number: r.invoice.number, total: r.invoice.total, dueDate: r.invoice.dueDate } : null,
    });
  } catch (e) {
    seatsFail(res, e);
  }
});

/*
 * Apps the customer adds themselves (billing/selfServeApps.ts): the same rules
 * and the same switch as seats. Priced from the app's own price book plan.
 */
const appsDenied = 'Only the people who may change this account’s settings add apps.';

billingRouter.get('/billing/apps', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: appsDenied });
  const { eligibility: e, options, addOns } = await appOptions(req.tenant!.accountId);
  res.json({
    open: e.settings.on,
    eligible: e.ok,
    reason: e.ok ? null : e.refusal.reason,
    code: e.ok ? null : e.refusal.code,
    invoiceId: e.ok ? null : (e.refusal.invoiceId ?? null),
    period: e.ok ? (e.sub.billingInterval === 'year' ? 'year' : 'month') : null,
    payDays: e.settings.payDays,
    options,
    addOns,
  });
});

billingRouter.get('/billing/apps/quote', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: appsDenied });
  try {
    const { line: _l, ...q } = await quoteApp(req.tenant!.accountId, String(req.query.plan || ''), Number(req.query.quantity));
    res.json({ quote: q });
  } catch (e) {
    seatsFail(res, e);
  }
});

const appSchema = z.object({ plan: z.string().min(1).max(64), quantity: z.number().int().min(1).max(100000), total: z.number().int().min(0).optional().nullable() });

billingRouter.post('/billing/apps', async (req, res) => {
  if (!(await mayChangePlan(req))) return res.status(403).json({ error: appsDenied });
  const p = appSchema.safeParse(req.body ?? {});
  if (!p.success) return res.status(400).json({ error: 'Choose a plan and say how many.' });
  try {
    const r = await addApp(req.tenant!.accountId, p.data.plan, p.data.quantity, req.auth!.userId, p.data.total ?? null);
    res.status(201).json({
      change: { id: r.change.id, status: r.change.status, appCode: r.change.appCode, dueAt: r.change.dueAt },
      invoice: r.invoice ? { id: r.invoice.id, number: r.invoice.number, total: r.invoice.total, dueDate: r.invoice.dueDate } : null,
    });
  } catch (e) {
    seatsFail(res, e);
  }
});

// Older clients have no review time. Every write still compares the snapshot
// we just read, so only one request can change it and notify Support.
async function setRenewalChoice(sub: NonNullable<Awaited<ReturnType<typeof getSubscription>>>, stop: boolean, reviewedAt: unknown) {
  if (reviewedAt !== undefined && reviewedAt !== sub.updatedAt.toISOString()) return false;
  const result = await outsideTenant('billing: change renewal choice', () => platformPrisma.subscription.updateMany({
    where: { id: sub.id, accountId: sub.accountId, updatedAt: sub.updatedAt, status: sub.status, cancelAtPeriodEnd: !stop },
    data: { cancelAtPeriodEnd: stop, updatedAt: new Date(Math.max(Date.now(), +sub.updatedAt + 1)) },
  }));
  return result.count === 1;
}
const planChanged = 'The plan changed. Check the current renewal status and dates before deciding again.';

/** Stop renewing: the account owner only. The plan runs to the end of what is paid; nothing is taken away early. */
billingRouter.post('/billing/cancel', async (req, res) => {
  const accountId = req.tenant!.accountId;
  if (!(await isOwner(accountId, req.auth!.userId))) return res.status(403).json({ error: 'Only the account owner can stop the plan.' });
  const reason = String(req.body?.reason ?? '').trim().slice(0, 2000);
  const sub = await getSubscription(accountId);
  if (!sub || !['active', 'trialing', 'past_due'].includes(sub.status)) return res.status(409).json({ error: 'There is no running plan to stop.' });
  if (sub.cancelAtPeriodEnd) return res.status(409).json({ error: 'The plan is already set to stop.' });
  const endsAt = sub.status === 'trialing' ? sub.trialEndsAt : sub.currentPeriodEnd;
  if (!(await setRenewalChoice(sub, true, req.body?.reviewedAt))) return res.status(409).json({ error: planChanged });
  const until = endsAt ? endsAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null;
  /* Sales hears it as a ticket, with the reason, so a person can follow up; a failure to open one never undoes the stop. */
  await openTicket({
    accountId, orgId: req.tenant?.orgId ?? null, userId: req.auth!.userId, category: 'BILLING', app: null, urgent: false, requestId: null,
    subject: 'Plan stopped: will not renew',
    body: `The account owner turned renewal off in Admin Centre. Check the latest plan before following up. This is not a request to cancel access immediately.${until ? ` The plan runs until ${until}.` : ''}${reason ? `\n\nWhy:\n${reason}` : ''}`,
  }).catch(() => undefined);
  res.json({ cancelAtPeriodEnd: true, endsAt });
});

/** Changed their mind before the end: renewal back on. */
billingRouter.post('/billing/resume', async (req, res) => {
  const accountId = req.tenant!.accountId;
  if (!(await isOwner(accountId, req.auth!.userId))) return res.status(403).json({ error: 'Only the account owner can turn renewal back on.' });
  const sub = await getSubscription(accountId);
  if (!sub?.cancelAtPeriodEnd) return res.status(409).json({ error: 'The plan is not set to stop.' });
  if (!['active', 'trialing', 'past_due'].includes(sub.status)) return res.status(409).json({ error: 'This plan has ended. Write to sales@clor.in to start again.' });
  if (!(await setRenewalChoice(sub, false, req.body?.reviewedAt))) return res.status(409).json({ error: planChanged });
  res.json({ cancelAtPeriodEnd: false });
});

/* ------------------------------------------------ round 67: purchase orders, proformas, vendor documents */

const billingRefused = (res: Response, e: unknown) => {
  if (!(e instanceof PaymentsError)) throw e;
  return res.status(e.status).json({ error: e.message, problems: e.problems });
};
const NOT_YOURS = 'Only the people who look after this account see its billing.';
const NOT_CHANGE = 'Only the people who may change this account’s settings do this.';

/** The customer's purchase orders: each number prints on the invoices whose period it covers. */
billingRouter.get('/billing/purchase-orders', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  res.json({ purchaseOrders: await listPurchaseOrders(req.tenant!.accountId), mayChange: await mayPayInvoices(req) });
});

billingRouter.post('/billing/purchase-orders', async (req, res) => {
  if (!(await mayPayInvoices(req))) return res.status(403).json({ error: NOT_CHANGE });
  try {
    res.status(201).json(await addPurchaseOrder(req.tenant!.accountId, req.body ?? {}, req.auth?.userId ?? null));
  } catch (e) {
    return billingRefused(res, e);
  }
});

billingRouter.delete('/billing/purchase-orders/:id', async (req, res) => {
  if (!(await mayPayInvoices(req))) return res.status(403).json({ error: NOT_CHANGE });
  try {
    await removePurchaseOrder(req.tenant!.accountId, String(req.params.id));
    res.status(204).end();
  } catch (e) {
    return billingRefused(res, e);
  }
});

/** Proformas: a quote with GST for the plan, valid 15 days, for a company's accounts team to pay against. */
billingRouter.get('/billing/proformas', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  res.json({ proformas: await proformasForAccount(req.tenant!.accountId) });
});

billingRouter.post('/billing/proformas', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  try {
    res.status(201).json(await makeProforma(req.tenant!.accountId, req.auth?.userId ?? null));
  } catch (e) {
    return billingRefused(res, e);
  }
});

billingRouter.get('/billing/proformas/:id', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  try {
    res.json(await proformaForAccount(req.tenant!.accountId, String(req.params.id)));
  } catch (e) {
    return billingRefused(res, e);
  }
});

/** CLOR's own papers for a customer's procurement: GST certificate, PAN, incorporation and the like. */
billingRouter.get('/billing/vendor-documents', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  res.json({ documents: await listVendorDocuments() });
});

billingRouter.get('/billing/vendor-documents/:id/file', async (req, res) => {
  if (!(await seesAccountInvoices(req))) return res.status(403).json({ error: NOT_YOURS });
  try {
    const d = await vendorDocumentFile(String(req.params.id));
    /* As a data URL in JSON: the browser saves it through a link, with the session's own headers on the request. */
    res.json({ fileName: d.fileName, contentType: d.contentType, dataUrl: `data:${d.contentType};base64,${Buffer.from(d.content).toString('base64')}` });
  } catch (e) {
    return billingRefused(res, e);
  }
});
