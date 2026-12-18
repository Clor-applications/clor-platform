import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { round2 } from '../../utils/money.js';

/**
 * Money lent to somebody, and taken back out of their pay.
 *
 * A loan is a schedule, not a balance. The schedule is written once when the
 * loan is approved and then lived in: each payroll recovers the installment
 * that falls in its period, marks it recovered, and says which payslip did it.
 * Keeping a schedule rather than a running total is what lets somebody answer
 * "when does this finish" and "which month was missed" without arithmetic.
 *
 * ## Two rules the arithmetic obeys
 *
 * **Nobody pays the company to work.** A recovery is capped at what is left
 * after everything else has come off. Somebody on unpaid leave for most of a
 * month takes home less than their installment, and taking the whole
 * installment would hand them a negative payslip. What is not recovered stays
 * owed and moves on.
 *
 * **The schedule adds up exactly.** Installments are rounded to the rupee and
 * the last one absorbs the difference, so the sum of the schedule is the amount
 * lent (plus interest) to the paise — never a few rupees adrift that nobody can
 * account for at the end.
 */


export class PayrollLoanError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.name = 'PayrollLoanError';
    this.code = code;
    this.status = status;
  }
}

export type ScheduleRow = { sequence: number; dueAmount: number; principalAmount: number; interestAmount: number };

/**
 * The repayment schedule for a loan.
 *
 * Flat interest on the whole principal over the term — the common shape for a
 * staff loan, and the one somebody can check in their head. A reducing-balance
 * loan is a different product and would need its own method rather than a
 * different constant here.
 */
export function buildSchedule(opts: { principal: number; annualInterestRate: number; installmentCount: number }): ScheduleRow[] {
  const principal = round2(opts.principal);
  const count = Math.floor(opts.installmentCount);

  if (!(principal > 0)) throw new PayrollLoanError('NO_PRINCIPAL', 'A loan of nothing has nothing to recover.', 400);
  if (!(count > 0)) throw new PayrollLoanError('NO_INSTALMENTS', 'Say how many instalments this is recovered over.', 400);

  const years = count / 12;
  const interest = round2((principal * (Number(opts.annualInterestRate) || 0) * years) / 100);

  const rows: ScheduleRow[] = [];
  /* Rounded down per instalment so the remainder lands on the last one, rather
     than rounding up and asking for more than was lent. */
  const perPrincipal = Math.floor((principal / count) * 100) / 100;
  const perInterest = Math.floor((interest / count) * 100) / 100;

  for (let i = 1; i <= count; i += 1) {
    const last = i === count;
    const p = last ? round2(principal - perPrincipal * (count - 1)) : perPrincipal;
    const n = last ? round2(interest - perInterest * (count - 1)) : perInterest;
    rows.push({ sequence: i, principalAmount: p, interestAmount: n, dueAmount: round2(p + n) });
  }

  return rows;
}

/**
 * The periods a schedule falls in, from the one recovery starts in.
 *
 * Periods are looked up rather than dates computed, because a company's payroll
 * calendar is its own: a schedule that assumed calendar months would drift for
 * anybody on a weekly or fortnightly cycle.
 */
export async function periodsFrom(orgId: string, startPeriodId: string, count: number) {
  const start = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: startPeriodId } });
  if (!start) throw new PayrollLoanError('NO_PERIOD', 'No such payroll period.', 404);

  if (count <= 1) return [start.id];
  const rows = await payrollPrisma.payrollPeriod.findMany({
    where: { orgId, frequency: start.frequency, startDate: { gt: start.startDate } },
    orderBy: { startDate: 'asc' },
    take: count - 1,
    select: { id: true },
  });
  return [start.id, ...rows.map((r) => r.id)];
}

/**
 * Write the schedule and set the loan running.
 *
 * Done at approval rather than at creation: a loan somebody has asked for and
 * nobody has agreed to should not be sitting in next month's payroll waiting to
 * come out of their pay.
 */
export async function approveLoan(opts: { accountId: string; orgId: string; userId: string; loanId: string }) {
  const loan = await payrollPrisma.payrollLoan.findFirst({
    where: { accountId: opts.accountId, orgId: opts.orgId, id: opts.loanId },
    include: { installments: true },
  });
  if (!loan) throw new PayrollLoanError('NO_LOAN', 'No such loan.', 404);
  if (loan.status === 'CANCELLED') throw new PayrollLoanError('LOAN_CANCELLED', 'This loan was cancelled.');
  if (['ACTIVE', 'COMPLETED'].includes(loan.status)) {
    return loan;
  }
  if (!loan.recoveryComponentId) {
    throw new PayrollLoanError(
      'NO_RECOVERY_COMPONENT',
      'Say which deduction this appears as on a payslip, or the recovery has nowhere to show.'
    );
  }

  const schedule = buildSchedule({
    principal: Number(loan.principal),
    annualInterestRate: Number(loan.interestRate),
    installmentCount: loan.installmentCount,
  });

  const periodIds = loan.recoveryStartPeriodId ? await periodsFrom(opts.orgId, loan.recoveryStartPeriodId, schedule.length) : [];

  /*
   * The reads above were outside it (re-review of #145, N2). A cancel in
   * between, overwritten by ACTIVE here, left instalments recovered from a
   * cancelled loan. So the schedule lock the cancel and a run's recovery take,
   * the status read again under it, and the loan moved only from DRAFT.
   */
  return payrollPrisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-loan-schedule:${loan.id}`}))`;
    const now = await tx.payrollLoan.findFirst({ where: { orgId: opts.orgId, id: loan.id }, select: { status: true } });
    if (!now || now.status === 'CANCELLED') throw new PayrollLoanError('LOAN_CANCELLED', 'This loan has just been cancelled.', 409);
    if (now.status !== 'DRAFT') throw new PayrollLoanError('LOAN_CHANGED', 'This loan has just been approved by someone else. Reload it.', 409);
    await tx.payrollLoanInstallment.deleteMany({ where: { loanId: loan.id } });
    await tx.payrollLoanInstallment.createMany({
      data: schedule.map((row, i) => ({
        accountId: opts.accountId,
        orgId: opts.orgId,
        loanId: loan.id,
        /*
         * A schedule can outrun the calendar — a 24-month loan against a
         * calendar with 6 months in it. The instalments beyond it are written
         * with no period and picked up as periods are added, rather than the
         * loan being refused for a calendar somebody has not filled in yet.
         */
        periodId: periodIds[i] || null,
        sequence: row.sequence,
        dueAmount: row.dueAmount,
        principalAmount: row.principalAmount,
        interestAmount: row.interestAmount,
        status: 'PENDING',
      })),
    });

    const moved = await tx.payrollLoan.updateMany({
      where: { orgId: opts.orgId, id: loan.id, status: 'DRAFT' },
      data: {
        status: 'ACTIVE',
        installmentAmount: schedule[0]?.dueAmount ?? 0,
        outstandingBalance: round2(schedule.reduce((t, r) => t + r.dueAmount, 0)),
        approvedByUserId: opts.userId,
        approvedAt: new Date(),
      },
    });
    if (moved.count !== 1) throw new PayrollLoanError('LOAN_CHANGED', 'This loan has just changed. Reload it.', 409);
    return tx.payrollLoan.findUniqueOrThrow({ where: { id: loan.id }, include: { installments: { orderBy: { sequence: 'asc' } } } });
  });
}

/**
 * Give the instalments a schedule left without a month the months that now
 * exist (audit, 17 Nov 2026).
 *
 * Approval writes an instalment past the end of the calendar with no period,
 * "picked up as periods are added", and nothing did the picking up: a
 * 12-month loan approved with two months in the calendar recovered two
 * instalments and left ten owed until a full and final. Called when a period
 * is added and before a run reads what is due, so a loan approved before this
 * existed is put right the next time its company runs payroll.
 *
 * Only the schedule's own rows: what a run carried forward has no period on
 * purpose (the next run takes it). Each row is set only while it still has
 * none, so two callers at once write the same thing.
 */
export async function placeUnscheduled(orgId: string, employeeIds?: string[]): Promise<number> {
  const unplaced = { periodId: null, carriedFromId: null, status: { in: ['PENDING', 'SKIPPED'] } };
  const loans = await payrollPrisma.payrollLoan.findMany({
    where: {
      orgId,
      status: 'ACTIVE',
      recoveryStartPeriodId: { not: null },
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
      installments: { some: unplaced },
    },
    select: { id: true, recoveryStartPeriodId: true, installmentCount: true, installments: { where: unplaced, select: { id: true, sequence: true } } },
  });
  let placed = 0;
  for (const loan of loans) {
    let periodIds: string[];
    try {
      periodIds = await periodsFrom(orgId, loan.recoveryStartPeriodId!, loan.installmentCount);
    } catch {
      /* The month recovery was to start in is gone: nothing to place them against. */
      continue;
    }
    for (const installment of loan.installments) {
      const periodId = periodIds[installment.sequence - 1];
      if (!periodId) continue;
      const done = await payrollPrisma.payrollLoanInstallment.updateMany({ where: { orgId, id: installment.id, periodId: null, carriedFromId: null }, data: { periodId } });
      placed += done.count;
    }
  }
  return placed;
}

export type DueRecovery = {
  loanId: string;
  installmentId: string;
  employeeId: string;
  componentId: string;
  dueAmount: number;
  principalAmount: number;
  interestAmount: number;
  loanNumber: string;
  loanType: string;
  /** Carried from an earlier run's period: taken before this period's own instalment. */
  carriedFromPeriodId: string | null;
  carriedFromStart: string | null;
};

/**
 * Every loan instalment this run is to recover, for the people in it: the
 * ones falling due in its period, and the ones an earlier run could not take
 * in full and carried on (the 50% limit, or net pay). A carried instalment
 * has no period of its own; the first run after the one that carried it
 * takes it, oldest first.
 *
 * A recalculation sees what it took before (RECOVERED by one of its own
 * payslips) as still due, and what it carried itself as not yet carried:
 * those are undone when its payslips are written again (run.ts).
 */
export async function recoveriesDue(
  orgId: string,
  periodId: string,
  employeeIds: string[],
  opts: { runId?: string; periodStart?: string; ownSlipIds?: string[] } = {}
): Promise<DueRecovery[]> {
  if (!employeeIds.length) return [];
  /* Instalments written before their month existed are given it first, or this run would never see them. */
  await placeUnscheduled(orgId, employeeIds);
  const own = opts.ownSlipIds || [];
  const takenHere = own.length ? [{ status: 'RECOVERED', slipId: { in: own } }] : [];
  /* Earlier periods, for instalments carried out of them. */
  const earlier = opts.periodStart
    ? await payrollPrisma.payrollPeriod.findMany({ where: { orgId, startDate: { lt: opts.periodStart } }, select: { id: true, startDate: true, isLocked: true } })
    : [];
  const startOf = new Map(earlier.map((p) => [p.id, p.startDate]));
  /*
   * An earlier month whose payroll is done (closed, or a run approved or
   * later) and still holding an instalment due: nothing will ever take it
   * there, so this run takes it, as from that month (QA retest of #82: an
   * instalment scheduled into October after October was approved).
   */
  const doneRuns = earlier.length
    ? await payrollPrisma.payrollRun.findMany({ where: { orgId, periodId: { in: earlier.map((p) => p.id) }, status: { in: ['APPROVED', 'LOCKED', 'PAID', 'POSTED'] } }, select: { periodId: true, payGroupId: true } })
    : [];
  /* Done for whom: a closed month for everybody; a run for the company as a whole, or for the person's own pay group, not another group's (re-review of #82). */
  const locked = new Set(earlier.filter((p) => p.isLocked).map((p) => p.id));
  const groupOf = new Map(
    (doneRuns.some((r) => r.payGroupId) ? await payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, employeeId: { in: employeeIds } }, select: { employeeId: true, payGroupId: true } }) : []).map((x) => [x.employeeId, x.payGroupId]),
  );
  const doneFor = (employeeId: string, period: string | null) =>
    Boolean(period) && (locked.has(period!) || doneRuns.some((r) => r.periodId === period && (!r.payGroupId || r.payGroupId === groupOf.get(employeeId))));
  const done = new Set([...locked, ...doneRuns.map((r) => r.periodId)]);

  const loans = await payrollPrisma.payrollLoan.findMany({
    where: { orgId, employeeId: { in: employeeIds }, status: { in: ['ACTIVE', 'COMPLETED'] } },
    include: {
      installments: {
        where: {
          OR: [
            /* This month's own: still due, or taken by this run's own payslips, never another run's. */
            { periodId, carriedByRunId: null, OR: [{ status: 'PENDING' }, ...takenHere] },
            ...(done.size
              ? [{ periodId: { in: [...done] }, carriedByRunId: null, OR: [{ status: 'PENDING' }, ...takenHere] }]
              : []),
            ...(earlier.length
              ? [{
                  periodId: null,
                  carriedByRunId: { not: opts.runId || '' },
                  carriedFromPeriodId: { in: earlier.map((p) => p.id) },
                  OR: [{ status: 'PENDING' }, ...takenHere],
                }]
              : []),
          ],
        },
        orderBy: { sequence: 'asc' },
      },
    },
  });

  const due: DueRecovery[] = [];
  for (const loan of loans) {
    if (!loan.recoveryComponentId) continue;
    /* A loan finished by another run has nothing for this one, unless this run took its last instalment. */
    if (loan.status === 'COMPLETED' && !loan.installments.some((i) => i.slipId && own.includes(i.slipId))) continue;
    for (const installment of loan.installments) {
      /* This period's own, already taken by another run's payslip, is not this run's. */
      if (installment.status === 'RECOVERED' && installment.slipId && own.length && !own.includes(installment.slipId)) continue;
      if (installment.status === 'RECOVERED' && !own.length) continue;
      /* An earlier month's, only where that month is done for this person's own payroll. */
      const stuck = installment.periodId && installment.periodId !== periodId && done.has(installment.periodId);
      if (stuck && !doneFor(loan.employeeId, installment.periodId)) continue;
      due.push({
        loanId: loan.id,
        installmentId: installment.id,
        employeeId: loan.employeeId,
        componentId: loan.recoveryComponentId,
        dueAmount: Number(installment.dueAmount) || 0,
        principalAmount: Number(installment.principalAmount) || 0,
        interestAmount: Number(installment.interestAmount) || 0,
        loanNumber: loan.number,
        loanType: loan.type,
        /* Left in a month that is done: named and ordered as carried from it. */
        carriedFromPeriodId: installment.carriedFromPeriodId || (stuck ? installment.periodId : null),
        carriedFromStart: (() => { const from = installment.carriedFromPeriodId || (stuck ? installment.periodId : null); return from ? startOf.get(from) || null : null; })(),
      });
    }
  }
  /* Carried ones first, oldest first: what has waited longest is taken first. */
  return due.sort((a, b) => (a.carriedFromStart || '9999').localeCompare(b.carriedFromStart || '9999'));
}

/**
 * What a loan looks like now: what has been taken, what is left, what is next.
 *
 * Derived from the schedule rather than a stored counter, so it cannot drift
 * away from the instalments it is meant to summarise.
 */
export function summarise(loan: { principal: any; interestRate: any }, installments: { dueAmount: any; status: string; periodId: string | null }[]) {
  const total = round2(installments.reduce((t, i) => t + Number(i.dueAmount), 0));
  /* Settled in a full and final settlement is recovered too, just not by a payslip. */
  const recovered = round2(installments.filter((i) => i.status === 'RECOVERED' || i.status === 'SETTLED').reduce((t, i) => t + Number(i.dueAmount), 0));
  const waived = round2(installments.filter((i) => i.status === 'WAIVED').reduce((t, i) => t + Number(i.dueAmount), 0));
  return {
    total,
    recovered,
    waived,
    outstanding: round2(total - recovered - waived),
    installmentsLeft: installments.filter((i) => i.status === 'PENDING').length,
  };
}
