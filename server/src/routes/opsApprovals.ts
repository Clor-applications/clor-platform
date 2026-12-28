import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { DealError, unitWord } from '../services/pricing/deals.js';
import { DecisionUnavailable, EXPIRES_HOURS, KIND_WORDS, STATUS_WORDS, approvalReview, approvalSettings, canReviewApprovals, saveApprovalSettings, statusOf } from '../services/ops/approvals.js';
import { applyGrant, recordGrant, type Grant } from '../services/ops/grants.js';
import { accountNames, applyDeal, dealBody, discountShare, quoteFor } from './opsDeals.js';
import { audit } from './ops.js';

/**
 * Approvals on the operator console: what a colleague asked for that needs a
 * second person (services/ops/approvals.ts): a deal over the discount limit,
 * or apps given away by hand (a grant). Everyone on the console reads.
 * Billing and the owner approve or turn down, never their own request, each
 * with a fresh authenticator code; the person who asked can withdraw it. Only
 * the owner changes the limit.
 */
export const opsApprovalsRouter = Router();
opsApprovalsRouter.use('/ops/approvals', requireAuth, requireOperator);

const note = z.string().trim().max(500).optional();
// Only the prices and app names the requester reviewed. Never return the raw
// request payload, which also carries internal plan and quote references.
const amount = z.number().int().nonnegative();
const approvalTerms = z.object({
  status: z.enum(['active', 'trialing']),
  draftInvoice: z.boolean(),
  reviewedRenewal: amount.nullable(),
  quoteId: z.string().uuid().optional(),
  deadlineSource: z.enum(['quote', 'offer']).optional(),
  trialDays: z.number().nullable().optional(),
  startsOn: z.string().date().nullable().optional(),
  reviewedPrice: z.object({
    plan: z.object({ apps: z.array(z.string()), name: z.string(), unit: z.string() }),
    quantity: z.number().int().positive(),
    offer: z.object({ code: z.string(), words: z.string() }).nullable(),
    period: z.enum(['MONTHLY', 'YEARLY']),
    listAmount: amount, discount: amount, total: amount,
    tax: z.object({ amount }),
  }),
});

const SHOWN = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'FAILED'];

opsApprovalsRouter.get('/ops/approvals', (req, res) =>
  outsideTenant('ops: approvals', async () => {
    const want = typeof req.query.status === 'string' ? req.query.status : 'PENDING';
    const now = new Date();
    const target = z.string().trim().min(1).max(64).optional().safeParse(req.query.id);
    if (!target.success) return res.status(400).json({ error: 'Check the request reference.' });
    const byStatus =
      want === 'PENDING'
        ? { status: 'PENDING', expiresAt: { gt: now } }
        : want === 'EXPIRED'
          ? { OR: [{ status: 'EXPIRED' }, { status: 'PENDING', expiresAt: { lte: now } }] }
          : want === 'DONE'
            ? { status: { in: ['APPROVED', 'REJECTED', 'CANCELLED', 'FAILED'] } }
            : SHOWN.includes(want)
              ? { status: want }
              : {};
    const where = target.data ? { id: target.data } : byStatus;
    const page = z.coerce.number().int().min(0).max(10000).optional().safeParse(req.query.page);
    if (!page.success) return res.status(400).json({ error: 'Choose a valid page.' });
    const pageSize = page.data === undefined ? 200 : 50;
    const [rows, total] = await Promise.all([
      platformPrisma.opsApproval.findMany({ where, orderBy: [want === 'PENDING' ? { expiresAt: 'asc' } : { createdAt: 'desc' }, { id: 'asc' }], skip: (page.data ?? 0) * pageSize, take: pageSize }),
      platformPrisma.opsApproval.count({ where }),
    ]);
    const people = [...new Set(rows.flatMap((r) => [r.requestedBy, r.decidedBy]).filter(Boolean) as string[])];
    const [users, names, settings, waiting] = await Promise.all([
      platformPrisma.user.findMany({ where: { id: { in: people } }, select: { id: true, fullName: true, email: true } }),
      accountNames(rows.map((r) => r.accountId)),
      approvalSettings(),
      platformPrisma.opsApproval.count({ where: { status: 'PENDING', expiresAt: { gt: now } } }),
    ]);
    const who = new Map(users.map((u) => [u.id, u.fullName || u.email]));
    const me = req.auth!.userId;
    const role = res.locals.operatorRole as string;
    const mayReadTerms = canReviewApprovals(role);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      limit: settings.discountPercent,
      checkedAt: now, expiresHours: EXPIRES_HOURS,
      waiting, total, pageSize, page: page.data ?? 0,
      canChangeLimit: role === 'SUPER_ADMIN',
      approvals: rows.map((r) => {
        const status = statusOf(r, now);
        const terms = r.kind === 'DEAL' && mayReadTerms ? approvalTerms.safeParse(r.payload) : null;
        return {
          id: r.id,
          kind: r.kind,
          kindWord: KIND_WORDS[r.kind] || r.kind,
          accountId: r.accountId,
          customer: r.accountId ? names.get(r.accountId) || 'A customer' : null,
          summary: r.summary,
          terms: terms?.success ? {
            reviewedPrice: terms.data.reviewedPrice,
            units: unitWord(terms.data.reviewedPrice.plan.unit, terms.data.reviewedPrice.quantity),
            renewal: terms.data.reviewedRenewal,
            endsTrial: Boolean(terms.data.quoteId),
            deadlineSource: terms.data.deadlineSource,
            trialDays: terms.data.status === 'trialing' ? terms.data.trialDays : null,
            startsOn: terms.data.startsOn, draftInvoice: terms.data.draftInvoice,
          } : null,
          discountPercent: r.discountPercent,
          reason: r.reason,
          status,
          statusWord: STATUS_WORDS[status] || status,
          askedBy: who.get(r.requestedBy) || 'A colleague',
          ...approvalReview(r.requestedBy, me, role, status),
          decidedBy: r.decidedBy ? who.get(r.decidedBy) || 'A colleague' : null,
          decidedAt: r.decidedAt,
          decisionNote: r.decisionNote,
          result: r.result,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          canWithdraw: status === 'PENDING' && (r.requestedBy === me || role === 'SUPER_ADMIN'),
        };
      }),
    });
  }),
);

/** The request, if it can still be decided; otherwise the plain reason it cannot. */
type Opened = { error: string; status: number } | { a: NonNullable<Awaited<ReturnType<typeof platformPrisma.opsApproval.findUnique>>>; self: boolean };
async function open(id: string, me: string): Promise<Opened> {
  const a = await platformPrisma.opsApproval.findUnique({ where: { id } });
  if (!a) return { error: 'No such request.', status: 404 };
  const s = statusOf(a);
  if (s === 'EXPIRED') {
    if (a.status === 'PENDING') await platformPrisma.opsApproval.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
    return { error: `This request expired. Check the current terms with the customer before asking again.`, status: 409 };
  }
  if (s !== 'PENDING') return { error: `This request is already ${(STATUS_WORDS[s] || s).toLowerCase()}.`, status: 409 };
  return { a, self: a.requestedBy === me };
}

/** A grant as kept on the request (services/ops/grants.ts). */
const grantPayload = z.discriminatedUnion('route', [
  z.object({ route: z.literal('plan'), body: z.object({}).passthrough() }),
  z.object({ route: z.literal('apps'), body: z.object({ apps: z.array(z.string()).min(1), reason: z.string() }) }),
]);
/** The plan's version when it was asked; undefined on a request kept before it was recorded. */
const basedOnOf = (payload: unknown): string | null | undefined => {
  const b = (payload as { basedOn?: { subscriptionUpdatedAt?: unknown } } | null)?.basedOn;
  if (!b || typeof b !== 'object') return undefined;
  return typeof b.subscriptionUpdatedAt === 'string' ? b.subscriptionUpdatedAt : null;
};

opsApprovalsRouter.post('/ops/approvals/:id/approve', requireOperatorRole('BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: approve a request', async () => {
    const me = req.auth!.userId;
    const p = z.object({ note }).safeParse(req.body ?? {});
    if (!p.success) return res.status(400).json({ error: 'The note is at most 500 characters.' });
    const o = await open(String(req.params.id), me);
    if ('error' in o) return res.status(o.status).json({ error: o.error });
    if (o.self) return res.status(403).json({ error: 'Someone other than the person who asked must approve it.', code: 'SAME_PERSON' });
    const a = o.a;
    const isGrant = a.kind === 'GRANT';
    /*
     * A deal is priced again now: if the plan or offer changed since it was
     * asked, the approver would be approving numbers they did not see. Then it
     * is closed and asked again with the new figures. (A grant has no price
     * list to change; the plan's version is checked when it is applied.)
     */
    if (!isGrant) {
      try {
        const body = dealBody.parse(a.payload);
        if (a.accountId) {
          const q = await quoteFor(a.accountId, body);
          const now = Math.round(discountShare(q.deal));
          if (a.discountPercent != null && now !== a.discountPercent) {
            const why = `The price changed since it was asked: it now takes ${now}% off, not ${a.discountPercent}%.`;
            const closed = await platformPrisma.opsApproval.updateMany({ where: { id: a.id, status: 'PENDING', expiresAt: { gt: new Date() } }, data: { status: 'FAILED', decidedBy: me, decidedAt: new Date(), result: { error: why } } });
            if (!closed.count) return res.status(409).json({ error: 'This request changed. Check its current status.' });
            await audit(req, 'APPROVAL_FAILED', { accountId: a.accountId }, { approvalId: a.id, what: a.summary, reason: why }, { customerLog: false });
            return res.status(409).json({ error: `${why} Nothing was set. Ask again with the prices as they are now.`, code: 'PRICE_CHANGED' });
          }
        }
      } catch (e) {
        if (!(e instanceof DealError || e instanceof z.ZodError)) throw e;
        /* Applying it below says what is wrong and closes the request. */
      }
    }
    const approval = { id: a.id, reviewer: me, note: p.data.note || null };
    const asker = await platformPrisma.user.findUnique({ where: { id: a.requestedBy }, select: { fullName: true, email: true } });
    const askedBy = asker?.fullName || asker?.email || a.requestedBy;
    const basedOn = basedOnOf(a.payload);
    try {
      if (!a.accountId) throw new DealError('The request names no customer.', 409);
      if (isGrant) {
        const g = grantPayload.parse(a.payload) as Grant;
        /* One transaction: the plan, its apps, the entitlement and the switches, or none of them. */
        const r = await applyGrant(a.accountId, g, { basedOn, approval });
        await audit(req, 'APPROVAL_GRANTED', { accountId: a.accountId }, { approvalId: a.id, what: a.summary, askedBy, note: p.data.note || undefined }, { customerLog: false });
        await recordGrant(req, a.accountId, g, r, { askedBy, approvedAfterRequest: a.id });
        return res.json({ status: 'APPROVED', apps: (r.after?.items || []).map((i) => i.appCode).sort() });
      }
      const body = dealBody.parse(a.payload);
      const r = await applyDeal(a.accountId, body, me, {
        basedOn, approval, reviewedPrice: (a.payload as { reviewedPrice?: unknown }).reviewedPrice,
        reviewedRenewal: (a.payload as { reviewedRenewal?: unknown }).reviewedRenewal,
      });
      await audit(req, 'APPROVAL_GRANTED', { accountId: a.accountId }, { approvalId: a.id, what: a.summary, askedBy, note: p.data.note || undefined }, { customerLog: false });
      await audit(req, 'SUBSCRIPTION_DEAL_SET', { accountId: a.accountId }, { ...r.record, askedBy, approvedAfterRequest: a.id });
      if (body.draftInvoice) {
        await platformPrisma.opsApproval.update({
          where: { id: a.id },
          data: { result: { invoiceId: r.invoiceId, ...(r.invoiceProblem ? { invoiceProblem: 'The first invoice could not be drafted.' } : {}) } },
        });
      }
      res.json({ status: 'APPROVED', deal: r.deal, invoiceId: r.invoiceId, invoiceProblem: r.invoiceProblem });
    } catch (e) {
      const why = e instanceof DealError ? e.message : e instanceof z.ZodError ? 'The request could not be read.' : null;
      // An unexpected failure may follow a committed plan (e.g. while
      // recording a draft). Never label that plan as unchanged or retry it.
      if (e instanceof DecisionUnavailable) return res.status(409).json({ error: 'This request was decided, withdrawn or expired. Check its current status.' });
      if (!why) throw e;
      const failed = await platformPrisma.opsApproval.updateMany({
        where: { id: a.id, status: 'PENDING', expiresAt: { gt: new Date() } },
        data: { status: 'FAILED', decidedBy: me, decidedAt: new Date(), decisionNote: approval.note, result: { error: why } },
      });
      if (!failed.count) return res.status(409).json({ error: 'This request changed. Check its current status.' });
      await audit(req, 'APPROVAL_FAILED', { accountId: a.accountId }, { approvalId: a.id, what: a.summary, reason: why }, { customerLog: false });
      res.status(409).json({ error: `The plan change was not applied. ${why}`, code: 'NOT_APPLIED' });
    }
  }),
);

opsApprovalsRouter.post('/ops/approvals/:id/reject', requireOperatorRole('BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: turn down a request', async () => {
    const me = req.auth!.userId;
    const p = z.object({ note: z.string().trim().min(3, 'Say why, in a sentence.').max(500) }).safeParse(req.body ?? {});
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message || 'Say why, in a sentence.' });
    const o = await open(String(req.params.id), me);
    if ('error' in o) return res.status(o.status).json({ error: o.error });
    if (o.self) return res.status(403).json({ error: 'You asked for this. Withdraw it instead.', code: 'SAME_PERSON' });
    const done = await platformPrisma.opsApproval.updateMany({ where: { id: o.a.id, status: 'PENDING', expiresAt: { gt: new Date() } }, data: { status: 'REJECTED', decidedBy: me, decidedAt: new Date(), decisionNote: p.data.note } });
    if (!done.count) return res.status(409).json({ error: 'This request changed or expired. Check its current status.' });
    await audit(req, 'APPROVAL_REJECTED', { accountId: o.a.accountId }, { approvalId: o.a.id, what: o.a.summary, note: p.data.note }, { customerLog: false });
    res.json({ status: 'REJECTED' });
  }),
);

opsApprovalsRouter.post('/ops/approvals/:id/withdraw', (req, res) =>
  outsideTenant('ops: withdraw a request', async () => {
    const me = req.auth!.userId;
    const o = await open(String(req.params.id), me);
    if ('error' in o) return res.status(o.status).json({ error: o.error });
    if (!o.self && res.locals.operatorRole !== 'SUPER_ADMIN') return res.status(403).json({ error: 'Only the person who asked can withdraw it.' });
    const done = await platformPrisma.opsApproval.updateMany({ where: { id: o.a.id, status: 'PENDING', expiresAt: { gt: new Date() } }, data: { status: 'CANCELLED', decidedBy: me, decidedAt: new Date() } });
    if (!done.count) return res.status(409).json({ error: 'This request changed or expired. Check its current status.' });
    await audit(req, 'APPROVAL_WITHDRAWN', { accountId: o.a.accountId }, { approvalId: o.a.id, what: o.a.summary }, { customerLog: false });
    res.json({ status: 'CANCELLED' });
  }),
);

/** The limit: a deal taking off more than this share of the list price needs a second person. Owner only. */
opsApprovalsRouter.put('/ops/approvals/settings', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: approval limit', async () => {
    const p = z.object({ discountPercent: z.number().int().min(0).max(90), reason: z.string().trim().min(3, 'Say why, in a sentence.').max(500) }).safeParse(req.body ?? {});
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.path[0] === 'reason' ? 'Say why, in a sentence.' : 'The limit is a whole percent from 0 to 90.' });
    const before = await approvalSettings();
    const after = await saveApprovalSettings(p.data.discountPercent, req.auth!.userId);
    await audit(req, 'APPROVAL_LIMIT_CHANGED', {}, { from: `${before.discountPercent}%`, to: `${after.discountPercent}%`, reason: p.data.reason });
    res.json(after);
  }),
);
