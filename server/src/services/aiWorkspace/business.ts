import { hasDemoCalendar } from './googleCalendar.js';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { addDays, istDate } from '../../utils/istDate.js';
import { products } from './replyContext.js';

export const marketingPeriod = z.strictObject({ days: z.enum(['7', '30', '90']).default('30') });
export const agendaPeriod = z.strictObject({ day: z.enum(['today', 'tomorrow']) });

const midnight = (day: string) => new Date(day + 'T00:00:00+05:30');

// Count requests acquired during the period, with their current outcomes.
// Ignore contact fields and arbitrary first-visit metadata. Never treat an
// account link as a paid conversion or the absence of a tag as direct traffic.
export async function marketingReport(days: number, now = new Date()) {
  const start = midnight(addDays(istDate(now), 1 - days));
  const rows = await db.$queryRaw<{ source: string; campaign: string | null; leads: number; booked: number; linked: number }[]>`
    WITH leads AS (
      SELECT CASE WHEN source ~ '^[a-z0-9][a-z0-9._-]{0,59}$' THEN source ELSE 'unattributed' END AS origin,
        CASE WHEN "sourceDetail"->>'utm_campaign' ~ '^clor-[a-z0-9-]{1,72}$'
          THEN "sourceDetail"->>'utm_campaign' END AS campaign,
        "accountId", "demoAt"
      FROM "DemoRequest"
      WHERE "createdAt" BETWEEN (${start}::timestamptz AT TIME ZONE 'UTC') AND (${now}::timestamptz AT TIME ZONE 'UTC')
    )
    SELECT origin AS source, campaign, count(*)::int AS leads,
      (count(*) FILTER (WHERE "demoAt" >= (${now}::timestamptz AT TIME ZONE 'UTC')))::int AS booked,
      (count(*) FILTER (WHERE "accountId" IS NOT NULL))::int AS linked
    FROM leads GROUP BY origin, campaign ORDER BY leads DESC, origin, campaign`;
  const totals = rows.reduce((sum, row) => ({
    leads: sum.leads + row.leads, booked: sum.booked + row.booked, linked: sum.linked + row.linked,
  }), { leads: 0, booked: 0, linked: 0 });
  return { start, at: now, days, totals, rows: rows.slice(0, 10), more: rows.length > 10 };
}

export async function demoAgenda(day: 'today' | 'tomorrow', now = new Date()) {
  const date = addDays(istDate(now), day === 'tomorrow' ? 1 : 0);
  const items = await db.demoRequest.findMany({
    where: { demoAt: { gte: midnight(date), lt: midnight(addDays(date, 1)) } },
    select: { id: true, updatedAt: true, company: true, apps: true, demoAt: true, demoMinutes: true },
    orderBy: [{ demoAt: 'asc' }, { id: 'asc' }], take: 26,
  });
  return { date, googleCalendar: hasDemoCalendar(), more: items.length > 25, items: items.slice(0, 25).map(({ apps, ...row }) => ({ ...row, products: products(apps) })) };
}
