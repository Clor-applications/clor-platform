import type { Request } from 'express';

import { payrollPrisma, type PayrollDb } from '../../utils/payrollPrisma.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { recordAudit } from '../auditTrail.js';

/**
 * The move-to-CLOR undo record (plan KTD3, R5). Every step of the path that
 * writes remembers what it created and the earlier values of what it changed,
 * so the step can be undone for 24 hours, until the company's first regular
 * payroll is approved. A changed row is put back only while nobody has edited
 * it since; rows edited since are left alone and listed.
 *
 * Each kind restores its own rows through a restore function registered
 * below; later steps register theirs.
 */

export const SWITCH_UNDO_HOURS = 24;
export type SwitchKind = 'people' | 'salaries' | 'ytd';
export type SwitchAccess = 'member' | 'outside' | 'support';
export type CreatedRef = string | { id: string; updatedAt?: string; table?: string };
export type UpdatedRef = { table: string; id: string; before: Record<string, unknown>; updatedAt: string };
export type Skipped = { table: string; id: string; reason: string };
export type RestoreResult = { restored: number; removed: number; skipped: Skipped[] };
export type RestoreFn = (b: { accountId: string; orgId: string; createdIds: CreatedRef[]; updated: UpdatedRef[]; userId: string; req: Request; linkedPeopleBatchId: string | null }) => Promise<RestoreResult>;

/** Runs past these statuses have been approved: from then on the switch stands. */
const APPROVED_OR_LATER = ['APPROVED', 'LOCKED', 'PAID', 'POSTED'];
export const STEP_KEYS = ['people', 'salaries', 'ytd', 'check'] as const;

const restorers = new Map<string, RestoreFn>();
export const registerSwitchRestore = (kind: SwitchKind, fn: RestoreFn) => void restorers.set(kind, fn);

/** Who is acting, and through which door: their own company, a client's outside access grant, or a support grant. */
export async function switchActorOf(req: Request): Promise<{ userId: string; access: SwitchAccess; grantId: string | null }> {
  const userId = req.auth!.userId;
  const t = req.tenant!;
  if (t.supportGrant) return { userId, access: 'support', grantId: t.supportGrant.id };
  if (t.outsideApps !== undefined) {
    const row = await outsideTenant('switch: the outside access grant acting', () =>
      platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: t.orgId, userId } }, select: { id: true } })
    );
    return { userId, access: 'outside', grantId: row?.id ?? null };
  }
  return { userId, access: 'member', grantId: null };
}

const idOf = (c: CreatedRef) => (typeof c === 'string' ? c : c.id);

async function setStep(accountId: string, orgId: string, userId: string, key: string, step: Record<string, unknown>) {
  const row = await payrollPrisma.payrollSetting.findUnique({ where: { orgId }, select: { switchState: true } });
  const cur = ((row?.switchState as any) || {}) as { steps?: Record<string, unknown>; registerStored?: boolean };
  const next = { ...cur, steps: { ...(cur.steps || {}), [key]: step } } as any;
  await payrollPrisma.payrollSetting.upsert({ where: { orgId }, create: { accountId, orgId, updatedByUserId: userId, switchState: next }, update: { switchState: next } });
}

/** Top-level flags beside the steps: whether a payslip register is stored, and its month (YYYY-MM). */
export async function setSwitchFlags(accountId: string, orgId: string, userId: string, flags: { registerStored?: boolean; registerMonth?: string | null }) {
  const row = await payrollPrisma.payrollSetting.findUnique({ where: { orgId }, select: { switchState: true } });
  const next = { ...(((row?.switchState as any) || {}) as Record<string, unknown>), ...flags } as any;
  await payrollPrisma.payrollSetting.upsert({ where: { orgId }, create: { accountId, orgId, updatedByUserId: userId, switchState: next }, update: { switchState: next } });
}

/** A step that wrote only part of what it was asked (the People step's second database): it stays incomplete, naming who is missing. */
export type StepOutcome = { status: 'done' | 'incomplete'; missing?: Array<{ name: string; code: string | null }> };

export async function recordSwitchBatch(req: Request, b: { kind: SwitchKind; createdIds: CreatedRef[]; updated: UpdatedRef[]; linkedPeopleBatchId?: string | null; outcome?: StepOutcome }) {
  const { accountId, orgId } = req.tenant!;
  const actor = await switchActorOf(req);
  const batch = await payrollPrisma.payrollImportBatch.create({
    data: {
      accountId,
      orgId,
      kind: b.kind,
      createdIds: b.createdIds as any,
      updated: b.updated as any,
      linkedPeopleBatchId: b.linkedPeopleBatchId ?? null,
      actorUserId: actor.userId,
      actorAccess: actor.access,
      actorGrantId: actor.grantId,
    },
  });
  const outcome = b.outcome || { status: 'done' };
  await setStep(accountId, orgId, actor.userId, b.kind, { status: outcome.status, ...(outcome.missing?.length ? { missing: outcome.missing } : {}), at: batch.createdAt.toISOString(), batchId: batch.id });
  await recordAudit(req, {
    entity: 'PAYROLL_SWITCH_BATCH',
    entityId: batch.id,
    action: 'CREATE',
    message: `Move to CLOR: ${b.kind} step ran (${b.createdIds.length} added, ${b.updated.length} changed)`,
    metadata: { kind: b.kind, access: actor.access, grantId: actor.grantId, created: b.createdIds.length, updated: b.updated.length },
  });
  return batch;
}

/** Whether the company has approved a real regular payroll: from then on the switch stands. The test run never counts. */
export const approvedRegularRunExists = (orgId: string, db: PayrollDb = payrollPrisma) =>
  db.payrollRun.count({ where: { orgId, kind: 'REGULAR', switchTest: false, status: { in: APPROVED_OR_LATER } } }).then((n) => n > 0);

/**
 * One key per company, taken (pg_advisory_xact_lock) by approving a payroll,
 * undoing a step and setting up the test run, so each sees what the other
 * has committed.
 */
export const switchLockKey = (orgId: string) => `payroll-switch:${orgId}`;
export const takeSwitchLock = (tx: PayrollDb, orgId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${switchLockKey(orgId)}))`;

const windowOpen = (createdAt: Date, now = Date.now()) => now - createdAt.getTime() < SWITCH_UNDO_HOURS * 3_600_000;

export async function listSwitchBatches(accountId: string, orgId: string, take = 20) {
  const [rows, approved] = await Promise.all([
    payrollPrisma.payrollImportBatch.findMany({ where: { accountId, orgId }, orderBy: { createdAt: 'desc' }, take }),
    approvedRegularRunExists(orgId),
  ]);
  const now = Date.now();
  return rows.map((b) => ({
    id: b.id,
    kind: b.kind,
    created: (b.createdIds as unknown[]).length,
    updated: (b.updated as unknown[]).length,
    actorUserId: b.actorUserId,
    actorAccess: b.actorAccess,
    createdAt: b.createdAt,
    undoneAt: b.undoneAt,
    undoUntil: new Date(b.createdAt.getTime() + SWITCH_UNDO_HOURS * 3_600_000),
    canUndo: !b.undoneAt && !approved && windowOpen(b.createdAt, now),
  }));
}

/**
 * Earlier values are kept only while the step can be undone (KTD3): once a
 * batch is past its window, or the first regular payroll is approved (no step
 * can be undone after that), its snapshots are emptied. Run whenever the path
 * is read or a step undone, on that approval (switchCheck.ts afterFirstApproval),
 * and once a day for every company from the retention sweep (retention.ts).
 * Without a company it sweeps every company; `all` empties a company's
 * snapshots whatever their age. Returns how many batches it emptied.
 */
export async function purgeClosedSnapshots(accountId?: string, orgId?: string, opts: { all?: boolean } = {}) {
  const cutoff = new Date(Date.now() - SWITCH_UNDO_HOURS * 3_600_000);
  const where = {
    kind: 'people',
    ...(accountId && orgId ? { accountId, orgId } : {}),
    ...(opts.all && orgId ? {} : { createdAt: { lte: cutoff } }),
  };
  const closed = await payrollPrisma.payrollImportBatch.findMany({ where, select: { id: true, updated: true } });
  let emptied = 0;
  for (const b of closed) {
    const updated = (b.updated as UpdatedRef[]) || [];
    if (!updated.some((u) => u.before && Object.keys(u.before).length)) continue;
    await payrollPrisma.payrollImportBatch.update({ where: { id: b.id }, data: { updated: updated.map((u) => ({ ...u, before: {} })) as any } });
    emptied++;
  }
  return emptied;
}

export async function switchState(accountId: string, orgId: string) {
  await purgeClosedSnapshots(accountId, orgId);
  const [setting, batches] = await Promise.all([
    payrollPrisma.payrollSetting.findUnique({ where: { orgId }, select: { switchState: true } }),
    listSwitchBatches(accountId, orgId),
  ]);
  const st = ((setting?.switchState as any) || {}) as { steps?: Record<string, any>; registerStored?: boolean; registerMonth?: string | null };
  const steps = STEP_KEYS.map((key) => {
    const s = st.steps?.[key] || {};
    const lastBatch = batches.find((b) => b.kind === key) || null;
    return { key, status: (s.status as string) || 'not_started', at: s.at || null, missing: (s.missing as unknown[]) || [], lastBatch };
  });
  return { steps, registerStored: !!st.registerStored, registerMonth: st.registerStored ? st.registerMonth || null : null, batches };
}

type Refusal = { status: number; error: string; code: string };

export async function undoSwitchBatch(req: Request, batchId: string): Promise<Refusal | ({ ok: true } & RestoreResult)> {
  const { accountId, orgId } = req.tenant!;
  await purgeClosedSnapshots(accountId, orgId);
  const batch = await payrollPrisma.payrollImportBatch.findFirst({ where: { id: batchId, accountId, orgId } });
  if (!batch) return { status: 404, error: 'No such import.', code: 'NOT_FOUND' };
  if (batch.undoneAt) return { status: 409, error: 'This step was already undone.', code: 'ALREADY_UNDONE' };
  if (!windowOpen(batch.createdAt)) return { status: 409, error: `A step can be undone within ${SWITCH_UNDO_HOURS} hours; this one is older. Correct the figures by hand.`, code: 'UNDO_WINDOW_CLOSED' };
  const approvedRefusal = { status: 409, error: 'A payroll has been approved since, so this step can no longer be undone. Correct the figures by hand.', code: 'UNDO_AFTER_APPROVED_RUN' };
  if (await approvedRegularRunExists(orgId)) return approvedRefusal;
  const restore = restorers.get(batch.kind);
  if (!restore) return { status: 409, error: 'This kind of step cannot be undone yet.', code: 'UNDO_NOT_SUPPORTED' };

  const actor = await switchActorOf(req);
  /* Claimed first, so two clicks cannot both undo it; under the switch lock, so an approval at the same moment is seen. */
  const claim = await payrollPrisma.$transaction(async (tx) => {
    await takeSwitchLock(tx, orgId);
    if (await approvedRegularRunExists(orgId, tx)) return 'approved' as const;
    const claimed = await tx.payrollImportBatch.updateMany({
      where: { id: batch.id, undoneAt: null },
      data: { undoneAt: new Date(), undoneByUserId: actor.userId, undoneByAccess: actor.access, undoneByGrantId: actor.grantId },
    });
    return claimed.count ? ('claimed' as const) : ('taken' as const);
  });
  if (claim === 'approved') return approvedRefusal;
  if (claim === 'taken') return { status: 409, error: 'This step was already undone.', code: 'ALREADY_UNDONE' };

  let result: RestoreResult;
  try {
    result = await restore({ accountId, orgId, createdIds: batch.createdIds as CreatedRef[], updated: batch.updated as UpdatedRef[], userId: actor.userId, req, linkedPeopleBatchId: batch.linkedPeopleBatchId });
  } catch (e) {
    /* Nothing was put back: release the claim so it can be tried again. */
    await payrollPrisma.payrollImportBatch.update({ where: { id: batch.id }, data: { undoneAt: null, undoneByUserId: null, undoneByAccess: null, undoneByGrantId: null } });
    throw e;
  }
  await setStep(accountId, orgId, actor.userId, batch.kind, { status: 'undone', at: new Date().toISOString(), batchId: batch.id });
  await recordAudit(req, {
    entity: 'PAYROLL_SWITCH_BATCH',
    entityId: batch.id,
    action: 'UNDO',
    message: `Move to CLOR: ${batch.kind} step undone (${result.restored} put back, ${result.removed} removed, ${result.skipped.length} left as edited since)`,
    metadata: { kind: batch.kind, access: actor.access, grantId: actor.grantId, ...result },
  });
  return { ok: true, ...result };
}

/* ---------------------------------------------------------------------- */
/* Year-to-date (PayrollOpeningYtd): created rows are removed (deletedAt),  */
/* changed rows put back while untouched since.                            */
/* ---------------------------------------------------------------------- */

const YTD_FIELDS = ['grossPay', 'taxablePay', 'tds', 'professionalTax', 'employeePf', 'basicDa', 'hraReceived', 'employerNps', 'throughMonth', 'note', 'deletedAt'] as const;
const EDITED = 'Changed by someone after the import; left as it is.';

registerSwitchRestore('ytd', async ({ accountId, orgId, createdIds, updated, userId }) => {
  const skipped: Skipped[] = [];
  let removed = 0;
  let restored = 0;
  for (const c of createdIds) {
    const id = idOf(c);
    const when = typeof c === 'string' ? undefined : c.updatedAt;
    const r = await payrollPrisma.payrollOpeningYtd.updateMany({
      where: { id, accountId, orgId, deletedAt: null, ...(when ? { updatedAt: new Date(when) } : {}) },
      data: { deletedAt: new Date(), updatedByUserId: userId },
    });
    if (r.count) removed++;
    else skipped.push({ table: 'PayrollOpeningYtd', id, reason: EDITED });
  }
  for (const u of updated) {
    if (u.table !== 'PayrollOpeningYtd') continue;
    const data: Record<string, unknown> = { updatedByUserId: userId };
    for (const f of YTD_FIELDS) if (f in u.before) data[f] = u.before[f];
    const r = await payrollPrisma.payrollOpeningYtd.updateMany({ where: { id: u.id, accountId, orgId, updatedAt: new Date(u.updatedAt) }, data });
    if (r.count) restored++;
    else skipped.push({ table: u.table, id: u.id, reason: EDITED });
  }
  return { restored, removed, skipped };
});
