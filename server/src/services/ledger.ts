import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import type { DbClient } from '../utils/dbClient.js';
import { assertPeriodUnlocked, periodLockModuleForSource } from './periodLock.js';
import { resolveDimensionAllocations, DimensionAllocationError, type DimensionAllocationInput } from './dimensionAllocation.js';
import { selectDimensionRule } from './dimensionRules.js';

// ---------------------------------------------------------------------------
// Double-entry posting.
//
// Rules this module enforces, and which nothing else may bypass:
//   1. An entry posts only if debits equal credits, to the paisa.
//   2. Control accounts are resolved by controlKind, never by name.
//   3. A POSTED entry is immutable. Corrections are contra entries.
//   4. Posting refuses to write into a locked period.
// ---------------------------------------------------------------------------

export type ControlKind =
  | 'AR'
  | 'AP'
  | 'STOCK'
  | 'SALES'
  | 'PURCHASES'
  | 'EXPENSES'
  | 'CGST_OUT'
  | 'SGST_OUT'
  | 'IGST_OUT'
  | 'CGST_IN'
  | 'SGST_IN'
  | 'IGST_IN'
  | 'CASH'
  | 'BANK'
  | 'ROUNDING'
  | 'OPENING_DIFF'
  | 'SUSPENSE'
  | 'FX_GAIN_LOSS'
  /* Deductions a customer makes from a payment: tax withheld against our PAN,
     and what the bank takes on the way through. Both settle the invoice even
     though neither reaches the bank account. */
  | 'TDS_RECEIVABLE'
  /* The other side of the same idea, and the one that was missing: tax WE
     withhold when paying a vendor. It is ours only until the challan is paid,
     so it is a liability from the moment it is deducted, and it is what a 26Q
     return is reconciled against. Without it the deduction had nowhere to land
     and was silently dropped from the ledger. */
  | 'TDS_PAYABLE'
  | 'BANK_CHARGES';

export type PostingLine = {
  dimensions?: Array<{
    kind: 'COST_CENTRE' | 'PROFIT_CENTRE';
    mode: 'percentage' | 'amount';
    allocations: DimensionAllocationInput[];
    source?: 'MANUAL' | 'HEADER' | 'RULE' | 'INHERITED' | 'REVERSAL';
    sourceLineKey?: string;
  }>;
  controlKind?: ControlKind;
  ledgerAccountId?: string;
  debit?: number;
  credit?: number;
  partyType?: 'CUSTOMER' | 'VENDOR' | null;
  partyId?: string | null;
  itemId?: string | null;
  warehouseId?: string | null;
  salespersonId?: string | null;
  itemCategoryId?: string | null;
  taxCode?: string | null;
  hsnSac?: string | null;
  description?: string | null;
};

export type PostingRequest = {
  accountId: string;
  orgId: string;
  branchId: string;
  userId: string;
  date: string;
  journalCode: string;
  entryNo?: string;
  narration?: string | null;
  sourceDocType?: string | null;
  sourceDocId?: string | null;
  pos?: boolean;
  lines: PostingLine[];
};

export class PostingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PostingError';
    this.status = status;
  }
}

// Money is handled in integer paise internally so that a sum of rounded
// two-decimal amounts can be compared for exact equality.
const toPaise = (v: number | undefined | null) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
};
const fromPaise = (p: number) => p / 100;

// ---------------------------------------------------------------------------
// Chart of accounts
// ---------------------------------------------------------------------------

export const DEFAULT_ACCOUNTS: Array<{
  code: string;
  name: string;
  accountType: string;
  controlKind: ControlKind;
}> = [
  { code: '1100', name: 'Accounts Receivable', accountType: 'ASSET', controlKind: 'AR' },
  { code: '1200', name: 'Cash-in-Hand', accountType: 'ASSET', controlKind: 'CASH' },
  { code: '1300', name: 'Bank Accounts', accountType: 'ASSET', controlKind: 'BANK' },
  { code: '1400', name: 'Stock-in-Hand', accountType: 'ASSET', controlKind: 'STOCK' },
  { code: '1450', name: 'TDS Receivable', accountType: 'ASSET', controlKind: 'TDS_RECEIVABLE' },
  { code: '1500', name: 'Input CGST', accountType: 'ASSET', controlKind: 'CGST_IN' },
  { code: '1510', name: 'Input SGST', accountType: 'ASSET', controlKind: 'SGST_IN' },
  { code: '1520', name: 'Input IGST', accountType: 'ASSET', controlKind: 'IGST_IN' },
  { code: '2000', name: 'Accounts Payable', accountType: 'LIABILITY', controlKind: 'AP' },
  { code: '2050', name: 'TDS Payable', accountType: 'LIABILITY', controlKind: 'TDS_PAYABLE' },
  { code: '2100', name: 'Output CGST', accountType: 'LIABILITY', controlKind: 'CGST_OUT' },
  { code: '2110', name: 'Output SGST', accountType: 'LIABILITY', controlKind: 'SGST_OUT' },
  { code: '2120', name: 'Output IGST', accountType: 'LIABILITY', controlKind: 'IGST_OUT' },
  { code: '3000', name: 'Opening Balance Difference', accountType: 'EQUITY', controlKind: 'OPENING_DIFF' },
  { code: '4000', name: 'Sales Accounts', accountType: 'INCOME', controlKind: 'SALES' },
  { code: '5000', name: 'Purchase Accounts', accountType: 'EXPENSE', controlKind: 'PURCHASES' },
  { code: '5100', name: 'Indirect Expenses', accountType: 'EXPENSE', controlKind: 'EXPENSES' },
  { code: '5200', name: 'Bank Charges', accountType: 'EXPENSE', controlKind: 'BANK_CHARGES' },
  { code: '9997', name: 'Exchange Gain / Loss', accountType: 'EXPENSE', controlKind: 'FX_GAIN_LOSS' },
  { code: '9998', name: 'Rounding Difference', accountType: 'EXPENSE', controlKind: 'ROUNDING' },
  { code: '9999', name: 'Suspense / Uncategorised', accountType: 'ASSET', controlKind: 'SUSPENSE' },
];

/**
 * The cash and bank accounts ledger setup creates on its own.
 *
 * These exist so postings always have a control account to resolve, not
 * because anyone chose them. They are deliberately NOT offered as payment
 * modes: "Received into" lists the accounts the business actually opened.
 * Setup identifies its own rows by code, so code is what identifies them here.
 */
export const SETUP_CASH_BANK_CODES = DEFAULT_ACCOUNTS.filter(
  (a) => a.controlKind === 'CASH' || a.controlKind === 'BANK'
).map((a) => a.code);

const DEFAULT_JOURNALS: Array<{ code: string; name: string; type: string }> = [
  { code: 'SAL', name: 'Sales', type: 'SALE' },
  { code: 'PUR', name: 'Purchase', type: 'PURCHASE' },
  { code: 'BNK', name: 'Bank', type: 'BANK' },
  { code: 'CSH', name: 'Cash', type: 'CASH' },
  { code: 'JV', name: 'Journal', type: 'GENERAL' },
  { code: 'OPN', name: 'Opening', type: 'OPENING' },
];

// India: 1 April to 31 March.
export function fiscalYearFor(dateIso: string) {
  const d = new Date(`${String(dateIso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new PostingError(`Invalid date: ${dateIso}`);
  const y = d.getUTCFullYear();
  const startYear = d.getUTCMonth() >= 3 ? y : y - 1;
  return {
    name: `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`,
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
  };
}

/** Idempotently create the default chart of accounts and journals for an org. */
export async function ensureLedgerSetup(accountId: string, orgId: string, userId: string) {
  for (const a of DEFAULT_ACCOUNTS) {
    const existing = await prisma.ledgerAccount.findFirst({
      where: { orgId, branchId: null, code: a.code },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.ledgerAccount.create({
      data: {
        accountId,
        orgId,
        branchId: null,
        code: a.code,
        name: a.name,
        accountType: a.accountType,
        controlKind: a.controlKind,
        createdByUserId: userId,
      },
    });
  }

  for (const j of DEFAULT_JOURNALS) {
    const existing = await prisma.journal.findFirst({
      where: { orgId, branchId: null, code: j.code },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.journal.create({
      data: { accountId, orgId, branchId: null, code: j.code, name: j.name, type: j.type, createdByUserId: userId },
    });
  }
}

async function resolveControlAccountId(
  tx: Prisma.TransactionClient,
  orgId: string,
  branchId: string,
  controlKind: ControlKind
) {
  // Branch-specific override first, then the org-wide account.
  const row =
    (await tx.ledgerAccount.findFirst({
      where: { orgId, branchId, controlKind, isActive: true },
      select: { id: true },
    })) ||
    (await tx.ledgerAccount.findFirst({
      where: { orgId, branchId: null, controlKind, isActive: true },
      select: { id: true },
    }));

  if (row) return row.id;

  /*
   * Create it rather than refuse.
   *
   * A control kind added after an org was set up has no account, and the org
   * has no way to make one — ledger setup only runs once. Refusing meant every
   * book opened before the feature shipped could not use it. The seed table is
   * the definition of what the account should be, so this is that definition
   * being applied late rather than a new account being invented.
   */
  const seed = DEFAULT_ACCOUNTS.find((a) => a.controlKind === controlKind);
  if (!seed) {
    throw new PostingError(
      `No ledger account configured for control kind ${controlKind}. Run ledger setup for this org.`,
      500
    );
  }

  const existingCode = await tx.ledgerAccount.findFirst({
    where: { orgId, branchId: null, code: seed.code },
    select: { id: true },
  });
  if (existingCode) return existingCode.id;

  // Ownership is copied from an account the org already has rather than passed
  // down through every caller: this runs inside a posting, and the tenant is
  // already settled by the time it does.
  const sibling = await tx.ledgerAccount.findFirst({
    where: { orgId },
    select: { accountId: true, createdByUserId: true },
  });
  if (!sibling) {
    throw new PostingError(
      `No ledger account configured for control kind ${controlKind}. Run ledger setup for this org.`,
      500
    );
  }

  const created = await tx.ledgerAccount.create({
    data: {
      accountId: sibling.accountId,
      orgId,
      branchId: null,
      code: seed.code,
      name: seed.name,
      accountType: seed.accountType,
      controlKind: seed.controlKind,
      createdByUserId: sibling.createdByUserId,
    },
    select: { id: true },
  });
  return created.id;
}

async function ensureFiscalYear(
  tx: Prisma.TransactionClient,
  accountId: string,
  orgId: string,
  userId: string,
  date: string
) {
  const fy = fiscalYearFor(date);
  const existing = await tx.fiscalYear.findFirst({ where: { orgId, name: fy.name } });
  if (existing) return existing;
  return tx.fiscalYear.create({
    data: {
      accountId,
      orgId,
      name: fy.name,
      startDate: fy.startDate,
      endDate: fy.endDate,
      createdByUserId: userId,
    },
  });
}

async function nextEntryNo(tx: Prisma.TransactionClient, orgId: string, branchId: string, journalCode: string) {
  // Gap-free per (org, branch, journal). Runs inside the posting transaction.
  const last = await tx.journalEntry.findFirst({
    where: { orgId, branchId, entryNo: { startsWith: `${journalCode}-` } },
    orderBy: { entryNo: 'desc' },
    select: { entryNo: true },
  });
  const lastSeq = last ? Number(String(last.entryNo).split('-').pop()) : 0;
  const next = (Number.isFinite(lastSeq) ? lastSeq : 0) + 1;
  return `${journalCode}-${String(next).padStart(6, '0')}`;
}

function canonicalPayload(entry: {
  entryNo: string;
  date: string;
  branchId: string;
  lines: Array<{ ledgerAccountId: string; debit: number; credit: number; allocations?: Array<{ kind: string; dimensionId: string; amount: number }> }>;
}) {
  return JSON.stringify({
    entryNo: entry.entryNo,
    date: entry.date,
    branchId: entry.branchId,
    lines: entry.lines
      .map((l) => `${l.ledgerAccountId}:${l.debit}:${l.credit}${l.allocations?.length ? ':' + l.allocations.map((a) => `${a.kind}:${a.dimensionId}:${a.amount}`).sort().join('|') : ''}`)
      .sort(),
  });
}

/**
 * Post a balanced journal entry. Throws PostingError unless debits === credits.
 * The whole entry (numbering, lines, hash chain) commits atomically.
 */
/**
 * Post a journal entry.
 *
 * `tx` is how this composes. Called without one it opens its own transaction,
 * exactly as it always has, and every existing caller is unchanged. Called with
 * one it joins that transaction and opens nothing — so a sale, the receipt that
 * settles it and the settlement derived from both either all land or none of
 * them do.
 *
 * It matters that the second form does NOT open a nested transaction: Prisma
 * would not join it to the caller's, and the entry would commit independently
 * of the operation it belongs to — which is the failure this parameter exists
 * to prevent. `DbClient` has no `$transaction`, so the mistake will not compile.
 */
export async function postEntry(req: PostingRequest, tx?: DbClient) {
  const { accountId, orgId, branchId, userId, date } = req;

  if (!req.lines?.length) throw new PostingError('A journal entry needs at least two lines');
  if (req.lines.length < 2) throw new PostingError('A journal entry needs at least two lines');

  let debitPaise = 0;
  let creditPaise = 0;
  for (const l of req.lines) {
    const d = toPaise(l.debit);
    const c = toPaise(l.credit);
    if (d < 0 || c < 0) throw new PostingError('Journal amounts cannot be negative');
    if (d > 0 && c > 0) throw new PostingError('A line may carry either a debit or a credit, not both');
    if (d === 0 && c === 0) throw new PostingError('A line must carry a non-zero debit or credit');
    debitPaise += d;
    creditPaise += c;
  }

  if (debitPaise !== creditPaise) {
    throw new PostingError(
      `Entry does not balance: debits ${fromPaise(debitPaise).toFixed(2)} vs credits ${fromPaise(creditPaise).toFixed(2)}`
    );
  }

  /* Validation above touches no database and stays outside the transaction;
     a malformed entry is rejected before a transaction is opened at all. */
  const write = async (db: DbClient) => {
    const tx = db as Prisma.TransactionClient;
    const periodModule = periodLockModuleForSource(req.sourceDocType);
    if (periodModule) await assertPeriodUnlocked({ accountId, orgId, userId, module: periodModule, date, db: tx });
    const fy = await ensureFiscalYear(tx, accountId, orgId, userId, date);

    if (fy.status === 'CLOSED') {
      throw new PostingError(`Fiscal year ${fy.name} is closed`, 409);
    }
    if (fy.lockedThrough && String(date) <= String(fy.lockedThrough)) {
      throw new PostingError(`Books are locked through ${fy.lockedThrough}`, 409);
    }

    const journal =
      (await tx.journal.findFirst({ where: { orgId, branchId, code: req.journalCode } })) ||
      (await tx.journal.findFirst({ where: { orgId, branchId: null, code: req.journalCode } }));
    if (!journal) throw new PostingError(`Unknown journal ${req.journalCode}`, 500);

    const dimensionSettings = await tx.dimensionSetting.findMany({ where: { accountId, orgId, enabled: true } });
    const settingByKind = new Map(dimensionSettings.map((row) => [row.kind, row]));
    const dimensionRules = dimensionSettings.some((row) => row.automaticRules)
      ? await tx.dimensionRule.findMany({ where: { accountId, orgId, isActive: true } }) : [];

    const resolved: Array<PostingLine & { ledgerAccountId: string; resolvedAllocations: Array<{ kind: string; dimensionId: string; amount: number; source: string; sourceLineKey: string | null }> }> = [];
    for (const l of req.lines) {
      let ledgerAccountId = l.ledgerAccountId;
      if (!ledgerAccountId) {
        if (!l.controlKind) throw new PostingError('Each line needs a ledgerAccountId or a controlKind');
        ledgerAccountId = await resolveControlAccountId(tx, orgId, branchId, l.controlKind);
      } else {
        const owned = await tx.ledgerAccount.findFirst({
          where: { id: ledgerAccountId, orgId },
          select: { id: true },
        });
        if (!owned) throw new PostingError('Ledger account does not belong to this org', 403);
      }
      const account = await tx.ledgerAccount.findUnique({ where: { id: ledgerAccountId }, select: { accountType: true } });
      const eligible = account?.accountType === 'INCOME' || account?.accountType === 'EXPENSE';
      const chosenGroups = [...(l.dimensions ?? [])];
      if (eligible) {
        for (const setting of dimensionSettings) {
          if (chosenGroups.some((group) => group.kind === setting.kind)) continue;
          const customerId = l.partyType === 'CUSTOMER' ? l.partyId : null;
          const vendorId = l.partyType === 'VENDOR' ? l.partyId : null;
          const match = setting.automaticRules ? selectDimensionRule(dimensionRules.filter((rule) => rule.kind === setting.kind), { date, branchId, warehouseId: l.warehouseId, customerId, vendorId, salespersonId: l.salespersonId, itemId: l.itemId, itemCategoryId: l.itemCategoryId, transactionType: req.sourceDocType, pos: req.pos === true || req.sourceDocType === 'POS' }) : null;
          if (match) chosenGroups.push({ kind: setting.kind as 'COST_CENTRE' | 'PROFIT_CENTRE', mode: match.group.mode, allocations: match.group.allocations, source: 'RULE' });
          else if (setting.defaultDimensionId && setting.headerAllocation) chosenGroups.push({ kind: setting.kind as 'COST_CENTRE' | 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: setting.defaultDimensionId, percentage: 100 }], source: 'HEADER' });
          else if (setting.mandatory) throw new PostingError(`${setting.kind} allocation is required for ${account.accountType.toLowerCase()} lines`);
        }
      }
      const resolvedAllocations: Array<{ kind: string; dimensionId: string; amount: number; source: string; sourceLineKey: string | null }> = [];
      const seenKinds = new Set<string>();
      for (const group of chosenGroups) {
        if (!['COST_CENTRE', 'PROFIT_CENTRE'].includes(group.kind) || seenKinds.has(group.kind)) throw new PostingError('Each dimension type may appear only once per journal line');
        seenKinds.add(group.kind);
        const reversal = group.source === 'REVERSAL';
        const historical = reversal || group.source === 'INHERITED';
        const setting = settingByKind.get(group.kind);
        if (!historical && !setting?.enabled) throw new PostingError(`${group.kind} is not enabled for this company`);
        if (!historical && !setting?.multipleAllocations && group.allocations.length > 1) throw new PostingError('Multiple allocations are not enabled');
        if (!historical && group.source === 'HEADER' && !setting?.headerAllocation) throw new PostingError('Header allocations are not enabled');
        if (!historical && (group.source === 'MANUAL' || !group.source) && !setting?.lineAllocation) throw new PostingError('Line allocations are not enabled');
        let amounts;
        try {
          amounts = resolveDimensionAllocations(fromPaise(Math.max(toPaise(l.debit), toPaise(l.credit))), group.mode, group.allocations);
        } catch (error) {
          if (error instanceof DimensionAllocationError) throw new PostingError(error.message);
          throw error;
        }
        const centres = await tx.accountingDimension.findMany({ where: { id: { in: amounts.map((a) => a.dimensionId) }, accountId, orgId, kind: group.kind } });
        for (const allocation of amounts) {
          const centre = centres.find((row) => row.id === allocation.dimensionId);
          if (!centre || (!historical && !centre.isActive)) throw new PostingError('Choose an active centre in this company and dimension type');
          const centreBranchIds = centre.branchIdsJson ? JSON.parse(centre.branchIdsJson) as string[] : centre.branchId ? [centre.branchId] : null;
          if (!historical && centreBranchIds && !centreBranchIds.includes(branchId)) throw new PostingError('Centre is assigned to another branch');
          resolvedAllocations.push({ kind: group.kind, dimensionId: centre.id, amount: allocation.amount, source: group.source ?? 'MANUAL', sourceLineKey: group.sourceLineKey ?? null });
        }
      }
      resolved.push({ ...l, ledgerAccountId, resolvedAllocations });
    }

    const entryNo = req.entryNo ?? await nextEntryNo(tx, orgId, branchId, journal.code);

    const prev = await tx.journalEntry.findFirst({
      where: { orgId, branchId, status: 'POSTED' },
      orderBy: { createdAt: 'desc' },
      select: { hash: true },
    });
    const prevHash = prev?.hash ?? null;

    const payload = canonicalPayload({
      entryNo,
      date,
      branchId,
      lines: resolved.map((l) => ({
        ledgerAccountId: l.ledgerAccountId,
        debit: toPaise(l.debit),
        credit: toPaise(l.credit),
        allocations: l.resolvedAllocations.map((a) => ({ kind: a.kind, dimensionId: a.dimensionId, amount: toPaise(a.amount) })),
      })),
    });
    const hash = createHash('sha256').update(`${prevHash ?? ''}${payload}`).digest('hex');

    const entry = await tx.journalEntry.create({
      data: {
        accountId,
        orgId,
        branchId,
        journalId: journal.id,
        fiscalYearId: fy.id,
        entryNo,
        date,
        narration: req.narration ?? null,
        status: 'POSTED',
        postedAt: new Date(),
        postedByUserId: userId,
        sourceDocType: req.sourceDocType ?? null,
        sourceDocId: req.sourceDocId ?? null,
        prevHash,
        hash,
        createdByUserId: userId,
        lines: {
          create: resolved.map((l) => ({
            accountId,
            orgId,
            branchId,
            ledgerAccountId: l.ledgerAccountId,
            partyType: l.partyType ?? null,
            partyId: l.partyId ?? null,
            itemId: l.itemId ?? null,
            warehouseId: l.warehouseId ?? null,
            debit: new Prisma.Decimal(fromPaise(toPaise(l.debit)).toFixed(2)),
            credit: new Prisma.Decimal(fromPaise(toPaise(l.credit)).toFixed(2)),
            taxCode: l.taxCode ?? null,
            hsnSac: l.hsnSac ?? null,
            description: l.description ?? null,
            dimensionAllocations: { create: l.resolvedAllocations.map((a) => ({ accountId, orgId, dimensionId: a.dimensionId, amount: new Prisma.Decimal(a.amount.toFixed(2)), source: a.source, sourceLineKey: a.sourceLineKey })) },
          })),
        },
      },
      include: { lines: true },
    });

    return entry;
  };

  return tx ? write(tx) : prisma.$transaction((t) => write(t));
}

/**
 * Reverse a posted entry with a contra entry. Posted rows are never mutated,
 * beyond linking the original to its reversal.
 */
/**
 * Reverse a posted entry with a contra entry. Posted rows are never mutated,
 * beyond linking the original to its reversal.
 *
 * `tx` composes the same way `postEntry` does: supplied, every read and write
 * here — including the contra posting — uses it, so a reversal can be part of a
 * larger operation that rolls back as one. Omitted, the behaviour is byte for
 * byte what it was: three separate statements against the client, which is not
 * atomic and never was. Making the no-transaction path atomic would be a
 * behaviour change rather than an additive one, so it is left alone and
 * recorded instead.
 */
export async function reverseEntry(opts: {
  accountId: string;
  orgId: string;
  branchId: string;
  userId: string;
  entryId: string;
  date?: string;
  narration?: string;
}, tx?: DbClient) {
  const db: DbClient = tx ?? prisma;

  const original = await db.journalEntry.findFirst({
    where: { id: opts.entryId, accountId: opts.accountId, orgId: opts.orgId },
    include: { lines: { include: { dimensionAllocations: { include: { dimension: true } } } }, journal: true },
  });
  if (!original) throw new PostingError('Journal entry not found', 404);
  if (original.status !== 'POSTED') throw new PostingError('Only a posted entry can be reversed', 409);
  if (original.reversedById) throw new PostingError('Entry is already reversed', 409);

  const reversal = await postEntry({
    accountId: opts.accountId,
    orgId: opts.orgId,
    branchId: original.branchId,
    userId: opts.userId,
    date: opts.date || original.date,
    journalCode: original.journal.code,
    narration: opts.narration || `Reversal of ${original.entryNo}`,
    sourceDocType: original.sourceDocType,
    sourceDocId: original.sourceDocId,
    lines: original.lines.map((l) => ({
      ledgerAccountId: l.ledgerAccountId,
      debit: Number(l.credit),
      credit: Number(l.debit),
      partyType: (l.partyType as any) ?? null,
      partyId: l.partyId,
      itemId: l.itemId,
      warehouseId: l.warehouseId,
      description: `Reversal: ${l.description ?? ''}`.trim(),
      dimensions: (['COST_CENTRE', 'PROFIT_CENTRE'] as const).flatMap((kind) => {
        const allocations = l.dimensionAllocations.filter((a) => a.dimension.kind === kind);
        return allocations.length ? [{ kind, mode: 'amount' as const, allocations: allocations.map((a) => ({ dimensionId: a.dimensionId, amount: Number(a.amount) })), source: 'REVERSAL' as const }] : [];
      }),
    })),
  }, tx);

  await db.journalEntry.update({
    where: { id: original.id },
    data: { status: 'REVERSED', reversedById: reversal.id },
  });

  return reversal;
}

/** Journal lines for a sales invoice: AR debit, revenue + tax credits. */
export function invoicePostingLines(invoice: {
  customerId?: string | null;
  customerName?: string | null;
  subtotal?: number | null;
  cgstTotal?: number | null;
  sgstTotal?: number | null;
  igstTotal?: number | null;
  total?: number | null;
  warehouseId?: string | null;
  salespersonId?: string | null;
  dimensions?: PostingLine['dimensions'];
  items?: Array<{ itemId?: string | null; description?: string | null; taxableAmount?: number | null; amount?: number | null; quantity?: number | null; rate?: number | null; dimensions?: PostingLine['dimensions'] }>;
}): PostingLine[] {
  const subtotal = Number(invoice.subtotal ?? 0);
  const cgst = Number(invoice.cgstTotal ?? 0);
  const sgst = Number(invoice.sgstTotal ?? 0);
  const igst = Number(invoice.igstTotal ?? 0);
  const declaredTotal = Number(invoice.total ?? 0);

  const computed = Math.round((subtotal + cgst + sgst + igst) * 100) / 100;
  const total = declaredTotal || computed;
  // Any difference between the document total and the sum of its parts is
  // posted explicitly rather than silently absorbed.
  const rounding = Math.round((total - computed) * 100) / 100;

  const lines: PostingLine[] = [
    {
      controlKind: 'AR',
      debit: total,
      partyType: 'CUSTOMER',
      partyId: invoice.customerId || null,
      description: `Invoice to ${invoice.customerName || 'customer'}`,
    },
  ];

  const items = invoice.items || [];
  const lineAmounts = items.map((item) => Number(item.taxableAmount ?? item.amount ?? (Number(item.quantity || 0) * Number(item.rate || 0))));
  const itemTotalPaise = lineAmounts.reduce((sum, amount) => sum + toPaise(amount), 0);
  if (items.some((item) => item.dimensions?.length) && (lineAmounts.some((amount) => !Number.isFinite(amount) || amount < 0) || itemTotalPaise > toPaise(subtotal))) {
    throw new PostingError('Invoice item allocations cannot be posted because item amounts exceed the invoice subtotal');
  }
  if (subtotal && items.length && lineAmounts.every((amount) => Number.isFinite(amount) && amount >= 0) && itemTotalPaise <= toPaise(subtotal)) {
    items.forEach((item, index) => {
      const credit = fromPaise(toPaise(lineAmounts[index]));
      if (!credit) return;
      lines.push({ controlKind: 'SALES', credit, itemId: item.itemId || null, warehouseId: invoice.warehouseId || null, salespersonId: invoice.salespersonId || null, partyType: 'CUSTOMER', partyId: invoice.customerId || null, description: item.description || 'Sales', dimensions: item.dimensions?.length ? item.dimensions : invoice.dimensions });
    });
    const remainder = fromPaise(toPaise(subtotal) - itemTotalPaise);
    if (remainder) lines.push({ controlKind: 'SALES', credit: remainder, partyType: 'CUSTOMER', partyId: invoice.customerId || null, description: 'Other charges / invoice adjustment', dimensions: invoice.dimensions });
  } else if (subtotal) {
    // An inconsistent or legacy item subtotal must never invent per-item profit.
    lines.push({ controlKind: 'SALES', credit: subtotal, partyType: 'CUSTOMER', partyId: invoice.customerId || null, description: 'Sales', dimensions: invoice.dimensions });
  }
  if (cgst) lines.push({ controlKind: 'CGST_OUT', credit: cgst, taxCode: 'CGST', description: 'Output CGST' });
  if (sgst) lines.push({ controlKind: 'SGST_OUT', credit: sgst, taxCode: 'SGST', description: 'Output SGST' });
  if (igst) lines.push({ controlKind: 'IGST_OUT', credit: igst, taxCode: 'IGST', description: 'Output IGST' });

  if (rounding > 0) lines.push({ controlKind: 'ROUNDING', credit: rounding, description: 'Rounding difference' });
  if (rounding < 0) lines.push({ controlKind: 'ROUNDING', debit: Math.abs(rounding), description: 'Rounding difference' });

  return lines;
}

type ClassifiedDocument = {
  dimensions?: PostingLine['dimensions'];
  partyId?: string | null;
  warehouseId?: string | null;
  items?: Array<{ itemId?: string | null; description?: string | null; taxableAmount?: number | null; amount?: number | null; quantity?: number | null; rate?: number | null; dimensions?: PostingLine['dimensions'] }>;
};

function classifiedSubtotalLines(controlKind: ControlKind, side: 'debit' | 'credit', subtotal: number, label: string, doc: ClassifiedDocument): PostingLine[] {
  const partyType: 'CUSTOMER' | 'VENDOR' = controlKind === 'SALES' ? 'CUSTOMER' : 'VENDOR';
  const party = { partyType, partyId: doc.partyId || null };
  if (!subtotal) return [];
  const items = doc.items || [];
  const amounts = items.map((item) => Number(item.taxableAmount ?? item.amount ?? (Number(item.quantity || 0) * Number(item.rate || 0))));
  const totalPaise = amounts.reduce((sum, amount) => sum + toPaise(amount), 0);
  if (items.some((item) => item.dimensions?.length) && (amounts.some((amount) => !Number.isFinite(amount) || amount < 0) || totalPaise > toPaise(subtotal))) {
    throw new PostingError('Item allocations cannot be posted because item amounts exceed the document subtotal');
  }
  if (!items.length || amounts.some((amount) => !Number.isFinite(amount) || amount < 0) || totalPaise > toPaise(subtotal)) {
    return [{ controlKind, [side]: subtotal, ...party, warehouseId: doc.warehouseId || null, description: label, dimensions: doc.dimensions }];
  }
  const lines = items.flatMap((item, index): PostingLine[] => {
    const amount = fromPaise(toPaise(amounts[index]));
    if (!amount) return [];
    const dimensions = (item.dimensions?.length ? item.dimensions : doc.dimensions)?.map((group) => ({ ...group, sourceLineKey: group.sourceLineKey ?? String(index) }));
    return [{ controlKind, [side]: amount, ...party, itemId: item.itemId || null, warehouseId: doc.warehouseId || null, description: item.description || label, dimensions }];
  });
  const remainder = fromPaise(toPaise(subtotal) - totalPaise);
  if (remainder) lines.push({ controlKind, [side]: remainder, ...party, warehouseId: doc.warehouseId || null, description: `${label} adjustment`, dimensions: doc.dimensions });
  return lines;
}

/**
 * Posting lines for a purchase bill — the mirror of an invoice.
 *
 * Purchases and input GST are debited and the vendor credited: the business
 * owes money and has acquired cost, where a sale earns revenue and creates a
 * receivable.
 */
export function billPostingLines(bill: ClassifiedDocument & {
  partyId?: string | null;
  partyName?: string | null;
  subtotal?: number | null;
  cgstTotal?: number | null;
  sgstTotal?: number | null;
  igstTotal?: number | null;
  total?: number | null;
  tdsAmount?: number | null;
}): PostingLine[] {
  const subtotal = Number(bill.subtotal ?? 0);
  const cgst = Number(bill.cgstTotal ?? 0);
  const sgst = Number(bill.sgstTotal ?? 0);
  const igst = Number(bill.igstTotal ?? 0);
  const computed = Math.round((subtotal + cgst + sgst + igst) * 100) / 100;
  const total = Number(bill.total ?? 0) || computed;
  const rounding = Math.round((total - computed) * 100) / 100;
  /* TDS deducted at the bill: credit or payment, whichever is earlier — this
     is the earlier. Never more than what the vendor is owed. */
  const tds = Math.min(Math.max(0, Number(bill.tdsAmount ?? 0)), total);

  const lines: PostingLine[] = [];
  lines.push(...classifiedSubtotalLines('PURCHASES', 'debit', subtotal, 'Purchases', bill));
  if (cgst) lines.push({ controlKind: 'CGST_IN', debit: cgst, taxCode: 'CGST', description: 'Input CGST' });
  if (sgst) lines.push({ controlKind: 'SGST_IN', debit: sgst, taxCode: 'SGST', description: 'Input SGST' });
  if (igst) lines.push({ controlKind: 'IGST_IN', debit: igst, taxCode: 'IGST', description: 'Input IGST' });

  if (rounding > 0) lines.push({ controlKind: 'ROUNDING', debit: rounding, description: 'Rounding difference' });
  if (rounding < 0) lines.push({ controlKind: 'ROUNDING', credit: Math.abs(rounding), description: 'Rounding difference' });

  /* The deduction is owed to the department, not the vendor — so it lands in
     TDS Payable and the vendor's payable is smaller by exactly that much.
     One entry, still balanced: debits unchanged, the credit side split. */
  if (tds) {
    lines.push({ controlKind: 'TDS_PAYABLE', credit: tds, description: 'TDS deducted at source' });
  }

  lines.push({
    controlKind: 'AP',
    credit: Math.round((total - tds) * 100) / 100,
    partyType: 'VENDOR',
    partyId: bill.partyId || null,
    description: `Bill from ${bill.partyName || 'vendor'}`,
  });

  return lines;
}

/**
 * Posting lines for an expense voucher.
 *
 * Same shape as a bill with one difference of account: the cost lands in
 * Indirect Expenses rather than Purchases, so trading and operating spend
 * stay separable on the P&L. The credit still goes to Accounts Payable —
 * an unpaid expense is owed to a party exactly like an unpaid bill, and
 * settlement flows through the same payments machinery.
 */
export function expensePostingLines(expense: ClassifiedDocument & {
  partyId?: string | null;
  partyName?: string | null;
  subtotal?: number | null;
  cgstTotal?: number | null;
  sgstTotal?: number | null;
  igstTotal?: number | null;
  total?: number | null;
  tdsAmount?: number | null;
}): PostingLine[] {
  const subtotal = Number(expense.subtotal ?? 0);
  const cgst = Number(expense.cgstTotal ?? 0);
  const sgst = Number(expense.sgstTotal ?? 0);
  const igst = Number(expense.igstTotal ?? 0);
  const computed = Math.round((subtotal + cgst + sgst + igst) * 100) / 100;
  const total = Number(expense.total ?? 0) || computed;
  const rounding = Math.round((total - computed) * 100) / 100;
  const tds = Math.min(Math.max(0, Number(expense.tdsAmount ?? 0)), total);

  const lines: PostingLine[] = [];
  lines.push(...classifiedSubtotalLines('EXPENSES', 'debit', subtotal, 'Expense', expense));
  if (cgst) lines.push({ controlKind: 'CGST_IN', debit: cgst, taxCode: 'CGST', description: 'Input CGST' });
  if (sgst) lines.push({ controlKind: 'SGST_IN', debit: sgst, taxCode: 'SGST', description: 'Input SGST' });
  if (igst) lines.push({ controlKind: 'IGST_IN', debit: igst, taxCode: 'IGST', description: 'Input IGST' });

  if (rounding > 0) lines.push({ controlKind: 'ROUNDING', debit: rounding, description: 'Rounding difference' });
  if (rounding < 0) lines.push({ controlKind: 'ROUNDING', credit: Math.abs(rounding), description: 'Rounding difference' });

  /* Same split as the bill: the deduction to TDS Payable, the vendor
     credited net. */
  if (tds) {
    lines.push({ controlKind: 'TDS_PAYABLE', credit: tds, description: 'TDS deducted at source' });
  }

  lines.push({
    controlKind: 'AP',
    credit: Math.round((total - tds) * 100) / 100,
    partyType: 'VENDOR',
    partyId: expense.partyId || null,
    description: `Expense payable to ${expense.partyName || 'party'}`,
  });

  return lines;
}

/**
 * Posting lines for a credit note — a sales return.
 *
 * Exactly the reverse of the invoice: revenue and output GST come back down,
 * and the customer's balance is reduced. Posted as its own entry rather than by
 * editing the original, so both documents remain in the audit trail.
 */
export function creditNotePostingLines(note: ClassifiedDocument & {
  partyId?: string | null;
  partyName?: string | null;
  subtotal?: number | null;
  cgstTotal?: number | null;
  sgstTotal?: number | null;
  igstTotal?: number | null;
  total?: number | null;
}): PostingLine[] {
  const subtotal = Number(note.subtotal ?? 0);
  const cgst = Number(note.cgstTotal ?? 0);
  const sgst = Number(note.sgstTotal ?? 0);
  const igst = Number(note.igstTotal ?? 0);
  const computed = Math.round((subtotal + cgst + sgst + igst) * 100) / 100;
  const total = Number(note.total ?? 0) || computed;
  const rounding = Math.round((total - computed) * 100) / 100;

  const lines: PostingLine[] = [];
  lines.push(...classifiedSubtotalLines('SALES', 'debit', subtotal, 'Sales return', note));
  if (cgst) lines.push({ controlKind: 'CGST_OUT', debit: cgst, taxCode: 'CGST', description: 'Output CGST reversed' });
  if (sgst) lines.push({ controlKind: 'SGST_OUT', debit: sgst, taxCode: 'SGST', description: 'Output SGST reversed' });
  if (igst) lines.push({ controlKind: 'IGST_OUT', debit: igst, taxCode: 'IGST', description: 'Output IGST reversed' });

  if (rounding > 0) lines.push({ controlKind: 'ROUNDING', debit: rounding, description: 'Rounding difference' });
  if (rounding < 0) lines.push({ controlKind: 'ROUNDING', credit: Math.abs(rounding), description: 'Rounding difference' });

  lines.push({
    controlKind: 'AR',
    credit: total,
    partyType: 'CUSTOMER',
    partyId: note.partyId || null,
    description: `Credit note to ${note.partyName || 'customer'}`,
  });

  return lines;
}

/** Posting lines for a debit note — a purchase return, the mirror of the above. */
export function debitNotePostingLines(note: ClassifiedDocument & {
  partyId?: string | null;
  partyName?: string | null;
  subtotal?: number | null;
  cgstTotal?: number | null;
  sgstTotal?: number | null;
  igstTotal?: number | null;
  total?: number | null;
}): PostingLine[] {
  const subtotal = Number(note.subtotal ?? 0);
  const cgst = Number(note.cgstTotal ?? 0);
  const sgst = Number(note.sgstTotal ?? 0);
  const igst = Number(note.igstTotal ?? 0);
  const computed = Math.round((subtotal + cgst + sgst + igst) * 100) / 100;
  const total = Number(note.total ?? 0) || computed;
  const rounding = Math.round((total - computed) * 100) / 100;

  const lines: PostingLine[] = [
    {
      controlKind: 'AP',
      debit: total,
      partyType: 'VENDOR',
      partyId: note.partyId || null,
      description: `Debit note to ${note.partyName || 'vendor'}`,
    },
  ];

  lines.push(...classifiedSubtotalLines('PURCHASES', 'credit', subtotal, 'Purchase return', note));
  if (cgst) lines.push({ controlKind: 'CGST_IN', credit: cgst, taxCode: 'CGST', description: 'Input CGST reversed' });
  if (sgst) lines.push({ controlKind: 'SGST_IN', credit: sgst, taxCode: 'SGST', description: 'Input SGST reversed' });
  if (igst) lines.push({ controlKind: 'IGST_IN', credit: igst, taxCode: 'IGST', description: 'Input IGST reversed' });

  if (rounding > 0) lines.push({ controlKind: 'ROUNDING', credit: rounding, description: 'Rounding difference' });
  if (rounding < 0) lines.push({ controlKind: 'ROUNDING', debit: Math.abs(rounding), description: 'Rounding difference' });

  return lines;
}

/** Trial balance from POSTED lines only. */
export async function trialBalance(opts: {
  accountId: string;
  orgId: string;
  branchId?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const where: Prisma.JournalLineWhereInput = {
    accountId: opts.accountId,
    orgId: opts.orgId,
    ...(opts.branchId ? { branchId: opts.branchId } : {}),
    entry: {
      // POSTED *and* REVERSED, both of which are real postings.
      //
      // reverseEntry writes a contra entry and marks the original REVERSED.
      // Counting only POSTED therefore removed the original from the books
      // while still applying its contra, so every reversal moved the trial
      // balance by twice the amount: deleting a 1,000 invoice took 2,000 off
      // sales. The original and its contra both belong in the books, where
      // they cancel to zero; REVERSED is an audit label, not an exclusion.
      status: { in: ['POSTED', 'REVERSED'] },
      ...(opts.fromDate || opts.toDate
        ? {
            date: {
              ...(opts.fromDate ? { gte: opts.fromDate } : {}),
              ...(opts.toDate ? { lte: opts.toDate } : {}),
            },
          }
        : {}),
    },
  };

  const lines = await prisma.journalLine.findMany({
    where,
    select: {
      debit: true,
      credit: true,
      ledgerAccount: { select: { id: true, code: true, name: true, accountType: true, controlKind: true } },
    },
  });

  const byAccount = new Map<
    string,
    { id: string; code: string; name: string; accountType: string; controlKind: string | null; debitPaise: number; creditPaise: number }
  >();

  for (const l of lines) {
    const a = l.ledgerAccount;
    const row =
      byAccount.get(a.id) ||
      { id: a.id, code: a.code, name: a.name, accountType: a.accountType, controlKind: a.controlKind, debitPaise: 0, creditPaise: 0 };
    row.debitPaise += Math.round(Number(l.debit) * 100);
    row.creditPaise += Math.round(Number(l.credit) * 100);
    byAccount.set(a.id, row);
  }

  const rows = Array.from(byAccount.values())
    .map((r) => {
      const netPaise = r.debitPaise - r.creditPaise;
      return {
        accountId: r.id,
        code: r.code,
        name: r.name,
        accountType: r.accountType,
        controlKind: r.controlKind,
        debit: fromPaise(r.debitPaise),
        credit: fromPaise(r.creditPaise),
        closingDebit: netPaise > 0 ? fromPaise(netPaise) : 0,
        closingCredit: netPaise < 0 ? fromPaise(-netPaise) : 0,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  const totalDebitPaise = rows.reduce((s, r) => s + Math.round(r.debit * 100), 0);
  const totalCreditPaise = rows.reduce((s, r) => s + Math.round(r.credit * 100), 0);

  return {
    rows,
    totals: {
      debit: fromPaise(totalDebitPaise),
      credit: fromPaise(totalCreditPaise),
      difference: fromPaise(totalDebitPaise - totalCreditPaise),
      balanced: totalDebitPaise === totalCreditPaise,
    },
  };
}
