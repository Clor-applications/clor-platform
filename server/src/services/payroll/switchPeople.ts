import type { Request } from 'express';

import { PermissionAction } from '../../constants/enums.js';
import { importRow, runEmployeeImport, undoEmployeeImportRows } from '../../routes/people.js';
import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { levelFor, resolveAccess } from '../access.js';
import { maskTail } from '../people/identifiers.js';
import { routeBankUpdate } from './bankChanges.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE } from './guards.js';
import { ownPayRefusal } from './ownPay.js';
import { recordSwitchBatch, registerSwitchRestore, type CreatedRef, type Skipped, type UpdatedRef } from './switchUndo.js';

/**
 * The People step of Move your payroll to CLOR (plan U3, R6, KTD3, KTD4).
 *
 * One file: the employee import writes the People fields (and keeps its own
 * ImportBatch), then each person's payroll profile gets PAN, UAN, ESI number
 * and bank details, recorded in a PayrollImportBatch linked to the People one.
 * The two databases cannot share one write, so a row whose payroll half fails
 * is named and the step stays incomplete until the file is run again; every
 * run is in update mode, so a second run fills what the first left out.
 *
 * Bank details: a profile this step creates gets them directly (that is
 * onboarding). Different details on a profile already on file become a
 * pending BankDetailChange, the same as an edit on screen, so an import is not
 * a way round the bank check. Undo never writes a bank field on a profile it
 * did not create. On a support grant every bank detail, first ones included,
 * waits for somebody in the company to approve it: the company decides where
 * pay goes.
 *
 * Nobody brings in their own PAN, UAN, ESI number or bank details while
 * somebody else in the company could (ownPay.ts); such a row is refused
 * whole, in the preview as well.
 */

const STATUTORY = ['pan', 'uan', 'esiNumber'] as const;
const BANK = ['bankAccountName', 'bankAccountNumber', 'bankIfsc'] as const;
type Payroll = Partial<Record<(typeof STATUTORY)[number] | (typeof BANK)[number], string>>;

const PROFILE = 'EmployeePayrollProfile';
const BANK_CHANGE = 'BankDetailChange';
const EDITED = 'Changed by someone after the import; left as it is.';
const PENDING_NOTE = 'The bank details differ from those on file, so the change waits for approval. Pay goes to the account on file until then.';
const SUPPORT_NOTE = 'Bank details brought in by CLOR support wait for somebody in your company to approve them. Pay goes to the account on file until then.';
const MISSING_NOTE = 'Added to People, but the payroll details could not be saved. Run the file again to fill them.';

/**
 * Whether this caller is sent whole PAN and bank numbers: the payrollEmployees.ts
 * rule (the profile's sensitive field level), and never on a support grant (R13).
 */
export async function switchReveal(req: Request): Promise<boolean> {
  const { accountId, orgId, branchId, supportGrant } = req.tenant! as any;
  if (supportGrant) return false;
  const access = await resolveAccess(accountId, orgId, req.auth!.userId, branchId);
  return levelFor(access, PAYROLL_MODULE, PAYROLL_RESOURCE.profile, PermissionAction.VIEW) >= 1;
}

/** The payroll columns of a row, as the employee import checked and tidied them; blank columns are left out. */
function payrollOf(raw: unknown): Payroll {
  const p = importRow.safeParse(raw);
  if (!p.success) return {};
  const out: Payroll = {};
  for (const k of [...STATUTORY, ...BANK]) {
    const v = (p.data as any)[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') out[k] = String(v).trim();
  }
  return out;
}

const bankGiven = (p: Payroll) => BANK.some((k) => p[k] !== undefined);
const hasBank = (profile: any) => !!(profile?.bankAccountNumber || profile?.bankIfsc);

/** What happens to the row's bank details: written now, waiting for approval, or nothing to do. */
function bankOutcome(profile: any, p: Payroll, support: boolean): 'direct' | 'pending' | null {
  if (!bankGiven(p)) return null;
  if (!profile || !hasBank(profile)) return support ? 'pending' : 'direct';
  return BANK.some((k) => p[k] !== undefined && p[k] !== (profile[k] ?? undefined)) ? 'pending' : null;
}

type RowOut = {
  row: number;
  ok: boolean;
  action?: 'CREATE' | 'UPDATE';
  error?: string;
  warning?: string;
  name: string;
  code: string | null;
  pan?: string;
  bankAccountNumber?: string;
  bank: 'direct' | 'pending' | null;
  note?: string;
};

export async function importSwitchPeople(req: Request, opts: { rows: unknown[]; dryRun: boolean; canMakeLists: boolean }) {
  const { accountId, orgId } = req.tenant!;
  const userId = req.auth!.userId;
  const { rows, dryRun, canMakeLists } = opts;
  const support = !!(req.tenant as any).supportGrant;
  const reveal = await switchReveal(req);
  const show = (v: string | undefined) => (v === undefined ? undefined : reveal ? v : maskTail(v));
  const pendingNote = support ? SUPPORT_NOTE : PENDING_NOTE;

  /* A row carrying payroll details for the caller's own record is refused before anything is written. */
  const refusedAt = new Map<number, string>();
  const codes = rows.map((raw) => String((raw as any)?.code ?? '').trim()).filter(Boolean);
  const mine = codes.length ? await peoplePrisma.employee.findMany({ where: { orgId, userId, code: { in: codes } }, select: { id: true, code: true } }) : [];
  for (const e of mine) {
    const refused = await ownPayRefusal(req, e.id, { what: 'payroll details', does: 'enter them', module: PAYROLL_MODULE, resource: PAYROLL_RESOURCE.profile, action: 'EDIT', entity: 'PAYROLL_PROFILE' });
    if (!refused) continue;
    rows.forEach((raw, i) => {
      if (String((raw as any)?.code ?? '').trim() === e.code && Object.keys(payrollOf(raw)).length) refusedAt.set(i, refused.body.error);
    });
  }
  const kept = rows.map((_, i) => i).filter((i) => !refusedAt.has(i));

  /* Update mode: a person already here (from People, or an earlier run of this step) is matched by employee ID. */
  const people = kept.length
    ? await runEmployeeImport(req, { rows: kept.map((i) => rows[i]), dryRun, mode: 'UPDATE', canMakeLists })
    : { results: [], imported: 0, failed: 0, batchId: null as string | null };

  const createdIds: CreatedRef[] = [];
  const updated: UpdatedRef[] = [];
  const incomplete: Array<{ row: number; name: string; code: string | null }> = [];
  const results: RowOut[] = [];
  const baseOf = (i: number, r: { ok: boolean; action?: 'CREATE' | 'UPDATE'; error?: string; warning?: string }): RowOut => {
    const raw = (rows[i] || {}) as Record<string, unknown>;
    const p = payrollOf(raw);
    return { row: i + 1, ok: r.ok, action: r.action, error: r.error, warning: r.warning, name: String(raw.name ?? '').trim(), code: String(raw.code ?? '').trim() || null, pan: show(p.pan), bankAccountNumber: show(p.bankAccountNumber), bank: null };
  };
  for (const [i, error] of refusedAt) results.push(baseOf(i, { ok: false, error }));

  for (const r of people.results) {
    const i = kept[r.row - 1];
    const raw = (rows[i] || {}) as Record<string, unknown>;
    const p = payrollOf(raw);
    const base = baseOf(i, r);
    const { name, code } = base;
    if (!r.ok) {
      results.push(base);
      continue;
    }
    if (dryRun) {
      const existing = code ? await peoplePrisma.employee.findFirst({ where: { orgId, code }, select: { id: true } }) : null;
      const profile = existing ? await payrollPrisma.employeePayrollProfile.findFirst({ where: { orgId, employeeId: existing.id } }) : null;
      const bank = bankOutcome(profile, p, support);
      results.push({ ...base, bank, ...(bank === 'pending' ? { note: pendingNote } : {}) });
      continue;
    }
    try {
      const bank = await writeProfile({ accountId, orgId, userId, employeeId: r.id!, p, support, createdIds, updated });
      results.push({ ...base, bank, ...(bank === 'pending' ? { note: pendingNote } : {}) });
    } catch {
      incomplete.push({ row: base.row, name, code });
      results.push({ ...base, note: MISSING_NOTE });
    }
  }
  results.sort((a, b) => a.row - b.row);
  const failed = people.failed + refusedAt.size;

  let batchId: string | null = null;
  if (!dryRun && (people.batchId || createdIds.length || updated.length)) {
    const batch = await recordSwitchBatch(req, {
      kind: 'people',
      createdIds,
      updated,
      linkedPeopleBatchId: people.batchId,
      outcome: incomplete.length ? { status: 'incomplete', missing: incomplete.map(({ name, code }) => ({ name, code })) } : { status: 'done' },
    });
    batchId = batch.id;
  }
  return { dryRun, imported: people.imported, failed, results, incomplete, batchId };
}

/** The payroll half of one row. Returns what happened to its bank details. */
async function writeProfile(o: { accountId: string; orgId: string; userId: string; employeeId: string; p: Payroll; support: boolean; createdIds: CreatedRef[]; updated: UpdatedRef[] }) {
  const { accountId, orgId, userId, employeeId, p, support } = o;
  const ids = Object.fromEntries(STATUTORY.filter((k) => p[k] !== undefined).map((k) => [k, p[k]!]));
  const bank = Object.fromEntries(BANK.filter((k) => p[k] !== undefined).map((k) => [k, p[k]!]));
  const current = await payrollPrisma.employeePayrollProfile.findFirst({ where: { orgId, employeeId } });

  /* A new profile takes its first bank details directly (on a support grant they wait for approval), and goes with the undo. */
  if (!current) {
    const made = await payrollPrisma.employeePayrollProfile.create({ data: { accountId, orgId, employeeId, createdByUserId: userId, ...ids, ...(support ? {} : bank) } });
    o.createdIds.push({ table: PROFILE, id: made.id, updatedAt: made.updatedAt.toISOString() });
    if (!support || !bankGiven(p)) return bankGiven(p) ? 'direct' : null;
    const routed = await routeBankUpdate({ accountId, orgId, employeeId, userId, current: made, incoming: bank, requireApproval: true });
    if (!routed.pending) return null;
    o.createdIds.push({ table: BANK_CHANGE, id: (routed.pending as { id: string }).id });
    return 'pending';
  }

  /* Earlier PAN, UAN and ESI number are kept for the undo, never bank numbers; the snapshot is emptied when the window closes. */
  const changed = STATUTORY.filter((k) => k in ids && ids[k] !== ((current as any)[k] ?? undefined));
  let row = current;
  if (changed.length) {
    row = await payrollPrisma.employeePayrollProfile.update({ where: { id: current.id }, data: Object.fromEntries(changed.map((k) => [k, ids[k]])) });
  }
  let outcome: 'direct' | 'pending' | null = null;
  if (bankGiven(p)) {
    const routed = await routeBankUpdate({ accountId, orgId, employeeId, userId, current: row, incoming: bank, requireApproval: support });
    if (routed.pending) {
      o.createdIds.push({ table: BANK_CHANGE, id: (routed.pending as { id: string }).id });
      outcome = 'pending';
    } else if (Object.keys(routed.apply).length) {
      row = await payrollPrisma.employeePayrollProfile.update({ where: { id: row.id }, data: routed.apply });
      outcome = 'direct';
    }
  }
  if (changed.length) {
    o.updated.push({ table: PROFILE, id: row.id, before: Object.fromEntries(changed.map((k) => [k, (current as any)[k] ?? null])), updatedAt: row.updatedAt.toISOString() });
  }
  return outcome;
}

/*
 * Undo: pending bank changes this step opened are cancelled, profiles it
 * created are removed (their bank details with them), earlier PAN, UAN and
 * ESI numbers are put back where nobody has edited the profile since, and
 * then the linked People import is undone, which removes the people it added.
 */
registerSwitchRestore('people', async ({ orgId, createdIds, updated, userId, req, linkedPeopleBatchId }) => {
  const skipped: Skipped[] = [];
  let removed = 0;
  let restored = 0;
  for (const c of createdIds) {
    if (typeof c === 'string') continue;
    if (c.table === BANK_CHANGE) {
      const r = await payrollPrisma.bankDetailChange.updateMany({
        where: { id: c.id, orgId, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedByUserId: userId, decidedAt: new Date(), note: 'The import that asked for it was undone.' },
      });
      if (r.count) removed++;
      else skipped.push({ table: BANK_CHANGE, id: c.id, reason: 'Already approved or turned down; left as it is.' });
    } else if (c.table === PROFILE) {
      const r = await payrollPrisma.employeePayrollProfile.deleteMany({ where: { id: c.id, orgId, ...(c.updatedAt ? { updatedAt: new Date(c.updatedAt) } : {}) } });
      if (r.count) removed++;
      else skipped.push({ table: PROFILE, id: c.id, reason: EDITED });
    }
  }
  for (const u of updated) {
    if (u.table !== PROFILE) continue;
    const data = Object.fromEntries(STATUTORY.filter((k) => k in u.before).map((k) => [k, u.before[k] as string | null]));
    const r = await payrollPrisma.employeePayrollProfile.updateMany({ where: { id: u.id, orgId, updatedAt: new Date(u.updatedAt) }, data });
    if (r.count) restored++;
    else skipped.push({ table: u.table, id: u.id, reason: EDITED });
  }
  if (linkedPeopleBatchId) {
    const batch = await peoplePrisma.importBatch.findFirst({ where: { id: linkedPeopleBatchId, orgId } });
    const claimed = batch ? await peoplePrisma.importBatch.updateMany({ where: { id: batch.id, undoneAt: null }, data: { undoneAt: new Date(), undoneByUserId: userId } }) : { count: 0 };
    if (batch && claimed.count) {
      const r = await undoEmployeeImportRows(req, batch);
      removed += r.removed;
      restored += r.restored;
      for (let i = 0; i < r.kept; i++) skipped.push({ table: 'Employee', id: '', reason: 'Changed by someone after the import, or already in a pay run; left as it is.' });
    }
  }
  return { restored, removed, skipped };
});
