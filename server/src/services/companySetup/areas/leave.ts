import { peoplePrisma } from '../../../utils/peoplePrisma.js';
import { counter, mapId, mapIds, plain, type AreaModule } from '../types.js';

/**
 * Leave types with every rule on them, and the company's leave policy (the
 * leave year, who approves, the restricted-holiday quota, comp off).
 *
 * References to lists (employee types, departments, grades) are mapped when
 * the lists area came first; an id that was not copied is dropped from the
 * rule. Branch limits are dropped: branches are not copied, and the new
 * company has one. Leave blocks are dated calendar entries naming people, so
 * they stay behind.
 */
const POLICY_FIELDS = ['leaveApproval', 'leavePeriodStartMonth', 'leavePeriodStartDay', 'restrictedHolidayQuota', 'compOffEnabled', 'compOffLeaveTypeId'] as const;

export const leaveArea: AreaModule = {
  key: 'leave',
  label: 'Leave policies',
  description: 'Leave types, how much each gives and the rules for taking it.',
  db: 'people',
  after: ['lists'],
  tables: ['people.LeaveType', 'people.AttendanceSettings'],
  offered: true,
  async capture(source) {
    const types = await peoplePrisma.leaveType.findMany({ where: { orgId: source.orgId }, orderBy: { createdAt: 'asc' } });
    const settings = await peoplePrisma.attendanceSettings.findUnique({ where: { orgId: source.orgId } });
    const policy: Record<string, unknown> = {};
    if (settings) for (const f of POLICY_FIELDS) policy[f] = (settings as any)[f];
    return { leaveTypes: types.map((t) => plain(t, ['branchIds'])), policy: settings ? policy : null };
  },
  async apply(tx, target, data, idMap) {
    const c = counter();
    const types = (data?.leaveTypes || []) as any[];
    /* Pass one: every type exists, so rules that name another type can be mapped. */
    for (const t of types) {
      const had = await tx.leaveType.findFirst({ where: { orgId: target.orgId, name: t.name }, select: { id: true } });
      if (had) {
        idMap[t.id] = had.id;
        c.reused++;
        continue;
      }
      const { id, employeeTypeIds, departmentIds, gradeIds, notWithTypeIds, entitlements, ...fields } = t;
      const made = await tx.leaveType.create({
        data: {
          ...fields,
          accountId: target.accountId,
          orgId: target.orgId,
          createdByUserId: target.userId,
          employeeTypeIds: mapIds(idMap, employeeTypeIds),
          departmentIds: mapIds(idMap, departmentIds),
          gradeIds: mapIds(idMap, gradeIds),
          branchIds: [],
          notWithTypeIds: [],
          entitlements: (Array.isArray(entitlements) ? entitlements : [])
            .map((e: any) => (e?.employeeTypeId ? (mapId(idMap, e.employeeTypeId) ? { ...e, employeeTypeId: mapId(idMap, e.employeeTypeId) } : null) : e))
            .filter(Boolean),
        },
        select: { id: true },
      });
      idMap[id] = made.id;
      c.created++;
    }
    /* Pass two: "not with" names other leave types. */
    for (const t of types) {
      const ids = mapIds(idMap, t.notWithTypeIds);
      if (ids.length) await tx.leaveType.update({ where: { id: idMap[t.id] }, data: { notWithTypeIds: ids } });
    }
    if (data?.policy) {
      const p: Record<string, unknown> = {};
      for (const f of POLICY_FIELDS) if (f in data.policy) p[f] = data.policy[f];
      p.compOffLeaveTypeId = mapId(idMap, data.policy.compOffLeaveTypeId);
      await tx.attendanceSettings.upsert({ where: { orgId: target.orgId }, update: { ...p, updatedByUserId: target.userId }, create: { accountId: target.accountId, orgId: target.orgId, ...p, updatedByUserId: target.userId } });
    }
    return c;
  },
};
