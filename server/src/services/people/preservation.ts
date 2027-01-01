import type { Prisma } from '../../generated/people/index.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';

// The same transaction lock covers an absent rule, a new hold and a release.
// Callers outside People get only the decision, never the confidential reason.
export async function lockPreservation(tx: Prisma.TransactionClient, orgId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'preserve:' + orgId}))`;
}

export async function hasLegalHold(orgId: string, db: Pick<Prisma.TransactionClient, 'retentionRule'> = peoplePrisma) {
  return Boolean(await db.retentionRule.findFirst({ where: { orgId, legalHold: true }, select: { id: true } }));
}

// Other stores keep their own transactions and checkpoints. Hold the decision
// stable for one destructive step, then let an intervening hold stop the next.
export async function withClosurePermission(orgId: string, step: () => Promise<void>) {
  await peoplePrisma.$transaction(async (tx) => {
    await lockPreservation(tx, orgId);
    if (await hasLegalHold(orgId, tx)) throw new Error('Deletion paused. This company has an active legal hold.');
    await step();
  }, { timeout: 120_000 });
}
