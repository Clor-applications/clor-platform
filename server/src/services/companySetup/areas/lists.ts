import { peoplePrisma } from '../../../utils/peoplePrisma.js';
import { counter, mapId, plain, type AreaModule, type IdMap } from '../types.js';

/**
 * People's lists: places (areas), departments, designations (job positions)
 * and job roles, grades, employee types, work types and shifts. A department's
 * head is a person, so it stays behind; parents and the department of a
 * designation are mapped.
 */
const list = (model: string, orgId: string) => (peoplePrisma as any)[model].findMany({ where: { orgId }, orderBy: { createdAt: 'asc' } });

/** Rows ordered so a parent comes before its children (a cycle falls back to the order given). */
function parentsFirst<T extends { id: string; parentId?: string | null }>(rows: T[]): T[] {
  const out: T[] = [];
  const done = new Set<string>();
  const ids = new Set(rows.map((r) => r.id));
  let left = [...rows];
  while (left.length) {
    const ready = left.filter((r) => !r.parentId || !ids.has(r.parentId) || done.has(r.parentId));
    const take = ready.length ? ready : [left[0]];
    for (const r of take) {
      out.push(r);
      done.add(r.id);
    }
    left = left.filter((r) => !done.has(r.id));
  }
  return out;
}

async function findOrCreate(tx: any, model: string, where: Record<string, unknown>, data: Record<string, unknown>, sourceId: string, idMap: IdMap, c: { created: number; reused: number }) {
  const had = await tx[model].findFirst({ where, select: { id: true } });
  if (had) {
    idMap[sourceId] = had.id;
    c.reused++;
    return had.id as string;
  }
  const made = await tx[model].create({ data, select: { id: true } });
  idMap[sourceId] = made.id;
  c.created++;
  return made.id as string;
}

export const listsArea: AreaModule = {
  key: 'lists',
  label: 'Departments, designations and grades',
  description: 'The lists people are filed under.',
  db: 'people',
  after: [],
  tables: ['people.Area', 'people.Department', 'people.JobPosition', 'people.JobRole', 'people.Grade', 'people.EmployeeType', 'people.WorkType', 'people.Shift'],
  offered: true,
  async capture(source) {
    const o = source.orgId;
    const [areas, departments, jobPositions, jobRoles, grades, employeeTypes, workTypes, shifts] = await Promise.all(
      ['area', 'department', 'jobPosition', 'jobRole', 'grade', 'employeeType', 'workType', 'shift'].map((m) => list(m, o))
    );
    return {
      areas: areas.map((r: any) => plain(r)),
      departments: departments.map((r: any) => plain(r, ['headEmployeeId'])),
      jobPositions: jobPositions.map((r: any) => plain(r)),
      jobRoles: jobRoles.map((r: any) => plain(r)),
      grades: grades.map((r: any) => plain(r)),
      employeeTypes: employeeTypes.map((r: any) => plain(r)),
      workTypes: workTypes.map((r: any) => plain(r)),
      shifts: shifts.map((r: any) => plain(r)),
    };
  },
  async apply(tx, target, data, idMap) {
    const c = counter();
    const base = { accountId: target.accountId, orgId: target.orgId, createdByUserId: target.userId };
    const o = target.orgId;
    /* Places and departments: parents first, then each child points at its parent's new id. */
    for (const [model, rows] of [['area', data?.areas], ['department', data?.departments]] as const) {
      for (const r of parentsFirst((rows || []) as any[])) {
        const { id, parentId, ...fields } = r;
        await findOrCreate(tx, model, { orgId: o, name: r.name }, { ...base, ...fields, parentId: mapId(idMap, parentId) }, id, idMap, c);
      }
    }
    for (const r of (data?.jobPositions || []) as any[]) {
      const { id, departmentId, ...fields } = r;
      await findOrCreate(tx, 'jobPosition', { orgId: o, name: r.name }, { ...base, ...fields, departmentId: mapId(idMap, departmentId) }, id, idMap, c);
    }
    for (const r of (data?.jobRoles || []) as any[]) {
      const { id, jobPositionId, ...fields } = r;
      const pos = mapId(idMap, jobPositionId);
      await findOrCreate(tx, 'jobRole', { orgId: o, jobPositionId: pos, name: r.name }, { ...base, ...fields, jobPositionId: pos }, id, idMap, c);
    }
    for (const [model, rows] of [['grade', data?.grades], ['employeeType', data?.employeeTypes], ['workType', data?.workTypes], ['shift', data?.shifts]] as const) {
      for (const r of (rows || []) as any[]) {
        const { id, ...fields } = r;
        await findOrCreate(tx, model, { orgId: o, name: r.name }, { ...base, ...fields }, id, idMap, c);
      }
    }
    return c;
  },
};
