import { createHash } from 'node:crypto';
import type { Request } from 'express';

import { userMayUseBranch } from '../../middleware/tenantContext.js';
import { isValidGstinChecksum } from '../../utils/gstin.js';
import { addDays, dayWords, istDate, todayIst } from '../../utils/istDate.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { prisma } from '../../utils/prisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { recordAudit } from '../auditTrail.js';
import { isFeatureEnabled } from '../features.js';
import { verifiedMime } from '../fileType.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { registerJob } from '../jobRegistry.js';
import { notifyPermissionOnce } from '../notifications.js';
import { appStanding } from '../subscriptions.js';

/**
 * Compliance plugin, proof of filing (docs/platform/PLUGINS-PLAN.md): which
 * GSTR-1 and GSTR-3B are due for each GSTIN, which the company has filed, with
 * the portal's reference number and receipt, and what to put right in the
 * books before filing.
 *
 * CLOR does not file these returns and cannot see the portal, so a return with
 * no record is "not recorded", never "not filed". There is no score: each
 * finding is a list of documents to correct.
 */

export const RETURN_KINDS = ['GSTR1', 'GSTR3B'] as const;
export type ReturnKind = (typeof RETURN_KINDS)[number];
export const KIND_WORD: Record<ReturnKind, string> = { GSTR1: 'GSTR-1', GSTR3B: 'GSTR-3B' };
export type Frequency = 'MONTHLY' | 'QUARTERLY';
type FrequencyRow = { gstin: string; effectiveFrom: string; frequency: string };

export class ReturnError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

/* ---------- months, quarters and due dates ---------- */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const shift = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
/** The first month of the quarter a month is in: April, July, October or January. */
const quarterStart = (month: string) => shift(month, -((Number(month.slice(5)) - 1) % 3));
const monthName = (month: string, opts: Intl.DateTimeFormatOptions) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });

/* GSTR-3B of a quarterly filer is due on the 22nd in these states and the 24th
   in the rest (Notification 76/2020-Central Tax as amended), by GSTIN state code. */
const DUE_22 = new Set(['22', '23', '24', '25', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37']);

/** The usual due date. The government extends some; the portal has the last word. */
export function dueOn(kind: ReturnKind, frequency: Frequency, period: string, gstin: string) {
  const day = frequency === 'MONTHLY' ? (kind === 'GSTR1' ? 11 : 20) : kind === 'GSTR1' ? 13 : DUE_22.has(gstin.slice(0, 2)) ? 22 : 24;
  return `${shift(period, 1)}-${day}`;
}

export function frequencyIn(rows: FrequencyRow[], gstin: string, month: string): Frequency {
  const row = rows.filter((r) => r.gstin === gstin && r.effectiveFrom <= quarterStart(month)).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return row?.frequency === 'QUARTERLY' ? 'QUARTERLY' : 'MONTHLY';
}

/** The periods from `first` to `last` whose months have all ended, named by their last month. */
export function periodsBetween(rows: FrequencyRow[], gstin: string, first: string, last: string) {
  const out: Array<{ period: string; from: string; frequency: Frequency; label: string }> = [];
  for (let m = first; m <= last; m = shift(m, 1)) {
    const frequency = frequencyIn(rows, gstin, m);
    if (frequency === 'QUARTERLY' && m !== shift(quarterStart(m), 2)) continue;
    const from = frequency === 'QUARTERLY' ? quarterStart(m) : m;
    out.push({ period: m, from, frequency, label: from === m ? monthName(m, { month: 'long', year: 'numeric' }) : `${monthName(from, { month: 'short' })} to ${monthName(m, { month: 'short', year: 'numeric' })}` });
  }
  return out;
}

/* ---------- registrations ---------- */

export type Registration = { gstin: string; branchIds: string[]; branches: string[] };

/** The company's regular GST registrations. One GSTIN can cover several branches. */
async function registrationsOf(orgId: string): Promise<Registration[]> {
  const rows = await platformPrisma.branch.findMany({
    where: { orgId, gstin: { not: null }, gstRegistrationType: { not: 'COMPOSITION' } },
    select: { id: true, branchName: true, gstin: true },
    orderBy: { createdAt: 'asc' },
  });
  const by = new Map<string, Registration>();
  for (const b of rows) {
    const gstin = String(b.gstin).trim().toUpperCase();
    if (!gstin) continue;
    const r = by.get(gstin) || { gstin, branchIds: [], branches: [] };
    r.branchIds.push(b.id);
    r.branches.push(b.branchName);
    by.set(gstin, r);
  }
  return [...by.values()];
}

/** Those whose every branch this person may open: a return covers them all, so part of one is not shown. */
async function registrationsFor(req: Request) {
  const { accountId, orgId } = req.tenant!;
  const all = await registrationsOf(orgId);
  const open = await Promise.all(all.map(async (r) => (await Promise.all(r.branchIds.map((id) => userMayUseBranch(accountId, orgId, req.auth!.userId, id)))).every(Boolean)));
  return { mine: all.filter((_, i) => open[i]), hidden: open.filter((x) => !x).length };
}

export async function registrationFor(req: Request, gstin: string) {
  const r = (await registrationsFor(req)).mine.find((x) => x.gstin === gstin);
  if (!r) throw new ReturnError(404, 'That GSTIN is not one of this company’s, or you cannot open all its branches.', 'NO_GSTIN');
  return r;
}

/** The month the list starts from: the first invoice, or when the company joined CLOR; a year back at most. */
async function firstMonth(orgId: string, reg: Registration, last: string) {
  const [invoice, org] = await Promise.all([
    prisma.invoice.findFirst({ where: { orgId, branchId: { in: reg.branchIds } }, orderBy: { date: 'asc' }, select: { date: true } }),
    platformPrisma.org.findUnique({ where: { id: orgId }, select: { createdAt: true } }),
  ]);
  const joined = org ? istDate(org.createdAt).slice(0, 7) : last;
  const start = [invoice?.date.slice(0, 7), joined].filter((m): m is string => Boolean(m && MONTH.test(m))).sort()[0] || last;
  const floor = shift(last, -11);
  return start < floor ? floor : start;
}

const FILING = {
  id: true, gstin: true, kind: true, period: true, arn: true, filedOn: true, proofName: true, proofMime: true, proofSize: true, proofHash: true,
  recordedById: true, recordedAt: true, withdrawnById: true, withdrawnAt: true, withdrawReason: true,
} as const;

async function namesOf(ids: Array<string | null>) {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  const users = wanted.length ? await platformPrisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, fullName: true, email: true } }) : [];
  return new Map(users.map((u) => [u.id, u.fullName || u.email]));
}

type Due = { gstin: string; kind: ReturnKind; period: string; label: string; from: string; dueOn: string; filing: { id: string } | null };

async function duesOf(orgId: string, reg: Registration, freq: FrequencyRow[], current: Array<{ id: string; gstin: string; kind: string; period: string }>, kinds: readonly ReturnKind[], today: string): Promise<Due[]> {
  const last = shift(today.slice(0, 7), -1);
  const periods = periodsBetween(freq, reg.gstin, await firstMonth(orgId, reg, last), last);
  return periods.flatMap((p) =>
    kinds.map((kind) => ({
      gstin: reg.gstin, kind, period: p.period, label: p.label, from: p.from, dueOn: dueOn(kind, p.frequency, p.period, reg.gstin),
      filing: current.find((f) => f.gstin === reg.gstin && f.kind === kind && f.period === p.period) || null,
    })),
  );
}

/** Admin center → GST returns: what is due, what is recorded, and every record ever made. */
export async function returnRegister(req: Request, kinds: ReturnKind[], today = todayIst()) {
  const { orgId } = req.tenant!;
  const { mine, hidden } = await registrationsFor(req);
  const gstins = mine.map((r) => r.gstin);
  const { filings, freq } = await outsideTenant('compliance: GST return register', async () => ({
    filings: await platformPrisma.cmpReturnFiling.findMany({ where: { orgId, gstin: { in: gstins }, kind: { in: kinds } }, orderBy: [{ period: 'desc' }, { recordedAt: 'desc' }], select: FILING }),
    freq: await platformPrisma.cmpGstFrequency.findMany({ where: { orgId, gstin: { in: gstins } } }),
  }));
  const names = await namesOf(filings.flatMap((f) => [f.recordedById, f.withdrawnById]));
  const shaped = filings.map(({ recordedById, withdrawnById, ...f }) => ({ ...f, recordedBy: names.get(recordedById) || 'Someone', withdrawnBy: withdrawnById ? names.get(withdrawnById) || 'Someone' : null }));
  const current = shaped.filter((f) => !f.withdrawnAt);
  const dues = (await Promise.all(mine.map((r) => duesOf(orgId, r, freq, current, kinds, today)))).flat();
  /* A record stays in the list for good, however old: returns are kept for years after the list of dues has moved on. */
  const listed = new Set(dues.map((d) => d.filing?.id));
  const older = current.filter((f) => !listed.has(f.id)).map((f) => {
    const kind = f.kind as ReturnKind;
    const [p] = periodsBetween(freq, f.gstin, f.period, f.period);
    return { gstin: f.gstin, kind, period: f.period, label: p?.label || monthName(f.period, { month: 'long', year: 'numeric' }), from: p?.from || f.period, dueOn: dueOn(kind, p?.frequency || 'MONTHLY', f.period, f.gstin), filing: f };
  });
  const returns = [...dues, ...older]
    .map((d) => ({ ...d, late: !d.filing && d.dueOn < today }))
    .sort((a, b) => b.period.localeCompare(a.period) || a.gstin.localeCompare(b.gstin) || a.kind.localeCompare(b.kind));
  return {
    today,
    hidden,
    registrations: mine.map((r) => ({ gstin: r.gstin, branches: r.branches, frequency: frequencyIn(freq, r.gstin, today.slice(0, 7)), quarter: quarterStart(today.slice(0, 7)) })),
    returns,
    withdrawn: shaped.filter((f) => f.withdrawnAt),
  };
}

/* ---------- recording a filing ---------- */

const PROOF_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const MAX_PROOF = 5 * 1024 * 1024;

function proofOf(input: { name: string; mime: string; dataUrl: string } | null | undefined) {
  if (!input) return {};
  const bytes = Buffer.from(input.dataUrl.replace(/^data:[^,]+,/, ''), 'base64');
  if (!bytes.length || bytes.length > MAX_PROOF) throw new ReturnError(400, 'The receipt can be up to 5 MB.', 'PROOF_SIZE');
  const mime = verifiedMime(bytes, input.mime.toLowerCase(), (t) => PROOF_TYPES.includes(t));
  if (!mime) throw new ReturnError(400, 'The receipt must be a PDF, PNG or JPEG file.', 'PROOF_TYPE');
  return { proofName: input.name.trim().slice(0, 200) || 'Receipt', proofMime: mime, proofSize: bytes.length, proofHash: createHash('sha256').update(bytes).digest('hex'), proofData: bytes };
}

export async function recordFiling(req: Request, input: { gstin: string; kind: ReturnKind; period: string; arn: string; filedOn: string; proof?: { name: string; mime: string; dataUrl: string } | null }) {
  const { accountId, orgId } = req.tenant!;
  await registrationFor(req, input.gstin);
  const today = todayIst();
  const freq = await outsideTenant('compliance: read GST frequency', () => platformPrisma.cmpGstFrequency.findMany({ where: { orgId, gstin: input.gstin } }));
  const [p] = periodsBetween(freq, input.gstin, input.period, input.period);
  if (!p || input.period >= today.slice(0, 7)) throw new ReturnError(400, 'Choose a return period that has ended.', 'PERIOD');
  if (input.filedOn > today || input.filedOn < `${input.period}-01`) throw new ReturnError(400, 'The filing date must be after the period starts and not in the future.', 'FILED_ON');
  const what = `${KIND_WORD[input.kind]} for ${p.label}`;
  try {
    const row = await outsideTenant('compliance: record a filed return', () =>
      platformPrisma.cmpReturnFiling.create({ data: { accountId, orgId, gstin: input.gstin, kind: input.kind, period: input.period, arn: input.arn, filedOn: input.filedOn, ...proofOf(input.proof), recordedById: req.auth!.userId }, select: { id: true } }),
    );
    await recordAudit(req, { entity: 'GST_RETURN', entityId: row.id, action: 'CREATE', message: `Recorded ${what} as filed, ARN ${input.arn}`, metadata: { gstin: input.gstin, kind: input.kind, period: input.period } });
    return row;
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new ReturnError(409, `${what} is already recorded as filed. Withdraw that record first if it is wrong.`, 'ALREADY_RECORDED');
    throw e;
  }
}

async function filingFor(req: Request, id: string, kinds: ReturnKind[]) {
  const f = await outsideTenant('compliance: read a filed return', () => platformPrisma.cmpReturnFiling.findFirst({ where: { id, orgId: req.tenant!.orgId, kind: { in: kinds } } }));
  if (!f) throw new ReturnError(404, 'No such record.', 'NOT_FOUND');
  await registrationFor(req, f.gstin);
  return f;
}

export async function withdrawFiling(req: Request, id: string, reason: string, kinds: ReturnKind[]) {
  const f = await filingFor(req, id, kinds);
  const done = await outsideTenant('compliance: withdraw a filed return', () =>
    platformPrisma.cmpReturnFiling.updateMany({ where: { id: f.id, withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: req.auth!.userId, withdrawReason: reason } }),
  );
  if (!done.count) throw new ReturnError(409, 'This record was already withdrawn.', 'ALREADY_WITHDRAWN');
  await recordAudit(req, { entity: 'GST_RETURN', entityId: f.id, action: 'CANCEL', message: `Withdrew the record of ${KIND_WORD[f.kind as ReturnKind]} for ${f.period}: ${reason}`, metadata: { gstin: f.gstin, kind: f.kind, period: f.period, arn: f.arn } });
  return { id: f.id };
}

/** The receipt, only while it is the file that was uploaded. */
export async function filingProof(req: Request, id: string, kinds: ReturnKind[]) {
  const f = await filingFor(req, id, kinds);
  if (!f.proofData?.length) throw new ReturnError(404, 'No receipt was attached.', 'NO_PROOF');
  const bytes = Buffer.from(f.proofData);
  if (createHash('sha256').update(bytes).digest('hex') !== f.proofHash) throw new ReturnError(409, 'This receipt no longer matches the file that was uploaded. Tell CLOR support.', 'PROOF_CHANGED');
  return { name: f.proofName!, mime: f.proofMime!, dataUrl: `data:${f.proofMime};base64,${bytes.toString('base64')}` };
}

/** Monthly or quarterly, from the start of a quarter. Earlier quarters keep what they had. */
export async function setFrequency(req: Request, input: { gstin: string; frequency: Frequency; from: string }) {
  const { accountId, orgId } = req.tenant!;
  await registrationFor(req, input.gstin);
  const now = quarterStart(todayIst().slice(0, 7));
  if (!MONTH.test(input.from) || quarterStart(input.from) !== input.from || input.from > shift(now, 3) || input.from < shift(now, -12)) throw new ReturnError(400, 'Choose the start of a quarter within the last year, or the next one.', 'FROM');
  const recorded = await outsideTenant('compliance: returns recorded since', () => platformPrisma.cmpReturnFiling.count({ where: { orgId, gstin: input.gstin, withdrawnAt: null, period: { gte: input.from } } }));
  if (recorded) throw new ReturnError(409, 'A return is already recorded as filed from that quarter on. Choose a later quarter, or withdraw that record first.', 'ALREADY_RECORDED');
  const what = { frequency: input.frequency, setById: req.auth!.userId, setAt: new Date() };
  await outsideTenant('compliance: set GST frequency', () =>
    platformPrisma.cmpGstFrequency.upsert({ where: { orgId_gstin_effectiveFrom: { orgId, gstin: input.gstin, effectiveFrom: input.from } }, create: { accountId, orgId, gstin: input.gstin, effectiveFrom: input.from, ...what }, update: what }),
  );
  await recordAudit(req, { entity: 'GST_RETURN', entityId: input.gstin, action: 'UPDATE', message: `${input.gstin} files ${input.frequency === 'QUARTERLY' ? 'quarterly' : 'monthly'} from ${monthName(input.from, { month: 'long', year: 'numeric' })}`, metadata: input });
}

/* ---------- checks before filing ---------- */

export type Doc = { type: 'Invoice' | 'Credit note'; number: string; date: string; party: string; gstin: string | null; placeOfSupply: string | null; status: string; irn: string | null; irnStatus: string | null; itemsJson: string };
export type Finding = { code: string; severity: 'FIX' | 'CHECK'; title: string; help: string; count: number; documents: Array<{ type: string; number: string; date: string; party: string }> };

const SHOWN = 50;
const waiting = (d: Doc) => /draft|pending/i.test(d.status);
const gone = (d: Doc) => /cancel|reject/i.test(d.status);
const linesOf = (d: Doc): Array<Record<string, unknown>> => {
  try {
    const v = JSON.parse(d.itemsJson || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** What the portal would reject (FIX), and what a person should look at (CHECK). */
export function findingsIn(docs: Doc[], opts: { eInvoicing: boolean }): Finding[] {
  const issued = docs.filter((d) => !waiting(d) && !gone(d));
  const rule = (code: string, severity: Finding['severity'], title: string, help: string, hit: Doc[]): Finding => ({
    code, severity, title, help, count: hit.length, documents: hit.slice(0, SHOWN).map(({ type, number, date, party }) => ({ type, number, date, party })),
  });
  return [
    rule('BAD_GSTIN', 'FIX', 'Customer GSTIN is not valid', 'Correct the GSTIN on the customer and on the document.', issued.filter((d) => d.gstin?.trim() && !isValidGstinChecksum(d.gstin))),
    rule('BAD_NUMBER', 'FIX', 'Document number the portal will not accept', 'Up to 16 characters: letters, digits, hyphen and slash.', issued.filter((d) => !/^[A-Za-z0-9/-]{1,16}$/.test(d.number.trim()))),
    ...(opts.eInvoicing
      ? [rule('NO_IRN', 'FIX', 'Business sale with no e-invoice number (IRN)', 'Generate the IRN from the document in Books.', issued.filter((d) => d.gstin?.trim() && !d.irn && d.irnStatus !== 'CANCELLED'))]
      : []),
    rule('NO_HSN', 'CHECK', 'Line without an HSN or SAC code', 'Add the code to the item and to the document.', issued.filter((d) => linesOf(d).some((l) => !String(l.hsnSac || '').trim()))),
    rule('NO_PLACE', 'CHECK', 'Place of supply is missing', 'It decides whether IGST or CGST and SGST apply.', issued.filter((d) => !d.placeOfSupply?.trim())),
    rule('NOT_ISSUED', 'CHECK', 'Draft or waiting for approval', 'These are left out of the return until they are issued.', docs.filter((d) => waiting(d) && !gone(d))),
  ].filter((f) => f.count);
}

export async function checkPeriod(req: Request, input: { gstin: string; period: string }) {
  const { accountId, orgId } = req.tenant!;
  const reg = await registrationFor(req, input.gstin);
  const freq = await outsideTenant('compliance: read GST frequency', () => platformPrisma.cmpGstFrequency.findMany({ where: { orgId, gstin: input.gstin } }));
  const [p] = periodsBetween(freq, input.gstin, input.period, input.period);
  if (!p) throw new ReturnError(400, 'Choose a return period.', 'PERIOD');
  const where = { orgId, branchId: { in: reg.branchIds }, date: { gte: `${p.from}-01`, lte: `${p.period}-31` } };
  const same = { number: true, date: true, placeOfSupplyState: true, status: true, irn: true, irnStatus: true, itemsJson: true } as const;
  const [invoices, notes, eInvoicing] = await Promise.all([
    prisma.invoice.findMany({ where, orderBy: { date: 'asc' }, select: { ...same, customerName: true, customerGstin: true } }),
    prisma.creditNote.findMany({ where, orderBy: { date: 'asc' }, select: { ...same, partyName: true, partyGstin: true } }),
    isFeatureEnabled(accountId, orgId, 'einvoice'),
  ]);
  const docs: Doc[] = [
    ...invoices.map((d) => ({ ...d, type: 'Invoice' as const, party: d.customerName, gstin: d.customerGstin, placeOfSupply: d.placeOfSupplyState })),
    ...notes.map((d) => ({ ...d, type: 'Credit note' as const, party: d.partyName, gstin: d.partyGstin, placeOfSupply: d.placeOfSupplyState })),
  ];
  return { gstin: input.gstin, period: p.period, label: p.label, documents: docs.length, findings: findingsIn(docs, { eInvoicing }) };
}

/* ---------- reminders ---------- */

/** Seven and three days before a return is due, and once after, to those who prepare it: a notice in CLOR, not an email. */
export async function runGstReturnDues(today = todayIst()) {
  const orgs = await outsideTenant('job: GST return dues', () => platformPrisma.branch.findMany({ where: { gstin: { not: null } }, select: { orgId: true, accountId: true }, distinct: ['orgId'] }));
  const standing = new Map<string, boolean>();
  let told = 0;
  for (const { orgId, accountId } of orgs) {
    if (!standing.has(accountId)) standing.set(accountId, (await appStanding(accountId, 'compliance')).state === 'entitled');
    if (!standing.get(accountId)) continue;
    told += await runInTenant(orgId, async () => {
      const [current, freq] = await Promise.all([
        platformPrisma.cmpReturnFiling.findMany({ where: { orgId, withdrawnAt: null }, select: { id: true, gstin: true, kind: true, period: true } }),
        platformPrisma.cmpGstFrequency.findMany({ where: { orgId } }),
      ]);
      let n = 0;
      for (const reg of await registrationsOf(orgId)) {
        for (const d of await duesOf(orgId, reg, freq, current, RETURN_KINDS, today)) {
          if (d.filing) continue;
          const stage = d.dueOn < today ? (d.dueOn >= addDays(today, -30) ? 'LATE' : null) : d.dueOn <= addDays(today, 3) ? 'D3' : d.dueOn <= addDays(today, 7) ? 'D7' : null;
          if (!stage) continue;
          n += await notifyPermissionOnce(accountId, orgId, `REPORTS::${KIND_WORD[d.kind]}::EXPORT`, {
            kind: 'compliance.gstReturn',
            title: stage === 'LATE' ? `${KIND_WORD[d.kind]} for ${d.label}: no filing recorded` : `${KIND_WORD[d.kind]} for ${d.label} is due soon`,
            body: stage === 'LATE' ? `It was due ${dayWords(d.dueOn)}. File it on the GST portal, or record it if it is filed. GSTIN ${d.gstin}.` : `Due ${dayWords(d.dueOn)}. GSTIN ${d.gstin}.`,
            link: { app: 'admin', screen: 'compliance:gstReturns' },
            dedupeKey: `gst:${d.gstin}:${d.kind}:${d.period}:${stage}`,
          }, { ever: true }).then((r) => (r ? 1 : 0));
        }
      }
      return n;
    });
  }
  return told;
}

export function startGstReturnDues({ intervalMs = 6 * 3_600_000, startupDelayMs = 270_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () => exclusive('compliance.gst-return-dues', leaseFor(intervalMs), () => runGstReturnDues()).catch((e) => console.error('[gst-return-dues] failed:', e instanceof Error ? e.message : e));
  registerJob('startGstReturnDues', tick, intervalMs);
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}
