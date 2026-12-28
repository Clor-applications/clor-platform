import { trialContacts } from './trialContacts.js';
import { operatorUserIds } from '../../middleware/operator.js';
import { Prisma } from '../../generated/platform/index.js';
import { renewalCandidates } from '../../billing/renewalCandidates.js';
import { workload, reportFilter, type Workload } from './workload.js';
import { z } from 'zod';
import { platformPrisma } from '../../utils/platformPrisma.js';

export const workFilters = z.object({
  view: z.enum(['all', 'mine', 'unassigned', 'handover', 'due', 'overdue', 'waiting']).default('all'),
  report: reportFilter.optional(),
  withRenewals: z.literal('1').optional(),
  kind: z.enum(['all', 'renewal', 'ticket', 'demo', 'invoice', 'approval']).default('all'),
  accountId: z.string().trim().min(1).max(64).optional(),
  claimKind: z.enum(['ticket', 'demo', 'renewal']).optional(),
  claimId: z.string().trim().min(1).max(64).optional(),
  page: z.coerce.number().int().min(0).max(10000).default(0),
  q: z.string().trim().max(100).default(''),
}).strict().refine(filters => Boolean(filters.claimKind) === Boolean(filters.claimId))
  .refine(filters => !filters.report || (!filters.accountId && (filters.report === 'summary' || filters.view === 'all')));

type WorkItem = {
  id: string; kind: 'ticket' | 'demo' | 'invoice' | 'approval' | 'renewal'; accountId: string | null;
  title: string; customer: string | null; owner: string | null; mine: boolean; unassigned: boolean; needsHandover: boolean;
  urgent: boolean; waiting: boolean; timing: 'overdue' | 'today' | 'later' | null;
  followUp: { cycle: string; version: number; attention: boolean; contactAt: string | null } | null;
  checkState: string | null; ticketAction: string | null; dueAt: string | null; updatedAt: string; amount: number | null; demoMinutes: number | null; paymentStarted: boolean;
};
type WorkPage = {
  counts: Record<'all' | 'mine' | 'unassigned' | 'handover' | 'due' | 'overdue' | 'waiting', number>;
  items: WorkItem[];
  assignment?: Pick<WorkItem, 'id' | 'kind' | 'owner' | 'mine' | 'unassigned' | 'needsHandover' | 'waiting'> & { cycle: string | null } | null;
  workload?: Workload;
};

// Read the work from its source. One snapshot keeps counts and ordering consistent
// across different queues, even if somebody takes a ticket while the page loads.
export async function workQueue(filters: z.infer<typeof workFilters>, userId: string, role: string, now = new Date()) {
  const { accountId, view, kind, page, q } = filters;
  const pageSize = accountId ? 5 : 25;
  const day = 86400000;
  const offset = 330 * 60000;
  const today = new Date(Math.floor((now.getTime() + offset) / day) * day - offset);
  const tomorrow = new Date(today.getTime() + day);
  const canReview = role === 'SUPER_ADMIN' || role === 'BILLING';
  // Older clients do not recognise renewal rows. Only build the extra
  // source for staff who can work these cases and requested it.
  const showRenewals = (kind === 'renewal' || (kind === 'all' && filters.withRenewals === '1')) &&
    (canReview || role === 'SALES');
  const renewals = showRenewals ? Prisma.sql`
      UNION ALL
      SELECT w."accountId", 'renewal', w."accountId",
             CASE WHEN w.status='trialing' THEN CASE WHEN w.finish <= w.clock THEN 'Trial ended' ELSE 'Trial ending' END
                  WHEN w.ending THEN CASE WHEN w."offerEndsAt" <= w.clock THEN 'Offer ended' ELSE 'Offer ending' END
                  ELSE 'Renewal' END ||
             coalesce(' · ' || w."paymentCheck", '') || coalesce(' · ' || w."planName", ''),
             coalesce((SELECT o.name FROM "Org" o WHERE o."accountId"=w."accountId" AND o."archivedAt" IS NULL
               ORDER BY o."createdAt", o.id LIMIT 1), w."accountName"),
             w."ownerId", false, false, w."workDue", coalesce(w."lastChange", w."updatedAt"), NULL, NULL,
             json_build_object('cycle', w.cycle, 'version', coalesce(w.version, 0), 'attention', w.attention,
               'contactAt', w."contactAt" AT TIME ZONE 'UTC'), NULL, NULL, false
      FROM (${renewalCandidates(now, accountId)}) w WHERE w."refusedAt" IS NULL
    ` : Prisma.empty;
  const report = workload(filters.report, now);
  // A claim can move work off the current page or out of Unassigned.
  // Use the same scoped snapshot, before the view and report filters.
  const assignment = filters.claimId ? Prisma.sql`
    (SELECT json_build_object('id', v.id, 'kind', v.kind, 'owner', v.owner, 'mine', v.mine,
       'unassigned', v.unassigned, 'needsHandover', v."needsHandover", 'waiting', v.waiting,
       'cycle', v."followUp"->>'cycle')
     FROM visible v WHERE v.kind = ${filters.claimKind} AND v.id = ${filters.claimId} LIMIT 1) AS assignment,
  ` : Prisma.empty;
  const [result] = await platformPrisma.$queryRaw<WorkPage[]>`
    WITH sources AS (
      SELECT t.id, 'ticket' AS kind, t."accountId", 'T-' || t.number || ' · ' || t.subject AS title,
             NULL::text AS company, t."assignedOperatorId" AS assignee, t.priority = 'URGENT' AS urgent,
             t.status = 'WAITING' AS waiting, t."followUpAt" AS "dueAt", t."updatedAt", NULL::int AS amount, NULL::int AS "demoMinutes", NULL::json AS "followUp", t."followUpAction" AS "ticketAction", t."checkState", false AS "paymentStarted"
      FROM "SupportTicket" t WHERE t.status IN ('OPEN', 'WAITING')
      UNION ALL
      SELECT d.id, 'demo', d."accountId", d.name, d.company, d."assignedToUserId", false, false,
             d."followUpAt", d."updatedAt", NULL, NULL, NULL, NULL, NULL, false
      FROM "DemoRequest" d WHERE
        (d.status IN ('NEW', 'CONTACTED', 'DEMO_DONE') AND (d."followUpAt" IS NOT NULL OR d."demoAt" IS NULL))
        OR (d.status = 'ACCOUNT_CREATED' AND d."followUpAt" IS NOT NULL)
      UNION ALL
      SELECT d.id, 'demo', d."accountId", d.name, d.company, d."assignedToUserId", false, false,
             d."demoAt", d."updatedAt", NULL, d."demoMinutes", NULL, NULL, NULL, false
      FROM "DemoRequest" d WHERE d."demoAt" IS NOT NULL AND d.status <> 'NOT_A_FIT'
      UNION ALL
      SELECT i.id, 'invoice', i."accountId", coalesce(i.number, 'Invoice'), NULL, NULL, false, false,
             i."dueDate", i."updatedAt", i.total, NULL, NULL, NULL, NULL, i."payLinkId" IS NOT NULL
      FROM "BillingInvoice" i WHERE i.status = 'ISSUED' AND i."dueDate" < (${tomorrow.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND i."paymentReviewId" IS NULL
      UNION ALL
      SELECT a.id, 'approval', a."accountId", a.summary, NULL, NULL, false, false,
             a."expiresAt", a."updatedAt", NULL, NULL, NULL, NULL, NULL, false
      FROM "OpsApproval" a WHERE a.status = 'PENDING' AND a."expiresAt" > (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND a."requestedBy" <> ${userId} AND ${canReview}
      ${renewals}
    ), assigned AS (
      SELECT src.*, coalesce(nullif(u."fullName", ''), u.email) AS owner,
             CASE WHEN u."isActive" AND u."totpEnabledAt" IS NOT NULL THEN
               CASE WHEN u.id = ANY(${[...operatorUserIds()]}::text[]) THEN 'SUPER_ADMIN'
                    WHEN op.active THEN op.role END
             END AS owner_role
      FROM sources src
      LEFT JOIN "User" u ON u.id = src.assignee
      LEFT JOIN "PlatformOperator" op ON op."userId" = src.assignee
    ), routed AS (
      SELECT a.*, a.assignee IS NOT NULL AND NOT coalesce(
        a.owner_role = 'SUPER_ADMIN' OR
        CASE a.kind WHEN 'ticket' THEN a.owner_role = 'SUPPORT'
          WHEN 'renewal' THEN a.owner_role IN ('SALES', 'BILLING')
          WHEN 'demo' THEN a.owner_role IN ('SALES', 'BILLING', 'SUPPORT')
          ELSE false END, false) AS "needsHandover"
      FROM assigned a
    ), visible AS (
      SELECT ${report.team} s.id, s.kind, s."accountId", s.title, s.company AS customer,
             s.owner, s."needsHandover", NOT s."needsHandover" AND coalesce(s.assignee = ${userId}, false) AS mine,
             -- Older clients offer one-click claims for unassigned rows. Only allow that for a vacant record.
             s.kind IN ('ticket', 'demo', 'renewal') AND s.assignee IS NULL AS unassigned,
             s.urgent, s.waiting, s."paymentStarted", s."checkState", s."ticketAction", s."dueAt" AT TIME ZONE 'UTC' AS "dueAt", s."updatedAt" AT TIME ZONE 'UTC' AS "updatedAt", s.amount, s."demoMinutes", s."followUp",
             -- Invoices pass their deadline at the same instant as the invoice list.
             -- Date-only callbacks keep the whole business day.
             CASE WHEN s.kind = 'invoice' AND s."dueAt" < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue'
                  WHEN s.kind = 'ticket' AND s."dueAt" <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue'
                  WHEN s."demoMinutes" IS NOT NULL AND s."dueAt" + s."demoMinutes" * interval '1 minute' <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue'
                  WHEN s."demoMinutes" IS NULL AND s."dueAt" < (${today.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue' WHEN s."dueAt" < (${tomorrow.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'today'
                  WHEN s."dueAt" IS NOT NULL THEN 'later' END AS timing
      FROM routed s
      LEFT JOIN "Account" ac ON ac.id = s."accountId"
      WHERE (${accountId ?? null}::text IS NULL OR s."accountId" = ${accountId ?? null})
        AND (${kind} = 'all' OR s.kind = ${kind})
        AND (${q} = '' OR strpos(lower(concat_ws(' ', s.title, s.company, ac.name, ac.code)), lower(${q})) > 0
          OR EXISTS (SELECT 1 FROM "Org" org WHERE org."accountId" = s."accountId" AND strpos(lower(org.name), lower(${q})) > 0))
    ), ${report.rows}, selected AS (
      SELECT * FROM matched
      WHERE CASE ${view} WHEN 'mine' THEN mine WHEN 'unassigned' THEN unassigned OR "needsHandover"
        WHEN 'handover' THEN "needsHandover"
        WHEN 'waiting' THEN waiting WHEN 'overdue' THEN timing = 'overdue' WHEN 'due' THEN timing IN ('overdue', 'today') ELSE true END
      ORDER BY (waiting AND "dueAt" IS NULL), urgent DESC, CASE timing WHEN 'overdue' THEN 0 WHEN 'today' THEN 1 WHEN 'later' THEN 3 ELSE 2 END,
               "dueAt", "updatedAt", kind, id, "demoMinutes"
      LIMIT ${pageSize} OFFSET ${pageSize * page}
    )
    SELECT ${report.summary} ${assignment} json_build_object('all', count(*), 'mine', count(*) FILTER (WHERE mine),
      'unassigned', count(*) FILTER (WHERE unassigned OR "needsHandover"),
      'handover', count(*) FILTER (WHERE "needsHandover"), 'waiting', count(*) FILTER (WHERE waiting),
      'overdue', count(*) FILTER (WHERE timing = 'overdue'), 'due', count(*) FILTER (WHERE timing IN ('overdue', 'today'))) AS counts,
      coalesce((SELECT json_agg(selected) FROM selected), '[]'::json) AS items FROM matched
  `;
  const relevant = (r: WorkItem) => r.kind === 'demo' || (r.kind === 'renewal' && r.followUp?.cycle.startsWith('trial:'));
  const contacts = await trialContacts(result.items.filter(relevant).map(r => r.accountId));
  const items = result.items.map(r => r.accountId && relevant(r) ? { ...r, trialContact: contacts.get(r.accountId) } : r);
  return { ...result, items, total: result.counts[view], pageSize, page };
}
