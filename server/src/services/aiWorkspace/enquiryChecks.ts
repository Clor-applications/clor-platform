import { z } from 'zod';
import { Prisma } from '../../generated/platform/index.js';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { opsAlertRules } from '../ops/alerts.js';
import { listAgents } from './agents.js';

// A scheduled check stores totals only. Drill-down uses the same cutoff and
// current records, so a reply, new appointment or reassignment retires the old flag.
export const enquiryChecks = z.object({
  roster: z.string().datetime().nullable(),
  sales: z.number().int().nonnegative().nullable(), support: z.number().int().nonnegative().nullable(),
  urgentMinutes: z.number().int().positive(), waitHours: z.number().int().positive(),
});
export type Checks = z.infer<typeof enquiryChecks>;
type Plan = { at: string; checks?: Checks };
const utc = (date: Date) => Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;

// No callback on the current stage can also mean a deliberate staff decision.
// Callback audit time is transaction start, which can precede the stage
// change by a few milliseconds. The recorded destination is authoritative.
export function missedLeads(at: Date) {
  return Prisma.sql`FROM "DemoRequest" d
    WHERE d.status IN ('CONTACTED','DEMO_DONE') AND d."followUpAt" IS NULL
      AND d."demoAt" IS NULL AND d."quoteId" IS NULL AND d."accountId" IS NULL AND d."provisioningAt" IS NULL
      AND d."updatedAt" <= ${utc(new Date(+at - 86400000))}
      AND NOT EXISTS (
        SELECT 1 FROM "OperatorAuditEvent" e
        WHERE e.action IN ('DEMO_CALLBACK_RECORDED','DEMO_REQUEST_FOLLOW_UP')
          AND e.detail->>'demoRequestId' = d.id AND e.detail->>'at' IS NULL
          AND (e.at >= coalesce(d."statusChangedAt", d."createdAt")
            OR (e.action='DEMO_CALLBACK_RECORDED' AND e.detail->>'to'=d.status))
      )`;
}

export const ticketSource = Prisma.sql`FROM "SupportTicket" t
  LEFT JOIN LATERAL (
    SELECT "fromStaff", "createdAt" FROM "SupportMessage"
    WHERE "ticketId"=t.id AND internal=false ORDER BY "createdAt" DESC, id DESC LIMIT 1
  ) m ON true`;

export function replyDeadline(checks: Checks) {
  return Prisma.sql`m."createdAt" + CASE WHEN t.priority='URGENT'
    THEN ${Math.min(checks.urgentMinutes, checks.waitHours * 60)} * interval '1 minute'
    ELSE ${checks.waitHours} * interval '1 hour' END`;
}

export function lateTickets(at: Date, checks: Checks) {
  return Prisma.sql`${ticketSource}
    WHERE t.status IN ('OPEN','WAITING') AND t."updatedAt" <= ${utc(at)}
      AND (t."followUpAt" <= ${utc(at)}
        OR (t."followUpAt" IS NULL AND t.status='OPEN' AND m."fromStaff" IS FALSE
          AND ${replyDeadline(checks)} <= ${utc(at)}))`;
}

async function count(source: Prisma.Sql) {
  const [row] = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${source}`;
  return row.total;
}

async function policy() {
  const team = await listAgents();
  if (!team.enabled) return;
  const scheduled = (kind: 'sales' | 'support') => team.agents.some(a =>
    a.id === kind && a.schedule === 'every15m' && a.checks.includes(kind));
  const rules = await opsAlertRules();
  return { roster: team.revision, urgentMinutes: rules.urgentTicketMinutes, waitHours: rules.ticketWaitHours,
    sales: scheduled('sales'), support: scheduled('support') };
}

async function totals(at: Date, checks: Checks, salesDue: boolean, supportDue: boolean) {
  const [sales, support] = await Promise.all([
    salesDue ? count(missedLeads(at)) : checks.sales,
    supportDue ? count(lateTickets(at, checks)) : checks.support,
  ]);
  return { ...checks, sales, support };
}

export async function checkEnquiries(at: Date) {
  const current = await policy();
  if (!current) return;
  const checks: Checks = { ...current, sales: null, support: null };
  return totals(at, checks, current.sales, current.support);
}

// A paused or outdated check is unavailable, never an all-clear.
export async function activeChecks(plan: Plan | null) {
  const saved = plan?.checks;
  if (!saved) return;
  const current = await policy();
  if (!current || saved.roster !== current.roster) return;
  const sameRules = saved.urgentMinutes === current.urgentMinutes && saved.waitHours === current.waitHours;
  return { ...saved, sales: current.sales ? saved.sales : null, support: current.support && sameRules ? saved.support : null };
}

export async function liveChecks(plan: Plan | null) {
  const checks = await activeChecks(plan);
  if (plan && checks) return totals(new Date(plan.at), checks, Boolean(checks.sales), Boolean(checks.support));
}
