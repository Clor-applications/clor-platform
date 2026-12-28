import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { istDate } from '../../utils/istDate.js';
import { switchState } from '../platformSwitches.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { registerJob } from '../jobRegistry.js';
import { suggest } from './localModel.js';
import { todayIST } from './support.js';

const summary = z.object({
  at: z.string().datetime(), incidents: z.number().int(), support: z.number().int(),
  reviews: z.number().int(), leads: z.number().int(), invoices: z.number().int(),
});
type Summary = z.infer<typeof summary>;
const priority = ['incidents', 'support', 'reviews', 'leads', 'invoices'] as const;
const morningKey = 'ops.ai.morning';
export const dailyCutoff = (now: Date) => new Date(istDate(now) + 'T08:30:00+05:30');

export const salesDue = (now: Date) => ({
  status: { in: ['NEW', 'CONTACTED', 'DEMO_DONE'] }, accountId: null, provisioningAt: null,
  quoteId: null, demoAt: null,
  OR: [{ followUpAt: { lte: now } }, { status: 'NEW', followUpAt: null }],
});
export const overdue = (now: Date) => ({
  status: 'ISSUED', number: { not: null }, dueDate: { lt: todayIST(+now) }, total: { gt: 0 },
  paidAt: null, paymentReviewId: null,
});

export async function snapshot(now: Date): Promise<Summary> {
  const [incidents, support, reviews, leads, invoices] = await db.$transaction([
    db.opsAlert.count({ where: { severity: 'critical', resolvedAt: null } }),
    db.supportTicket.count({ where: { priority: 'URGENT', status: 'OPEN' } }),
    db.billingInvoice.count({ where: { status: 'ISSUED', paymentReviewId: { not: null } } }),
    db.demoRequest.count({ where: salesDue(now) }),
    db.billingInvoice.count({ where: overdue(now) }),
  ], { isolationLevel: 'RepeatableRead' });
  return { at: now.toISOString(), incidents, support, reviews, leads, invoices };
}

async function savedMorning(now: Date) {
  const row = await db.platformSetting.findUnique({ where: { key: morningKey } });
  const saved = summary.safeParse(row?.value);
  return saved.success && istDate(new Date(saved.data.at)) === istDate(now) ? saved.data : null;
}

// Only the most recent morning is retained. The scheduler can wake late or
// repeatedly without creating further snapshots or contacting customers.
export async function captureMorning(now = new Date()) {
  if (now < dailyCutoff(now) || !(await switchState('opsCopilots')).open) return;
  return outsideTenant('ops: save the daily aggregate for the founder', async () => {
    if (await savedMorning(now)) return;
    const value = await snapshot(now);
    await db.platformSetting.upsert({ where: { key: morningKey }, create: { key: morningKey, value }, update: { value } });
  });
}

export async function founderBrief(now: Date) {
  const [current, morning] = await Promise.all([snapshot(now), savedMorning(now)]);
  const first = priority.find(key => current[key] > 0);
  const advice = first ? await suggest(first) : { text: 'No open items in these five checks.', source: 'template' };
  return { current, morning, first: first ?? null, advice };
}

export function startMorningBrief() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const interval = 5 * 60_000;
  const tick = () => exclusive('ops.morningBrief', leaseFor(interval), () => captureMorning(), { idempotent: true })
    .catch(() => console.error('[ops.morningBrief] Could not capture the daily counts.'));
  registerJob('ops.morningBrief', tick, interval);
  setInterval(tick, interval).unref();
}
