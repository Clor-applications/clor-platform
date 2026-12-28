import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { DraftError } from './support.js';

const key = 'ops.ai.costs';
const pricing = z.object({
  ratePaise: z.number().int().min(0).max(100_000_000).nullable(),
  budgetPaise: z.number().int().positive().max(2_000_000_000).nullable(),
}).strict();
export const costsRequest = pricing.extend({ revision: z.string().datetime().nullable() }).strict();

export async function costs() {
  const row = await db.platformSetting.findUnique({ where: { key } });
  return {
    ...(row ? pricing.parse(row.value) : { ratePaise: null, budgetPaise: null }),
    revision: row?.updatedAt.toISOString() ?? null,
  };
}

export async function saveCosts(operatorUserId: string, input: z.infer<typeof costsRequest>) {
  const { revision, ...value } = input;
  return db.$transaction(async tx => {
    const change = revision
      ? await tx.platformSetting.updateMany({ where: { key, updatedAt: new Date(revision) }, data: { value, updatedByUserId: operatorUserId } })
      : await tx.platformSetting.createMany({ data: [{ key, value, updatedByUserId: operatorUserId }], skipDuplicates: true });
    if (!change.count) throw new DraftError(409, 'Another owner changed these settings. Refresh before editing.');
    await tx.operatorAuditEvent.create({ data: { operatorUserId, action: 'OPS_AI_COSTS_CHANGED',
      detail: { rateConfigured: value.ratePaise !== null, budgetConfigured: value.budgetPaise !== null } } });
    return { saved: true };
  });
}

export function reportedTokens(usage: unknown) {
  const count = z.number().int().nonnegative().max(10_000_000);
  const parsed = z.object({ total_tokens: count.optional(), prompt_tokens: count.optional(), completion_tokens: count.optional() }).safeParse(usage);
  if (!parsed.success) return null;
  const { total_tokens, prompt_tokens, completion_tokens } = parsed.data;
  const total = total_tokens ?? (prompt_tokens != null && completion_tokens != null ? prompt_tokens + completion_tokens : 0);
  return total > 0 && total <= 10_000_000 ? total : null;
}

export type Attempt = { tokens: number | null; outcome: 'accepted' | 'rejected' | 'failed' };

// Called once on a cache miss, including when simultaneous requests share a promise.
// Metering failures must leave the original fallback and review flow intact.
export async function metered<T>(agent: 'founder' | 'sales' | 'finance', generate: (attempt: Attempt) => Promise<T>) {
  const attempt: Attempt = { tokens: null, outcome: 'failed' };
  const ratePaise = await outsideTenant('ops: read local inference estimate rate', costs)
    .then(c => c.ratePaise).catch(() => { console.error('[ops.ai] Rate unavailable'); return null; });
  const at = new Date();
  const started = performance.now();
  try {
    const result = await generate(attempt);
    attempt.outcome = 'accepted';
    return result;
  } finally {
    const durationMs = Math.round(performance.now() - started);
    await outsideTenant('ops: record local model usage without prompt or record data', () =>
      db.opsAiUsage.create({ data: { agent, ...attempt, ratePaise, at, durationMs } }))
      .catch(() => console.error('[ops.ai] Could not record local inference'));
  }
}
