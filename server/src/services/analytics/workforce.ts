import type { Prisma } from '../../generated/platform/index.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { runInTenant } from '../../utils/tenantScope.js';
import { todayIst } from '../../utils/istDate.js';
import { onEvent, type PlatformEnvelope } from '../events/bus.js';

/**
 * Analytics plugin, Workforce (docs/platform/PLUGINS-PLAN.md, "Analytics,
 * first piece"). Per company and month: headcount at the month's end, the
 * stints that began (joiners) and ended (leavers) in it, and the same by
 * department. Kept in AnaPeopleMonth, rebuilt from People's records when a
 * People event says a person joined, left, rejoined or moved, and when the
 * screen finds the figures older than a day.
 *
 * Stints come from EmploymentEpisode, so a person who left and rejoined is a
 * leaver in one month and a joiner in a later one, and is not counted in
 * between. A person with no episode row (records older than episodes) counts
 * as one stint from firstJoiningDate (or dateOfJoining) to dateOfLeaving.
 *
 * Counting follows People's own Headcount & attrition report
 * (services/people/headcount.ts) so the two screens agree: the end date is
 * the last working day, so a person whose last day is the month's last day is
 * still in that month's closing headcount. Department is today's; a transfer
 * between departments does not move past months.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const NO_DEPARTMENT = 'No department';

type Stint = { start: string; end: string | null; department: string };
export type DepartmentMonth = { department: string; headcount: number; joiners: number; leavers: number };
export type WorkforceMonth = { month: string; headcount: number; joiners: number; leavers: number; byDepartment: DepartmentMonth[] };

/** The `count` months ending with the one `today` is in, oldest first. */
export function monthsEnding(today: string, count: number) {
  const out: string[] = [];
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - (count - 1));
  for (let i = 0; i < count; i += 1) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const lastDay = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** The figures for each month, from a list of stints. Pure, for the tests. */
export function countMonths(stints: Stint[], months: string[]): WorkforceMonth[] {
  return months.map((month) => {
    const end = lastDay(month);
    const dept = new Map<string, DepartmentMonth>();
    const row = (d: string) => {
      if (!dept.has(d)) dept.set(d, { department: d, headcount: 0, joiners: 0, leavers: 0 });
      return dept.get(d)!;
    };
    let headcount = 0;
    let joiners = 0;
    let leavers = 0;
    for (const s of stints) {
      if (s.start <= end && (!s.end || s.end >= end)) {
        headcount += 1;
        row(s.department).headcount += 1;
      }
      if (s.start.slice(0, 7) === month) {
        joiners += 1;
        row(s.department).joiners += 1;
      }
      if (s.end && s.end.slice(0, 7) === month) {
        leavers += 1;
        row(s.department).leavers += 1;
      }
    }
    const byDepartment = [...dept.values()].sort((a, b) => b.headcount - a.headcount || a.department.localeCompare(b.department));
    return { month, headcount, joiners, leavers, byDepartment };
  });
}

async function stintsOf(orgId: string): Promise<Stint[]> {
  const [people, episodes] = await Promise.all([
    peoplePrisma.employee.findMany({ where: { orgId }, select: { id: true, department: true, dateOfJoining: true, dateOfLeaving: true, firstJoiningDate: true } }),
    peoplePrisma.employmentEpisode.findMany({ where: { orgId }, select: { employeeId: true, startDate: true, endDate: true } }),
  ]);
  const byPerson = new Map<string, Array<{ startDate: string; endDate: string | null }>>();
  for (const e of episodes) {
    if (!byPerson.has(e.employeeId)) byPerson.set(e.employeeId, []);
    byPerson.get(e.employeeId)!.push(e);
  }
  const out: Stint[] = [];
  for (const p of people) {
    const department = (p.department || '').trim() || NO_DEPARTMENT;
    const own = byPerson.get(p.id);
    if (own?.length) {
      for (const e of own) if (ISO.test(e.startDate)) out.push({ start: e.startDate, end: e.endDate && ISO.test(e.endDate) ? e.endDate : null, department });
      continue;
    }
    const start = p.firstJoiningDate || p.dateOfJoining;
    if (!start || !ISO.test(start)) continue;
    out.push({ start, end: p.dateOfLeaving && ISO.test(p.dateOfLeaving) ? p.dateOfLeaving : null, department });
  }
  return out;
}

/** Rebuild the company's last `months` months of workforce figures. */
export async function rebuildWorkforce(accountId: string, orgId: string, months = 24, today = todayIst()) {
  return runInTenant(orgId, async () => {
    const rows = countMonths(await stintsOf(orgId), monthsEnding(today, Math.max(1, Math.min(60, months))));
    const builtAt = new Date();
    await platformPrisma.$transaction(
      rows.map((r) => {
        const data = { accountId, headcount: r.headcount, joiners: r.joiners, leavers: r.leavers, byDepartment: r.byDepartment as unknown as Prisma.InputJsonValue, builtAt };
        return platformPrisma.anaPeopleMonth.upsert({ where: { orgId_month: { orgId, month: r.month } }, create: { orgId, month: r.month, ...data }, update: data });
      }),
    );
    return rows;
  });
}

/** The stored months, oldest first. */
export async function workforceMonths(orgId: string, months: string[]) {
  return runInTenant(orgId, () => platformPrisma.anaPeopleMonth.findMany({ where: { orgId, month: { in: months } }, orderBy: { month: 'asc' } }));
}

const DAY_MS = 86_400_000;

/**
 * What the Workforce screen shows: the months asked for (rebuilt first when
 * any is missing or older than a day), today's totals and attrition over the
 * window, leavers over the average month-end headcount, one decimal.
 */
export async function workforce(accountId: string, orgId: string, count: number, now = new Date(), today = todayIst()) {
  const months = monthsEnding(today, count);
  let rows = await workforceMonths(orgId, months);
  const stale = rows.length < months.length || rows.some((r) => now.getTime() - r.builtAt.getTime() > DAY_MS);
  if (stale) {
    await rebuildWorkforce(accountId, orgId, Math.max(24, count), today);
    rows = await workforceMonths(orgId, months);
  }
  const out = rows.map((r) => ({ month: r.month, headcount: r.headcount, joiners: r.joiners, leavers: r.leavers, byDepartment: r.byDepartment as unknown as DepartmentMonth[] }));
  const joiners = out.reduce((n, r) => n + r.joiners, 0);
  const leavers = out.reduce((n, r) => n + r.leavers, 0);
  const average = out.length ? out.reduce((n, r) => n + r.headcount, 0) / out.length : 0;
  const last = out[out.length - 1];
  return {
    months: out,
    totals: {
      headcount: last?.headcount ?? 0,
      joiners,
      leavers,
      averageHeadcount: Math.round(average * 10) / 10,
      attritionPct: average ? Math.round((leavers / average) * 1000) / 10 : null,
    },
    departments: departmentsOver(out),
    builtAt: rows.reduce<Date | null>((a, r) => (!a || r.builtAt < a ? r.builtAt : a), null),
  };
}

/** Each department's headcount now, and its joiners and leavers over the window. */
function departmentsOver(months: Array<{ byDepartment: DepartmentMonth[] }>) {
  const all = new Map<string, DepartmentMonth>();
  months.forEach((m, i) => {
    for (const d of m.byDepartment || []) {
      const row = all.get(d.department) || { department: d.department, headcount: 0, joiners: 0, leavers: 0 };
      row.joiners += d.joiners;
      row.leavers += d.leavers;
      if (i === months.length - 1) row.headcount = d.headcount;
      all.set(d.department, row);
    }
  });
  return [...all.values()].sort((a, b) => b.headcount - a.headcount || a.department.localeCompare(b.department));
}

/** One line per month, for a spreadsheet. */
export function workforceCsv(months: Array<{ month: string; headcount: number; joiners: number; leavers: number }>) {
  return ['month,headcount,joiners,leavers', ...months.map((m) => `${m.month},${m.headcount},${m.joiners},${m.leavers}`)].join('\n') + '\n';
}

/** People events that can change a month's figures. */
export const WORKFORCE_EVENT = /^people\.(employee\.(created|separated|rejoined|transferred|updated)|employment\.changed)\.v\d+$/;

export const WORKFORCE_HANDLER = 'analytics.workforce';
let registered = false;

/** Rebuild the company's figures when People reports a join, leave, rejoin or move. Once per process. */
export function registerWorkforceHandler() {
  if (registered) return;
  registered = true;
  onEvent('*', WORKFORCE_HANDLER, async (e: PlatformEnvelope) => {
    if (!WORKFORCE_EVENT.test(e.name)) return;
    await rebuildWorkforce(e.accountId, e.orgId);
  }, { plugin: 'analytics' });
}
