import { createHash } from 'node:crypto';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { TWO_PERSON_TYPES } from './approvals/spec.js';
import { checkRecipient, HandoverRefused } from './handoverAccess.js';
export { HandoverRefused } from './handoverAccess.js';

/** Public People handover contract for the platform. The caller supplies the
 * authorised company IDs. No People record or request contents leave here. */
export type Workload = { approvals: number; deskRequests: number; exceptions: number };
export type HandoverScope = { accountId: string; orgIds: string[]; userId: string; userVersion: Date };
type Successor = { userId: string; orgIds: string[] };
const deskStates = ['OPEN', 'WAITING_EMPLOYEE', 'REOPENED'];
const exceptionStates = ['OPEN', 'IN_PROGRESS'];

// A retry only moves work still assigned to the leaver. Check every company
// before any write, and roll back all People changes on a conflicting decision.
export function peopleHandover(scope: HandoverScope, action: 'inspect' | 'transfer', successor?: Successor, expectedReview?: string) {
  return outsideTenant('People handover across authorised companies of one account', () =>
    peoplePrisma.$transaction(async tx => {
      const { accountId, orgIds, userId } = scope;
      const where = { accountId, orgId: { in: orgIds } };
      const desk = { ...where, assigneeUserId: userId, status: { in: deskStates } };
      const exceptions = { ...where, assigneeUserId: userId, status: { in: exceptionStates } };
      const waiting = { ...where, status: 'WAITING', OR: [{ approverUserId: userId }, { candidateUserIds: { array_contains: [userId] } }] };
      const [requests, issues, steps] = await Promise.all([
        tx.deskRequest.findMany({ where: desk, select: { id: true, orgId: true, employeeId: true }, orderBy: { id: 'asc' } }),
        tx.attendanceExceptionState.findMany({ where: exceptions, select: { id: true, orgId: true, key: true }, orderBy: { id: 'asc' } }),
        tx.approvalStep.findMany({
          where: waiting, orderBy: { id: 'asc' },
          select: {
            id: true, orgId: true, requestId: true, order: true, mode: true, candidateUserIds: true, approverUserId: true,
            request: { select: { requesterUserId: true, subjectEmployeeId: true, sourceKind: true, requestType: true } },
          },
        }),
      ]);
      const pending: Workload = { approvals: steps.length, deskRequests: requests.length, exceptions: issues.length };
      // Compare the actual assignments inside the same People transaction that
      // moves them. Only totals and a version leave People, never request details.
      const review = createHash('sha256').update(JSON.stringify([
        accountId, userId, scope.userVersion, [...orgIds].sort(), requests, issues, steps,
      ])).digest('hex');
      if (action === 'inspect') return { pending, review };
      if (review !== expectedReview) throw new HandoverRefused('HANDOVER_CHANGED',
        'This person, their companies or their open work may have changed. Check again before ending sign-in.');
      if (!(requests.length || issues.length || steps.length)) return { pending, review };
      if (!successor) throw new HandoverRefused('HANDOVER_REQUIRED', 'Choose who will take over the open work before marking this person as left.');
      const allowed = new Set(successor.orgIds);
      if ([...requests, ...issues, ...steps].some(row => !allowed.has(row.orgId)))
        throw new HandoverRefused('HANDOVER_COVERAGE', 'Choose someone who works in every company with pending work, or reassign that work there first.');
      const to = successor.userId;
      // The approvals engine refuses a request made by, about or involving
      // the decision maker. Check both the sign-in and linked employee identities.
      if (steps.length) {
        const people = await tx.employee.findMany({ where: { ...where, userId: to }, select: { id: true, orgId: true } });
        const self = new Set(people.map(p => p.id));
        const users = [to, ...people.map(p => 'portal:' + p.id)];
        const involved = steps.some(({ request: r }) => users.includes(r.requesterUserId) || (r.subjectEmployeeId && self.has(r.subjectEmployeeId)));
        if (involved || (people.length && await tx.approvalRequest.findFirst({
          where: { accountId, id: { in: steps.map(step => step.requestId) },
            OR: people.map(p => ({ orgId: p.orgId, payload: { path: ['partyEmployeeIds'], array_contains: [p.id] } })) },
          select: { id: true },
        }))) throw new HandoverRefused('SELF_APPROVAL', 'Choose someone who is not involved in the request and can decide it independently.');
        const all = steps.filter(step => step.mode === 'ALL');
        if (all.length) {
          const conflict = await tx.approvalStep.findFirst({
            where: { ...where, OR: all.map(step => ({ requestId: step.requestId, order: step.order, OR: [
              { status: 'APPROVED', decidedByUserId: { in: users } },
              ...(TWO_PERSON_TYPES.has(step.request.requestType) ? [{ status: 'WAITING', id: { not: step.id },
                OR: users.map(id => ({ candidateUserIds: { array_contains: [id] } })) }] : []),
            ] })) },
            select: { id: true },
          });
          if (conflict) throw new HandoverRefused('HANDOVER_DECIDED', 'A separate approver is needed. Choose someone who has no other part in this decision.');
        }
      }
      const affected = new Set([...requests, ...issues, ...steps].map(row => row.orgId));
      for (const orgId of affected) {
        await runInTenant(orgId, () => checkRecipient(accountId, orgId, to, {
          desk: requests.filter(row => row.orgId === orgId),
          issues: issues.filter(row => row.orgId === orgId),
          approvals: steps.filter(row => row.orgId === orgId),
        }));
      }
      const data = { assigneeUserId: to };
      await tx.deskRequest.updateMany({ where: desk, data });
      await tx.attendanceExceptionState.updateMany({ where: exceptions, data });
      for (const step of steps) {
        const original = Array.isArray(step.candidateUserIds) ? step.candidateUserIds as string[] : [];
        const next = [...new Set([...original.filter(candidate => candidate !== userId), to])];
        await tx.approvalStep.update({
          where: { id: step.id, accountId, orgId: step.orgId, status: 'WAITING' },
          data: { candidateUserIds: next, ...(step.approverUserId === userId ? { approverUserId: to, standInForUserId: userId } : {}) },
        });
      }
      return { pending, review };
    }, { isolationLevel: 'RepeatableRead' })
  );
}
