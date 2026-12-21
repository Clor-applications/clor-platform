import { Prisma } from '../../generated/platform/index.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { APPROVAL_KINDS } from './approvals.js';
import { expired } from './demoQuotes.js';

export function canReviewTrialQuote(role: string) {
  return role === 'SALES' || role === 'BILLING' || role === 'SUPER_ADMIN';
}

type TrialQuote = {
  requestId: string;
  validThrough: string;
  state: 'saved' | 'expired' | 'pending';
};

// An email or company name is never a link. Only use the explicitly linked
// account and its current, unused revision. Review the actual terms on the lead.
export async function trialQuotes(ids: string[]) {
  const result = new Map<string, TrialQuote>();
  if (!ids.length) return result;
  const rows = await platformPrisma.$queryRaw<{
    accountId: string; id: string; validThrough: string | null; pending: boolean;
  }[]>`
    SELECT d."accountId", d.id, d.quote->>'validThrough' AS "validThrough",
      EXISTS (SELECT 1 FROM "OpsApproval" a
        WHERE a."accountId" = d."accountId" AND a.status = 'PENDING'
          AND a.kind IN (${Prisma.join([...APPROVAL_KINDS])})
          AND a."expiresAt" > (now() AT TIME ZONE 'UTC')) AS pending
    FROM "DemoRequest" d
    WHERE d."accountId" = ANY(${ids}::text[]) AND d."quoteId" IS NOT NULL
      AND d."quoteConvertedAt" IS NULL AND d.status <> 'NOT_A_FIT'
  `;
  for (const row of rows) {
    if (!row.validThrough || !/^\d{4}-\d{2}-\d{2}$/.test(row.validThrough)) continue;
    result.set(row.accountId, {
      requestId: row.id, validThrough: row.validThrough,
      state: row.pending ? 'pending' : expired(row.validThrough) ? 'expired' : 'saved',
    });
  }
  return result;
}
