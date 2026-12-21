import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { accountRoleOf } from '../services/accountMembership.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { REQUEST_ID } from '../utils/log.js';
import { APPS, CATEGORIES, TicketError, customerCheck, customerReply, customerSolved, customerTicket, nextTime, openTicket, ticketForCustomer, ticketsFor } from '../services/support/tickets.js';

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
  if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
  throw e;
};

const openSchema = z.object({
  subject: z.string().trim().min(4, 'Say in a few words what it is about.').max(160),
  body: z.string().trim().min(10, 'Tell us a little more, so we can help first time.').max(8000),
  category: z.enum(CATEGORIES).default('QUESTION'),
  app: z.enum(APPS).nullable().optional(),
  urgent: z.boolean().optional(),
  engineeringConsent: z.boolean().optional(),
  requestId: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || REQUEST_ID.test(v), 'That does not look like an error code. Copy it exactly as shown, or leave it empty.'),
});

supportRouter.get('/support/tickets', async (req, res) => {
  const all = await wholeAccount(req);
  const rows = await ticketsFor(req.tenant!.accountId, req.auth!.userId, all);
  res.json({ wholeAccount: all, tickets: await Promise.all(rows.map((t) => customerTicket(t))) });
});

supportRouter.post('/support/tickets', async (req, res) => {
  const parsed = openSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the form.' });
  if (parsed.data.engineeringConsent && req.tenant!.supportGrant) return res.status(403).json({ error: 'Only the customer can approve sharing.' });
  try {
    const t = await openTicket({ accountId: req.tenant!.accountId, orgId: req.tenant!.orgId || null, userId: req.auth!.userId, ...parsed.data, app: parsed.data.app ?? null, urgent: Boolean(parsed.data.urgent) });
    res.status(201).json({ ticket: await customerTicket(t) });
  } catch (e) {
    fail(res, e);
  }
});

supportRouter.get('/support/tickets/:id', async (req, res) => {
  try {
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, await wholeAccount(req), String(req.params.id));
    res.json({ ticket: await customerTicket(t) });
  } catch (e) {
    fail(res, e);
  }
});

const replySchema = z.object({ body: z.string().trim().min(1, 'Write a reply.').max(8000) });

supportRouter.post('/support/tickets/:id/reply', async (req, res) => {
  const parsed = replySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  try {
    const all = await wholeAccount(req);
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, String(req.params.id));
    await customerReply(t, req.auth!.userId, parsed.data.body);
    res.json({ ticket: await customerTicket(await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});

supportRouter.post('/support/tickets/:id/solved', async (req, res) => {
  try {
    const all = await wholeAccount(req);
    const t = await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, String(req.params.id));
    await customerSolved(t);
    res.json({ ticket: await customerTicket(await ticketForCustomer(req.tenant!.accountId, req.auth!.userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});

const checkSchema = z.strictObject({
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
    const { result, reviewedAt, note } = parsed.data;
    await customerCheck(t, userId, result, reviewedAt, note);
    res.json({ ticket: await customerTicket(await ticketForCustomer(accountId, userId, all, t.id)) });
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
    res.json({ ticket: await customerTicket(await ticketForCustomer(accountId, userId, all, t.id)) });
  } catch (e) {
    fail(res, e);
  }
});
