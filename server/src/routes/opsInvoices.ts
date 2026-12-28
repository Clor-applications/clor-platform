import { workOwners } from '../services/ops/workOwners.js';
import { Router } from 'express';
import { adjustSubscriptionCredits, availableSubscriptionCredits, mayUseSubscriptionCredits, subscriptionCredits } from '../billing/subscriptionCredits.js';
import type { Request, Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { paymentTestLimiter } from '../middleware/rateLimit.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { PaymentsError } from '../billing/providers.js';
import { taxSetting } from '../services/pricing/settings.js';
import { createDraft, deleteDraft, getInvoice, invoiceSettlement, isOverdue, issueInvoice, listInvoices, markInvoicePaid, payToFor, suggestedLines, buyerFor, updateDraft, voidInvoice, INVOICE_STATUSES } from '../billing/invoices.js';
import { financialYear, formatNumber, invoicing, proposedReminders, reminderProblems, saveBooksLink, saveInvoicing } from '../billing/invoicing.js';
import { autoSend, booksChoices, sendToBooks, testBooks } from '../billing/booksConnector.js';
import { onlinePayment } from '../billing/payLinks.js';
import { invoiceSends, lastSends, recipientFor, sendInvoiceEmail, type SendKind, type SendResult } from '../billing/invoiceEmail.js';
import { followUps, recordFollowUp, querySchema as followUpQuery, updateSchema as followUpUpdate } from '../billing/renewalWork.js';
import { renewalPrices } from '../billing/renewalPricing.js';
import { dueRenewals, RENEWAL_PAGE_SIZE, runRenewals } from '../billing/renewals.js';
import { reminderForecast, reminderRevision, reviewReminders } from '../billing/invoiceReminders.js';
import { changesFor, saveSelfServe, selfServeSettings, takeBack } from '../billing/selfServe.js';
import { activeAddOns } from '../billing/addOns.js';
import { endAddOn } from '../billing/selfServeApps.js';
import { appName } from '../services/pricing/engine.js';
import { accountNames } from './opsDeals.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { audit } from './ops.js';
import { certificateReceived, certificatesDue, listVendorDocuments, proformaToInvoice, recentProformas, removeVendorDocument, saveVendorDocument, vendorDocumentFile } from '../billing/round67.js';

/**
 * CLOR's invoices to its customers, in the operator console (Money,
 * Invoices), and how they are numbered and where they go (Money, Invoice
 * settings: numbering, wording, the CLOR Books connector).
 *
 * Reading is for any operator. Every change is for the BILLING role with a
 * fresh authenticator code (step-up), and goes on the operator log. Test
 * connection is BILLING without step-up: it writes nothing.
 *
 * Emailing an invoice to the customer (billing/invoiceEmail.ts) is a change
 * like the others: issuing sends the first email when the console asks for it, and
 * Send again and Remind are their own routes. Issuing never fails because the
 * email did: the answer says `emailed: false` and why.
 */
export const opsInvoicesRouter = Router();
opsInvoicesRouter.use(['/ops/invoices', '/ops/invoicing', '/ops/credits'], requireAuth, requireOperator);

const refused = (res: Response, e: unknown) => {
  if (!(e instanceof PaymentsError)) throw e;
  return res.status(e.status).json({ error: e.message, problems: e.problems });
};
const BILLING = [requireOperatorRole('BILLING'), requireOperatorStepUp] as const;

const adjustment = z.object({
  id: z.uuid(), kind: z.enum(['GRANT', 'REMOVE']), amount: z.number().int().positive().max(1_00_00_000_00),
  reason: z.string().trim().min(3).max(500),
});
opsInvoicesRouter.get('/ops/credits/:accountId', (req, res) =>
  outsideTenant('ops: read subscription credits', async () => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      res.json(await subscriptionCredits(String(req.params.accountId)));
    } catch (error) {
      return refused(res, error);
    }
  }),
);
opsInvoicesRouter.post('/ops/credits/:accountId', ...BILLING, (req, res) =>
  outsideTenant('ops: adjust subscription credits', async () => {
    const parsed = adjustment.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid credit amount and a reason.' });
    const accountId = String(req.params.accountId);
    try {
      const { entry, repeated } = await adjustSubscriptionCredits({ ...parsed.data, accountId, operatorUserId: req.auth!.userId });
      if (!repeated) await audit(req, 'SUBSCRIPTION_CREDIT_ADJUSTED', { accountId },
        { entryId: entry.id, amount: entry.amount, reason: entry.reason }, { customerLog: false });
      res.status(repeated ? 200 : 201).json(await subscriptionCredits(accountId));
    } catch (error) {
      return refused(res, error);
    }
  }),
);


/** The whole of one invoice for the console, with the account's name and what may be done next. */
async function full(id: string) {
  const inv = await getInvoice(id);
  const account = await outsideTenant('ops: an invoice’s account', () => platformPrisma.account.findUnique({ where: { id: inv.accountId }, select: { id: true, name: true, code: true } }));
  /* A draft shows the way to pay it would carry, from today's Payments settings. */
  const payTo = inv.status === 'DRAFT' ? await payToFor(inv.total, 'Draft') : inv.payTo;
  /* Who the last email went to, and who the next one would go to (null: no email on the invoice and no owner to tell). */
  const last = (await lastSends([inv.id])).get(inv.id);
  const emailTo = inv.status === 'PAID' || inv.status === 'VOID' ? null : ((await recipientFor(inv))?.email ?? null);
  const creditBalance = inv.status === 'DRAFT' && mayUseSubscriptionCredits(inv) ? await availableSubscriptionCredits(inv.accountId) : null;
  return { ...inv, ...await invoiceSettlement(inv), checkingPayment: Boolean(inv.paymentReviewId), payTo: inv.paymentReviewId ? null : payTo, account, creditBalance, overdue: !inv.paymentReviewId && isOverdue(inv), sentTo: last?.sentTo ?? null, lastSentAt: last?.lastSentAt ?? null, emailTo };
}

/** What an attempt to email an invoice came to, in the words the console shows. Never throws. */
async function emailOutcome(req: Request, id: string, kind: SendKind, expectedEmail?: string): Promise<{ emailed: boolean; emailedTo: string | null; emailError: string | null; email: SendResult | null }> {
  try {
    const r = await sendInvoiceEmail(id, { kind, expectedEmail, userId: req.auth!.userId, audit: (action, accountId, detail) => audit(req, action, { accountId }, detail) });
    if (!r.sent) return { emailed: false, emailedTo: r.to, emailError: r.skipped === 'ALREADY_SENT' ? 'This invoice was emailed already.' : 'Reminders are turned off for this invoice.', email: r };
    /* The mail server refused it for now: the outbox tries again by itself, so it is not sent a second time here. */
    if (r.delivery === 'FAILED') return { emailed: false, emailedTo: r.to, emailError: 'The mail server did not take it just now. CLOR tries again by itself; see Email, Log before sending another.', email: r };
    return { emailed: true, emailedTo: r.to, emailError: null, email: r };
  } catch (e) {
    if (e instanceof PaymentsError) return { emailed: false, emailedTo: null, emailError: e.message, email: null };
    console.error('[ops.invoices] email failed:', e instanceof Error ? e.message : e);
    return { emailed: false, emailedTo: null, emailError: 'The email could not be sent. Send it again from the invoice.', email: null };
  }
}

opsInvoicesRouter.get('/ops/invoices', (req, res) =>
  outsideTenant('ops: invoices', async () => {
    const q = req.query as Record<string, string | undefined>;
    const list = await listInvoices({ status: q.status, accountId: q.accountId, before: q.before, beforeId: q.beforeId });
    /* The emails about each invoice on this page: who the last went to, and where its reminders stand. */
    const ids = list.invoices.map((i) => i.id);
    const [last, state] = await Promise.all([lastSends(ids), ids.length ? platformPrisma.billingInvoice.findMany({ where: { id: { in: ids } }, select: { id: true, lastRemindedAt: true, reminderCount: true, remindersOff: true } }) : []]);
    const stateOf = new Map(state.map((x) => [x.id, x]));
    const invoices = list.invoices.map((i) => ({
      ...i,
      sentTo: last.get(i.id)?.sentTo ?? null,
      lastSentAt: last.get(i.id)?.lastSentAt ?? null,
      lastRemindedAt: stateOf.get(i.id)?.lastRemindedAt ?? null,
      reminderCount: stateOf.get(i.id)?.reminderCount ?? 0,
      remindersOff: stateOf.get(i.id)?.remindersOff ?? false,
    }));
    res.json({ ...list, invoices, statuses: INVOICE_STATUSES });
  }),
);

/** To start a draft: who it is to and the lines the subscription suggests. */
opsInvoicesRouter.get('/ops/invoices/start', (req, res) =>
  outsideTenant('ops: start an invoice', async () => {
    const accountId = String(req.query.accountId || '');
    try {
      const [buyer, lines, gst] = await Promise.all([buyerFor(accountId), suggestedLines(accountId), taxSetting()]);
      res.json({ buyer, lines, gstRegistered: gst.registered });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoices/:id', (req, res) =>
  outsideTenant('ops: an invoice', async () => {
    try {
      res.set('Cache-Control', 'private, no-store').json(await full(String(req.params.id)));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

const line = z.object({ description: z.string().max(200), appCode: z.string().max(20).nullish(), quantity: z.number(), unitAmount: z.number() });
const buyer = z.object({ name: z.string().max(160).nullish(), gstin: z.string().max(20).nullish(), state: z.string().max(60).nullish(), address: z.string().max(400).nullish(), email: z.string().max(160).nullish() });
const reviewedAt = z.string().datetime();
const draftBody = z.object({
  accountId: z.string().max(40).optional(),
  lines: z.array(line).max(30).optional(),
  buyer: buyer.optional(),
  periodStart: z.string().max(10).nullish(),
  periodEnd: z.string().max(10).nullish(),
  note: z.string().max(600).nullish(),
  months: z.number().int().optional(),
});
const badBody = (res: Response) => res.status(400).json({ error: 'Check the invoice.', problems: ['Some of the details are too long or in the wrong form.'] });

opsInvoicesRouter.post('/ops/invoices', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: new invoice', async () => {
    const parsed = draftBody.safeParse(req.body);
    if (!parsed.success || !parsed.data.accountId) return badBody(res);
    try {
      const inv = await createDraft(parsed.data, req.auth!.userId);
      await audit(req, 'INVOICE_DRAFTED', { accountId: inv.accountId }, { invoiceId: inv.id, total: inv.total });
      res.status(201).json(await full(inv.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.patch('/ops/invoices/:id', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: change an invoice draft', async () => {
    const parsed = draftBody.extend({ reviewedAt: reviewedAt.optional() }).safeParse(req.body);
    if (!parsed.success) return badBody(res);
    try {
      const inv = await updateDraft(String(req.params.id), parsed.data, parsed.data.reviewedAt);
      await audit(req, 'INVOICE_DRAFT_CHANGED', { accountId: inv.accountId }, { invoiceId: inv.id, total: inv.total });
      res.json(await full(inv.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.delete('/ops/invoices/:id', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: discard an invoice draft', async () => {
    try {
      const inv = await getInvoice(String(req.params.id));
      const reviewed = reviewedAt.optional().safeParse(req.query.reviewedAt);
      if (!reviewed.success) return badBody(res);
      await deleteDraft(inv.id, reviewed.data ?? inv.updatedAt.toISOString());
      await audit(req, 'INVOICE_DRAFT_DISCARDED', { accountId: inv.accountId }, { invoiceId: inv.id });
      res.json({ ok: true });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/**
 * Issue, and email the customer when `email` is true. Asked for, never assumed: a console that
 * does not send the field (the one live before the drawer had its box) must not start mailing
 * customers the day this is deployed. The email failing never undoes or fails the issue.
 */
const recipient = z.string().min(1).max(320);
const issueBody = z.object({
  email: z.boolean().optional(),
  creditTotal: z.number().int().positive().optional(),
  review: z.object({ updatedAt: reviewedAt, total: z.number().int().nonnegative(), emailTo: recipient.nullable() }).strict().optional(),
}).refine(({ email, creditTotal, review }) => (!email || creditTotal === undefined) && (!review || Boolean(email) === Boolean(review.emailTo)));
opsInvoicesRouter.post('/ops/invoices/:id/issue', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: issue an invoice', async () => {
    const parsed = issueBody.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Say whether to email the customer: yes or no.' });
    try {
      const id = String(req.params.id);
      const { review, creditTotal } = parsed.data;
      const expectedEmail = review?.emailTo ?? undefined;
      if (expectedEmail && (await recipientFor(await getInvoice(id)))?.email !== expectedEmail)
        throw new PaymentsError('The recipient changed. Check the current email address before issuing.', 409);
      const inv = await issueInvoice(id, req.auth!.userId, { creditTotal, review });
      await audit(req, 'INVOICE_ISSUED', { accountId: inv.accountId }, { invoiceId: inv.id, number: inv.number, total: inv.total, ...(parsed.data.creditTotal ? { paidWithCredits: true } : {}) });
      const books = await autoSend(inv.id);
      const mail = parsed.data.email !== true ? { emailed: false, emailedTo: null, emailError: null } : await emailOutcome(req, inv.id, 'ISSUED', expectedEmail).then(({ email, ...m }) => ({ ...m, delivery: email?.sent ? email.delivery : null }));
      res.json({ ...(await full(inv.id)), books, ...mail });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/** Send the invoice to the customer again (a copy of the first email), or remind them to pay. Only while it is issued and unpaid. */
const byHand = (kind: 'RESEND' | 'REMINDER') => (req: Request, res: Response) =>
  outsideTenant('ops: email an invoice', async () => {
    try {
      const id = String(req.params.id);
      const expected = recipient.optional().safeParse(req.body?.expectedEmail);
      if (!expected.success) return badBody(res);
      const r = await sendInvoiceEmail(id, { kind, expectedEmail: expected.data, userId: req.auth!.userId, audit: (action, accountId, detail) => audit(req, action, { accountId }, detail) });
      /* By hand, nothing is skipped: it is sent, or refused above with the reason. */
      if (!r.sent) return res.status(409).json({ error: 'This was sent already.' });
      const failed = r.delivery === 'FAILED';
      res.json({
        ...(await full(id)),
        emailed: !failed,
        emailedTo: r.to,
        emailError: failed ? 'The mail server did not take it just now. CLOR tries again by itself; see Email, Log before sending another.' : null,
        send: { id: r.sendId, kind: r.kind, template: r.template, outboxId: r.outboxId, delivery: r.delivery },
      });
    } catch (e) {
      return refused(res, e);
    }
  });
opsInvoicesRouter.post('/ops/invoices/:id/send', ...BILLING, byHand('RESEND'));
opsInvoicesRouter.post('/ops/invoices/:id/remind', ...BILLING, byHand('REMINDER'));

/**
 * Stop, or start again, the automatic reminders for one invoice (billing/invoiceReminders.ts).
 * A reminder sent by hand is not stopped by it.
 */
const remindersBody = z.object({ off: z.boolean() }).strict();
opsInvoicesRouter.post('/ops/invoices/:id/reminders', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: an invoice’s automatic reminders', async () => {
    const parsed = remindersBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Say whether reminders are off for this invoice: yes or no.' });
    try {
      const inv = await getInvoice(String(req.params.id));
      await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { remindersOff: parsed.data.off } });
      await audit(req, parsed.data.off ? 'INVOICE_REMINDERS_STOPPED' : 'INVOICE_REMINDERS_RESUMED', { accountId: inv.accountId }, { invoiceId: inv.id, number: inv.number, off: parsed.data.off });
      res.json(await full(inv.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/** Every email about this invoice, newest first. */
opsInvoicesRouter.get('/ops/invoices/:id/sends', (req, res) =>
  outsideTenant('ops: an invoice’s emails', async () => {
    try {
      const inv = await getInvoice(String(req.params.id));
      res.set('Cache-Control', 'private, no-store').json({ sends: await invoiceSends(inv.id), lastRemindedAt: inv.lastRemindedAt, reminderCount: inv.reminderCount, remindersOff: inv.remindersOff });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

const paidBody = z.object({
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/-]{6,40}$/),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().int().positive().max(1_00_00_000_00).nullish(),
  /* Round 67: tax the customer deducted at source, in paise. */
  tdsDeducted: z.number().int().min(0).max(1_00_00_000_00).nullish(),
  /* Short of the invoice on purpose: CLOR agreed to take less (billing/invoices.ts markInvoicePaid). */
  acceptShort: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
});
opsInvoicesRouter.post('/ops/invoices/:id/mark-paid', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: mark an invoice paid', async () => {
    const parsed = paidBody.safeParse(req.body);
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] || '');
      const say: Record<string, string> = { reference: 'Enter the UTR or bank reference: 6 to 40 letters and digits.', paidOn: 'Enter the date the money arrived.', amount: 'Enter the amount received, in rupees.', tdsDeducted: 'Enter the TDS deducted, in rupees.' };
      return res.status(400).json({ error: say[field] || 'Check the payment details.' });
    }
    const paidOn = new Date(`${parsed.data.paidOn}T00:00:00+05:30`);
    if (!Number.isFinite(+paidOn) || new Date(+paidOn + 19800000).toISOString().slice(0, 10) !== parsed.data.paidOn)
      return res.status(400).json({ error: 'Enter a valid payment date.' });
    if (paidOn.getTime() > Date.now()) return res.status(400).json({ error: 'The date the money arrived cannot be in the future.' });
    try {
      const r = await markInvoicePaid(String(req.params.id), { reference: parsed.data.reference, paidOn, amount: parsed.data.amount ?? null, tdsDeducted: parsed.data.tdsDeducted ?? null, acceptShort: parsed.data.acceptShort === true, note: parsed.data.note }, req.auth!.userId);
      if ('reviewId' in r) {
        await audit(req, 'INVOICE_ADJUSTMENT_REQUESTED', { accountId: r.invoice.accountId }, {
          invoiceId: r.invoice.id, eventId: r.reviewId, shortBy: r.shortBy, amount: parsed.data.amount, note: parsed.data.note,
        });
        return res.status(202).json({ ...(await full(r.invoice.id)), reviewId: r.reviewId, paymentDetail: r.detail });
      }
      await audit(req, 'INVOICE_MARKED_PAID', { accountId: r.invoice.accountId }, { invoiceId: r.invoice.id, number: r.invoice.number, amount: r.invoice.paidAmount, tdsDeducted: r.invoice.tdsDeducted ?? null, reference: r.invoice.paymentReference, paidUntil: r.paidUntil, shortBy: r.shortBy || null });
      res.json({ ...(await full(r.invoice.id)), paidUntil: r.paidUntil, paymentDetail: r.detail });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

const voidBody = z.object({ reason: z.string().trim().min(3).max(300) });
opsInvoicesRouter.post('/ops/invoices/:id/void', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: cancel an invoice', async () => {
    const parsed = voidBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Say why it is cancelled, in a few words.' });
    try {
      const inv = await voidInvoice(String(req.params.id), parsed.data.reason, req.auth!.userId);
      await audit(req, 'INVOICE_CANCELLED', { accountId: inv.accountId }, { invoiceId: inv.id, number: inv.number, reason: parsed.data.reason });
      res.json(await full(inv.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.post('/ops/invoices/:id/books', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: send an invoice to Books', async () => {
    try {
      const r = await sendToBooks(String(req.params.id));
      const inv = await getInvoice(String(req.params.id));
      await audit(req, 'INVOICE_SENT_TO_BOOKS', { accountId: inv.accountId }, { invoiceId: inv.id, number: inv.number, ok: r.ok });
      res.json({ ...(await full(inv.id)), books: r });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/* ------------------------------------------------------- Invoice settings */

opsInvoicesRouter.get('/ops/invoicing', (_req, res) =>
  outsideTenant('ops: invoice settings', async () => {
    const [s, gst] = await Promise.all([invoicing(), taxSetting()]);
    const fy = financialYear(new Date());
    const manual = await platformPrisma.paymentProvider.findUnique({ where: { code: 'manual' }, select: { enabled: true } });
    const booksOrg = s.books.orgId ? await platformPrisma.org.findUnique({ where: { id: s.books.orgId }, select: { name: true } }) : null;
    const booksAccount = s.books.accountId ? await platformPrisma.account.findUnique({ where: { id: s.books.accountId }, select: { name: true, code: true } }) : null;
    const booksBranch = s.books.branchId ? await platformPrisma.branch.findUnique({ where: { id: s.books.branchId }, select: { branchName: true } }) : null;
    res.set('Cache-Control', 'private, no-store').json({
      prefix: s.prefix,
      dueDays: s.dueDays,
      footer: s.footer,
      address: s.address,
      financialYear: fy,
      nextNumber: formatNumber(s.prefix, fy, (s.counters[fy] || 0) + 1),
      nextNumberValue: (s.counters[fy] || 0) + 1,
      gst: { registered: gst.registered, gstin: gst.gstin, legalName: gst.legalName, sac: gst.sac, ratePercent: gst.ratePercent },
      manualPayments: Boolean(manual?.enabled),
      renewals: s.renewals,
      /* Automatic reminders, and how many invoices they would mail today: as saved, and if they were on. */
      reminders: s.reminders, reminderRevision: reminderRevision(s.reminders),
      /* Seats customers add themselves (billing/selfServe.ts): off until switched on here. */
      selfServe: await selfServeSettings(),
      ...(await reminderForecast(s.reminders)),
      online: await onlinePayment(),
      books: { ...s.books, accountName: booksAccount?.name || null, accountCode: booksAccount?.code || null, companyName: booksOrg?.name || null, branchName: booksBranch?.branchName || null },
    });
  }),
);

const settingsBody = z.object({ prefix: z.string().max(10).optional(), dueDays: z.number().int().optional(), footer: z.string().max(600).nullish(), address: z.string().max(400).nullish(), nextNumber: z.number().int().nullish(), renewalsOn: z.boolean().optional(),
  renewalDaysBefore: z.number().int().optional(),
  /* The lists and the cap are checked in saveInvoicing, which says what is wrong in a sentence. */
  remindersOn: z.boolean().optional(),
  reminderDaysBefore: z.array(z.number()).max(50).optional(),
  reminderOnDueDate: z.boolean().optional(),
  reminderDaysAfter: z.array(z.number()).max(50).optional(),
  reminderCap: z.number().optional(),
  reminderReview: z.string().length(64).optional(),
});
const previewBody = settingsBody.pick({
  remindersOn: true, reminderDaysBefore: true, reminderOnDueDate: true, reminderDaysAfter: true, reminderCap: true,
}).extend({ revision: z.string().length(64) }).strict();

opsInvoicesRouter.post('/ops/invoicing/reminders/preview', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: review the invoice reminder schedule', async () => {
    const parsed = previewBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the reminder settings.' });
    const problems = reminderProblems(parsed.data);
    if (problems.length) return res.status(400).json({ error: 'Check the invoice settings.', problems });
    const { reminders } = await invoicing();
    if (reminderRevision(reminders) !== parsed.data.revision)
      return res.status(409).json({ error: 'Another person changed the reminder settings. Reload the schedule before continuing.' });
    const proposed = proposedReminders(reminders, parsed.data);
    res.set('Cache-Control', 'private, no-store').json(await reviewReminders(reminders, proposed));
  }),
);

opsInvoicesRouter.put('/ops/invoicing', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: save invoice settings', async () => {
    const parsed = settingsBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the invoice settings.' });
    try {
      const { reminderReview, ...input } = parsed.data;
      const saved = await saveInvoicing(input, req.auth!.userId, reminderReview ?? '');
      /* Switching the automatic reminders on or off is on the log in so many words: it decides whether customers are written to. */
      await audit(req, 'INVOICE_SETTINGS_CHANGED', {}, { changed: Object.keys(input), ...(parsed.data.remindersOn !== undefined ? { remindersOn: saved.reminders.on, remindersSince: saved.reminders.since } : {}) });
      res.json({ ok: true });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/* ------------------------------------------- Seats customers add themselves */

const selfServeBody = z.object({ on: z.boolean().optional(), maxPerChange: z.number().int().optional(), payDays: z.number().int().optional() });
opsInvoicesRouter.put('/ops/self-serve', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: save self-serve seats', async () => {
    const parsed = selfServeBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the settings.' });
    try {
      const was = await selfServeSettings();
      const saved = await saveSelfServe(parsed.data, req.auth!.userId);
      /* Switching it on lets customers raise invoices to themselves: on the log in so many words. */
      await audit(req, 'SELF_SERVE_SEATS_CHANGED', {}, { on: saved.on, maxPerChange: saved.maxPerChange, payDays: saved.payDays, ...(was.on !== saved.on ? { switched: saved.on ? 'on' : 'off' } : {}) });
      res.json({ selfServe: saved });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/** The seats this customer added themselves, newest first. */
opsInvoicesRouter.get('/ops/accounts/:id/seat-changes', (req, res) =>
  outsideTenant('ops: seat changes', async () => {
    const id = String(req.params.id);
    const [changes, addOns] = await Promise.all([changesFor(id, 50), activeAddOns(id)]);
    res.json({ changes, addOns: addOns.map((a) => ({ id: a.id, appCode: a.appCode, appName: appName(a.appCode), planName: a.planName, unit: a.unit, quantity: a.quantity, listAmount: a.listAmount, since: a.createdAt })) });
  }),
);

/** Take back seats or an app a customer added and has not paid for: the invoice is cancelled and the addition comes off. */
opsInvoicesRouter.post('/ops/seat-changes/:id/cancel', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: take seats back', async () => {
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 3) return res.status(400).json({ error: 'Say why, for the customer’s record.' });
    const c = await platformPrisma.subscriptionChange.findUnique({ where: { id: String(req.params.id) } });
    if (!c) return res.status(404).json({ error: 'No such change.' });
    if (c.status !== 'OPEN') return res.status(409).json({ error: 'Only an addition waiting to be paid can be taken back.' });
    try {
      const done = await takeBack(c.id, 'CANCELLED', `Taken back by CLOR: ${reason}`.slice(0, 500), req.auth!.userId);
      if (!done) return res.status(409).json({ error: `The invoice was paid a moment ago, so ${c.kind === 'APP' ? 'the app stays' : 'the seats stay'}.` });
      await audit(req, c.kind === 'APP' ? 'APP_ADDON_TAKEN_BACK' : 'SEATS_TAKEN_BACK', { accountId: c.accountId }, c.kind === 'APP' ? { app: c.appCode, reason } : { seats: c.added, reason });
      res.json({ ok: true });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/** Take a paid app a customer added off their plan again. No refund is made here. */
opsInvoicesRouter.post('/ops/add-ons/:id/end', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: end an add-on', async () => {
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 3) return res.status(400).json({ error: 'Say why, for the customer’s record.' });
    const a = await platformPrisma.subscriptionAddOn.findUnique({ where: { id: String(req.params.id) } });
    if (!a) return res.status(404).json({ error: 'No such app on the plan.' });
    try {
      const done = await endAddOn(a.id, `Taken off by CLOR: ${reason}`.slice(0, 500), req.auth!.userId);
      if (!done) return res.status(409).json({ error: 'That app is already off the plan.' });
      await audit(req, 'APP_ADDON_ENDED', { accountId: a.accountId }, { app: a.appCode, reason });
      res.json({ ok: true });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

/** Renewals coming up in the next 30 days, and whether each one's invoice is out yet. */
opsInvoicesRouter.get('/ops/invoicing/follow-ups', (req, res) =>
  outsideTenant('ops: current renewal and trial follow-ups', async () => {
    const parsed = followUpQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Check the follow-up filter and page.' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await followUps(parsed.data, req.auth!.userId, ['SALES', 'BILLING', 'SUPER_ADMIN'].includes(res.locals.operatorRole)));
  }),
);

opsInvoicesRouter.get('/ops/invoicing/follow-ups/team', requireOperatorRole('SALES', 'BILLING'), (_req, res) =>
  outsideTenant('ops: eligible renewal owners', async () => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ team: await workOwners('renewal') });
  }),
);

opsInvoicesRouter.post('/ops/invoicing/follow-ups/:accountId', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: record renewal follow-up', async () => {
    const parsed = followUpUpdate.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the action, note and next contact date.' });
    try {
      res.json(await recordFollowUp(String(req.params.accountId), req.auth!.userId, parsed.data));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoicing/renewals', (req, res) =>
  outsideTenant('ops: renewals coming up', async () => {
    const page = z.coerce.number().int().min(0).max(100000).default(0).safeParse(req.query.page);
    if (!page.success) return res.status(400).json({ error: 'Choose a valid page.' });
    const s = await invoicing();
    const now = new Date();
    const rows = await dueRenewals(now, 30, undefined, false, { page: page.data });
    const subs = rows.slice(0, RENEWAL_PAGE_SIZE);
    const [titles, prices] = await Promise.all([accountNames(subs.map(sub => sub.accountId)), renewalPrices(subs, now)]);
    res.json({
      renewals: s.renewals,
      more: rows.length > subs.length,
      upcoming: prices.map(({ sub, name, code, inv, customer }) => ({
        accountId: sub.accountId,
        name: titles.get(sub.accountId) || name,
        code: code || null,
        planName: sub.planName,
        interval: sub.billingInterval,
        renewsOn: customer.date,
        version: sub.updatedAt.toISOString(),
        total: customer.total,
        invoice: inv ? { id: inv.id, number: inv.number, status: inv.status } : null,
        priceCheck: customer.priceCheck,
        covered: !inv && customer.total === 0,
        paused: customer.paused,
        dueNow: !inv && (customer.total ?? 0) > 0 && sub.currentPeriodEnd!.getTime() <= +now + s.renewals.daysBefore * 86_400_000,
      })),
    });
  }),
);

const renewalReview = z.object({
  reviewed: z.array(z.object({
    accountId: z.string().min(1).max(64), renewsOn: z.iso.date(), version: z.iso.datetime(), total: z.number().int().positive(),
  }).strict()).min(1).max(RENEWAL_PAGE_SIZE),
}).strict();

/** The manual action covers only the displayed accounts the operator confirmed. */
opsInvoicesRouter.post('/ops/invoicing/renewals/run', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: issue renewal invoices now', async () => {
    if (!req.body?.reviewed) return res.status(409).json({ error: 'Refresh Invoice settings and review the renewals before issuing.' });
    const parsed = renewalReview.safeParse(req.body);
    if (!parsed.success || new Set(parsed.data.reviewed.map(r => r.accountId)).size !== parsed.data.reviewed.length) {
      return res.status(400).json({ error: 'Check the selected renewals and try again.' });
    }
    const s = await invoicing();
    if (!s.renewals.on) return res.status(409).json({ error: 'Renewal invoices are turned off. Turn them on in Invoice settings first.' });
    try {
      const r = await runRenewals(new Date(), undefined, parsed.data);
      await audit(req, 'INVOICE_RENEWALS_RUN', {}, { reviewed: parsed.data.reviewed.length, issued: r.issued, skipped: r.skipped, failed: r.failed.length });
      res.json(r);
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoicing/books/choices', (req, res) =>
  outsideTenant('ops: Books companies', async () => {
    res.json({ accounts: await booksChoices(String(req.query.q || '')) });
  }),
);

const booksBody = z.object({ enabled: z.boolean().optional(), accountId: z.string().max(40).nullish(), orgId: z.string().max(40).nullish(), branchId: z.string().max(40).nullish(), autoSend: z.boolean().optional() });
opsInvoicesRouter.put('/ops/invoicing/books', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: save the CLOR Books connector', async () => {
    const parsed = booksBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the connector settings.' });
    try {
      const s = await saveBooksLink(parsed.data as any, req.auth!.userId);
      await audit(req, 'BOOKS_CONNECTOR_CHANGED', {}, { enabled: s.books.enabled, autoSend: s.books.autoSend, orgId: s.books.orgId });
      res.json({ ok: true });
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.post('/ops/invoicing/books/test', requireOperatorRole('BILLING'), ...paymentTestLimiter, (req: Request, res) =>
  outsideTenant('ops: test the CLOR Books connector', async () => {
    const r = await testBooks();
    await audit(req, 'BOOKS_CONNECTOR_TESTED', {}, { ok: r.ok });
    res.json(r);
  }),
);

/* ------------------------------------------------ round 67: TDS, proformas, vendor documents */

/** Paid invoices whose TDS certificate has not come in: the console chases them until it does. */
opsInvoicesRouter.get('/ops/invoicing/tds-due', (_req, res) => outsideTenant('ops: TDS certificates due', async () => res.json({ invoices: await certificatesDue() })));

const certBody = z.object({ receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() });
opsInvoicesRouter.post('/ops/invoices/:id/tds-certificate', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: TDS certificate received', async () => {
    const parsed = certBody.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Enter the date the certificate came in.' });
    try {
      const on = parsed.data.receivedOn ? new Date(`${parsed.data.receivedOn}T00:00:00+05:30`) : new Date();
      const inv = await certificateReceived(String(req.params.id), on);
      await audit(req, 'INVOICE_TDS_CERTIFICATE', { accountId: inv.accountId }, { invoiceId: inv.id, number: inv.number, tdsDeducted: inv.tdsDeducted });
      res.json(await full(inv.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoicing/proformas', (_req, res) => outsideTenant('ops: proformas', async () => res.json({ proformas: await recentProformas() })));

opsInvoicesRouter.post('/ops/invoicing/proformas/:id/invoice', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: proforma to invoice', async () => {
    try {
      const draft = await proformaToInvoice(String(req.params.id), req.auth!.userId);
      await audit(req, 'PROFORMA_TO_INVOICE', { accountId: draft.accountId }, { proformaId: String(req.params.id), invoiceId: draft.id });
      res.status(201).json(await full(draft.id));
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoicing/vendor-documents', (_req, res) => outsideTenant('ops: vendor documents', async () => res.json({ documents: await listVendorDocuments() })));

opsInvoicesRouter.post('/ops/invoicing/vendor-documents', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: add a vendor document', async () => {
    try {
      const doc = await saveVendorDocument(req.body ?? {}, req.auth!.userId);
      await audit(req, 'VENDOR_DOCUMENT_ADDED', {}, { id: doc.id, kind: doc.kind, title: doc.title });
      res.status(201).json(doc);
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.delete('/ops/invoicing/vendor-documents/:id', ...BILLING, (req: Request, res) =>
  outsideTenant('ops: remove a vendor document', async () => {
    try {
      await removeVendorDocument(String(req.params.id));
      await audit(req, 'VENDOR_DOCUMENT_REMOVED', {}, { id: String(req.params.id) });
      res.status(204).end();
    } catch (e) {
      return refused(res, e);
    }
  }),
);

opsInvoicesRouter.get('/ops/invoicing/vendor-documents/:id/file', (req, res) =>
  outsideTenant('ops: a vendor document file', async () => {
    try {
      const d = await vendorDocumentFile(String(req.params.id));
      /* As a data URL in JSON: the browser saves it through a link, with the session's own headers on the request. */
      res.json({ fileName: d.fileName, contentType: d.contentType, dataUrl: `data:${d.contentType};base64,${Buffer.from(d.content).toString('base64')}` });
    } catch (e) {
      return refused(res, e);
    }
  }),
);
