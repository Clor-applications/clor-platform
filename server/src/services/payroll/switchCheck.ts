import type { Request } from 'express';

import { payrollPrisma, type PayrollDb } from '../../utils/payrollPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { recordAudit } from '../auditTrail.js';
import { calculateRun, cancelRunInTx, eligibleEmployees, runStale, CarryTakenError, RunBusyError, RunNotEditableError, RunSourcesMovedError } from './run.js';
import { approvedRegularRunExists, purgeClosedSnapshots, setSwitchFlags, takeSwitchLock } from './switchUndo.js';

/**
 * The first-run check of Move your payroll to CLOR (plan U6, R10–R12, KTD5).
 *
 * CLOR works out the register's month again as an unpaid test run, a
 * PayrollRun marked switchTest that can never be approved, locked, paid or
 * posted, and compares every pay line of every person with the stored
 * register. Each difference shows a likely reason where one can be told, and
 * is fixed (it disappears on the next calculation) or accepted with a note.
 * The result is saved on the test run against its calculatedAt and the
 * register it was compared with, like statutoryWaiver: calculating again, or
 * storing a register again, makes it and every acceptance stale. The test run
 * is calculated without side effects (run.ts CalculateOptions): no loan
 * instalment, carried deduction or adjustment is marked taken by it.
 * Nothing here writes PayrollSetting: that would make every open payroll
 * look changed since it was calculated (runStale).
 *
 * While a register is stored and no regular payroll has been approved, no
 * regular payroll is approved until the check is current and has no open difference.
 * The first approved regular payroll deletes the stored register (KTD9); the
 * test run keeps its check so the notes stay readable.
 */

export type RegisterRow = { employeeId?: string; employeeCode: string; lines: Record<string, number>; gross?: number | null; net?: number | null };
export type SlipForCheck = {
  employeeId: string;
  employeeCode: string | null;
  name: string;
  gross: number;
  net: number;
  lines: Array<{ code: string; name: string; type: string; amount: number; fullAmount: number | null }>;
};
export type Reason = 'rounding' | 'mid-month joiner' | 'missing component' | null;
export type Difference = {
  key: string;
  employeeId: string | null;
  employeeCode: string | null;
  name: string;
  /** A component code, or GROSS, NET, or PERSON for somebody on one side only. */
  component: string;
  componentName: string;
  register: number | null;
  clor: number | null;
  difference: number;
  reason: Reason;
  accepted: { note: string; userId: string; at: string } | null;
};
export type CheckResult = { calculatedAt: string; month: string; registerId?: string; differences: Difference[] };

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const near = (a: number, b: number) => Math.abs(a - b) < 1;

/** The comparison itself: register rows against the test run's payslips. Pure, so the reasons are tested on their own. */
export function compareRegister(register: RegisterRow[], slips: SlipForCheck[]): Omit<Difference, 'accepted'>[] {
  const out: Omit<Difference, 'accepted'>[] = [];
  const slipById = new Map(slips.map((s) => [s.employeeId, s]));
  const slipByCode = new Map(slips.filter((s) => s.employeeCode).map((s) => [String(s.employeeCode).toUpperCase(), s]));
  const seen = new Set<string>();

  for (const r of register) {
    const slip = (r.employeeId && slipById.get(r.employeeId)) || slipByCode.get(String(r.employeeCode).toUpperCase());
    const who = r.employeeId || r.employeeCode;
    if (!slip) {
      out.push({ key: `${who}:PERSON`, employeeId: r.employeeId || null, employeeCode: r.employeeCode, name: r.employeeCode, component: 'PERSON', componentName: 'Not in CLOR’s test run', register: num(r.net), clor: null, difference: round2(-(num(r.net) ?? 0)), reason: null });
      continue;
    }
    seen.add(slip.employeeId);
    const base = { employeeId: slip.employeeId, employeeCode: slip.employeeCode ?? r.employeeCode, name: slip.name };
    const lineByCode = new Map(slip.lines.map((l) => [l.code.toUpperCase(), l]));
    const regCodes = new Set(Object.keys(r.lines || {}).map((c) => c.toUpperCase()));
    let joiner = false;
    const codes = new Set([...regCodes, ...slip.lines.filter((l) => l.type !== 'EMPLOYER_CONTRIBUTION' || regCodes.has(l.code.toUpperCase())).map((l) => l.code.toUpperCase())]);
    const regLines = Object.fromEntries(Object.entries(r.lines || {}).map(([k, v]) => [k.toUpperCase(), Number(v)]));
    for (const code of codes) {
      const line = lineByCode.get(code);
      const reg = code in regLines ? regLines[code] : null;
      const clor = line ? Number(line.amount) : null;
      /* Nothing on either side worth a line: a zero is the same as no line. */
      if (!reg && !clor) continue;
      if (reg !== null && clor !== null && reg === clor) continue;
      const diff = round2((clor ?? 0) - (reg ?? 0));
      if (diff === 0) continue;
      let reason: Reason = null;
      if (reg === null || clor === null || (reg === 0) !== (clor === 0)) reason = 'missing component';
      else if (near(reg, clor)) reason = 'rounding';
      else if (line?.fullAmount !== null && line?.fullAmount !== undefined && near(Number(line.fullAmount), reg)) {
        reason = 'mid-month joiner';
        joiner = true;
      }
      out.push({ ...base, key: `${slip.employeeId}:${code}`, component: code, componentName: line?.name || code, register: reg, clor, difference: diff, reason });
    }
    for (const [code, label, reg, clor] of [
      ['GROSS', 'Gross pay', num(r.gross), slip.gross],
      ['NET', 'Net pay', num(r.net), slip.net],
    ] as const) {
      if (reg === null) continue;
      const diff = round2(clor - reg);
      if (diff === 0) continue;
      const reason: Reason = near(clor, reg) ? 'rounding' : joiner ? 'mid-month joiner' : null;
      out.push({ ...base, key: `${slip.employeeId}:${code}`, component: code, componentName: label, register: reg, clor, difference: diff, reason });
    }
  }
  for (const s of slips) {
    if (seen.has(s.employeeId)) continue;
    out.push({ key: `${s.employeeId}:PERSON`, employeeId: s.employeeId, employeeCode: s.employeeCode, name: s.name, component: 'PERSON', componentName: 'Not in the register', register: null, clor: s.net, difference: round2(s.net), reason: null });
  }
  return out;
}

const TEST_RUN = (orgId: string) => ({ orgId, switchTest: true, status: { not: 'CANCELLED' } });

export const testRunOf = (orgId: string, db: PayrollDb = payrollPrisma) => db.payrollRun.findFirst({ where: TEST_RUN(orgId), orderBy: { createdAt: 'desc' } });

const resultOf = (run: any): CheckResult | null => (run?.switchCheck && typeof run.switchCheck === 'object' ? (run.switchCheck as CheckResult) : null);
type RegisterRef = { id: string; month: string } | null | undefined;
/** register: the one stored now, or none (after the first approval the notes stay readable against no register). */
const isCurrent = (run: any, register: RegisterRef) => {
  const r = resultOf(run);
  if (!r || !run.calculatedAt || r.calculatedAt !== new Date(run.calculatedAt).toISOString()) return false;
  return !register || (r.registerId === register.id && r.month === register.month);
};

const registerOf = (orgId: string, db: PayrollDb = payrollPrisma) => db.switchRegister.findFirst({ where: { orgId }, select: { id: true, month: true } });

/** The check as it stands: the test run read against the register stored now. */
export async function currentCheck(orgId: string, db: PayrollDb = payrollPrisma) {
  const [run, register] = await Promise.all([testRunOf(orgId, db), registerOf(orgId, db)]);
  return { run, view: shapeCheck(run, register) };
}

export function shapeCheck(run: any, register?: RegisterRef) {
  if (!run) return { run: null, differences: [], total: 0, open: 0, current: false, stale: false };
  const r = resultOf(run);
  const differences = r?.differences || [];
  const current = isCurrent(run, register);
  return {
    run: { id: run.id, number: run.number, month: r?.month || null, calculatedAt: run.calculatedAt, employeeCount: run.employeeCount, status: run.status },
    differences,
    total: differences.length,
    open: differences.filter((d) => !d.accepted).length,
    current,
    stale: Boolean(r) && !current,
  };
}

type Refusal = { status: number; error: string; code: string; issues?: unknown[] };

async function slipsOf(orgId: string, runId: string): Promise<SlipForCheck[]> {
  const slips = await payrollPrisma.salarySlip.findMany({ where: { orgId, runId, status: { not: 'CANCELLED' } }, include: { lines: true } });
  const people = await peoplePrisma.employee.findMany({ where: { orgId, id: { in: slips.map((s) => s.employeeId) } }, select: { id: true, name: true, code: true } });
  const byId = new Map(people.map((p) => [p.id, p]));
  return slips.map((s: any) => ({
    employeeId: s.employeeId,
    employeeCode: byId.get(s.employeeId)?.code ?? null,
    name: byId.get(s.employeeId)?.name || 'Unknown',
    gross: Number(s.grossEarnings),
    net: Number(s.netPay),
    lines: s.lines.map((l: any) => ({ code: l.componentCode, name: l.componentName, type: l.type, amount: Number(l.amount), fullAmount: l.fullAmount === null ? null : Number(l.fullAmount) })),
  }));
}

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** Create (or reuse) the test run for the register's month, calculate it and compare. */
export async function runSwitchCheck(req: Request): Promise<Refusal | ReturnType<typeof shapeCheck>> {
  const { accountId, orgId } = req.tenant!;
  const userId = req.auth!.userId;
  const register = await payrollPrisma.switchRegister.findFirst({ where: { accountId, orgId } });
  if (!register) return { status: 409, error: 'Upload the payslip register in the Salaries step first; the check compares CLOR with it.', code: 'NO_REGISTER' };
  const month = register.month;
  const start = `${month}-01`;

  const refusalFor = (number: string) => ({ status: 409, error: `Payroll ${number} already covers ${monthName(month)} in CLOR, so the check cannot run that month as a test. Cancel it, or ask CLOR support.`, code: 'MONTH_HAS_RUN' });
  let period = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, startDate: start, frequency: 'MONTHLY' }, orderBy: { createdAt: 'asc' } });
  if (!period) {
    period = await payrollPrisma.payrollPeriod.create({
      data: { accountId, orgId, name: `${monthName(month)} (move to CLOR check)`, startDate: start, endDate: lastDay(month), paymentDate: lastDay(month), frequency: 'MONTHLY', createdByUserId: userId },
    });
  }
  const p = period;
  /* Read before the lock: a transaction holds its connection, and the pool may be one. */
  const included = await eligibleEmployees(orgId, { periodStart: p.startDate, periodEnd: p.endDate });

  /* Under the switch lock: two checks at once make one test run, and an approval or undo at the same moment is seen. */
  let prepared: { run: any } | Refusal;
  try {
    prepared = await payrollPrisma.$transaction(async (tx) => {
      await takeSwitchLock(tx, orgId);
      /* Checked every time: a real regular payroll for the month means the test run would be counted beside it. */
      const real = await tx.payrollRun.findFirst({ where: { orgId, periodId: p.id, kind: 'REGULAR', switchTest: false, status: { not: 'CANCELLED' } }, select: { number: true } });
      if (real) return refusalFor(real.number);

      let run = await testRunOf(orgId, tx);
      /* A register uploaded again for another month: the old test run goes, cancelled as any run is. */
      if (run && run.periodId !== p.id) {
        if (!(await cancelRunInTx(tx, orgId, run.id, run.status))) throw new RunNotEditableError('The test run has just been changed. Run the check again.');
        run = null;
      }
      if (!run) {
        const count = await tx.payrollRun.count({ where: { orgId } });
        let n = count + 1;
        const numberOf = () => `SWITCH-${month.replace('-', '')}-${String(n).padStart(3, '0')}`;
        while (await tx.payrollRun.count({ where: { orgId, number: numberOf() } })) n += 1;
        run = await tx.payrollRun.create({
          data: { accountId, orgId, number: numberOf(), periodId: p.id, payrollDate: p.paymentDate || p.endDate, notes: 'Move to CLOR check: never paid.', status: 'DRAFT', switchTest: true, employeeCount: included.length, createdByUserId: userId },
        });
        if (included.length) {
          await tx.payrollRunEmployee.createMany({ data: included.map((p) => ({ accountId, orgId, runId: run!.id, employeeId: p.employee.id, inclusion: 'INCLUDED', state: 'PENDING' })) });
        }
      }
      return { run };
    }, { maxWait: 30_000, timeout: 60_000 });
  } catch (e) {
    if (e instanceof CarryTakenError || e instanceof RunBusyError || e instanceof RunNotEditableError) return { status: 409, error: e.message, code: (e as any).code || 'RUN_BUSY' };
    throw e;
  }
  if (!('run' in prepared)) return prepared;
  const run = prepared.run;

  try {
    const { issues } = await calculateRun(orgId, run.id, userId, { sideEffects: false });
    const errors = issues.filter((i) => i.severity === 'ERROR');
    if (errors.length) return { status: 409, error: `The test run has ${errors.length} problem${errors.length === 1 ? '' : 's'} to resolve before it can be calculated.`, code: 'RUN_HAS_ERRORS', issues };
  } catch (e) {
    if (e instanceof CarryTakenError || e instanceof RunBusyError || e instanceof RunNotEditableError || e instanceof RunSourcesMovedError) return { status: 409, error: e.message, code: (e as any).code };
    throw e;
  }

  const fresh = await payrollPrisma.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const differences = compareRegister(register.rows as RegisterRow[], await slipsOf(orgId, run.id)).map((d) => ({ ...d, accepted: null }));
  const result: CheckResult = { calculatedAt: fresh.calculatedAt!.toISOString(), month, registerId: register.id, differences };
  await payrollPrisma.payrollRun.updateMany({ where: { id: run.id, calculatedAt: fresh.calculatedAt }, data: { switchCheck: result as any } });
  await recordAudit(req, { entity: 'PAYROLL_RUN', entityId: run.id, action: 'SWITCH_CHECK', message: `Move to CLOR: check of ${monthName(month)} found ${differences.length} difference${differences.length === 1 ? '' : 's'}`, metadata: { differences: differences.length } });
  return shapeCheck(await payrollPrisma.payrollRun.findUniqueOrThrow({ where: { id: run.id } }), register);
}

export async function acceptDifference(req: Request, key: string, noteIn: unknown): Promise<Refusal | ReturnType<typeof shapeCheck>> {
  const { orgId } = req.tenant!;
  const note = String(noteIn ?? '').trim().slice(0, 300);
  if (!note) return { status: 400, error: 'Say why this difference stands. The note stays on record.', code: 'NOTE_NEEDED' };
  const { run, view } = await currentCheck(orgId);
  if (!run || !resultOf(run)) return { status: 409, error: 'Run the check first.', code: 'NO_CHECK' };
  if (!view.current) return { status: 409, error: 'The test run has been calculated again since this check. Run the check again.', code: 'CHECK_STALE' };
  const result = resultOf(run)!;
  const d = result.differences.find((x) => x.key === key);
  if (!d) return { status: 404, error: 'No such difference.', code: 'NOT_FOUND' };
  d.accepted = { note, userId: req.auth!.userId, at: new Date().toISOString() };
  const moved = await payrollPrisma.payrollRun.updateMany({ where: { id: run.id, calculatedAt: run.calculatedAt }, data: { switchCheck: result as any } });
  if (!moved.count) return { status: 409, error: 'The test run has just been calculated again. Reload it.', code: 'CHECK_STALE' };
  await recordAudit(req, { entity: 'PAYROLL_RUN', entityId: run.id, action: 'SWITCH_DIFFERENCE_ACCEPTED', message: `Move to CLOR: ${d.name}, ${d.componentName} difference of ₹${d.difference} accepted: ${note}`, metadata: { key, note } });
  return (await currentCheck(orgId)).view;
}

const switchFlags = async (orgId: string, db: PayrollDb = payrollPrisma) => {
  const row = await db.payrollSetting.findUnique({ where: { orgId }, select: { switchState: true } });
  return ((row?.switchState as any) || {}) as { registerStored?: boolean };
};
/**
 * Why a real payroll cannot be approved yet because of the switch, or null.
 * Only the company's first regular payroll waits (R12): an extra pay run or a
 * full and final does not. Companies that never stored a register get null.
 * Inside a transaction (db) the test run's staleness is not read again: pass
 * stale: false there, having asked once outside.
 */
export async function switchApprovalRefusal(orgId: string, kind: string, db: PayrollDb = payrollPrisma, opts: { stale?: boolean } = {}): Promise<{ error: string; code: string } | null> {
  if (kind !== 'REGULAR') return null;
  if (!(await switchFlags(orgId, db)).registerStored) return null;
  if (await approvedRegularRunExists(orgId, db)) return null;
  const { run, view } = await currentCheck(orgId, db);
  if (view.current && opts.stale !== false && run && (await runStale(orgId, run))) {
    return { error: 'Not ready to approve. Something the test run on Move your payroll to CLOR was worked out from has changed since. Run the check again.', code: 'SWITCH_CHECK_NEEDED' };
  }
  if (!view.current) {
    return { error: 'Not ready to approve. This is your first payroll in CLOR: open Move your payroll to CLOR and run the check against your last payslip register first.', code: 'SWITCH_CHECK_NEEDED' };
  }
  if (view.open) {
    return { error: `Not ready to approve. The check on Move your payroll to CLOR has ${view.open} open difference${view.open === 1 ? '' : 's'}. Fix each one, or accept it with a note.`, code: 'SWITCH_CHECK_OPEN' };
  }
  return null;
}

/** After a real regular payroll is approved: no step can be undone, so earlier values go (KTD3), and the stored register is no longer needed (KTD9). */
export async function afterFirstApproval(run: { accountId: string; orgId: string; kind: string; switchTest?: boolean }, userId: string) {
  if (run.kind !== 'REGULAR' || run.switchTest) return;
  await purgeClosedSnapshots(run.accountId, run.orgId, { all: true });
  if (!(await switchFlags(run.orgId)).registerStored) return;
  await payrollPrisma.switchRegister.deleteMany({ where: { orgId: run.orgId } });
  await setSwitchFlags(run.accountId, run.orgId, userId, { registerStored: false });
}
