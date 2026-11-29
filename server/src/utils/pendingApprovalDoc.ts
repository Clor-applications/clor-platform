/**
 * Raw-SQL helpers for PendingApprovalDoc.
 *
 * We use raw SQL rather than the Prisma generated client so that the new table
 * can be used immediately after the SQLite migration without requiring the
 * developer to stop the server and re-run `prisma generate`.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export type PendingDoc = {
  id: string;
  accountId: string;
  orgId: string;
  branchId: string;
  docType: string;
  dataJson: string;
  createdByUserId: string;
  createdAt: string;
};

function uid() {
  // cuid-like id using crypto random
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'c' + Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

export async function createPendingApprovalDoc(data: {
  accountId: string;
  orgId: string;
  branchId: string;
  docType: string;
  dataJson: string;
  createdByUserId: string;
}, client: Prisma.TransactionClient | typeof prisma = prisma): Promise<PendingDoc> {
  const id = uid();
  await client.$executeRaw`
    INSERT INTO "PendingApprovalDoc" ("id","accountId","orgId","branchId","docType","dataJson","createdByUserId","createdAt")
    VALUES (${id}, ${data.accountId}, ${data.orgId}, ${data.branchId}, ${data.docType}, ${data.dataJson}, ${data.createdByUserId}, datetime('now'))
  `;
  return {
    id,
    ...data,
    createdAt: new Date().toISOString(),
  };
}

export async function findPendingApprovalDoc(opts: {
  id: string;
  accountId: string;
  orgId: string;
  docType?: string;
}): Promise<PendingDoc | null> {
  const rows = await prisma.$queryRaw<PendingDoc[]>`
    SELECT * FROM "PendingApprovalDoc"
    WHERE "id" = ${opts.id}
      AND "accountId" = ${opts.accountId}
      AND "orgId" = ${opts.orgId}
      ${opts.docType ? Prisma.sql`AND "docType" = ${opts.docType}` : Prisma.empty}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function deletePendingApprovalDoc(id: string): Promise<void> {
  await prisma.$executeRaw`DELETE FROM "PendingApprovalDoc" WHERE "id" = ${id}`;
}

export async function findManyPendingApprovalDocs(opts: {
  accountId: string;
  orgId: string;
  ids: string[];
}): Promise<PendingDoc[]> {
  if (!opts.ids.length) return [];
  return prisma.$queryRaw<PendingDoc[]>`
    SELECT * FROM "PendingApprovalDoc"
    WHERE "accountId" = ${opts.accountId}
      AND "orgId" = ${opts.orgId}
      AND "id" IN (${Prisma.join(opts.ids)})
  `;
}
