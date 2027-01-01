import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { addDays } from '../../utils/istDate.js';
import { lockAssistants } from './agentPolicy.js';
import { localCompletion } from './inferenceEngine.js';
import { centralCompletion } from './inferenceConnection.js';
import { centralEnabled, localModel } from './localModel.js';
import { campaignWeek } from './marketingCopy.js';
import { weeklyMarketingPlan } from './marketingPlan.js';
import { editorialRequest, validOpening } from './marketingQuestions.js';
import { metered } from './meter.js';

// Background work uses the same switch, scheduled Sales grant and private
// model as the existing team. Never modify or approve a saved campaign.
const suggestion = editorialRequest.extend({
  text: z.string().max(146), source: z.enum(['server-model', 'local-model']),
  at: z.string().datetime(), revision: z.string().datetime(), roster: z.string().datetime().nullable(),
});
export const suggestionKey = (monday: string) => 'ops.ai.campaignOpening.' + monday;
export function readOpening(value: unknown, topic: string, revision: string, roster: string | null) {
  const result = suggestion.safeParse(value);
  if (!result.success) return;
  const s = result.data;
  if (s.topic !== topic || s.revision !== revision || s.roster !== roster || !validOpening(s, s.text)) return;
  if (s.source === 'server-model' ? !centralEnabled() : !localModel()) return;
  return { at: s.at, text: s.text, source: s.source, angle: s.angle };
}

export async function prepareMarketing(now: Date, revision: string, roster: string | null) {
  const central = centralEnabled();
  const model = localModel();
  if (!central && !model) return;
  const { monday } = weeklyMarketingPlan(now);
  const weeks = [0, 7, 14, 21].map(days => campaignWeek(addDays(monday, days)));
  const rows = await db.platformSetting.findMany({ where: { key: { in: weeks.map(w => suggestionKey(w.monday)) } } });
  const plan = weeks.find(w => !readOpening(rows.find(row => row.key === suggestionKey(w.monday))?.value, w.topic, revision, roster));
  if (!plan) return;
  const key = suggestionKey(plan.monday);
  const prior = campaignWeek(addDays(plan.monday, -28));
  // Select the angle locally. Only the generic code reaches the worker.
  const [history] = await db.$queryRaw<{ enquiries: number; linked: number }[]>`
    SELECT COUNT(*)::int AS enquiries, COUNT("accountId")::int AS linked
    FROM "DemoRequest" WHERE "sourceDetail"->>'utm_campaign' = ${prior.tag}
    AND "createdAt" BETWEEN (${new Date(prior.monday + 'T00:00:00+05:30')}::timestamptz AT TIME ZONE 'UTC')
      AND (${now}::timestamptz AT TIME ZONE 'UTC')`;
  const job = editorialRequest.parse({ topic: plan.topic,
    angle: history.enquiries >= 3 && !history.linked ? 'problem' : 'process' });
  const text = await metered('sales', async attempt => {
    const result = central ? await centralCompletion(job) :
      await localCompletion(job, model, process.env.OPS_AI_LOCAL_PORT || '11434');
    attempt.tokens = result.tokens;
    if (!result.text || !validOpening(job, result.text)) {
      attempt.outcome = 'rejected';
      throw new Error('No suitable campaign suggestion');
    }
    return result.text;
  });
  const value = suggestion.parse({ ...job, text, at: now.toISOString(), revision, roster,
    source: central ? 'server-model' : 'local-model' });
  await db.$transaction(async tx => {
    const active = await lockAssistants(tx);
    if (active?.updatedAt.toISOString() !== revision) return;
    const current = await tx.platformSetting.findUnique({ where: { key: 'ops.ai.agents' } });
    if ((current?.updatedAt.toISOString() ?? null) !== roster) return;
    const existing = await tx.platformSetting.findUnique({ where: { key } });
    if (readOpening(existing?.value, job.topic, revision, roster)) return;
    await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  });
}
