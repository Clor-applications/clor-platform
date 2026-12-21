import { Prisma } from '../../generated/platform/index.js';
import { z } from 'zod';

export const reportFilter = z.enum(['summary', 'sales', 'billing', 'support', 'other', 'unowned', 'measured', 'missing', 'awaiting']);
type Report = z.infer<typeof reportFilter>;

export type Workload = {
  asOf: string;
  medianSeconds: number | null;
  measured: number;
  missing: number;
  awaiting: number;
  overdue: Partial<Record<'sales' | 'billing' | 'support' | 'other' | 'unowned', number>>;
};

// Only visible work enters this report. Keep the assignment history and message
// contents out of the result, and skip the history scans on ordinary queue loads.
export function workload(report: Report | undefined, now: Date) {
  if (!report) return {
    team: Prisma.empty, join: Prisma.empty, summary: Prisma.empty,
    rows: Prisma.sql`matched AS (SELECT * FROM visible)`,
  };

  const byRequest = ['measured', 'missing', 'awaiting'].includes(report);
  const subset = report === 'summary' ? Prisma.sql`SELECT * FROM actions`
    : byRequest ? Prisma.sql`SELECT * FROM requests WHERE measurement = ${report}`
    : Prisma.sql`SELECT * FROM actions WHERE timing = 'overdue' AND team = ${report}`;
  const clock = Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  return {
    team: Prisma.sql`CASE WHEN s.kind IN ('invoice','approval') THEN 'billing'
                         WHEN s.assignee IS NULL THEN 'unowned'
                         WHEN op.active AND op.role IN ('SALES','SUPPORT','BILLING') THEN lower(op.role)
                         ELSE 'other' END AS team,`,
    join: Prisma.sql`LEFT JOIN "PlatformOperator" op ON op."userId" = s.assignee`,
    // A first event that already has a previous owner marks incomplete history.
    // A public reply also claims a ticket. Internal notes never do.
    rows: Prisma.sql`
      opened AS (
        SELECT DISTINCT v.kind, v.id, t."createdAt" AS start, t."accountId", 'T-' || t.number AS code
        FROM visible v JOIN "SupportTicket" t ON v.kind = 'ticket' AND t.id = v.id
        UNION ALL
        SELECT DISTINCT v.kind, v.id, d."createdAt", NULL, NULL
        FROM visible v JOIN "DemoRequest" d ON v.kind = 'demo' AND d.id = v.id
      ), events AS (
        SELECT o.kind, o.id, e.at, (e.detail #> '{from,assigned}' = 'null'::jsonb AND
          nullif(e.detail #>> '{to,assignedOperatorId}', '') IS NOT NULL) AS first
        FROM opened o JOIN "OperatorAuditEvent" e ON e.action = 'TICKET_CHANGED'
          AND e."targetAccountId" = o."accountId" AND e.detail->>'ticket' = o.code
        WHERE e.detail->'to' ? 'assignedOperatorId' OR e.detail #>> '{from,assigned}' IS NOT NULL
        UNION ALL
        SELECT o.kind, o.id, min(m."createdAt"), true
        FROM opened o JOIN "SupportMessage" m ON o.kind = 'ticket' AND m."ticketId" = o.id
        WHERE m."fromStaff" AND NOT m.internal GROUP BY o.kind, o.id
        UNION ALL
        SELECT o.kind, o.id, CASE WHEN e.action = 'DEMO_LEAD_CREATED' THEN o.start ELSE e.at END,
          e.action = 'DEMO_LEAD_CREATED' OR (e.detail->'from' = 'null'::jsonb AND nullif(e.detail->>'to','') IS NOT NULL)
        FROM opened o JOIN "OperatorAuditEvent" e ON o.kind = 'demo' AND e.detail->>'demoRequestId' = o.id
        WHERE e.action IN ('DEMO_REQUEST_ASSIGNED','DEMO_LEAD_CREATED')
          AND e.at <= ${clock}
      ), earliest AS (
        SELECT DISTINCT ON (kind, id) kind, id, at, first FROM events
        WHERE at <= ${clock} ORDER BY kind, id, at, first DESC NULLS LAST
      ), actions AS (
        SELECT v.*, CASE WHEN e.first AND e.at >= o.start THEN extract(epoch FROM e.at - o.start) END AS "assignmentSeconds",
          CASE WHEN e.first AND e.at >= o.start THEN 'measured'
               WHEN o.id IS NOT NULL AND e.at IS NULL AND v.unassigned THEN 'awaiting'
               WHEN o.id IS NOT NULL THEN 'missing' END AS measurement
        FROM visible v LEFT JOIN opened o USING (kind, id) LEFT JOIN earliest e USING (kind, id)
      ), requests AS (
        SELECT DISTINCT ON (kind, id) * FROM actions WHERE measurement IS NOT NULL
        ORDER BY kind, id, (timing = 'overdue') DESC NULLS LAST, "dueAt"
      ), matched AS (${subset})`,
    summary: Prisma.sql`(SELECT json_build_object(
      'asOf', ${now.toISOString()}::text,
      'medianSeconds', percentile_cont(0.5) WITHIN GROUP (ORDER BY "assignmentSeconds"),
      'measured', count(*) FILTER (WHERE measurement = 'measured'),
      'missing', count(*) FILTER (WHERE measurement = 'missing'),
      'awaiting', count(*) FILTER (WHERE measurement = 'awaiting'),
      'overdue', (SELECT coalesce(json_object_agg(team, n), '{}') FROM (
        SELECT team, count(*) AS n FROM actions WHERE timing = 'overdue' GROUP BY team
      ) teams)
    ) FROM requests) AS workload,`,
  };
}
