import { ApprovalError, evaluateApproval, findMatchingRules } from '../services/approvals.js';
import { paymentLedgerAllocationSchema, paymentCounterLines } from '../services/paymentAllocations.js';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize, requireAnyPermission } from '../middleware/rbac.js';
import { ownDocsWhere } from '../services/access.js';
import { recordAudit } from '../services/auditTrail.js';
import { PermissionAction } from '../constants/enums.js';
import { ensureLedgerSetup, postEntry, reverseEntry } from '../services/ledger.js';
import { allocateNumber, ensureDefaultSeries } from '../services/numbering.js';
import { receiptAccountsFor } from '../services/receiptAccounts.js';
import { isFeatureEnabled } from '../services/features.js';
import { baseCurrencyFor, isBase, rateFor, round2, toBase } from '../services/fx.js';
import { assertPeriodUnlocked } from '../services/periodLock.js';
import {
  OverAllocationError,
  assertAllocationsFit,
  recalcDocumentSettlement,
  recalcSettlementForPayment,
} from '../services/settlement.js';
import { recordBankDateChange } from '../services/bankDateAudit.js';

/**
 * Receipts and payments.
 *
 * One record regardless of which screen created it. The alternative — a
 * voucher screen and a bank-book screen writing separate rows — is how the same
 * receipt ends up in the books twice, which is the duplicate problem bank
 * reconciliation is usually asked to clean up afterwards.
 */
export const paymentsRouter = Router();
paymentsRouter.use(requireAuth, requireTenantContext);

const RECEIPT = { module: 'SALES', resource: 'Receipts' } as const;
const PAYMENT = { module: 'PURCHASE', resource: 'Payments' } as const;

const orgOk = (req: any, res: any) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    res.status(403).json({ error: 'orgId mismatch' });
    return false;
  }
  return true;
};

class StatementAlreadyAllocated extends Error {}

const paymentSchema = z.object({
  sourceBankEntryId: z.string().trim().min(1).optional(),
  direction: z.enum(['RECEIPT', 'PAYMENT']),
  seriesId: z.string().optional(),
  number: z.string().min(1).optional(),
  date: z.string().min(1),
  partyType: z.enum(['CUSTOMER', 'VENDOR']).optional().nullable(),
  partyId: z.string().optional().nullable(),
  partyName: z.string().max(200).optional().nullable(),
  /** Requirement 14: the mode is a real cash or bank ledger, not a free label. */
  ledgerAccountId: z.string().min(1),
  /** Omit for the base currency. */
  currency: z.string().length(3).optional(),
  exchangeRate: z.number().positive().optional(),
  instrumentRef: z.string().max(100).optional().nullable(),
  instrumentDate: z.string().max(20).optional().nullable(),
  amount: z.number().positive(),
  notes: z.string().max(500).optional().nullable(),
  ledgerAllocations: z.array(paymentLedgerAllocationSchema).max(1000).optional(),
  allocations: z
    .array(z.object({ docType: z.enum(['INVOICE', 'BILL']), docId: z.string().min(1), amount: z.number().positive() }))
    .optional(),
  /*
   * What settled the document without reaching the bank.
   *
   * `amount` stays the cash that actually moved, so bank balances and
   * reconciliation are unaffected by this. A deduction is an additional debit —
   * tax the customer withheld against our PAN, or what the bank took on the way
   * through — and the party is credited with the sum of the two, because that
   * is how much of the invoice is now settled.
   */
  deductions: z
    .array(
      z.object({
        kind: z.enum(['TDS', 'BANK_CHARGES', 'OTHER']),
        ledgerAccountId: z.string().min(1).optional(),
        amount: z.number().positive(),
        note: z.string().max(120).optional().nullable(),
      })
    )
    .optional(),
});

function deductionAccount(deduction: { kind: string; ledgerAccountId?: string }, receipt: boolean) {
  if (deduction.kind === 'TDS') {
    if (deduction.ledgerAccountId) return { ledgerAccountId: deduction.ledgerAccountId };
    return { controlKind: receipt ? 'TDS_RECEIVABLE' as const : 'TDS_PAYABLE' as const };
  }
  return { controlKind: deduction.kind === 'BANK_CHARGES' ? 'BANK_CHARGES' as const : 'EXPENSES' as const };
}

const postingDetails = (row: any) => { try { return JSON.parse(row.postingDetailsJson || '{}'); } catch { return {}; } };
const normalize = (row: any) => ({
  ...postingDetails(row),
  ...row,
  amount: Number(row.amount),
  allocations: (row.allocations || []).map((a: any) => ({ ...a, amount: Number(a.amount) })),
});

const permsFor = (direction: string) => (direction === 'RECEIPT' ? RECEIPT : PAYMENT);

/** The cash and bank ledgers a payment may be made through. */
/*
 * The company's cash and bank accounts, offered wherever money is taken or
 * paid. It used to answer anybody signed in (A-22); now whoever takes or pays
 * money, or keeps the cash book.
 */
paymentsRouter.get(
  '/orgs/:orgId/payment-modes',
  requireAnyPermission(
    ['SALES', PermissionAction.CREATE, 'Receipts'],
    ['SALES', PermissionAction.CREATE, 'Invoices'],
    ['PURCHASE', PermissionAction.CREATE, 'Payments'],
    ['PURCHASE', PermissionAction.CREATE, 'Bills'],
    ['EXPENSES', PermissionAction.CREATE, 'Expenses'],
    ['CASHBANK', PermissionAction.VIEW, 'Cash & Bank'],
  ),
  async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  await ensureLedgerSetup(accountId, orgId, req.auth!.userId);

  // Only the cash and bank accounts somebody actually opened. Setup creates a
  // Cash-in-Hand and a Bank Accounts control account for every org so that
  // postings resolve, and those were being offered here as though the user had
  // set them up — a business with no ledgers of its own was invited to receive
  // money into an account it had never heard of. They stay in the chart and
  // keep taking the postings; they are just not choices.
  /* The rule lives in one place now, because POS needs the same answer when it
     validates where a tender posts, and two copies of a rule about where money
     may land would drift. */
  const accounts = await receiptAccountsFor(prisma, { orgId, branchId });
  const includeBranch = req.query.includeBranch === 'true';
  const modes = accounts.map(({ id, code, name, controlKind, branchId }) => ({
    id, code, name, controlKind, ...(includeBranch ? { branchId } : {}),
  }));

  res.json({ modes });
});

paymentsRouter.get('/orgs/:orgId/payments', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const direction = String(req.query.direction || 'RECEIPT') === 'PAYMENT' ? 'PAYMENT' : 'RECEIPT';

  // Receipts and payments are two resources; the query says which is asked for.
  // Deciding it here also records whether the caller is limited to their own
  // documents, which the filter below reads.
  const perms = permsFor(direction);
  const refusal = await authorize(req, perms.module, PermissionAction.VIEW, perms.resource);
  if (refusal) return res.status(refusal.status).json(refusal.body);

  const rows = await prisma.payment.findMany({
    where: {
      accountId,
      orgId,
      branchId,
      direction,
      ...ownDocsWhere(req),
      ...(String(req.query.unreconciled || '') === 'true' ? { reconciled: false } : {}),
    },
    /* ?limit (default 100, most 500) and ?offset page through every payment; `id` keeps the pages from overlapping. */
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: Math.min(500, Math.max(1, Number(req.query.limit) || 100)),
    skip: Math.max(0, Number(req.query.offset) || 0),
    include: { allocations: true },
  });

  const accountIds = [...new Set(rows.map((row) => row.ledgerAccountId).filter(Boolean))];
  const accounts = accountIds.length ? await prisma.ledgerAccount.findMany({
    where: { accountId, orgId, id: { in: accountIds } },
    select: { id: true, name: true, controlKind: true },
  }) : [];
  const byId = new Map(accounts.map((account) => [account.id, account]));
  res.json({ payments: rows.map((row) => {
    const ledger = byId.get(row.ledgerAccountId);
    return {
      ...normalize(row),
      ledgerAccountName: ledger?.name || '',
      ledgerControlKind: ledger?.controlKind || '',
    };
  }) });
});

paymentsRouter.post('/orgs/:orgId/payments', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const userId = req.auth!.userId;
  const body = paymentSchema.parse(req.body);

  // Permission depends on the direction, so it is checked here rather than as
  // route middleware.
  const perms = permsFor(body.direction);
  if (await authorize(req, perms.module, PermissionAction.CREATE, perms.resource)) {
    return res.status(403).json({ error: `You do not have permission to create ${perms.resource.toLowerCase()}` });
  }
  if (body.sourceBankEntryId) {
    const refusal = await authorize(req, 'CASHBANK', PermissionAction.CREATE, 'Cash & Bank');
    if (refusal) return res.status(refusal.status).json(refusal.body);
  }
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date });

  const mode = await prisma.ledgerAccount.findFirst({
    where: { id: body.ledgerAccountId, orgId, isActive: true, controlKind: { in: ['CASH', 'BANK'] } },
  });
  if (!mode) return res.status(400).json({ error: 'Choose a cash or bank account for this payment' });

  const deductionTotal = round2((body.deductions || []).reduce((sum, d) => sum + d.amount, 0));
  // What the document was settled by: the cash, plus everything deducted from
  // it on the way. Allocations are measured against this, not against the cash.
  const settledTotal = round2(body.amount + deductionTotal);
  if (body.ledgerAllocations?.length) {
    try { paymentCounterLines(body, settledTotal, 1, 0); } catch (error: any) { return res.status(400).json({ error: error.message }); }
    const ids = [...new Set(body.ledgerAllocations.map(line => line.ledgerAccountId))];
    const eligible = await prisma.ledgerAccount.count({ where: { id: { in: ids }, accountId, orgId, isActive: true } });
    if (eligible !== ids.length || ids.includes(body.ledgerAccountId)) return res.status(400).json({ error: 'Choose active counter ledgers from this organisation, excluding the cash/bank account.' });
  }


  const allocationTotal = (body.allocations || []).reduce((sum, a) => sum + a.amount, 0);
  if (allocationTotal > settledTotal + 0.005) {
    return res.status(400).json({ error: 'Allocated amount is more than the payment' });
  }

  // Requirement 8. The ledger is kept in the base currency, so the rate is
  // resolved before anything is written — a payment whose rate cannot be found
  // must not reach the books at a wrong number.
  const baseCurrency = await baseCurrencyFor(accountId, orgId);
  const multiCurrencyOn = await isFeatureEnabled(accountId, orgId, 'multiCurrency');
  const payCurrency = multiCurrencyOn ? String(body.currency || baseCurrency).toUpperCase() : baseCurrency;
  let payRate = 1;
  try {
    payRate = isBase(payCurrency, baseCurrency) ? 1 : Number(body.exchangeRate || 0);
    if (!isBase(payCurrency, baseCurrency) && !(payRate > 0)) throw new Error(`Enter the conversion rate from ${payCurrency} to ${baseCurrency}`);
  } catch (e: any) {
    return res.status(400).json({ error: String(e?.message || e) });
  }

  // Each allocated invoice was booked at its own rate. Settling it at a
  // different one is a realised gain or loss, and it belongs in its own account
  // rather than quietly adjusting revenue or the bank.
  const invoiceIds = (body.allocations || []).filter((a) => a.docType === 'INVOICE').map((a) => a.docId);
  const bookedRates = new Map<string, number>();
  if (invoiceIds.length) {
    // An IN list built by hand needs one placeholder per id, and those
    // placeholders are SQLite's. Prisma builds the list for whatever the
    // datasource is.
    const rows = await prisma.invoice.findMany({
      where: { orgId, id: { in: invoiceIds } },
      select: { id: true, exchangeRate: true },
    });
    for (const r of rows) bookedRates.set(String(r.id), Number(r.exchangeRate) || 1);
  }

  // Positive is a gain: more base currency came in than the receivable was
  // carried at. Summing per allocation is what makes the entry balance —
  // the difference is exactly bank-side minus party-side.
  const fxDifference = round2(
    (body.allocations || []).reduce((sum, a) => {
      const booked = bookedRates.get(String(a.docId));
      if (!booked) return sum;
      return sum + (toBase(a.amount, payRate) - toBase(a.amount, booked));
    }, 0)
  );

  if ((await findMatchingRules({ accountId, orgId, branchId, docType: body.direction, amount: body.amount })).length) {
    const draft = await prisma.pendingApprovalDoc.create({ data: {
      accountId, orgId, branchId, docType: body.direction,
      dataJson: JSON.stringify({
        body,
        mode: { id: mode.id, controlKind: mode.controlKind },
        payCurrency,
        payRate,
        deductionTotal,
        settledTotal,
        fxDifference,
      }),
      createdByUserId: userId,
    } });
    try {
      const outcome = await evaluateApproval({ accountId, orgId, branchId, userId, docType: body.direction, docId: draft.id, amount: body.amount });
      if (outcome.required) {
        return res.status(202).json({ approvalRequired: true, docId: draft.id, ruleName: outcome.ruleName });
      }
    } catch (e: any) {
      await prisma.pendingApprovalDoc.delete({ where: { id: draft.id } });
      if (e instanceof ApprovalError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    // No approval required — discard draft and proceed.
    await prisma.pendingApprovalDoc.delete({ where: { id: draft.id } });
  }

  let created;
  try {
    created = await postPayment({ accountId, orgId, branchId, userId, body, mode, payCurrency, payRate, deductionTotal, settledTotal, fxDifference });
  } catch (error) {
    if (error instanceof ApprovalError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  /* The settled documents travel back with the receipt, so a browser holding
     its own copy can take the server's numbers instead of recomputing them. */
  const receipt = created.direction === 'RECEIPT';
  await recordAudit(req, { entity: receipt ? 'RECEIPT' : 'PAYMENT', entityId: created.id, action: 'CREATE',
    message: `Recorded ${receipt ? 'receipt' : 'payment'} ${created.number}`, metadata: { voucherNumber: created.number, direction: created.direction } });
  res.status(201).json({ payment: normalize(created), settlements: (created as any).settlements ?? [] });
});

// Approval releases the same validated allocation and posting path as immediate entry.
// Reuse the held ID so two retries cannot create separate payments.
export async function releasePayment(context: {
  accountId: string; orgId: string; branchId: string; userId: string; docType: string; docId: string;
}, dataJson: string) {
  const { accountId, orgId, branchId, userId, docId: pendingId } = context;
  const held = JSON.parse(dataJson);
  const body = paymentSchema.parse(held.body);
  if (body.direction !== context.docType || body.ledgerAccountId !== held.mode.id) throw new ApprovalError('Invalid held payment', 409);
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date });
  const { mode, payCurrency, payRate, deductionTotal, settledTotal, fxDifference } = held;
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date });
  const current = await prisma.ledgerAccount.findFirst({ where: { id: mode.id, accountId, orgId, isActive: true, OR: [{branchId: null}, {branchId}] } });
  if (!current || current.controlKind !== mode.controlKind) throw new ApprovalError('The payment account is no longer available.', 409);
  await postPayment({ accountId, orgId, branchId, userId, pendingId, body, mode, payCurrency, payRate, deductionTotal, settledTotal, fxDifference });
}

async function postPayment({ accountId, orgId, branchId, userId, pendingId, body, mode, payCurrency, payRate, deductionTotal, settledTotal, fxDifference }: {
  accountId: string; orgId: string; branchId: string; userId: string; pendingId?: string;
  body: z.infer<typeof paymentSchema>; mode: { id: string; controlKind: string | null };
  payCurrency: string; payRate: number; deductionTotal: number; settledTotal: number; fxDifference: number;
}) {
  await ensureDefaultSeries({ accountId, orgId, branchId, docType: body.direction, userId });

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
    /*
     * The balance check and the allocation write happen in one transaction, so
     * two receipts racing for the same invoice cannot each read a balance that
     * the other is about to consume.
     */
    await assertAllocationsFit(tx, {
      accountId,
      orgId,
      direction: body.direction,
      allocations: (body.allocations || []) as Array<{ docType: 'INVOICE' | 'BILL'; docId: string; amount: number }>,
    });

    const number =
      String(body.number || '').trim() ||
      (
        await allocateNumber(tx, {
          accountId,
          orgId,
          branchId,
          docType: body.direction, seriesId: body.seriesId,
          userId,
          date: body.date,
        })
      ).number;

    const payment = await tx.payment.create({
      data: {
        ...(pendingId ? { id: pendingId } : {}),
        accountId,
        orgId,
        branchId,
        direction: body.direction,
        number,
        date: body.date,
        partyType: body.partyType ?? null,
        partyId: body.partyId ?? null,
        partyName: body.partyName ?? null,
        ledgerAccountId: body.ledgerAccountId,
        instrumentRef: body.instrumentRef ?? null,
        instrumentDate: body.instrumentDate ?? null,
        amount: new Prisma.Decimal(body.amount.toFixed(2)),
        currency: payCurrency,
        exchangeRate: new Prisma.Decimal(String(payRate)),
        notes: body.notes ?? null,
        postingDetailsJson: JSON.stringify({ ledgerAllocations: body.ledgerAllocations || [], deductions: body.deductions || [] }),
        createdByUserId: userId,
        allocations: {
          create: (body.allocations || []).map((a) => ({
            accountId,
            orgId,
            branchId,
            docType: a.docType,
            docId: a.docId,
            amount: new Prisma.Decimal(a.amount.toFixed(2)),
          })),
        },
      },
      include: { allocations: true },
    });

    // Claim the imported line in the voucher transaction. A competing save must
    // roll back its voucher, even if it chose a different voucher number.
    if (body.sourceBankEntryId) {
      const claimed = await tx.bankBookEntry.updateMany({
        where: {
          id: body.sourceBankEntryId, accountId, orgId, branchId,
          ledgerAccountId: body.ledgerAccountId, source: 'STATEMENT',
          direction: body.direction === 'RECEIPT' ? 'IN' : 'OUT',
          date: body.date, amount: payment.amount, linkedPaymentId: null,
          contraLedgerAccountId: null, reconciled: false,
        },
        data: { linkedPaymentId: payment.id },
      });
      if (claimed.count !== 1) throw new StatementAlreadyAllocated();
    }

    /*
     * Settlement is derived here, from the allocations this transaction has
     * just written, and never accumulated onto whatever the document was
     * carrying. It is the same transaction on purpose: a receipt that is saved
     * while the invoice it settles still reads Unpaid is the defect this
     * exists to remove.
     */
    const settlements = await recalcSettlementForPayment(tx, { accountId, orgId, paymentId: payment.id });

    // Claiming the statement, posting the journal and marking an approval
    // complete must commit together. A retry cannot create a second voucher.
    await postEntry({
      accountId,
      orgId,
      branchId,
      userId,
      date: body.date,
      journalCode: mode.controlKind === 'BANK' ? 'BNK' : 'CSH',
      narration: `${body.direction === 'RECEIPT' ? 'Receipt' : 'Payment'} ${payment.number}${
        body.partyName ? ` - ${body.partyName}` : ''
      }`,
      sourceDocType: body.direction,
      sourceDocId: payment.id,
      lines:
        body.direction === 'RECEIPT'
          ? [
              // Cash side at the payment's own rate; party side at the rate the
              // receivable was carried at, with the difference taken to
              // exchange gain/loss. The three always foot to zero because the
              // difference is defined as the gap between the first two.
              { ledgerAccountId: mode.id, debit: toBase(body.amount, payRate), description: 'Money received' },
              /*
               * Each deduction is its own debit, at the payment's own rate.
               * TDS is an asset — tax already paid on our behalf, claimed
               * against the year's liability. Bank and other charges are
               * expenses. Neither reached the bank, and both settled the
               * invoice, which is why the credit below is the sum.
               */
              ...(body.deductions || []).map((d) => ({
                ...deductionAccount(d, true),
                debit: toBase(d.amount, payRate),
                description:
                  d.note ||
                  (d.kind === 'TDS' ? 'TDS deducted by customer' : d.kind === 'BANK_CHARGES' ? 'Bank charges' : 'Other charges'),
              })),
              ...(paymentCounterLines(body, settledTotal, payRate, fxDifference) || [{ controlKind: 'AR' as const, credit: round2(toBase(settledTotal, payRate) - fxDifference), partyType: 'CUSTOMER' as const, partyId: body.partyId || null, description: `From ${body.partyName || 'customer'}` }]),
              ...(fxDifference === 0
                ? []
                : [
                    fxDifference > 0
                      ? { controlKind: 'FX_GAIN_LOSS' as const, credit: fxDifference, description: 'Exchange gain on settlement' }
                      : { controlKind: 'FX_GAIN_LOSS' as const, debit: -fxDifference, description: 'Exchange loss on settlement' },
                  ]),
            ]
          : [
              /*
               * The vendor is debited with what the bill was SETTLED by, not
               * with the cash that left the bank.
               *
               * This branch used to debit `body.amount` and emit no deduction
               * lines at all, while the allocation check above measured against
               * `settledTotal`. So a 1,00,000 bill paid as 90,000 with 10,000
               * TDS was knocked off in full in the payments module and reduced
               * Accounts Payable by 90,000 in the ledger — the party ledger and
               * its control account disagreed by the deduction on every such
               * payment, permanently, and the tax owed to the government was
               * recorded nowhere. The receipt branch above always did this
               * correctly; this one did not.
               */
              ...(paymentCounterLines(body, settledTotal, payRate, fxDifference) || [{ controlKind: 'AP' as const, debit: round2(toBase(settledTotal, payRate) - fxDifference), partyType: 'VENDOR' as const, partyId: body.partyId || null, description: `To ${body.partyName || 'vendor'}` }]),
              { ledgerAccountId: mode.id, credit: toBase(body.amount, payRate), description: 'Money paid' },
              /*
               * Each deduction is its own credit. TDS we withhold is a
               * liability until the challan is paid; anything else the payment
               * was settled by without cash moving is credited to the same
               * place its receipt-side twin debits.
               */
              ...(body.deductions || []).map((d) => ({
                ...deductionAccount(d, false),
                credit: toBase(d.amount, payRate),
                description:
                  d.note ||
                  (d.kind === 'TDS' ? 'TDS deducted from vendor' : d.kind === 'BANK_CHARGES' ? 'Bank charges' : 'Other deduction'),
              })),
              ...(fxDifference === 0
                ? []
                : [
                    fxDifference > 0
                      ? { controlKind: 'FX_GAIN_LOSS' as const, credit: fxDifference, description: 'Exchange gain on settlement' }
                      : { controlKind: 'FX_GAIN_LOSS' as const, debit: -fxDifference, description: 'Exchange loss on settlement' },
                  ]),
            ],
    }, tx);
    if (pendingId) {
      await tx.pendingApprovalDoc.update({ where: { id: pendingId, accountId, orgId, branchId, status: 'PENDING' }, data: { status: 'POSTED' } });
    }
    return Object.assign(payment, { settlements });
    // Number allocation and posting share a transaction. Allow the same
    // bounded wait as invoices when several cashiers use a single series.
    }, { timeout: 20_000 });
  } catch (e: any) {
    if (e?.code === 'P2028' || e?.code === 'P2024') {
      throw new ApprovalError('The voucher took too long to save. Check the register before trying again.', 503);
    }
    if (e instanceof StatementAlreadyAllocated) throw new ApprovalError('This statement entry is already allocated.', 409);
    if (e instanceof OverAllocationError) throw new ApprovalError(e.message, e.status);
    if (String(e?.code || '') === 'P2002') throw new ApprovalError('That receipt or payment number is already used in this company.', 409);
    throw e;
  }

  return created;
}


/**
 * Editing a receipt.
 *
 * The old journal entry is reversed, the allocations are replaced, settlement
 * is worked out again and a fresh entry is posted, all in one transaction, so
 * the books never hold a receipt with no entry or with two.
 */
paymentsRouter.put('/orgs/:orgId/payments/:paymentId', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;
  const userId = req.auth!.userId;
  const body = paymentSchema.parse(req.body);
  if (body.direction !== 'RECEIPT') return res.status(400).json({ error: 'Only receipts can be edited here' });
  // Also records whether the caller is limited to their own documents, which
  // the lookup below reads.
  const refusal = await authorize(req, RECEIPT.module, PermissionAction.EDIT, RECEIPT.resource);
  if (refusal) return res.status(refusal.status).json(refusal.body);

  const original = await prisma.payment.findFirst({
    where: { id: String(req.params.paymentId), accountId, orgId, branchId, direction: 'RECEIPT', ...ownDocsWhere(req) },
    include: { allocations: true },
  });
  if (!original) return res.status(404).json({ error: 'Receipt not found' });
  await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: original.date });
  if (body.date !== original.date) await assertPeriodUnlocked({ accountId, orgId, userId, module: 'cashBank', date: body.date });
  if (original.status !== 'POSTED') return res.status(409).json({ error: 'Only posted receipts can be edited' });
  const sourceLine = await prisma.bankBookEntry.findFirst({ where: { accountId, orgId, linkedPaymentId: original.id } });
  if (sourceLine && (sourceLine.reconciled || sourceLine.ledgerAccountId !== body.ledgerAccountId ||
      sourceLine.date !== body.date || !sourceLine.amount.equals(body.amount))) {
    return res.status(409).json({ error: 'Keep the original statement amount, date and bank account. Unreconcile the entry before editing.' });
  }
  if (original.reconciled) return res.status(409).json({ error: 'Unreconcile this receipt before editing it' });
  const mode = await prisma.ledgerAccount.findFirst({
    where: { id: body.ledgerAccountId, orgId, isActive: true, controlKind: { in: ['CASH', 'BANK'] } },
  });
  if (!mode) return res.status(400).json({ error: 'Choose a cash or bank account for this receipt' });
  const deductionTotal = round2((body.deductions || []).reduce((sum, deduction) => sum + deduction.amount, 0));
  const settledTotal = round2(body.amount + deductionTotal);
  if (body.ledgerAllocations?.length) {
    try { paymentCounterLines(body, settledTotal, 1, 0); } catch (error: any) { return res.status(400).json({ error: error.message }); }
    const ids = [...new Set(body.ledgerAllocations.map(line => line.ledgerAccountId))];
    const eligible = await prisma.ledgerAccount.count({ where: { id: { in: ids }, accountId, orgId, isActive: true } });
    if (eligible !== ids.length || ids.includes(body.ledgerAccountId)) return res.status(400).json({ error: 'Choose active counter ledgers from this organisation, excluding the cash/bank account.' });
  }

  if ((body.allocations || []).reduce((sum, allocation) => sum + allocation.amount, 0) > settledTotal + 0.005) {
    return res.status(400).json({ error: 'Allocated amount is more than the receipt' });
  }
  const baseCurrency = await baseCurrencyFor(accountId, orgId);
  const multiCurrencyOn = await isFeatureEnabled(accountId, orgId, 'multiCurrency');
  const payCurrency = multiCurrencyOn ? String(body.currency || baseCurrency).toUpperCase() : baseCurrency;
  const payRate = isBase(payCurrency, baseCurrency) ? 1 : Number(body.exchangeRate || 0);
  if (!(payRate > 0)) return res.status(400).json({ error: `Enter the conversion rate from ${payCurrency} to ${baseCurrency}` });
  const invoiceIds = (body.allocations || []).filter((allocation) => allocation.docType === 'INVOICE').map((allocation) => allocation.docId);
  const bookedRates = new Map<string, number>();
  if (invoiceIds.length) {
    const invoices = await prisma.invoice.findMany({ where: { orgId, id: { in: invoiceIds } }, select: { id: true, exchangeRate: true } });
    for (const invoice of invoices) bookedRates.set(invoice.id, Number(invoice.exchangeRate) || 1);
  }
  const fxDifference = round2((body.allocations || []).reduce((sum, allocation) => {
    const booked = bookedRates.get(allocation.docId);
    return booked ? sum + toBase(allocation.amount, payRate) - toBase(allocation.amount, booked) : sum;
  }, 0));

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const oldEntries = await tx.journalEntry.findMany({
        where: { accountId, orgId, sourceDocType: 'RECEIPT', sourceDocId: original.id, status: 'POSTED', reversesId: null },
        select: { id: true },
      });
      for (const entry of oldEntries) await reverseEntry({ accountId, orgId, branchId, userId, entryId: entry.id, narration: `Reversal of receipt ${original.number} after edit` }, tx);

      await tx.paymentAllocation.deleteMany({ where: { paymentId: original.id, accountId, orgId } });
      await assertAllocationsFit(tx, {
        accountId, orgId,
        direction: 'RECEIPT',
        allocations: (body.allocations || []) as Array<{ docType: 'INVOICE' | 'BILL'; docId: string; amount: number }>,
      });
      const receipt = await tx.payment.update({
        where: { id: original.id },
        data: {
          number: String(body.number || original.number).trim(), date: body.date,
          partyType: body.partyType ?? null, partyId: body.partyId ?? null, partyName: body.partyName ?? null,
          ledgerAccountId: body.ledgerAccountId, instrumentRef: body.instrumentRef ?? null,
          instrumentDate: body.instrumentDate ?? null,
          amount: new Prisma.Decimal(body.amount.toFixed(2)), currency: payCurrency,
          exchangeRate: new Prisma.Decimal(String(payRate)), notes: body.notes ?? null,
          postingDetailsJson: JSON.stringify({ ledgerAllocations: body.ledgerAllocations || [], deductions: body.deductions || [] }),
          allocations: { create: (body.allocations || []).map((allocation) => ({
            accountId, orgId, branchId, docType: allocation.docType, docId: allocation.docId,
            amount: new Prisma.Decimal(allocation.amount.toFixed(2)),
          })) },
        },
        include: { allocations: true },
      });
      const settlements = await recalcSettlementForPayment(tx, { accountId, orgId, paymentId: original.id });
      // A document the receipt no longer settles has to be worked out again too.
      const newDocumentKeys = new Set((body.allocations || []).map((allocation) => `${allocation.docType}:${allocation.docId}`));
      for (const allocation of original.allocations) {
        const kind = String(allocation.docType) === 'BILL' ? 'BILL' as const : 'INVOICE' as const;
        if (!newDocumentKeys.has(`${kind}:${allocation.docId}`)) {
          await recalcDocumentSettlement(tx, { accountId, orgId, docType: kind, docId: allocation.docId });
        }
      }
      await postEntry({
        accountId, orgId, branchId, userId, date: body.date,
        journalCode: mode.controlKind === 'BANK' ? 'BNK' : 'CSH',
        narration: `Receipt ${receipt.number}${body.partyName ? ` - ${body.partyName}` : ''}`,
        sourceDocType: 'RECEIPT', sourceDocId: receipt.id,
        // The same lines a new receipt posts; see the create route above.
        lines: [
          { ledgerAccountId: mode.id, debit: toBase(body.amount, payRate), description: 'Money received' },
          ...(body.deductions || []).map((deduction) => ({
            ...deductionAccount(deduction, true),
            debit: toBase(deduction.amount, payRate), description: deduction.note || (deduction.kind === 'TDS' ? 'TDS deducted by customer' : deduction.kind === 'BANK_CHARGES' ? 'Bank charges' : 'Other charges'),
          })),
          ...(paymentCounterLines(body, settledTotal, payRate, fxDifference) || [{ controlKind: 'AR' as const, credit: round2(toBase(settledTotal, payRate) - fxDifference), partyType: 'CUSTOMER' as const, partyId: body.partyId || null, description: `From ${body.partyName || 'customer'}` }]),
          ...(fxDifference === 0 ? [] : [fxDifference > 0
            ? { controlKind: 'FX_GAIN_LOSS' as const, credit: fxDifference, description: 'Exchange gain on settlement' }
            : { controlKind: 'FX_GAIN_LOSS' as const, debit: -fxDifference, description: 'Exchange loss on settlement' }]),
        ],
      }, tx);
      return Object.assign(receipt, { settlements });
    });
    return res.json({ payment: normalize(updated), settlements: (updated as any).settlements ?? [] });
  } catch (error: any) {
    if (error instanceof OverAllocationError) return res.status(error.status).json({ error: error.message });
    if (String(error?.code || '') === 'P2002') return res.status(409).json({ error: 'That receipt or payment number is already used in this company.' });
    return res.status(Number(error?.status || 400)).json({ error: String(error?.message || 'Unable to update the receipt') });
  }
});

/** Reversal, not deletion: a posted payment stays in the audit trail. */
paymentsRouter.post('/orgs/:orgId/payments/:paymentId/reverse', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId, branchId } = req.tenant!;

  /*
   * Reversing is the payment's cancellation, so it needs DELETE on the
   * payment's own resource — the same right an invoice's cancellation asks
   * for. This route used to ask for nothing: anyone in the company, a
   * payroll clerk included, could reverse any receipt and its journal.
   *
   * The payment is read first because its direction decides the resource;
   * a caller limited to their own documents then gets the same 404 as for a
   * payment that does not exist.
   */
  const found = await prisma.payment.findFirst({
    where: { id: String(req.params.paymentId), accountId, orgId, branchId },
  });
  if (!found) return res.status(404).json({ error: 'Payment not found' });
  const perms = permsFor(found.direction);
  const refusal = await authorize(req, perms.module, PermissionAction.DELETE, perms.resource);
  if (refusal) return res.status(refusal.status).json(refusal.body);
  const payment = req.ownDocumentsOnly && found.createdByUserId !== req.auth!.userId ? null : found;
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'cashBank', date: payment.date });
  if (payment.status === 'REVERSED') return res.status(409).json({ error: 'Already reversed' });

  // Keep the journal, settlement and bank link together. A reconciliation
  // that won the race must leave the original voucher and journal intact.
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ledger:${orgId}:${branchId}`}, 0))`;
    const link = { accountId, orgId, linkedPaymentId: payment.id };
    await tx.$queryRaw`SELECT id FROM "BankBookEntry" WHERE "accountId" = ${accountId} AND "orgId" = ${orgId} AND "linkedPaymentId" = ${payment.id} FOR UPDATE`;
    if (await tx.bankBookEntry.findFirst({ where: { ...link, reconciled: true } })) return null;
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, accountId, orgId, branchId, status: 'POSTED', reconciled: false },
      data: { status: 'REVERSED' },
    });
    if (!changed.count) return null;
    // Exclude the contra entries from earlier receipt edits.
    const entries = await tx.journalEntry.findMany({
      where: { accountId, orgId, sourceDocType: payment.direction, sourceDocId: payment.id, status: 'POSTED', reversesId: null },
      select: { id: true },
    });
    for (const e of entries) {
      await reverseEntry({ accountId, orgId, branchId, userId: req.auth!.userId, entryId: e.id, narration: 'Payment reversed' }, tx);
    }
    await tx.bankBookEntry.updateMany({ where: link, data: { linkedPaymentId: null } });
    const row = await tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: { allocations: true } });
    const settlements = await recalcSettlementForPayment(tx, { accountId, orgId, paymentId: payment.id });
    return { row, settlements, reversedEntries: entries.length };
  });
  if (!updated) return res.status(409).json({ error: 'Refresh the voucher and unreconcile any bank match before reversing.' });
  await recordAudit(req, { entity: payment.direction, entityId: payment.id, action: 'REVERSE',
    message: 'Reversed voucher ' + payment.number });
  res.json({
    payment: normalize(updated.row),
    reversedEntries: updated.reversedEntries,
    settlements: updated.settlements,
  });
});

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

const reconcileSchema = z.object({
  reconciled: z.boolean(),
  bankDate: z.string().optional().nullable(),
  statementRef: z.string().max(120).optional().nullable(),
});

/**
 * Marks a payment against the bank statement.
 *
 * Gated on the bankReconciliation feature: a business that does not reconcile
 * never sees this, and entry is unaffected either way.
 */
paymentsRouter.patch('/orgs/:orgId/payments/:paymentId/reconcile', async (req, res) => {
  if (!orgOk(req, res)) return;
  const { accountId, orgId } = req.tenant!;

  // Matching against the bank statement is bank work, whichever direction
  // the money went.
  const refusal = await authorize(req, 'CASHBANK', PermissionAction.EDIT, 'Bank Transactions');
  if (refusal) return res.status(refusal.status).json(refusal.body);

  if (!(await isFeatureEnabled(accountId, orgId, 'bankReconciliation'))) {
    return res.status(400).json({ error: 'Bank reconciliation is switched off for this company' });
  }

  const payment = await prisma.payment.findFirst({
    where: { id: String(req.params.paymentId), accountId, orgId, branchId: req.tenant!.branchId, ...ownDocsWhere(req) },
  });
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  await assertPeriodUnlocked({ accountId, orgId, userId: req.auth!.userId, module: 'cashBank', date: payment.date });

  const body = reconcileSchema.parse(req.body);
  const next = {
    reconciled: body.reconciled,
    bankDate: body.bankDate ? new Date(body.bankDate) : body.reconciled ? new Date() : null,
    statementRef: body.statementRef ?? null,
  };
  // The state and its history commit together.
  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, accountId, orgId, status: 'POSTED', reconciled: payment.reconciled },
      data: next,
    });
    if (!changed.count) return null;
    const row = await tx.payment.findUniqueOrThrow({ where: { id: payment.id }, include: { allocations: true } });
    await recordBankDateChange(tx, {
      accountId,
      orgId,
      kind: 'PAYMENT',
      sourceId: payment.id,
      voucherNo: (payment as any).number ?? null,
      ledgerAccountId: (payment as any).ledgerAccountId ?? null,
      transactionDate: String((payment as any).date || ''),
      before: { reconciled: payment.reconciled === true, bankDate: (payment as any).bankDate ?? null },
      after: next,
      userId: req.auth!.userId,
    });
    return row;
  });

  if (!updated) return res.status(409).json({ error: 'The voucher changed. Refresh reconciliation and try again.' });
  res.json({ payment: normalize(updated) });
});
