/** Assign permanent numbers to journals submitted before approval numbering existed. */
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { allocateNumber, ensureDefaultSeries } from '../src/services/numbering.js';

dotenv.config({ override: true });
const prisma = new PrismaClient();
const fix = process.argv.includes('--fix');

type PendingRow = { id: string; accountId: string; orgId: string; branchId: string; dataJson: string; createdByUserId: string; createdAt: string };

async function main() {
  const rows = await prisma.$queryRaw<PendingRow[]>`
    SELECT d.* FROM "PendingApprovalDoc" d
    WHERE d."docType" = 'JOURNAL'
      AND EXISTS (SELECT 1 FROM "ApprovalRequest" r WHERE r."docId" = d."id" AND r."status" = 'PENDING')
    ORDER BY d."createdAt" ASC, d."id" ASC
  `;
  let missing = 0;
  for (const row of rows) {
    const payload = JSON.parse(row.dataJson) as { entryNo?: string; date?: string };
    if (payload.entryNo) continue;
    missing++;
    if (!fix) continue;
    if (!payload.date) throw new Error(`Pending journal ${row.id} has no date`);
    await ensureDefaultSeries({ accountId: row.accountId, orgId: row.orgId, branchId: row.branchId, docType: 'JOURNAL', userId: row.createdByUserId });
    const number = await prisma.$transaction(async (tx) => {
      const assigned = await allocateNumber(tx, { accountId: row.accountId, orgId: row.orgId, branchId: row.branchId,
        docType: 'JOURNAL', userId: row.createdByUserId, date: payload.date! });
      const updated = await tx.$executeRaw`
        UPDATE "PendingApprovalDoc" SET "dataJson" = ${JSON.stringify({ ...payload, entryNo: assigned.number })}
        WHERE "id" = ${row.id} AND "accountId" = ${row.accountId} AND "orgId" = ${row.orgId}
      `;
      if (updated !== 1) throw new Error(`Could not update pending journal ${row.id}`);
      return assigned.number;
    });
    console.log(`${row.id}: ${number}`);
  }
  console.log(fix ? `Numbered ${missing} pending journal(s).` : `${missing} pending journal(s) need a number. Run with --fix to assign them.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
