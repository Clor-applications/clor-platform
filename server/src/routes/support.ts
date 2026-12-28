import { Router, type Request } from 'express';
import { z } from 'zod';

import { seesAccountInvoices } from '../billing/invoiceAccess.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { workspaceIntegrations } from '../services/workspace/integrations.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { accountRoleOf } from '../services/accountMembership.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { REQUEST_ID } from '../utils/log.js';
import { cleanScreenshot, screenshotInput } from '../services/support/screenshot.js';
import { APPS, CATEGORIES, ExistingReaderTicketError, readerDetails, ticketCode, ExistingPaymentTicketError, paymentTicketFor, TicketError, customerCheck, customerReply, customerSolved, customerTicket, customerTicketPage, nextTime, openTicket, ticketForCustomer, ticketsFor } from '../services/support/tickets.js';

/**
 * Help and support in the Workspace (Ops plan P1, customer tickets). Anyone
 * signed in to the account may ask CLOR for help and follow their own
 * tickets; the account's owners and administrators follow every ticket the
 * account opened. CLOR answers from ops.clor.in (routes/opsTickets.ts).
 */
export const supportRouter = Router();
supportRouter.use('/support', requireAuth, requireTenantContext);

const wholeAccount = async (req: any) => {
  const role = await accountRoleOf(req.tenant.accountId, req.auth.userId);
  return role === 'OWNER' || role === 'ADMIN';
};

const fail = (res: any, e: unknown) => {
  if (e instanceof ExistingReaderTicketError) return res.status(e.status).json({ error: e.message, code: 'READER_TICKET_EXISTS', ticket: e.ticket });
  if (e instanceof ExistingPaymentTicketError) return res.status(e.status).json({ error: e.message, code: 'PAYMENT_TICKET_EXISTS', ticket: e.ticket });
  if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
  throw e;
};

const openSchema = z.object({
  submissionId: z.uuid().optional(),
  billingInvoiceId: z.string().trim().min(1).max(100).optional(),
  subject: z.string().trim().min(4, 'Say in a few words what it is about.').max(160),
  body: z.string().trim().min(10, 'Tell us a little more, so we can help first time.').max(8000),
  category: z.enum(CATEGORIES).default('QUESTION'),
  app: z.enum(APPS).nullable().optional(),
  urgent: z.boolean().optional(),
  engineeringConsent: z.boolean().optional(),
  screenshot: screenshotInput.optional(),
  requestId: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || REQUEST_ID.test(v), 'That does not look like an error code. Copy it exactly as shown, or leave it empty.'),
});

const readerQuestion = z.strictObject({
  orgId: z.string().min(1).max(100), deviceId: z.string().min(1).max(100),
  version: z.string().regex(/^[a-f0-9]{64}$/), submissionId: z.uuid(),
  share: z.literal(true), engineeringConsent: z.boolean(), body: z.string().trim().min(10).max(2000),
});
const mayReadConnections = async (req: Request) => !req.tenant!.supportGrant &&
  !(await authorize(req, 'SETTINGS', PermissionAction.VIEW, 'Company Profile'));

// A separate path stops older servers silently dropping a reviewed attachment.
supportRouter.post('/support/reader-ticket', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const parsed = readerQuestion.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the message and agree to share the reader details.' });
  const { orgId, deviceId, version, submissionId, body, engineeringConsent } = parsed.data;
  if (orgId !== req.tenant!.orgId || !await mayReadConnections(req)) {
    return res.status(403).json({ error: 'Ask a company administrator to review this reader in Integrations.' });
  }
  const { integrations } = await workspaceIntegrations(req);
  const current = integrations.find(i => i.key === 'readers')?.parts.find(p => p.help?.deviceId === deviceId)?.help;
  try {
    const t = await openTicket({ accountId: req.tenant!.accountId, orgId, userId: req.auth!.userId, body, submissionId,
      subject: 'Check missing attendance punches', category: 'PROBLEM', app: 'attendance', urgent: false,
      requestId: null, engineeringConsent, reader: { deviceId, version, current } });
    res.status(t.replayed ? 200 : 201).json({ ticket: { id: t.id, code: ticketCode(t.number) }, replayed: t.replayed });
  } catch (e) { fail(res, e); }
});

supportRouter.get('/support/payment-ticket/:invoiceId', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.tenant!.supportGrant || !(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Ask the account owner to check Billing.' });
  try {
    res.json(await paymentTicketFor(req.tenant!.accountId, req.auth!.userId, String(req.params.invoiceId)));
  } catch (e) {
    fail(res, e);
  }
});

supportRouter.get('/support/tickets', async (req, res) => {
  const all = await wholeAccount(req);
  const rows = await ticketsFor(req.tenant!.accountId, req.auth!.userId, all);
  res.json({ wholeAccount: all, tickets: await Promise.all(rows.map((t) => customerTicket(t))) });
});

const ticketFilters = z.strictObject({
  view: z.enum(['all', 'open', 'waiting', 'done']).default('all'),
  page: z.number().int().min(0).max(21474836).default(0),
  pageSize: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]).default(25),
  q: z.string().trim().max(160).default(''),
});

// Keep potentially sensitive subject searches out of URLs.
supportRouter.post('/support/tickets/search', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const parsed = ticketFilters.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the ticket search and page.' });
  res.json(await customerTicketPage(req.tenant!.accountId, req.auth!.userId, await wholeAccount(req), parsed.data));
});

supportRouter.post('/support/tickets', async (req, res) => {
  const parsed = openSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the form.' });
  if ((parsed.data.engineeringConsent || parsed.data.screenshot) && req.tenant!.supportGrant) return res.status(403).json({ error: 'Only the customer can approve sharing.' });
  if (parsed.data.billingInvoiceId) {
    if (req.tenant!.supportGrant || !(await seesAccountInvoices(req))) return res.status(403).json({ error: 'Ask the account owner to check Billing.' });
    if (parsed.data.category !== 'BILLING' || parsed.data.app) return res.status(400).json({ error: 'Use Plan or billing for an invoice question.' });
  }
  try {
    const { screenshot, ...fields } = parsed.data;
    const image = screenshot && await cleanScreenshot(screenshot.photo);
    if (image === null) return res.status(400).json({ error: 'We could not read the screenshot. Choose a smaller image or remove it and send the ticket again.' });
    const t = await openTicket({ accountId: req.tenant!.accountId, orgId: req.tenant!.orgId || null, userId: req.auth!.userId, ...fields, screenshot: image, app: parsed.data.app ?? null, urgent: Boolean(parsed.data.urgent) });
    res.status(t.replayed ? 200 : 201).json({ ticket: await customerTicket(t), ...(t.replayed && { replayed: true }) });
  } catch (e) {
    fail(res, e);
  }
});

type CustomerTicket = Awaited<ReturnType<typeof ticketForCustomer>>;

// Account-wide ticket access allows conversation, but a reader result must be
// checked in the reporting company by someone allowed to see the original report.
const canConfirm = async (req: Request, t: CustomerTicket) =>
  !t.readerReport || (t.orgId === req.tenant!.orgId && await mayReadConnections(req));

async function customerDetail(req: Request, t: CustomerTicket) {
  const ticket = await customerTicket(t);
  if (!t.readerReport) return ticket;
  return await canConfirm(req, t) ? { ...ticket, ...readerDetails(t) } : { ...ticket, canConfirm: false };
}

async function requireConfirmationAccess(req: Request, t: CustomerTicket) {
  if (!await canConfirm(req, t)) {
    throw new TicketError('Open the ticket in the company that reported the issue or ask its administrator to check the result.', 403);
  }
}

supportRouter.get('/support/tickets/:id', async (req, res) => {
  try {
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, await wholeAccount(req), String(req.params.id));
    res.set('Cache-Control', 'private, no-store');
    res.json({ ticket: await customerDetail(req, t) });
  } catch (e) {
    fail(res, e);
  }
});

// Current membership is checked on every view and removal. Temporary support
// access never grants access to an attachment through the customer portal.
async function screenshotScope(req: Request) {
  const accountId = req.tenant!.accountId;
  const ticket = await wholeAccount(req) ? { accountId } : { accountId, openedByUserId: req.auth!.userId };
  return { ticketId: String(req.params.id), ticket };
}

supportRouter.get('/support/tickets/:id/screenshot', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.tenant!.supportGrant) return res.sendStatus(403);
  const where = await screenshotScope(req);
  const row = await outsideTenant('support: read own screenshot', () =>
    platformPrisma.supportScreenshot.findFirst({
      where, select: { image: true },
    }),
  );
  if (!row) return res.status(404).json({ error: 'Screenshot unavailable.' });
  res.json({ photo: row.image.toString('base64') });
});

supportRouter.delete('/support/tickets/:id/screenshot', async (req, res) => {
  if (req.tenant!.supportGrant) return res.sendStatus(403);
  const where = await screenshotScope(req);
  const removed = await outsideTenant('support: remove own screenshot', () =>
    platformPrisma.supportScreenshot.deleteMany({ where }),
  );
  if (!removed.count) return res.status(404).json({ error: 'Screenshot unavailable.' });
  res.json({ removed: true });
});

const replySchema = z.object({ submissionId: z.uuid().optional(), reviewedAt: z.iso.datetime().optional(), body: z.string().trim().min(1, 'Write a reply.').max(8000) });

supportRouter.post('/support/tickets/:id/reply', async (req, res) => {
  const parsed = replySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  try {
    const all = await wholeAccount(req);
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, String(req.params.id));
    const replayed = await customerReply(t, req.auth!.userId, parsed.data.body, parsed.data.submissionId, parsed.data.reviewedAt);
    res.json({ ...(replayed && { replayed }), ticket: await customerDetail(req, await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});

const solvedSchema = z.strictObject({ reviewedAt: z.iso.datetime().optional() });
supportRouter.post('/support/tickets/:id/solved', async (req, res) => {
  const parsed = solvedSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Refresh the ticket before marking it solved.' });
  try {
    const all = await wholeAccount(req);
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, String(req.params.id));
    await requireConfirmationAccess(req, t);
    await customerSolved(t, parsed.data.reviewedAt);
    res.json({ ticket: await customerDetail(req, await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});

const checkSchema = z.strictObject({
  submissionId: z.uuid().optional(),
  result: z.enum(['PASSED', 'FAILED']), reviewedAt: z.iso.datetime(), note: z.string().trim().max(8000).optional(),
});

supportRouter.post('/support/tickets/:id/check', async (req, res) => {
  if (req.tenant!.supportGrant) return res.status(403).json({ error: 'Only the customer can confirm the result.' });
  const parsed = checkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Refresh the ticket and select the result of your check.' });
  try {
    const all = await wholeAccount(req);
    const { accountId } = req.tenant!;
    const { userId } = req.auth!;
    const t = await ticketForCustomer(accountId, userId, all, String(req.params.id));
    await requireConfirmationAccess(req, t);
    const { result, reviewedAt, note } = parsed.data;
    const replayed = await customerCheck(t, userId, result, reviewedAt, note, parsed.data.submissionId);
    res.json({ ...(replayed && { replayed }), ticket: await customerDetail(req, await ticketForCustomer(accountId, userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});

const consentSchema = z.strictObject({ allow: z.boolean(), reviewedAt: z.iso.datetime() });

supportRouter.post('/support/tickets/:id/engineering-consent', async (req, res) => {
  if (req.tenant!.supportGrant) return res.status(403).json({ error: 'Only the customer can approve sharing.' });
  const input = consentSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Review the sharing choice and try again.' });
  try {
    const all = await wholeAccount(req);
    const { accountId } = req.tenant!;
    const { userId } = req.auth!;
    const t = await ticketForCustomer(accountId, userId, all, String(req.params.id));
    if (Date.parse(input.data.reviewedAt) !== +t.updatedAt || (input.data.allow && !['OPEN', 'WAITING'].includes(t.status)))
      return res.status(409).json({ error: 'Refresh this ticket before changing sharing.' });
    const now = nextTime(t);
    const changed = await outsideTenant('support: client report sharing choice', () => platformPrisma.supportTicket.updateMany({
      where: { id: t.id, accountId, updatedAt: t.updatedAt },
      data: { engineeringConsentAt: input.data.allow ? now : null, updatedAt: now },
    }));
    if (!changed.count) return res.status(409).json({ error: 'Refresh this ticket before changing sharing.' });
    res.json({ ticket: await customerDetail(req, await ticketForCustomer(accountId, userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});
