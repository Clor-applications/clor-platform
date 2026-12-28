import { nextPlanAmount, estimateFields } from '../services/ops/planEstimate.js';
import { trialContacts } from '../services/ops/trialContacts.js';
import { demoPricingStatus } from '../services/ops/demoPricing.js';
import { homeStaffChecks } from '../services/ops/staffChecks.js';
import { switchState } from '../services/platformSwitches.js';
import { workFilters, workQueue } from '../services/ops/workQueue.js';
import { accountHealth, healthCounts, healthRank } from '../services/opsAccountHealth.js';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import bcrypt from 'bcrypt';

import { requireAuth } from '../middleware/auth.js';
import { OPERATOR_ROLES, operatorUserIds, requireOperator, requireOperatorRole, requireOperatorToEnrol } from '../middleware/operator.js';
import { codeLimiter } from '../middleware/rateLimit.js';
import { decryptSecret, encryptSecret } from '../services/mailer.js';
import { newSecret, otpauthUri, recoveryCodes, verifyCode } from '../services/totp.js';
import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { canReviewTrialQuote, trialQuotes } from '../services/ops/trialQuotes.js';
import { accountsByPhone } from '../services/ops/phoneSearch.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { clientIp, recordAuthEvent } from '../services/auth.js';
import { issueOperatorStepUp, requireOperatorStepUp } from '../services/stepUp.js';
import { getSubscription, inGoodStanding, syncAccountEntitlement } from '../services/subscriptions.js';
import { graceFor } from '../billing/standing.js';
import { useSecondFactor } from './security.js';
import { ensureLiveLineIndex, liveLineHealth } from '../services/payroll/liveLineIndex.js';
import { sendTemplate } from '../services/mailer.js';
import { consoleGrantUrl } from '../services/consoleGrant.js';
import { operatorActionLabel } from '../constants/operatorActions.js';
import { noteDenials } from '../services/ops/denials.js';
import { approvalReview, KIND_WORDS } from '../services/ops/approvals.js';
import { ticketCode } from '../services/support/tickets.js';
import { describe as paymentEventWords } from '../billing/events.js';
import { istDate } from '../utils/istDate.js';
import { collectedInvoiceRows } from '../billing/invoices.js';

/**
 * The Clor operator console (W-8.2): Clor's own staff, looking across every
 * customer account from outside them.
 *
 * Who: operators only (middleware/operator.ts) — bootstrap super admins named
 * in CLOR_OPERATOR_USER_IDS, others added here by a super admin — and only
 * with an authenticator app. Every change needs a fresh authenticator code
 * (step-up) and is written to OperatorAuditEvent, append-only, and to the
 * customer's own security log, where they can see what Clor did.
 *
 * What: account metadata only — names, owners, companies, apps, plan, sign-in
 * dates. Never a customer's invoices, employees or payroll; an operator who
 * needs those asks the customer.
 *
 * Mounted ahead of every router that demands tenant headers (app.ts): an
 * operator is not a member of the accounts they look at.
 */
export const opsRouter = Router();

/*
 * Every refusal (402, or 403) on its way out is noted for the Entitlement
 * denials page (services/ops/denials.ts). Path-less on purpose: this router is
 * mounted at /api ahead of every tenant router (app.ts), so each request that
 * reaches them passes here first. It only wraps res.json; it never answers.
 */
opsRouter.use(noteDenials);

/*
 * Setting up the authenticator, from the console itself.
 *
 * Every other /ops route refuses an operator who has none, so these two sit
 * ahead of that gate. They are still operators only: a customer who finds
 * this address gets the same refusal as anywhere else in the console. Same
 * shape as the in-app set-up (routes/security.ts) — the secret is in force
 * only once a code from it has been typed back — without a company, because
 * an operator need not belong to one.
 */
const enrolling = (req: Request) =>
  platformPrisma.user.findUnique({ where: { id: req.auth!.userId }, select: { id: true, email: true, totpSecretEnc: true, passwordHash: true } });

/* #12: the operator's password first, so a stolen access token cannot enrol the thief's authenticator and then pass every step-up. */
opsRouter.post('/ops/two-factor/setup', requireAuth, ...codeLimiter, requireOperatorToEnrol, async (req, res) => {
  const u = (await enrolling(req))!;
  if (!(await bcrypt.compare(String(req.body?.password || ''), u.passwordHash))) {
    await platformPrisma.operatorAuditEvent.create({ data: { operatorUserId: u.id, action: 'TWO_FACTOR_SETUP_REFUSED', ip: clientIp(req) ?? null } });
    return res.status(400).json({ error: 'Your password is not correct.', code: 'BAD_PASSWORD' });
  }
  const secret = newSecret();
  await platformPrisma.user.update({ where: { id: u.id }, data: { totpSecretEnc: encryptSecret(secret), totpLastStep: null } });
  res.json({ secret, uri: otpauthUri(secret, u.email) });
});

opsRouter.post('/ops/two-factor/enable', requireAuth, ...codeLimiter, requireOperatorToEnrol, async (req, res) => {
  const u = (await enrolling(req))!;
  if (!u.totpSecretEnc) return res.status(400).json({ error: 'Start the set-up first.' });
  const step = verifyCode(decryptSecret(u.totpSecretEnc), String(req.body?.code || ''), null);
  if (step == null) return res.status(400).json({ error: 'That code is not right. Check the time on your phone and try the newest code.', code: 'BAD_CODE' });
  const { codes, hashes } = recoveryCodes();
  await platformPrisma.user.update({ where: { id: u.id }, data: { totpEnabledAt: new Date(), totpLastStep: step, totpRecoveryJson: JSON.stringify(hashes) } });
  await platformPrisma.operatorAuditEvent.create({
    data: { operatorUserId: u.id, action: 'TWO_FACTOR_ENABLED', ip: clientIp(req) ?? null, userAgent: req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 300) : null },
  });
  res.json({ enabled: true, recoveryCodes: codes });
});

opsRouter.use('/ops', requireAuth, requireOperator);

const DAY = 86_400_000;

/** What an operator did, on the append-only record, and on the customer's own security log when it is about their account. */
export async function audit(req: Request, action: string, target: { accountId?: string | null; userId?: string | null }, detail?: unknown, opts: { customerLog?: boolean; tx?: PlatformDb } = {}) {
  await (opts.tx ?? platformPrisma).operatorAuditEvent.create({
    data: {
      operatorUserId: req.auth!.userId,
      action,
      targetAccountId: target.accountId ?? null,
      targetUserId: target.userId ?? null,
      detail: detail === undefined ? undefined : (detail as any),
      ip: clientIp(req) ?? null,
      userAgent: req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 300) : null,
    },
  });
  /* The customer sees, in their own security activity, that Clor acted on their account. */
  /* Support conversation is not a security event: tickets stay out of it (opts.customerLog false). */
  if (target.accountId && opts.customerLog !== false) {
    const event = {
      accountId: target.accountId,
      userId: req.auth!.userId,
      eventType: `OPERATOR_${action}`,
      ip: clientIp(req),
      userAgent: req.headers['user-agent'] as string | undefined,
      detail: detail === undefined ? undefined : JSON.stringify(detail).slice(0, 1000),
    };
    if (opts.tx) await opts.tx.authEvent.create({ data: { ...event, userAgent: event.userAgent?.slice(0, 300) } });
    else await recordAuthEvent(event);
  }
}

/**
 * Open the Engineering Console with this CLOR login (services/consoleGrant.ts).
 * `state` is the Console's own sign-in attempt; the answer is where to send
 * the browser, carrying a one-minute pass for that attempt. Any operator may
 * ask: who gets into the Console is the Console's decision, from its own
 * member list and its own authenticator. Each pass is on the operator log.
 */
opsRouter.get('/ops/console-grant', async (req, res) => {
  const state = String(req.query.state || '');
  if (!/^[0-9a-f]{32}$/.test(state)) return res.status(400).json({ error: 'Start again from the Console sign-in page.' });
  const u = await platformPrisma.user.findUnique({ where: { id: req.auth!.userId }, select: { id: true, fullName: true, email: true } });
  if (!u?.email) return res.status(403).json({ error: 'This is for CLOR staff only.', code: 'OPERATOR_ONLY' });
  const redirectTo = consoleGrantUrl({ userId: u.id, email: u.email, name: u.fullName || u.email }, state);
  if (!redirectTo) return res.status(503).json({ error: 'Sign-in to the Console with a CLOR sign-in is not set up yet. Use GitHub on the Console sign-in page.', code: 'CONSOLE_OFF' });
  await audit(req, 'CONSOLE_PASS_ISSUED', { userId: u.id }, { role: res.locals.operatorRole });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ redirectTo });
});

/** Who I am here. */
opsRouter.get('/ops/me', async (req, res) => {
  const u = await platformPrisma.user.findUnique({ where: { id: req.auth!.userId }, select: { id: true, fullName: true, email: true } });
  res.json({ user: u, role: res.locals.operatorRole });
});

/** Wrong step-up codes an operator may type in a window before the console stops taking them (#9). */
export const OPS_STEP_UP_MAX_FAILURES = 5;
export const OPS_STEP_UP_WINDOW_MIN = 15;

/**
 * A fresh authenticator code for fifteen minutes of changes (the console has no company to ask through).
 *
 * #9: this unlocks changes to every customer account, so a stolen operator
 * token must not be able to walk the six digits. The shared code limiter
 * counts every try; on top of that, five wrong codes in fifteen minutes stop
 * step-up for this operator until the window has passed — counted from the
 * append-only audit, so every API instance sees the same number — and the
 * lockout is written to the operator's sign-in log as well.
 */
opsRouter.post('/ops/step-up', ...codeLimiter, async (req, res) => {
  const u = await platformPrisma.user.findUnique({
    where: { id: req.auth!.userId },
    select: { id: true, accountId: true, totpSecretEnc: true, totpEnabledAt: true, totpLastStep: true, totpRecoveryJson: true },
  });
  if (!u?.totpEnabledAt || !u.totpSecretEnc) return res.status(400).json({ error: 'Set up an authenticator app first.', code: 'TWO_FACTOR_SETUP_REQUIRED' });
  const since = new Date(Date.now() - OPS_STEP_UP_WINDOW_MIN * 60_000);
  const failures = () => platformPrisma.operatorAuditEvent.count({ where: { operatorUserId: u.id, action: 'STEP_UP_FAILED', at: { gt: since } } });
  if ((await failures()) >= OPS_STEP_UP_MAX_FAILURES) {
    return res.status(429).json({ error: `Too many wrong codes. Wait ${OPS_STEP_UP_WINDOW_MIN} minutes, then try again.`, code: 'STEP_UP_LOCKED' });
  }
  const used = await useSecondFactor(u, String(req.body?.code || ''));
  if (!used) {
    await platformPrisma.operatorAuditEvent.create({ data: { operatorUserId: u.id, action: 'STEP_UP_FAILED', ip: clientIp(req) ?? null } });
    if ((await failures()) >= OPS_STEP_UP_MAX_FAILURES) {
      await platformPrisma.operatorAuditEvent.create({ data: { operatorUserId: u.id, action: 'STEP_UP_LOCKED', ip: clientIp(req) ?? null } });
      await recordAuthEvent({ accountId: u.accountId, userId: u.id, eventType: 'OPERATOR_STEP_UP_LOCKED', ip: clientIp(req), detail: `${OPS_STEP_UP_MAX_FAILURES} wrong codes in ${OPS_STEP_UP_WINDOW_MIN} minutes` });
      console.warn('[ops] operator step-up locked after repeated wrong codes', { operatorUserId: u.id, ip: clientIp(req) });
    }
    return res.status(400).json({ error: 'That code is not right, or has been used. Wait for the next one.', code: 'BAD_CODE' });
  }
  res.json(issueOperatorStepUp(u.id, req.auth!.sessionId));
});

// A week for the onboarding review is seven completed India dates. Today
// stays separate so a morning shift never compares a partial day to a full one.
function signupWeek(now: number) {
  const lt = new Date(istDate(new Date(now)) + 'T00:00:00+05:30');
  return { gte: new Date(+lt - 7 * DAY), lt };
}

// Subscription has no Account relation in Prisma. Join before taking the
// preview so a suspended trial cannot displace a customer from today's list.
function endingTrials(now: number, limit: number) {
  return platformPrisma.$queryRaw<{ accountId: string; trialEndsAt: Date; total: number }[]>`
    SELECT s."accountId", s."trialEndsAt", count(*) OVER ()::int AS total
    FROM "Subscription" s JOIN "Account" a ON a.id = s."accountId"
    WHERE a."suspendedAt" IS NULL AND s.status = 'trialing'
      AND s."trialEndsAt" BETWEEN (${new Date(now).toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND (${new Date(now + 7 * DAY).toISOString()}::timestamptz AT TIME ZONE 'UTC')
    ORDER BY s."trialEndsAt", a."createdAt" DESC, a.id
    LIMIT ${limit}`;
}

/** The numbers on the console's first page. */
opsRouter.get('/ops/overview', (_req, res) =>
  outsideTenant('ops: overview', async () => {
    const now = Date.now();
    const week = signupWeek(now);
    const since30 = new Date(+week.lt - 29 * DAY);
    const [[counts], companies, users, active7, recent, trials] = await Promise.all([
      platformPrisma.$queryRaw<{ accounts: number; suspended: number; paying: number; legacy: number }[]>`
        SELECT count(*)::int AS accounts,
          count(*) FILTER (WHERE a."suspendedAt" IS NOT NULL)::int AS suspended,
          count(*) FILTER (WHERE a."suspendedAt" IS NULL AND s.status = 'active')::int AS paying,
          count(*) FILTER (WHERE a."suspendedAt" IS NULL AND a."legacyUnrestrictedAt" IS NOT NULL AND s.id IS NULL)::int AS legacy
        FROM "Account" a LEFT JOIN "Subscription" s ON a.id = s."accountId"`,
      platformPrisma.org.count(),
      platformPrisma.user.count({ where: { isActive: true } }),
      platformPrisma.user.count({ where: { lastLoginAt: { gte: new Date(now - 7 * DAY) } } }),
      platformPrisma.account.findMany({ where: { createdAt: { gte: since30, lte: new Date(now) } }, select: { createdAt: true } }),
      endingTrials(now, 1),
    ]);
    const newThisWeek = recent.filter(a => a.createdAt >= week.gte && a.createdAt < week.lt).length;
    const byDay = new Map<string, number>();
    for (let i = 29; i >= 0; i--) byDay.set(istDate(new Date(now - i * DAY)), 0);
    for (const a of recent) {
      const k = istDate(a.createdAt);
      byDay.set(k, (byDay.get(k) || 0) + 1);
    }
    res.json({
      ...counts,
      companies,
      users,
      activeUsers7d: active7,
      trialsEndingIn7d: trials[0]?.total ?? 0,
      newThisWeek,
      signups: [...byDay.entries()].map(([day, count]) => ({ day, count })),
    });
  }),
);

/*
 * Data health: one live salary payment per payslip (review of #145, S3).
 * Whether the database index is built, and which companies have a payslip in
 * two live payments, by count only (no payroll figures leave the company).
 * The build is the follow-up once their owners have cancelled the extra
 * batch; it refuses while any clash is left.
 */
opsRouter.get('/ops/data-health/payroll-payments', (_req, res) =>
  outsideTenant('ops: payroll live payment index', async () => {
    const health = await liveLineHealth();
    const orgs = health.companies.length ? await platformPrisma.org.findMany({ where: { id: { in: health.companies } }, select: { id: true, name: true, accountId: true } }) : [];
    res.json({
      indexPresent: health.indexPresent,
      companies: orgs.map((o) => ({ orgId: o.id, accountId: o.accountId, name: o.name, payslips: health.clashes.filter((c) => c.orgId === o.id).length })),
    });
  }),
);

opsRouter.post('/ops/data-health/payroll-payments/build-index', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: build payroll live payment index', async () => {
    const r = await ensureLiveLineIndex();
    await audit(req, 'PAYROLL_LIVE_LINE_INDEX', {}, { indexPresent: r.indexPresent, built: r.built, clashes: r.clashes.length });
    if (!r.indexPresent) {
      return res.status(409).json({
        error: r.clashes.length ? `Not built: ${r.clashes.length} payslip(s) are still in two live payments. Their companies cancel the extra batch first.` : 'Not built; the server log says why.',
        code: 'LIVE_LINES_CLASH',
        companies: [...new Set(r.clashes.map((c) => c.orgId))],
      });
    }
    res.json({ indexPresent: true, built: r.built });
  }),
);

// Overview and its full lists use the same trial window and account-wide sign-in rules.
function stalledWindow(now: number) {
  return { gte: new Date(now - 30 * DAY), lte: new Date(now - 7 * DAY) };
}
function isQuiet(last: Date | null, now: number) {
  return !last || last.getTime() < now - 14 * DAY;
}
function neverReturned(last: Date | null, opened: Date) {
  return !last || last.getTime() < opened.getTime() + DAY;
}
function trialCycle(end: Date | null) {
  return 'trial:' + (end ? istDate(end) : 'undated');
}
// Match only the current trial cycle. Never include the contact notes.
async function declinedTrials(trials: { accountId: string; trialEndsAt: Date | null }[]) {
  if (!trials.length) return new Set<string>();
  const rows = await platformPrisma.renewalFollowUp.findMany({
    where: { refusedAt: { not: null }, OR: trials.map(t => ({ accountId: t.accountId, cycle: trialCycle(t.trialEndsAt) })) },
    select: { accountId: true },
  });
  return new Set(rows.map(r => r.accountId));
}

const listQuery = z.object({
  queue: z.literal('customerSuccess').optional(),
  q: z.string().trim().max(120).optional(),
  status: z.enum(['all', 'active', 'subscribed', 'legacy', 'new-week', 'ending', 'trialing', 'overdue', 'suspended', 'cancelled', 'no-plan', 'no-end', 'quiet', 'stalled']).optional(),
  page: z.coerce.number().int().min(0).max(10_000).optional(),
  /* Only customers carrying this staff tag (routes/opsNotes.ts). */
  tag: z.string().trim().max(40).optional(),
  /* Trials works its list by the date each trial ends, soonest first; every other caller keeps newest first. */
  /* 'health': the customers doing worst first (services/opsAccountHealth.ts). */
  sort: z.enum(['created', 'trialEnd', 'decisionEnd', 'health']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /* Only trials that end in the next so many days: where Overview's "See all" lands. */
  trialQuote: z.enum(['all', 'saved', 'expired', 'pending', 'blocked', 'none']).optional(),
  endingWithin: z.coerce.number().int().min(1).max(90).optional(),
});
const PAGE = 25;

/** Every customer account: who owns it, how big, what plan, when last used. */
opsRouter.get('/ops/accounts', (req, res) =>
  outsideTenant('ops: accounts', async () => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Those filters are not right. Clear them and try again.' });
    const { q = '', status = 'all', page = 0, tag, sort = 'created', limit = PAGE, endingWithin } = parsed.data;
    const { trialQuote, queue } = parsed.data;
    if (queue) {
      if (!['SUPER_ADMIN', 'SUPPORT', 'SALES'].includes(res.locals.operatorRole) || !(await switchState('opsCopilots')).open) {
        return res.status(403).json({ error: 'Customer success is unavailable.' });
      }
      if (!['all', 'quiet', 'stalled'].includes(status)) return res.status(400).json({ error: 'Choose a customer success view.' });
    }
    if (trialQuote && !canReviewTrialQuote(res.locals.operatorRole)) return res.status(403).json({ error: 'Ask Sales or Billing to review trial quotes.' });
    const trialsOnly = status === 'trialing' || status === 'stalled' || status === 'ending';
    const trialList = trialsOnly || status === 'new-week';
    if (trialQuote && !trialsOnly) return res.status(400).json({ error: 'Choose trials to filter by quote.' });
    if (sort === 'decisionEnd' && trialQuote !== 'blocked' && trialQuote !== 'pending') {
      return res.status(400).json({ error: 'Choose a pending quote or another plan change to sort by decision deadline.' });
    }
    const where: any = {};
    if (tag) {
      const tagged = await platformPrisma.accountTag.findMany({ where: { tag: { equals: tag, mode: 'insensitive' } }, select: { accountId: true } });
      where.id = { in: tagged.map((t) => t.accountId) };
    }
    if (q) {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        /* Any code a customer might read out: the account's, any company's, any person's — and the ones from before the numbers. */
        { code: { contains: q, mode: 'insensitive' } },
        { legacyCode: { contains: q, mode: 'insensitive' } },
        { users: { some: { email: { contains: q, mode: 'insensitive' } } } },
        { users: { some: { OR: [{ code: { contains: q, mode: 'insensitive' } }, { legacyCode: { contains: q, mode: 'insensitive' } }] } } },
        { orgs: { some: { name: { contains: q, mode: 'insensitive' } } } },
        { orgs: { some: { OR: [{ code: { contains: q, mode: 'insensitive' } }, { legacyCode: { contains: q, mode: 'insensitive' } }] } } },
        /* A GSTIN or a phone number read out over the phone. */
        { orgs: { some: { branches: { some: { gstin: { contains: q, mode: 'insensitive' } } } } } },
      ];
      const byPhone = await accountsByPhone(q);
      if (byPhone.length) where.OR.push({ id: { in: byPhone } });
    }
    if (status === 'new-week') where.createdAt = signupWeek(Date.now());
    if (status === 'suspended') where.suspendedAt = { not: null };
    const accountsAll = await platformPrisma.account.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, name: true, code: true, createdAt: true, suspendedAt: true, legacyUnrestrictedAt: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 }, _count: { select: { orgs: true, users: true } } },
    });
    const ids = accountsAll.map((a) => a.id);
    const [subs, owners, last, tags] = await Promise.all([
      platformPrisma.subscription.findMany({ where: { accountId: { in: ids } }, select: { accountId: true, status: true, createdAt: true, trialEndsAt: true, updatedAt: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, billingInterval: true, gatewayName: true, items: { select: { appCode: true } } } }),
      platformPrisma.accountMembership.findMany({ where: { accountId: { in: ids }, role: 'OWNER' }, select: { accountId: true, userId: true }, orderBy: { createdAt: 'asc' } }),
      platformPrisma.user.groupBy({ by: ['accountId'], where: { accountId: { in: ids } }, _max: { lastLoginAt: true } }),
      platformPrisma.accountTag.findMany({ where: { accountId: { in: ids } }, select: { accountId: true, tag: true }, orderBy: { tag: 'asc' } }),
    ]);
    const tagsBy = new Map<string, string[]>();
    for (const t of tags) tagsBy.set(t.accountId, [...(tagsBy.get(t.accountId) || []), t.tag]);
    const ownerUsers = await platformPrisma.user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, email: true, fullName: true } });
    const userById = new Map(ownerUsers.map((u) => [u.id, u]));
    const ownerBy = new Map<string, { email: string; name: string }>();
    for (const o of owners) if (!ownerBy.has(o.accountId) && userById.get(o.userId)) ownerBy.set(o.accountId, { email: userById.get(o.userId)!.email, name: userById.get(o.userId)!.fullName });
    const subBy = new Map(subs.map((s) => [s.accountId, s]));
    const lastBy = new Map(last.map((l) => [l.accountId, l._max.lastLoginAt]));
    const counts = await healthCounts(ids);

    let rows = accountsAll.map((a) => {
      const s = subBy.get(a.id);
      const plan = a.suspendedAt ? 'suspended' : s ? s.status : a.legacyUnrestrictedAt ? 'legacy' : 'no-plan';
      return {
        id: a.id,
        name: a.name,
        title: customerTitle(a.name, ownerBy.get(a.id)?.name, a.orgs[0]?.name),
        code: a.code,
        createdAt: a.createdAt,
        owner: ownerBy.get(a.id) || null,
        companies: a._count.orgs,
        users: a._count.users,
        plan,
        apps: s ? s.items.map((i) => i.appCode).sort() : [],
        trialEndsAt: s?.trialEndsAt || null,
        trialVersion: s?.status === 'trialing' ? s.updatedAt : undefined,
        renewsAt: s?.currentPeriodEnd || null,
        cancelAtPeriodEnd: s?.cancelAtPeriodEnd ?? false,
        interval: s?.billingInterval || null,
        byHand: s ? !s.gatewayName : false,
        /* Active with no paid period: never invoiced and never lapses. Meant for a grant; a reopened account lands here too (audit, 17 Nov 2026). */
        noEnd: Boolean(s && s.status === 'active' && !s.currentPeriodEnd),
        lastActiveAt: lastBy.get(a.id) || null,
        suspended: Boolean(a.suspendedAt),
        tags: tagsBy.get(a.id) || [],
        /* How the customer is doing, with the reasons; null for an account nobody is expected to be using. */
        health: accountHealth({
          plan,
          trialEndsAt: s?.trialEndsAt || null,
          createdAt: a.createdAt,
          lastActiveAt: lastBy.get(a.id) || null,
          overdueInvoices: counts.balances.get(a.id)?.overdue || 0,
          underReview: counts.balances.get(a.id)?.underReview || 0,
          paymentStarted: counts.balances.get(a.id)?.paymentStarted || 0,
          failedPayments: counts.failed.get(a.id) || 0,
          openTickets: counts.open.get(a.id) || 0,
          urgentTickets: counts.urgent.get(a.id) || 0,
        }),
      };
    });
    if (status === 'subscribed') rows = rows.filter(r => r.plan === 'active');
    if (status === 'legacy') rows = rows.filter(r => r.plan === 'legacy');
    if (status === 'active') rows = rows.filter((r) => r.plan === 'active' || r.plan === 'legacy');
    if (status === 'trialing') rows = rows.filter((r) => r.plan === 'trialing');
    if (status === 'no-plan') rows = rows.filter((r) => r.plan === 'no-plan');
    /* Overdue: payment is late, or a trial ran out without a plan. */
    if (status === 'overdue') rows = rows.filter((r) => r.plan === 'past_due' || (r.plan === 'trialing' && r.trialEndsAt && new Date(r.trialEndsAt).getTime() < Date.now()));
    if (status === 'cancelled') rows = rows.filter((r) => r.plan === 'cancelled');
    if (status === 'no-end') rows = rows.filter((r) => r.noEnd && !r.suspended);
    /* Counted over the whole list, not the page shown: the same week Overview counts (ends from now to seven days on). */
    const now = Date.now();
    if (status === 'quiet') rows = rows.filter(r => subBy.get(r.id)?.status === 'active' && isQuiet(r.lastActiveAt, now));
    if (status === 'stalled') {
      const { gte, lte } = stalledWindow(now);
      rows = rows.filter(r => {
        const sub = subBy.get(r.id);
        return sub?.status === 'trialing' && sub.trialEndsAt && sub.trialEndsAt.getTime() >= now
          && sub.createdAt >= gte && sub.createdAt <= lte && neverReturned(r.lastActiveAt, sub.createdAt);
      });
    }
    const endsWithin = (r: (typeof rows)[number], days: number) => {
      if (r.plan !== 'trialing' || !r.trialEndsAt) return false;
      const t = new Date(r.trialEndsAt).getTime();
      return t >= now && t <= now + days * DAY;
    };
    const quotes = trialQuote ? await trialQuotes(rows.map(r => r.id), req.auth!.userId, res.locals.operatorRole) : null;
    if (quotes && trialQuote !== 'all') rows = rows.filter(r => (quotes.get(r.id)?.state ?? 'none') === trialQuote);
    // Apply contact refusals and health filters before counting and paging the follow-up queue.
    if (queue) {
      rows = rows.filter(r => !r.suspended && (status !== 'all' || r.health?.level === 'risk' || r.health?.level === 'watch'));
      const declined = await declinedTrials(rows.filter(r => r.plan === 'trialing').map(r => ({ accountId: r.id, trialEndsAt: r.trialEndsAt })));
      rows = rows.filter(r => !declined.has(r.id));
    }
    const trialsEndingIn7d = rows.filter((r) => endsWithin(r, 7)).length;
    if (status === 'ending') rows = rows.filter(r => endsWithin(r, 7));
    if (endingWithin) rows = rows.filter((r) => endsWithin(r, endingWithin));
    if (sort === 'trialEnd') {
      const ends = (r: (typeof rows)[number]) => (r.trialEndsAt ? new Date(r.trialEndsAt).getTime() : Number.POSITIVE_INFINITY);
      rows = [...rows].sort((a, b) => ends(a) - ends(b));
    }
    if (sort === 'decisionEnd' && quotes) {
      const deadline = (id: string) => quotes.get(id)?.decision?.expiresAt.getTime() ?? Number.POSITIVE_INFINITY;
      rows.sort((a, b) => deadline(a.id) - deadline(b.id) || a.id.localeCompare(b.id));
    }
    /* Worst first; among equals the list's own order (newest first) stays. */
    if (sort === 'health') rows = [...rows].sort((a, b) => healthRank(b.health) - healthRank(a.health));
    const accounts = rows.slice(page * limit, page * limit + limit);
    // Customer success already excluded refusals before pagination. Keep callback details in trial lists.
    const contacts = trialList && !queue ? await trialContacts(accounts.map(r => r.id)) : null;
    res.json({ total: rows.length, page, pageSize: limit, trialsEndingIn7d,
      accounts: accounts.map(r => ({
        ...r,
        ...(contacts && { trialDeclined: Boolean(contacts.get(r.id)?.declined), trialContact: contacts.get(r.id) }),
        ...(quotes && { trialQuote: quotes.get(r.id) ?? null }),
      })) });
  }),
);

/**
 * What a customer is called on the console: the business, not the person.
 * An account made without a company name was named after its owner, so when
 * the account name is just the owner's name the first company's name is used;
 * with neither, the owner's name.
 */
export function customerTitle(accountName: string | null | undefined, ownerName: string | null | undefined, firstCompany: string | null | undefined): string {
  const name = String(accountName || '').trim();
  const owner = String(ownerName || '').trim();
  if (name && name.toLowerCase() !== owner.toLowerCase()) return name;
  return String(firstCompany || '').trim() || name || owner || 'Unnamed customer';
}

/** One account: owners and members, companies, subscription, recent security events. Metadata only. */
opsRouter.get('/ops/accounts/:id', (req, res) =>
  outsideTenant('ops: one account', async () => {
    const id = String(req.params.id);
    const account = await platformPrisma.account.findUnique({
      where: { id },
      select: { id: true, name: true, code: true, createdAt: true, suspendedAt: true, suspendedReason: true, legacyUnrestrictedAt: true },
    });
    if (!account) return res.status(404).json({ error: 'No such account' });
    const [members, orgs, sub, events, opEvents, waiting] = await Promise.all([
      platformPrisma.accountMembership.findMany({ where: { accountId: id }, select: { userId: true, role: true, status: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      platformPrisma.org.findMany({
        where: { accountId: id },
        select: { id: true, name: true, code: true, createdAt: true, branches: { select: { id: true, branchName: true, branchCode: true, state: true }, orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'asc' },
      }),
      getSubscription(id),
      platformPrisma.authEvent.findMany({ where: { accountId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { eventType: true, createdAt: true, email: true } }),
      platformPrisma.operatorAuditEvent.findMany({ where: { targetAccountId: id }, orderBy: { at: 'desc' }, take: 20 }),
      /* A change to the plan waiting for a second person (Approvals), so the page can say so. */
      platformPrisma.opsApproval.findFirst({ where: { accountId: id, status: 'PENDING', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true, kind: true, summary: true, requestedBy: true, createdAt: true, expiresAt: true } }),
    ]);
    const users = await platformPrisma.user.findMany({
      where: { id: { in: members.map((m) => m.userId) } },
      select: { id: true, email: true, fullName: true, isActive: true, lastLoginAt: true, totpEnabledAt: true, smsTwoFactorEnabledAt: true },
    });
    const userBy = new Map(users.map((u) => [u.id, u]));
    const peopleBy = new Map(
      (await platformPrisma.userOrgMembership.groupBy({ by: ['orgId'], where: { accountId: id }, _count: true })).map((g) => [g.orgId, Number(g._count) || 0]),
    );
    const opUsers = await platformPrisma.user.findMany({ where: { id: { in: [...new Set(opEvents.map((e) => e.operatorUserId))] } }, select: { id: true, fullName: true } });
    const opName = new Map(opUsers.map((u) => [u.id, u.fullName]));
    const firstOwner = members.find((m) => m.role === 'OWNER');
    const ownerUser = firstOwner ? userBy.get(firstOwner.userId) : undefined;
    const asker = waiting ? await platformPrisma.user.findUnique({ where: { id: waiting.requestedBy }, select: { fullName: true, email: true } }) : null;
    const lastActiveAt = users.reduce<Date | null>((m, u) => (u.lastLoginAt && (!m || u.lastLoginAt > m) ? u.lastLoginAt : m), null);
    const counts = await healthCounts([id]);
    /* Open status-page posts that name this customer (routes/opsStatus.ts), with who is handling each. */
    const hitBy = await platformPrisma.statusIncident.findMany({ where: { resolvedAt: null, affectedAccountIds: { has: id } }, orderBy: { startsAt: 'desc' }, select: { id: true, title: true, kind: true, impact: true, state: true, startsAt: true, ownerUserId: true } });
    const handlerIds = [...new Set(hitBy.map((i) => i.ownerUserId).filter((x): x is string => Boolean(x)))];
    const handlers = handlerIds.length ? await platformPrisma.user.findMany({ where: { id: { in: handlerIds } }, select: { id: true, fullName: true, email: true } }) : [];
    const handlerName = new Map(handlers.map((u) => [u.id, u.fullName || u.email]));
    const quote = sub?.status === 'trialing' && !account.suspendedAt && canReviewTrialQuote(res.locals.operatorRole)
      ? (await trialQuotes([id], req.auth!.userId, res.locals.operatorRole)).get(id) : undefined;
    res.json({
      trialQuote: quote,
      incidents: hitBy.map((i) => ({ id: i.id, title: i.title, kind: i.kind, impact: i.impact, state: i.state, startsAt: i.startsAt, owner: i.ownerUserId ? handlerName.get(i.ownerUserId) || null : null })),
      health: accountHealth({
        plan: account.suspendedAt ? 'suspended' : sub ? sub.status : account.legacyUnrestrictedAt ? 'legacy' : 'no-plan',
        trialEndsAt: sub?.trialEndsAt || null,
        createdAt: account.createdAt,
        lastActiveAt,
        overdueInvoices: counts.balances.get(id)?.overdue || 0,
        underReview: counts.balances.get(id)?.underReview || 0,
        paymentStarted: counts.balances.get(id)?.paymentStarted || 0,
        failedPayments: counts.failed.get(id) || 0,
        openTickets: counts.open.get(id) || 0,
        urgentTickets: counts.urgent.get(id) || 0,
      }),
      account: { ...account, title: customerTitle(account.name, ownerUser?.fullName, orgs[0]?.name), ownerName: ownerUser?.fullName || null },
      waitingApproval: waiting
        ? { id: waiting.id, kind: waiting.kind, summary: waiting.summary, askedBy: asker?.fullName || asker?.email || 'A colleague', mine: waiting.requestedBy === req.auth!.userId, createdAt: waiting.createdAt, expiresAt: waiting.expiresAt }
        : null,
      members: members.map((m) => {
        const u = userBy.get(m.userId);
        return { userId: m.userId, role: m.role, status: m.status, since: m.createdAt, name: u?.fullName || null, email: u?.email || null, active: u?.isActive ?? false, lastLoginAt: u?.lastLoginAt || null, authenticator: Boolean(u?.totpEnabledAt || u?.smsTwoFactorEnabledAt) };
      }),
      companies: orgs.map((o) => ({ id: o.id, name: o.name, code: o.code, createdAt: o.createdAt, people: peopleBy.get(o.id) || 0, branches: o.branches.map((b) => ({ id: b.id, name: b.branchName, code: b.branchCode, state: b.state })) })),
      lastActiveAt,
      subscription: sub
        ? {
            status: sub.status,
            updatedAt: sub.updatedAt,
            inGoodStanding: inGoodStanding(sub) || (await graceFor([sub])).has(id),
            trialEndsAt: sub.trialEndsAt,
            trialVersion: sub.status === 'trialing' ? sub.updatedAt : undefined,
            currentPeriodStart: sub.currentPeriodStart,
            currentPeriodEnd: sub.currentPeriodEnd,
            billingInterval: sub.billingInterval,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            gateway: sub.gatewayName,
            createdAt: sub.createdAt,
            apps: sub.items.map((i) => i.appCode).sort(),
            items: sub.items.map((i) => ({ appCode: i.appCode, tier: i.tier, seats: i.seats, priceModel: i.priceModel })),
            /* The deal Finance set (routes/opsDeals.ts): the offer's price while it lasts, the list price after. */
            deal:
              (sub as any).periodAmount != null
                ? {
                    planName: (sub as any).planName,
                    unit: (sub as any).planUnit,
                    quantity: (sub as any).quantity,
                    listAmount: (sub as any).listAmount,
                    amount: (sub as any).offerEndsAt && (sub as any).offerEndsAt <= new Date() ? (sub as any).listAmount : (sub as any).periodAmount,
                    offerCode: (sub as any).offerCode,
                    offerEndsAt: (sub as any).offerEndsAt,
                  }
                : null,
          }
        : null,
      securityEvents: events,
      operatorEvents: opEvents.map((e) => ({ ...e, operatorName: opName.get(e.operatorUserId) || null })),
    });
  }),
);

const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });

/** Stop every company in the account, for everybody, until reinstated. */
opsRouter.post('/ops/accounts/:id/suspend', requireOperatorRole('SUPPORT', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: suspend account', async () => {
    const id = String(req.params.id);
    const parsed = reasonBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Say why, in a sentence.' });
    const a = await platformPrisma.account.findUnique({ where: { id }, select: { id: true, suspendedAt: true } });
    if (!a) return res.status(404).json({ error: 'No such account' });
    if (a.suspendedAt) return res.status(409).json({ error: 'Already suspended.' });
    await platformPrisma.account.update({ where: { id }, data: { suspendedAt: new Date(), suspendedReason: parsed.data.reason } });
    clearAccessCache();
    await audit(req, 'ACCOUNT_SUSPENDED', { accountId: id }, { reason: parsed.data.reason });
    res.json({ suspended: true });
  }),
);

opsRouter.post('/ops/accounts/:id/reinstate', requireOperatorRole('SUPPORT', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: reinstate account', async () => {
    const id = String(req.params.id);
    const parsed = reasonBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Say why, in a sentence.' });
    const a = await platformPrisma.account.findUnique({ where: { id }, select: { id: true, suspendedAt: true } });
    if (!a) return res.status(404).json({ error: 'No such account' });
    if (!a.suspendedAt) return res.status(409).json({ error: 'Not suspended.' });
    await platformPrisma.account.update({ where: { id }, data: { suspendedAt: null, suspendedReason: null } });
    clearAccessCache();
    await audit(req, 'ACCOUNT_REINSTATED', { accountId: id }, { reason: parsed.data.reason });
    res.json({ suspended: false });
  }),
);

const trialReview = z.object({ reviewedEnd: z.string().datetime().nullable(), trialVersion: z.string().datetime() });
const trialBody = z.object({ days: z.number().int().min(1).max(90), reason: z.string().trim().min(3).max(500) });

/** Give a trial more days, from today or from its current end, whichever is later. */
opsRouter.post('/ops/accounts/:id/extend-trial', requireOperatorRole('BILLING', 'SALES'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: extend trial', async () => {
    const id = String(req.params.id);
    const parsed = trialBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Between 1 and 90 days, and say why.' });
    const review = trialReview.safeParse(req.body);
    const changed = () => res.status(409).json({ error: 'The trial changed or needs a fresh review. Reload Ops and check the end date before adding days.', code: 'PLAN_CHANGED' });
    if (!review.success) return changed();
    const sub = await platformPrisma.subscription.findUnique({ where: { accountId: id }, select: { status: true, trialEndsAt: true, updatedAt: true } });
    if (!sub || sub.status !== 'trialing' || sub.updatedAt.toISOString() !== review.data.trialVersion
        || (sub.trialEndsAt?.toISOString() ?? null) !== review.data.reviewedEnd) return changed();
    const from = Math.max(Date.now(), sub.trialEndsAt?.getTime() ?? 0);
    const until = new Date(from + parsed.data.days * DAY);
    const oldCycle = trialCycle(sub.trialEndsAt);
    const newCycle = trialCycle(until);
    // Follow-up edits also lock the subscription first. Move the same trial's
    // callback or refusal under its new date without overwriting another record.
    const collision = new Error('Conflicting trial follow-up');
    const extended = await platformPrisma.$transaction(async (tx) => {
      const r = await tx.subscription.updateMany({
        where: { accountId: id, status: 'trialing', updatedAt: sub.updatedAt, trialEndsAt: sub.trialEndsAt },
        data: { trialEndsAt: until },
      });
      if (!r.count) return false;
      if (await tx.renewalFollowUp.findUnique({ where: { accountId_cycle: { accountId: id, cycle: newCycle } }, select: { version: true } })) throw collision;
      await tx.renewalFollowUp.updateMany({
        where: { accountId: id, cycle: oldCycle },
        data: { cycle: newCycle, version: { increment: 1 } },
      });
      await syncAccountEntitlement(id, tx);
      await audit(req, 'TRIAL_EXTENDED', { accountId: id }, {
        from: sub.trialEndsAt, to: until, days: parsed.data.days, reason: parsed.data.reason,
      }, { tx });
      return true;
    }).catch(err => {
      if (err === collision) return null;
      throw err;
    });
    if (extended === null) return res.status(409).json({ code: 'FOLLOW_UP_CONFLICT', error: 'Another follow-up already uses this date. Ask Billing to review both records. The trial was unchanged.' });
    if (!extended) return changed();
    clearAccessCache();
    res.json({ trialEndsAt: until });
  }),
);

/* ------------------------------------------------------------------ audit */

const auditQuery = z.object({
  operatorId: z.string().trim().max(64).optional(),
  action: z.string().trim().max(64).optional(),
  accountId: z.string().trim().max(64).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  page: z.coerce.number().int().min(0).max(10_000).optional(),
}).refine(({ from, to }) => !from || !to || from <= to);

/** The audit log's filters, as a where clause. Dates are whole days, India time. */
function auditWhere(q: z.infer<typeof auditQuery>) {
  const where: any = {};
  if (q.operatorId) where.operatorUserId = q.operatorId;
  if (q.action) where.action = q.action;
  if (q.accountId) where.targetAccountId = q.accountId;
  if (q.from || q.to) {
    where.at = {};
    if (q.from) where.at.gte = new Date(`${q.from}T00:00:00+05:30`);
    if (q.to) where.at.lt = new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + DAY);
  }
  return where;
}

/** Names for the people and accounts a page of audit rows mentions. */
async function auditNames(rows: { operatorUserId: string; targetAccountId: string | null; targetUserId: string | null }[]) {
  const userIds = [...new Set(rows.flatMap((r) => [r.operatorUserId, r.targetUserId]).filter(Boolean) as string[])];
  const [people, accounts] = await Promise.all([
    platformPrisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true } }),
    platformPrisma.account.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.targetAccountId).filter(Boolean) as string[])] } }, select: { id: true, name: true } }),
  ]);
  const who = new Map<string, { id: string; fullName: string | null; email: string }>(people.map((p) => [p.id, p]));
  /* Jobs that act on their own (billing/renewals.ts) write as SYSTEM_OPERATOR. */
  who.set(SYSTEM_OPERATOR, { id: SYSTEM_OPERATOR, fullName: 'CLOR, automatically', email: '' });
  return { who, acct: new Map(accounts.map((a) => [a.id, a.name])) };
}

/** The operator id a job writes in the audit log when no person acted. */
export const SYSTEM_OPERATOR = 'system';

/** The sentence a person gave for the change. Never a dump of the stored fields. */
export function auditSummary(detail: any): string {
  if (!detail || typeof detail !== 'object') return '';
  const why = detail.reason || detail.note;
  return why ? String(why).slice(0, 500) : '';
}

/** Keys that are machine bookkeeping, not something a person needs to read. */
const AUDIT_HIDDEN = /^(id|.*Id|.*_ids?|auto|raw|payload|secret|token|password|hash|ip|approvedAfterRequest)$/i;
const AUDIT_LABELS: Record<string, string> = {
  to: 'To', from: 'From', kind: 'Kind', step: 'Step', number: 'Number',
  days: 'Days', apps: 'Apps', off: 'Off', sent: 'Sent', tried: 'Tried',
  sessions: 'Sessions', told: 'Told', count: 'Count', rows: 'Rows',
};

/** The other fields of a change, as short plain-word phrases instead of raw key: value pairs. */
export function auditDetails(detail: any, action?: string): string {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return '';
  const parts: string[] = [];
  const download = action === 'DEMO_LIST_EXPORTED' || action === 'SUBSCRIPTION_LIST_EXPORTED' || action === 'USER_LIST_EXPORTED';
  // Download routes store the zero-based page used by the list query.
  if (action === 'USER_LIST_EXPORTED' && detail.scope === 'selected' && Number.isSafeInteger(detail.page)) {
    parts.push('Selected people on page ' + (detail.page + 1));
  } else if (download && detail.scope === 'page' && Number.isSafeInteger(detail.page) && detail.page >= 0) {
    parts.push('Page ' + (detail.page + 1) + ' only');
  } else if (download && detail.scope === 'all') {
    parts.push('All matching rows');
  }
  for (const [key, value] of Object.entries(detail)) {
    if (download && (key === 'page' || key === 'scope')) continue;
    if (key === 'reason' || key === 'note' || AUDIT_HIDDEN.test(key) || value == null || typeof value === 'object') continue;
    const label = AUDIT_LABELS[key] || key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
    const word = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value).toLowerCase();
    parts.push(`${label} ${word}`);
  }
  return parts.join(' · ').slice(0, 300);
}

/** What every operator did, newest first, by operator, action, customer and date. */
opsRouter.get('/ops/audit', (req, res) =>
  outsideTenant('ops: audit', async () => {
    const parsed = auditQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Those filters are not right.' });
    const page = parsed.data.page || 0;
    const rows = await platformPrisma.operatorAuditEvent.findMany({ where: auditWhere(parsed.data), orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: page * 50, take: 51 });
    const { who, acct } = await auditNames(rows);
    res.json({
      hasMore: rows.length > 50,
      events: rows.slice(0, 50).map((r) => ({
        ...r,
        label: operatorActionLabel(r.action),
        summary: auditSummary(r.detail),
        details: auditDetails(r.detail, r.action),
        operator: who.get(r.operatorUserId) || null,
        targetUser: r.targetUserId ? who.get(r.targetUserId) || null : null,
        accountName: r.targetAccountId ? acct.get(r.targetAccountId) || null : null,
      })),
    });
  }),
);

/** The choices for the audit log's filters: every operator who acted, every action recorded. */
opsRouter.get('/ops/audit/filters', (_req, res) =>
  outsideTenant('ops: audit filters', async () => {
    const [ops, actions] = await Promise.all([
      platformPrisma.operatorAuditEvent.groupBy({ by: ['operatorUserId'], _count: true }),
      platformPrisma.operatorAuditEvent.groupBy({ by: ['action'], _count: true }),
    ]);
    const people = await platformPrisma.user.findMany({ where: { id: { in: ops.map((o) => o.operatorUserId) } }, select: { id: true, fullName: true, email: true } });
    res.json({
      operators: people.map((p) => ({ id: p.id, name: p.fullName || p.email })).sort((a, b) => a.name.localeCompare(b.name)),
      actions: actions.map((a) => ({ action: a.action, label: operatorActionLabel(a.action) })).sort((a, b) => a.label.localeCompare(b.label)),
    });
  }),
);

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  /* A leading = + - @ is a formula to a spreadsheet: keep it text. */
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The audit log, as filtered, as a CSV file (up to 10,000 lines). Downloading it is itself recorded. */
opsRouter.get('/ops/audit/export', (req, res) =>
  outsideTenant('ops: audit export', async () => {
    const parsed = auditQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Those filters are not right.' });
    const rows = await platformPrisma.operatorAuditEvent.findMany({ where: auditWhere(parsed.data), orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 10_001 });
    if (rows.length > 10_000) return res.status(400).json({ error: 'More than 10,000 events match. Choose a shorter date range before exporting.' });
    const { who, acct } = await auditNames(rows);
    const lines = [['When (UTC)', 'Staff member', 'Staff email', 'What they did', 'Action code', 'Customer', 'Customer ID', 'Person', 'Why', 'Details', 'IP address'].join(',')];
    for (const r of rows) {
      const op = who.get(r.operatorUserId);
      const target = r.targetUserId ? who.get(r.targetUserId) : null;
      lines.push(
        [r.at.toISOString(), op?.fullName || '', op?.email || r.operatorUserId, operatorActionLabel(r.action), r.action, r.targetAccountId ? acct.get(r.targetAccountId) || '' : '', r.targetAccountId || '', target?.email || '', auditSummary(r.detail), auditDetails(r.detail, r.action), r.ip || '']
          .map(csvCell)
          .join(','),
      );
    }
    await audit(req, 'AUDIT_EXPORTED', {}, { rows: rows.length, filters: parsed.data });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="clor-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`﻿${lines.join('\r\n')}\r\n`);
  }),
);

/* ------------------------------------------------------------------ home */

/** What each customer is called (customerTitle), by account id: one read for every list on Home. */
async function customerTitles(ids: Array<string | null>) {
  const list = [...new Set(ids.filter(Boolean))] as string[];
  if (!list.length) return new Map<string, string>();
  const [accounts, owners] = await Promise.all([
    platformPrisma.account.findMany({ where: { id: { in: list } }, select: { id: true, name: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
    platformPrisma.accountMembership.findMany({ where: { accountId: { in: list }, role: 'OWNER' }, select: { accountId: true, userId: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const users = owners.length ? await platformPrisma.user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, fullName: true } }) : [];
  const fullName = new Map(users.map((u) => [u.id, u.fullName]));
  const owner = new Map<string, string | null | undefined>();
  for (const o of owners) if (!owner.has(o.accountId)) owner.set(o.accountId, fullName.get(o.userId));
  return new Map(accounts.map((a) => [a.id, customerTitle(a.name, owner.get(a.id), a.orgs[0]?.name)]));
}

opsRouter.get('/ops/my-work', (req, res) =>
  outsideTenant('ops: work queue', async () => {
    const filters = workFilters.safeParse(req.query);
    if (!filters.success) return res.status(400).json({ error: 'Check the work filters.' });
    const result = await workQueue(filters.data, req.auth!.userId, res.locals.operatorRole);
    const titles = await customerTitles(result.items.map(item => item.accountId));
    for (const item of result.items) if (item.accountId) item.customer = titles.get(item.accountId) || item.customer;
    res.json(result);
  }),
);

/** How many of each kind of work Home lists; the rest is behind "See all". */
const HOME_ITEMS = 5;

/**
 * Today's numbers, each a way into its list, and under `work` the first few
 * things themselves, most pressing first, so staff open the account, invoice
 * or ticket from Home instead of finding it again in a list.
 *
 * Every operator role gets every list: the routes these come from (accounts
 * here, routes/opsInvoices.ts, opsTickets.ts, opsApprovals.ts, opsPayments.ts)
 * let any operator read and narrow only the changes. If one of them ever
 * narrows who may read, narrow its list here too.
 */
opsRouter.get('/ops/home', (req, res) =>
  outsideTenant('ops: home', async () => {
    const now = Date.now();
    const [marks, staffChecks] = await Promise.all([
      queueMarks(req.auth!.userId, now),
      homeStaffChecks().catch(() => {
        console.error('[ops.home] staff check results unavailable');
        return null;
      }),
    ]);
    const startOfDay = new Date(`${new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00+05:30`);
    const weekAgo = new Date(now - 7 * DAY);
    const endOfDay = new Date(startOfDay.getTime() + DAY);
    const [newDemos, demosToday, followUpsDue, trialRows, failedPayments, failedEmails, suspended, overdue, alertsOpen, alertsCritical, ticketsOpen, pricing] = await Promise.all([
      platformPrisma.demoRequest.count({ where: { status: 'NEW' } }),
      platformPrisma.demoRequest.count({ where: { createdAt: { gte: startOfDay } } }),
      /* Promised calls stay due when the demo becomes a trial. */
      platformPrisma.demoRequest.count({ where: { followUpAt: { lt: endOfDay }, status: { in: ['NEW', 'CONTACTED', 'DEMO_DONE', 'ACCOUNT_CREATED'] } } }),
      endingTrials(now, HOME_ITEMS),
      /* A payment the gateway told us about that could not be applied, this week. */
      platformPrisma.paymentEvent.count({ where: { status: 'FAILED', receivedAt: { gte: weekAgo } } }),
      platformPrisma.emailOutbox.count({ where: { status: 'FAILED', createdAt: { gte: weekAgo } } }),
      platformPrisma.account.count({ where: { suspendedAt: { not: null } } }),
      platformPrisma.subscription.count({ where: { OR: [{ status: 'past_due' }, { status: 'trialing', trialEndsAt: { lt: new Date(now) } }] } }),
      platformPrisma.opsAlert.count({ where: { resolvedAt: null } }),
      platformPrisma.opsAlert.count({ where: { resolvedAt: null, severity: 'critical' } }),
      platformPrisma.supportTicket.count({ where: { status: 'OPEN' } }),
      canReviewTrialQuote(res.locals.operatorRole) ? demoPricingStatus() : undefined,
    ]);
    const at = new Date(now);
    const trialsEnding = trialRows[0]?.total ?? 0;
    const invoicesWhere = { status: 'ISSUED', paymentReviewId: null, dueDate: { lt: at } };
    /* A ticket with CLOR that is urgent, or that nobody has taken. */
    const ticketsWhere = { status: 'OPEN', OR: [{ priority: 'URGENT' }, { assignedOperatorId: null }] };
    const approvalsWhere = { status: 'PENDING', expiresAt: { gt: at } };
    /* FAILED is a payment that could not be applied and can be tried again (billing/events.ts). */
    const paymentsWhere = { status: 'FAILED', receivedAt: { gte: weekAgo } };
    const [invoiceRows, invoicesOverdue, urgentTickets, unassignedTickets, ticketsWaiting, approvalRows, approvalsWaiting, paymentRows, paymentsFailed] = await Promise.all([
      /* Longest overdue first. */
      platformPrisma.billingInvoice.findMany({ where: invoicesWhere, orderBy: { dueDate: 'asc' }, take: HOME_ITEMS, select: { id: true, number: true, accountId: true, total: true, dueDate: true, payLinkId: true } }),
      platformPrisma.billingInvoice.count({ where: invoicesWhere }),
      /* Urgent ones first, then the unassigned, each longest waiting first (the Tickets list's own order). */
      platformPrisma.supportTicket.findMany({ where: { status: 'OPEN', priority: 'URGENT' }, orderBy: { updatedAt: 'asc' }, take: HOME_ITEMS }),
      platformPrisma.supportTicket.findMany({ where: { status: 'OPEN', assignedOperatorId: null, priority: { not: 'URGENT' } }, orderBy: { updatedAt: 'asc' }, take: HOME_ITEMS }),
      platformPrisma.supportTicket.count({ where: ticketsWhere }),
      /* The one that runs out soonest first. */
      platformPrisma.opsApproval.findMany({ where: approvalsWhere, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: HOME_ITEMS, select: { id: true, kind: true, accountId: true, summary: true, requestedBy: true, createdAt: true, expiresAt: true } }),
      platformPrisma.opsApproval.count({ where: approvalsWhere }),
      platformPrisma.paymentEvent.findMany({ where: paymentsWhere, orderBy: { receivedAt: 'desc' }, take: HOME_ITEMS, select: { id: true, type: true, accountId: true, amount: true, detail: true, receivedAt: true } }),
      platformPrisma.paymentEvent.count({ where: paymentsWhere }),
    ]);
    const ticketRows = [...urgentTickets, ...unassignedTickets].slice(0, HOME_ITEMS);
    /* Round 55 (renewals B): paid periods ending in the next 30 days that will renew, soonest first, with the amount and when the customer last signed in. */
    const renewalsWhere = { status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: { gte: at, lte: new Date(now + 30 * DAY) } };
    const [renewalRows, renewalsDue] = await Promise.all([
      platformPrisma.subscription.findMany({ where: renewalsWhere, orderBy: [{ currentPeriodEnd: 'asc' }, { accountId: 'asc' }], take: HOME_ITEMS, select: estimateFields }),
      platformPrisma.subscription.count({ where: renewalsWhere }),
    ]);
    const lastSeen = renewalRows.length
      ? new Map((await platformPrisma.user.groupBy({ by: ['accountId'], where: { accountId: { in: renewalRows.map((r) => r.accountId) } }, _max: { lastLoginAt: true } })).map((g) => [g.accountId, g._max.lastLoginAt]))
      : new Map<string, Date | null>();
    /*
     * Quiet: a paying customer nobody has signed in to for
     * 14 days, longest silence first, with what they pay a month. Stalled: a trial opened 7 to 30 days ago
     * that nobody came back to after the first day. Both read the last sign-in of anybody in the account.
     */
    const [payingSubs, youngTrials] = await Promise.all([
      platformPrisma.subscription.findMany({ where: { status: 'active' }, select: { accountId: true, billingInterval: true, periodAmount: true } }),
      platformPrisma.subscription.findMany({
        where: { status: 'trialing', trialEndsAt: { gte: at }, createdAt: stalledWindow(now) },
        select: { accountId: true, createdAt: true, trialEndsAt: true },
      }),
    ]);
    const watched = [...new Set([...payingSubs, ...youngTrials].map((x) => x.accountId))];
    const signIns = watched.length
      ? new Map((await platformPrisma.user.groupBy({ by: ['accountId'], where: { accountId: { in: watched } }, _max: { lastLoginAt: true } })).map((g) => [g.accountId, g._max.lastLoginAt]))
      : new Map<string, Date | null>();
    const quietAll = payingSubs
      .map((x) => ({ ...x, lastActiveAt: signIns.get(x.accountId) || null }))
      .filter((x) => isQuiet(x.lastActiveAt, now))
      .sort((a, b) => (a.lastActiveAt?.getTime() || 0) - (b.lastActiveAt?.getTime() || 0));
    const stalledAll = youngTrials
      .map((x) => ({ ...x, lastActiveAt: signIns.get(x.accountId) || null }))
      .filter((x) => neverReturned(x.lastActiveAt, x.createdAt))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const quietRows = quietAll.slice(0, HOME_ITEMS);
    const stalledRows = stalledAll.slice(0, HOME_ITEMS);
    /* A ticket with CLOR that nobody has touched for a day: the customer has waited that long for an answer. */
    const ticketsOverADay = await platformPrisma.supportTicket.count({ where: { status: 'OPEN', updatedAt: { lt: new Date(now - DAY) } } });
    /* Yesterday (India time), in four numbers: who came, what was collected, who left. */
    const startOfYesterday = new Date(startOfDay.getTime() - DAY);
    const yesterdayIs = { gte: startOfYesterday, lt: startOfDay };
    const [signUps, demosYesterday, collected, lost] = await Promise.all([
      platformPrisma.account.count({ where: { createdAt: yesterdayIs } }),
      platformPrisma.demoRequest.count({ where: { createdAt: yesterdayIs } }),
      collectedInvoiceRows(startOfYesterday, startOfDay),
      platformPrisma.subscription.count({ where: { status: 'cancelled', updatedAt: yesterdayIs } }),
    ]);
    const yesterday = { signUps, demos: demosYesterday, collected: collected.reduce((total, invoice) => total + (invoice.paidAmount ?? 0), 0), invoicesPaid: collected.length, lost };
    const [titles, declined, askers, suspendedRenewals] = await Promise.all([
      customerTitles([...trialRows, ...invoiceRows, ...ticketRows, ...approvalRows, ...paymentRows, ...renewalRows, ...quietRows, ...stalledRows].map((r) => r.accountId)),
      declinedTrials([...trialRows, ...stalledRows]),
      approvalRows.length ? platformPrisma.user.findMany({ where: { id: { in: [...new Set(approvalRows.map((a) => a.requestedBy))] } }, select: { id: true, fullName: true, email: true } }) : [],
      renewalRows.length ? platformPrisma.account.findMany({ where: { id: { in: renewalRows.map(r => r.accountId) }, suspendedAt: { not: null } }, select: { id: true } }) : [],
    ]);
    const asker = new Map(askers.map((u) => [u.id, u.fullName || u.email]));
    const customer = (accountId: string | null) => (accountId ? titles.get(accountId) || 'A customer' : null);
    const work = {
      trials: { total: trialsEnding, items: trialRows.map((s) => ({ trialDeclined: declined.has(s.accountId), accountId: s.accountId, customer: customer(s.accountId), trialEndsAt: s.trialEndsAt })) },
      invoices: { total: invoicesOverdue, items: invoiceRows.map((i) => ({ id: i.id, number: i.number, accountId: i.accountId, customer: customer(i.accountId), total: i.total, dueDate: i.dueDate, paymentStarted: Boolean(i.payLinkId) })) },
      tickets: {
        total: ticketsWaiting,
        items: ticketRows.map((t) => ({ id: t.id, code: ticketCode(t.number), subject: t.subject, accountId: t.accountId, customer: customer(t.accountId), priority: t.priority, assigned: Boolean(t.assignedOperatorId), createdAt: t.createdAt })),
      },
      approvals: {
        total: approvalsWaiting,
        items: approvalRows.map((a) => ({
          id: a.id, kindWord: KIND_WORDS[a.kind] || a.kind, summary: a.summary,
          accountId: a.accountId, customer: customer(a.accountId), askedBy: asker.get(a.requestedBy) || 'A colleague',
          createdAt: a.createdAt, expiresAt: a.expiresAt,
          ...approvalReview(a.requestedBy, req.auth!.userId, res.locals.operatorRole, 'PENDING'),
        })),
      },
      payments: {
        total: paymentsFailed,
        items: paymentRows.map((p) => ({ id: p.id, what: paymentEventWords(p.type), accountId: p.accountId, customer: customer(p.accountId), amount: p.amount, detail: p.detail, at: p.receivedAt })),
      },
      renewals: {
        total: renewalsDue,
        items: renewalRows.map((r) => ({
          accountId: r.accountId,
          customer: customer(r.accountId),
          renewsAt: r.currentPeriodEnd,
          interval: r.billingInterval,
          /* What the next period costs before GST: the list price once the offer has run out by then. */
          amount: suspendedRenewals.some(a => a.id === r.accountId) ? null : nextPlanAmount(r, at),
          lastActiveAt: lastSeen.get(r.accountId) || null,
        })),
      },
      quiet: {
        total: quietAll.length,
        items: quietRows.map((x) => ({
          accountId: x.accountId,
          customer: customer(x.accountId),
          lastActiveAt: x.lastActiveAt,
          /* What they pay a month before GST: a yearly plan divided by twelve. */
          monthly: x.periodAmount == null ? null : x.billingInterval === 'year' ? Math.round(x.periodAmount / 12) : x.periodAmount,
        })),
      },
      stalled: {
        total: stalledAll.length,
        items: stalledRows.map((x) => ({ trialDeclined: declined.has(x.accountId), accountId: x.accountId, customer: customer(x.accountId), signedUpAt: x.createdAt, trialEndsAt: x.trialEndsAt, lastActiveAt: x.lastActiveAt })),
      },
    };
    res.json({ marks, staffChecks, demoPricingStatus: pricing, newDemos, demosToday, followUpsDue, trialsEnding, failedPayments, failedEmails, suspended, overdue, alertsOpen, alertsCritical, ticketsOpen, approvalsWaiting, invoicesOverdue, renewalsDue, ticketsOverADay, yesterday, work });
  }),
);

/* ------------------------------------------------------------ queue marks */

/**
 * Two marks on a row of the Home queue. "Mine": one staff member is on it, and everybody sees who,
 * so two people do not call the same customer. "Not today": the row leaves that staff member's own
 * list until the next morning (India time); nobody else's list changes. Neither changes the customer
 * or the work itself, so neither is in the staff audit log.
 */
const QUEUE_KEY = /^(trials|invoices|tickets|approvals|payments|renewals|quiet|stalled):[A-Za-z0-9_-]{1,64}$/;
const markBody = z.object({ key: z.string().regex(QUEUE_KEY, 'That is not a row of the queue.'), kind: z.enum(['MINE', 'LATER']), reviewedMark: z.string().min(1).max(100).optional() });
/** A "Mine" nobody released is forgotten after two weeks: the row it was on is long gone. */
const MINE_KEPT = 14 * DAY;

async function queueMarks(userId: string, now: number) {
  const rows = await platformPrisma.opsQueueMark.findMany({
    where: { OR: [{ kind: 'MINE', createdAt: { gte: new Date(now - MINE_KEPT) } }, { kind: 'LATER', operatorUserId: userId, until: { gt: new Date(now) } }] },
    // For any duplicates left by an earlier concurrent write, show the newest holder.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, key: true, kind: true, operatorUserId: true },
  });
  const holders = [...new Set(rows.filter((r) => r.kind === 'MINE').map((r) => r.operatorUserId))];
  const names = new Map((holders.length ? await platformPrisma.user.findMany({ where: { id: { in: holders } }, select: { id: true, fullName: true, email: true } }) : []).map((u) => [u.id, u.fullName || u.email]));
  const mine: Record<string, { name: string; me: boolean; markId: string }> = {};
  for (const r of rows) if (r.kind === 'MINE') mine[r.key] = { markId: r.id, name: names.get(r.operatorUserId) || 'A colleague', me: r.operatorUserId === userId };
  return { mine, later: rows.filter((r) => r.kind === 'LATER').map((r) => r.key) };
}

/** Tomorrow at midnight in India: when a row put away today comes back. */
const nextMorning = (now: number) => new Date(new Date(`${new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00+05:30`).getTime() + DAY);

// A mark is a coordination hint, never a change to the underlying assignment.
function changeQueueMark(req: Request, res: Response) {
  return outsideTenant('ops: update a queue row', async () => {
    const parsed = markBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the fields.', code: 'INVALID' });
    const { key, kind, reviewedMark } = parsed.data;
    const userId = req.auth!.userId;
    const role = res.locals.operatorRole;
    const release = req.method === 'DELETE';
    const result = await platformPrisma.$transaction(async (tx) => {
      // Lock even when the row does not exist yet. Different private snoozes do not transfer ownership.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'ops-home:' + key}, 0))`;
      const now = Date.now();
      if (kind === 'LATER') {
        const identity = { key, kind, operatorUserId: userId };
        if (release) await tx.opsQueueMark.deleteMany({ where: identity });
        else await tx.opsQueueMark.upsert({
          where: { key_kind_operatorUserId: identity },
          create: { ...identity, until: nextMorning(now) },
          update: { until: nextMorning(now), createdAt: new Date(now) },
        });
        return 'ok';
      }

      if (!release && key.startsWith('approvals:')) {
        const approval = await tx.opsApproval.findUnique({
          where: { id: key.slice('approvals:'.length) }, select: { requestedBy: true, status: true, expiresAt: true },
        });
        if (!approval || approval.status !== 'PENDING' || approval.expiresAt.getTime() <= now) return 'changed';
        if (!approvalReview(approval.requestedBy, userId, role, approval.status).canDecide) return 'denied';
      }

      // No mark supplied means the operator saw an unclaimed row. A release
      // and re-claim by the same person is still a different decision.
      const current = await tx.opsQueueMark.findFirst({
        where: { key, kind, createdAt: { gte: new Date(now - MINE_KEPT) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, operatorUserId: true },
      });
      if (reviewedMark !== current?.id || (release && !current)) return 'changed';
      if (release && role !== 'SUPER_ADMIN' && current?.operatorUserId !== userId) return 'denied';
      await tx.opsQueueMark.deleteMany({ where: { key, kind } });
      if (!release) await tx.opsQueueMark.create({ data: { key, kind, operatorUserId: userId } });
      return 'ok';
    });
    if (result === 'changed') return res.status(409).json({ code: 'QUEUE_CHANGED', error: 'This row changed. Refresh Overview before taking it.' });
    if (result === 'denied') return res.status(403).json({ code: 'QUEUE_DENIED', error: 'You cannot take or release this row.' });
    const now = Date.now();
    await platformPrisma.opsQueueMark.deleteMany({ where: { OR: [{ kind: 'LATER', until: { lte: new Date(now) } }, { kind: 'MINE', createdAt: { lt: new Date(now - MINE_KEPT) } }] } });
    res.json({ marks: await queueMarks(userId, now) });
  });
}

opsRouter.post('/ops/home/marks', requireOperatorRole('SUPPORT', 'SALES', 'BILLING'), changeQueueMark);
opsRouter.delete('/ops/home/marks', requireOperatorRole('SUPPORT', 'SALES', 'BILLING'), changeQueueMark);

/* -------------------------------------------------------------- handover */

/** The handover note on Home (round 55): the newest, and who wrote it when. Every operator reads it. */
opsRouter.get('/ops/handover', (req, res) =>
  outsideTenant('ops: handover note', async () => {
    const row = await platformPrisma.opsHandoverNote.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!row) return res.json({ note: null });
    const who = await platformPrisma.user.findUnique({ where: { id: row.authorUserId }, select: { fullName: true, email: true } });
    res.json({ note: { id: row.id, body: row.body, at: row.createdAt, by: who?.fullName || who?.email || 'Staff', mine: row.authorUserId === req.auth!.userId } });
  }),
);

const handoverBody = z.object({ body: z.string().trim().min(3, 'Write what the next person should know.').max(2000, 'Keep it under 2,000 characters.') });

/** Write the handover note for the next shift. Any operator but Read-only; each note is kept, the newest shows. */
opsRouter.post('/ops/handover', requireOperatorRole('SUPPORT', 'SALES', 'BILLING'), (req, res) =>
  outsideTenant('ops: write the handover note', async () => {
    const parsed = handoverBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Write the note.', code: 'INVALID' });
    const row = await platformPrisma.opsHandoverNote.create({ data: { body: parsed.data.body, authorUserId: req.auth!.userId } });
    await audit(req, 'HANDOVER_WRITTEN', {}, { id: row.id, length: row.body.length });
    const who = await platformPrisma.user.findUnique({ where: { id: row.authorUserId }, select: { fullName: true, email: true } });
    res.status(201).json({ note: { id: row.id, body: row.body, at: row.createdAt, by: who?.fullName || who?.email || 'Staff', mine: true } });
  }),
);

/* ------------------------------------------------------------- operators */

/** Who works on the console, and who has been invited and not come in yet. Owners only. */
opsRouter.get('/ops/operators', requireOperatorRole(), (_req, res) =>
  outsideTenant('ops: operators', async () => {
    const rows = await platformPrisma.platformOperator.findMany({ orderBy: { createdAt: 'asc' }, include: { user: { select: { email: true, fullName: true, totpEnabledAt: true, lastLoginAt: true } } } });
    const boot = [...operatorUserIds()];
    const bootUsers = await platformPrisma.user.findMany({ where: { id: { in: boot } }, select: { id: true, email: true, fullName: true, totpEnabledAt: true, lastLoginAt: true } });
    const invites = await platformPrisma.operatorInvite.findMany({ where: { claimedAt: null, revokedAt: null }, orderBy: { createdAt: 'desc' } });
    res.json({
      bootstrap: bootUsers.map((u) => ({ userId: u.id, email: u.email, name: u.fullName, role: 'SUPER_ADMIN', authenticator: Boolean(u.totpEnabledAt), lastLoginAt: u.lastLoginAt })),
      operators: rows
        .filter((r) => !boot.includes(r.userId))
        .map((r) => ({ userId: r.userId, email: r.user.email, name: r.user.fullName, role: r.role, active: r.active, note: r.note, since: r.createdAt, authenticator: Boolean(r.user.totpEnabledAt), lastLoginAt: r.user.lastLoginAt })),
      invites: invites.map((i) => ({ id: i.id, email: i.email, role: i.role, note: i.note, since: i.createdAt })),
    });
  }),
);

const reasonField = z.string().trim().max(500).optional();
const addOperator = z.object({ email: z.string().trim().email(), role: z.enum(OPERATOR_ROLES as [string, ...string[]]), note: z.string().trim().max(200).optional(), reason: reasonField });
const OPS_URL = () => (process.env.OPS_URL || 'https://ops.clor.in').replace(/\/$/, '');
const ROLE_WORDS: Record<string, string> = { SUPER_ADMIN: 'Owner', SALES: 'Sales', SUPPORT: 'Support', BILLING: 'Finance', READ_ONLY: 'Read-only' };

/**
 * Invite a staff member by email. Owners only. Somebody who already signs in
 * to CLOR with that address is an operator at once; anybody else gets an
 * invitation, and becomes one the first time they open the console with that
 * address, confirmed. Either way they set up an authenticator before it opens.
 */
opsRouter.post('/ops/operators', requireOperatorRole(), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: add operator', async () => {
    const parsed = addOperator.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'An email and a role.' });
    const email = parsed.data.email.toLowerCase();
    const inviter = await platformPrisma.user.findUnique({ where: { id: req.auth!.userId }, select: { fullName: true, email: true } });
    const users = await platformPrisma.user.findMany({ where: { email: { equals: email, mode: 'insensitive' }, isActive: true }, select: { id: true } });
    if (users.length > 1) return res.status(409).json({ error: 'More than one sign-in uses that email. Ask engineering which one is the staff member.' });
    const mail = (invited: boolean) =>
      sendTemplate({
        templateKey: 'ops.staff_invited',
        to: email,
        transactional: true,
        relatedType: 'OperatorInvite',
        data: {
          inviterName: inviter?.fullName || inviter?.email || 'The CLOR owner',
          role: ROLE_WORDS[parsed.data.role] || parsed.data.role,
          opsUrl: OPS_URL(),
          firstStep: invited
            ? `First make your CLOR login with this address at ${(process.env.APP_URL || 'https://app.clor.in').replace(/\/$/, '')} and confirm it from the email we send.`
            : 'You already have a CLOR login with this address; use it.',
        },
      }).catch(() => null);
    if (users.length === 1) {
      const userId = users[0].id;
      if (userId === req.auth!.userId || operatorUserIds().has(userId)) return res.status(409).json({ error: 'This owner already has access.' });
      const pending = await platformPrisma.operatorInvite.findFirst({ where: { email, claimedAt: null, revokedAt: null } });
      if (pending) return res.status(409).json({ error: 'An invitation is pending. Withdraw it before inviting this address again.' });
      const role = parsed.data.role;
      // Inviting someone must never change a role or restore paused access.
      const added = await platformPrisma.platformOperator.createMany({
        data: [{ userId, role, note: parsed.data.note, createdByUserId: req.auth!.userId }],
        skipDuplicates: true,
      });
      if (!added.count) return res.status(409).json({ error: 'Already on staff. Manage their access from the staff list.' });
      await platformPrisma.operatorInvite.updateMany({ where: { email, claimedAt: null, revokedAt: null }, data: { claimedAt: new Date(), claimedByUserId: userId } });
      await audit(req, 'OPERATOR_ADDED', { userId }, { email, role, reason: parsed.data.reason || undefined });
      await mail(false);
      return res.status(201).json({ operator: { userId, role, active: true } });
    }
    const data = { email, role: parsed.data.role, note: parsed.data.note ?? null, invitedByUserId: req.auth!.userId };
    const created = await platformPrisma.operatorInvite.createMany({ data: [data], skipDuplicates: true });
    if (!created.count) {
      const reopened = await platformPrisma.operatorInvite.updateMany({
        where: { email, OR: [{ claimedAt: { not: null } }, { revokedAt: { not: null } }] },
        data: { ...data, claimedAt: null, claimedByUserId: null, revokedAt: null, createdAt: new Date() },
      });
      if (!reopened.count) return res.status(409).json({ error: 'An invitation is pending. Withdraw it before inviting this address again.' });
    }
    const invite = await platformPrisma.operatorInvite.findUniqueOrThrow({ where: { email } });
    await audit(req, 'OPERATOR_INVITED', {}, { email, role: invite.role, reason: parsed.data.reason || undefined });
    await mail(true);
    res.status(201).json({ invite: { id: invite.id, email, role: invite.role } });
  }),
);

/** Withdraw an invitation nobody has taken up. */
opsRouter.delete('/ops/operators/invites/:id', requireOperatorRole(), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: withdraw operator invite', async () => {
    const id = String(req.params.id);
    const done = await platformPrisma.operatorInvite.updateMany({ where: { id, claimedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!done.count) return res.status(404).json({ error: 'That invitation has already been taken up or withdrawn.' });
    const row = await platformPrisma.operatorInvite.findUnique({ where: { id }, select: { email: true } });
    await audit(req, 'OPERATOR_INVITE_REVOKED', {}, { email: row?.email, reason: typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : undefined });
    res.json({ withdrawn: true });
  }),
);

const changeOperator = z.object({ role: z.enum(OPERATOR_ROLES as [string, ...string[]]).optional(), active: z.boolean().optional(), reason: reasonField });

opsRouter.patch('/ops/operators/:userId', requireOperatorRole(), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: change operator', async () => {
    const userId = String(req.params.userId);
    if (userId === req.auth!.userId) return res.status(409).json({ error: 'Another owner changes your own access.' });
    if (operatorUserIds().has(userId)) return res.status(409).json({ error: 'Engineering manages this owner in server settings.' });
    const parsed = changeOperator.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the new role or the switch to change, and say why.' });
    const before = await platformPrisma.platformOperator.findUnique({ where: { userId } });
    if (!before) return res.status(404).json({ error: 'Not an operator (bootstrap operators are changed in the server settings).' });
    const { reason, ...data } = parsed.data;
    const row = await platformPrisma.platformOperator.update({ where: { userId }, data });
    await audit(req, 'OPERATOR_CHANGED', { userId }, { before: { role: before.role, active: before.active }, after: { role: row.role, active: row.active }, reason: reason || undefined });
    res.json({ operator: { userId, role: row.role, active: row.active } });
  }),
);

/** Take somebody off the console. Their CLOR login stays; the console is closed to them at once. */
opsRouter.delete('/ops/operators/:userId', requireOperatorRole(), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: remove operator', async () => {
    const userId = String(req.params.userId);
    if (userId === req.auth!.userId) return res.status(409).json({ error: 'Another owner removes you, not you.' });
    if (operatorUserIds().has(userId)) return res.status(409).json({ error: 'This owner is set by engineering in the server settings; ask them to remove it.' });
    const before = await platformPrisma.platformOperator.findUnique({ where: { userId }, include: { user: { select: { email: true } } } });
    if (!before) return res.status(404).json({ error: 'Not on the staff list.' });
    await platformPrisma.platformOperator.delete({ where: { userId } });
    await audit(req, 'OPERATOR_REMOVED', { userId }, { email: before.user.email, role: before.role, reason: typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : undefined });
    res.json({ removed: true });
  }),
);
