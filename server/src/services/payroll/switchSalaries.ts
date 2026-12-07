import type { Request } from 'express';

import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { round2 } from '../../utils/money.js';
import { calculateStructure } from './engine/calculator.js';
import { minimumWageCheck } from './minimumWage.js';
import { ownPayRefusal } from './ownPay.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE } from './guards.js';
import { toEngineComponents } from './structureEngine.js';
import { recordSwitchBatch, registerSwitchRestore, setSwitchFlags, type CreatedRef, type Skipped, type UpdatedRef } from './switchUndo.js';

/**
 * The Salaries step of Move your payroll to CLOR (plan U4, R3, R7, R8, KTD7,
 * KTD8, KTD9).
 *
 * Salaries are built from last month's payslip register. For each earning,
 * CLOR looks for one share that most people's amounts follow (a share of
 * monthly CTC, which is the register's gross, or for an allowance a share of
 * basic) and suggests it as the rule. The user confirms or rejects each rule.
 * People a confirmed rule does not reproduce, and everyone on a component with
 * no rule, get their register amount set on their own assignment (KTD8), so
 * the structure, previewed, pays each person what the register shows.
 *
 * Only earnings make the structure. Deductions and employer contributions in
 * the register (PF, ESI, PT, TDS) are worked out by CLOR's statutory rules; the
 * register's figures for them are kept for the check step.
 *
 * Nothing is saved by the preview. The commit makes one structure, an
 * assignment per person, the per-person amounts, and stores the register's
 * mapped pay columns only (KTD9); the browser drops PAN, bank and unmapped
 * columns before upload, and the server keeps only component codes, gross and
 * net in any case.
 */

/** A rule is suggested when it reproduces at least this share of people's amounts. */
export const SUGGEST_SHARE = 0.8;
/** A rule reproduces an amount when it comes within a rupee of it (rounding). */
const FIT_RUPEES = 1;
export const STRUCTURE_NAME = 'Moved from previous payroll';

export type RegisterRow = { employeeCode: string; lines: Record<string, number>; gross?: number | null; net?: number | null };
export type RuleBase = 'MONTHLY_CTC' | 'BASIC';
export type Suggestion = {
  componentCode: string;
  name: string;
  rule: { method: 'PERCENTAGE'; percentage: number; base: RuleBase } | null;
  fits: number;
  of: number;
  differ: Array<{ employeeId: string; name: string; code: string; register: number; byRule: number }>;
};
type Person = { employeeId: string; name: string; code: string; gross: number; lines: Record<string, number> };

const amountOf = (p: Person, code: string) => Number(p.lines[code]) || 0;
const baseOf = (p: Person, base: RuleBase) => (base === 'BASIC' ? amountOf(p, 'BASIC') : p.gross);
const byRule = (p: Person, base: RuleBase, pct: number) => Math.round((baseOf(p, base) * pct) / 100);

/** The most frequent values, most frequent first. */
function modes(values: number[], take: number) {
  const n = new Map<number, number>();
  for (const v of values) n.set(v, (n.get(v) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, take).map(([v]) => v);
}

/**
 * For each earning, the share most people follow, if enough do. Pure, so the
 * suggestion can be tested on fixed registers.
 */
export function suggestRules(people: Person[], earnings: Array<{ code: string; name: string }>): Suggestion[] {
  const hasBasic = people.some((p) => amountOf(p, 'BASIC') > 0);
  const out: Suggestion[] = [];
  for (const e of earnings) {
    const code = e.code.toUpperCase();
    if (!people.some((p) => code in p.lines)) continue;
    const bases: RuleBase[] = code !== 'BASIC' && hasBasic ? ['BASIC', 'MONTHLY_CTC'] : ['MONTHLY_CTC'];
    let best: { base: RuleBase; pct: number; fits: number } | null = null;
    for (const base of bases) {
      const shares = people.filter((p) => baseOf(p, base) > 0 && amountOf(p, code) > 0).map((p) => (amountOf(p, code) / baseOf(p, base)) * 100);
      const candidates = [...modes(shares.map((s) => Math.round(s * 100) / 100), 3), ...modes(shares.map((s) => Math.round(s)), 1)];
      for (const pct of candidates) {
        if (!(pct > 0)) continue;
        const fits = people.filter((p) => Math.abs(byRule(p, base, pct) - amountOf(p, code)) <= FIT_RUPEES).length;
        if (!best || fits > best.fits) best = { base, pct, fits };
      }
    }
    if (best && people.length && best.fits >= SUGGEST_SHARE * people.length) {
      const { base, pct } = best;
      out.push({
        componentCode: code,
        name: e.name,
        rule: { method: 'PERCENTAGE', percentage: pct, base },
        fits: best.fits,
        of: people.length,
        differ: people
          .filter((p) => Math.abs(byRule(p, base, pct) - amountOf(p, code)) > FIT_RUPEES)
          .map((p) => ({ employeeId: p.employeeId, name: p.name, code: p.code, register: amountOf(p, code), byRule: byRule(p, base, pct) })),
      });
    } else {
      out.push({ componentCode: code, name: e.name, rule: null, fits: 0, of: people.length, differ: [] });
    }
  }
  return out;
}

/* ---------------------------------------------------------------------- */

export type ConfirmedRule = { componentCode: string; accepted: boolean };
type RowResult = {
  row: number;
  ok: boolean;
  employeeCode: string;
  name?: string;
  error?: string;
  registerGross?: number;
  clorGross?: number;
  lines?: Array<{ code: string; register: number; clor: number }>;
  matches?: boolean;
  ownAmounts?: string[];
  minimumWage?: { message: string; minimum: number; pays: number } | null;
};

const monthOk = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

type Refusal = { status: number; error: string; code?: string };

/** Everything the preview and the commit share: people found, rules worked out, each person computed through the engine. */
async function work(req: Request, input: { registerRows: unknown; month: unknown; rules?: ConfirmedRule[] }): Promise<Refusal | any> {
  const { orgId } = req.tenant!;
  if (!monthOk(input.month)) return { status: 400, error: "Say which month the register is for, as YYYY-MM." };
  const month = input.month;
  const raw = Array.isArray(input.registerRows) ? input.registerRows : [];
  if (!raw.length) return { status: 400, error: 'The register has no rows.' };
  if (raw.length > 2000) return { status: 400, error: 'Bring in up to 2,000 people at a time.' };

  /* Only component amounts, gross and net are read from a row: anything else sent is dropped here too. */
  const rows: RegisterRow[] = raw.map((r: any) => ({
    employeeCode: String(r?.employeeCode ?? '').trim(),
    lines: Object.fromEntries(
      Object.entries(r?.lines && typeof r.lines === 'object' ? r.lines : {})
        .map(([k, v]) => [String(k).trim().toUpperCase(), Number(String(v).replace(/[,₹\s]/g, ''))] as const)
        .filter(([k, v]) => k && Number.isFinite(v))
    ),
    gross: r?.gross == null || r.gross === '' ? null : Number(String(r.gross).replace(/[,₹\s]/g, '')),
    net: r?.net == null || r.net === '' ? null : Number(String(r.net).replace(/[,₹\s]/g, '')),
  }));

  const codes = [...new Set(rows.flatMap((r) => Object.keys(r.lines)))];
  const components = await payrollPrisma.salaryComponent.findMany({ where: { orgId, code: { in: codes } } });
  const byCode = new Map(components.map((c) => [c.code.toUpperCase(), c]));
  const unknown = codes.filter((c) => !byCode.has(c));
  if (unknown.length) return { status: 400, error: `No salary component with code ${unknown.join(', ')}. Pair those columns with a component, or leave them out.`, code: 'UNKNOWN_COMPONENT' };
  const earnings = components
    .filter((c) => c.type === 'EARNING' && c.calculationMethod !== 'STATUTORY')
    .sort((a, b) => (a.code.toUpperCase() === 'BASIC' ? -1 : b.code.toUpperCase() === 'BASIC' ? 1 : a.displayOrder - b.displayOrder));
  const earningCodes = new Set(earnings.map((c) => c.code.toUpperCase()));

  const empCodes = [...new Set(rows.map((r) => r.employeeCode).filter(Boolean))];
  const employees = await peoplePrisma.employee.findMany({ where: { orgId, code: { in: empCodes } }, select: { id: true, name: true, code: true, userId: true, dateOfJoining: true, branchId: true } });
  const byEmp = new Map(employees.map((e) => [e.code!, e]));

  const results: RowResult[] = [];
  const people: Array<Person & { row: number; branchId: string | null; dateOfJoining: string | null; registerGross: number; net: number | null; allLines: Record<string, number> }> = [];
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const row = i + 1;
    if (!r.employeeCode) return results.push({ row, ok: false, employeeCode: '', error: 'No employee code on this row.' });
    const e = byEmp.get(r.employeeCode);
    if (!e) return results.push({ row, ok: false, employeeCode: r.employeeCode, error: `No employee with code ${r.employeeCode}. Bring them in at the People step first.` });
    if (seen.has(e.id)) return results.push({ row, ok: false, employeeCode: r.employeeCode, name: e.name, error: 'This person is on the register twice; only the first row is used.' });
    seen.add(e.id);
    const earned = Object.fromEntries(Object.entries(r.lines).filter(([k]) => earningCodes.has(k)));
    const sum = round2(Object.values(earned).reduce((s, v) => s + v, 0));
    const gross = r.gross != null && Number.isFinite(r.gross) && r.gross > 0 ? round2(r.gross) : sum;
    if (!(gross > 0)) return results.push({ row, ok: false, employeeCode: r.employeeCode, name: e.name, error: 'No gross pay on this row.' });
    people.push({ row, employeeId: e.id, name: e.name, code: r.employeeCode, gross, lines: earned, branchId: e.branchId ?? null, dateOfJoining: e.dateOfJoining ?? null, registerGross: gross, net: r.net ?? null, allLines: r.lines });
  });

  const suggestions = suggestRules(people, earnings.map((c) => ({ code: c.code.toUpperCase(), name: c.name })));
  /* A rule is used only when confirmed; with no answer yet, every suggestion is shown as suggested and applied in the preview. */
  const answer = new Map((input.rules || []).map((r) => [String(r.componentCode).toUpperCase(), !!r.accepted]));
  const used = new Map(suggestions.filter((s) => s.rule && (answer.get(s.componentCode) ?? !input.rules)).map((s) => [s.componentCode, s]));

  const lines = earnings
    .filter((c) => suggestions.some((s) => s.componentCode === c.code.toUpperCase()))
    .map((c, i) => {
      const s = used.get(c.code.toUpperCase());
      return {
        componentId: c.id,
        calculationMethod: s ? 'PERCENTAGE' : 'FIXED',
        amount: s ? null : 0,
        percentage: s ? s.rule!.percentage : null,
        formula: null,
        calculationBase: s ? s.rule!.base : null,
        isBalancing: false,
        displayOrder: i + 1,
      };
    });
  const { engine } = toEngineComponents(lines as any, components);

  const [rates, profiles] = await Promise.all([
    payrollPrisma.payrollMinimumWage.findMany({ where: { orgId, deletedAt: null } }),
    payrollPrisma.employeePayrollProfile.findMany({ where: { orgId, employeeId: { in: people.map((p) => p.employeeId) } }, select: { employeeId: true, professionalTaxState: true, minimumWageZone: true, skillLevel: true } }),
  ]);
  const profileOf = new Map(profiles.map((p) => [p.employeeId, p]));
  const from = `${month}-01`;

  const plan: Array<{ person: (typeof people)[number]; own: Record<string, number>; effectiveFrom: string }> = [];
  for (const p of people) {
    const own: Record<string, number> = {};
    for (const code of Object.keys(p.lines).concat(lines.map((l) => byIdCode(components, l.componentId)))) {
      const s = used.get(code);
      if (!s || s.differ.some((d) => d.employeeId === p.employeeId)) own[code] = amountOf(p, code);
    }
    const result = calculateStructure(engine, { annualCtc: p.gross * 12, periodsPerYear: 12, workingDays: 30, payableDays: 30, lwpDays: 0, assignmentAmounts: own });
    const out = engine.map((c) => ({ code: c.code.toUpperCase(), register: amountOf(p, c.code.toUpperCase()), clor: result.lines.find((l) => l.code === c.code)?.amount ?? 0 }));
    const prof = profileOf.get(p.employeeId);
    const mw = rates.length && prof ? minimumWageCheck({ rows: rates, state: prof.professionalTaxState, zone: prof.minimumWageZone, skill: prof.skillLevel, onDate: from, wages: result.gratuityWage, gross: result.grossEarnings }) : null;
    const effectiveFrom = p.dateOfJoining && p.dateOfJoining > from ? p.dateOfJoining : from;
    results.push({
      row: p.row,
      ok: true,
      employeeCode: p.code,
      name: p.name,
      registerGross: p.registerGross,
      clorGross: result.grossEarnings,
      lines: out,
      matches: out.every((l) => Math.abs(l.register - l.clor) <= FIT_RUPEES) && Math.abs(result.grossEarnings - p.registerGross) <= FIT_RUPEES,
      ownAmounts: Object.keys(own),
      minimumWage: mw?.below ? { message: mw.message, minimum: mw.minimum, pays: mw.pays } : null,
    });
    plan.push({ person: p, own, effectiveFrom });
  }
  results.sort((a, b) => a.row - b.row);
  return { month, suggestions, results, plan, lines, components, rows, people };
}

function byIdCode(components: Array<{ id: string; code: string }>, id: string) {
  return components.find((c) => c.id === id)!.code.toUpperCase();
}

const publicPart = (w: any) => ({
  month: w.month,
  suggestions: w.suggestions,
  results: w.results,
  ok: w.results.filter((r: RowResult) => r.ok).length,
  failed: w.results.filter((r: RowResult) => !r.ok).length,
  belowMinimumWage: w.results.filter((r: RowResult) => r.minimumWage).length,
});

export async function previewSwitchSalaries(req: Request, input: { registerRows: unknown; month: unknown; rules?: ConfirmedRule[] }) {
  const w = await work(req, input);
  if ('status' in w) return w as Refusal;
  return publicPart(w);
}

export async function commitSwitchSalaries(req: Request, input: { registerRows: unknown; month: unknown; rules: ConfirmedRule[]; dryRun?: boolean }) {
  const { accountId, orgId } = req.tenant!;
  const userId = req.auth!.userId;
  const w = await work(req, input);
  if ('status' in w) return w as Refusal;
  const out = publicPart(w);
  const from = `${w.month}-01`;

  const taken = await payrollPrisma.salaryStructure.findFirst({ where: { orgId, name: STRUCTURE_NAME, effectiveFrom: from }, select: { id: true } });
  if (taken) return { status: 409, error: `Salaries for ${w.month} were already built from a register. Undo that step first to build them again.`, code: 'ALREADY_BUILT' };

  /* Nobody sets their own pay (audit 7 Nov 2026, #6). */
  const own = (await peoplePrisma.employee.findMany({ where: { orgId, userId, id: { in: w.plan.map((x: any) => x.person.employeeId) } }, select: { id: true } })).map((e) => e.id);
  for (const id of own) {
    const refused = await ownPayRefusal(req, id, { what: 'salary', does: 'set it', module: PAYROLL_MODULE, resource: PAYROLL_RESOURCE.assignments, action: 'CREATE', entity: 'PAYROLL_SALARY_ASSIGNMENT' });
    if (!refused) continue;
    const r = out.results.find((x: RowResult) => w.plan.some((p: any) => p.person.employeeId === id && p.person.row === x.row));
    if (r) Object.assign(r, { ok: false, error: refused.body.error });
    w.plan = w.plan.filter((p: any) => p.person.employeeId !== id);
  }
  const existing = await payrollPrisma.salaryAssignment.findMany({ where: { orgId, employeeId: { in: w.plan.map((x: any) => x.person.employeeId) }, status: { not: 'CANCELLED' } } });
  w.plan = w.plan.filter((p: any) => {
    const clash = existing.find((a) => a.employeeId === p.person.employeeId && a.effectiveFrom >= p.effectiveFrom);
    if (!clash) return true;
    const r = out.results.find((x: RowResult) => x.row === p.person.row);
    if (r) Object.assign(r, { ok: false, error: `${p.person.name} already has a salary starting on ${clash.effectiveFrom}.` });
    return false;
  });
  out.ok = out.results.filter((r: RowResult) => r.ok).length;
  out.failed = out.results.filter((r: RowResult) => !r.ok).length;

  if (input.dryRun) return { ...out, dryRun: true, batchId: null };
  if (!w.plan.length) return { status: 400, error: 'No row of the register can be saved.', code: 'NOTHING_TO_SAVE', ...out } as any;


  const createdIds: CreatedRef[] = [];
  const updated: UpdatedRef[] = [];
  await payrollPrisma.$transaction(async (tx) => {
    const structure = await tx.salaryStructure.create({
      data: {
        accountId,
        orgId,
        name: STRUCTURE_NAME,
        frequency: 'MONTHLY',
        effectiveFrom: from,
        status: 'ACTIVE',
        description: `Built from the ${w.month} payslip register.`,
        createdByUserId: userId,
        components: { create: w.lines.map((l: any) => ({ accountId, orgId, ...l })) },
      },
    });
    createdIds.push({ table: 'SalaryStructure', id: structure.id, updatedAt: structure.updatedAt.toISOString() });
    const codeToId = new Map(w.components.map((c: any) => [c.code.toUpperCase(), c.id]));
    for (const p of w.plan) {
      const previous = await tx.salaryAssignment.findFirst({ where: { orgId, employeeId: p.person.employeeId, status: 'ACTIVE', effectiveFrom: { lt: p.effectiveFrom } }, orderBy: { effectiveFrom: 'desc' } });
      if (previous) {
        const closed = await tx.salaryAssignment.update({ where: { id: previous.id }, data: { effectiveTo: dayBefore(p.effectiveFrom), status: 'SUPERSEDED' } });
        updated.push({ table: 'SalaryAssignment', id: previous.id, before: { effectiveTo: previous.effectiveTo, status: previous.status }, updatedAt: closed.updatedAt.toISOString() });
      }
      const a = await tx.salaryAssignment.create({
        data: {
          accountId,
          orgId,
          branchId: p.person.branchId,
          employeeId: p.person.employeeId,
          structureId: structure.id,
          effectiveFrom: p.effectiveFrom,
          annualCtc: round2(p.person.gross * 12),
          monthlyCtc: p.person.gross,
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      });
      createdIds.push({ table: 'SalaryAssignment', id: a.id, updatedAt: a.updatedAt.toISOString() });
      for (const [code, amount] of Object.entries(p.own as Record<string, number>)) {
        const row = await tx.salaryAssignmentAmount.create({ data: { accountId, orgId, assignmentId: a.id, componentId: codeToId.get(code) as string, componentCode: code, monthlyAmount: amount } });
        createdIds.push({ table: 'SalaryAssignmentAmount', id: row.id });
      }
    }
    /* The register: mapped pay columns only, for the people saved. One per company; an earlier one is replaced. */
    const saved = new Set(w.plan.map((p: any) => p.person.employeeId));
    const stored = w.people
      .filter((p: any) => saved.has(p.employeeId))
      .map((p: any) => ({ employeeId: p.employeeId, employeeCode: p.code, lines: p.allLines, gross: p.registerGross, net: p.net }));
    await tx.switchRegister.deleteMany({ where: { orgId } });
    const reg = await tx.switchRegister.create({ data: { accountId, orgId, month: w.month, rows: stored } });
    createdIds.push({ table: 'SwitchRegister', id: reg.id });
  }, { timeout: 60_000 });

  await setSwitchFlags(accountId, orgId, userId, { registerStored: true, registerMonth: w.month });
  const batch = await recordSwitchBatch(req, { kind: 'salaries', createdIds, updated });
  return { ...out, dryRun: false, batchId: batch.id };
}

/*
 * Undo: the per-person amounts, the assignments and the structure this step
 * made are removed (an assignment or structure changed since is left and
 * listed), earlier salaries it closed are reopened, and the stored register
 * goes.
 */
const EDITED = 'Changed by someone after the import; left as it is.';
registerSwitchRestore('salaries', async ({ accountId, orgId, createdIds, updated, userId }) => {
  const skipped: Skipped[] = [];
  let removed = 0;
  let restored = 0;
  const refs = createdIds.filter((c): c is { id: string; updatedAt?: string; table?: string } => typeof c !== 'string');
  const of = (t: string) => refs.filter((c) => c.table === t);
  const amounts = of('SalaryAssignmentAmount').map((c) => c.id);
  if (amounts.length) removed += (await payrollPrisma.salaryAssignmentAmount.deleteMany({ where: { orgId, id: { in: amounts } } })).count;
  for (const c of of('SalaryAssignment')) {
    const r = await payrollPrisma.salaryAssignment.deleteMany({ where: { id: c.id, orgId, ...(c.updatedAt ? { updatedAt: new Date(c.updatedAt) } : {}) } });
    if (r.count) {
      removed++;
      await payrollPrisma.salaryAssignmentAmount.deleteMany({ where: { orgId, assignmentId: c.id } });
    } else skipped.push({ table: 'SalaryAssignment', id: c.id, reason: EDITED });
  }
  for (const c of of('SalaryStructure')) {
    const left = await payrollPrisma.salaryAssignment.count({ where: { orgId, structureId: c.id } });
    const r = left ? { count: 0 } : await payrollPrisma.salaryStructure.deleteMany({ where: { id: c.id, orgId, ...(c.updatedAt ? { updatedAt: new Date(c.updatedAt) } : {}) } });
    if (r.count) removed++;
    else skipped.push({ table: 'SalaryStructure', id: c.id, reason: left ? 'Someone is still on it; left as it is.' : EDITED });
  }
  for (const u of updated) {
    if (u.table !== 'SalaryAssignment') continue;
    const r = await payrollPrisma.salaryAssignment.updateMany({ where: { id: u.id, orgId, updatedAt: new Date(u.updatedAt) }, data: { effectiveTo: (u.before.effectiveTo as string | null) ?? null, status: String(u.before.status || 'ACTIVE') } });
    if (r.count) restored++;
    else skipped.push({ table: u.table, id: u.id, reason: EDITED });
  }
  const reg = of('SwitchRegister').map((c) => c.id);
  if (reg.length) {
    const r = await payrollPrisma.switchRegister.deleteMany({ where: { orgId, id: { in: reg } } });
    if (r.count) {
      removed += r.count;
      await setSwitchFlags(accountId, orgId, userId, { registerStored: false, registerMonth: null });
    }
  }
  return { restored, removed, skipped };
});
