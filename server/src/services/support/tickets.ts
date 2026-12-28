import type { ReaderHelp } from '../workspace/integrations.js';
import { createHash } from 'node:crypto';
import type { Prisma, SupportTicket } from '../../generated/platform/index.js';
import { ACCOUNT_BILLING } from '../accountMembership.js';
import { platformPrisma, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { sendTemplate } from '../mailer.js';
import { customerTitle } from '../../routes/ops.js';

/**
 * Customer tickets (Ops plan P1). A customer asks from the Workspace; CLOR
 * staff answer on ops.clor.in. The customer never sees an internal note, a
 * staff member's id, or another account's ticket.
 */

export const CATEGORIES = ['QUESTION', 'PROBLEM', 'BILLING', 'DATA', 'OTHER'] as const;
export const PRIORITIES = ['NORMAL', 'HIGH', 'URGENT'] as const;
export const STATUSES = ['OPEN', 'WAITING', 'SOLVED', 'CLOSED'] as const;
export const APPS = ['accounting', 'people', 'attendance', 'payroll', 'workspace'] as const;
/** Tickets one person may open in an hour; a form left on repeat cannot flood support. */
export const OPEN_PER_HOUR = 10;

export class TicketError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const ticketDetails = {
  messages: { orderBy: { createdAt: 'asc' as const } },
  screenshot: { select: { createdAt: true } },
};

export const ticketCode = (n: number) => `T-${n}`;

// A formatted reference identifies exactly one ticket. A number without
// the T may also be part of a subject, such as an invoice number.
export function ticketReference(text: string) {
  const match = /^t\s*[-–]?\s*(\d+)$/i.exec(text);
  return match ? Number(match[1]) : null;
}

export function ticketSearch(text: string): Prisma.SupportTicketWhereInput {
  if (!text) return {};
  const ref = ticketReference(text);
  if (ref !== null) return { number: ref > 0 && ref <= 2147483647 ? ref : -1 };
  const literal = text.replace(/[\\%_]/g, '\\$&');
  const number = /^\d+$/.test(text) ? Number(text) : 0;
  const subject = { contains: literal, mode: 'insensitive' as const };
  return number > 0 && number <= 2147483647 ? { OR: [{ number }, { subject }] } : { subject };
}

async function names(ids: string[]) {
  const users = ids.length ? await platformPrisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, fullName: true, email: true } }) : [];
  return new Map(users.map((u) => [u.id, u.fullName || u.email]));
}

/** What a customer reads: CLOR's people are "CLOR support", internal notes are gone. */
// Never include diagnostic details on lists, in emails, or in Engineering reports.
export function readerDetails(t: SupportTicket) {
  const value = t.readerReport as ReaderHelp | null;
  return value?.report ? { readerReport: value.report } : {};
}

export async function customerTicket(t: any) {
  const shown = (t.messages || []).filter((m: any) => !m.internal);
  const who = await names([t.openedByUserId, ...shown.filter((m: any) => !m.fromStaff).map((m: any) => m.authorUserId)]);
  return {
    id: t.id,
    code: ticketCode(t.number),
    subject: t.subject,
    category: t.category,
    app: t.app,
    status: t.status,
    requestId: t.requestId,
    engineeringConsentAt: t.engineeringConsentAt,
    checkState: t.checkState,
    checkRequestedAt: t.checkRequestedAt,
    checkedAt: t.checkedAt,
    hasScreenshot: Boolean(t.screenshot),
    openedBy: who.get(t.openedByUserId) || 'Someone',
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    messages: t.messages
      ? shown.map((m: any) => ({ id: m.id, fromStaff: m.fromStaff, author: m.fromStaff ? 'CLOR support' : who.get(m.authorUserId) || 'Someone', body: m.body, at: m.createdAt }))
      : undefined,
  };
}

export async function staffTicket(t: any, operatorRole?: string) {
  const ids = [t.openedByUserId, t.assignedOperatorId, ...(t.messages || []).map((m: any) => m.authorUserId)].filter(Boolean);
  const [who, account, owner, invoice] = await Promise.all([
    names(ids),

    platformPrisma.account.findUnique({ where: { id: t.accountId }, select: { id: true, name: true, code: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
    platformPrisma.accountMembership.findFirst({ where: { accountId: t.accountId, role: 'OWNER', status: 'ACTIVE' }, select: { userId: true } }),
    t.messages && t.billingInvoiceId
      ? platformPrisma.billingInvoice.findFirst({ where: { accountId: t.accountId, id: t.billingInvoiceId }, select: { number: true } })
      : null,
  ]);
  const ownerName = owner ? (await names([owner.userId])).get(owner.userId) : null;
  const opener = await platformPrisma.user.findUnique({ where: { id: t.openedByUserId }, select: { email: true, phone: true } });
  return {
    id: t.id,
    code: ticketCode(t.number),
    subject: t.subject,
    category: t.category,
    app: t.app,
    billingInvoiceNumber: invoice?.number ?? null,
    ...(t.messages && (operatorRole === 'SUPPORT' || operatorRole === 'SUPER_ADMIN') && readerDetails(t)),
    priority: t.priority,
    handoverAt: t.handoverAt,
    status: t.status,
    requestId: t.requestId,
    engineeringConsentAt: t.engineeringConsentAt,
    checkState: t.checkState,
    checkRequestedAt: t.checkRequestedAt,
    checkedAt: t.checkedAt,
    hasScreenshot: Boolean(t.screenshot),
    /* The business, not the owner's name (the same rule as the console's search box). */
    account: account ? { id: account.id, name: customerTitle(account.name, ownerName, account.orgs[0]?.name), code: account.code } : { id: t.accountId, name: 'Unknown', code: null },
    openedBy: { id: t.openedByUserId, name: who.get(t.openedByUserId) || 'Someone', email: opener?.email || null, phone: opener?.phone || null },
    followUp: t.followUpAt ? { action: t.followUpAction, dueAt: t.followUpAt } : null,
    assignedTo: t.assignedOperatorId ? { id: t.assignedOperatorId, name: who.get(t.assignedOperatorId) || 'Staff' } : null,
    lastCustomerAt: t.lastCustomerAt,
    lastStaffAt: t.lastStaffAt,
    solvedAt: t.solvedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    messages: t.messages?.map((m: any) => ({ id: m.id, fromStaff: m.fromStaff, internal: m.internal, author: who.get(m.authorUserId) || 'Someone', body: m.body, at: m.createdAt })),
  };
}

/** Tell every active Support (and owner-level) staff member a ticket arrived. Best effort. */
export async function tellStaff(t: { id: string; number: number; subject: string; accountId: string; priority: string }) {
  const ops = await platformPrisma.platformOperator.findMany({ where: { active: true, role: { in: ['SUPPORT', 'SUPER_ADMIN'] } }, select: { userId: true } });
  const users = ops.length ? await platformPrisma.user.findMany({ where: { id: { in: ops.map((o) => o.userId) }, isActive: true }, select: { email: true, fullName: true } }) : [];
  const account = await platformPrisma.account.findUnique({ where: { id: t.accountId }, select: { name: true } });
  await Promise.all(
    users.map((u) =>
      sendTemplate({
        templateKey: 'support.ticket_opened',
        to: u.email,
        transactional: true,
        relatedType: 'SupportTicket',
        relatedId: t.id,
        data: { userName: u.fullName || '', ticket: ticketCode(t.number), subject: t.subject, customer: account?.name || 'A customer', priority: t.priority.toLowerCase(), opsUrl: `${OPS_URL()}/#/tickets/${t.id}` },
      }).catch(() => null),
    ),
  );
}

const APP_URL = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
const OPS_URL = () => (process.env.OPS_URL || 'https://ops.clor.in').replace(/\/$/, '');

export class ExistingPaymentTicketError extends TicketError {
  constructor(public ticket: { id: string; code: string; status: string }) {
    super('A ticket already exists for this payment. Your new message was not sent.', 409);
  }
}

// Lock the invoice before checking for an existing conversation on submit.
// Concurrent requests then see the committed ticket even if its subject changed.
async function paymentQuestion(db: PlatformDb, accountId: string, userId: string, invoiceId: string, lock: boolean) {
  if (lock) {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "BillingInvoice" WHERE "accountId" = ${accountId} AND id = ${invoiceId}
      AND status IN ('ISSUED', 'PAID', 'VOID') FOR UPDATE`;
    if (!rows.length) throw new TicketError('No such invoice.', 404);
  }
  const member = await db.accountMembership.findUnique({
    where: { accountId_userId: { accountId, userId } }, select: { role: true, status: true },
  });
  if (member?.status !== 'ACTIVE' || !ACCOUNT_BILLING.some(role => role === member.role)) {
    throw new TicketError('Ask the account owner to check Billing.', 403);
  }
  const invoice = await db.billingInvoice.findFirst({
    where: { id: invoiceId, accountId, status: { in: ['ISSUED', 'PAID', 'VOID'] } },
    select: { id: true, number: true },
  });
  if (!invoice?.number) throw new TicketError('No such invoice.', 404);
  const all = member.role === 'OWNER' || member.role === 'ADMIN';
  const ticket = await db.supportTicket.findFirst({
    where: { accountId, billingInvoiceId: invoice.id, status: { in: ['OPEN', 'WAITING', 'SOLVED'] }, ...(all ? {} : { openedByUserId: userId }) },
    orderBy: { updatedAt: 'desc' }, select: { id: true, number: true, status: true },
  });
  return { ...invoice, ticket: ticket ? { id: ticket.id, code: ticketCode(ticket.number), status: ticket.status } : null };
}

export function paymentTicketFor(accountId: string, userId: string, invoiceId: string) {
  return outsideTenant('support: check an invoice question', () => paymentQuestion(platformPrisma, accountId, userId, invoiceId, false));
}

// Serialise sends by one author until the message commits. The unique
// constraint is the backstop. A retry reads current data through the normal
// access checks instead of caching an old conversation or a private note.
async function submission(db: PlatformDb, authorUserId: string, submissionId: string | undefined, fields: unknown[]) {
  if (!submissionId) return { earlier: null, data: {} };
  const submissionHash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  await db.$queryRaw`SELECT id FROM "User" WHERE id = ${authorUserId} FOR NO KEY UPDATE`;
  const prior = await db.supportMessage.findUnique({
    where: { authorUserId_submissionId: { authorUserId, submissionId } },
    select: { submissionHash: true, ticketId: true },
  });
  if (prior && prior.submissionHash !== submissionHash) {
    throw new TicketError('The original message was saved. Check the conversation before sending different details.', 409);
  }
  return { earlier: prior?.ticketId, data: { submissionId, submissionHash } };
}

// A setup handover stores its ticket reference in the same transaction.
// Send staff notifications only after that transaction commits.
export async function writeTicket(db: PlatformDb, input: Parameters<typeof openTicket>[0], receipt: { submissionId?: string; submissionHash?: string } = {}) {
  const recent = await db.supportTicket.count({ where: { openedByUserId: input.userId, createdAt: { gte: new Date(Date.now() - 3600_000) } } });
  if (recent >= OPEN_PER_HOUR) throw new TicketError('You have opened many tickets in the last hour. Add to an open one, or try again later.', 429);
  const now = new Date();
  return db.supportTicket.create({
    data: {
      accountId: input.accountId,
      orgId: input.orgId,
      openedByUserId: input.userId,
      billingInvoiceId: input.billingInvoiceId,
      readerReport: input.reader?.current,
      subject: input.subject,
      category: input.category,
      app: input.app,
      priority: input.urgent ? 'URGENT' : 'NORMAL',
      requestId: input.requestId,
      engineeringConsentAt: input.engineeringConsent ? now : null,
      screenshot: input.screenshot ? { create: { image: input.screenshot } } : undefined,
      lastCustomerAt: now,
      messages: { create: { authorUserId: input.userId, body: input.body, ...receipt } },
    },
    include: ticketDetails,
  });
}

export class ExistingReaderTicketError extends TicketError {
  constructor(public ticket: { id: string; code: string }) {
    super('Check your existing ticket for this reader.', 409);
  }
}

export async function openTicket(input: { accountId: string; orgId: string | null; userId: string; subject: string; body: string; category: string; app: string | null; urgent: boolean; requestId: string | null; billingInvoiceId?: string; engineeringConsent?: boolean; screenshot?: Buffer; submissionId?: string;
  reader?: { deviceId: string; version: string; current?: ReaderHelp };
}) {
  return outsideTenant('support: open a ticket', async () => {
    const invoiceId = input.billingInvoiceId;
    const t = await platformPrisma.$transaction(async tx => {
      const receipt = await submission(tx, input.userId, input.submissionId, [
        'open', input.accountId, input.orgId, invoiceId, input.subject, input.body, input.category,
        input.app, input.urgent, input.requestId, !!input.engineeringConsent,
        input.screenshot && createHash('sha256').update(input.screenshot).digest('hex'),
        ...(input.reader ? ['reader', input.reader.deviceId, input.reader.version] : []),
      ]);
      if (receipt.earlier) {
        const original = await tx.supportTicket.findFirst({
          where: { id: receipt.earlier, accountId: input.accountId, openedByUserId: input.userId }, include: ticketDetails,
        });
        if (!original) throw new TicketError('No such ticket.', 404);
        return { ...original, replayed: true };
      }
      if (input.reader) {
        // submission() holds the reporter lock. Check a replay before comparing
        // live totals so a new punch cannot turn a lost reply into a second case.
        const { deviceId, version, current } = input.reader;
        const earlier = await tx.supportTicket.findFirst({
          where: { accountId: input.accountId, orgId: input.orgId, openedByUserId: input.userId,
            status: { in: ['OPEN', 'WAITING', 'SOLVED'] }, readerReport: { path: ['deviceId'], equals: deviceId } },
          select: { id: true, number: true },
        });
        if (earlier) throw new ExistingReaderTicketError({ id: earlier.id, code: ticketCode(earlier.number) });
        if (!current || current.deviceId !== deviceId || current.version !== version) {
          throw new TicketError('The reader or branch changed. Refresh Integrations and review the latest details before sharing.', 409);
        }
      }
      if (invoiceId) {
        const { ticket } = await paymentQuestion(tx, input.accountId, input.userId, invoiceId, true);
        if (ticket) throw new ExistingPaymentTicketError(ticket);
      }
      return { ...await writeTicket(tx, input, receipt.data), replayed: false };
    });
    if (!t.replayed) void tellStaff(t).catch(() => {});
    return t;
  });
}

/** A customer's tickets: everyone sees their own; account owners and admins see the account's. */
// Use the same scope and database snapshot for every count and page.
// List rows deliberately exclude messages, attachments and internal fields.
export async function customerTicketPage(accountId: string, userId: string, wholeAccount: boolean,
  filters: { view: 'all' | 'open' | 'waiting' | 'done'; q: string; page: number; pageSize: number }) {
  const { pageSize } = filters;
  const scope = { accountId, ...(wholeAccount ? {} : { openedByUserId: userId }), ...ticketSearch(filters.q) };
  const status = { all: undefined, open: ['OPEN', 'WAITING'], waiting: ['WAITING'], done: ['SOLVED', 'CLOSED'] }[filters.view];
  return outsideTenant('support: ticket history', async () => {
    const totals = platformPrisma.supportTicket.groupBy({ by: ['status'], where: scope, _count: { _all: true } });
    const [groups, rows] = await platformPrisma.$transaction([
      totals,
      platformPrisma.supportTicket.findMany({
        where: { ...scope, ...(status ? { status: { in: status } } : {}) },
        orderBy: [{ updatedAt: 'desc' }, { number: 'desc' }],
        skip: filters.page * pageSize, take: pageSize,
        select: { id: true, number: true, subject: true, status: true, checkState: true, app: true, updatedAt: true, openedByUserId: true },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    const counts = { OPEN: 0, WAITING: 0, SOLVED: 0, CLOSED: 0 };
    for (const group of groups) {
      if (Object.hasOwn(counts, group.status)) counts[group.status as keyof typeof counts] = group._count._all;
    }
    const total = groups.reduce((sum, group) => sum + (!status || status.includes(group.status) ? group._count._all : 0), 0);
    const who = await names(rows.map(t => t.openedByUserId));
    return { wholeAccount, page: filters.page, pageSize, counts, total,
      tickets: rows.map(({ number, openedByUserId, ...row }) => ({
        ...row, code: ticketCode(number), openedBy: who.get(openedByUserId) || 'Someone',
      })) };
  });
}

export async function ticketsFor(accountId: string, userId: string, wholeAccount: boolean) {
  return outsideTenant('support: a customer’s tickets', () =>
    platformPrisma.supportTicket.findMany({ where: { accountId, ...(wholeAccount ? {} : { openedByUserId: userId }) }, orderBy: { updatedAt: 'desc' }, take: 100 }),
  );
}

export async function ticketForCustomer(accountId: string, userId: string, wholeAccount: boolean, id: string) {
  const t = await outsideTenant('support: one ticket', () =>
    platformPrisma.supportTicket.findFirst({ where: { id, accountId, ...(wholeAccount ? {} : { openedByUserId: userId }) }, include: ticketDetails }),
  );
  if (!t) throw new TicketError('No such ticket.', 404);
  return t;
}

// A past success stays in the conversation. It cannot verify work after reopening.
export const clearConfirmation = { checkState: null, checkedAt: null, checkRequestedAt: null };
export const clearFollowUp = { followUpAt: null, followUpAction: null };
// Advance even when two writes land in the same millisecond.
export const nextTime = (t: SupportTicket) => new Date(Math.max(Date.now(), +t.updatedAt + 1));
export const needsCheck = (t: SupportTicket) => t.checkState === 'PENDING' || t.checkState === 'FAILED';
export const readerUnconfirmed = (t: SupportTicket) => Boolean(t.readerReport) && t.checkState !== 'PASSED';
export const ticketChanged = () => new TicketError('This ticket changed. Refresh it before continuing.', 409);

export async function customerReply(t: SupportTicket, userId: string, body: string, submissionId?: string, reviewedAt?: string) {
  return outsideTenant('support: customer reply', () => platformPrisma.$transaction(async tx => {
    const receipt = await submission(tx, userId, submissionId, ['reply', t.accountId, t.id, body, reviewedAt]);
    if (receipt.earlier) return true;
    if (t.status === 'CLOSED') throw new TicketError('This ticket is closed. Open a new one and mention its number.', 409);
    if (reviewedAt && Date.parse(reviewedAt) !== +t.updatedAt) throw ticketChanged();
    const now = nextTime(t);
    const changed = await tx.supportTicket.updateMany({
      where: { id: t.id, updatedAt: t.updatedAt },
      data: { status: 'OPEN', lastCustomerAt: now, solvedAt: null, updatedAt: now,
        ...(t.followUpAction === 'CHECK_CLIENT' && clearFollowUp),
        ...(t.checkState === 'PASSED' ? clearConfirmation : {}) },
    });
    if (!changed.count) throw ticketChanged();
    await tx.supportMessage.create({ data: { ticketId: t.id, authorUserId: userId, body, ...receipt.data } });
    return false;
  }));
}

export async function customerSolved(t: SupportTicket, reviewedAt?: string) {
  if (t.status === 'CLOSED' || t.status === 'SOLVED') return;
  // A newer staff plan must not be cleared by an old customer screen.
  if ((!reviewedAt && t.followUpAt) || (reviewedAt && Date.parse(reviewedAt) !== +t.updatedAt)) throw ticketChanged();
  if (needsCheck(t)) throw new TicketError('Use the check on this ticket to tell us whether it works.', 409);
  if (t.readerReport && !reviewedAt) throw ticketChanged();
  const now = nextTime(t);
  const changed = await outsideTenant('support: customer says solved', () => platformPrisma.supportTicket.updateMany({
    where: { id: t.id, updatedAt: t.updatedAt }, data: { ...clearFollowUp, status: 'SOLVED', solvedAt: now, updatedAt: now,
      ...(t.readerReport && { checkState: 'PASSED', checkedAt: now }) },
  }));
  if (!changed.count) throw ticketChanged();
}

export async function customerCheck(t: SupportTicket, userId: string, result: 'PASSED' | 'FAILED', reviewedAt: string, note?: string, submissionId?: string) {
  const passed = result === 'PASSED';
  return outsideTenant('support: customer checked the original task', () => platformPrisma.$transaction(async tx => {
    // Look up an acknowledged attempt before validating the current state. A
    // newer check may already be pending and must never receive the old answer.
    const receipt = await submission(tx, userId, submissionId, ['check', t.accountId, t.id, reviewedAt, result, note || '']);
    if (receipt.earlier) return true;
    if (!needsCheck(t) || t.status === 'CLOSED' || +t.updatedAt !== Date.parse(reviewedAt)
        || (result === 'FAILED' && t.checkState === 'FAILED')) throw ticketChanged();
    const now = nextTime(t);
    const changed = await tx.supportTicket.updateMany({
      where: { id: t.id, updatedAt: t.updatedAt },
      // A failed check is also a reply. Keep the case open and preserve any
      // separate promise to call, answer or consult Engineering.
      data: { ...((passed || t.followUpAction === 'CHECK_CLIENT') && clearFollowUp),
        status: passed ? 'SOLVED' : 'OPEN', solvedAt: passed ? now : null, checkState: result,
        checkedAt: now, lastCustomerAt: now, updatedAt: now },
    });
    if (!changed.count) throw ticketChanged();
    const outcome = passed ? 'I checked the original task and it works now.' : 'I checked the original task and it still fails.';
    await tx.supportMessage.create({ data: { ticketId: t.id, authorUserId: userId, body: note ? outcome + '\n' + note : outcome, ...receipt.data } });
    return false;
  }));
}

/** A private note never changes customer status or sends mail. */
export async function staffReply(t: SupportTicket, operatorId: string, input: {
  body: string; internal?: boolean; solve?: boolean; requestCheck?: boolean; keepWithSupport?: boolean; submissionId?: string; reviewedAt?: string; savedReplyId?: string;
}) {
  const { body, internal = false, requestCheck = false, reviewedAt, submissionId, savedReplyId } = input;
  const solve = !internal && Boolean(input.solve);
  const keep = input.keepWithSupport === true;
  if (keep && (internal || solve || requestCheck)) throw new TicketError('Choose one next step for this reply.');
  return outsideTenant('support: staff reply', async () => {
    const replayed = await platformPrisma.$transaction(async tx => {
      const receipt = await submission(tx, operatorId, submissionId, [
        'staff', t.accountId, t.id, body, internal, solve, requestCheck, reviewedAt, savedReplyId,
        // Preserve receipts from older clients when the reply asks the client to act.
        ...(keep ? ['keepWithSupport'] : []),
      ]);
      if (receipt.earlier) return true;
      if (t.status === 'CLOSED' && !internal) throw new TicketError('This ticket is closed. Add an internal note, or open it again first.', 409);
      if ((!reviewedAt && requestCheck) || (reviewedAt && Date.parse(reviewedAt) !== +t.updatedAt)) throw ticketChanged();
      if (keep && (!reviewedAt || !t.followUpAt || !['CALL', 'CHECK_ENGINEERING'].includes(t.followUpAction || '') ||
          t.status === 'SOLVED' || needsCheck(t))) throw ticketChanged();
      if (requestCheck && (internal || solve || t.status === 'SOLVED' || t.checkState === 'PENDING')) throw ticketChanged();
      if (solve && (needsCheck(t) || readerUnconfirmed(t))) throw new TicketError('Wait for the customer to confirm the original task works.', 409);
      const now = nextTime(t);
      const staffNext = keep || (t.checkState === 'FAILED' && !requestCheck);
      const status = solve ? 'SOLVED' : staffNext ? 'OPEN' : 'WAITING';
      if (!internal) {
        const changed = await tx.supportTicket.updateMany({
          where: { id: t.id, updatedAt: t.updatedAt, status: { not: 'CLOSED' } },
          // Finish a reviewed reply task in the same write as the public
          // message. A legacy request without a revision cannot retire a plan.
          data: { ...((solve || (reviewedAt && t.followUpAction === 'REPLY')) && clearFollowUp),
            status, lastStaffAt: now, solvedAt: solve ? now : null, updatedAt: now,
            assignedOperatorId: t.assignedOperatorId || operatorId,
            ...(!solve && t.checkState === 'PASSED' && clearConfirmation),
            ...(requestCheck ? { checkState: 'PENDING', checkRequestedAt: now, checkedAt: null } : {}) },
        });
        if (!changed.count) throw ticketChanged();
      }
      await tx.supportMessage.create({ data: { ticketId: t.id, authorUserId: operatorId, body, fromStaff: true, internal, ...receipt.data } });
      if (savedReplyId && !internal) await tx.supportSavedReply.updateMany({ where: { id: savedReplyId }, data: { usedCount: { increment: 1 } } });
      return false;
    });
    if (replayed) return { replayed, told: null };
    if (internal) return { replayed, told: false };
    const u = await platformPrisma.user.findUnique({ where: { id: t.openedByUserId }, select: { email: true, fullName: true, isActive: true } });
    if (!u?.isActive) return { replayed, told: false };
    const sent = await sendTemplate({
      templateKey: 'support.ticket_reply',
      to: u.email,
      accountId: t.accountId,
      transactional: true,
      relatedType: 'SupportTicket',
      relatedId: t.id,
      data: { userName: u.fullName || '', ticket: ticketCode(t.number), subject: t.subject, reply: body, ticketUrl: `${APP_URL()}/?app=admin&open=support&ticket=${t.id}`, solved: requestCheck ? 'Please open this ticket in Admin Centre and tell us whether the original task works now.' : keep ? 'Support has the next step. You can reply in Admin Centre if anything changes.' : solve ? 'We think this is solved. If it is not, reply and the ticket opens again.' : 'Reply from the Admin center (Help and support) if you need anything else.' },
    }).catch(() => null);
    return { replayed, told: sent?.status === 'SENT' };
  });
}
