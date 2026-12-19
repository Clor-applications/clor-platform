import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { calculateStructure, type EngineComponent, type EngineResult } from './engine/calculator.js';
import { loadRules, applyStatutory } from './statutory/resolve.js';
import { round2 } from '../../utils/money.js';
import { tickWhenDone } from '../people/checklists.js';
import { issueOnEvent } from '../people/letters.js';
import { dateWords } from '../../utils/istDate.js';

/**
 * A salary revision, and what it actually costs.
 *
 * An increment is usually agreed as one number — "twelve percent" — and then
 * discovered a month later to have meant something else. Twelve percent on CTC
 * is not twelve percent in the hand: PF rises with basic, the tax band may
 * change, and the employer's contribution rises too, so the company pays more
 * than the number anybody said. This module works out the real answer before
 * the revision is approved rather than after the payslip.
 *
 * The impact is a full calculation, not an estimate. The same engine that
 * produces payslips is run twice — once on what somebody is on now, once on
 * what is proposed — and the two are subtracted. An approximation here would be
 * wrong in exactly the cases that matter, because the interesting increments
 * are the ones that cross a threshold.
 *
 * What is shown at approval is stored with the revision. A year later, "we
 * approved this on the understanding it cost X" needs the X that was actually
 * on the screen, not one recomputed under today's rates.
 */


export class SalaryRevisionError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.name = 'SalaryRevisionError';
    this.code = code;
    this.status = status;
  }
}

export function revisionJoiningDateError(dateOfJoining: string | null | undefined, effectiveFrom: string) {
  return dateOfJoining && effectiveFrom < dateOfJoining ? `The revision must start on or after the employee's joining date, ${dateWords(dateOfJoining)}.` : null;
}

const PERIODS_PER_YEAR: Record<string, number> = { MONTHLY: 12, WEEKLY: 52, FORTNIGHTLY: 26, DAILY: 365 };

async function engineComponentsFor(orgId: string, structureId: string): Promise<{ components: EngineComponent[]; periodsPerYear: number }> {
  const structure = await payrollPrisma.salaryStructure.findFirst({
    where: { orgId, id: structureId },
    include: { components: true },
  });
  if (!structure) throw new SalaryRevisionError('NO_STRUCTURE', 'No such salary structure.', 404);

  const ids = structure.components.map((c) => c.componentId);
  const components = ids.length ? await payrollPrisma.salaryComponent.findMany({ where: { orgId, id: { in: ids } } }) : [];
  const byId = new Map(components.map((c) => [c.id, c]));

  const out: EngineComponent[] = [];
  for (const line of structure.components) {
    const c = byId.get(line.componentId);
    if (!c) continue;
    out.push({
      componentId: c.id,
      code: c.code,
      name: c.name,
      type: c.type as EngineComponent['type'],
      calculationMethod: (line.calculationMethod || c.calculationMethod) as EngineComponent['calculationMethod'],
      amount: Number(line.amount ?? c.amount ?? 0),
      percentage: Number(line.percentage ?? c.percentage ?? 0),
      formula: line.formula ?? c.formula ?? null,
      calculationBase: line.calculationBase ?? c.calculationBase ?? null,
      rounding: c.rounding as EngineComponent['rounding'],
      statutoryScheme: c.statutoryScheme,
      isTaxable: c.isTaxable,
      prorate: c.prorate,
      includeInPfWage: c.includeInPfWage,
      includeInEsiWage: c.includeInEsiWage,
      includeInGratuityWage: c.includeInGratuityWage,
      includeInGross: c.includeInGross,
      includeInNetPay: c.includeInNetPay,
      isVariable: c.isVariable,
      isBalancing: line.isBalancing,
      displayOrder: line.displayOrder,
      expenseLedgerId: c.expenseLedgerId,
      liabilityLedgerId: c.liabilityLedgerId,
    });
  }

  return { components: out, periodsPerYear: PERIODS_PER_YEAR[structure.frequency] ?? 12 };
}

/**
 * One salary, calculated in full.
 *
 * A whole month with no unpaid days, deliberately: a revision is about what
 * somebody is on, not about a particular month's attendance. Comparing two
 * salaries through the same lens is what makes the difference meaningful.
 */
async function calculateOne(opts: {
  orgId: string;
  structureId: string;
  annualCtc: number;
  onDate: string;
  profile: any;
  rules: Awaited<ReturnType<typeof loadRules>>;
}): Promise<EngineResult & { periodsPerYear: number }> {
  const { components, periodsPerYear } = await engineComponentsFor(opts.orgId, opts.structureId);

  const base = {
    annualCtc: opts.annualCtc,
    periodsPerYear,
    workingDays: 30,
    payableDays: 30,
    lwpDays: 0,
  };

  /* The same two passes a payroll run makes: the structure decides the PF and
     ESI wages, the schemes are computed on those, and the structure is worked
     out again with the real amounts in it. */
  const first = calculateStructure(components, base);
  const statutory = applyStatutory({
    rules: opts.rules,
    onDate: opts.onDate,
    wages: { pfWage: first.pfWage, esiWage: first.esiWage, gross: first.grossEarnings, annualTaxable: opts.annualCtc },
    employee: {
      pfApplicable: !!opts.profile?.pfApplicable,
      esiApplicable: !!opts.profile?.esiApplicable,
      ptApplicable: !!opts.profile?.ptApplicable,
      taxRegime: opts.profile?.taxRegime === 'OLD' ? 'OLD' : 'NEW',
      professionalTaxState: opts.profile?.professionalTaxState || null,
    },
    components: components.map((c) => ({ code: c.code, statutoryScheme: c.statutoryScheme, type: c.type })),
    monthsRemaining: 12,
    taxAlreadyDeducted: 0,
  });

  return { ...calculateStructure(components, { ...base, statutoryAmounts: statutory.amounts }), periodsPerYear };
}

export type RevisionImpact = {
  /** Per component: what it is now, what it becomes, and the difference. */
  lines: { code: string; name: string; type: string; from: number; to: number; change: number }[];
  monthly: { from: number; to: number; change: number };
  annual: { from: number; to: number; change: number };
  gross: { from: number; to: number; change: number };
  deductions: { from: number; to: number; change: number };
  employerCost: { from: number; to: number; change: number };
  monthlyCtc: { from: number; to: number; change: number };
  unallocatedCtc: { from: number; to: number; change: number };
  ctc: { from: number; to: number; change: number; percent: number };
  /** Things worth saying out loud before this is approved. */
  notes: { code: string; message: string }[];
};

/**
 * What a revision does to somebody's pay, their deductions and the company's
 * cost — component by component.
 */
export async function previewImpact(opts: {
  orgId: string;
  employeeId: string;
  currentStructureId: string | null;
  currentAnnualCtc: number;
  proposedStructureId: string;
  proposedAnnualCtc: number;
  effectiveFrom: string;
}): Promise<RevisionImpact> {
  const [profile, rules] = await Promise.all([
    payrollPrisma.employeePayrollProfile.findFirst({ where: { orgId: opts.orgId, employeeId: opts.employeeId } }),
    loadRules(opts.orgId),
  ]);

  const proposed = await calculateOne({
    orgId: opts.orgId,
    structureId: opts.proposedStructureId,
    annualCtc: opts.proposedAnnualCtc,
    onDate: opts.effectiveFrom,
    profile,
    rules,
  });

  /* Somebody with no salary yet — a first assignment through a revision — has
     nothing to compare against, so every figure counts as a rise from nil. */
  const current = opts.currentStructureId
    ? await calculateOne({
        orgId: opts.orgId,
        structureId: opts.currentStructureId,
        annualCtc: opts.currentAnnualCtc,
        onDate: opts.effectiveFrom,
        profile,
        rules,
      })
    : null;

  const monthlyAmount = (amount: number, periods: number) => round2((amount * periods) / 12);
  const currentPeriods = current?.periodsPerYear ?? 12;
  const proposedPeriods = proposed.periodsPerYear;
  const byCode = new Map<string, { code: string; name: string; type: string; from: number; to: number }>();
  for (const line of current?.lines || []) {
    byCode.set(line.code, { code: line.code, name: line.name, type: line.type, from: monthlyAmount(line.amount, currentPeriods), to: 0 });
  }
  for (const line of proposed.lines) {
    const row = byCode.get(line.code) || { code: line.code, name: line.name, type: line.type, from: 0, to: 0 };
    row.to = monthlyAmount(line.amount, proposedPeriods);
    row.name = line.name;
    row.type = line.type;
    byCode.set(line.code, row);
  }

  const lines = [...byCode.values()]
    .map((r) => ({ ...r, change: round2(r.to - r.from) }))
    /* A component that does not move is noise on a screen about what changed. */
    .filter((r) => r.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

  const pair = (from: number, to: number) => ({ from: round2(from), to: round2(to), change: round2(to - from) });
  const monthlyPair = (from: number, to: number) => pair(monthlyAmount(from, currentPeriods), monthlyAmount(to, proposedPeriods));
  const monthly = monthlyPair(current?.netPay ?? 0, proposed.netPay);
  const deductions = monthlyPair(current?.totalDeductions ?? 0, proposed.totalDeductions);
  const employerCost = monthlyPair(current?.employerCost ?? 0, proposed.employerCost);
  const monthlyCtc = pair(opts.currentAnnualCtc / 12, opts.proposedAnnualCtc / 12);
  const unallocatedCtc = pair(monthlyCtc.from - employerCost.from, monthlyCtc.to - employerCost.to);

  const notes: RevisionImpact['notes'] = [];
  const ctcChange = round2(opts.proposedAnnualCtc - opts.currentAnnualCtc);
  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

  if (unallocatedCtc.to > 0) {
    notes.push({
      code: 'UNALLOCATED_CTC',
      message: `The selected structure allocates ${money.format(employerCost.to)} of the ${money.format(monthlyCtc.to)} monthly CTC. ${money.format(unallocatedCtc.to)} a month remains unallocated.`,
    });
  }
  if (unallocatedCtc.to < 0) {
    notes.push({
      code: 'CTC_OVERALLOCATED',
      message: `The selected structure costs ${money.format(employerCost.to)} a month, ${money.format(-unallocatedCtc.to)} above the proposed monthly CTC.`,
    });
  }
  if (ctcChange > 0 && deductions.change > 0) {
    notes.push({ code: 'DEDUCTIONS_INCREASE', message: `Employee deductions increase by ${money.format(deductions.change)} a month.` });
  }
  if (ctcChange < 0) {
    notes.push({ code: 'PAY_CUT', message: 'The proposed annual CTC is lower.' });
  }

  return {
    lines,
    monthly,
    annual: pair((current?.netPay ?? 0) * currentPeriods, proposed.netPay * proposedPeriods),
    gross: monthlyPair(current?.grossEarnings ?? 0, proposed.grossEarnings),
    deductions,
    employerCost,
    monthlyCtc,
    unallocatedCtc,
    ctc: {
      ...pair(opts.currentAnnualCtc, opts.proposedAnnualCtc),
      percent: opts.currentAnnualCtc > 0 ? round2((ctcChange / opts.currentAnnualCtc) * 100) : 0,
    },
    notes,
  };
}

/**
 * Turn an approved revision into the salary somebody is actually on.
 *
 * This is the only write that matters, and it is deliberately the same shape as
 * creating an assignment by hand: the previous one closes the day before the
 * new one starts, in one transaction, because two open assignments would be two
 * salaries for one day and a run would take whichever it read first.
 */
export async function applyRevision(opts: { accountId: string; orgId: string; userId: string; revisionId: string }) {
  const revision = await payrollPrisma.salaryRevision.findFirst({
    where: { accountId: opts.accountId, orgId: opts.orgId, id: opts.revisionId },
  });
  if (!revision) throw new SalaryRevisionError('NO_REVISION', 'No such salary revision.', 404);
  if (revision.status === 'APPLIED') {
    throw new SalaryRevisionError('ALREADY_APPLIED', 'This revision has already been applied.');
  }
  if (revision.status !== 'APPROVED') {
    throw new SalaryRevisionError('NOT_APPROVED', 'Only an approved revision becomes somebody’s salary. Approve it first.');
  }

  const [employee, structure] = await Promise.all([
    peoplePrisma.employee.findFirst({ where: { orgId: opts.orgId, id: revision.employeeId } }),
    payrollPrisma.salaryStructure.findFirst({ where: { orgId: opts.orgId, id: revision.proposedStructureId } }),
  ]);
  if (!employee) throw new SalaryRevisionError('NO_EMPLOYEE', 'That employee no longer exists.', 404);
  const dateError = revisionJoiningDateError(employee.dateOfJoining, revision.effectiveFrom);
  if (dateError) throw new SalaryRevisionError('REVISION_BEFORE_JOINING', dateError);
  if (!structure) throw new SalaryRevisionError('NO_STRUCTURE', 'That salary structure no longer exists.', 404);

  /*
   * A month that has already been paid cannot take a new salary.
   *
   * Backdating into a run that has produced payslips would leave the payslips
   * saying one thing and the assignment another, with nothing to reconcile
   * them. An arrear for the backdated months is the right answer, and that is
   * an adjustment rather than an assignment.
   */
  const paidPeriod = await payrollPrisma.payrollPeriod.findFirst({
    where: { orgId: opts.orgId, isLocked: true, startDate: { lte: revision.effectiveFrom }, endDate: { gte: revision.effectiveFrom } },
    select: { name: true },
  });
  if (paidPeriod) {
    throw new SalaryRevisionError(
      'PERIOD_LOCKED',
      `${paidPeriod.name} is closed, so a salary cannot start inside it. Start the revision in an open month and pay the difference as an arrear.`
    );
  }

  /*
   * The same for a month whose payroll is approved or paid but whose period
   * nobody closed by hand (audit, 17 Nov 2026): the lock above was the only
   * test, so a salary dated back into it was accepted, the payslip stayed as
   * it was, and the difference was never paid. Any payslip of theirs that is
   * final and covers a day from the new salary's start is the same refusal.
   */
  /* A payslip keeps the status its calculation gave it; the run says whether it is final. */
  const theirSlips = await payrollPrisma.salarySlip.findMany({
    where: { orgId: opts.orgId, employeeId: revision.employeeId, status: { not: 'CANCELLED' } },
    select: { periodId: true, runId: true },
  });
  const finalRuns = theirSlips.length
    ? new Set(
        (
          await payrollPrisma.payrollRun.findMany({
            where: { orgId: opts.orgId, id: { in: [...new Set(theirSlips.map((x) => x.runId))] }, status: { in: ['APPROVED', 'LOCKED', 'PAID', 'POSTED'] } },
            select: { id: true },
          })
        ).map((r) => r.id)
      )
    : new Set<string>();
  const finalSlips = theirSlips.filter((x) => finalRuns.has(x.runId));
  if (finalSlips.length) {
    const paid = await payrollPrisma.payrollPeriod.findFirst({
      where: { orgId: opts.orgId, id: { in: finalSlips.map((x) => x.periodId) }, endDate: { gte: revision.effectiveFrom } },
      orderBy: { startDate: 'asc' },
      select: { name: true },
    });
    if (paid) {
      throw new SalaryRevisionError(
        'PERIOD_PAID',
        `${employee.name}'s payslip for ${paid.name} is already approved, so a salary cannot start on or before it. Start the revision in a month that has not been paid and pay the difference as an arrear.`
      );
    }
  }

  const clash = await payrollPrisma.salaryAssignment.findFirst({
    where: { orgId: opts.orgId, employeeId: revision.employeeId, effectiveFrom: revision.effectiveFrom },
    select: { id: true },
  });
  if (clash) {
    throw new SalaryRevisionError(
      'ASSIGNMENT_EXISTS',
      `${employee.name} already has a salary starting on ${revision.effectiveFrom}.`
    );
  }

  const periods = PERIODS_PER_YEAR[structure.frequency] ?? 12;
  const annualCtc = Number(revision.proposedAnnualCtc);

  return payrollPrisma.$transaction(async (tx) => {
    const previous = await tx.salaryAssignment.findFirst({
      where: { orgId: opts.orgId, employeeId: revision.employeeId, status: 'ACTIVE', effectiveFrom: { lt: revision.effectiveFrom } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (previous) {
      const end = new Date(`${revision.effectiveFrom}T12:00:00Z`);
      end.setUTCDate(end.getUTCDate() - 1);
      await tx.salaryAssignment.update({
        where: { id: previous.id },
        data: { effectiveTo: end.toISOString().slice(0, 10), status: 'SUPERSEDED' },
      });
    }

    const assignment = await tx.salaryAssignment.create({
      data: {
        accountId: opts.accountId,
        orgId: opts.orgId,
        branchId: previous?.branchId ?? employee.branchId ?? null,
        employeeId: revision.employeeId,
        structureId: revision.proposedStructureId,
        payGroupId: previous?.payGroupId ?? null,
        effectiveFrom: revision.effectiveFrom,
        annualCtc,
        monthlyCtc: round2(annualCtc / periods),
        costCenterId: previous?.costCenterId ?? null,
        status: 'ACTIVE',
        /* The assignment names the revision that produced it, so somebody
           looking at a salary can find the decision behind it. */
        revisionId: revision.id,
        createdByUserId: opts.userId,
      },
    });

    const row = await tx.salaryRevision.update({
      where: { id: revision.id },
      data: { status: 'APPLIED', appliedAssignmentId: assignment.id },
    });

    return { revision: row, assignment, raise: Boolean(previous) && annualCtc > Number(previous!.annualCtc) };
  }).then(async ({ raise, ...out }) => {
    /* Payroll has confirmed their salary: the joining step for it closes by itself (People plan 8 Nov 2026, step 4). */
    await tickWhenDone(opts.orgId, revision.employeeId, 'JOINING', ['salary structure'], `Payroll put them on ${structure.name} at Rs ${annualCtc.toLocaleString('en-IN')} a year, from ${revision.effectiveFrom}.`, opts.userId);
    /* A pay rise on a salary they already had (not their first): the company's increment letter, once per revision (step 6). */
    if (raise) {
      const effectiveFrom = new Date(`${revision.effectiveFrom}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
      await issueOnEvent({ accountId: opts.accountId, orgId: opts.orgId, userId: opts.userId, source: 'SYSTEM', correlationId: `revision_${revision.id}`, reason: 'Salary revision applied' }, revision.employeeId, 'INCREMENT', `INCREMENT:${revision.id}`, { effectiveFrom });
    }
    return out;
  });
}
