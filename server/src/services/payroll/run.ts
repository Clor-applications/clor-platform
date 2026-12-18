import { randomUUID } from 'node:crypto';

import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { Prisma } from '../../generated/payroll/index.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { calculateStructure, ENGINE_VERSION, type EngineComponent } from './engine/calculator.js';
import { loadRules, applyStatutory } from './statutory/resolve.js';
import { ageBandFor, ruleInForce } from './statutory/engine.js';
import { isEmployerNps, taxablePayOf } from './taxablePay.js';
import { recoveriesDue, type DueRecovery } from './loan.js';
import { capDeductions, capSetting, partWords } from './deductionCap.js';
import { financialYearOf, deductionsFor, previousEmployerOf, yearRegimes } from './taxDeclaration.js';
import { firstPayrollYearOf, openingFor, type Opening } from './openingYtd.js';
import { round2 } from '../../utils/money.js';
import { componentApplies, monthsOfService, type EligibilityFacts } from './eligibility.js';
import { isCorrection, isLatePenalty } from './provisionalDays.js';
import { dateWords, daysBetween } from '../../utils/istDate.js';
import { canonicalState, stateLabel } from '../../constants/stateLevies.js';
import { minimumWageCheck } from './minimumWage.js';
import { checksSentence, parseConfig, ruleNeedsCheck, stateRulesThatCount } from './statutory/resolve.js';
import { SHEET_FREQUENCIES } from './weeklyWages.js';

/**
 * A payroll run: turning a population and a period into payslips.
 *
 * ## Everything is read once
 *
 * A run of six hundred people that asks the database per person is six hundred
 * round trips before it has calculated anything. So every employee, assignment,
 * structure, component and adjustment the run touches is fetched in a handful
 * of queries and resolved in memory. The calculator itself is pure, so once the
 * data is loaded the arithmetic is CPU and nothing else.
 *
 * ## Validation runs before calculation, and separately
 *
 * A run stops at the first thing that would produce a wrong payslip, not the
 * first thing that throws. Someone with no salary assignment, a structure whose
 * dates do not cover the period, a negative net — these are reported against
 * the employee, all of them at once, so payroll is fixed in one pass rather
 * than discovered one error per attempt.
 *
 * ## What a payslip remembers
 *
 * Calculating writes a snapshot of everything that produced each figure: the
 * employee, the assignment, the structure and its components, the days, the
 * adjustments, and the engine version. A payslip reopened next year reads its
 * own snapshot, never today's configuration — so editing a structure tomorrow
 * cannot change what March paid. That is the property the whole module rests
 * on, and it is why calculation stores so much.
 */

export type RunIssue = {
  severity: 'ERROR' | 'WARNING' | 'INFO';
  code: string;
  message: string;
  employeeId?: string;
  /** A statutory rule the issue is about (RULE_NEEDS_CHECK). */
  ruleId?: string;
};

const PERIODS_PER_YEAR: Record<string, number> = { MONTHLY: 12, FORTNIGHTLY: 26, WEEKLY: 52 };

/** Whole days between two ISO dates, inclusive — the length of a period. */
export { daysBetween };

export const isWageCycle = (frequency: string) => SHEET_FREQUENCIES.some((cycle) => cycle === frequency);

export async function runScheduleIssue(orgId: string, period: { frequency: string }, payGroupId?: string | null): Promise<RunIssue | null> {
  if (isWageCycle(period.frequency)) return { severity: 'ERROR', code: 'RUN_PERIOD_CYCLE', message: 'Use Weekly Wages for a weekly or fortnightly period. Choose a monthly or custom period for this payroll.' };
  if (!payGroupId) return null;
  const group = await payrollPrisma.payGroup.findFirst({ where: { orgId, id: payGroupId }, select: { frequency: true } });
  if (!group) return { severity: 'ERROR', code: 'RUN_GROUP_NOT_FOUND', message: 'No such payroll pay group.' };
  if (isWageCycle(group.frequency)) return { severity: 'ERROR', code: 'RUN_GROUP_CYCLE', message: 'Use Weekly Wages for a weekly or fortnightly pay group. Choose a monthly or custom group for this payroll.' };
  return null;
}

async function wageGroupIds(orgId: string) {
  const groups = await payrollPrisma.payGroup.findMany({ where: { orgId, frequency: { in: [...SHEET_FREQUENCIES] } }, select: { id: true } });
  return new Set(groups.map((group) => group.id));
}

/**
 * Who this run is for.
 *
 * Eligibility is deliberately narrow: in payroll, in this population, employed
 * during the period, and holding a salary that covers it. Somebody who joined
 * mid-period is included — that is what proration is for — and somebody who
 * left before it started is not.
 */
export async function eligibleEmployees(
  orgId: string,
  opts: { periodStart: string; periodEnd: string; payGroupId?: string | null; branchId?: string | null; department?: string | null }
) {
  const employees = await peoplePrisma.employee.findMany({
    where: {
      orgId,
      status: { in: ['ACTIVE', 'ON_NOTICE', 'LEFT'] },
      ...(opts.branchId ? { branchId: opts.branchId } : {}),
      ...(opts.department ? { department: opts.department } : {}),
      /* Employed at some point during the period: joined on or before it ends,
         and either still here or left on or after it starts. */
      OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: opts.periodEnd } }],
    },
    orderBy: { name: 'asc' },
  });

  const stillHere = employees.filter(
    (e) => !e.dateOfLeaving || e.dateOfLeaving >= opts.periodStart
  );

  const [profiles, weeklyGroups] = await Promise.all([
    payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, employeeId: { in: stillHere.map((e) => e.id) } } }),
    wageGroupIds(orgId),
  ]);
  const byEmployee = new Map(profiles.map((p) => [p.employeeId, p]));

  return stillHere
    .filter((e) => {
      const p = byEmployee.get(e.id);
      /* No profile means nobody has said how this person is paid, which is not
         the same as excluding them — they are eligible and will fail
         validation with a reason. */
      if (!p) return true;
      if (p.payrollStatus !== 'IN_PAYROLL') return false;
      if (p.payGroupId && weeklyGroups.has(p.payGroupId)) return false;
      if (opts.payGroupId && p.payGroupId && p.payGroupId !== opts.payGroupId) return false;
      return true;
    })
    .map((e) => ({ employee: e, profile: byEmployee.get(e.id) || null }));
}

type LoadedRun = Awaited<ReturnType<typeof loadRunContext>>;

/** 1 April of the Indian financial year a date falls in. */
export const financialYearStart = (isoDate: string) => {
  const y = Number(isoDate.slice(0, 4));
  return Number(isoDate.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
};

/** Months left in the financial year, this one included: April 12 … March 1. */
export const monthsLeftInFinancialYear = (isoDate: string) => {
  const month = Number(isoDate.slice(5, 7)) || 4;
  return month >= 4 ? 16 - month : 4 - month;
};

/**
 * Months TDS spreads over for one person: to March, or to the month they
 * leave when that is earlier in the year (review of #146, 9). Leaving on 31
 * December, October's payroll spreads over October, November and December,
 * so the year's tax is deducted by the last payslip rather than a share of it
 * left for months nobody is paid.
 */
export function monthsLeftFor(periodEnd: string, dateOfLeaving?: string | null) {
  const toMarch = monthsLeftInFinancialYear(periodEnd);
  const left = dateOfLeaving ? String(dateOfLeaving).slice(0, 10) : '';
  const yearEnd = `${Number(financialYearStart(periodEnd).slice(0, 4)) + 1}-03-31`;
  /* Gone before this period (paid arrears or a settlement after leaving): this payslip is the last, one month. */
  if (left && left.slice(0, 7) < periodEnd.slice(0, 7)) return 1;
  if (!left || left > yearEnd) return toMarch;
  const index = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
  return Math.max(1, Math.min(toMarch, index(left) - index(periodEnd) + 1));
}

/**
 * The first month of this financial year CLOR ran payroll for, when that is
 * after April and income tax is on: everyone employed before it was paid
 * somewhere else first and needs opening figures (#2). Null when nothing is
 * missing: payroll ran here from April, tax is off, or the owner said this
 * is the company's first year of paying salaries.
 */
export function openingNeededFor(
  period: { startDate: string; endDate: string },
  person: { dateOfJoining?: string | null; earlierSlips: number; hasOpening: boolean },
  company: { taxYear: string; firstPayrollYear: { financialYear: string } | null }
) {
  /*
   * Per person (review of #146, 2): employed before this period starts, in a
   * tax year that began before it, with no CLOR payslip earlier in that year
   * and nothing entered. A second pay group moved onto CLOR in October needs
   * them; the group paid here since April does not. Never when the owner said
   * this is the company's first year of paying salaries.
   */
  const fyStart = financialYearStart(period.endDate);
  if (period.startDate <= fyStart) return false;
  if (company.firstPayrollYear?.financialYear === company.taxYear) return false;
  if (person.hasOpening || person.earlierSlips > 0) return false;
  const joined = person.dateOfJoining ? String(person.dateOfJoining).slice(0, 10) : '';
  if (joined && joined >= period.startDate) return false;
  /*
   * Joined inside the period just before this one (re-review of #146, S2):
   * joins 27 September after September's cut-off, first paid in October with
   * arrears. Likely nothing was paid anywhere, so a warning, not a block.
   */
  if (joined && joined >= monthBefore(period.startDate)) return 'WARNING';
  return 'ERROR';
}

/** The same day a month earlier (the start of the period before, for monthly periods). */
function monthBefore(iso: string) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, '0')}${iso.slice(7, 10)}`;
}

/** The TDS rule is on for this payroll; without it there is no tax to bring figures in for. */
export const tdsInForce = (ctx: { period: { endDate: string }; statutoryRules: Map<any, any[]> }) => Boolean(ruleInForce(ctx.statutoryRules.get('TDS') || [], ctx.period.endDate, null));

const MONTH_WORDS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthWords = (iso: string) => `${MONTH_WORDS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Earlier payslips this year plus the opening figures from before CLOR. */
export function withOpening(sofar: TaxSoFar | undefined, opening: Opening | undefined): TaxSoFar {
  const base = sofar || { gross: 0, tds: 0, taxable: 0, employerNps: 0, basicDa: 0, slips: 0 };
  if (!opening) return base;
  return {
    ...base,
    gross: round2(base.gross + opening.grossPay),
    taxable: round2(base.taxable + opening.taxablePay),
    tds: round2(base.tds + opening.tds),
    /* Employer NPS (80CCD(2), already inside taxable) and Basic and DA (its limit), as CLOR's own payslips give them (review of #146, 4). */
    employerNps: round2(base.employerNps + (opening.employerNps || 0)),
    basicDa: round2((base.basicDa || 0) + (opening.basicDa || 0)),
  };
}

/** Taxable one-off earnings a person's adjustments add this period (a bonus, arrears), as the payslip will carry them. */
export function oneOffTaxableOf(ctx: { components: Map<string, any> }, adjustments: any[]) {
  let total = 0;
  for (const adj of adjustments) {
    const component = ctx.components.get(adj.componentId);
    const isDeduction = adj.type === 'DEDUCTION' || component?.type === 'DEDUCTION';
    if (isDeduction) continue;
    if (!(component?.isTaxable ?? true)) continue;
    total += Number(adj.amount) || 0;
  }
  return round2(total);
}

/**
 * The PF and ESI wages a person's one-off earnings add this period (audit, 17
 * Nov 2026). Arrears of basic are PF wages and an incentive is ESI wages, by
 * the same flags on the component that decide it inside a structure; added
 * after the structure, they were paid with no contribution worked out on them
 * and the ECR wage came out short. A reimbursement is on a component that
 * counts for neither.
 */
export function oneOffWagesOf(ctx: { components: Map<string, any> }, adjustments: any[]) {
  let pfWage = 0;
  let esiWage = 0;
  /* Every earning added this month, for professional tax and LWF, which read the month's gross (audit, 17 Nov 2026). */
  let gross = 0;
  for (const adj of adjustments) {
    const component = ctx.components.get(adj.componentId);
    const isDeduction = adj.type === 'DEDUCTION' || component?.type === 'DEDUCTION';
    if (isDeduction || !component) continue;
    const amount = Number(adj.amount) || 0;
    if (component.includeInPfWage) pfWage += amount;
    if (component.includeInEsiWage) esiWage += amount;
    if (component.includeInGross !== false) gross += amount;
  }
  return { pfWage: round2(pfWage), esiWage: round2(esiWage), gross: round2(gross) };
}

/**
 * What each person has already been paid and had deducted as TDS this
 * financial year, from earlier runs that went past review. Tax is projected
 * on pay so far plus this month for the months left, and only what is still
 * owed is spread over them — not the full year's tax over the months left,
 * which deducted more every month and the whole year's tax in March.
 */
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
/** A PAN in the PAN format: five letters, four digits, a letter. Anything else is no PAN for section 206AA. */
const hasValidPan = (pan: string | null | undefined) => PAN.test(String(pan || '').trim().toUpperCase());

/**
 * People on this run whose income tax was withheld without a valid PAN, at
 * section 206AA's 20% where that is higher (review of #138, S4). Approving it
 * needs somebody to say so, by name: a company that had no PANs on file sees
 * these deductions jump at deploy.
 */
export async function noPanPeopleOnRun(orgId: string, runId: string) {
  const slips = await payrollPrisma.salarySlip.findMany({
    where: { orgId, runId, status: { not: 'CANCELLED' } },
    select: { employeeId: true, employeeSnapshotJson: true, lines: { select: { componentId: true, type: true, amount: true } } },
  });
  if (!slips.length) return [];
  const tdsIds = new Set(
    (await payrollPrisma.salaryComponent.findMany({ where: { orgId, statutoryScheme: 'TDS' }, select: { id: true } })).map((c) => c.id)
  );
  const taxed = slips.filter((s) => s.lines.some((l) => l.type === 'DEDUCTION' && tdsIds.has(l.componentId) && Number(l.amount) > 0));
  if (!taxed.length) return [];
  const profiles = await payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, employeeId: { in: taxed.map((s) => s.employeeId) } }, select: { employeeId: true, pan: true } });
  const pan = new Map(profiles.map((p) => [p.employeeId, p.pan]));
  return taxed
    .filter((s) => !hasValidPan(pan.get(s.employeeId)))
    .map((s) => {
      let name = '';
      try {
        name = JSON.parse(s.employeeSnapshotJson || '{}').name || '';
      } catch {
        name = '';
      }
      return { employeeId: s.employeeId, name: name || 'Unnamed employee' };
    });
}


export type TaxSoFar = { gross: number; tds: number; taxable: number; employerNps: number; basicDa: number; slips: number };

/*
 * Keyed on the pay period, not the day it was paid (audit 7 Nov 2026, #1).
 * March's salary paid on 1 April is March's pay: it belongs to the year that
 * ends that March, it is the last of that year's months, and April's payroll
 * starts the new year from nothing. Payment dates used to decide this, so a
 * March payroll paid in April was taxed as April (twelve months left) with the
 * year's earlier pay forgotten, and April's payroll counted March's in its year.
 */
export async function taxPaidSoFar(
  orgId: string,
  run: { id: string; payrollDate: string },
  period: { startDate: string; endDate: string },
  employeeIds: string[],
  /* An extra pay run is worked out on top of everything else final in its month, whatever day that was paid (OFF_CYCLE). */
  sameMonth: 'EARLIER' | 'ALL' = 'EARLIER'
) {
  /* `taxable` is what income tax reads (taxablePay.ts): taxable earnings and employer NPS, not gross. */
  const out = new Map<string, TaxSoFar>();
  if (!employeeIds.length) return out;
  /* By the period's last day (review of #146, 3): a 26 March to 25 April period is April's, the new year's. */
  const periods = await payrollPrisma.payrollPeriod.findMany({
    where: { orgId, endDate: { gte: financialYearStart(period.endDate), lte: period.endDate } },
    select: { id: true, endDate: true },
  });
  if (!periods.length) return out;
  const endOf = new Map(periods.map((p) => [p.id, p.endDate]));
  const candidates = await payrollPrisma.payrollRun.findMany({
    where: { orgId, id: { not: run.id }, status: { in: ['APPROVED', 'LOCKED', 'PAID', 'POSTED'] }, periodId: { in: periods.map((p) => p.id) } },
    select: { id: true, periodId: true, payrollDate: true },
  });
  /* An earlier month of the year; or, for the same month, another run (a bonus run) paid before this one. */
  const earlier = candidates.filter((r) => String(endOf.get(r.periodId)) < period.endDate || sameMonth === 'ALL' || r.payrollDate < run.payrollDate);
  if (!earlier.length) return out;
  const slips = await payrollPrisma.salarySlip.findMany({
    where: { orgId, runId: { in: earlier.map((r) => r.id) }, employeeId: { in: employeeIds }, status: { not: 'CANCELLED' } },
    select: { id: true, employeeId: true, grossEarnings: true },
  });
  const lines = slips.length
    ? await payrollPrisma.salarySlipLine.findMany({
        where: { orgId, slipId: { in: slips.map((x) => x.id) } },
        select: { slipId: true, componentId: true, componentCode: true, type: true, amount: true, isTaxable: true },
      })
    : [];
  const components = new Map(
    (
      await payrollPrisma.salaryComponent.findMany({
        where: { orgId, id: { in: [...new Set(lines.map((l) => l.componentId))] } },
        select: { id: true, code: true, statutoryScheme: true, taxSection: true, includeInPfWage: true },
      })
    ).map((c) => [c.id, c])
  );
  const linesBySlip = new Map<string, typeof lines>();
  for (const l of lines) linesBySlip.set(l.slipId, [...(linesBySlip.get(l.slipId) || []), l]);
  for (const x of slips) {
    const own = linesBySlip.get(x.id) || [];
    const tds = own.filter((l) => l.type === 'DEDUCTION' && components.get(l.componentId)?.statutoryScheme === 'TDS').reduce((t, l) => t + Number(l.amount), 0);
    const pay = taxablePayOf(
      own.map((l) => ({ type: l.type, amount: l.amount, isTaxable: l.isTaxable, code: l.componentCode, employerNps: isEmployerNps(components.get(l.componentId)), pfWage: !!components.get(l.componentId)?.includeInPfWage }))
    );
    const cur = out.get(x.employeeId) || { gross: 0, tds: 0, taxable: 0, employerNps: 0, basicDa: 0, slips: 0 };
    cur.slips += 1;
    cur.gross = round2(cur.gross + Number(x.grossEarnings));
    cur.tds = round2(cur.tds + tds);
    cur.taxable = round2(cur.taxable + pay.taxable);
    cur.employerNps = round2(cur.employerNps + pay.employerNps);
    cur.basicDa = round2(cur.basicDa + pay.basicDa);
    out.set(x.employeeId, cur);
  }
  return out;
}

/**
 * Runs whose payslips count as professional tax taken: approved or further
 * along, never this one. A calculated draft can still change or be thrown
 * away, so it uses up neither the month nor the year.
 */
export const PT_COUNTED_RUNS = ['APPROVED', 'LOCKED', 'PAID', 'POSTED'];

export type PtSoFar = { yearToDate: number; thisMonth: number; byState: Map<string, { amount: number; months: number; gross: number }> };

/**
 * Professional tax already on payslips this financial year, by the month the
 * pay is FOR (the pay period), not the day it was paid.
 *
 * Every other approved run counts — the monthly one, an off-cycle bonus run,
 * a second run in the same month — so the ₹2,500 a year holds, the balance
 * month (March) takes what is left in that state, and nobody is taxed twice
 * for one month. The amounts are the PT lines actually deducted.
 *
 * The state is the one the payslip recorded or, on a payslip from before
 * payslips recorded it, the person's state now. A month counts as a month in
 * the state whenever there is a payslip there, whatever PT it took — a month
 * in the nil band is still a month of the year — and its gross pay counts
 * toward the year's pay that sets the balance month's band.
 */
export async function ptPaidSoFar(orgId: string, run: { id: string }, period: { startDate: string }, employeeIds: string[], stateNow: Map<string, string> = new Map()) {
  const out = new Map<string, PtSoFar>();
  if (!employeeIds.length) return out;
  const fyStart = financialYearStart(period.startDate);
  const month = period.startDate.slice(0, 7);
  const periods = await payrollPrisma.payrollPeriod.findMany({ where: { orgId, startDate: { gte: fyStart, lte: `${month}-31` } }, select: { id: true, startDate: true } });
  if (!periods.length) return out;
  const startOf = new Map(periods.map((p) => [p.id, p.startDate]));
  const runs = await payrollPrisma.payrollRun.findMany({ where: { orgId, id: { not: run.id }, periodId: { in: periods.map((p) => p.id) }, status: { in: PT_COUNTED_RUNS } }, select: { id: true } });
  if (!runs.length) return out;
  const slips = await payrollPrisma.salarySlip.findMany({
    where: { orgId, runId: { in: runs.map((r) => r.id) }, employeeId: { in: employeeIds }, status: { not: 'CANCELLED' } },
    select: { id: true, employeeId: true, periodId: true, grossEarnings: true, statutorySnapshotJson: true },
  });
  const ptComponents = await payrollPrisma.salaryComponent.findMany({ where: { orgId, statutoryScheme: 'PT', type: 'DEDUCTION' }, select: { id: true } });
  const lines = slips.length && ptComponents.length
    ? await payrollPrisma.salarySlipLine.findMany({ where: { orgId, slipId: { in: slips.map((x) => x.id) }, componentId: { in: ptComponents.map((c) => c.id) } }, select: { slipId: true, amount: true } })
    : [];
  const ptBySlip = new Map<string, number>();
  for (const l of lines) ptBySlip.set(l.slipId, (ptBySlip.get(l.slipId) || 0) + Number(l.amount));
  const monthsSeen = new Map<string, Set<string>>();
  for (const x of slips) {
    const amount = ptBySlip.get(x.id) || 0;
    let state = '';
    try {
      const snap = JSON.parse(x.statutorySnapshotJson || '{}');
      state = canonicalState((snap.results || []).find((r: any) => r.scheme === 'PT')?.jurisdiction);
    } catch {
      /* an old payslip without a snapshot */
    }
    state ||= stateNow.get(x.employeeId) || '';
    const cur = out.get(x.employeeId) || { yearToDate: 0, thisMonth: 0, byState: new Map() };
    cur.yearToDate = round2(cur.yearToDate + amount);
    const slipMonth = String(startOf.get(x.periodId) || '').slice(0, 7);
    if (slipMonth === month) cur.thisMonth = round2(cur.thisMonth + amount);
    else if (state) {
      const st = cur.byState.get(state) || { amount: 0, months: 0, gross: 0 };
      st.amount = round2(st.amount + amount);
      st.gross = round2(st.gross + Number(x.grossEarnings || 0));
      const seen = monthsSeen.get(`${x.employeeId}|${state}`) || new Set<string>();
      if (!seen.has(slipMonth)) {
        seen.add(slipMonth);
        st.months += 1;
      }
      monthsSeen.set(`${x.employeeId}|${state}`, seen);
      cur.byState.set(state, st);
    }
    out.set(x.employeeId, cur);
  }
  return out;
}

/**
 * ESI's contribution periods run April to September and October to March.
 * Someone covered at any point in a period stays covered to its end, even
 * when a raise takes their wages over the threshold (ESI Act, s. 2(9) proviso;
 * round 66 "esicontinue"). Returns the day the current period ends, as words.
 */
export function esiPeriodOf(periodStart: string) {
  const y = Number(periodStart.slice(0, 4));
  const m = Number(periodStart.slice(5, 7));
  if (m >= 4 && m <= 9) return { start: `${y}-04-01`, ends: `30 Sep ${y}` };
  const startYear = m >= 10 ? y : y - 1;
  return { start: `${startYear}-10-01`, ends: `31 Mar ${startYear + 1}` };
}

/** People with ESI taken on an approved payslip earlier in this contribution period: their cover runs to its end. */
export async function esiCoveredThisPeriod(orgId: string, run: { id: string }, period: { startDate: string }, employeeIds: string[]) {
  const out = new Set<string>();
  if (!employeeIds.length) return out;
  const cp = esiPeriodOf(period.startDate);
  if (cp.start >= period.startDate) return out;
  const periods = await payrollPrisma.payrollPeriod.findMany({ where: { orgId, startDate: { gte: cp.start, lt: period.startDate } }, select: { id: true } });
  if (!periods.length) return out;
  const runs = await payrollPrisma.payrollRun.findMany({ where: { orgId, id: { not: run.id }, periodId: { in: periods.map((p) => p.id) }, status: { in: PT_COUNTED_RUNS } }, select: { id: true } });
  if (!runs.length) return out;
  const esiComponents = await payrollPrisma.salaryComponent.findMany({ where: { orgId, statutoryScheme: 'ESI', type: 'DEDUCTION' }, select: { id: true } });
  if (!esiComponents.length) return out;
  const slips = await payrollPrisma.salarySlip.findMany({
    where: { orgId, runId: { in: runs.map((r) => r.id) }, employeeId: { in: employeeIds }, status: { not: 'CANCELLED' } },
    select: { id: true, employeeId: true },
  });
  if (!slips.length) return out;
  const lines = await payrollPrisma.salarySlipLine.findMany({
    where: { orgId, slipId: { in: slips.map((s) => s.id) }, componentId: { in: esiComponents.map((c) => c.id) }, amount: { gt: 0 } },
    select: { slipId: true },
  });
  const whose = new Map(slips.map((s) => [s.id, s.employeeId]));
  for (const l of lines) {
    const id = whose.get(l.slipId);
    if (id) out.add(id);
  }
  return out;
}

/**
 * The first month of this financial year the company ran payroll in CLOR
 * (an approved run), or this month when there is none before it. Months
 * before it were paid somewhere else, and CLOR cannot see what PT they took,
 * so the balance month does not charge for them.
 */
export async function firstPayrollMonthInYear(orgId: string, run: { id: string }, period: { startDate: string }) {
  const fyStart = financialYearStart(period.startDate);
  const runs = await payrollPrisma.payrollRun.findMany({ where: { orgId, id: { not: run.id }, status: { in: PT_COUNTED_RUNS } }, select: { periodId: true } });
  if (!runs.length) return period.startDate;
  const earliest = await payrollPrisma.payrollPeriod.findFirst({
    where: { orgId, id: { in: runs.map((r) => r.periodId) }, startDate: { gte: fyStart, lte: period.startDate } },
    orderBy: { startDate: 'asc' },
    select: { startDate: true },
  });
  return earliest?.startDate && earliest.startDate < period.startDate ? earliest.startDate : period.startDate;
}

/**
 * Months of the financial year someone is employed, from joining and leaving
 * dates that fall inside it; 12 when neither does. Only these prorate the
 * year's professional tax — a month in the nil band is not a month away.
 */
export function monthsEmployedInYear(periodStart: string, joined: string | null | undefined, left: string | null | undefined) {
  const fy = financialYearStart(periodStart);
  const index = (iso: string) => (Number(iso.slice(0, 4)) - Number(fy.slice(0, 4))) * 12 + Number(iso.slice(5, 7)) - 4;
  const first = joined && joined > fy ? Math.min(11, Math.max(0, index(joined))) : 0;
  const last = left && left >= fy && index(left) < 12 ? Math.max(0, index(left)) : 11;
  return Math.max(1, last - first + 1);
}

/**
 * Before a run is approved: a payslip that took no professional tax because
 * another run had already taken it this month (ALREADY_THIS_MONTH) is only
 * right while that run still stands. If it was cancelled or sent back since,
 * this run would go out with nil PT for the month — so it must be calculated
 * again first. Returns the people affected.
 */
export async function ptAlreadyTakenElsewhere(orgId: string, run: { id: string; periodId: string }) {
  /*
   * Two runs in one month calculated before either is approved each see no
   * approved PT, so both deduct it. Whichever is approved second is refused
   * for every person whose PT another approved run already took that month;
   * calculating it again then gives nil, because the approved run counts.
   */
  const period = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: run.periodId }, select: { startDate: true } });
  if (!period) return [];
  const ptComponents = await payrollPrisma.salaryComponent.findMany({ where: { orgId, statutoryScheme: 'PT', type: 'DEDUCTION' }, select: { id: true } });
  if (!ptComponents.length) return [];
  const slips = await payrollPrisma.salarySlip.findMany({ where: { orgId, runId: run.id, status: { not: 'CANCELLED' } }, select: { id: true, employeeId: true } });
  if (!slips.length) return [];
  const lines = await payrollPrisma.salarySlipLine.findMany({ where: { orgId, slipId: { in: slips.map((s) => s.id) }, componentId: { in: ptComponents.map((c) => c.id) } }, select: { slipId: true, amount: true } });
  const taking = new Set(lines.filter((l) => Number(l.amount) > 0).map((l) => slips.find((s) => s.id === l.slipId)!.employeeId));
  if (!taking.size) return [];
  const approved = await ptPaidSoFar(orgId, run, period, [...taking]);
  const ids = [...taking].filter((id) => (approved.get(id)?.thisMonth || 0) > 0);
  if (!ids.length) return [];
  const people = await peoplePrisma.employee.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, name: true } });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const month = `${MONTHS[Number(period.startDate.slice(5, 7)) - 1]} ${period.startDate.slice(0, 4)}`;
  return ids.map((id) => ({ employeeId: id, name: nameOf.get(id) || 'Unknown employee', month }));
}

export async function ptTakenElsewhereGone(orgId: string, run: { id: string; periodId: string }) {
  const slips = await payrollPrisma.salarySlip.findMany({ where: { orgId, runId: run.id, status: { not: 'CANCELLED' } }, select: { employeeId: true, statutorySnapshotJson: true } });
  const relied = slips
    .filter((x) => {
      try {
        return (JSON.parse(x.statutorySnapshotJson || '{}').results || []).some((r: any) => r.scheme === 'PT' && r.exemptReason === 'ALREADY_THIS_MONTH');
      } catch {
        return false;
      }
    })
    .map((x) => x.employeeId);
  if (!relied.length) return [];
  const period = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: run.periodId }, select: { startDate: true } });
  if (!period) return [];
  const now = await ptPaidSoFar(orgId, run, period, relied);
  return relied.filter((id) => !((now.get(id)?.thisMonth || 0) > 0));
}

const designationList = (json: string | null | undefined) => {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed.map((d) => String(d).trim().toLowerCase()).filter(Boolean) : [];
  } catch {
    /* a setting that does not parse leaves nobody out */
    return [];
  }
};

/**
 * What LWF needs to know about the company: how many people payroll has in
 * each state (for a state's size threshold), whether the company says it is
 * covered anyway, and which designations it counts as managers (always left
 * out where the Act leaves managers out) and as supervisors (left out only
 * above the state's pay limit).
 */
export async function lwfSettingsFor(orgId: string) {
  const [setting, profiles] = await Promise.all([
    payrollPrisma.payrollSetting.findUnique({ where: { orgId }, select: { lwfCoverage: true, lwfManagerDesignations: true, lwfSupervisorDesignations: true } }),
    payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, payrollStatus: 'IN_PAYROLL' }, select: { professionalTaxState: true } }),
  ]);
  const headcountByState = new Map<string, number>();
  for (const p of profiles) {
    const state = canonicalState(p.professionalTaxState);
    if (state) headcountByState.set(state, (headcountByState.get(state) || 0) + 1);
  }
  const managers = new Set(designationList(setting?.lwfManagerDesignations));
  const supervisors = new Set(designationList(setting?.lwfSupervisorDesignations));
  return {
    coverage: (setting?.lwfCoverage === 'ALWAYS' ? 'ALWAYS' : 'BY_HEADCOUNT') as 'ALWAYS' | 'BY_HEADCOUNT',
    headcountByState,
    roleOf: (designation: string | null | undefined): 'MANAGER' | 'SUPERVISOR' | null => {
      const d = String(designation || '').trim().toLowerCase();
      if (!d) return null;
      return managers.has(d) ? 'MANAGER' : supervisors.has(d) ? 'SUPERVISOR' : null;
    },
  };
}

/**
 * Everything the run needs, in a handful of queries.
 *
 * Read once and passed around, because the alternative is the same rows
 * fetched per employee — which is the difference between a run that takes a
 * second and one that takes a minute.
 */
/** Ids of the amounts entered on an extra pay run: the run's own, never another payroll's to take. */
export const extraItemPrefix = (runId: string) => `offcycle:${runId}:`;

export type MonthDays = { workingDays: number; payableDays: number; lwpDays: number; variablePay: number; overtimeAmount: number; overtimeHours: number; overtimeHoursAtRate: number };

/**
 * A person's salary for the month, paid on a final payroll other than this one
 * (the regular run, or an extra run that paid their days): the days it was
 * worked out on, by person. An extra is worked out on top of it.
 */
export async function salaryPaidThisMonth(orgId: string, run: { id: string; periodId: string }, employeeIds: string[]) {
  const out = new Map<string, MonthDays>();
  if (!employeeIds.length) return out;
  const runs = await payrollPrisma.payrollRun.findMany({
    where: { orgId, periodId: run.periodId, id: { not: run.id }, status: { in: PT_COUNTED_RUNS } },
    select: { id: true, kind: true },
  });
  if (!runs.length) return out;
  const [slips, extraMembers] = await Promise.all([
    payrollPrisma.salarySlip.findMany({
      where: { orgId, runId: { in: runs.map((r) => r.id) }, employeeId: { in: employeeIds }, status: { not: 'CANCELLED' } },
      select: { runId: true, employeeId: true, inputSnapshotJson: true },
    }),
    payrollPrisma.payrollRunEmployee.findMany({
      where: { orgId, runId: { in: runs.filter((r) => r.kind === 'OFF_CYCLE').map((r) => r.id) }, employeeId: { in: employeeIds }, pays: 'EXTRA' },
      select: { runId: true, employeeId: true },
    }),
  ]);
  const extra = new Set(extraMembers.map((m) => `${m.runId}:${m.employeeId}`));
  for (const slip of slips) {
    if (extra.has(`${slip.runId}:${slip.employeeId}`)) continue;
    let i: any = {};
    try {
      i = JSON.parse(slip.inputSnapshotJson || '{}');
    } catch {
      i = {};
    }
    out.set(slip.employeeId, {
      workingDays: Number(i.workingDays) || 0,
      payableDays: Number(i.payableDays) || 0,
      lwpDays: Number(i.lwpDays) || 0,
      variablePay: Number(i.variablePay) || 0,
      overtimeAmount: Number(i.overtimeAmount) || 0,
      overtimeHours: Number(i.overtimeHours) || 0,
      overtimeHoursAtRate: Number(i.overtimeHoursAtRate ?? i.overtimeHours) || 0,
    });
  }
  return out;
}

async function loadRunContext(orgId: string, runId: string) {
  const run = await payrollPrisma.payrollRun.findFirst({ where: { orgId, id: runId } });
  if (!run) throw new Error('No such payroll run.');

  const period = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: run.periodId } });
  if (!period) throw new Error('This run has no payroll period.');

  const members = await payrollPrisma.payrollRunEmployee.findMany({
    where: { orgId, runId, inclusion: 'INCLUDED' },
  });
  const employeeIds = members.map((m) => m.employeeId);
  /*
   * An extra pay run (OFF_CYCLE): people in it for their month's salary (a
   * late joiner) are worked out as on any payroll; people in it for an extra
   * only (a bonus, arrears) are paid exactly what was entered for them on this
   * run, and nothing else the month holds: no other adjustment, no loan
   * instalment, which stay the regular payroll's.
   */
  const offCycle = run.kind === 'OFF_CYCLE';
  const extraOnly = new Set(offCycle ? members.filter((m) => m.pays === 'EXTRA').map((m) => m.employeeId) : []);
  const ownExtra = (a: { id: string }) => a.id.startsWith(extraItemPrefix(runId));

  /* This run's own payslips, from a calculation before: what they took is still this run's to take. */
  const ownSlipIds = (await payrollPrisma.salarySlip.findMany({ where: { orgId, runId }, select: { id: true } })).map((s) => s.id);
  /* Earlier periods, for deductions an earlier run carried on (deductionCap.ts). */
  const earlierPeriods = await payrollPrisma.payrollPeriod.findMany({ where: { orgId, startDate: { lt: period.startDate } }, select: { id: true, name: true, startDate: true } });

  /* Earlier months whose run is final and none still open: what is approved into them now is the next run's to pay. */
  const earlierRuns = earlierPeriods.length
    ? await payrollPrisma.payrollRun.findMany({ where: { orgId, periodId: { in: earlierPeriods.map((p) => p.id) }, id: { not: runId } }, select: { periodId: true, status: true } })
    : [];
  const closedEarlier = earlierPeriods
    .map((p) => p.id)
    .filter((pid) => {
      const of = earlierRuns.filter((r) => r.periodId === pid);
      return of.length > 0 && of.every((r) => PT_COUNTED_RUNS.includes(r.status));
    });

  const [employees, profiles, inputs, ownAdjustments, carriedAdjustments, assignments] = await Promise.all([
    peoplePrisma.employee.findMany({ where: { orgId, id: { in: employeeIds } } }),
    payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, employeeId: { in: employeeIds } } }),
    payrollPrisma.payrollInput.findMany({ where: { orgId, runId } }),
    payrollPrisma.payrollAdjustment.findMany({
      /* Approved, or taken by this run before: never one another run or a full and final (`settlement:<id>`) has taken. */
      where: { orgId, periodId: run.periodId, employeeId: { in: employeeIds }, OR: [{ status: 'APPROVED' }, { status: 'CONSUMED', consumedByRunId: runId }] },
    }),
    /* Carried by an earlier run (the rest of a deduction it could not take), not yet taken by another. */
    earlierPeriods.length
      ? payrollPrisma.payrollAdjustment.findMany({
          where: {
            orgId,
            employeeId: { in: employeeIds },
            periodId: { in: earlierPeriods.map((p) => p.id) },
            OR: [
              /* Carried by an earlier run (the rest of a deduction it could not take), not yet taken by another. */
              { carriedByRunId: { not: runId }, OR: [{ status: 'APPROVED' }, { status: 'CONSUMED', consumedByRunId: runId }] },
              /*
               * Approved into a month whose run was already final (audit, 17 Nov 2026): no run of that month will
               * take it any more, so the next run pays it. A month with its run still open keeps it.
               */
              { carriedByRunId: null, periodId: { in: closedEarlier }, OR: [{ status: 'APPROVED' }, { status: 'CONSUMED', consumedByRunId: runId }] },
            ],
          },
        })
      : Promise.resolve([]),
    /* Every assignment for these people that could cover the period end; the
       right one per person is picked in memory. */
    payrollPrisma.salaryAssignment.findMany({
      where: {
        orgId,
        employeeId: { in: employeeIds },
        status: { not: 'CANCELLED' },
        effectiveFrom: { lte: period.endDate },
      },
      orderBy: { effectiveFrom: 'desc' },
    }),
  ]);

  /* Amounts set for one person on their assignment (move to CLOR, KTD8), read once for the run. */
  const ownAmounts = assignments.length
    ? await payrollPrisma.salaryAssignmentAmount.findMany({ where: { orgId, assignmentId: { in: assignments.map((a) => a.id) } } })
    : [];
  const assignmentAmounts = ownAmounts.reduce((m, r) => {
    const of = m.get(r.assignmentId) || {};
    of[r.componentCode.toUpperCase()] = Number(r.monthlyAmount);
    m.set(r.assignmentId, of);
    return m;
  }, new Map<string, Record<string, number>>());

  const structureIds = [...new Set(assignments.map((a) => a.structureId))];
  const structures = await payrollPrisma.salaryStructure.findMany({
    where: { orgId, id: { in: structureIds } },
    include: { components: true },
  });
  /* Four rules for four hundred people: read once, applied per employee. */
  const statutoryRules = await loadRules(orgId);

  /* Loan instalments falling due this period, and those carried from earlier
     runs, read in one query for the same reason. */
  const loanDue = await recoveriesDue(orgId, run.periodId, employeeIds, { runId, periodStart: period.startDate, ownSlipIds });

  /*
   * What this run carried itself, from a calculation before, is undone here
   * in memory: the rest goes back on what it came from, so recalculating sees
   * the deduction whole again. The rows go when the payslips are written.
   */
  const [ownCarriedInstallments, ownCarriedAdjustments] = await Promise.all([
    payrollPrisma.payrollLoanInstallment.findMany({ where: { orgId, carriedByRunId: runId } }),
    payrollPrisma.payrollAdjustment.findMany({ where: { orgId, carriedByRunId: runId } }),
  ]);
  const backOnInstallment = new Map<string, number>();
  const backPrincipal = new Map<string, number>();
  for (const c of ownCarriedInstallments) {
    if (!c.carriedFromId) continue;
    backOnInstallment.set(c.carriedFromId, round2((backOnInstallment.get(c.carriedFromId) || 0) + Number(c.dueAmount)));
    backPrincipal.set(c.carriedFromId, round2((backPrincipal.get(c.carriedFromId) || 0) + Number(c.principalAmount)));
  }
  const backOnAdjustment = new Map<string, number>();
  for (const c of ownCarriedAdjustments) if (c.carriedFromId) backOnAdjustment.set(c.carriedFromId, round2((backOnAdjustment.get(c.carriedFromId) || 0) + Number(c.amount)));
  const recoveries = loanDue.filter((r) => !extraOnly.has(r.employeeId)).map((r) => {
    const back = backOnInstallment.get(r.installmentId) || 0;
    if (!back) return r;
    const due = round2(r.dueAmount + back);
    /* Principal and interest put back as they were carried: a ₹0 take left no split on the row itself to go by. */
    const principal = round2(Math.min(due, r.principalAmount + (backPrincipal.get(r.installmentId) || 0)));
    return { ...r, dueAmount: due, principalAmount: principal, interestAmount: round2(due - principal) };
  });
  const adjustments = [...ownAdjustments, ...carriedAdjustments]
    /* Holders of what this run carried sit in its own period: not deductions of their own. */
    .filter((a) => a.carriedByRunId !== runId)
    .filter((a) => !extraOnly.has(a.employeeId) || ownExtra(a))
    .map((a) => (backOnAdjustment.has(a.id) ? { ...a, amount: new Prisma.Decimal(round2(Number(a.amount) + backOnAdjustment.get(a.id)!)) } : a));
  const periodName = new Map([...earlierPeriods.map((p) => [p.id, p.name] as const), [period.id, period.name] as const]);
  const periodStart = new Map(earlierPeriods.map((p) => [p.id, p.startDate]));

  /*
   * Components a payslip can name.
   *
   * The structure's own, plus every component an adjustment or a loan recovery
   * points at. Those are almost never in a structure — a structure locks its
   * components the moment anybody is assigned to it, so a bonus or a loan
   * deduction added afterwards lives outside every structure in the company.
   *
   * Reading only the structure's left those lines named "Adjustment" and "Loan
   * recovery" on the payslip, with no ledger mapping: the person could not see
   * what they had been paid for, two different bonuses collapsed into one
   * column on the register, and posting fell back to looking the mapping up
   * again. The names are the component's; this is where they come from.
   */
  const componentIds = [
    ...new Set([
      ...structures.flatMap((s) => s.components.map((c) => c.componentId)),
      ...adjustments.map((a) => a.componentId),
      ...recoveries.map((r) => r.componentId),
    ]),
  ];

  /*
   * And the components that reach people without a structure.
   *
   * A component can say it applies to everybody, or to everybody matching a
   * set of conditions — see services/payroll/eligibility.ts. Those are not on
   * anybody's structure by definition, so reading only the structures' would
   * leave them out of the run entirely and the rule would do nothing at all.
   *
   * Read for the whole org rather than per employee: it is one query for a
   * handful of rows, and whether each one applies is decided per person
   * afterwards, in memory.
   */
  const components = await payrollPrisma.salaryComponent.findMany({
    where: {
      orgId,
      OR: [
        /* Named by a structure, an adjustment or a recovery — wanted whatever
           its state, because a payslip that already carries the line still has
           to be able to name it. */
        { id: { in: componentIds } },
        /* Reaching people on its own, which only a live component may do. */
        { isActive: true, appliesTo: { in: ['ALL_EMPLOYEES', 'CONDITIONS'] } },
      ],
    },
    include: { conditions: { orderBy: { displayOrder: 'asc' } }, employeeTargets: true },
  });

  const taxSoFar = await taxPaidSoFar(orgId, run, period, employeeIds, offCycle ? 'ALL' : 'EARLIER');
  /* For each person here for an extra only: their salary for this month on a final payroll, if any (the days it was paid on). */
  const salaryThisMonth = await salaryPaidThisMonth(orgId, run, [...extraOnly]);
  /* The year this payroll's tax belongs to: the pay period's, never the payment date's (#1). */
  const taxYear = financialYearOf(period.endDate);
  const openingYtd = await openingFor(orgId, taxYear, employeeIds);
  const firstPayrollYear = await firstPayrollYearOf(orgId);
  const lwfSettings = await lwfSettingsFor(orgId);
  const ptFirstMonth = await firstPayrollMonthInYear(orgId, run, period);
  const ptSoFar = await ptPaidSoFar(orgId, run, period, employeeIds, new Map(profiles.map((p) => [p.employeeId, canonicalState(p.professionalTaxState)])));
  const esiContinues = await esiCoveredThisPeriod(orgId, run, period, employeeIds);
  const esiPeriodEnds = esiPeriodOf(period.startDate).ends;
  const taxDeclarations = new Map(
    (
      await payrollPrisma.taxDeclaration.findMany({ where: { orgId, financialYear: taxYear, employeeId: { in: employeeIds } } })
    ).map((d) => [d.employeeId, d])
  );
  /* With no declaration, the regime this year's first payslip went out on, never next year's choice on the profile (re-review of #146, S1). */
  const yearRegime = await yearRegimes(orgId, employeeIds, taxYear, runId);

  return {
    offCycle,
    extraOnly,
    salaryThisMonth,
    ownSlipIds,
    periodName,
    periodStart,
    capRule: await capSetting(orgId),
    statutoryRules,
    taxDeclarations,
    yearRegime,
    taxSoFar,
    taxYear,
    openingYtd,
    firstPayrollYear,
    lwfSettings,
    ptSoFar,
    ptFirstMonth,
    esiContinues,
    esiPeriodEnds,
    recoveriesByEmployee: recoveries.reduce((m, r) => {
      const list = m.get(r.employeeId) || [];
      list.push(r);
      m.set(r.employeeId, list);
      return m;
    }, new Map<string, DueRecovery[]>()),
    run,
    period,
    members,
    employees: new Map(employees.map((e) => [e.id, e])),
    profiles: new Map(profiles.map((p) => [p.employeeId, p])),
    inputs: new Map(inputs.map((i) => [i.employeeId, i])),
    adjustmentsByEmployee: adjustments.reduce((m, a) => {
      const list = m.get(a.employeeId) || [];
      list.push(a);
      m.set(a.employeeId, list);
      return m;
    }, new Map<string, typeof adjustments>()),
    assignments,
    structures: new Map(structures.map((s) => [s.id, s])),
    assignmentAmounts,
    components: new Map(components.map((c) => [c.id, c])),
  };
}

/** The salary in force on a day — the same rule the effective endpoint uses. */
function assignmentOn(ctx: LoadedRun, employeeId: string, onDate: string) {
  return (
    ctx.assignments.find(
      (a) =>
        a.employeeId === employeeId &&
        a.effectiveFrom <= onDate &&
        (!a.effectiveTo || a.effectiveTo >= onDate)
    ) || null
  );
}

/**
 * The salary a person is paid on for a period in which it changed (audit, 17
 * Nov 2026).
 *
 * A run took the salary in force on the period's last day for the whole of
 * it, so a raise from ₹60,000 to ₹90,000 on the 16th paid ₹90,000 for the
 * month. Each day they were employed in the period is paid at the salary in
 * force that day (the same rule as assignmentOn), which for one structure is
 * one figure: the salaries weighted by their days.
 *
 * Two structures in one period cannot be blended into a figure, because the
 * components differ. Those keep the last day's salary, and `mixed` says so
 * for the check before a run.
 */
export function salaryAcross(
  assignments: { id: string; structureId: string; annualCtc: unknown; effectiveFrom: string; effectiveTo?: string | null }[],
  span: { from: string; to: string }
): { annualCtc: number | null; mixed: boolean; parts: { assignmentId: string; structureId: string; annualCtc: number; from: string; days: number }[] } {
  const parts: { assignmentId: string; structureId: string; annualCtc: number; from: string; days: number }[] = [];
  if (!span.from || !span.to || span.from > span.to) return { annualCtc: null, mixed: false, parts };
  const latestFirst = [...assignments].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const day = new Date(`${span.from}T12:00:00Z`);
  for (let guard = 0; guard < 400; guard += 1) {
    const on = day.toISOString().slice(0, 10);
    if (on > span.to) break;
    const a = latestFirst.find((x) => x.effectiveFrom <= on && (!x.effectiveTo || x.effectiveTo >= on));
    if (a) {
      const last = parts[parts.length - 1];
      if (last && last.assignmentId === a.id) last.days += 1;
      else parts.push({ assignmentId: a.id, structureId: a.structureId, annualCtc: Number(a.annualCtc) || 0, from: on, days: 1 });
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  if (parts.length < 2) return { annualCtc: null, mixed: false, parts };
  if (new Set(parts.map((x) => x.structureId)).size > 1) return { annualCtc: null, mixed: true, parts };
  const days = parts.reduce((t, x) => t + x.days, 0);
  return { annualCtc: round2(parts.reduce((t, x) => t + x.annualCtc * x.days, 0) / days), mixed: false, parts };
}

/** The days of the period a person was employed: from joining, to leaving. */
function employedSpan(period: { startDate: string; endDate: string }, employee: { dateOfJoining?: string | null; dateOfLeaving?: string | null } | undefined) {
  const joined = employee?.dateOfJoining ? String(employee.dateOfJoining).slice(0, 10) : '';
  const left = employee?.dateOfLeaving ? String(employee.dateOfLeaving).slice(0, 10) : '';
  return {
    from: joined && joined > period.startDate ? joined : period.startDate,
    to: left && left < period.endDate ? left : period.endDate,
  };
}

/** The assignment a run pays on: the one in force at the end, at the period's own figure where the salary changed inside it. */
function paidOn<T extends { annualCtc: unknown; monthlyCtc?: unknown; employeeId: string }>(ctx: LoadedRun, employee: { id: string; dateOfJoining?: string | null; dateOfLeaving?: string | null }, assignment: T) {
  const across = salaryAcross(ctx.assignments.filter((a) => a.employeeId === employee.id), employedSpan(ctx.period, employee));
  if (across.annualCtc == null) return { assignment, across };
  return { assignment: { ...assignment, annualCtc: across.annualCtc, monthlyCtc: round2(across.annualCtc / 12) }, across };
}

/**
 * What the engine is asked to calculate for one person.
 *
 * Two sources, and they meet here. The salary structure they are assigned to
 * is the spine — basic, HRA, PF — and is the same for everyone on it. Beside
 * it are the components that reach people on their own terms: applying to
 * everybody, or to everybody matching a set of conditions, or to one person
 * who has been named. See services/payroll/eligibility.ts for why those exist
 * at all; the short version is that the alternative was forking a structure
 * per exception, and forked structures drift.
 *
 * A structure line is still checked, because a component on a structure can
 * also carry an exclusion — "this allowance, but not for Priya" — and the
 * exclusion has to win there too, or the only way to honour it would be a
 * second structure, which is the thing being avoided.
 */
function engineComponentsFor(
  ctx: LoadedRun,
  structureId: string,
  facts: EligibilityFacts
): { components: EngineComponent[]; skipped: Array<{ code: string; name: string; reason: string }> } {
  const structure = ctx.structures.get(structureId);
  const out: EngineComponent[] = [];
  const skipped: Array<{ code: string; name: string; reason: string }> = [];
  const seen = new Set<string>();
  const period = { periodStart: ctx.period.startDate, periodEnd: ctx.period.endDate };

  const asEngine = (
    c: NonNullable<ReturnType<LoadedRun['components']['get']>>,
    line?: { calculationMethod: string | null; amount: unknown; percentage: unknown; formula: string | null; calculationBase: string | null; isBalancing: boolean; displayOrder: number }
  ): EngineComponent => ({
    componentId: c.id,
    code: c.code,
    name: c.name,
    type: c.type as EngineComponent['type'],
    calculationMethod: (line?.calculationMethod || c.calculationMethod) as EngineComponent['calculationMethod'],
    amount: Number(line?.amount ?? c.amount ?? 0),
    percentage: Number(line?.percentage ?? c.percentage ?? 0),
    formula: line?.formula ?? c.formula ?? null,
    calculationBase: line?.calculationBase ?? c.calculationBase ?? null,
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
    isBalancing: line?.isBalancing ?? false,
    thresholdBase: c.thresholdBase,
    thresholdOperator: c.thresholdOperator,
    thresholdAmount: Number(c.thresholdAmount ?? 0),
    thresholdRangeEnd: Number(c.thresholdRangeEnd ?? 0),
    hasMaxLimit: c.hasMaxLimit,
    maximumAmount: Number(c.maximumAmount ?? 0),
    exceedBehaviour: c.exceedBehaviour,
    displayOrder: line?.displayOrder ?? c.displayOrder,
    expenseLedgerId: c.expenseLedgerId,
    liabilityLedgerId: c.liabilityLedgerId,
  });

  const targeting = (c: { appliesTo: string | null; oneTimeDate: string | null; conditions?: unknown; employeeTargets?: unknown }) => ({
    appliesTo: c.appliesTo,
    oneTimeDate: c.oneTimeDate,
    conditions: (c.conditions as Array<{ field: string; operator: string; value: string | null }>) || [],
    employeeTargets: (c.employeeTargets as Array<{ employeeId: string; mode: string }>) || [],
  });

  for (const line of structure?.components || []) {
    const c = ctx.components.get(line.componentId);
    if (!c) continue;
    const verdict = componentApplies(targeting(c), facts, { onStructure: true, ...period });
    seen.add(c.id);
    if (!verdict.applies) {
      skipped.push({ code: c.code, name: c.name, reason: verdict.reason });
      continue;
    }
    out.push(asEngine(c, line));
  }

  /* The ones that reach this person without going through a structure. */
  for (const c of ctx.components.values()) {
    if (seen.has(c.id)) continue;
    const appliesTo = String(c.appliesTo || 'STRUCTURE').toUpperCase();
    if (appliesTo !== 'ALL_EMPLOYEES' && appliesTo !== 'CONDITIONS') continue;
    const verdict = componentApplies(targeting(c), facts, { onStructure: false, ...period });
    if (!verdict.applies) continue;
    out.push(asEngine(c));
  }

  return { components: out, skipped };
}

/** One person, as the eligibility rules are allowed to see them. */
function factsFor(ctx: LoadedRun, employeeId: string, onDate: string): EligibilityFacts {
  const employee = ctx.employees.get(employeeId);
  const profile = ctx.profiles.get(employeeId);
  const assignment = assignmentOn(ctx, employeeId, onDate);
  const annualCtc = assignment ? Number(assignment.annualCtc || 0) : null;
  return {
    employeeId,
    department: employee?.department ?? null,
    designation: employee?.designation ?? null,
    status: employee?.status ?? null,
    branchId: employee?.branchId ?? null,
    dateOfJoining: employee?.dateOfJoining ?? null,
    payrollStatus: profile?.payrollStatus ?? null,
    payGroupId: profile?.payGroupId ?? null,
    costCenterId: profile?.costCenterId ?? null,
    taxRegime: profile?.taxRegime ?? null,
    professionalTaxState: profile?.professionalTaxState ?? null,
    pfApplicable: profile?.pfApplicable ?? null,
    esiApplicable: profile?.esiApplicable ?? null,
    ptApplicable: profile?.ptApplicable ?? null,
    annualCtc,
    monthlyCtc: assignment ? Number(assignment.monthlyCtc || 0) : null,
    structureId: assignment?.structureId ?? null,
    monthsOfService: monthsOfService(employee?.dateOfJoining ?? null, onDate),
  };
}

/**
 * What a person is paid, worked out in two passes.
 *
 * The statutory schemes need the wages before they can compute — PF is a share
 * of PF wages, ESI applies only under a threshold on ESI wages — and those
 * wages are themselves an output of the structure. So the structure is
 * calculated once with the statutory lines at nil to learn the wages, the
 * schemes are computed on those wages, and the structure is calculated again
 * with the real amounts supplied.
 *
 * Repeated until the wages stop moving. Usually the second pass is final, but
 * not when a balancing component absorbs the company's own contributions: the
 * employer's PF and ESI come out of CTC, the balancing allowance shrinks, and
 * the ESI wages, gross (PT) and taxable pay shrink with it. Computing ESI on
 * the first pass's wages charged it on money nobody was paid. Each round moves
 * by a fraction of the last, so a few rounds settle it.
 */
function calculateWithStatutory(
  ctx: LoadedRun,
  engine: EngineComponent[],
  input: ReturnType<typeof inputFor>,
  assignment: any,
  profile: any,
  periodsPerYear: number,
  /** Taxable one-off adjustment earnings this period (a bonus), counted in the year once, not for every month left (#15). */
  oneOffTaxable = 0,
  /** PF and ESI wages those one-off earnings add (oneOffWagesOf). */
  oneOffWages: { pfWage: number; esiWage: number; gross?: number } = { pfWage: 0, esiWage: 0, gross: 0 },
  /*
   * An extra on an extra pay run (offCycleExtra): this month's salary is
   * already on a payslip (in the year so far) or was never paid, so the year
   * is what was paid, the months still ahead at this pay, and the extra once.
   * Tax is the whole year's due less what was deducted, not spread: the
   * difference the extra makes is taken on its own payslip.
   */
  extra?: { monthsAhead: number }
) {
  const engineInput = {
    annualCtc: Number(assignment.annualCtc),
    periodsPerYear,
    workingDays: input.workingDays,
    payableDays: input.payableDays,
    lwpDays: input.lwpDays,
    variableAmounts: { VARIABLE_PAY: input.variablePay, OVERTIME: input.overtimeAmount, OVERTIME_HOURS: input.overtimeHours, OVERTIME_HOURS_AT_RATE: input.overtimeHoursAtRate },
    assignmentAmounts: assignment?.id ? ctx.assignmentAmounts?.get(assignment.id) : undefined,
  };

  const firstPass = calculateStructure(engine, engineInput);
  /* The month at the wage rate: every working day paid, nothing entered for the month. ESI cover is tested on this. */
  const rateWage = calculateStructure(engine, {
    ...engineInput,
    payableDays: input.workingDays,
    lwpDays: 0,
    variableAmounts: { VARIABLE_PAY: 0, OVERTIME: 0, OVERTIME_HOURS: 0, OVERTIME_HOURS_AT_RATE: 0 },
  });

  if (!ctx.statutoryRules.size) {
    return { result: firstPass, statutory: { amounts: {}, results: [], versions: {} } };
  }

  /* Months left in the Indian financial year, this one included, which is what TDS spreads over. */
  const monthsRemaining = monthsLeftFor(ctx.period.endDate, ctx.employees.get(assignment.employeeId)?.dateOfLeaving);
  /* CLOR's own earlier payslips this year, plus what was paid before CLOR (opening figures, #2). */
  const soFar = withOpening(ctx.taxSoFar.get(assignment.employeeId), ctx.openingYtd.get(assignment.employeeId));
  const openingPt = ctx.openingYtd.get(assignment.employeeId)?.professionalTax || 0;
  const declaration = ctx.taxDeclarations.get(assignment.employeeId) || null;
  const person = ctx.employees.get(assignment.employeeId);
  const employee = {
    pfApplicable: !!profile?.pfApplicable,
    esiApplicable: !!profile?.esiApplicable,
    /* Covered earlier in this ESI contribution period: cover runs to its end even above the threshold. */
    esiContinuesUntil: ctx.esiContinues?.has(assignment.employeeId) ? ctx.esiPeriodEnds : null,
    ptApplicable: !!profile?.ptApplicable,
    professionalTaxState: profile?.professionalTaxState ?? null,
    /* Maharashtra's women's bands read gender from the People record. */
    gender: person?.gender ?? null,
    /* LWF leaves out the company's managers, and its supervisors above a state's pay limit. */
    lwfRole: ctx.lwfSettings.roleOf(person?.designation),
    /* The year's declaration, where there is one, says which regime they chose. */
    taxRegime: ((declaration?.regime || ctx.yearRegime.get(assignment.employeeId) || profile?.taxRegime) as 'OLD' | 'NEW') || 'NEW',
    /* The old regime's senior and very senior slabs, from the date of birth on the People record. */
    ageBand: ageBandFor(person?.dateOfBirth, ctx.period.endDate, declaration?.seniorSelf),
    /* Without a valid PAN, section 206AA's 20%. */
    hasPan: hasValidPan(profile?.pan),
  };
  const previous = previousEmployerOf(declaration);
  const ptSoFar = ctx.ptSoFar.get(assignment.employeeId) || { yearToDate: 0, thisMonth: 0, byState: new Map() };
  /* The year from this period: what earlier payslips had, plus this period's for the periods left. Other frequencies keep the simple annualisation. */
  const forYear = (sofar: number, now: number, once = 0) => round2(periodsPerYear === 12 ? sofar + now * (extra ? extra.monthsAhead : monthsRemaining) + once : (now + once) * periodsPerYear);
  const taxablePay = (pass: ReturnType<typeof calculateStructure>) =>
    taxablePayOf(
      pass.lines.map((l) => ({ type: l.type, amount: l.amount, isTaxable: l.isTaxable, code: l.code, employerNps: isEmployerNps(ctx.components.get(l.componentId)), pfWage: !!ctx.components.get(l.componentId)?.includeInPfWage }))
    );
  /*
   * Variable pay and overtime this month happened once (#15): projecting them
   * for every month left taxed a ₹1 lakh March-quarter bonus in October as six
   * lakh. They count in the year once, with this period's one-off adjustments;
   * only the rest of this month's pay is what the months left will repeat.
   */
  const oneOffInPass = (pass: ReturnType<typeof calculateStructure>) =>
    taxablePayOf(
      pass.lines
        .filter((l) => {
          const c = ctx.components.get(l.componentId);
          /* Entered each month (VARIABLE) only: a FIXED component flagged isVariable is standing pay, and repeats (review of #146, 8). */
          return c?.calculationMethod === 'VARIABLE';
        })
        .map((l) => ({ type: l.type, amount: l.amount, isTaxable: l.isTaxable, code: l.code, employerNps: isEmployerNps(ctx.components.get(l.componentId)) }))
    ).taxable;
  const annualTaxable = (pass: ReturnType<typeof calculateStructure>) => {
    const once = oneOffInPass(pass);
    /* On an extra run the month's own variable pay is already in the year so far: only the extra counts once. */
    return forYear(soFar.taxable, taxablePay(pass).taxable - once, (extra ? 0 : once) + oneOffTaxable);
  };
  /* Basic and DA (or PF wages, where a structure names them otherwise) and HRA, for the HRA exemption. */
  const byCode = (pass: ReturnType<typeof calculateStructure>, codes: string[]) =>
    pass.lines.filter((l) => l.type === 'EARNING' && codes.includes(l.code.toUpperCase())).reduce((t, l) => t + l.amount, 0);
  const statutoryOn = (pass: ReturnType<typeof calculateStructure>) =>
    applyStatutory({
      rules: ctx.statutoryRules,
      onDate: ctx.run.payrollDate,
      /* PT and LWF: the month the pay is for. */
      levyDate: ctx.period.startDate,
      /* Income tax: the year the pay is for, so March paid in April takes March's rule (#1). */
      taxDate: ctx.period.endDate,
      wages: {
        pfWage: round2(pass.pfWage + oneOffWages.pfWage),
        esiWage: round2(pass.esiWage + oneOffWages.esiWage),
        /*
         * Cover is tested on the wage rate: the full month the structure gives, before unpaid leave and without
         * overtime, arrears or an incentive (audit, 17 Nov 2026). Testing the month's earned wage let a week of
         * unpaid leave bring a person into ESI, or a month of overtime take them out.
         */
        esiCoverageWage: rateWage.esiWage,
        /* With arrears, a bonus or an incentive added this month: professional tax is on what the month paid. */
        gross: round2(pass.grossEarnings + (oneOffWages.gross || 0)),
        /* Taxable earnings and employer NPS, never plain gross: a reimbursement is paid but not taxed. */
        annualTaxable: annualTaxable(pass),
        employerNps: forYear(soFar.employerNps, taxablePay(pass).employerNps),
        /* Basic and DA (PF wages where a structure names them otherwise), for the NPS limit. */
        npsWage: forYear(soFar.basicDa || 0, taxablePay(pass).basicDa || pass.pfWage),
        previousEmployer: previous ? { income: previous.income, tds: previous.tds } : null,
      },
      employee,
      components: engine.map((c) => ({ code: c.code, statutoryScheme: c.statutoryScheme, type: c.type })),
      monthsRemaining: extra ? 1 : Math.max(1, monthsRemaining),
      taxAlreadyDeducted: periodsPerYear === 12 ? soFar.tds : 0,
      ptSoFar,
      /* The year's professional tax: what payslips took, this period's for the periods left, and a previous employer's (engine caps it at ₹2,500). */
      professionalTaxFor: (ptNow) =>
        round2(
          (periodsPerYear === 12
            ? /* This month counted once (review of #138): a second run in the month finds the first one's PT already in yearToDate. */
              ptSoFar.yearToDate - ptSoFar.thisMonth + Math.max(ptSoFar.thisMonth, ptNow) * monthsRemaining
            : forYear(ptSoFar.yearToDate, ptNow)) + (previous?.professionalTax || 0) + openingPt
        ),
      /* From joining (or the company's first month on CLOR this year, if later) to leaving or March. */
      ptMonthsEmployed: monthsEmployedInYear(
        ctx.period.startDate,
        [person?.dateOfJoining || '', ctx.ptFirstMonth].sort().pop() || null,
        person?.dateOfLeaving
      ),
      lwf: { headcountByState: ctx.lwfSettings.headcountByState, coverage: ctx.lwfSettings.coverage },
      taxDeductionsFor: declaration
        ? (employeePf) => {
            const d = deductionsFor(declaration, {
              basic: (byCode(pass, ['BASIC', 'DA']) || pass.pfWage) * periodsPerYear,
              hra: byCode(pass, ['HRA']) * periodsPerYear,
              employeePf: employeePf * periodsPerYear,
            });
            return { total: d.total, note: d.basis === 'VERIFIED' ? 'verified deductions' : 'declared deductions' };
          }
        : undefined,
    });

  let result = firstPass;
  let statutory = statutoryOn(firstPass);
  let settled = !Object.keys(statutory.amounts).length;
  for (let round = 0; round < 6 && !settled; round += 1) {
    result = calculateStructure(engine, { ...engineInput, statutoryAmounts: statutory.amounts });
    /* Worked out again on the wages this pass actually pays. */
    const again = statutoryOn(result);
    settled = JSON.stringify(again.amounts) === JSON.stringify(statutory.amounts);
    statutory = again;
  }
  if (!settled) result = calculateStructure(engine, { ...engineInput, statutoryAmounts: statutory.amounts });
  return { result, statutory };
}

/**
 * What an extra (a bonus, arrears) on an extra pay run deducts: the difference
 * it makes to the month, never the month's statutory deductions again.
 *
 * The month is worked out twice on the same footing, without the extra and
 * with it, on the days the month's salary was paid on (salaryPaidThisMonth).
 * PF is the second less the first, so the ceiling the salary already reached
 * holds; ESI is on the extra's ESI wages where the person is covered;
 * professional tax already deducted this month is not taken again; income tax
 * is the whole year's tax with the extra less the year's tax without it,
 * taken in full on this payslip (taxPaidSoFar counts the month's salary).
 * Somebody with no salary on a final payroll this month (arrears after
 * leaving) has the extra as the month's only pay.
 */
export function offCycleExtra(
  ctx: LoadedRun,
  engine: EngineComponent[],
  input: ReturnType<typeof inputFor>,
  assignment: any,
  profile: any,
  periodsPerYear: number,
  adjustments: any[]
): ReturnType<typeof calculateWithStatutory> {
  const employeeId = assignment.employeeId as string;
  const paid = ctx.salaryThisMonth.get(employeeId);
  const engineX = paid ? engine : engine.filter((c) => c.statutoryScheme);
  const days = paid ? { ...input, ...paid } : input;
  const monthsAhead = paid ? Math.max(0, monthsLeftFor(ctx.period.endDate, ctx.employees.get(employeeId)?.dateOfLeaving) - 1) : 0;
  const base = calculateWithStatutory(ctx, engineX, days, assignment, profile, periodsPerYear, 0, undefined, { monthsAhead });
  const withExtra = calculateWithStatutory(ctx, engineX, days, assignment, profile, periodsPerYear, oneOffTaxableOf(ctx, adjustments), oneOffWagesOf(ctx, adjustments), { monthsAhead });
  const more = (a: number, b: number | undefined) => Math.max(0, round2(a - (b || 0)));

  const scheme = new Map(engineX.map((c) => [c.componentId, c.statutoryScheme]));
  const before = new Map(base.result.lines.map((l) => [l.componentId, l.amount]));
  const lines = withExtra.result.lines
    .filter((l) => scheme.get(l.componentId) && l.type !== 'EARNING')
    .map((l) => {
      const amount = more(l.amount, before.get(l.componentId));
      return { ...l, amount, fullAmount: amount };
    })
    .filter((l) => l.amount > 0);
  const deductions = round2(lines.filter((l) => l.type === 'DEDUCTION').reduce((t, l) => t + l.amount, 0));
  const employer = round2(lines.filter((l) => l.type === 'EMPLOYER_CONTRIBUTION').reduce((t, l) => t + l.amount, 0));
  const amountOf = new Map(lines.map((l) => [l.componentId, l.amount]));
  const result = {
    ...withExtra.result,
    lines,
    grossEarnings: 0,
    totalDeductions: deductions,
    employerContributions: employer,
    netPay: round2(-deductions),
    employerCost: employer,
    pfWage: more(withExtra.result.pfWage, base.result.pfWage),
    esiWage: more(withExtra.result.esiWage, base.result.esiWage),
    gratuityWage: 0,
    trace: withExtra.result.trace.filter((t) => amountOf.has(t.componentId)).map((t) => ({ ...t, computedAmount: amountOf.get(t.componentId)! })),
    errors: [],
    warnings: [],
  };

  const prior = new Map(base.statutory.results.map((r) => [r.scheme, r]));
  const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  const results = withExtra.statutory.results.map((r) => {
    const b = prior.get(r.scheme);
    const employee = more(r.employee, b?.employee);
    const employerShare = more(r.employer, b?.employer);
    const explanation =
      r.scheme === 'TDS'
        ? employee > 0
          ? `The extra pay raises the year's income tax by ${rupees(employee)}, taken in full on this payslip. With it: ${r.explanation}`
          : `The extra pay adds no income tax still to deduct. With it: ${r.explanation}`
        : employee > 0 || employerShare > 0
          ? `On the extra pay only: the month's figure with it, less what the month's salary already had. ${r.explanation}`
          : r.exemptReason
            ? r.explanation
            : `Nothing more on the extra pay: the month's salary already had it. ${r.explanation}`;
    return {
      ...r,
      employee,
      employer: employerShare,
      ...(r.employerSplit ? { employerSplit: Object.fromEntries(Object.entries(r.employerSplit).map(([k, v]) => [k, more(Number(v), b?.employerSplit?.[k])])) } : {}),
      ...(r.funds ? { funds: r.funds.map((f) => { const was = b?.funds?.find((x) => x.name === f.name); return { ...f, employee: more(f.employee, was?.employee), employer: more(f.employer, was?.employer) }; }) } : {}),
      /* The year's taxable income for tax; for the rest, the wages the extra added. */
      wageApplied: r.scheme === 'TDS' ? r.wageApplied : more(r.wageApplied, b?.wageApplied),
      explanation,
    };
  });
  const amounts = Object.fromEntries(Object.entries(withExtra.statutory.amounts).map(([k, v]) => [k, more(Number(v), (base.statutory.amounts as Record<string, number>)[k])]));
  return { result, statutory: { ...withExtra.statutory, amounts, results } };
}

/** The period days and the part of it the employee worked. Shared with the Days tab. */
export function automaticRunDays(period: Parameters<typeof employedSpan>[0], employee: Parameters<typeof employedSpan>[1]) {
  const span = employedSpan(period, employee);
  return { workingDays: daysBetween(period.startDate, period.endDate), payableDays: daysBetween(span.from, span.to) };
}

/** Days in the period, and the input a run was given for one person. */
function inputFor(ctx: LoadedRun, employeeId: string) {
  const stored = ctx.inputs.get(employeeId);
  const automatic = automaticRunDays(ctx.period, ctx.employees.get(employeeId));

  return {
    workingDays: stored ? Number(stored.workingDays) || automatic.workingDays : automatic.workingDays,
    payableDays: stored ? Number(stored.payableDays) : automatic.payableDays,
    lwpDays: stored ? Number(stored.lwpDays) || 0 : 0,
    variablePay: stored ? Number(stored.variablePay) || 0 : 0,
    overtimeAmount: stored ? Number(stored.overtimeAmount) || 0 : 0,
    overtimeHours: stored ? Number(stored.overtimeHours) || 0 : 0,
    /* Entered by hand, with no rates behind it: the plain hours. */
    overtimeHoursAtRate: stored ? (stored.overtimeHoursAtRate != null ? Number(stored.overtimeHoursAtRate) : Number(stored.overtimeHours)) || 0 : 0,
    source: stored?.source || 'DERIVED',
    derived: !stored,
  };
}

/**
 * What would stop this run producing a payslip somebody could defend.
 *
 * Errors block; warnings do not. The distinction is whether the payslip would
 * be wrong or merely surprising — no salary assignment is wrong, a net pay that
 * has moved 40% is surprising and often correct.
 */
export async function validateRun(orgId: string, runId: string): Promise<{ issues: RunIssue[]; byEmployee: Map<string, RunIssue[]> }> {
  const ctx = await loadRunContext(orgId, runId);
  const issues: RunIssue[] = [];
  const byEmployee = new Map<string, RunIssue[]>();
  const scheduleIssue = await runScheduleIssue(orgId, ctx.period, ctx.run.payGroupId);
  if (scheduleIssue) return { issues: [scheduleIssue], byEmployee };
  const weeklyGroups = await wageGroupIds(orgId);
  /* Bank details approved in the last 30 days (not the first ones on file), and changes still waiting. */
  const recentBank = await payrollPrisma.bankDetailChange.findMany({
    where: { orgId, employeeId: { in: ctx.members.map((m) => m.employeeId) }, OR: [{ status: 'PENDING' }, { status: 'APPROVED', decidedAt: { gte: new Date(Date.now() - 30 * 86_400_000) }, oldAccountNumber: { not: null } }] },
    select: { employeeId: true, status: true, decidedAt: true },
  });
  const bankChanges = new Map(recentBank.filter((c) => c.status === 'APPROVED' && c.decidedAt).map((c) => [c.employeeId, c.decidedAt!]));
  const pendingBank = new Set(recentBank.filter((c) => c.status === 'PENDING').map((c) => c.employeeId));
  /* Minimum wages HR has entered (round 66); none on file, nothing is checked. */
  const minimumWages = await payrollPrisma.payrollMinimumWage.findMany({ where: { orgId, deletedAt: null } });

  const add = (issue: RunIssue) => {
    issues.push(issue);
    if (issue.employeeId) {
      const list = byEmployee.get(issue.employeeId) || [];
      list.push(issue);
      byEmployee.set(issue.employeeId, list);
    }
  };

  const invalidDayInputs = new Set<string>();
  for (const { employeeId } of ctx.members) {
    const stored = ctx.inputs.get(employeeId);
    if (!ctx.extraOnly.has(employeeId) && stored && stored.payableDays.gt(stored.workingDays)) {
      invalidDayInputs.add(employeeId);
      const who = ctx.employees.get(employeeId)?.name || 'An employee';
      add({ severity: 'ERROR', code: 'PAYABLE_EXCEEDS_WORKING', employeeId, message: `${who} has more payable days than working days. Correct the figures in Days.` });
    }
    const groupId = ctx.profiles.get(employeeId)?.payGroupId;
    if (!ctx.extraOnly.has(employeeId) && groupId && weeklyGroups.has(groupId)) {
      const who = ctx.employees.get(employeeId)?.name || 'An employee';
      add({ severity: 'ERROR', code: 'RUN_EMPLOYEE_CYCLE', employeeId, message: `${who} belongs to a weekly or fortnightly pay group. Use Weekly Wages for their salary.` });
    }
  }

  if (ctx.period.isLocked) {
    add({ severity: 'ERROR', code: 'PERIOD_LOCKED', message: `${ctx.period.name} is closed, so no payroll can be run for it.` });
  }
  if (!ctx.members.length) {
    add({ severity: 'ERROR', code: 'NO_EMPLOYEES', message: 'Nobody is included in this run.' });
  }

  /*
   * A second run over the same people and period would pay them twice. Only
   * a salary twice: an extra on an extra pay run (a bonus, arrears) sits beside
   * the month's salary on purpose, so neither side counts the other here.
   */
  const siblings = await payrollPrisma.payrollRun.findMany({
    where: {
      orgId,
      periodId: ctx.run.periodId,
      id: { not: runId },
      /* The move-to-CLOR test run pays nobody; neither side counts the other. */
      switchTest: false,
      status: { in: ['CALCULATED', 'REVIEW', 'APPROVED', 'LOCKED', 'PAID', 'POSTED'] },
    },
    select: { id: true, number: true, kind: true },
  });
  if (siblings.length) {
    const [otherSlips, otherExtras] = await Promise.all([
      payrollPrisma.salarySlip.findMany({
        where: { orgId, runId: { in: siblings.map((s) => s.id) }, employeeId: { in: ctx.members.map((m) => m.employeeId) } },
        select: { runId: true, employeeId: true, number: true },
      }),
      payrollPrisma.payrollRunEmployee.findMany({
        where: { orgId, runId: { in: siblings.filter((s) => s.kind === 'OFF_CYCLE').map((s) => s.id) }, pays: 'EXTRA' },
        select: { runId: true, employeeId: true },
      }),
    ]);
    const extraThere = new Set(otherExtras.map((m) => `${m.runId}:${m.employeeId}`));
    for (const slip of otherSlips) {
      if (ctx.extraOnly.has(slip.employeeId) || extraThere.has(`${slip.runId}:${slip.employeeId}`)) continue;
      add({
        severity: 'ERROR',
        code: 'ALREADY_PAID_THIS_PERIOD',
        employeeId: slip.employeeId,
        message: `Already has a payslip for ${ctx.period.name} (${slip.number}).`,
      });
    }
  }

  /* People here for an extra whose salary this month is on a payroll still open: by person, that payroll's number. */
  const openSalary = new Map<string, string>();
  if (ctx.extraOnly.size) {
    const open = await payrollPrisma.payrollRun.findMany({
      where: { orgId, periodId: ctx.run.periodId, id: { not: runId }, switchTest: false, status: { notIn: [...PT_COUNTED_RUNS, 'CANCELLED'] } },
      select: { id: true, number: true },
    });
    if (open.length) {
      const there = await payrollPrisma.payrollRunEmployee.findMany({
        where: { orgId, runId: { in: open.map((r) => r.id) }, employeeId: { in: [...ctx.extraOnly] }, inclusion: 'INCLUDED', pays: 'SALARY' },
        select: { runId: true, employeeId: true },
      });
      for (const m of there) openSalary.set(m.employeeId, open.find((r) => r.id === m.runId)?.number || 'another payroll');
    }
  }

  /* The statutory rules the trial calculations used, for the check-before-use warning. */
  const rulesUsed = new Set<string>();
  const openingChecked = tdsInForce(ctx);
  for (const member of ctx.members) {
    const employee = ctx.employees.get(member.employeeId);
    if (!employee) {
      add({ severity: 'ERROR', code: 'NO_EMPLOYEE', employeeId: member.employeeId, message: 'This person no longer exists.' });
      continue;
    }
    const who = employee.name;
    const profile = ctx.profiles.get(employee.id);

    /*
     * Earlier months of the year paid before CLOR (#2). Without them the tax
     * for the rest of the year is worked out on part of a year's pay, so too
     * little comes off every month and the year ends short. Per person
     * (openingNeededFor): employed before this period, no CLOR payslip
     * earlier in the year, nothing entered.
     */
    const openingNeed = openingChecked
      ? openingNeededFor(
          ctx.period,
          { dateOfJoining: employee.dateOfJoining, earlierSlips: ctx.taxSoFar.get(employee.id)?.slips || 0, hasOpening: ctx.openingYtd.has(employee.id) },
          { taxYear: ctx.taxYear, firstPayrollYear: ctx.firstPayrollYear }
        )
      : false;
    if (openingNeed === 'ERROR') {
      add({
        severity: 'ERROR',
        code: 'NO_OPENING_YTD',
        employeeId: employee.id,
        message: `${who} was employed here before ${monthWords(ctx.period.startDate)} but has no earlier payslip in CLOR this year, and income tax for the rest of the year needs what this company paid them from April (or from joining) and the tax taken from it. Enter it in Payroll › Tax declarations › Earlier this year, even if it was nil; or, if ${ctx.taxYear} is the company's first year of paying salaries, say so there.`,
      });
    } else if (openingNeed === 'WARNING') {
      add({
        severity: 'WARNING',
        code: 'NO_OPENING_YTD',
        employeeId: employee.id,
        message: `${who} joined on ${String(employee.dateOfJoining).slice(0, 10)}, just before this period, and has no earlier payslip in CLOR this year. If anything was paid to them before this payroll, enter it in Payroll › Tax declarations › Earlier this year so the year's tax is right.`,
      });
    }

    /*
     * Being in the staff directory is not being in payroll.
     *
     * A payroll profile is where somebody's bank account, PAN and UAN live,
     * and which statutory schemes apply to them. Without one there is nowhere
     * to pay the money, no number to deduct tax against, and nothing to file.
     *
     * The rule was described in the eligibility filter above — "they are
     * eligible and will fail validation with a reason" — and the reason was
     * never written. So a run happily paid people with no profile while
     * payroll's own setup screen, which counts profiles, said nobody was in
     * payroll. Seven payslips and a screen saying there was no one: both
     * correct, because they were counting different things.
     */
    if (!profile) {
      add({
        severity: 'ERROR',
        code: 'NO_PAYROLL_PROFILE',
        employeeId: employee.id,
        message: `${who} is on the staff list but not in payroll: no bank account, PAN or statutory details. Add their payroll details, or take them out of this run.`,
      });
      continue;
    }

    if (profile.payrollStatus !== 'IN_PAYROLL') {
      /* Held after they were included: somebody put them on hold between the
         run being started and being checked. */
      add({
        severity: 'ERROR',
        code: 'NOT_IN_PAYROLL',
        employeeId: employee.id,
        message: `${who} is ${String(profile.payrollStatus || 'not in payroll').toLowerCase().replace(/_/g, ' ')}, so this payroll cannot pay them.`,
      });
      continue;
    }

    const assignment = assignmentOn(ctx, employee.id, ctx.period.endDate) || assignmentOn(ctx, employee.id, ctx.period.startDate);

    if (!assignment) {
      add({
        severity: 'ERROR',
        code: 'NO_ASSIGNMENT',
        employeeId: employee.id,
        message: `${who} has no salary covering ${ctx.period.name}.`,
      });
      continue;
    }

    const structure = ctx.structures.get(assignment.structureId);
    if (!structure) {
      add({ severity: 'ERROR', code: 'NO_STRUCTURE', employeeId: employee.id, message: `${who}'s salary structure no longer exists.` });
      continue;
    }
    /*
     * Weekly and fortnightly structures, with a statutory scheme on (audit, 17
     * Nov 2026). Every statutory rule here is a monthly one: the PF ceiling
     * and the ESI limit are a month's, professional tax slabs are a month's
     * gross, and income tax is the year's tax over the months left. On a
     * week's pay the ceiling applied four times over, somebody on ₹80,000 a
     * month read as under the ESI limit, and a year's tax of ₹1,20,000 came
     * off at ₹10,000 a week. Refused until those rules are built by the
     * week; with no scheme on, a weekly structure is only wages and is fine.
     */
    if ((structure.frequency || 'MONTHLY') !== 'MONTHLY' && ctx.statutoryRules.size) {
      add({
        severity: 'ERROR',
        code: 'FREQUENCY_NOT_MONTHLY',
        employeeId: employee.id,
        message: `${who} is on ${structure.name}, which pays ${structure.frequency === 'WEEKLY' ? 'every week' : 'every two weeks'}. PF, ESI, professional tax and income tax are worked out by the month here, so they would come out wrong on it. Put ${who} on a monthly structure to run this payroll.`,
      });
      continue;
    }
    if (structure.effectiveFrom > ctx.period.endDate) {
      add({
        severity: 'ERROR',
        code: 'STRUCTURE_NOT_EFFECTIVE',
        employeeId: employee.id,
        message: `${who} is on ${structure.name}, which only takes effect on ${structure.effectiveFrom}.`,
      });
    }
    if (Number(assignment.annualCtc) <= 0) {
      add({ severity: 'ERROR', code: 'NO_CTC', employeeId: employee.id, message: `${who} has no salary figure.` });
    }
    /* A salary that changed inside the period: said, so the figure on the payslip is not a surprise. */
    const { assignment: periodPay, across } = paidOn(ctx, employee, assignment);
    if (across.mixed) {
      add({
        severity: 'WARNING',
        code: 'STRUCTURE_CHANGED_IN_PERIOD',
        employeeId: employee.id,
        message: `${who} moved to ${structure.name} on ${across.parts[across.parts.length - 1].from}, inside ${ctx.period.name}. They are paid on it for the whole period; pay or take back the difference for the earlier days as an adjustment.`,
      });
    } else if (across.annualCtc != null) {
      add({
        severity: 'INFO',
        code: 'SALARY_CHANGED_IN_PERIOD',
        employeeId: employee.id,
        message: `${who}'s salary changed on ${across.parts[across.parts.length - 1].from}, inside ${ctx.period.name}. Each day is paid at the salary in force that day: ${across.parts.map((x) => `${x.days} ${x.days === 1 ? 'day' : 'days'} from ${x.from}`).join(', ')}.`,
      });
    }

    /*
     * Opening figures that look like a previous employer's (review of #146, 5):
     * somebody who joined after 1 April, with a Form 12B on their declaration,
     * whose "earlier this year" taxable pay is more than this company could
     * have paid them between joining and this period. Counted twice, the
     * previous employer's pay is taxed twice.
     */
    const opening = ctx.openingYtd.get(employee.id);
    const fyStart = financialYearStart(ctx.period.endDate);
    const joined = employee.dateOfJoining ? String(employee.dateOfJoining).slice(0, 10) : '';
    if (opening && joined > fyStart && previousEmployerOf(ctx.taxDeclarations.get(employee.id) || null) && Number(assignment.annualCtc) > 0) {
      const index = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
      const monthsHere = Math.max(0, index(ctx.period.startDate) - index(joined));
      const possible = round2((Number(assignment.annualCtc) / 12) * monthsHere);
      if (opening.taxablePay > possible + 1) {
        add({
          severity: 'WARNING',
          code: 'OPENING_LOOKS_LIKE_PREVIOUS_EMPLOYER',
          employeeId: employee.id,
          message: `${who}'s pay earlier this year here (₹${opening.taxablePay.toLocaleString('en-IN')} taxable) is more than this company could have paid between joining on ${joined} and now (about ₹${possible.toLocaleString('en-IN')}). A previous employer's pay goes in Form 12B only; entered in both, it is taxed twice.`,
        });
      }
    }

    const input = inputFor(ctx, employee.id);
    const extraOnly = ctx.extraOnly.has(employee.id);
    if (extraOnly && !(ctx.adjustmentsByEmployee.get(employee.id) || []).length) {
      add({ severity: 'ERROR', code: 'NO_EXTRA_PAY', employeeId: employee.id, message: `${who} is in this extra pay run for an extra, but nothing has been entered to pay them.` });
    }
    if (extraOnly && openSalary.has(employee.id)) {
      add({
        severity: 'ERROR',
        code: 'SALARY_RUN_OPEN',
        employeeId: employee.id,
        message: `${who}'s salary for ${ctx.period.name} is on payroll ${openSalary.get(employee.id)}, not yet approved. Approve it first: PF, ESI, professional tax and income tax on the extra are worked out on top of it.`,
      });
    }
    if (!extraOnly && input.payableDays <= 0) {
      add({
        severity: 'WARNING',
        code: 'ZERO_PAYABLE_DAYS',
        employeeId: employee.id,
        message: `${who} has no payable days, so this payslip would be nil.`,
      });
    }
    if (invalidDayInputs.has(employee.id)) continue;
    /* The engine is the authority on whether the numbers work, so it is asked
       rather than guessed at — a circular structure or a negative net is found
       here, before anybody presses Calculate. */
    const { components: engine, skipped } = engineComponentsFor(
      ctx,
      assignment.structureId,
      factsFor(ctx, employee.id, ctx.period.endDate)
    );

    /*
     * A component the rules kept off this payslip, said out loud.
     *
     * Silence here is the failure mode of every rule engine: an allowance
     * stops arriving, the payslip simply does not mention it, and the first
     * anybody knows is the employee asking. A notice at validation time is
     * where that question gets answered before the run.
     */
    for (const s of skipped) {
      add({
        severity: 'INFO',
        code: 'COMPONENT_SKIPPED',
        employeeId: employee.id,
        message: `${who}: ${s.name} does not apply — ${s.reason}.`,
      });
    }

    if (!engine.length) {
      add({
        severity: 'ERROR',
        code: 'EMPTY_STRUCTURE',
        employeeId: employee.id,
        message: `${who} is on ${structure.name}, which has no components.`,
      });
    } else {
      const periodsPerYear = PERIODS_PER_YEAR[structure.frequency] ?? 12;
      const adjustments = ctx.adjustmentsByEmployee.get(employee.id) || [];
      const taxable = oneOffTaxableOf(ctx, adjustments);
      const wages = oneOffWagesOf(ctx, adjustments);
      const { result: trial, statutory: trialStatutory } = calculateWithStatutory(
        ctx,
        engine,
        input,
        periodPay,
        profile,
        periodsPerYear,
        taxable,
        wages
      );
      if (!extraOnly && (input.overtimeHours > 0 || input.overtimeHoursAtRate > 0 || input.overtimeAmount > 0)) {
        const payableEarnings = new Set(engine.filter((c) => c.type === 'EARNING' && c.includeInNetPay).map((c) => c.componentId));
        const noOvertime = { ...input, overtimeHours: 0, overtimeHoursAtRate: 0, overtimeAmount: 0 };
        const baseline = calculateWithStatutory(ctx, engine, noOvertime, periodPay, profile, periodsPerYear, taxable, wages).result;
        const baselineAmounts = new Map(baseline.lines.map((line) => [line.componentId, line.amount]));
        if (!trial.lines.some((line) => payableEarnings.has(line.componentId) && line.amount > (baselineAmounts.get(line.componentId) || 0))) {
          add({ severity: 'WARNING', code: 'OVERTIME_NOT_PAID', employeeId: employee.id, message: `${who}'s overtime adds no earnings. Check that the salary structure has an eligible earning that pays the saved overtime amount or uses OVERTIME_HOURS or OVERTIME_HOURS_AT_RATE.` });
        }
      }
      for (const id of stateRulesThatCount(trialStatutory)) rulesUsed.add(id);
      for (const e of trial.errors) {
        add({ severity: 'ERROR', code: e.code, employeeId: employee.id, message: `${who}: ${e.message}` });
      }
      for (const w of trial.warnings) {
        add({ severity: 'WARNING', code: w.code, employeeId: employee.id, message: `${who}: ${w.message}` });
      }
      /*
       * Minimum wage (round 66): a full month's wages at this salary, against
       * the rate for the person's state, zone and skill level on the last day
       * of the period. A full month, so unpaid leave is not read as underpay.
       */
      if (minimumWages.length && canonicalState(profile.professionalTaxState)) {
        const month = calculateStructure(engine, {
          annualCtc: Number(periodPay.annualCtc),
          periodsPerYear: PERIODS_PER_YEAR[structure.frequency] ?? 12,
          workingDays: input.workingDays,
          payableDays: input.workingDays,
          lwpDays: 0,
          variableAmounts: { VARIABLE_PAY: 0, OVERTIME: 0, OVERTIME_HOURS: 0, OVERTIME_HOURS_AT_RATE: 0 },
          assignmentAmounts: ctx.assignmentAmounts?.get(assignment.id),
        });
        const mw = minimumWageCheck({
          rows: minimumWages,
          state: profile.professionalTaxState,
          zone: profile.minimumWageZone,
          skill: profile.skillLevel,
          onDate: ctx.period.endDate,
          wages: month.gratuityWage,
          gross: month.grossEarnings,
        });
        if (mw?.below) {
          add({ severity: 'WARNING', code: 'BELOW_MINIMUM_WAGE', employeeId: employee.id, message: `${who}: ${mw.message}. Raise their salary, or check their skill level and state on their payroll details.` });
        }
      }
    }

    /* Professional tax and LWF follow the state on the payroll profile; without one, neither is deducted. */
    const ptOn = ctx.statutoryRules.has('PT') && profile.ptApplicable;
    if ((ptOn || ctx.statutoryRules.has('LWF')) && !canonicalState(profile.professionalTaxState)) {
      add({
        severity: 'WARNING',
        code: 'NO_PT_STATE',
        employeeId: employee.id,
        message: `${who} has no state on their payroll details, so no ${ptOn ? 'professional tax or ' : ''}Labour Welfare Fund is deducted. Add the state they work in.`,
      });
    } else if (ptOn && !employee.gender) {
      /* A state with women's bands needs to know; elsewhere gender changes nothing. */
      const row = ruleInForce(ctx.statutoryRules.get('PT') || [], ctx.period.startDate, profile.professionalTaxState);
      const slabs = row ? parseConfig(row.configJson).slabs : null;
      if (Array.isArray(slabs) && slabs.some((s: any) => s.gender === 'FEMALE')) {
        add({
          severity: 'INFO',
          code: 'PT_NO_GENDER',
          employeeId: employee.id,
          message: `${who} has no gender on their People record, so ${stateLabel(String(row!.jurisdiction))} professional tax uses the bands for men. That state has lower bands for women: add their gender if that applies.`,
        });
      }
    }
    /*
     * A state that has a rule, just not one for this month: re-running a month
     * before CLOR's earliest figures (Odisha before April 2026, Madhya
     * Pradesh LWF before 30 January 2026) would deduct nothing without saying.
     */
    const state = canonicalState(profile.professionalTaxState);
    for (const scheme of state ? (['PT', 'LWF'] as const) : []) {
      if (scheme === 'PT' ? !ptOn : !ctx.statutoryRules.has('LWF')) continue;
      const rows = (ctx.statutoryRules.get(scheme) || []).filter((r: any) => canonicalState(r.jurisdiction) === state);
      if (!rows.length || ruleInForce(rows, ctx.period.startDate, state)) continue;
      const first = rows.reduce((a: any, b: any) => (a.effectiveFrom <= b.effectiveFrom ? a : b));
      add({
        severity: 'WARNING',
        code: 'NO_RULE_FOR_MONTH',
        employeeId: employee.id,
        message: `${who}: there is no ${stateLabel(state)} ${scheme === 'PT' ? 'professional tax' : 'Labour Welfare Fund'} rate for ${ctx.period.name}; the first one starts on ${first.effectiveFrom}, so nothing is deducted. Add the rate that applied then in Payroll › Compliance.`,
      });
    }

    /* Not blocking: payroll can be calculated and reviewed without them, and
       only paying needs them. Saying so now saves a scramble on payment day. */
    if (!profile?.bankAccountNumber) {
      add({ severity: 'WARNING', code: 'NO_BANK_ACCOUNT', employeeId: employee.id, message: `${who} has no bank account on file.` });
    }
    /* Changed accounts are where diverted pay goes: worth a second look before paying. */
    const changed = bankChanges.get(employee.id);
    if (changed) {
      add({
        severity: 'WARNING',
        code: 'BANK_CHANGED_RECENTLY',
        employeeId: employee.id,
        message: `${who}'s bank account was changed on ${dateWords(changed)}. Confirm it with them before paying.`,
      });
    }
    if (pendingBank.has(employee.id)) {
      add({ severity: 'INFO', code: 'BANK_CHANGE_PENDING', employeeId: employee.id, message: `${who} has a bank change waiting for approval; pay goes to the account on file until then.` });
    }
    /* Not blocking — tax is still withheld — but at 20% (section 206AA), which is money out of their pay. */
    if (!hasValidPan(profile?.pan)) {
      add({
        severity: 'WARNING',
        code: 'NO_PAN',
        employeeId: employee.id,
        message: `${who} has ${profile?.pan ? 'a PAN that is not in the PAN format' : 'no PAN on file'}, so income tax is withheld at 20% (section 206AA) once their income is above the taxable limit. Add their PAN before this run is approved.`,
      });
    }
    if (input.derived && !extraOnly) {
      add({
        severity: 'INFO',
        code: 'DAYS_DERIVED',
        employeeId: employee.id,
        message: `${who}'s days were worked out from the period and their dates; nobody has entered them.`,
      });
    }
  }

  /*
   * A state rule CLOR could not confirm from an official notice, used by this
   * run and not yet checked by anybody. Not blocking — the figures are CLOR's
   * best reading — but said once per rule, by state, until HR confirms or
   * corrects it on the Compliance screen.
   */
  const unchecked = [...ctx.statutoryRules.entries()].flatMap(([scheme, rows]) =>
    rows.filter((row: any) => rulesUsed.has(row.id) && ruleNeedsCheck(row)).map((row: any) => ({ ruleId: row.id, scheme, state: stateLabel(String(row.jurisdiction || '')) }))
  );
  if (unchecked.length) {
    /* The same words as the run's "Not ready to approve" notice. */
    add({
      severity: 'WARNING',
      code: 'RULE_NEEDS_CHECK',
      message: `Not ready to approve. This payroll uses figures CLOR could not confirm from an official notice: ${checksSentence(unchecked)}. Check each against the state’s notice, then confirm it, or correct it and calculate again.`,
      ruleId: unchecked[0].ruleId,
    });
  }

  return { issues, byEmployee };
}

/** A deduction that gives way to the share of wages the law allows: a loan instalment, or an advance recovery. */
type Deferrable = {
  key: string;
  kind: 'INSTALLMENT' | 'ADJUSTMENT';
  id: string;
  due: number;
  componentId: string;
  name: string;
  code: string;
  /** Sort key: the period it was carried from, oldest first; this period's own last. */
  order: string;
  component: any;
  recovery?: DueRecovery;
  adjustment?: any;
};
type Carry = { employeeId: string; kind: 'INSTALLMENT' | 'ADJUSTMENT'; id: string; take: number; rest: number; recovery?: DueRecovery; adjustment?: any };

/** Advance recoveries from People (payrollBridge.ts `advance-recover:`), and anything already carried: these give way to the limit. */
export const isDeferrableAdjustment = (a: { id: string; carriedByRunId?: string | null }) => String(a.id).startsWith('advance-recover:') || Boolean(a.carriedByRunId);

export class CarryTakenError extends Error {
  status = 409;
  code = 'CARRY_TAKEN';
}

/**
 * What a run carried on is undone when its payslips go (recalculated or
 * cancelled): the rest goes back on the deduction it came from, and the
 * carried row is removed. Refused when a later run has already taken it, as
 * that run's payslip stands on it.
 */
export async function carriesTakenElsewhere(orgId: string, runId: string) {
  const [inst, adj] = await Promise.all([
    payrollPrisma.payrollLoanInstallment.count({ where: { orgId, carriedByRunId: runId, status: { not: 'PENDING' } } }),
    payrollPrisma.payrollAdjustment.count({ where: { orgId, carriedByRunId: runId, status: { notIn: ['APPROVED', 'DRAFT'] } } }),
  ]);
  return inst + adj;
}

export async function undoCarries(tx: Prisma.TransactionClient, orgId: string, runId: string) {
  const inst = await tx.payrollLoanInstallment.findMany({ where: { orgId, carriedByRunId: runId } });
  const taken = () => new CarryTakenError('A later payroll or a full and final has already taken a deduction this one carried forward. Cancel or recalculate that first.');
  for (const c of inst) {
    /* Removed only while nothing has taken it: checked and removed in one statement, so a settlement paid a moment ago is seen. */
    const gone = await tx.payrollLoanInstallment.deleteMany({ where: { id: c.id, status: 'PENDING' } });
    if (!gone.count) throw taken();
    if (c.carriedFromId) {
      const from = await tx.payrollLoanInstallment.findFirst({ where: { orgId, id: c.carriedFromId } });
      if (from) {
        await tx.payrollLoanInstallment.update({
          where: { id: from.id },
          data: {
            dueAmount: round2(Number(from.dueAmount) + Number(c.dueAmount)),
            principalAmount: round2(Number(from.principalAmount) + Number(c.principalAmount)),
            interestAmount: round2(Number(from.interestAmount) + Number(c.interestAmount)),
          },
        });
      }
    }
  }
  const adj = await tx.payrollAdjustment.findMany({ where: { orgId, carriedByRunId: runId } });
  for (const c of adj) {
    const gone = await tx.payrollAdjustment.deleteMany({ where: { id: c.id, status: { in: ['APPROVED', 'DRAFT'] } } });
    if (!gone.count) throw taken();
    if (c.carriedFromId) {
      const from = await tx.payrollAdjustment.findFirst({ where: { orgId, id: c.carriedFromId } });
      if (from) await tx.payrollAdjustment.update({ where: { id: from.id }, data: { amount: round2(Number(from.amount) + Number(c.amount)) } });
    }
  }
  return { installments: inst.length, adjustments: adj.length, loanIds: [...new Set(inst.map((i) => i.loanId))] };
}

/**
 * Cancelling a run inside the caller's transaction: what its payslips took
 * goes back to being owed (carried deductions back on what they came from,
 * instalments to pending, one-off adjustments to approved), its payslips go,
 * and it is cancelled from the status the caller checked. Refused while it is
 * being calculated (RunBusyError) or when a later run took what it carried
 * (CarryTakenError). Returns false when its status moved meanwhile.
 */
export async function cancelRunInTx(tx: Prisma.TransactionClient, orgId: string, runId: string, fromStatus: string): Promise<boolean> {
  const free = await tx.payrollRun.updateMany({ where: { orgId, id: runId, ...leaseFree() }, data: { calcLeaseToken: null, calcLeaseUntil: null } });
  if (!free.count) throw new RunBusyError('This payroll is being calculated right now. Try again in a minute.');
  const slips = await tx.salarySlip.findMany({ where: { orgId, runId }, select: { id: true } });
  const ids = slips.map((s) => s.id);
  const undone = await undoCarries(tx, orgId, runId);
  const instalments = ids.length ? await tx.payrollLoanInstallment.findMany({ where: { orgId, slipId: { in: ids } }, select: { loanId: true } }) : [];
  if (ids.length) await tx.payrollLoanInstallment.updateMany({ where: { orgId, slipId: { in: ids }, status: 'RECOVERED' }, data: { status: 'PENDING', slipId: null, recoveredAt: null } });
  /* An extra pay run's own amounts go with it: entered for this run only, nobody else's to pay. */
  await tx.payrollAdjustment.updateMany({ where: { orgId, id: { startsWith: extraItemPrefix(runId) } }, data: { status: 'CANCELLED', consumedByRunId: null } });
  await tx.payrollAdjustment.updateMany({ where: { orgId, consumedByRunId: runId, status: 'CONSUMED' }, data: { status: 'APPROVED', consumedByRunId: null } });
  await rederiveLoans(tx, orgId, [...undone.loanIds, ...instalments.map((i) => i.loanId)]);
  if (ids.length) {
    await tx.payrollCalculationTrace.deleteMany({ where: { slipId: { in: ids } } });
    await tx.salarySlipLine.deleteMany({ where: { slipId: { in: ids } } });
    await tx.salarySlip.deleteMany({ where: { id: { in: ids } } });
  }
  /* Only from the status that was checked (compare-and-set). */
  const moved = await tx.payrollRun.updateMany({ where: { orgId, id: runId, status: fromStatus }, data: { status: 'CANCELLED', deductionCap: Prisma.DbNull } });
  return moved.count === 1;
}

/**
 * What changed since a run was calculated, in words, or null (QA of #82, F4):
 * an adjustment for somebody in it, the days or inputs, a salary, a payroll
 * profile, who is in it, or the payroll settings. The calculation stamps
 * calculatedAt after its own writes, so anything newer was changed by somebody.
 * Sending for review or approving waits until it is calculated again.
 */
export async function runStale(orgId: string, run: { id: string; periodId: string; status: string; calculatedAt: Date | null }): Promise<string | null> {
  if (!run.calculatedAt || !['CALCULATED', 'REVIEW'].includes(run.status)) return null;
  const at = run.calculatedAt;
  const [members, slips] = await Promise.all([
    payrollPrisma.payrollRunEmployee.findMany({ where: { orgId, runId: run.id, inclusion: 'INCLUDED' }, select: { employeeId: true } }),
    payrollPrisma.salarySlip.findMany({ where: { orgId, runId: run.id }, select: { employeeId: true } }),
  ]);
  const ids = members.map((m) => m.employeeId);
  /* Somebody put in or taken out since: the payslips are not for the people in it. */
  const slipFor = new Set(slips.map((x) => x.employeeId));
  const peopleChanged = ids.length !== slipFor.size || ids.some((id) => !slipFor.has(id));
  const structureIds = (await payrollPrisma.salaryAssignment.findMany({ where: { orgId, employeeId: { in: ids }, status: { not: 'CANCELLED' } }, select: { structureId: true } })).map((a) => a.structureId);
  const componentIds = (await payrollPrisma.salaryStructureComponent.findMany({ where: { structureId: { in: structureIds } }, select: { componentId: true } })).map((x) => x.componentId);
  const since = { updatedAt: { gt: at } };
  const [adjustments, inputs, assignments, profiles, settings, loans, instalments, declarations, statutory, structures] = await Promise.all([
    /* A draft is not taken by a calculation, so changing one changes nothing here. */
    payrollPrisma.payrollAdjustment.count({ where: { orgId, employeeId: { in: ids }, status: { not: 'DRAFT' }, ...since, OR: [{ periodId: run.periodId }, { carriedByRunId: { not: null } }] } }),
    payrollPrisma.payrollInput.count({ where: { orgId, runId: run.id, ...since } }),
    payrollPrisma.salaryAssignment.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
    payrollPrisma.employeePayrollProfile.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
    payrollPrisma.payrollSetting.count({ where: { orgId, ...since } }),
    payrollPrisma.payrollLoan.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
    payrollPrisma.payrollLoanInstallment.count({ where: { orgId, loan: { employeeId: { in: ids } }, ...since } }),
    /* A declaration, or pay from before CLOR this year (opening figures, #2): both move the tax. */
    Promise.all([
      payrollPrisma.taxDeclaration.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
      payrollPrisma.payrollOpeningYtd.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
    ]).then((n) => n[0] + n[1]),
    Promise.all([
      payrollPrisma.statutoryScheme.count({ where: { orgId, ...since } }),
      payrollPrisma.statutoryRule.count({ where: { orgId, ...since } }),
      payrollPrisma.employeeStatutoryConfig.count({ where: { orgId, employeeId: { in: ids }, ...since } }),
    ]).then((n) => n.reduce((t, x) => t + x, 0)),
    Promise.all([
      payrollPrisma.salaryStructure.count({ where: { orgId, id: { in: structureIds }, ...since } }),
      payrollPrisma.salaryStructureComponent.count({ where: { structureId: { in: structureIds }, ...since } }),
      payrollPrisma.salaryComponent.count({ where: { orgId, id: { in: componentIds }, ...since } }),
    ]).then((n) => n.reduce((t, x) => t + x, 0)),
  ]);
  const what = [
    adjustments ? 'adjustments' : '',
    inputs ? 'days or inputs' : '',
    peopleChanged ? 'who is in it' : '',
    assignments ? 'salaries' : '',
    profiles ? 'payroll details' : '',
    settings ? 'payroll settings' : '',
    loans || instalments ? 'loans' : '',
    declarations ? 'tax declarations' : '',
    statutory ? 'PF, ESI, tax or PT rules' : '',
    structures ? 'salary structure or components' : '',
  ].filter(Boolean);
  return what.length ? `Changed since it was calculated: ${what.join(', ')}. Calculate again before sending it on.` : null;
}

/** Each loan's outstanding is its schedule's, re-derived rather than decremented. */
export async function rederiveLoans(tx: Prisma.TransactionClient, orgId: string, loanIds: string[]) {
  for (const loanId of [...new Set(loanIds)]) {
    const installments = await tx.payrollLoanInstallment.findMany({ where: { orgId, loanId } });
    const left = installments.filter((i) => i.status === 'PENDING');
    const outstanding = round2(left.reduce((t, i) => t + Number(i.dueAmount), 0));
    const loan = await tx.payrollLoan.findFirst({ where: { orgId, id: loanId }, select: { status: true } });
    if (!loan || !['ACTIVE', 'COMPLETED'].includes(loan.status)) continue;
    await tx.payrollLoan.update({ where: { id: loanId }, data: { outstandingBalance: outstanding, status: left.length ? 'ACTIVE' : 'COMPLETED' } });
  }
}

export type CalculatedSlip = {
  employeeId: string;
  grossEarnings: number;
  totalDeductions: number;
  employerContributions: number;
  netPay: number;
  employerCost: number;
  previousNetPay: number | null;
  variancePercent: number | null;
};

/**
 * Work out every payslip in the run and store them, with their reasoning.
 *
 * Replaces whatever the run held before — recalculating is an ordinary thing to
 * do while a run is still open, and a half-replaced set of payslips is worse
 * than either version.
 */
export class RunBusyError extends Error {
  status = 409;
  code = 'RUN_BUSY';
}

/** What a calculation read was taken by something else before it wrote (a full and final paid meanwhile): worked out again. */
export class RunSourcesMovedError extends Error {
  status = 409;
  code = 'RUN_SOURCES_MOVED';
}

/** Changed while it was being worked out (cancelled, approved): the calculation is not written. */
export class RunNotEditableError extends Error {
  status = 409;
  code = 'RUN_NOT_EDITABLE';
}

/** The statuses a calculation may write over (payrollRuns.ts EDITABLE). */
const CALCULABLE = ['DRAFT', 'CALCULATED', 'REVIEW'];

/** Long enough for the largest calculation; a lease left by a crashed instance frees itself after this. */
export const CALC_LEASE_MS = 10 * 60_000;

/** A run nobody is calculating, or whose calculation has gone quiet past its lease. */
export const leaseFree = () => ({ OR: [{ calcLeaseToken: null }, { calcLeaseUntil: { lt: new Date() } }] });

/**
 * One calculation of a run at a time: two at once read the same carried rows
 * and wrote over each other's payslips (intermittent failures in review).
 *
 * The lock is a lease on the run's own row, taken and let go with one
 * statement each, so it holds no database connection while the calculation
 * runs. (It used to be an advisory lock inside a transaction kept open for the
 * whole calculation; production's payroll pool is one connection, so the
 * calculation waited on itself and timed out. Re-review of PR #82.) A second
 * click waits for the first, then works it out again. The write checks the
 * lease is still this calculation's, so one that outlived its lease writes
 * nothing.
 *
 * Something the calculation read and a full and final settled meanwhile
 * stops the write (RunSourcesMovedError); the calculation is then worked out
 * again from what is left, so nothing is taken twice.
 */
/**
 * sideEffects false (always so for the move-to-CLOR test run): the payslips
 * are worked out and written, but no loan instalment is marked recovered, no
 * deduction is carried and no adjustment is marked spent. What the run read
 * stays exactly as it was, for the real payroll to take.
 */
export type CalculateOptions = { sideEffects?: boolean };

export async function calculateRun(orgId: string, runId: string, userId: string, opts: CalculateOptions = {}): Promise<{ slips: CalculatedSlip[]; issues: RunIssue[] }> {
  const token = `${process.pid}:${randomUUID()}`;
  const started = Date.now();
  for (;;) {
    const got = await payrollPrisma.payrollRun.updateMany({
      where: { orgId, id: runId, ...leaseFree() },
      data: { calcLeaseToken: token, calcLeaseUntil: new Date(Date.now() + CALC_LEASE_MS) },
    });
    if (got.count) break;
    if (!(await payrollPrisma.payrollRun.count({ where: { orgId, id: runId } }))) throw new Error('No such payroll run.');
    if (Date.now() - started > 180_000) throw new RunBusyError('This payroll is being calculated by somebody else. Try again in a minute.');
    await new Promise((r) => setTimeout(r, 200 + Math.floor(Math.random() * 200)));
  }
  try {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await calculateRunLocked(orgId, runId, userId, token, opts);
      } catch (e) {
        if (!(e instanceof RunSourcesMovedError) || attempt >= 3) throw e;
      }
    }
  } finally {
    await payrollPrisma.payrollRun.updateMany({ where: { orgId, id: runId, calcLeaseToken: token }, data: { calcLeaseToken: null, calcLeaseUntil: null } });
  }
}

async function calculateRunLocked(orgId: string, runId: string, userId: string, token: string, opts: CalculateOptions): Promise<{ slips: CalculatedSlip[]; issues: RunIssue[] }> {
  const { issues } = await validateRun(orgId, runId);
  const unpaidOvertime = new Set(issues.filter((issue) => issue.code === 'OVERTIME_NOT_PAID').map((issue) => issue.employeeId));
  const blocking = issues.filter((i) => i.severity === 'ERROR');
  if (blocking.length) {
    return { slips: [], issues };
  }

  /* A later run already took what this one carried: its payslip stands on this one's. */
  if (await carriesTakenElsewhere(orgId, runId)) {
    throw new CarryTakenError('A later payroll has already taken a deduction this one carried forward. Cancel or recalculate that payroll first.');
  }

  const ctx = await loadRunContext(orgId, runId);
  /* Payslips only: nothing it read is marked taken (CalculateOptions). */
  const quiet = opts.sideEffects === false || Boolean(ctx.run.switchTest);
  const periodsPerYear = (structureId: string) =>
    PERIODS_PER_YEAR[ctx.structures.get(structureId)?.frequency || 'MONTHLY'] ?? 12;

  /* What each person took home last time, for variance. One query. */
  const previousSlips = await payrollPrisma.salarySlip.findMany({
    where: {
      orgId,
      employeeId: { in: ctx.members.map((m) => m.employeeId) },
      periodId: { not: ctx.run.periodId },
      status: { in: ['CALCULATED', 'APPROVED', 'LOCKED', 'PAID'] },
    },
    orderBy: { payrollDate: 'desc' },
    select: { employeeId: true, netPay: true, payrollDate: true },
  });
  const previousByEmployee = new Map<string, number>();
  for (const s of previousSlips) if (!previousByEmployee.has(s.employeeId)) previousByEmployee.set(s.employeeId, Number(s.netPay));

  const results: CalculatedSlip[] = [];
  const writes: { slip: any; lines: any[]; traces: any[] }[] = [];
  /* Which one-off adjustments this calculation actually used, so each can be
     marked spent and traced back to the payroll that spent it. */
  const consumedAdjustmentIds: string[] = [];
  /* Loan instalments this calculation took in full, marked once the payslips
     are written rather than while they are being worked out — the instalment
     records the payslip that recovered it, so it needs the slip to exist. */
  const recoveredInstallments: { employeeId: string; installmentId: string; take: number; due: number; recovery: DueRecovery }[] = [];
  /* What a payslip could not take, carried to the next run (deductionCap.ts). */
  const carries: Carry[] = [];
  /* Payslips that held deductions back, for the run's sentence. */
  const capped: { employeeId: string; carried: number }[] = [];
  /* People whose entered deductions pass the share of wages on their own. */
  const overLimit: { employeeId: string; name: string; counted: number; limit: number; percent: number }[] = [];
  /* Every loan this run touched, whether it recovered from it or not — a loan
     whose instalment was skipped still needs its outstanding re-derived. */
  const loanIdsTouched: string[] = [];

  for (const member of ctx.members) {
    const employee = ctx.employees.get(member.employeeId)!;
    const profile = ctx.profiles.get(employee.id) || null;
    const assignment = assignmentOn(ctx, employee.id, ctx.period.endDate) || assignmentOn(ctx, employee.id, ctx.period.startDate)!;
    const structure = ctx.structures.get(assignment.structureId)!;
    const input = inputFor(ctx, employee.id);
    const adjustments = ctx.adjustmentsByEmployee.get(employee.id) || [];
    /* The salary changed inside the period: each day at the salary in force that day (salaryAcross). */
    const { assignment: periodPay, across } = paidOn(ctx, employee, assignment);

    const { components: engine } = engineComponentsFor(
      ctx,
      assignment.structureId,
      factsFor(ctx, employee.id, ctx.period.endDate)
    );
    /* Here for an extra only (an extra pay run): the difference the extra makes to the month (offCycleExtra). */
    const extraOnly = ctx.extraOnly.has(employee.id);
    const { result, statutory } = extraOnly
      ? offCycleExtra(ctx, engine, input, periodPay, profile, periodsPerYear(assignment.structureId), adjustments)
      : calculateWithStatutory(
          ctx,
          engine,
          input,
          periodPay,
          profile,
          periodsPerYear(assignment.structureId),
          oneOffTaxableOf(ctx, adjustments),
          oneOffWagesOf(ctx, adjustments)
        );

    /*
     * Adjustments are added after the structure, not inside it. A bonus is not
     * part of what somebody is on — it happened once, in this period — and
     * folding it into the structure would make the same structure pay
     * different amounts to different people.
     */
    let adjustmentEarnings = 0;
    let adjustmentDeductions = 0;
    /* Loss of pay booked as a deduction (a cut-off correction, a late-mark penalty caught up): not a deduction from wages earned. */
    let lossOfPayDeductions = 0;
    /* Late-mark penalties: count toward the share of wages unless the company's setting says otherwise. */
    let latePenaltyDeductions = 0;
    let reimbursements = 0;
    const adjustmentLines: any[] = [];
    /* Instalments and advance recoveries: taken last, within the share of wages the law allows (deductionCap.ts). */
    const deferrable: Deferrable[] = [];
    for (const adj of adjustments) {
      const component = ctx.components.get(adj.componentId);
      const amount = Number(adj.amount) || 0;
      const isDeduction = adj.type === 'DEDUCTION' || component?.type === 'DEDUCTION';
      if (isDeduction && isDeferrableAdjustment(adj)) {
        const fromPeriod = adj.carriedByRunId ? adj.periodId : null;
        deferrable.push({
          key: `adj:${adj.id}`,
          kind: 'ADJUSTMENT',
          id: adj.id,
          due: amount,
          componentId: adj.componentId,
          name: fromPeriod ? `${component?.name || 'Advance recovery'} (carried from ${ctx.periodName.get(fromPeriod) || 'an earlier month'})` : component?.name || 'Advance recovery',
          code: component?.code || 'ADJUSTMENT',
          order: fromPeriod ? ctx.periodStart.get(fromPeriod) || '0000' : '9999',
          component,
          adjustment: adj,
        });
        continue;
      }
      consumedAdjustmentIds.push(adj.id);
      if (isDeduction) adjustmentDeductions += amount;
      else adjustmentEarnings += amount;
      if (isDeduction && isCorrection(adj)) lossOfPayDeductions += amount;
      if (isDeduction && isLatePenalty(adj)) latePenaltyDeductions += amount;
      if (!isDeduction && String(adj.id).startsWith('expense-claim:')) reimbursements += amount;
      adjustmentLines.push({
        componentId: adj.componentId,
        componentCode: component?.code || 'ADJUSTMENT',
        /* A correction for days an earlier run counted as present says what it corrects: "Correction for 26–30 Sep: 2 days absent". */
        componentName: (isCorrection(adj) || isLatePenalty(adj)) && adj.reason ? adj.reason : component?.name || 'Adjustment',
        type: isDeduction ? 'DEDUCTION' : 'EARNING',
        amount,
        isTaxable: component?.isTaxable ?? true,
        displayOrder: 900,
        expenseLedgerId: component?.expenseLedgerId ?? null,
        liabilityLedgerId: component?.liabilityLedgerId ?? null,
        /* Count × rate (meals, pieces, nights): the payslip shows both. */
        ...(adj.quantity != null && adj.rate != null ? { quantity: Number(adj.quantity), rate: Number(adj.rate), unit: adj.unit || null } : {}),
      });
    }

    const grossEarnings = round2(result.grossEarnings + adjustmentEarnings);
    let totalDeductions = round2(result.totalDeductions + adjustmentDeductions);
    let netPay = round2(result.netPay + adjustmentEarnings - adjustmentDeductions);
    const employerCost = round2(result.employerCost + adjustmentEarnings);

    for (const recovery of ctx.recoveriesByEmployee.get(employee.id) || []) {
      loanIdsTouched.push(recovery.loanId);
      const component = ctx.components.get(recovery.componentId);
      const name = component?.name || 'Loan recovery';
      deferrable.push({
        key: `inst:${recovery.installmentId}`,
        kind: 'INSTALLMENT',
        id: recovery.installmentId,
        due: recovery.dueAmount,
        componentId: recovery.componentId,
        name: recovery.carriedFromPeriodId ? `${name} (carried from ${ctx.periodName.get(recovery.carriedFromPeriodId) || 'an earlier month'})` : name,
        code: component?.code || 'LOAN',
        order: recovery.carriedFromPeriodId ? recovery.carriedFromStart || '0000' : '9999',
        component,
        recovery,
      });
    }

    /*
     * Loan instalments and advance recoveries come last, against what is
     * actually left and within the share of wages the law allows: the least
     * of what is due, what the limit leaves and what net pay leaves. What is
     * not taken is not written off: it is carried to the next run, and the
     * payslip says so. Oldest first.
     */
    deferrable.sort((a, b) => a.order.localeCompare(b.order));
    const statutoryDeductions = result.lines
      .filter((l) => l.type === 'DEDUCTION' && engine.find((c) => c.componentId === l.componentId)?.statutoryScheme)
      .reduce((t, l) => t + l.amount, 0);
    const wages = round2(grossEarnings - reimbursements);
    const statutoryCounted = ctx.capRule.countsStatutory ? round2(statutoryDeductions) : 0;
    const counted = round2(totalDeductions - lossOfPayDeductions - (ctx.capRule.countsPenalties ? 0 : latePenaltyDeductions) - (ctx.capRule.countsStatutory ? 0 : statutoryDeductions));
    const cap = capDeductions({ percent: ctx.capRule.percent, wages, counted, netPay, items: deferrable.map((d) => ({ key: d.key, due: d.due })) });
    const carriedHere: { label: string; amount: number }[] = [];
    /* What each recovery actually took, for the payslip's record. */
    const takenOf = new Map<string, number>();
    for (const d of deferrable) {
      const take = cap.taken.get(d.key) || 0;
      if (d.kind === 'ADJUSTMENT') takenOf.set(d.id, take);
      const rest = round2(d.due - take);
      if (d.kind === 'ADJUSTMENT') consumedAdjustmentIds.push(d.id);
      if (take > 0) {
        totalDeductions = round2(totalDeductions + take);
        netPay = round2(netPay - take);
        adjustmentLines.push({
          componentId: d.componentId,
          componentCode: d.code,
          componentName: rest > 0 ? partWords(d.name, take, d.due, Boolean(employee.dateOfLeaving && String(employee.dateOfLeaving).slice(0, 10) <= ctx.period.endDate)) : d.name,
          type: 'DEDUCTION',
          amount: take,
          isTaxable: false,
          displayOrder: d.kind === 'INSTALLMENT' ? 950 : 940,
          expenseLedgerId: d.component?.expenseLedgerId ?? null,
          liabilityLedgerId: d.component?.liabilityLedgerId ?? null,
        });
      }
      if (rest > 0) {
        carriedHere.push({ label: d.name.replace(/ \(carried from [^)]*\)$/, ''), amount: rest });
        carries.push({ employeeId: employee.id, kind: d.kind, id: d.id, take, rest, recovery: d.recovery, adjustment: d.adjustment });
      }
      if (d.kind === 'INSTALLMENT') recoveredInstallments.push({ employeeId: employee.id, installmentId: d.id, take, due: d.due, recovery: d.recovery! });
    }
    const deductionNote = carriedHere.length
      ? {
          percent: ctx.capRule.percent,
          wages,
          limit: cap.limit,
          counted,
          carried: carriedHere,
          total: round2(carriedHere.reduce((t, c) => t + c.amount, 0)),
          /* Why: the limit was reached, or the payslip had nothing left to take from. */
          reason: cap.room <= 0 ? 'LIMIT' : 'NET_PAY',
        }
      : null;
    if (deductionNote) capped.push({ employeeId: employee.id, carried: deductionNote.total });
    /*
     * Only instalments give way; nothing entered is altered here. Statutory
     * deductions alone past the limit are the law's own and only warn; no
     * instalment is taken on top of them (the limit leaves no room). Whatever
     * somebody entered (a fine, a damage recovery, a late-mark penalty) is
     * still taken, so it passes the limit and is gated either way: saved on
     * the run, and sending for review or approving waits until it is reduced
     * or somebody records why it stands (payrollRuns.ts over-limit-reason).
     */
    const limitWords = `${ctx.capRule.percent}% of wages (₹${cap.limit.toLocaleString('en-IN')})`;
    const statutoryAlone = statutoryCounted > cap.limit + 0.005;
    const entered = round2(counted - statutoryCounted);
    if (statutoryAlone) {
      issues.push({
        severity: 'WARNING',
        code: 'STATUTORY_OVER_LIMIT',
        employeeId: employee.id,
        message: `${employee.name}: PF, ESI, professional tax and income tax alone pass ${limitWords}. No loan or advance instalment was taken on top.${entered > 0.005 ? ` ₹${entered.toLocaleString('en-IN')} of other deductions was still taken.` : ''}`,
      });
    }
    if (counted > cap.limit + 0.005 && (!statutoryAlone || entered > 0.005)) {
      overLimit.push({ employeeId: employee.id, name: employee.name, counted, limit: cap.limit, percent: ctx.capRule.percent });
      issues.push({
        severity: 'WARNING',
        code: 'DEDUCTIONS_OVER_LIMIT',
        employeeId: employee.id,
        message: statutoryAlone
          ? `${employee.name}: ₹${entered.toLocaleString('en-IN')} of deductions entered on top of PF, ESI, professional tax and income tax, which already pass ${limitWords}. Reduce them, or record why they stand before sending for review.`
          : `${employee.name}: deductions of ₹${counted.toLocaleString('en-IN')} pass ${limitWords} before any instalment. Reduce them, or record why they stand before sending for review.`,
      });
    }

    if (netPay < -0.005) {
      issues.push({
        severity: 'WARNING',
        code: 'NET_PAY_BELOW_ZERO',
        employeeId: employee.id,
        message: `${employee.name}: deductions come to ₹${Math.abs(netPay).toLocaleString('en-IN')} more than the pay. Reduce what was entered; this payroll cannot be sent for review or approved until then.`,
      });
    }

    /* An extra on its own is not compared with last month's salary. */
    const previousNetPay = !extraOnly && previousByEmployee.has(employee.id) ? previousByEmployee.get(employee.id)! : null;
    const variancePercent =
      previousNetPay && previousNetPay !== 0 ? round2(((netPay - previousNetPay) / previousNetPay) * 100) : null;

    writes.push({
      slip: {
        accountId: ctx.run.accountId,
        orgId,
        branchId: assignment.branchId || employee.branchId || ctx.run.branchId || null,
        runId,
        employeeId: employee.id,
        periodId: ctx.run.periodId,
        payrollDate: ctx.run.payrollDate,
        grossEarnings,
        totalDeductions,
        employerContributions: result.employerContributions,
        netPay,
        employerCost,
        previousNetPay,
        variancePercent,
        status: 'CALCULATED',
        engineVersion: ENGINE_VERSION,
        /* The snapshots. A payslip reopened next year reads these, never
           today's configuration. */
        employeeSnapshotJson: JSON.stringify({
          employeeId: employee.id,
          name: employee.name,
          code: employee.code,
          designation: employee.designation,
          department: employee.department,
          dateOfJoining: employee.dateOfJoining,
          dateOfLeaving: employee.dateOfLeaving,
          payrollStatus: profile?.payrollStatus ?? null,
          /* The regime the tax was worked out on: what yearRegimes reads back for the rest of the year. */
          taxRegime: ctx.taxDeclarations.get(employee.id)?.regime || ctx.yearRegime.get(employee.id) || profile?.taxRegime || null,
        }),
        assignmentSnapshotJson: JSON.stringify({
          assignmentId: assignment.id,
          structureId: assignment.structureId,
          effectiveFrom: assignment.effectiveFrom,
          annualCtc: Number(assignment.annualCtc),
          monthlyCtc: Number(assignment.monthlyCtc),
          costCenterId: assignment.costCenterId,
          /* Where the salary changed inside the period: the figure the period was paid on, and the days at each. */
          ...(across.annualCtc != null ? { paidOnAnnualCtc: across.annualCtc, parts: across.parts } : {}),
        }),
        structureSnapshotJson: JSON.stringify({
          structureId: structure.id,
          name: structure.name,
          frequency: structure.frequency,
          effectiveFrom: structure.effectiveFrom,
          components: engine,
        }),
        inputSnapshotJson: JSON.stringify({
          /* An extra only pays no days: the month's salary paid them. */
          ...(extraOnly ? { ...input, workingDays: 0, payableDays: 0, lwpDays: 0, variablePay: 0, overtimeAmount: 0, overtimeHours: 0, overtimeHoursAtRate: 0 } : input),
          periodDays: daysBetween(ctx.period.startDate, ctx.period.endDate),
          ...(unpaidOvertime.has(employee.id) ? { overtimeNotPaid: true } : {}),
          /* Made by an extra pay run: the payslip says so ("Extra pay run"), and what the person was in it for. */
          ...(ctx.offCycle ? { extraPayRun: true, pays: extraOnly ? 'EXTRA' : 'SALARY' } : {}),
          /* The wages and what counted toward their share, for a leaver's full and final in the same period (fnfRecoveryCap.ts). */
          capBasis: { wages, deducted: round2(counted + [...cap.taken.values()].reduce((t, v) => t + v, 0)) },
        }),
        adjustmentSnapshotJson: JSON.stringify(
          adjustments.map((a) => ({ id: a.id, componentId: a.componentId, amount: takenOf.has(a.id) ? takenOf.get(a.id)! : Number(a.amount), type: a.type, reason: a.reason, ...(a.quantity != null && a.rate != null ? { quantity: Number(a.quantity), rate: Number(a.rate), unit: a.unit || null } : {}) }))
        ),
        /* Which rule version produced each statutory figure. A rate published
           in October must not change what this payslip says. */
        statutorySnapshotJson: JSON.stringify({
          versions: statutory.versions,
          results: statutory.results.map((r) => ({
            scheme: r.scheme,
            employee: r.employee,
            employer: r.employer,
            employerSplit: r.employerSplit ?? null,
            wageApplied: r.wageApplied,
            rateApplied: r.rateApplied,
            ceilingApplied: r.ceilingApplied,
            explanation: r.explanation,
            exemptReason: r.exemptReason ?? null,
            ruleVersion: r.ruleVersion,
            /* The state whose return a PT or LWF figure belongs on, as it was when paid. */
            jurisdiction: r.jurisdiction ?? null,
            /* LWF in a state with two funds: each fund's share, for its own return. */
            ...(r.funds && r.funds.length > 1 ? { funds: r.funds } : {}),
          })),
        }),
        /* Deductions held to the legal share of wages, and what was carried (deductionCap.ts). */
        deductionNote: deductionNote ?? Prisma.DbNull,
        createdByUserId: userId,
      },
      lines: [
        ...result.lines.map((l) => ({
          accountId: ctx.run.accountId,
          orgId,
          componentId: l.componentId,
          componentCode: l.code,
          componentName: l.name,
          type: l.type,
          amount: l.amount,
          fullAmount: l.fullAmount,
          isTaxable: l.isTaxable,
          displayOrder: l.displayOrder,
          expenseLedgerId: l.expenseLedgerId,
          liabilityLedgerId: l.liabilityLedgerId,
          costCenterId: assignment.costCenterId || profile?.costCenterId || null,
        })),
        ...adjustmentLines.map((l) => ({
          accountId: ctx.run.accountId,
          orgId,
          ...l,
          fullAmount: l.amount,
          costCenterId: assignment.costCenterId || profile?.costCenterId || null,
        })),
      ],
      traces: result.trace.map((t, i) => {
        /* A statutory line's rule text is the scheme's own explanation — the
           ceiling that bound it, or the threshold that exempted it — rather
           than the bare words "PF rule". */
        const component = engine.find((c) => c.code.toUpperCase() === t.code);
        const scheme = component?.statutoryScheme
          ? statutory.results.find((r) => r.scheme === component.statutoryScheme)
          : null;
        return {
        accountId: ctx.run.accountId,
        orgId,
        componentId: t.componentId,
        componentCode: t.code,
        baseLabel: scheme ? 'Statutory wages' : t.baseLabel,
        baseAmount: scheme ? scheme.wageApplied : t.baseAmount,
        ruleText: scheme ? scheme.explanation : t.ruleText,
        formula: t.formula,
        computedAmount: t.computedAmount,
        prorationFactor: t.prorationFactor,
        roundingApplied: t.roundingApplied,
        statutoryRuleId: scheme?.ruleId ?? null,
        statutoryRuleVersion: scheme?.ruleVersion ?? null,
        detailJson: scheme?.employerSplit ? JSON.stringify(scheme.employerSplit) : '{}',
        displayOrder: i,
        };
      }),
    });

    results.push({
      employeeId: employee.id,
      grossEarnings,
      totalDeductions,
      employerContributions: result.employerContributions,
      netPay,
      employerCost,
      previousNetPay,
      variancePercent,
    });
  }

  const totals = results.reduce(
    (t, r) => ({
      gross: t.gross + r.grossEarnings,
      deductions: t.deductions + r.totalDeductions,
      employer: t.employer + r.employerContributions,
      net: t.net + r.netPay,
      cost: t.cost + r.employerCost,
    }),
    { gross: 0, deductions: 0, employer: 0, net: 0, cost: 0 }
  );

  const cappedTotal = round2(capped.reduce((t, c) => t + c.carried, 0));
  /* Rows this calculation read as still owed: approved, or taken by this run before. Never one a full and final has taken since. */
  const live = { OR: [{ status: 'APPROVED' }, { status: 'CONSUMED', consumedByRunId: runId }] };
  await payrollPrisma.$transaction(async (tx) => {
    /*
     * Still this calculation's, and still open: the lease is renewed and the
     * run's row stays locked until this commits, so a cancel, an approval or
     * a calculation that took over a lapsed lease waits or finds it moved.
     */
    const fence = await tx.payrollRun.updateMany({
      where: { orgId, id: runId, calcLeaseToken: token, status: { in: CALCULABLE } },
      data: { calcLeaseUntil: new Date(Date.now() + CALC_LEASE_MS) },
    });
    if (!fence.count) {
      const now = await tx.payrollRun.findFirst({ where: { orgId, id: runId }, select: { status: true, calcLeaseToken: true } });
      if (now && now.calcLeaseToken !== token) throw new RunBusyError('This payroll was being calculated by somebody else at the same time. Try again in a minute.');
      throw new RunNotEditableError(`This payroll is ${String(now?.status || 'gone').toLowerCase()} now and was not calculated. Reload it.`);
    }

    /* What a calculation before carried goes back on what it came from, then is carried again below as this one decides. */
    const undone = await undoCarries(tx, orgId, runId);
    loanIdsTouched.push(...undone.loanIds);

    /* Replaced wholesale: recalculating is ordinary while a run is open, and a
       half-replaced set of payslips is worse than either version. */
    const old = await tx.salarySlip.findMany({ where: { orgId, runId }, select: { id: true } });
    const oldIds = old.map((s) => s.id);
    if (oldIds.length) {
      await tx.payrollCalculationTrace.deleteMany({ where: { slipId: { in: oldIds } } });
      await tx.salarySlipLine.deleteMany({ where: { slipId: { in: oldIds } } });
      await tx.salarySlip.deleteMany({ where: { id: { in: oldIds } } });
    }

    let n = 0;
    for (const w of writes) {
      n += 1;
      const slip = await tx.salarySlip.create({
        data: { ...w.slip, number: `${ctx.run.number}-${String(n).padStart(4, '0')}` },
      });
      if (w.lines.length) await tx.salarySlipLine.createMany({ data: w.lines.map((l) => ({ ...l, slipId: slip.id })) });
      if (w.traces.length) {
        await tx.payrollCalculationTrace.createMany({ data: w.traces.map((t) => ({ ...t, slipId: slip.id })) });
      }

      /* The instalment records which payslip took it, which is what lets
         somebody asked about a recovery answer from the loan. */
      if (quiet) continue;
      const taken = recoveredInstallments.filter((r) => r.employeeId === w.slip.employeeId && r.take >= r.due).map((r) => r.installmentId);
      if (taken.length) {
        /* Only while still owed (or this run's own from before): one a full and final settled meanwhile is not taken again. */
        const n = await tx.payrollLoanInstallment.updateMany({
          where: { orgId, id: { in: taken }, OR: [{ status: 'PENDING' }, { status: 'RECOVERED', slipId: { in: oldIds } }] },
          data: { status: 'RECOVERED', slipId: slip.id, recoveredAt: new Date() },
        });
        if (n.count !== taken.length) throw new RunSourcesMovedError('A loan instalment this payroll takes was settled meanwhile.');
      }

      /*
       * Part taken (or none): the instalment becomes what this payslip took,
       * and the rest a new instalment carried to the next run. The schedule
       * still adds up to what was lent, and "which month was short" is a row.
       */
      for (const c of carries.filter((x) => x.employeeId === w.slip.employeeId)) {
        if (c.kind === 'INSTALLMENT' && c.recovery) {
          const r = c.recovery;
          const share = r.dueAmount > 0 ? Math.min(1, Math.max(0, r.principalAmount / r.dueAmount)) : 1;
          const takePrincipal = round2(c.take * share);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-loan-schedule:${r.loanId}`}))`;
          const n = await tx.payrollLoanInstallment.updateMany({
            where: { orgId, id: r.installmentId, OR: [{ status: 'PENDING' }, { status: 'RECOVERED', slipId: { in: oldIds } }] },
            data: { dueAmount: c.take, principalAmount: takePrincipal, interestAmount: round2(c.take - takePrincipal), status: 'RECOVERED', slipId: slip.id, recoveredAt: new Date() },
          });
          if (!n.count) throw new RunSourcesMovedError('A loan instalment this payroll takes was settled meanwhile.');
          const last = await tx.payrollLoanInstallment.findFirst({ where: { loanId: r.loanId }, orderBy: { sequence: 'desc' }, select: { sequence: true } });
          const restPrincipal = round2(r.principalAmount - takePrincipal);
          await tx.payrollLoanInstallment.create({
            data: {
              accountId: ctx.run.accountId,
              orgId,
              loanId: r.loanId,
              periodId: null,
              sequence: (last?.sequence || 0) + 1,
              dueAmount: c.rest,
              principalAmount: restPrincipal,
              interestAmount: round2(c.rest - restPrincipal),
              status: 'PENDING',
              carriedFromId: r.installmentId,
              carriedByRunId: runId,
              carriedFromPeriodId: ctx.run.periodId,
            },
          });
          loanIdsTouched.push(r.loanId);
        } else if (c.kind === 'ADJUSTMENT' && c.adjustment) {
          const a = c.adjustment;
          const n = await tx.payrollAdjustment.updateMany({ where: { orgId, id: a.id, ...live }, data: { amount: c.take } });
          if (!n.count) throw new RunSourcesMovedError('A deduction this payroll takes was taken by a full and final meanwhile.');
          await tx.payrollAdjustment.create({
            data: {
              accountId: a.accountId,
              orgId,
              branchId: a.branchId,
              employeeId: a.employeeId,
              componentId: a.componentId,
              /* Held in this run's period; the next run for the person takes it (loadRunContext). */
              periodId: ctx.run.periodId,
              type: 'DEDUCTION',
              amount: c.rest,
              reason: `Carried from ${ctx.period.name}: ${String(a.reason || 'advance recovery').replace(/^Carried from [^:]*: /, '')}`.slice(0, 240),
              reference: a.reference,
              status: 'APPROVED',
              approvedAt: new Date(),
              approvedByUserId: a.approvedByUserId,
              carriedFromId: a.id,
              carriedByRunId: runId,
              createdByUserId: userId,
            },
          });
        }
      }
    }


    /*
     * A one-off is spent once.
     *
     * Marked here rather than when it is approved, because approving says it
     * *should* be paid and only a calculation says it *was* — and recording
     * the run that paid it is what lets somebody asked "where did that bonus
     * go" answer from the adjustment rather than by searching payslips.
     *
     * Recalculating is ordinary while a run is open, and it re-consumes the
     * same set: a rerun replaces the payslips wholesale, so the adjustments
     * belong to whichever calculation currently stands.
     */
    const toConsume = quiet ? [] : [...new Set(consumedAdjustmentIds)];
    const consumed = await tx.payrollAdjustment.updateMany({
      /* Only what is still owed: a row a full and final took meanwhile keeps its settlement, and the whole calculation is worked out again. */
      where: { orgId, id: { in: toConsume }, ...live },
      data: { status: 'CONSUMED', consumedByRunId: runId },
    });
    if (consumed.count !== toConsume.length) throw new RunSourcesMovedError('An adjustment this payroll takes was taken by a full and final meanwhile.');
    /* An adjustment this run consumed before, and no longer does — somebody
       was taken out of the payroll — goes back to being owed. */
    await tx.payrollAdjustment.updateMany({
      /* Never an extra pay run's own amounts: entered for this run, they stay its own while somebody is taken out and put back. */
      where: { orgId, consumedByRunId: runId, id: { notIn: toConsume }, NOT: { id: { startsWith: extraItemPrefix(runId) } } },
      data: { status: 'APPROVED', consumedByRunId: null },
    });

    /*
     * A recalculation un-recovers what it no longer takes.
     *
     * The payslips are replaced wholesale, so an instalment whose payslip has
     * just been deleted must go back to PENDING — otherwise a run recalculated
     * after somebody was taken out of it leaves their loan looking repaid by a
     * payslip that no longer exists.
     */
    const keptRecovered = quiet ? [] : recoveredInstallments.map((r) => r.installmentId);
    const unrecovered = await tx.payrollLoanInstallment.findMany({
      where: { orgId, slipId: { in: oldIds }, status: 'RECOVERED', id: { notIn: keptRecovered } },
      select: { loanId: true },
    });
    await tx.payrollLoanInstallment.updateMany({
      where: { orgId, slipId: { in: oldIds }, status: 'RECOVERED', id: { notIn: keptRecovered } },
      data: { status: 'PENDING', slipId: null, recoveredAt: null },
    });
    loanIdsTouched.push(...unrecovered.map((u) => u.loanId));

    /* Each loan's outstanding is the schedule's, re-derived rather than
       decremented: a counter that drifts from its instalments is a counter
       nobody can trust. */
    await rederiveLoans(tx, orgId, loanIdsTouched);

    await tx.payrollRunEmployee.updateMany({ where: { orgId, runId }, data: { state: 'CALCULATED' } });
    /* Stamped last, so everything this calculation wrote is older than calculatedAt: anything newer changed since (runStale). */
    await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: 'CALCULATED',
        calculatedAt: new Date(),
        engineVersion: ENGINE_VERSION,
        employeeCount: results.length,
        grossTotal: round2(totals.gross),
        deductionTotal: round2(totals.deductions),
        employerContributionTotal: round2(totals.employer),
        netTotal: round2(totals.net),
        employerCostTotal: round2(totals.cost),
        errorCount: 0,
        warningCount: issues.filter((i) => i.severity === 'WARNING').length,
        /* A recalculation starts the over-limit decision again: the figures it was about have been replaced. */
        deductionCap: capped.length || overLimit.length
          ? { percent: ctx.capRule.percent, people: capped.length, carried: cappedTotal, overLimit, overLimitReason: null }
          : Prisma.DbNull,
      },
    });

    /* A pool of one is shared with every other request: wait for it rather than fail, and give a large payroll time to write. */
  }, { maxWait: 30_000, timeout: 120_000 });

  // The earning is canonical; this marker is reconciled after each committed calculation.
  const encashments = await payrollPrisma.payrollAdjustment.findMany({ where: { orgId, id: { startsWith: 'leave-encash:' } } });
  for (const earning of encashments) await peoplePrisma.leaveAdjustment.updateMany({
    where: { orgId, id: earning.id.slice('leave-encash:'.length) },
    data: { paidInRunId: earning.status === 'CONSUMED' ? earning.consumedByRunId : null },
  });

  return { slips: results, issues };
}

