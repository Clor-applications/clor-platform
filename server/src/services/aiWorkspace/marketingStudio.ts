import { readOpening, suggestionKey } from './marketingResearch.js';
import { listAgents } from './agents.js';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { addDays } from '../../utils/istDate.js';
import { lockAssistants } from './agentPolicy.js';
import { campaignWeek } from './marketingCopy.js';
import { weeklyMarketingPlan } from './marketingPlan.js';
import { DraftError } from './support.js';

const states = z.enum(['draft', 'approved', 'shared']);
const savedItem = z.strictObject({
  version: z.string().regex(/^[a-f0-9]{64}$/), state: states, copy: z.string().trim().min(1).max(4000).optional(),
});
export const marketingDecision = savedItem.extend({
  monday: z.string().date(), source: z.string().regex(/^[a-z]{1,20}$/),
  revision: z.string().datetime().nullable(), switchRevision: z.string().datetime(),
});
const keyFor = (monday: string, source: string) => 'ops.ai.marketing.' + monday + '.' + source;
const stale = () => new DraftError(409, 'The calendar or draft changed. Refresh before reviewing it again.');
const mondays = (now: Date) => {
  const { monday } = weeklyMarketingPlan(now);
  return Array.from({ length: 8 }, (_, index) => addDays(monday, (index - 4) * 7));
};

function content(item: ReturnType<typeof campaignWeek>['items'][number], row?: { value: unknown; updatedAt: Date } | null) {
  const saved = row && savedItem.parse(row.value);
  const current = saved?.version === item.version ? saved : undefined;
  return { ...item, state: current?.state ?? 'draft', copy: current?.copy ?? item.text,
    revision: row?.updatedAt.toISOString() ?? null };
}

export async function marketingCalendar(now = new Date()) {
  const plans = mondays(now).map(campaignWeek);
  const tags = plans.map(p => p.tag);
  const keys = plans.flatMap(p => p.items.map(i => keyFor(p.monday, i.source)));
  // Filter before aggregating. Even a single enquiry in the long tail matters.
  keys.push(...plans.map(p => suggestionKey(p.monday)));
  const [team, reviews, results] = await Promise.all([
    listAgents(),
    db.platformSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true, updatedAt: true } }),
    db.$queryRaw<{ tag: string; source: string; leads: number; booked: number; linked: number }[]>`
      SELECT "sourceDetail"->>'utm_campaign' AS tag, source, count(*)::int AS leads,
        count(*) FILTER (WHERE "demoAt" >= (${now}::timestamptz AT TIME ZONE 'UTC'))::int AS booked,
        count(*) FILTER (WHERE "accountId" IS NOT NULL)::int AS linked
      FROM "DemoRequest"
      WHERE "sourceDetail"->>'utm_campaign' = ANY(${tags}::text[])
        AND "createdAt" BETWEEN (${new Date(plans[0].monday + 'T00:00:00+05:30')}::timestamptz AT TIME ZONE 'UTC')
        AND (${now}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1, 2`,
  ]);
  const byKey = new Map(reviews.map(r => [r.key, r]));
  const scheduled = team.enabled && team.switchRevision && team.agents.some(a =>
    a.id === 'sales' && a.schedule === 'every15m' && a.checks.includes('sales'));
  return { current: plans[4].monday, weeks: plans.map(plan => ({ ...plan,
    opening: scheduled ? readOpening(byKey.get(suggestionKey(plan.monday))?.value, plan.topic, team.switchRevision!, team.revision) : undefined,
    items: plan.items.map(item => {
      const outcome = results.find(r => r.tag === plan.tag && r.source === item.source);
      return { ...content(item, byKey.get(keyFor(plan.monday, item.source))),
        leads: outcome?.leads ?? 0, booked: outcome?.booked ?? 0, linked: outcome?.linked ?? 0 };
    }),
  })) };
}

// A decision concerns only internal copy. No address list, send, ad or scheduling tool.
export async function reviewMarketing(actor: string, input: z.infer<typeof marketingDecision>) {
  return db.$transaction(async tx => {
    const active = await lockAssistants(tx);
    if (!active) throw new DraftError(403, 'Internal Ops assistants are off.');
    if (active.updatedAt.toISOString() !== input.switchRevision || !mondays(new Date()).includes(input.monday)) throw stale();
    const item = campaignWeek(input.monday).items.find(i => i.source === input.source);
    if (!item || item.version !== input.version) throw stale();
    const key = keyFor(input.monday, input.source);
    const row = await tx.platformSetting.findUnique({ where: { key } });
    const prior = content(item, row);
    if (prior.revision !== input.revision) throw stale();
    const { copy, state, version } = input;
    if (copy !== undefined) {
      const lines = copy.split('\n');
      const link = lines.pop();
      const body = lines.join('\n').trim();
      if (state !== 'draft' || prior.state !== 'draft' || !body || link !== item.text.split('\n').at(-1) ||
        /@|https?:\/\/|www\.|(?:\d[ -]?){10}/i.test(body)) {
        throw new DraftError(400, 'Edit a draft only. Leave contact details and extra URLs out and keep the tracking link.');
      }
    } else if (!(prior.state === 'draft' && state === 'approved' ||
      prior.state === 'approved' && state === 'shared' || prior.state !== 'draft' && state === 'draft')) {
      throw new DraftError(400, 'Approve the saved draft before recording distribution.');
    }
    const updatedAt = new Date(Math.max(Date.now(), (row?.updatedAt.getTime() ?? 0) + 1));
    const text = copy ?? prior.copy;
    const value = { version, state, ...(text === item.text ? {} : { copy: text }) };
    await tx.platformSetting.upsert({ where: { key }, create: { key, updatedAt, updatedByUserId: actor, value },
      update: { updatedAt, updatedByUserId: actor, value } });
    await tx.operatorAuditEvent.create({ data: { operatorUserId: actor, action: 'OPS_MARKETING_REVIEW',
      detail: { monday: input.monday, source: item.source, state, edited: copy !== undefined, version } } });
    return content(item, { value, updatedAt });
  });
}
