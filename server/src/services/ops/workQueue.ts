import { z } from 'zod';
import { platformPrisma } from '../../utils/platformPrisma.js';

export const workFilters = z.object({
  view: z.enum(['all', 'mine', 'unassigned', 'due', 'waiting']).default('all'),
  kind: z.enum(['all', 'ticket', 'demo', 'invoice', 'approval']).default('all'),
  accountId: z.string().trim().min(1).max(64).optional(),
  page: z.coerce.number().int().min(0).max(10000).default(0),
  q: z.string().trim().max(100).default(''),
}).strict();

type WorkItem = {
  id: string; kind: 'ticket' | 'demo' | 'invoice' | 'approval'; accountId: string | null;
  title: string; customer: string | null; owner: string | null; mine: boolean; unassigned: boolean;
  urgent: boolean; waiting: boolean; timing: 'overdue' | 'today' | 'later' | null;
  dueAt: string | null; updatedAt: string; amount: number | null; demoMinutes: number | null;
};
type WorkPage = {
  counts: Record<'all' | 'mine' | 'unassigned' | 'due' | 'waiting', number>;
  items: WorkItem[];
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
  const [result] = await platformPrisma.$queryRaw<WorkPage[]>`
    WITH sources AS (
      SELECT t.id, 'ticket' AS kind, t."accountId", 'T-' || t.number || ' · ' || t.subject AS title,
             NULL::text AS company, t."assignedOperatorId" AS assignee, t.priority = 'URGENT' AS urgent,
             t.status = 'WAITING' AS waiting, NULL::timestamp AS "dueAt", t."updatedAt", NULL::int AS amount, NULL::int AS "demoMinutes"
      FROM "SupportTicket" t WHERE t.status IN ('OPEN', 'WAITING')
      UNION ALL
      SELECT d.id, 'demo', d."accountId", d.name, d.company, d."assignedToUserId", false, false,
             d."followUpAt", d."updatedAt", NULL, NULL
      FROM "DemoRequest" d WHERE d.status IN ('NEW', 'CONTACTED', 'DEMO_DONE')
        AND (d."followUpAt" IS NOT NULL OR d."demoAt" IS NULL)
      UNION ALL
      SELECT d.id, 'demo', d."accountId", d.name, d.company, d."assignedToUserId", false, false,
             d."demoAt", d."updatedAt", NULL, d."demoMinutes"
      FROM "DemoRequest" d WHERE d."demoAt" IS NOT NULL AND d.status <> 'NOT_A_FIT'
      UNION ALL
      SELECT i.id, 'invoice', i."accountId", coalesce(i.number, 'Invoice'), NULL, NULL, false, false,
             i."dueDate", i."updatedAt", i.total, NULL
      FROM "BillingInvoice" i WHERE i.status = 'ISSUED' AND i."dueDate" < (${tomorrow.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND i."paymentReviewId" IS NULL
      UNION ALL
      SELECT a.id, 'approval', a."accountId", a.summary, NULL, NULL, false, false,
             a."expiresAt", a."updatedAt", NULL, NULL
      FROM "OpsApproval" a WHERE a.status = 'PENDING' AND a."expiresAt" > (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND a."requestedBy" <> ${userId} AND ${canReview}
    ), matched AS (
      SELECT s.id, s.kind, s."accountId", s.title, s.company AS customer,
             coalesce(nullif(u."fullName", ''), u.email) AS owner, coalesce(s.assignee = ${userId}, false) AS mine,
             s.kind IN ('ticket', 'demo') AND s.assignee IS NULL AS unassigned,
             s.urgent, s.waiting, s."dueAt" AT TIME ZONE 'UTC' AS "dueAt", s."updatedAt" AT TIME ZONE 'UTC' AS "updatedAt", s.amount, s."demoMinutes",
             CASE WHEN s."demoMinutes" IS NOT NULL AND s."dueAt" + s."demoMinutes" * interval '1 minute' <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue'
                  WHEN s."demoMinutes" IS NULL AND s."dueAt" < (${today.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'overdue' WHEN s."dueAt" < (${tomorrow.toISOString()}::timestamptz AT TIME ZONE 'UTC') THEN 'today'
                  WHEN s."dueAt" IS NOT NULL THEN 'later' END AS timing
      FROM sources s
      LEFT JOIN "Account" ac ON ac.id = s."accountId"
      LEFT JOIN "User" u ON u.id = s.assignee
      WHERE (${accountId ?? null}::text IS NULL OR s."accountId" = ${accountId ?? null})
        AND (${kind} = 'all' OR s.kind = ${kind})
        AND (${q} = '' OR strpos(lower(concat_ws(' ', s.title, s.company, ac.name, ac.code)), lower(${q})) > 0
          OR EXISTS (SELECT 1 FROM "Org" org WHERE org."accountId" = s."accountId" AND strpos(lower(org.name), lower(${q})) > 0))
    ), selected AS (
      SELECT * FROM matched
      WHERE CASE ${view} WHEN 'mine' THEN mine WHEN 'unassigned' THEN unassigned
        WHEN 'waiting' THEN waiting WHEN 'due' THEN timing IN ('overdue', 'today') ELSE true END
      ORDER BY waiting, urgent DESC, CASE timing WHEN 'overdue' THEN 0 WHEN 'today' THEN 1 WHEN 'later' THEN 3 ELSE 2 END,
               "dueAt", "updatedAt", kind, id, "demoMinutes"
      LIMIT ${pageSize} OFFSET ${pageSize * page}
    )
    SELECT json_build_object('all', count(*), 'mine', count(*) FILTER (WHERE mine),
      'unassigned', count(*) FILTER (WHERE unassigned), 'waiting', count(*) FILTER (WHERE waiting),
      'due', count(*) FILTER (WHERE timing IN ('overdue', 'today'))) AS counts,
      coalesce((SELECT json_agg(selected) FROM selected), '[]'::json) AS items FROM matched
  `;
  return { ...result, total: result.counts[view], pageSize, page };
}
