import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/platform/index.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { PaymentsError } from './providers.js';

type Ledger = Pick<Prisma.TransactionClient, 'billingCreditEntry'>;

async function balance(db: Ledger, accountId: string) {
  const total = await db.billingCreditEntry.aggregate({ where: { accountId }, _sum: { amount: true } });
  return total._sum.amount ?? 0;
}

/** Serialize all writes to one account's ledger, including spending at invoice issue. */
async function lockAccount(tx: Prisma.TransactionClient, accountId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
  if (!rows.length) throw new PaymentsError('No such customer account.', 404);
}

export const availableSubscriptionCredits = (accountId: string) => balance(platformPrisma, accountId);

export async function subscriptionCredits(accountId: string) {
  return platformPrisma.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true, name: true, code: true } });
    if (!account) throw new PaymentsError('No such customer account.', 404);
    const [available, entries] = await Promise.all([
      balance(tx, accountId),
      tx.billingCreditEntry.findMany({ where: { accountId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
        select: { id: true, kind: true, amount: true, reason: true, createdAt: true, invoiceId: true } }),
    ]);
    return { account, balance: available, entries };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function adjustSubscriptionCredits(input: {
  id: string; accountId: string; kind: 'GRANT' | 'REMOVE'; amount: number; reason: string; operatorUserId: string;
}) {
  return platformPrisma.$transaction(async (tx) => {
    await lockAccount(tx, input.accountId);
    const delta = input.kind === 'GRANT' ? input.amount : -input.amount;
    const earlier = await tx.billingCreditEntry.findUnique({ where: { id: input.id } });
    if (earlier) {
      if (earlier.accountId !== input.accountId || earlier.amount !== delta || earlier.kind !== input.kind || earlier.reason !== input.reason || earlier.operatorUserId !== input.operatorUserId) {
        throw new PaymentsError('That adjustment request was already used.', 409);
      }
      return { entry: earlier, repeated: true };
    }
    const available = await balance(tx, input.accountId);
    if (available + delta < 0) throw new PaymentsError('That amount is more than the available credit.', 409);
    if (available + delta > 2_000_000_000) throw new PaymentsError('The resulting credit balance is too large.', 400);
    const entry = await tx.billingCreditEntry.create({ data: { ...input, amount: delta } });
    return { entry, repeated: false };
  });
}

export function mayUseSubscriptionCredits(invoice: { source: string; periodStart: string | null; periodEnd: string | null }) {
  return invoice.source !== 'ADDON' && Boolean(invoice.periodStart && invoice.periodEnd);
}

/** Full settlement only, during issue, before a payment link or reminder can exist. */
export async function spendSubscriptionCredits(tx: Prisma.TransactionClient, invoice: {
  id: string; accountId: string; total: number; source: string; periodStart: string | null; periodEnd: string | null;
}, operatorUserId: string) {
  if (!mayUseSubscriptionCredits(invoice)) throw new PaymentsError('Credits can only pay a subscription invoice with a billing period.', 409);
  await lockAccount(tx, invoice.accountId);
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "accountId" = ${invoice.accountId} FOR UPDATE`;
  const subscription = await tx.subscription.findUnique({ where: { accountId: invoice.accountId }, select: { status: true } });
  if (!subscription || !['active', 'trialing', 'past_due'].includes(subscription.status)) {
    throw new PaymentsError('This customer needs an active, trial, or overdue subscription to use credits.', 409);
  }
  if (await balance(tx, invoice.accountId) < invoice.total) throw new PaymentsError('The available credit does not cover the whole invoice.', 409);
  await tx.billingCreditEntry.create({
    data: { id: randomUUID(), accountId: invoice.accountId, kind: 'INVOICE', amount: -invoice.total, invoiceId: invoice.id,
      reason: 'Applied to subscription invoice', operatorUserId },
  });
}
