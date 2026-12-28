import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/platform/index.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { LeaseLost, currentLease, exclusive, leaseFor } from '../services/jobLease.js';
import { registerJob } from '../services/jobRegistry.js';
import { sendInvoiceEmail } from './invoiceEmail.js';
import { invoicing, type Reminders } from './invoicing.js';
import { PaymentsError } from './providers.js';
import { istDate as istDay } from '../utils/istDate.js';

/**
 * Automatic reminders to pay an issued invoice (owner, 17 Nov 2026), on the
 * schedule staff set in Money, Invoice settings: so many days before the due
 * date, on the due date, and so many days after it.
 *
 * This writes to customers, so every doubt is settled by not sending:
 *
 *  - Off until a person switches it on (`reminders.on === true`), and an
 *    invoice issued before the switch was FIRST turned on (`reminders.since`)
 *    is never reminded. No `since` on record: nothing is sent.
 *  - Only an ISSUED invoice with a due date, whose own switch is not off,
 *    which has had fewer reminders than the cap (reminders sent by hand count),
 *    of an account that is not suspended.
 *  - Only between 09:00 and 19:00 in India. Days are days in India.
 *  - One step at a time: the latest one whose day has come. A step's day is
 *    that day; a run that was missed still sends it the next day, and after
 *    that it is dropped, so switching reminders on again after a pause does
 *    not send a pile of old ones. A step whose day is the day the invoice was
 *    issued, or before it, is never sent: the invoice itself just went.
 *  - Never an earlier step after a later one, and never the same step twice:
 *    the record is BillingInvoiceSend, whose unique key
 *    (`<invoiceId>:auto:<step>`) makes a second run or a second server send
 *    nothing (invoiceEmail.ts writes the record before the mail goes).
 *
 * The wording is chosen by invoiceEmail.ts when the mail goes: the overdue
 * one once the due date has passed.
 */
const EVERY_MS = 3600_000;
const DAY = 86_400_000;
/** A step missed on its day is still sent this many days later, then dropped. */
export const LATE_DAYS = 1;
/** India time, 09:00 up to 19:00. */
export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 19;
const MOST_AT_ONCE = 2000;

export type Step = `before:${number}` | 'due' | `after:${number}`;
const daysBetween = (fromKey: string, toKey: string) => Math.round((Date.parse(toKey) - Date.parse(fromKey)) / DAY);

/** True between 09:00 and 19:00 in India. */
export function inSendingHours(now = new Date()): boolean {
  const hour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

/** Where a step stands against the due date, in days: before:3 is -3, due is 0, after:7 is 7. Null for anything else. */
export function stepOffset(step: string): number | null {
  if (step === 'due') return 0;
  const m = /^(before|after):(\d{1,3})$/.exec(step);
  if (!m) return null;
  return m[1] === 'before' ? -Number(m[2]) : Number(m[2]);
}

/**
 * The one step to send for this invoice today (India's day), or null: the
 * latest step whose day has come, if that day is today or at most LATE_DAYS
 * ago and after the day the invoice was issued. Dates only: whether the
 * invoice may be reminded at all is `runInvoiceReminders`' business.
 */
export function dueStep(inv: { dueDate: Date | null; issueDate: Date | null }, settings: Pick<Reminders, 'daysBefore' | 'onDueDate' | 'daysAfter'>, now = new Date()): Step | null {
  if (!inv.dueDate || !inv.issueDate) return null;
  const today = daysBetween(istDay(inv.dueDate), istDay(now));
  const issued = daysBetween(istDay(inv.dueDate), istDay(inv.issueDate));
  const steps: Array<[number, Step]> = [...settings.daysBefore.map((n): [number, Step] => [-n, `before:${n}`]), ...(settings.onDueDate ? [[0, 'due'] as [number, Step]] : []), ...settings.daysAfter.map((n): [number, Step] => [n, `after:${n}`])];
  const come = steps.filter(([at]) => at <= today).sort((a, b) => b[0] - a[0])[0];
  if (!come) return null;
  const [at, step] = come;
  if (today - at > LATE_DAYS) return null;
  if (at <= issued) return null;
  return step;
}

type Due = { id: string; accountId: string; step: Step };

type ReminderDb = Pick<Prisma.TransactionClient, 'billingInvoice' | 'account' | 'billingInvoiceSend' | 'subscription' | 'renewalFollowUp' | 'billingReminderPreference'>;

// Read past already processed or excluded invoices. Apply the job limit to
// actionable rows, in the same deterministic order for preview and delivery.
export async function dueReminders(settings: Reminders, now = new Date(), only?: string[], db: ReminderDb = platformPrisma): Promise<Due[]> {
  if (!settings.since) return [];
  const since = new Date(settings.since);
  if (!Number.isFinite(since.getTime())) return [];
  const furthestBefore = Math.max(0, ...settings.daysBefore);
  const furthestAfter = Math.max(0, ...settings.daysAfter);
  return outsideTenant('billing: invoices to remind', async () => {
    const due: Due[] = [];
    const size = 500;
    let after: { dueDate: Date; id: string } | undefined;
    while (due.length < MOST_AT_ONCE) {
      const rows: Array<{ id: string; accountId: string; issueDate: Date | null; dueDate: Date | null; renewalFor: string | null }> = await db.billingInvoice.findMany({
        where: {
          ...(only ? { accountId: { in: only } } : {}),
          ...(after && { OR: [{ dueDate: { gt: after.dueDate } }, { dueDate: after.dueDate, id: { gt: after.id } }] }),
          status: 'ISSUED', remindersOff: false, paymentReviewId: null,
          issueDate: { gte: since }, reminderCount: { lt: settings.cap },
          dueDate: { gte: new Date(+now - (furthestAfter + LATE_DAYS + 1) * DAY), lte: new Date(+now + (furthestBefore + 1) * DAY) },
        },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: size,
        select: { id: true, accountId: true, issueDate: true, dueDate: true, renewalFor: true },
      });
      if (!rows.length) break;
      const last = rows[rows.length - 1];
      after = { dueDate: last.dueDate!, id: last.id };
      const stepped = rows.flatMap(r => {
        const step = dueStep(r, settings, now);
        return step ? [{ id: r.id, accountId: r.accountId, renewalFor: r.renewalFor, step }] : [];
      });
      if (stepped.length) {
        const accounts = [...new Set(stepped.map(r => r.accountId))];
        const renewals = [...new Set(stepped.filter(r => r.renewalFor).map(r => r.accountId))];
        const [paused, had, active, off, declined] = await Promise.all([
          db.account.findMany({ where: { id: { in: accounts }, suspendedAt: { not: null } }, select: { id: true } }),
          db.billingInvoiceSend.findMany({ where: { invoiceId: { in: stepped.map(r => r.id) }, auto: true, kind: 'REMINDER' }, select: { invoiceId: true, step: true } }),
          renewals.length ? db.subscription.findMany({ where: { accountId: { in: renewals }, status: 'active', cancelAtPeriodEnd: false }, select: { accountId: true, currentPeriodEnd: true } }) : [],
          renewals.length ? db.billingReminderPreference.findMany({ where: { accountId: { in: renewals }, renewals: false }, select: { accountId: true } }) : [],
          renewals.length ? db.renewalFollowUp.findMany({ where: { accountId: { in: renewals }, cycle: { in: stepped.map(r => 'renewal:' + r.renewalFor) }, refusedAt: { not: null } }, select: { accountId: true, cycle: true } }) : [],
        ]);
        const stopped = new Set(paused.map(a => a.id));
        const ends = new Map(active.map(s => [s.accountId, s.currentPeriodEnd && istDay(s.currentPeriodEnd)]));
        for (const p of off) ends.delete(p.accountId);
        for (const f of declined) if ('renewal:' + ends.get(f.accountId) === f.cycle) ends.delete(f.accountId);
        const latest = new Map<string, number>();
        for (const s of had) latest.set(s.invoiceId, Math.max(latest.get(s.invoiceId) ?? -Infinity, stepOffset(s.step) ?? Infinity));
        for (const r of stepped) {
          if (stopped.has(r.accountId) || (r.renewalFor && ends.get(r.accountId) !== r.renewalFor)) continue;
          if ((latest.get(r.id) ?? -Infinity) < stepOffset(r.step)!) due.push({ id: r.id, accountId: r.accountId, step: r.step });
          if (due.length === MOST_AT_ONCE) break;
        }
      }
      if (rows.length < size) break;
    }
    return due;
  });
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const reminderRevision = (current: Reminders) => digest(current);

// Return totals only. A different invoice at the same count must invalidate the review.
export async function reviewReminders(current: Reminders, proposed: Reminders, now = new Date(), db: ReminderDb = platformPrisma) {
  const day = istDay(now);
  const rows = proposed.on ? await dueReminders(proposed, now, undefined, db) : [];
  return {
    day, count: rows.length, limit: MOST_AT_ONCE,
    before: rows.filter(r => r.step.startsWith('before:')).length,
    due: rows.filter(r => r.step === 'due').length,
    after: rows.filter(r => r.step.startsWith('after:')).length,
    review: digest([current, proposed, day, rows]),
  };
}

/** For Invoice settings: how many invoices the job would mail today as things are saved, and how many it would if it were on. */
export async function reminderForecast(settings: Reminders, now = new Date()): Promise<{ wouldRemindToday: number; wouldRemindIfOn: number }> {
  const n = (await dueReminders(settings, now)).length;
  return { wouldRemindToday: settings.on ? n : 0, wouldRemindIfOn: n };
}

export type InvoiceReminderRun = { sent: number; skipped: number; failed: number; why?: 'OFF' | 'OUTSIDE_HOURS' | 'STOPPED' };

/** One pass (`only`: just these accounts, for tests). */
export async function runInvoiceReminders(at?: Date, only?: string[]): Promise<InvoiceReminderRun> {
  const now = at ?? new Date();
  const out: InvoiceReminderRun = { sent: 0, skipped: 0, failed: 0 };
  const { reminders } = await invoicing();
  /* Exactly `true`, and a first-switched-on time on record: anything else is off. */
  if (reminders.on !== true || !reminders.since) return { ...out, why: 'OFF' };
  if (!inSendingHours(now)) return { ...out, why: 'OUTSIDE_HOURS' };
  for (const inv of await dueReminders(reminders, now, only)) {
    try {
      /* Another instance has the job now, or this one is stopping: what is left waits for the next run. */
      await currentLease()?.assertHeld();
    } catch (e) {
      if (e instanceof LeaseLost) return { ...out, why: 'STOPPED' };
      throw e;
    }
    try {
      /* Reads the invoice again and refuses unless it is still issued and its reminders still on. */
      const reminderAt = at ?? new Date();
      if (!inSendingHours(reminderAt) || istDay(reminderAt) !== istDay(now)) break;
      const r = await sendInvoiceEmail(inv.id, { kind: 'REMINDER', step: inv.step, auto: true, userId: null, reminderAt });
      if (r.sent) out.sent += 1;
      else out.skipped += 1;
    } catch (e) {
      /* Paid or cancelled a moment ago, or no one to write to: not sent, and not a fault. */
      if (e instanceof PaymentsError) out.skipped += 1;
      else {
        out.failed += 1;
        console.error(`[billing.invoiceReminders] invoice ${inv.id} not reminded:`, e instanceof Error ? e.message : e);
      }
    }
  }
  return out;
}

export function startInvoiceReminders({ intervalMs = EVERY_MS, startupDelayMs = 300_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () =>
    exclusive('billing.invoiceReminders', leaseFor(intervalMs), () => runInvoiceReminders(), { idempotent: true })
      .then((r) => r && (r.sent || r.failed) && console.log('[billing.invoiceReminders]', JSON.stringify(r)))
      .catch((e) => console.error('[billing.invoiceReminders] failed:', e instanceof Error ? e.message : e));
  registerJob('billing.invoiceReminders', tick, intervalMs);
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}
