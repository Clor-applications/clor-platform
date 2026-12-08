import { payrollPrisma } from '../../../utils/payrollPrisma.js';
import { counter, mapId, plain, type AreaModule } from '../types.js';

/**
 * Pay groups, salary components (with their eligibility conditions), salary
 * structures with their component lines, and the payroll rules.
 *
 * Left behind: ledger links on components (Books, U7), the people a component
 * is aimed at, branch limits (branches are not copied), and from the payroll
 * settings everything that identifies the employer — PT and TDS registrations,
 * the responsible person, the first payroll year, the statutory catalogue.
 * Only the rules travel (RULE_FIELDS), so a new secret column is never copied
 * by accident.
 */
const RULE_FIELDS = [
  'provisionalCutoffDay',
  'deductionCapPercent',
  'deductionCapCountsStatutory',
  'deductionCapCountsPenalties',
  'fnfRecoveryCapPercent',
  'lwfCoverage',
  'bonusEligibilityCeiling',
  'bonusCalculationCeiling',
  'bonusMinimumWage',
  'bonusMinPercent',
  'bonusMaxPercent',
  'bonusMinimumAmount',
  'bonusMinDays',
] as const;

export const payArea: AreaModule = {
  key: 'pay',
  label: 'Salary structures and pay components',
  description: 'Salary structures and the components that make a payslip.',
  db: 'payroll',
  after: [],
  tables: ['payroll.PayGroup', 'payroll.SalaryComponent', 'payroll.SalaryComponentCondition', 'payroll.SalaryStructure', 'payroll.SalaryStructureComponent', 'payroll.PayrollSetting'],
  offered: true,
  async capture(source) {
    const o = source.orgId;
    const [groups, components, structures, settings] = await Promise.all([
      payrollPrisma.payGroup.findMany({ where: { orgId: o }, orderBy: { createdAt: 'asc' } }),
      payrollPrisma.salaryComponent.findMany({ where: { orgId: o }, include: { conditions: true }, orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }] }),
      payrollPrisma.salaryStructure.findMany({ where: { orgId: o }, include: { components: true }, orderBy: { createdAt: 'asc' } }),
      payrollPrisma.payrollSetting.findUnique({ where: { orgId: o } }),
    ]);
    const rules: Record<string, unknown> | null = settings ? {} : null;
    if (settings) for (const f of RULE_FIELDS) rules![f] = JSON.parse(JSON.stringify((settings as any)[f]));
    return {
      payGroups: groups.map((g) => plain(g)),
      components: components.map((cmp) => ({
        ...plain(cmp, ['conditions', 'expenseLedgerId', 'liabilityLedgerId']),
        conditions: cmp.conditions.filter((x) => x.field !== 'branchId').map((x) => ({ field: x.field, operator: x.operator, value: x.value, displayOrder: x.displayOrder })),
      })),
      structures: structures.map((s) => ({
        ...plain(s, ['components']),
        components: s.components.map((l) => plain(l, ['structureId'])),
      })),
      rules,
    };
  },
  async apply(tx, target, data, idMap) {
    const c = counter();
    const base = { accountId: target.accountId, orgId: target.orgId };
    const o = target.orgId;
    for (const g of (data?.payGroups || []) as any[]) {
      const { id, ...fields } = g;
      const had = await tx.payGroup.findFirst({ where: { orgId: o, name: g.name }, select: { id: true } });
      idMap[id] = had?.id || (await tx.payGroup.create({ data: { ...base, ...fields, branchId: null, createdByUserId: target.userId }, select: { id: true } })).id;
      had ? c.reused++ : c.created++;
    }
    for (const cmp of (data?.components || []) as any[]) {
      const { id, conditions, ...fields } = cmp;
      const had = await tx.salaryComponent.findFirst({ where: { orgId: o, code: cmp.code }, select: { id: true } });
      if (had) {
        idMap[id] = had.id;
        c.reused++;
        continue;
      }
      const made = await tx.salaryComponent.create({ data: { ...base, ...fields, createdByUserId: target.userId }, select: { id: true } });
      idMap[id] = made.id;
      c.created++;
      const conds = ((conditions || []) as any[])
        .map((x) => (x.field === 'payGroupId' ? { ...x, value: String(x.value || '').split(',').map((v: string) => mapId(idMap, v.trim())).filter(Boolean).join(',') || null } : x))
        .filter((x) => !(x.field === 'payGroupId' && !x.value));
      if (conds.length) await tx.salaryComponentCondition.createMany({ data: conds.map((x) => ({ ...base, componentId: made.id, ...x })) });
    }
    for (const s of (data?.structures || []) as any[]) {
      const { id, components, payGroupId, ...fields } = s;
      const had = await tx.salaryStructure.findFirst({ where: { orgId: o, name: s.name, effectiveFrom: s.effectiveFrom }, select: { id: true } });
      if (had) {
        idMap[id] = had.id;
        c.reused++;
        continue;
      }
      const made = await tx.salaryStructure.create({ data: { ...base, ...fields, branchId: null, payGroupId: mapId(idMap, payGroupId), createdByUserId: target.userId }, select: { id: true } });
      idMap[id] = made.id;
      c.created++;
      const lines = ((components || []) as any[])
        .map(({ id: _line, componentId, ...l }) => ({ ...base, ...l, structureId: made.id, componentId: mapId(idMap, componentId) }))
        .filter((l) => l.componentId);
      if (lines.length) await tx.salaryStructureComponent.createMany({ data: lines, skipDuplicates: true });
    }
    if (data?.rules) {
      const r: Record<string, unknown> = {};
      for (const f of RULE_FIELDS) if (f in data.rules) r[f] = data.rules[f];
      await tx.payrollSetting.upsert({ where: { orgId: o }, update: { ...r, updatedByUserId: target.userId }, create: { ...base, ...r, updatedByUserId: target.userId } });
    }
    return c;
  },
};
