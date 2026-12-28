import { Prisma } from '../generated/platform/index.js';

// Both Ops views need the same current cycle, contact date and closure rules.
// An agreed call stays visible outside the usual expiry window until its
// cycle changes, the client declines, cancels or pays.
export function renewalCandidates(now: Date, accountId?: string, q = '') {
  return Prisma.sql`
    WITH dated AS (
      SELECT s.*, a."suspendedAt", a.name AS "accountName",
        (s."offerCode" IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "BillingInvoice" b WHERE b."accountId"=s."accountId" AND b.source='RENEWAL' AND b.status='PAID'
            AND b."renewalFor" >= to_char(s."offerEndsAt" + interval '330 minutes','YYYY-MM-DD')
        )) AS "openOffer",
        CASE WHEN s.status = 'trialing' THEN s."trialEndsAt" ELSE s."currentPeriodEnd" END AS finish,
        (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') AS clock
      FROM "Subscription" s JOIN "Account" a ON a.id=s."accountId"
      WHERE (${accountId ?? null}::text IS NULL OR s."accountId"=${accountId ?? null})
        AND s.status IN ('trialing','active','paused','past_due') AND NOT s."cancelAtPeriodEnd"
        AND (${q} = '' OR strpos(lower(concat_ws(' ',a.name,a.code,s."planName")),lower(${q})) > 0
          OR EXISTS (SELECT 1 FROM "Org" o WHERE o."accountId"=s."accountId" AND strpos(lower(o.name),lower(${q}))>0))
    ), candidates AS (
      SELECT d.*, coalesce(to_char(finish + interval '330 minutes','YYYY-MM-DD'),'undated') AS period,
        (d."openOffer" AND d.status <> 'trialing' AND d."offerEndsAt" BETWEEN clock - interval '30 days' AND clock + interval '30 days') AS ending
      FROM dated d
    ), work AS (
      SELECT c.*, f."updatedAt" AS "lastChange", f."ownerId", f.version, f."nextAt", f."refusedAt", f.note, u."fullName" AS owner,
        (SELECT max(h."contactAt") FROM "RenewalFollowUp" h WHERE h."accountId"=c."accountId") AS "contactAt",
        CASE WHEN i."paymentReviewId" IS NOT NULL THEN 'Payment under review'
             WHEN i.status = 'ISSUED' AND nullif(i."payLinkId", '') IS NOT NULL THEN 'Check payment' END AS "paymentCheck",
        (c.status IN ('paused','past_due') OR c."suspendedAt" IS NOT NULL OR i."paymentReviewId" IS NOT NULL
          OR (i.status = 'ISSUED' AND nullif(i."payLinkId", '') IS NOT NULL)
          OR i.status = 'VOID' OR c."periodAmount" > c."listAmount"
          OR (c.status = 'active' AND c."offerEndsAt" <= finish AND c."listAmount" IS NULL
              AND (i.id IS NULL OR i.status = 'DRAFT'))
          OR (c."openOffer" AND c."offerEndsAt" <= finish AND c."periodAmount" <> c."listAmount")
          OR (prev.total IS NOT NULL AND i.total <> prev.total)) IS TRUE AS attention
      FROM candidates c
      LEFT JOIN "RenewalFollowUp" f ON f."accountId"=c."accountId" AND f.cycle =
        (CASE WHEN c.status='trialing' THEN 'trial:' ELSE 'renewal:' END) || c.period
      LEFT JOIN "User" u ON u.id=f."ownerId"
      LEFT JOIN "BillingInvoice" i ON i."accountId"=c."accountId" AND i."renewalFor"=c.period AND c.status <> 'trialing'
      LEFT JOIN LATERAL (SELECT p.total FROM "BillingInvoice" p WHERE p."accountId"=c."accountId" AND p.source='RENEWAL'
        AND p.status='PAID' AND p."renewalFor"<c.period ORDER BY p."renewalFor" DESC LIMIT 1) prev ON i.id IS NOT NULL
      WHERE i.status IS DISTINCT FROM 'PAID' AND (c.status IN ('paused','past_due') OR i."paymentReviewId" IS NOT NULL OR c.ending
        -- Keep the current opt-out available in Declined after an extension.
        -- Both open queues separately exclude all refused rows.
        OR f."refusedAt" IS NOT NULL OR f."nextAt" IS NOT NULL
        OR finish BETWEEN clock - CASE WHEN c.status='trialing' THEN interval '7 days' ELSE interval '30 days' END AND clock + interval '30 days')
    )
    SELECT work.*,
      (CASE WHEN status='trialing' THEN 'trial:' ELSE 'renewal:' END) || period AS cycle,
      coalesce("nextAt",CASE WHEN ending THEN least(finish,"offerEndsAt") ELSE finish END) AS "workDue"
    FROM work
  `;
}
