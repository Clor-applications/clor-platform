import { platformPrisma } from '../../utils/platformPrisma.js';
import { resolveAccessUncached } from '../access.js';
import { appGate } from '../appGate.js';
import { getFeatures } from '../features.js';
import { userIsAdmin } from '../roleGuards.js';
import { sortExceptionKeys } from '../attendance/exceptionScope.js';
import { teamOf } from './scope.js';

export class HandoverRefused extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const needs = {
  REQUEST: ['PEOPLE', 'Requests', 'APPROVE', 'approve People requests'],
  DESK: ['PEOPLE', 'HR Cases', 'EDIT', 'answer HR requests'],
  ATTENDANCE: ['ATTENDANCE', 'Attendance Requests', 'APPROVE', 'decide attendance requests'],
  LEAVE: ['ATTENDANCE', 'Leave Requests', 'APPROVE', 'decide leave requests'],
  OVERTIME: ['ATTENDANCE', 'Attendance Records', 'EDIT', 'update attendance records'],
  FIELD_PUNCH: ['ATTENDANCE', 'Attendance Devices', 'EDIT', 'review field punches'],
} as const;
type Kind = keyof typeof needs;
type Work = {
  desk: { employeeId: string }[];
  issues: { key: string }[];
  approvals: { request: { sourceKind: string | null; subjectEmployeeId: string | null } }[];
};

// Check each queue in a branch the recipient can actually enter. A view right
// in one branch and an edit right in another do not make a usable assignment.
export async function checkRecipient(accountId: string, orgId: string, userId: string, work: Work) {
  const required = new Set<Kind>();
  if (work.desk.length) required.add('DESK');
  if (work.issues.length) required.add('OVERTIME');
  for (const { request } of work.approvals) {
    const source = request.sourceKind;
    if (!source) required.add('REQUEST');
    else if (source === 'LEAVE' || source === 'ATTENDANCE' || source === 'FIELD_PUNCH' || source === 'OVERTIME') required.add(source);
    else throw new HandoverRefused('HANDOVER_SCOPE', 'Reassign this approval in its original app before ending sign-in.');
  }
  const [features, admin] = await Promise.all([getFeatures(accountId, orgId), userIsAdmin(accountId, orgId, userId)]);
  const branches = await platformPrisma.branch.findMany({
    where: { accountId, orgId, isActive: true, org: { archivedAt: null },
      ...(!admin && { users: { some: { accountId, orgId, userId } } }) },
    select: { id: true },
  });
  if (!branches.length) throw new HandoverRefused('HANDOVER_ACCESS', 'Choose a colleague with an active branch in every company with open work.');
  const people = required.has('REQUEST') || required.has('DESK');
  const time = [...required].some(kind => needs[kind][0] === 'ATTENDANCE');
  if (people && (!features.people || await appGate(accountId, ['people'], 'POST', { name: 'People', app: 'people' })))
    throw new HandoverRefused('HANDOVER_APP', 'People changes are unavailable in an affected company. Ask its administrator to check the open work. Suspend access separately if urgent.');
  if (time && (!features.attendance || await appGate(accountId, ['attendance', 'people'], 'POST', { name: 'Attendance', app: 'attendance' })))
    throw new HandoverRefused('HANDOVER_APP', 'Attendance changes are unavailable in an affected company. Ask its administrator to check the open work. Suspend access separately if urgent.');

  const teamOnly = new Set<Kind>();
  for (const branch of branches) {
    const access = await resolveAccessUncached(accountId, orgId, userId, branch.id);
    for (const kind of required) {
      const [module, resource, action] = needs[kind];
      const key = module + '::' + resource + '::';
      if (!access.permissions.has(key + 'VIEW') || !access.permissions.has(key + action)) continue;
      if (access.ownDocumentsOnly) teamOnly.add(kind);
      else required.delete(kind);
    }
    if (!required.size) return;
  }
  for (const kind of required) {
    if (!teamOnly.has(kind)) throw new HandoverRefused('HANDOVER_ACCESS',
      `Choose a colleague who can ${needs[kind][3]} in every company with that work. Nothing was transferred.`);
  }
  const scope = await teamOf(orgId, userId);
  if (scope.all) return;
  const ids = new Set(scope.ids);
  const outsideDesk = required.has('DESK') && work.desk.some(row => !ids.has(row.employeeId));
  const outsideApprovals = work.approvals.some(({ request }) =>
    required.has((request.sourceKind || 'REQUEST') as Kind) && request.subjectEmployeeId && !ids.has(request.subjectEmployeeId));
  const outsideTime = required.has('OVERTIME') && work.issues.length &&
    (await sortExceptionKeys(orgId, scope, work.issues.map(row => row.key))).live.size !== work.issues.length;
  if (outsideDesk || outsideApprovals || outsideTime) throw new HandoverRefused('HANDOVER_SCOPE',
    'Some work is outside this colleague’s team or needs review. Choose another colleague or reassign it in the original app first.');
}
