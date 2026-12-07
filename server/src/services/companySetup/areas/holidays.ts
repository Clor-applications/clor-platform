import { peoplePrisma } from '../../../utils/peoplePrisma.js';
import { counter, mapId, type AreaModule } from '../types.js';

/**
 * The holiday list.
 *
 * Decision: a holiday for one branch stays behind. Branches are not copied,
 * and pointing it at the new company's only branch, or at none, would give
 * everybody a day off that was meant for one office. A holiday for a place
 * (area) comes across with its place: the place is found by name in the new
 * company, or made, so the holiday keeps meaning the same people whether or
 * not the lists area was picked.
 */
export const holidaysArea: AreaModule = {
  key: 'holidays',
  label: 'Holidays',
  description: "The year's holiday calendar.",
  db: 'people',
  after: ['lists'],
  tables: ['people.Holiday', 'people.Area'],
  offered: true,
  async capture(source) {
    const rows = await peoplePrisma.holiday.findMany({ where: { orgId: source.orgId, branchId: null }, orderBy: { date: 'asc' } });
    const areaIds = [...new Set(rows.map((r) => r.areaId).filter((x): x is string => Boolean(x)))];
    const areas = areaIds.length ? await peoplePrisma.area.findMany({ where: { orgId: source.orgId, id: { in: areaIds } }, select: { id: true, name: true } }) : [];
    return {
      holidays: rows.map((r) => ({ id: r.id, date: r.date, name: r.name, isOptional: r.isOptional, areaId: r.areaId })),
      areas,
    };
  },
  async apply(tx, target, data, idMap) {
    const c = counter();
    for (const a of (data?.areas || []) as Array<{ id: string; name: string }>) {
      if (mapId(idMap, a.id)) continue;
      const had = await tx.area.findFirst({ where: { orgId: target.orgId, name: a.name }, select: { id: true } });
      idMap[a.id] = had?.id || (await tx.area.create({ data: { accountId: target.accountId, orgId: target.orgId, name: a.name, createdByUserId: target.userId }, select: { id: true } })).id;
    }
    for (const h of (data?.holidays || []) as any[]) {
      const areaId = h.areaId ? mapId(idMap, h.areaId) : null;
      if (h.areaId && !areaId) continue;
      const had = await tx.holiday.findFirst({ where: { orgId: target.orgId, date: h.date, name: h.name }, select: { id: true } });
      if (had) {
        idMap[h.id] = had.id;
        c.reused++;
        continue;
      }
      const made = await tx.holiday.create({
        data: { accountId: target.accountId, orgId: target.orgId, date: h.date, name: h.name, isOptional: Boolean(h.isOptional), areaId, branchId: null, createdByUserId: target.userId },
        select: { id: true },
      });
      idMap[h.id] = made.id;
      c.created++;
    }
    return c;
  },
};
