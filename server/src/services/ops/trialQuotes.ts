import { Prisma } from '../../generated/platform/index.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { APPROVAL_KINDS, approvalReview } from './approvals.js';
import { expired } from './demoQuotes.js';

export function canReviewTrialQuote(role: string) {
  return role === 'SALES' || role === 'BILLING' || role === 'SUPER_ADMIN';
}

type TrialQuote = {
  requestId: string;
  validThrough: string;
  state: 'saved' | 'expired' | 'pending' | 'blocked';
  decision?: { expiresAt: Date; mine: boolean; canDecide: boolean };
};

// An email or company name is never a link. Only use the explicitly linked
// account and its current, unused revision. Review the actual terms on the lead.
export async function trialQuotes(ids: string[], viewer: string, role: string) {
  const result = new Map<string, TrialQuote>();
  if (!ids.length) return result;
  const rows = await platformPrisma.$queryRaw<{
    accountId: string; id: string; validThrough: string | null;
    requestedBy: string | null; expiresAt: Date | null; sameQuote: boolean | null;
  }[]>`
    SELECT d."accountId", d.id, d.quote->>'validThrough' AS "validThrough",
      pending."requestedBy", pending."expiresAt", pending."sameQuote"
    FROM "DemoRequest" d
    LEFT JOIN LATERAL (
      SELECT a."requestedBy", a."expiresAt",
        (a.kind = 'DEAL' AND a.payload->>'quoteId' = d."quoteId") AS "sameQuote"
      FROM "OpsApproval" a
      WHERE a."accountId" = d."accountId" AND a.status = 'PENDING'
        AND a.kind IN (${Prisma.join([...APPROVAL_KINDS])})
        AND a."expiresAt" > (now() AT TIME ZONE 'UTC')
      ORDER BY a."expiresAt", a.id LIMIT 1
    ) pending ON true
    WHERE d."accountId" = ANY(${ids}::text[]) AND d."quoteId" IS NOT NULL
      AND d."quoteConvertedAt" IS NULL AND d.status <> 'NOT_A_FIT'
  `;
  for (const row of rows) {
    if (!row.validThrough || !/^\d{4}-\d{2}-\d{2}$/.test(row.validThrough)) continue;
    const quote = { requestId: row.id, validThrough: row.validThrough };
    if (row.expiresAt && row.requestedBy) {
      // A grant or another deal blocks this account. It does not put the
      // displayed quote up for approval. Keep names and terms off the list.
      result.set(row.accountId, { ...quote, state: row.sameQuote ? 'pending' : 'blocked',
        decision: { expiresAt: row.expiresAt, ...approvalReview(row.requestedBy, viewer, role, 'PENDING') } });
    } else {
      result.set(row.accountId, { ...quote, state: expired(quote.validThrough) ? 'expired' : 'saved' });
    }
  }
  return result;
}
