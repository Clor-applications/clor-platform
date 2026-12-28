import { transcriptionConfigured } from '../services/aiWorkspace/transcribe.js';
import { draftHandler } from './aiWorkspace.js';
import { draftAvailable } from '../services/aiWorkspace/support.js';
import { switchState } from '../services/platformSwitches.js';
import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { operatorUserIds, requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { signSupportReport } from '../services/consoleGrant.js';
import { clearConfirmation, clearFollowUp, nextTime, needsCheck, readerUnconfirmed, TicketError, PRIORITIES, STATUSES, staffReply, staffTicket, ticketDetails, ticketCode, ticketSearch } from '../services/support/tickets.js';
import { audit } from './ops.js';

/**
 * Customer tickets on the operator console (Ops plan P1). Every operator can
 * read them; Support answers and changes them, with a fresh authenticator
 * code like every console change. A reply is written as the operator (their
 * own identity), shown to the customer as "CLOR support".
 */
export const opsTicketsRouter = Router();
opsTicketsRouter.use('/ops/tickets', requireAuth, requireOperator);

opsTicketsRouter.post('/ops/tickets/:id/ai-draft', requireOperatorRole('SUPPORT'), requireOperatorStepUp, draftHandler);
opsTicketsRouter.post('/ops/tickets/:id/ai-draft/:runId', requireOperatorRole('SUPPORT'), requireOperatorStepUp, draftHandler);

const listQuery = z.object({
  status: z.enum(['active', 'all', 'failed-checks', 'pending-checks', ...STATUSES]).optional(),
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
    const checks = status === 'failed-checks' || status === 'pending-checks';
    if (checks) where.checkState = status === 'failed-checks' ? 'FAILED' : 'PENDING';
    if (status === 'active' || checks) where.status = { in: ['OPEN', 'WAITING'] };
    else if (status !== 'all') where.status = status;
    if (accountId) where.accountId = accountId;
    if (mine) where.assignedOperatorId = req.auth!.userId;
    if (attention) {
      where.status = 'OPEN';
      where.AND = [{ OR: [{ priority: 'URGENT' }, { assignedOperatorId: null }] }];
    }
    if (text) Object.assign(where, ticketSearch(text));
    const pageSize = page == null ? 200 : 50;
    const [rows, total, open, waiting, mineOpen] = await Promise.all([
      platformPrisma.supportTicket.findMany({ where, orderBy: [
        ...(status === 'active' || checks ? [{ status: 'asc' as const }] : []),
        { updatedAt: status === 'active' || checks ? 'asc' : 'desc' }, { id: 'asc' },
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
    const canDraft = t.orgId && t.status === 'OPEN' && ['SUPPORT', 'SUPER_ADMIN'].includes(res.locals.operatorRole)
      && (await switchState('aiWorkspace')).open
      && await draftAvailable({ orgId: t.orgId, accountId: t.accountId });
    let calls: 'enabled' | 'paused' | undefined;
    if (t.orgId && ['SUPPORT', 'SUPER_ADMIN'].includes(res.locals.operatorRole)) {
      if ((await switchState('opsCalls')).open) calls = 'enabled';
      else if (await platformPrisma.opsCallReplay.findFirst({
        where: { orgId: t.orgId, accountId: t.accountId, ticketId: t.id, expiresAt: { gt: new Date() } },
        select: { id: true },
      })) calls = 'paused';
    }
    res.json({ ticket: { ...await staffTicket(t, res.locals.operatorRole), ...(canDraft && { canDraft: true }), ...(calls && { calls, transcription: calls === 'enabled' && transcriptionConfigured() }) } });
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
    res.status(made.status).json({ ticket: await staffTicket(made.ticket, res.locals.operatorRole) });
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
    const issued = signSupportReport(report);
    if (!issued) return res.status(503).json({ error: 'Engineering handovers are not set up. Ask the Console owner to check the CLOR connection.' });
    const now = nextTime(t);
    const saved = await platformPrisma.$transaction(async tx => {
      const change = await tx.supportTicket.updateMany({ where: { id: t.id, updatedAt: t.updatedAt }, data: { handoverAt: now, updatedAt: now } });
      if (!change.count) return false;
      await tx.operatorAuditEvent.create({ data: { operatorUserId: req.auth!.userId, targetAccountId: t.accountId,
        action: 'TICKET_REPORT_PREPARED', detail: { ticket: report.code, symptom: report.symptom } } });
      return true;
    });
    if (!saved) return res.status(409).json({ error: 'The ticket changed. Refresh it before continuing.' });
    res.json({ ...issued, handoverAt: now });
  }),
);

const replySchema = z.object({
  submissionId: z.uuid().optional(),
  body: z.string().trim().min(1, 'Write a reply.').max(8000),
  internal: z.boolean().optional(),
  solve: z.boolean().optional(),
  requestCheck: z.boolean().optional(),
  keepWithSupport: z.boolean().optional(),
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
    const internal = Boolean(parsed.data.internal);
    const { requestCheck } = parsed.data;
    let r;
    try {
      r = await staffReply(t, req.auth!.userId, parsed.data);
    } catch (e) {
      if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    if (!r.replayed) await audit(req, internal ? 'TICKET_NOTE' : 'TICKET_REPLIED', { accountId: t.accountId }, { ticket: ticketCode(t.number), solved: !internal && Boolean(parsed.data.solve), requestCheck: Boolean(requestCheck), keepWithSupport: Boolean(parsed.data.keepWithSupport), told: r.told }, { customerLog: false });
    const fresh = await platformPrisma.supportTicket.findUnique({ where: { id: t.id }, include: ticketDetails });
    res.json({ ticket: await staffTicket(fresh, res.locals.operatorRole), told: r.told, ...(r.replayed && { replayed: true }) });
  }),
);

const supportAccess = () => ({
  isActive: true, totpEnabledAt: { not: null },
  OR: [{ id: { in: [...operatorUserIds()] } }, { platformOperator: { active: true, role: { in: ['SUPPORT', 'SUPER_ADMIN'] } } }],
});

opsTicketsRouter.get('/ops/tickets/:id/follow-up', requireOperatorRole('SUPPORT'), (req, res) =>
  outsideTenant('ops: eligible ticket owners', async () => {
    res.set('Cache-Control', 'private, no-store');
    const users = await platformPrisma.user.findMany({
      where: supportAccess(), select: { id: true, fullName: true, email: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
    res.json({ owners: users.map(u => {
      const duplicate = users.some(other => other.id !== u.id && other.fullName === u.fullName);
      return { id: u.id, name: !u.fullName ? u.email : duplicate ? u.fullName + ' (' + u.email + ')' : u.fullName };
    }) });
  }),
);

const nextActions = {
  REPLY: 'Reply to the client', CALL: 'Call the client', CHECK_CLIENT: 'Check for a client reply', CHECK_ENGINEERING: 'Check with Engineering',
};
const planSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('clear'), reviewedAt: z.iso.datetime() }),
  z.strictObject({ action: z.literal('transfer'), reviewedAt: z.iso.datetime(),
    previousOwnerId: z.string().min(1).max(64).nullable(), assignedOperatorId: z.string().min(1).max(64) }),
  z.strictObject({ action: z.literal('schedule'), reviewedAt: z.iso.datetime(), assignedOperatorId: z.string().min(1).max(64),
    task: z.enum(Object.keys(nextActions) as (keyof typeof nextActions)[]), dueAt: z.iso.datetime() }),
]);

opsTicketsRouter.put('/ops/tickets/:id/follow-up', requireOperatorRole('SUPPORT'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: plan the next ticket action', async () => {
    const parsed = planSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Review the ticket, owner, action and due time.' });
    const plan = parsed.data;
    const t = await platformPrisma.supportTicket.findUnique({ where: { id: String(req.params.id) } });
    if (!t) return res.status(404).json({ error: 'No such ticket.' });
    if (Date.parse(plan.reviewedAt) !== +t.updatedAt || !['OPEN', 'WAITING'].includes(t.status))
      return res.status(409).json({ error: 'The ticket changed. Refresh it and review the latest reply and owner.' });
    if (plan.action === 'transfer' && (plan.previousOwnerId !== t.assignedOperatorId || plan.assignedOperatorId === t.assignedOperatorId))
      return res.status(409).json({ error: 'Check the current owner and choose a different person.' });
    if (plan.action === 'schedule' && Date.parse(plan.dueAt) <= Date.now())
      return res.status(400).json({ error: 'Choose a future time in India.' });
    const result = await platformPrisma.$transaction(async tx => {
      let note = 'Follow-up removed. The ticket stayed open.';
      if (plan.action !== 'clear') {
        const owner = await tx.user.findFirst({ where: { ...supportAccess(), id: plan.assignedOperatorId }, select: { fullName: true } });
        if (!owner) return 'unavailable';
        const due = plan.action === 'schedule' ? new Date(plan.dueAt) : t.followUpAt;
        const task = plan.action === 'schedule' ? plan.task : t.followUpAction;
        const deadline = due?.toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
        });
        const name = owner.fullName || 'Support';
        if (plan.action === 'schedule') note = [nextActions[plan.task], name, deadline + ' IST'].join(' · ');
        else {
          const action = task && nextActions[task as keyof typeof nextActions];
          note = 'Assigned to ' + name + ' · ' + (deadline ? (action || 'Follow-up') + ' · ' + deadline + ' IST' : 'No follow-up scheduled');
        }
      }
      // A handover preserves even overdue and sub-minute deadlines exactly as recorded.
      const to = plan.action === 'clear' ? clearFollowUp
        : plan.action === 'transfer' ? { assignedOperatorId: plan.assignedOperatorId }
          : { assignedOperatorId: plan.assignedOperatorId, followUpAt: plan.dueAt, followUpAction: plan.task };
      const changed = await tx.supportTicket.updateMany({
        where: { id: t.id, updatedAt: t.updatedAt, status: t.status, assignedOperatorId: t.assignedOperatorId },
        data: { ...to, updatedAt: nextTime(t) },
      });
      if (!changed.count) return null;
      await tx.operatorAuditEvent.create({ data: { operatorUserId: req.auth!.userId, targetAccountId: t.accountId,
        action: 'TICKET_CHANGED', detail: { ticket: ticketCode(t.number), ticketId: t.id, note, from: { assigned: t.assignedOperatorId,
          followUpAt: t.followUpAt?.toISOString() ?? null, followUpAction: t.followUpAction }, to } } });
      return tx.supportTicket.findUniqueOrThrow({ where: { id: t.id }, include: ticketDetails });
    });
    if (result === 'unavailable') return res.status(409).json({ error: 'That person cannot take this ticket. Refresh and choose another owner.' });
    if (!result) return res.status(409).json({ error: 'The ticket changed. Refresh and check the owner and deadline.' });
    res.json({ ticket: await staffTicket(result, res.locals.operatorRole) });
  }),
);

const changeSchema = z
  .object({
    status: z.enum(STATUSES).optional(),
    reviewedAt: z.iso.datetime({ offset: true }).optional(),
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
    if (d.status && readerUnconfirmed(t) && ['SOLVED', 'CLOSED'].includes(d.status))
      return res.status(409).json({ error: 'Ask the client to confirm the register matches the reader log before closing this ticket.' });
    if (d.status && needsCheck(t) && (['SOLVED', 'CLOSED'].includes(d.status) || (t.checkState === 'FAILED' && d.status === 'WAITING')))
      return res.status(409).json({ error: 'Keep this ticket active until the customer confirms that the task works.' });
    if (d.assignedOperatorId) {
      if (d.assignedOperatorId !== req.auth!.userId)
        return res.status(400).json({ error: 'Use Plan follow-up to hand this ticket to a teammate.' });
    }
    if (d.assignedOperatorId === null && t.followUpAt)
      return res.status(409).json({ error: 'Hand over the follow-up or remove it before releasing this ticket.' });
    const data: any = { updatedAt: nextTime(t) };
    if (d.status === 'SOLVED' || d.status === 'CLOSED') Object.assign(data, clearFollowUp);
    if (d.status) {
      if (t.checkState === 'PASSED' && (d.status === 'OPEN' || d.status === 'WAITING')) Object.assign(data, clearConfirmation);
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
    res.json({ ticket: await staffTicket(updated, res.locals.operatorRole) });
  }),
);
