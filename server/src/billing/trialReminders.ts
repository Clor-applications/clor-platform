import { trialStep, trialSteps as BEFORE_DAYS, endedWithinDays as ENDED_WITHIN_DAYS, reminderGate, defaults, nextWindow } from './reminderPolicy.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { exclusive, leaseFor } from '../services/jobLease.js';
import { registerJob } from '../services/jobRegistry.js';
import { sendTemplate } from '../services/mailer.js';

/**
 * Trial reminders to the customer (platform audit, 11 Nov 2026: "no
 * trial-ending, renewal or payment-failed emails"). The account owner hears
 * 7, 3 and 1 days before the trial ends, and once when it has ended and the
 * account turns read-only. CLOR's sales team already gets its own alert
 * (services/ops/alerts.ts); this is the customer's side.
 *
 * Each step is sent once per trial end date: a missed run still sends the most
 * urgent step that applies, never an earlier one after it, and a trial extended
 * by staff gets its reminders again for the new date. The record of what was
 * sent is the email outbox itself (relatedType TrialReminder), so no new table.
 */
const EVERY_MS = 3600_000;
const DAY = 86_400_000;
export { BEFORE_DAYS };

const words = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const dayKey = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Which reminder is due for a trial ending at `endsAt`, or null. */
export const dueStep = trialStep;

/** Steps at or after `step`: once a later one is sent, an earlier one never goes. */
const sameOrLater = (step: string) => (step === 'ended' ? ['ended'] : [...BEFORE_DAYS.filter((d) => d <= Number(step)).map(String), 'ended']);

export type TrialReminderRun = { sent: number; skipped: number };

// Use a stable cursor and check previous steps in batches. Accounts at the
// front of the list must not starve the next page when they already had mail.
async function* pendingTrials(now: Date, only?: string[]) {
  let after = '';
  const size = 250;
  for (;;) {
    const subs = await platformPrisma.subscription.findMany({
      where: {
        id: { gt: after },
        ...(only ? { accountId: { in: only } } : {}),
        status: 'trialing',
        /* The owner stopped the plan: no nudges to choose one. */
        cancelAtPeriodEnd: false,
        trialEndsAt: { not: null, gt: new Date(now.getTime() - ENDED_WITHIN_DAYS * DAY), lte: new Date(now.getTime() + Math.max(...BEFORE_DAYS) * DAY) },
      },
      select: { id: true, accountId: true, trialEndsAt: true },
      orderBy: { id: 'asc' }, take: size,
    });
    if (!subs.length) return;
    const keys = subs.map(sub => {
      const step = dueStep(sub.trialEndsAt!, now);
      return step ? sameOrLater(step).map(s => sub.id + ':' + dayKey(sub.trialEndsAt!) + ':' + s) : [];
    });
    const previous = await platformPrisma.emailOutbox.findMany({
      where: { relatedType: 'TrialReminder', relatedId: { in: keys.flat() } }, select: { relatedId: true },
    });
    const done = new Set(previous.map(m => m.relatedId));
    for (const [i, sub] of subs.entries()) {
      yield { ...sub, already: keys[i].some(k => done.has(k)) };
    }
    if (subs.length < size) return;
    after = subs[subs.length - 1].id;
  }
}

export async function runTrialReminders(now = new Date(), only?: string[]): Promise<TrialReminderRun> {
  return outsideTenant('billing: trial reminders', async () => {
    const out: TrialReminderRun = { sent: 0, skipped: 0 };
    if (nextWindow(now, defaults)) return out;
    for await (const sub of pendingTrials(now, only)) {
      const endsAt = sub.trialEndsAt!;
      const step = dueStep(endsAt, now);
      if (!step) continue;
      if (sub.already || await reminderGate(sub.accountId, 'trial:' + dayKey(endsAt), now)) {
        out.skipped += 1;
        continue;
      }
      const key = (s: string) => `${sub.id}:${dayKey(endsAt)}:${s}`;
      const owner = await platformPrisma.accountMembership.findFirst({ where: { accountId: sub.accountId, role: 'OWNER', status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { userId: true } });
      const user = owner ? await platformPrisma.user.findUnique({ where: { id: owner.userId }, select: { email: true, fullName: true, isActive: true } }) : null;
      if (!user?.email || !user.isActive) {
        out.skipped += 1;
        continue;
      }
      const account = await platformPrisma.account.findUnique({ where: { id: sub.accountId }, select: { name: true } });
      const app = (process.env.APP_URL || 'https://app.clor.in').replace(/\/$/, '');
      const days = Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / DAY));
      const result = await sendTemplate({
        reminderAt: now,
        templateKey: step === 'ended' ? 'billing.trial_ended' : 'billing.trial_ending',
        to: user.email,
        toName: user.fullName ?? undefined,
        accountId: sub.accountId,
        transactional: true,
        relatedType: 'TrialReminder',
        relatedId: key(step),
        data: {
          userName: user.fullName || '',
          companyName: account?.name || 'your company',
          days: `${days} day${days === 1 ? '' : 's'}`,
          endsOn: words(endsAt),
          plansUrl: 'https://clor.in/pricing',
          appUrl: app + '/?app=admin&open=billing',
        },
      }).catch(error => {
        if (error?.code === 'P2002') return null;
        throw error;
      });
      if (result?.status === 'SENT') out.sent += 1;
      else out.skipped += 1;
    }
    return out;
  });
}

export function startTrialReminders({ intervalMs = EVERY_MS, startupDelayMs = 240_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () =>
    exclusive('billing.trialReminders', leaseFor(intervalMs), () => runTrialReminders(), { idempotent: true })
      .then((r) => r && r.sent && console.log('[billing.trialReminders]', JSON.stringify(r)))
      .catch((e) => console.error('[billing.trialReminders] failed:', e instanceof Error ? e.message : e));
  registerJob('billing.trialReminders', tick, intervalMs);
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}
