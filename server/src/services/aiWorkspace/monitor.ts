import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { addDays, istDate } from '../../utils/istDate.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { switchState } from '../platformSwitches.js';
import { todayIST } from './support.js';
import { costs } from './meter.js';
import { centralEnabled, localModel } from './localModel.js';
import { dailyCutoff } from './brief.js';

const day = 86400000;
const interval = 5 * 60000;
const healthKey = 'ops.ai.check';
const issues = z.array(z.enum(['budget', 'incomplete', 'fallback', 'brief']));
const check = z.object({ at: z.string().datetime(), issues });
export const period = z.object({ days: z.enum(['1', '7', '30']).default('7') }).strict();

type DraftTotals = { date: string; agent: 'support' | 'sales' | 'finance'; created: number; chosen: number; discarded: number };
type ModelTotals = { date: string; agent: 'sales' | 'finance' | 'founder'; attempts: number; accepted: number;
  rejected: number; failed: number; tokens: number; missingTokens: number; missingCost: number; milliPaise: number; durationMs: number };

// Attribute a decision to the creation day of its draft, even across IST midnight.
// Only aggregates leave Postgres. No operator, tenant, message or invoice fields are returned.
async function draftTotals(start: Date, now: Date) {
  return db.$queryRaw<DraftTotals[]>`
    WITH drafts AS (
      SELECT "operatorUserId", "at",
        CASE WHEN action = 'SUPPORT_DRAFT_CREATED' THEN 'support' ELSE detail->>'kind' END agent,
        CASE WHEN action = 'SUPPORT_DRAFT_CREATED' THEN detail->>'runId' ELSE id END ref
      FROM "OperatorAuditEvent"
      WHERE action IN ('SUPPORT_DRAFT_CREATED','OPS_ASSISTANT_PREVIEW') AND "at" BETWEEN (${start}::timestamptz AT TIME ZONE 'UTC') AND (${now}::timestamptz AT TIME ZONE 'UTC')
    ), reviews AS (
      SELECT "operatorUserId",
        CASE WHEN action IN ('SUPPORT_DRAFT_USED','SUPPORT_DRAFT_DISCARDED') THEN 'support' ELSE detail->>'kind' END agent,
        COALESCE(detail->>'runId',detail->>'previewId') ref,
        bool_or(action IN ('SUPPORT_DRAFT_USED','OPS_ASSISTANT_COPY_APPROVED')) chosen
      FROM "OperatorAuditEvent"
      WHERE action IN ('SUPPORT_DRAFT_USED','SUPPORT_DRAFT_DISCARDED','OPS_ASSISTANT_COPY_APPROVED','OPS_ASSISTANT_DISCARDED')
        AND "at" BETWEEN (${start}::timestamptz AT TIME ZONE 'UTC') AND (${now}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1,2,3
    )
    SELECT to_char("at" + interval '330 minutes', 'YYYY-MM-DD') AS date, agent,
      count(*)::int created, (count(*) FILTER (WHERE chosen))::int chosen,
      (count(*) FILTER (WHERE NOT chosen))::int discarded
    FROM drafts LEFT JOIN reviews USING ("operatorUserId",agent,ref)
    WHERE agent IN ('support','sales','finance') GROUP BY 1,2 ORDER BY 1,2`;
}

async function modelTotals(start: Date, now: Date) {
  return db.$queryRaw<ModelTotals[]>`
    SELECT to_char("at" + interval '330 minutes', 'YYYY-MM-DD') AS date, agent,
      count(*)::int attempts,
      (count(*) FILTER (WHERE outcome = 'accepted'))::int accepted,
      (count(*) FILTER (WHERE outcome = 'rejected'))::int rejected,
      (count(*) FILTER (WHERE outcome = 'failed'))::int failed,
      COALESCE(sum(tokens),0)::float8 tokens,
      (count(*) FILTER (WHERE tokens IS NULL))::int "missingTokens",
      (count(*) FILTER (WHERE tokens IS NULL OR "ratePaise" IS NULL))::int "missingCost",
      COALESCE(sum(tokens::numeric * "ratePaise"),0)::float8 "milliPaise",
      sum("durationMs")::float8 "durationMs"
    FROM "OpsAiUsage" WHERE "at" BETWEEN (${start}::timestamptz AT TIME ZONE 'UTC') AND (${now}::timestamptz AT TIME ZONE 'UTC')
      AND agent IN ('sales','finance','founder') GROUP BY 1,2 ORDER BY 1,2`;
}

export async function lastCheck(now = new Date()) {
  const record = await db.platformSetting.findUnique({ where: { key: healthKey } });
  const saved = check.safeParse(record?.value);
  if (!saved.success) return null;
  const at = new Date(saved.data.at);
  return { ...saved.data, stale: +now - +at > interval * 3 || at > now || istDate(now) !== istDate(at) };
}

export async function usageReport(days: number, now = new Date()) {
  const start = new Date(+todayIST(+now) - (days - 1) * day);
  const [settings, drafts, model, health] = await Promise.all([costs(), draftTotals(start, now), modelTotals(start, now), lastCheck(now)]);
  return { asOf: now.toISOString(), settings, centralEnabled: centralEnabled(), modelConfigured: centralEnabled() || Boolean(localModel()), health,
    daily: Array.from({ length: days }, (_, i) => {
      const date = addDays(istDate(start), i);
      return { date, drafts: drafts.filter(row => row.date === date), model: model.filter(row => row.date === date) };
    }) };
}

// Owner-only in-app checks, kept separate from the shared alerts and email digest.
export async function checkUsage(now = new Date()) {
  return outsideTenant('ops: monitor AI usage and expire old attempt measurements', async () => {
    const [settings, today, failures, assistants, morning] = await Promise.all([
      costs(), modelTotals(todayIST(+now), now),
      db.opsAiUsage.count({ where: { at: { gt: new Date(+now - 3600000), lte: now }, outcome: { in: ['failed', 'rejected'] } } }),
      switchState('opsCopilots'), db.platformSetting.findUnique({ where: { key: 'ops.ai.morning' } }),
    ]);
    const flags: z.infer<typeof issues> = [];
    if (settings.budgetPaise !== null) {
      if (today.reduce((n, r) => n + r.milliPaise, 0) >= settings.budgetPaise * 1000) flags.push('budget');
      if (today.some(r => r.missingCost)) flags.push('incomplete');
    }
    if (assistants.open && (centralEnabled() || localModel()) && failures >= 3) flags.push('fallback');
    const cutoff = dailyCutoff(now);
    const saved = z.object({ at: z.string().datetime() }).safeParse(morning?.value);
    if (assistants.open && +now >= Math.max(+cutoff, +(assistants.updatedAt || cutoff)) + 30 * 60000 &&
        (!saved.success || Date.parse(saved.data.at) < +cutoff || Date.parse(saved.data.at) > +now)) flags.push('brief');
    const value = { at: now.toISOString(), issues: flags };
    await db.$transaction([
      db.opsAiUsage.deleteMany({ where: { at: { lt: new Date(+now - 90 * day) } } }),
      db.platformSetting.upsert({ where: { key: healthKey }, create: { key: healthKey, value }, update: { value } }),
    ]);
    return value;
  });
}

export function startUsageMonitor() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const tick = () => exclusive('ops.ai.monitor', leaseFor(interval), () => checkUsage(), { idempotent: true })
    .catch(() => console.error('[ops.ai] Monitoring check failed'));
  registerJob('ops.ai.monitor', tick, interval);
  setInterval(tick, interval).unref();
}
