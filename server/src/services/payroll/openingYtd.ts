import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { round2 } from '../../utils/money.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { anotherApproverExists } from '../makerChecker.js';
import { permKey } from '../../constants/permissionCatalog.js';
import { PermissionAction } from '../../constants/enums.js';
import { recordAudit } from '../auditTrail.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE } from './guards.js';

/**
 * Opening year-to-date figures (audit 7 Nov 2026, #2).
 *
 * A company that starts its payroll on CLOR in October has already paid its
 * people for April to September somewhere else. Income tax for the rest of the
 * year is the year's tax less what was deducted so far, spread over the months
 * left (statutory/engine.ts). Without those six months, CLOR projects the year
 * as six months of pay and deducts too little every month, and Form 16 shows
 * half a year. These rows are those months, one per person per financial year.
 *
 * Only this company's pay: a previous employer's goes in Form 12B on the
 * declaration (taxDeclaration.ts), and is added there.
 *
 * A company that only began paying salaries this year has nothing to bring
 * in; the owner says so once for the year (PayrollSetting.firstPayrollYear).
 */

export type Opening = {
  grossPay: number;
  taxablePay: number;
  tds: number;
  professionalTax: number;
  employeePf: number;
  /** Basic and DA: HRA exemption and the employer NPS limit (review of #146, 4). */
  basicDa: number;
  hraReceived: number;
  /** Inside taxable pay, as on a payslip (taxablePay.ts); deducted again under 80CCD(2). */
  employerNps: number;
  throughMonth: string | null;
  note: string | null;
};

export const OPENING_FIELDS = ['grossPay', 'taxablePay', 'tds', 'professionalTax', 'employeePf', 'basicDa', 'hraReceived', 'employerNps'] as const;

export class OpeningError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const num = (v: unknown) => round2(Number(v) || 0);

/** A removed row (deletedAt) reads as none. */
export const shapeOpening = (row: any): Opening | null =>
  row && !row.deletedAt
    ? {
        grossPay: num(row.grossPay),
        taxablePay: num(row.taxablePay),
        tds: num(row.tds),
        professionalTax: num(row.professionalTax),
        employeePf: num(row.employeePf),
        basicDa: num(row.basicDa),
        hraReceived: num(row.hraReceived),
        employerNps: num(row.employerNps),
        throughMonth: row.throughMonth || null,
        note: row.note || null,
      }
    : null;

/** Each person's opening figures for a financial year ("2026-27"). */
export async function openingFor(orgId: string, financialYear: string, employeeIds: string[]) {
  const out = new Map<string, Opening>();
  if (!employeeIds.length) return out;
  const rows = await payrollPrisma.payrollOpeningYtd.findMany({ where: { orgId, financialYear, employeeId: { in: employeeIds }, deletedAt: null } });
  for (const r of rows) out.set(r.employeeId, shapeOpening(r)!);
  return out;
}

/** The owner's "first year of paying salaries", if it is this financial year. */
export async function firstPayrollYearOf(orgId: string) {
  const row = await payrollPrisma.payrollSetting.findUnique({
    where: { orgId },
    select: { firstPayrollYear: true, firstPayrollYearReason: true, firstPayrollYearBy: true, firstPayrollYearAt: true },
  });
  return row?.firstPayrollYear
    ? { financialYear: row.firstPayrollYear, reason: row.firstPayrollYearReason || '', userId: row.firstPayrollYearBy || null, at: row.firstPayrollYearAt || null }
    : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * The month the figures run to, however a spreadsheet wrote it back: "2026-09",
 * "Sep 2026", "September 2026", "Sep-26", "09/2026", "9/2026". A spreadsheet
 * turns a typed 2026-09 into a date and saves it as one of the others.
 */
export function parseThroughMonth(raw: unknown): string | null {
  const s = String(raw ?? '').trim().replace(/^'/, '');
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /^([A-Za-z]{3,9})[\s\-/.,]+(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const i = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (i >= 0) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(i + 1).padStart(2, '0')}`;
  }
  return 'BAD';
}

/** "2026-09" as the template writes it: words, which a spreadsheet leaves alone more often than digits. */
export const throughWords = (ym: string | null | undefined) => (ym && /^\d{4}-\d{2}$/.test(ym) ? `${MONTHS[Number(ym.slice(5, 7)) - 1].replace(/^./, (c) => c.toUpperCase())} ${ym.slice(0, 4)}` : '');

/**
 * Checks one set of figures. Plain words for whoever typed them: tax cannot
 * exceed the pay it came out of; taxable pay cannot exceed gross plus employer
 * NPS (which is taxable pay without being paid to the person).
 */
export function checkOpening(input: Record<string, unknown>, financialYear: string): Opening {
  const out: any = {};
  for (const f of OPENING_FIELDS) {
    const raw = input[f];
    const v = raw === '' || raw === null || raw === undefined ? 0 : Number(String(raw).replace(/[,₹\s]/g, ''));
    if (!Number.isFinite(v) || v < 0) throw new OpeningError(400, 'BAD_AMOUNT', `${LABEL[f]} must be an amount of zero or more.`);
    if (v > 1e9) throw new OpeningError(400, 'BAD_AMOUNT', `${LABEL[f]} is more than anyone is paid in a year.`);
    out[f] = round2(v);
  }
  /* Left blank, taxable pay is the gross (and employer NPS): most salary is taxable, and a blank must not read as "none of it was". */
  const blankTaxable = input.taxablePay === '' || input.taxablePay === null || input.taxablePay === undefined;
  if (blankTaxable) out.taxablePay = round2(out.grossPay + out.employerNps);
  if (out.taxablePay > round2(out.grossPay + out.employerNps)) {
    throw new OpeningError(400, 'TAXABLE_OVER_GROSS', out.employerNps ? 'Taxable pay cannot be more than the gross pay and employer NPS together.' : 'Taxable pay cannot be more than the gross pay it is part of (plus employer NPS, if any was paid).');
  }
  if (out.tds > out.grossPay) throw new OpeningError(400, 'TDS_OVER_GROSS', 'Income tax deducted cannot be more than the gross pay it came out of.');
  if (round2(out.basicDa + out.hraReceived) > out.grossPay) throw new OpeningError(400, 'PARTS_OVER_GROSS', 'Basic and DA, with HRA, cannot be more than the gross pay they are part of.');
  const through = parseThroughMonth(input.throughMonth);
  if (through) {
    const start = Number(financialYear.slice(0, 4));
    const ok = through !== 'BAD' && through >= `${start}-04` && through <= `${start + 1}-03`;
    if (!ok) throw new OpeningError(400, 'BAD_MONTH', `The month the figures run to must be inside ${financialYear}, such as Sep ${start} or ${start}-09.`);
  }
  out.throughMonth = through || null;
  out.note = String(input.note || '').trim().slice(0, 300) || null;
  return out;
}

const LABEL: Record<(typeof OPENING_FIELDS)[number], string> = {
  grossPay: 'Gross pay',
  taxablePay: 'Taxable pay',
  tds: 'Income tax deducted',
  professionalTax: 'Professional tax',
  employeePf: 'Employee PF',
  basicDa: 'Basic and DA',
  hraReceived: 'HRA received',
  employerNps: 'Employer NPS',
};

/** RFC 4180: commas, quotes ("" inside quotes) and line breaks inside quoted cells. */
export function csvRecords(text: string): { cells: string[]; line: number }[] {
  const out: { cells: string[]; line: number }[] = [];
  const s = String(text || '').replace(/^﻿/, '');
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    row.push(cur.trim());
    if (row.some((c) => c !== '')) out.push({ cells: row, line: rowLine });
    row = [];
    cur = '';
  };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line += 1;
        cur += ch;
      }
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      endRow();
      line += 1;
      rowLine = line;
    } else cur += ch;
  }
  if (cur !== '' || row.length) endRow();
  return out;
}

/**
 * A CSV of opening figures: a header row, then one row per person. The person
 * is found by employee code (any case). Columns, in any order and case:
 * code, gross, taxable, tds, pt, pf, basic, hra, nps, through (optional), note (optional).
 * Every row is checked before any is saved; one bad row saves nothing.
 */
export function parseOpeningCsv(text: string) {
  const records = csvRecords(text);
  if (records.length < 2) throw new OpeningError(400, 'EMPTY_CSV', 'The file has no rows under its header.');
  if (records.length > 2001) throw new OpeningError(400, 'TOO_MANY_ROWS', 'Up to 2,000 people at a time.');
  const ALIASES: Record<string, string> = {
    code: 'code', 'employee code': 'code', employee: 'code',
    gross: 'grossPay', 'gross pay': 'grossPay',
    taxable: 'taxablePay', 'taxable pay': 'taxablePay',
    tds: 'tds', 'income tax': 'tds',
    pt: 'professionalTax', 'professional tax': 'professionalTax',
    pf: 'employeePf', 'employee pf': 'employeePf',
    basic: 'basicDa', 'basic and da': 'basicDa', 'basic da': 'basicDa', 'basic+da': 'basicDa',
    hra: 'hraReceived', 'hra received': 'hraReceived',
    nps: 'employerNps', 'employer nps': 'employerNps',
    through: 'throughMonth', 'through month': 'throughMonth',
    note: 'note',
  };
  const header = records[0].cells.map((h) => ALIASES[h.toLowerCase().replace(/\s+/g, ' ')] || '');
  if (!header.includes('code')) throw new OpeningError(400, 'NO_CODE_COLUMN', 'The header needs a "code" column with each person’s employee code.');
  if (!header.includes('grossPay')) throw new OpeningError(400, 'NO_GROSS_COLUMN', 'The header needs a "gross" column.');
  return records.slice(1).map((r) => {
    const row: Record<string, string> = {};
    r.cells.forEach((v, j) => {
      if (header[j]) row[header[j]] = v;
    });
    return { line: r.line, ...row };
  });
}

/* ---------------------------------------------------------------------- */
/* The import core: CSV records or mapped JSON rows, with a dry run.       */
/* The CSV route (payrollTaxDeclarations.ts) and the move-to-CLOR path's   */
/* year-to-date step (payrollSwitch.ts) both use it.                       */
/* ---------------------------------------------------------------------- */

/** One person's figures for the year, created or put over what was there. */
export async function saveOpening(req: any, employeeId: string, financialYear: string, figures: Opening, db: any = payrollPrisma) {
  const { accountId, orgId } = req.tenant;
  const where = { orgId_employeeId_financialYear: { orgId, employeeId, financialYear } };
  const before = await db.payrollOpeningYtd.findUnique({ where });
  /* updatedAt from this clock, as calculatedAt is: runStale compares the two. */
  const updatedAt = new Date();
  const row = await db.payrollOpeningYtd.upsert({
    where,
    create: { accountId, orgId, employeeId, financialYear, ...figures, createdByUserId: req.auth.userId, updatedByUserId: req.auth.userId, updatedAt },
    update: { ...figures, deletedAt: null, updatedByUserId: req.auth.userId, updatedAt },
  });
  return { before: shapeOpening(before), beforeRow: before, row };
}

export type OpeningRowResult = {
  row: number;
  ok: boolean;
  employeeId: string | null;
  name: string | null;
  code: string | null;
  /** add: nothing was entered for the year; change: figures already there are replaced. */
  action?: 'add' | 'change';
  figures?: Opening;
  error?: string;
};

/** Raw before values as the ytd undo (switchUndo.ts) writes them back. */
const SNAPSHOT_FIELDS = [...OPENING_FIELDS, 'throughMonth', 'note', 'deletedAt'] as const;
const snapshot = (row: any) => {
  const out: Record<string, unknown> = {};
  for (const f of SNAPSHOT_FIELDS) {
    const v = row[f];
    out[f] = v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : typeof v === 'object' ? String(v) : v;
  }
  return out;
};

const monthWords = (ym: string) => throughWords(ym) || ym;

/**
 * Checks every row, then — unless a dry run, or any row is wrong — saves them
 * all in one transaction. One wrong row saves nothing.
 *
 * `beforeMonth`: a payslip register for this month is stored (plan R14), so
 * totals must run through the month before it. `requireThrough`: the month the
 * totals run to must be given (the move-to-CLOR path, so the first run knows
 * where the earlier pay stops).
 */
export async function importOpening(
  req: any,
  opts: { rows: Array<Record<string, unknown> & { line?: number }>; financialYear: string; dryRun?: boolean; beforeMonth?: string | null; requireThrough?: boolean }
) {
  const { accountId, orgId } = req.tenant;
  const { financialYear } = opts;
  const profiles = await payrollPrisma.employeePayrollProfile.findMany({ where: { accountId, orgId }, select: { employeeId: true } });
  const people = await peoplePrisma.employee.findMany({ where: { orgId, id: { in: profiles.map((p) => p.employeeId) } }, select: { id: true, name: true, code: true, userId: true } });
  /* Codes match in any case; two people whose codes differ only by case cannot be told apart, so a row for either is refused. */
  const byCode = new Map<string, (typeof people)[number] | 'TWO'>();
  for (const p of people) {
    const k = String(p.code || '').trim().toUpperCase();
    if (k) byCode.set(k, byCode.has(k) ? 'TWO' : p);
  }
  const existing = await payrollPrisma.payrollOpeningYtd.findMany({ where: { orgId, financialYear, deletedAt: null }, select: { employeeId: true } });
  const hasFigures = new Set(existing.map((r) => r.employeeId));

  const results: OpeningRowResult[] = [];
  const problems: { line: number; message: string }[] = [];
  const ready: { person: (typeof people)[number]; figures: Opening }[] = [];
  const seen = new Set<string>();
  /* Your own row: refused while somebody else could enter it (worked out once, when the file has it). */
  let someoneElseFor: boolean | null = null;
  let ownRow: (typeof people)[number] | null = null;
  const RESOURCE = PAYROLL_RESOURCE.profile;

  for (const [i, r] of opts.rows.entries()) {
    const line = typeof r.line === 'number' ? r.line : i + 1;
    const code = String(r.code ?? '').trim();
    const bad = (message: string, person?: (typeof people)[number]) => {
      problems.push({ line, message: person ? `${person.name}: ${message}` : message });
      results.push({ row: line, ok: false, employeeId: person?.id ?? null, name: person?.name ?? null, code: code || null, error: message });
    };
    const person = byCode.get(code.toUpperCase());
    if (person === 'TWO') {
      bad(`More than one person in payroll has the code ${code} (in capitals or small letters). Give them different codes first.`);
      continue;
    }
    if (!person) {
      bad(code ? `Nobody in payroll has the code ${code}.` : 'No employee code.');
      continue;
    }
    if (seen.has(person.id)) {
      /* Kept word for word: the CSV route has always said it this way. */
      problems.push({ line, message: `${person.name} is in the file twice.` });
      results.push({ row: line, ok: false, employeeId: person.id, name: person.name, code: code || null, error: `${person.name} is in the file twice.` });
      continue;
    }
    seen.add(person.id);
    const own = person.userId && person.userId === req.auth.userId;
    if (own && someoneElseFor === null) {
      someoneElseFor =
        (await anotherApproverExists(accountId, orgId, req.auth.userId, permKey(PAYROLL_MODULE, RESOURCE, PermissionAction.EDIT))) ||
        (await anotherApproverExists(accountId, orgId, req.auth.userId, permKey(PAYROLL_MODULE, PAYROLL_RESOURCE.runs, PermissionAction.APPROVE)));
    }
    if (own && someoneElseFor) {
      problems.push({ line, message: 'This is your own pay record; somebody else has to enter it.' });
      results.push({ row: line, ok: false, employeeId: person.id, name: person.name, code: code || null, error: 'This is your own pay record; somebody else has to enter it.' });
      continue;
    }
    let figures: Opening;
    try {
      figures = checkOpening(r, financialYear);
    } catch (err) {
      if (err instanceof OpeningError) {
        bad(err.message, person);
        continue;
      }
      throw err;
    }
    if (opts.requireThrough && !figures.throughMonth) {
      bad('Say the month these totals run to, such as Sep 2026.', person);
      continue;
    }
    if (opts.beforeMonth && figures.throughMonth && figures.throughMonth >= opts.beforeMonth) {
      bad(`The register brought in is for ${monthWords(opts.beforeMonth)}, so these totals must run to an earlier month; this row runs to ${monthWords(figures.throughMonth)}.`, person);
      continue;
    }
    if (own) ownRow = person;
    ready.push({ person, figures });
    results.push({ row: line, ok: true, employeeId: person.id, name: person.name, code: code || null, action: hasFigures.has(person.id) ? 'change' : 'add', figures });
  }

  const summary = { results, problems, ok: ready.length, failed: problems.length };
  if (opts.dryRun || problems.length) return { ...summary, saved: 0, created: [] as { id: string; updatedAt: string }[], updated: [] as { table: string; id: string; before: Record<string, unknown>; updatedAt: string }[] };

  const created: { id: string; updatedAt: string }[] = [];
  const updated: { table: string; id: string; before: Record<string, unknown>; updatedAt: string }[] = [];
  await payrollPrisma.$transaction(async (tx) => {
    for (const r of ready) {
      const { beforeRow, row } = await saveOpening(req, r.person.id, financialYear, r.figures, tx);
      if (beforeRow) updated.push({ table: 'PayrollOpeningYtd', id: row.id, before: snapshot(beforeRow), updatedAt: row.updatedAt.toISOString() });
      else created.push({ id: row.id, updatedAt: row.updatedAt.toISOString() });
    }
  });
  if (ownRow) {
    await recordAudit(req, { entity: 'PAYROLL_OPENING_YTD', entityId: ownRow.id, action: 'SELF_ENTRY_SOLE_USER', message: `${ownRow.name} imported their own pay earlier this year: nobody else in the company can`, metadata: { employeeId: ownRow.id, ownRecord: true } });
  }
  await recordAudit(req, {
    entity: 'PAYROLL_OPENING_YTD',
    entityId: financialYear,
    action: 'IMPORT',
    message: `Imported pay earlier in ${financialYear} for ${ready.length} ${ready.length === 1 ? 'person' : 'people'}`,
    metadata: { financialYear, employees: ready.map((r) => ({ employeeId: r.person.id, ...r.figures })) },
  });
  return { ...summary, saved: ready.length, created, updated };
}
