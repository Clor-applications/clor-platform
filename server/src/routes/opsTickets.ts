import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { signSupportReport } from '../services/consoleGrant.js';
import { nextTime, needsCheck, TicketError, PRIORITIES, STATUSES, staffReply, staffTicket, ticketDetails, ticketCode } from '../services/support/tickets.js';
import { audit } from './ops.js';

/**
 * Customer tickets on the operator console (Ops plan P1). Every operator can
 * read them; Support answers and changes them, with a fresh authenticator
 * code like every console change. A reply is written as the operator (their
 * own identity), shown to the customer as "CLOR support".
 */
export const opsTicketsRouter = Router();
opsTicketsRouter.use('/ops/tickets', requireAuth, requireOperator);

const listQuery = z.object({
  status: z.enum(['active', ...STATUSES]).optional(),
  accountId: z.string().trim().max(64).optional(),
  mine: z.enum(['1']).optional(),
  page: z.coerce.number().int().min(0).max(10000).optional(),
  attention: z.enum(['1']).optional(),
  q: z.string().trim().max(120).optional(),
});

/** Oldest waiting first among the active ones, so nobody is left the longest. */
opsTicketsRouter.get('/ops/tickets', (req, res) =>
  outsideTenant('ops: tickets', async () => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: 'Check the filters.' });
    const { status = 'active', accountId, mine, attention, page, q: text } = q.data;
    const where: any = {};
    if (status === 'active') where.status = { in: ['OPEN', 'WAITING'] };
    else where.status = status;
    if (accountId) where.accountId = accountId;
    if (mine) where.assignedOperatorId = req.auth!.userId;
    if (attention) {
      where.status = 'OPEN';
      where.AND = [{ OR: [{ priority: 'URGENT' }, { assignedOperatorId: null }] }];
    }
    if (text) {
      const n = Number(text.replace(/^t-?/i, ''));
      where.OR = [{ subject: { contains: text, mode: 'insensitive' } }, ...(Number.isInteger(n) && n > 0 && n <= 2147483647 ? [{ number: n }] : [])];
    }
    const pageSize = page == null ? 200 : 50;
    const [rows, total, open, waiting, mineOpen] = await Promise.all([
      platformPrisma.supportTicket.findMany({ where, orderBy: [
        ...(status === 'active' ? [{ status: 'asc' as const }] : []),
        { updatedAt: status === 'active' ? 'asc' : 'desc' }, { id: 'asc' },
      ], skip: (page ?? 0) * pageSize, take: pageSize }),
      platformPrisma.supportTicket.count({ where }),
      platformPrisma.supportTicket.count({ where: { status: 'OPEN' } }),
      platformPrisma.supportTicket.count({ where: { status: 'WAITING' } }),
      platformPrisma.supportTicket.count({ where: { status: { in: ['OPEN', 'WAITING'] }, assignedOperatorId: req.auth!.userId } }),
    ]);
    res.json({ page: page ?? 0, pageSize, total, tickets: await Promise.all(rows.map((t) => staffTicket(t))), counts: { open, waiting, mine: mineOpen } });
  }),
);

opsTicketsRouter.get('/ops/tickets/:id', (req, res) =>
  outsideTenant('ops: one ticket', async () => {
    const t = await platformPrisma.supportTicket.findUnique({ where: { id: String(req.params.id) }, include: ticketDetails });
    if (!t) return res.status(404).json({ error: 'No such ticket.' });
    res.json({ ticket: await staffTicket(t) });
  }),
);

opsTicketsRouter.get('/ops/tickets/:id/screenshot', requireOperatorRole('SUPPORT'), (req, res) =>
  outsideTenant('ops: view a shared ticket screenshot', async () => {
    res.set('Cache-Control', 'private, no-store');
    const ticketId = String(req.params.id);
    const row = await platformPrisma.supportScreenshot.findUnique({
      where: { ticketId }, select: { image: true, ticket: { select: { accountId: true } } },
    });
    if (!row) return res.status(404).json({ error: 'Screenshot unavailable.' });
    await platformPrisma.operatorAuditEvent.create({ data: {
      operatorUserId: req.auth!.userId, action: 'TICKET_SCREENSHOT_VIEWED',
      targetAccountId: row.ticket.accountId, detail: { ticketId },
    } });
    res.json({ photo: row.image.toString('base64') });
  }),
);

const staffTicketInput = z.object({
  id: z.uuid(), accountId: z.string().trim().min(1).max(64),
  subject: z.string().trim().min(4).max(160), body: z.string().trim().min(1).max(8000),
  priority: z.enum(PRIORITIES).default('NORMAL'),
});

/** A staff-opened ticket carries a staff-authored first message and is visible to the selected customer's owners. */
opsTicketsRouter.post('/ops/tickets', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: open a customer ticket', async () => {
    const parsed = staffTicketInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a customer and enter a subject and message.' });
    const { id, accountId, subject, body, priority } = parsed.data;
    const operatorUserId = req.auth!.userId;
    const made = await platformPrisma.$transaction(async (tx) => {
      const accounts = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      if (!accounts.length) return { status: 404, error: 'No such customer.' } as const;
      const earlier = await tx.supportTicket.findUnique({ where: { id }, include: ticketDetails });
      if (earlier) {
        if (earlier.accountId !== accountId || earlier.subject !== subject || !earlier.messages.some((message) =>
          message.fromStaff && message.authorUserId === operatorUserId && message.body === body)) {
          return { status: 409, error: 'This ticket request was already used.' } as const;
        }
        return { status: 200, ticket: earlier } as const;
      }
      const owners = await tx.accountMembership.findMany({ where: { accountId, role: 'OWNER', status: 'ACTIVE' }, select: { userId: true } });
      const owner = await tx.user.findFirst({ where: { id: { in: owners.map(({ userId }) => userId) }, accountId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      if (!owner) return { status: 409, error: 'This customer needs an active account owner before you can open a ticket.' } as const;
      const ticket = await tx.supportTicket.create({
        data: { id, accountId, openedByUserId: owner.id, category: 'PROBLEM', subject, priority, lastStaffAt: new Date(),
          messages: { create: { body, fromStaff: true, authorUserId: operatorUserId } } },
        include: ticketDetails,
      });
      await tx.operatorAuditEvent.create({ data: { operatorUserId, action: 'TICKET_OPENED_BY_STAFF', targetAccountId: accountId,
        detail: { ticket: ticketCode(ticket.number), ticketId: id } } });
      return { status: 201, ticket } as const;
    });
    if ('error' in made) return res.status(made.status).json({ error: made.error });
    res.status(made.status).json({ ticket: await staffTicket(made.ticket) });
  }),
);

// Transfer only the fields the client agreed to share, never free text.
const reportSchema = z.strictObject({
  symptom: z.enum(['SIGN_IN', 'LOAD', 'SAVE', 'RESULT', 'SYNC', 'OTHER']),
  reviewedAt: z.iso.datetime(),
});
opsTicketsRouter.post('/ops/tickets/:id/engineering', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: prepare a support report for engineering', async () => {
    res.setHeader('Cache-Control', 'private, no-store');
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the problem and check the latest ticket.' });
    const t = await platformPrisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
    if (!t) return res.status(404).json({ error: 'No such ticket.' });
    if (!t.engineeringConsentAt) return res.status(403).json({ error: 'The customer has not approved sharing this report.' });
    if (!['OPEN', 'WAITING'].includes(t.status) || Date.parse(parsed.data.reviewedAt) !== +t.updatedAt)
      return res.status(409).json({ error: 'Refresh the ticket before preparing a report.' });
    const report = { code: ticketCode(t.number), app: t.app, reportedAt: +t.createdAt, symptom: parsed.data.symptom, requestId: t.requestId };
    const handover = signSupportReport(report);
    if (!handover) return res.status(503).json({ error: 'Engineering handovers are not set up. Ask the Console owner to check the CLOR connection.' });
    const now = nextTime(t);
    const saved = await platformPrisma.$transaction(async tx => {
      const change = await tx.supportTicket.updateMany({ where: { id: t.id, updatedAt: t.updatedAt }, data: { handoverAt: now, updatedAt: now } });
      if (!change.count) return false;
      await tx.operatorAuditEvent.create({ data: { operatorUserId: req.auth!.userId, targetAccountId: t.accountId,
        action: 'TICKET_REPORT_PREPARED', detail: { ticket: report.code, symptom: report.symptom } } });
      return true;
    });
    if (!saved) return res.status(409).json({ error: 'The ticket changed. Refresh it before continuing.' });
    res.json({ handover, handoverAt: now });
  }),
);

const replySchema = z.object({
  body: z.string().trim().min(1, 'Write a reply.').max(8000),
  internal: z.boolean().optional(),
  solve: z.boolean().optional(),
  requestCheck: z.boolean().optional(),
  reviewedAt: z.iso.datetime().optional(),
  /* The saved reply it started from, if any (routes/opsSavedReplies.ts): counted, so the list puts the useful ones first. */
  savedReplyId: z.string().trim().max(64).optional(),
});

opsTicketsRouter.post('/ops/tickets/:id/reply', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: answer a ticket', async () => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const t = await platformPrisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
    if (!t) return res.status(404).json({ error: 'No such ticket.' });
    if (t.status === 'CLOSED' && !parsed.data.internal) return res.status(409).json({ error: 'This ticket is closed. Add an internal note, or open it again first.' });
    const internal = Boolean(parsed.data.internal);
    const { requestCheck, reviewedAt } = parsed.data;
    if ((!reviewedAt && requestCheck) || (reviewedAt && Date.parse(reviewedAt) !== +t.updatedAt))
      return res.status(409).json({ error: 'The ticket changed. Refresh and review it before sending.' });
    let r;
    try {
      r = await staffReply(t, req.auth!.userId, parsed.data.body, internal, !internal && Boolean(parsed.data.solve), requestCheck);
    } catch (e) {
      if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    if (parsed.data.savedReplyId) await platformPrisma.supportSavedReply.updateMany({ where: { id: parsed.data.savedReplyId }, data: { usedCount: { increment: 1 } } });
    await audit(req, internal ? 'TICKET_NOTE' : 'TICKET_REPLIED', { accountId: t.accountId }, { ticket: ticketCode(t.number), solved: !internal && Boolean(parsed.data.solve), requestCheck: Boolean(requestCheck), told: r.told }, { customerLog: false });
    const fresh = await platformPrisma.supportTicket.findUnique({ where: { id: t.id }, include: ticketDetails });
    res.json({ ticket: await staffTicket(fresh), told: r.told });
  }),
);

const changeSchema = z
  .object({
    status: z.enum(STATUSES).optional(),
    reviewedAt: z.iso.datetime().optional(),
    priority: z.enum(PRIORITIES).optional(),
    /** An operator's user id, or null to unassign. */
    assignedOperatorId: z.string().trim().min(1).max(64).nullable().optional(),
    previousOwnerId: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => v.status || v.priority || v.assignedOperatorId !== undefined, 'Nothing to change.');

opsTicketsRouter.patch('/ops/tickets/:id', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: change a ticket', async () => {
    const parsed = changeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const t = await platformPrisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
    if (!t) return res.status(404).json({ error: 'No such ticket.' });
    const d = parsed.data;
    if (d.reviewedAt && Date.parse(d.reviewedAt) !== +t.updatedAt)
      return res.status(409).json({ error: 'Refresh the ticket to see the latest reply.' });
    if (d.status && needsCheck(t) && (['SOLVED', 'CLOSED'].includes(d.status) || (t.checkState === 'FAILED' && d.status === 'WAITING')))
      return res.status(409).json({ error: 'Keep this ticket active until the customer confirms that the task works.' });
    if (d.assignedOperatorId) {
      const op = await platformPrisma.platformOperator.findUnique({ where: { userId: d.assignedOperatorId }, select: { active: true, role: true } });
      if (!op?.active || !['SUPPORT', 'SUPER_ADMIN'].includes(op.role)) return res.status(400).json({ error: 'Choose an active Support team member or owner.' });
    }
    const data: any = { updatedAt: nextTime(t) };
    if (d.status) {
      data.status = d.status;
      data.solvedAt = d.status === 'SOLVED' || d.status === 'CLOSED' ? t.solvedAt || new Date() : null;
    }
    if (d.priority) data.priority = d.priority;
    if (d.assignedOperatorId !== undefined) data.assignedOperatorId = d.assignedOperatorId;
    // A stale Take it or Let it go must never overwrite another operator's assignment.
    const claiming = d.assignedOperatorId === req.auth!.userId;
    const guard = claiming ? { assignedOperatorId: d.previousOwnerId ?? null, status: { in: ['OPEN', 'WAITING'] } }
      : d.assignedOperatorId === null ? { assignedOperatorId: req.auth!.userId } : {};
    const updated = await platformPrisma.$transaction(async (tx) => {
      const changed = await tx.supportTicket.updateMany({ where: { id: t.id, updatedAt: t.updatedAt, ...guard }, data });
      if (!changed.count) return null;
      return tx.supportTicket.findUniqueOrThrow({ where: { id: t.id }, include: ticketDetails });
    });
    if (!updated) return res.status(409).json({ error: 'The ticket changed. Refresh to see the current owner and status.' });
    await audit(req, 'TICKET_CHANGED', { accountId: t.accountId }, { ticket: ticketCode(t.number), from: { status: t.status, priority: t.priority, assigned: t.assignedOperatorId }, to: d }, { customerLog: false });
    res.json({ ticket: await staffTicket(updated) });
  }),
);
