import { Prisma } from '../generated/platform/index.js';
import { platformPrisma } from '../utils/platformPrisma.js';

export type InvoiceBalance = {
  accountId: string | null;
  count: number;
  amount: number;
  overdue: number;
  overdueAmount: number;
  underReview: number;
  paymentStarted: number;
};

// Read all issued invoices in one snapshot, independent of the list page or
// filter. A payment link alone does not settle an invoice. A Finance hold
// excludes it from collection until the review is resolved.
export async function invoiceBalances(accountIds?: string[], now = new Date()) {
  if (accountIds && !accountIds.length) return [];
  const scope = accountIds ? Prisma.sql`AND "accountId" = ANY(${accountIds}::text[])` : Prisma.empty;
  const account = accountIds ? Prisma.sql`"accountId"` : Prisma.sql`NULL::text`;
  return platformPrisma.$queryRaw<InvoiceBalance[]>`
    WITH open AS (
      SELECT ${account} AS "accountId", total, "paymentReviewId" IS NOT NULL AS held,
        "payLinkId" IS NOT NULL AS started,
        "dueDate" < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') AS late
      FROM "BillingInvoice" WHERE status = 'ISSUED' ${scope}
    )
    SELECT "accountId",
      count(*) FILTER (WHERE NOT held)::int AS count,
      coalesce(sum(total) FILTER (WHERE NOT held), 0)::float8 AS amount,
      count(*) FILTER (WHERE NOT held AND late)::int AS overdue,
      coalesce(sum(total) FILTER (WHERE NOT held AND late), 0)::float8 AS "overdueAmount",
      count(*) FILTER (WHERE held)::int AS "underReview",
      count(*) FILTER (WHERE NOT held AND started)::int AS "paymentStarted"
    FROM open GROUP BY "accountId"
  `;
}
