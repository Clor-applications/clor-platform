import type { Request } from 'express';

import { platformPrisma } from '../../utils/platformPrisma.js';
import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { recordAudit } from '../auditTrail.js';
import { appStanding } from '../subscriptions.js';

/**
 * Compliance plugin, first piece: closed periods reopen only with a second
 * person's approval (docs/platform/PLUGINS-PLAN.md, "After steps 1-2").
 *
 * Without Compliance a payroll approver reopens a locked payroll period, and
 * an attendance approver a closed month, on their own. With it, the direct
 * reopen is refused and someone asks instead, saying why; a different person
 * who could have reopened it approves or refuses, and the request stays as the
 * record an auditor reads. Books periods follow once the Books developer
 * agrees.
 */

export const REOPEN_KINDS = ['PAYROLL_PERIOD', 'ATTENDANCE_MONTH'] as const;
export type ReopenKind = (typeof REOPEN_KINDS)[number];

export class ReopenError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

/** Whether this account's closed periods need an approved request to reopen. */
export async function reopenNeedsApproval(accountId: string) {
  return (await appStanding(accountId, 'compliance')).state === 'entitled';
}
reopenNeedsApproval.body = (what: 'period' | 'month') => ({
  error: `Compliance is on for this company, so a closed ${what} reopens only when someone else approves. Ask for the reopen under Admin center → Period locks.`,
  code: 'REOPEN_NEEDS_APPROVAL',
});

const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** The closed thing a request is about, with its label; null when it is not closed. */
export async function closedSubject(orgId: string, kind: ReopenKind, subjectId: string) {
  if (kind === 'PAYROLL_PERIOD') {
    const p = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: subjectId }, select: { id: true, name: true, isLocked: true } });
    return p?.isLocked ? { label: p.name } : null;
  }
  if (!/^\d{4}-\d{2}$/.test(subjectId)) return null;
  const lock = await peoplePrisma.attendanceMonthLock.findUnique({ where: { orgId_month: { orgId, month: subjectId } }, select: { id: true } });
  return lock ? { label: monthLabel(subjectId) } : null;
}

/** Everything closed in the company and the requests about it, for Admin center → Period locks. */
export async function lockRegister(orgId: string, show: { payroll: boolean; attendance: boolean }) {
  const [periods, months, requests] = await Promise.all([
    show.payroll
      ? payrollPrisma.payrollPeriod.findMany({ where: { orgId }, orderBy: { startDate: 'desc' }, take: 36, select: { id: true, name: true, startDate: true, endDate: true, isLocked: true, updatedAt: true } })
      : [],
    show.attendance ? peoplePrisma.attendanceMonthLock.findMany({ where: { orgId }, orderBy: { month: 'desc' }, take: 36, select: { month: true, lockedAt: true, lockedByUserId: true } }) : [],
    outsideTenant('compliance: reopen requests', () =>
      platformPrisma.cmpReopenRequest.findMany({
        where: { orgId, kind: { in: [...(show.payroll ? ['PAYROLL_PERIOD'] : []), ...(show.attendance ? ['ATTENDANCE_MONTH'] : [])] } },
        orderBy: { requestedAt: 'desc' },
        take: 200,
      }),
    ),
  ]);
  const userIds = [...new Set([...months.map((m) => m.lockedByUserId), ...requests.flatMap((r) => [r.requestedById, r.decidedById].filter(Boolean) as string[])])];
  const users = userIds.length ? await outsideTenant('compliance: names', () => platformPrisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true } })) : [];
  const name = new Map(users.map((u) => [u.id, u.fullName || u.email]));
  const who = (id: string | null) => (id ? { id, name: name.get(id) || 'Someone' } : null);
  return {
    payroll: periods.map((p) => ({ id: p.id, label: p.name, from: p.startDate, to: p.endDate, locked: p.isLocked })),
    attendance: months.map((m) => ({ id: m.month, label: monthLabel(m.month), lockedAt: m.lockedAt, lockedBy: who(m.lockedByUserId) })),
    requests: requests.map((r) => ({
      id: r.id,
      kind: r.kind,
      subjectId: r.subjectId,
      subjectLabel: r.subjectLabel,
      reason: r.reason,
      status: r.status,
      requestedAt: r.requestedAt,
      requestedBy: who(r.requestedById),
      decidedAt: r.decidedAt,
      decidedBy: who(r.decidedById),
      decisionNote: r.decisionNote,
    })),
  };
}

export async function askToReopen(req: Request, input: { kind: ReopenKind; subjectId: string; reason: string }) {
  const { accountId, orgId } = req.tenant!;
  const subject = await closedSubject(orgId, input.kind, input.subjectId);
  if (!subject) throw new ReopenError(409, 'That period is not closed, so there is nothing to reopen.', 'NOT_CLOSED');
  try {
    const row = await outsideTenant('compliance: ask to reopen', () =>
      platformPrisma.cmpReopenRequest.create({
        data: { accountId, orgId, kind: input.kind, subjectId: input.subjectId, subjectLabel: subject.label, reason: input.reason, requestedById: req.auth!.userId },
      }),
    );
    await recordAudit(req, { entity: 'REOPEN_REQUEST', entityId: row.id, action: 'CREATE', message: `Asked to reopen ${subject.label}: ${input.reason}`, metadata: { kind: input.kind, subjectId: input.subjectId } });
    return row;
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new ReopenError(409, `Someone has already asked to reopen ${subject.label}. Decide that request first.`, 'ALREADY_ASKED');
    throw e;
  }
}

async function pending(orgId: string, id: string) {
  const r = await outsideTenant('compliance: read a reopen request', () => platformPrisma.cmpReopenRequest.findFirst({ where: { id, orgId } }));
  if (!r) throw new ReopenError(404, 'No such request.', 'NOT_FOUND');
  if (r.status !== 'PENDING') throw new ReopenError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
  return r;
}

/** Claim a pending request for a decision; false when someone else decided it first. */
const claim = (id: string, data: { status: string; decidedById: string | null; decidedAt: Date | null; decisionNote: string | null }, from = 'PENDING') =>
  outsideTenant('compliance: decide a reopen request', async () => (await platformPrisma.cmpReopenRequest.updateMany({ where: { id, status: from }, data })).count === 1);

/**
 * Approve, then reopen. The approver must be someone other than whoever
 * asked; the route has already checked they could reopen it themselves.
 */
export async function approveReopen(req: Request, id: string, note: string | null) {
  const { accountId, orgId } = req.tenant!;
  const r = await pending(orgId, id);
  const me = req.auth!.userId;
  if (r.requestedById === me) throw new ReopenError(403, 'Someone other than the person who asked must approve a reopen.', 'SAME_PERSON');
  if (!(await claim(id, { status: 'APPROVED', decidedById: me, decidedAt: new Date(), decisionNote: note }))) throw new ReopenError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
  const extra = { reopenRequestId: r.id, requestedByUserId: r.requestedById, approvedByUserId: me };
  try {
    if (r.kind === 'PAYROLL_PERIOD') {
      const done = await payrollPrisma.payrollPeriod.updateMany({ where: { orgId, id: r.subjectId, isLocked: true }, data: { isLocked: false, status: 'OPEN' } });
      if (!done.count) throw new ReopenError(409, `${r.subjectLabel} is no longer closed.`, 'NOT_CLOSED');
      await recordAudit(req, { entity: 'PAYROLL_PERIOD', entityId: r.subjectId, action: 'UNLOCK', message: `Payroll period ${r.subjectLabel} reopened on an approved request: ${r.reason}`, metadata: extra });
    } else {
      const { reopenAttendanceMonth } = await import('../attendance/monthReopen.js');
      const done = await reopenAttendanceMonth(req, { accountId, orgId, month: r.subjectId, reason: r.reason, extra });
      if (!done) throw new ReopenError(409, `${r.subjectLabel} is no longer closed.`, 'NOT_CLOSED');
    }
  } catch (e) {
    /* Not reopened: the request goes back to waiting, so the record never says approved for a reopen that did not happen. */
    await claim(id, { status: 'PENDING', decidedById: null, decidedAt: null, decisionNote: null }, 'APPROVED');
    throw e;
  }
  await recordAudit(req, { entity: 'REOPEN_REQUEST', entityId: r.id, action: 'APPROVE', message: `Approved reopening ${r.subjectLabel}${note ? `: ${note}` : ''}`, metadata: { kind: r.kind, subjectId: r.subjectId } });
  return { id: r.id, status: 'APPROVED' };
}

export async function refuseReopen(req: Request, id: string, note: string) {
  const r = await pending(req.tenant!.orgId, id);
  const me = req.auth!.userId;
  if (r.requestedById === me) throw new ReopenError(403, 'Withdraw your own request instead of refusing it.', 'SAME_PERSON');
  if (!(await claim(id, { status: 'REJECTED', decidedById: me, decidedAt: new Date(), decisionNote: note }))) throw new ReopenError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
  await recordAudit(req, { entity: 'REOPEN_REQUEST', entityId: r.id, action: 'REJECT', message: `Refused reopening ${r.subjectLabel}: ${note}`, metadata: { kind: r.kind, subjectId: r.subjectId } });
  return { id: r.id, status: 'REJECTED' };
}

export async function withdrawReopen(req: Request, id: string) {
  const r = await pending(req.tenant!.orgId, id);
  const me = req.auth!.userId;
  if (r.requestedById !== me) throw new ReopenError(403, 'Only the person who asked can withdraw a request.', 'NOT_YOURS');
  if (!(await claim(id, { status: 'CANCELLED', decidedById: me, decidedAt: new Date(), decisionNote: null }))) throw new ReopenError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
  await recordAudit(req, { entity: 'REOPEN_REQUEST', entityId: r.id, action: 'CANCEL', message: `Withdrew the request to reopen ${r.subjectLabel}`, metadata: { kind: r.kind, subjectId: r.subjectId } });
  return { id: r.id, status: 'CANCELLED' };
}

export async function requestKind(orgId: string, id: string) {
  const r = await outsideTenant('compliance: read a reopen request', () => platformPrisma.cmpReopenRequest.findFirst({ where: { id, orgId }, select: { kind: true } }));
  return (r?.kind as ReopenKind | undefined) || null;
}
