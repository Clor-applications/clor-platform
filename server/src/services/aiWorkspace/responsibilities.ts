import type { OpsAiTask } from '../../generated/platform/index.js';
import type { PlatformDb } from '../../utils/platformPrisma.js';

const day = 86400000;
type Work = { agent: string; reason: string; dueAt: Date; finish: Date; promised: Date | null };

export function supervision(work: Work, managed: boolean, now: Date, previous?: OpsAiTask) {
  if (!managed) return { watchingAt: null, escalateAt: null, escalatedAt: null };
  const ongoing = previous && !previous.closedAt ? previous : null;
  const watchingAt = ongoing?.watchingAt ?? now;
  // An agreed callback is already due. Never hide an exception or push a
  // pending escalation further away by running the checks repeatedly.
  const deadline = work.reason === 'exception' || work.promised ? +watchingAt :
    work.agent === 'onboarding' ? Math.min(+watchingAt + day, +work.finish - day) : +work.dueAt - day;
  const escalateAt = new Date(Math.max(+watchingAt, deadline));
  const escalatedAt = ongoing?.escalatedAt ?? (escalateAt <= now ? now : null);
  return { watchingAt, escalateAt, escalatedAt };
}

// Verify outcomes from platform evidence. Disappearing from a queue (for
// example, due to a reminder hold) can close a task without completing it.
export async function recordOutcomes(tx: PlatformDb, ids: string[]) {
  if (!ids.length) return;
  await tx.$executeRaw`
    UPDATE "OpsAiTask" t SET outcome = CASE
      WHEN t.agent='renewal' AND EXISTS (
        SELECT 1 FROM "BillingInvoice" b WHERE b."accountId"=t."accountId"
        AND b.status='PAID' AND 'renewal:'||b."renewalFor"=t.cycle
      ) THEN 'paid'
      WHEN t.agent='trial' AND EXISTS (
        SELECT 1 FROM "Subscription" s WHERE s."accountId"=t."accountId" AND s.status='active'
      ) THEN 'active'
      WHEN t.agent='onboarding' AND t.reason='setup' AND EXISTS (
        SELECT 1 FROM "Org" o WHERE o."accountId"=t."accountId" AND o."archivedAt" IS NULL
      ) THEN 'setup'
      WHEN t.agent='onboarding' AND t.reason='access' AND EXISTS (
        SELECT 1 FROM "User" u WHERE u."accountId"=t."accountId"
        AND u."lastLoginAt">=t."watchingAt"
      ) THEN 'returned'
      END
    WHERE t.id=ANY(${ids}::text[]) AND t."watchingAt" IS NOT NULL AND t."closedAt" IS NOT NULL`;
}

type Completion = { id: string; agent: string; accountId: string; name: string; outcome: string; closedAt: Date };
export function recentCompletions(client: PlatformDb, now: Date) {
  return client.$queryRaw<Completion[]>`
    SELECT t.id, t.agent, t."accountId", t.outcome, t."closedAt",
      CASE WHEN a.name LIKE '%@%' THEN 'Customer' ELSE a.name END AS name
    FROM "OpsAiTask" t JOIN "Account" a ON a.id=t."accountId"
    WHERE t.outcome IS NOT NULL AND t."closedAt">=${new Date(+now - 7 * day).toISOString()}::timestamptz AT TIME ZONE 'UTC'
    ORDER BY t."closedAt" DESC, t.id LIMIT 10`;
}
