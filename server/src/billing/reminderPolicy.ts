import { ASKING_TEMPLATES } from './paymentRequestTemplates.js';
import { invoicing } from './invoicing.js';
import { z } from 'zod';
import type { EmailOutbox } from '../generated/platform/index.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { addDays, istDate } from '../utils/istDate.js';

export const reminderSettings = z.object({
  trials: z.boolean(), renewals: z.boolean(), version: z.number().int().nonnegative(),
  fromHour: z.number().int().min(9).max(18), untilHour: z.number().int().min(10).max(19),
}).strict().refine(p => p.fromHour < p.untilHour);
export type Preferences = z.infer<typeof reminderSettings>;
export const defaults: Preferences = { trials: true, renewals: true, version: 0, fromHour: 9, untilHour: 19 };

export async function preferences(accountId: string) {
  return (await db.billingReminderPreference.findUnique({ where: { accountId },
    select: { trials: true, renewals: true, fromHour: true, untilHour: true, version: true } })) ?? defaults;
}

export async function savePreferences(accountId: string, actor: string, input: Preferences) {
  const { version, ...values } = input;
  return db.$transaction(async tx => {
    const data = { ...values, updatedBy: actor, version: version + 1 };
    if (!version) {
      const inserted = await tx.billingReminderPreference.createMany({ data: [{ accountId, ...data }], skipDuplicates: true });
      if (!inserted.count) return null;
    } else {
      const updated = await tx.billingReminderPreference.updateMany({ where: { accountId, version }, data });
      if (!updated.count) return null;
    }
    await tx.accountAuditEvent.create({ data: { accountId, actorUserId: actor, action: 'BILLING_REMINDERS_CHANGED',
      targetType: 'BillingReminderPreference', targetId: accountId, metadata: JSON.stringify(values) } });
    return { ...input, version: version + 1 };
  });
}

export const trialCountdownExpired = 'The trial countdown changed before delivery.';
export const trialDaysLeft = (end: Date, at: Date) => Math.max(1, Math.ceil((+end - +at) / 86400000));
export const trialTemplate = (step: string) => step === 'ended' ? 'billing.trial_ended' : 'billing.trial_ending';

// Use the same owner for the forecast, the initial send and every retry.
export async function trialRecipient(accountId: string) {
  const owner = await db.accountMembership.findFirst({ where: { accountId, role: 'OWNER', status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }], select: { userId: true } });
  if (!owner) return null;
  const user = await db.user.findUnique({ where: { id: owner.userId }, select: { email: true, fullName: true, isActive: true } });
  return user?.isActive && user.email ? user : null;
}

export const trialSteps = [7, 3, 1] as const;
export const endedWithinDays = 7;
export function trialStep(end: Date, now: Date) {
  const left = (+end - +now) / 86400000;
  if (left <= 0) return -left <= endedWithinDays ? 'ended' : null;
  const fits = trialSteps.filter(day => left <= day);
  return fits.length ? String(Math.min(...fits)) as `${number}` : null;
}

export function nextWindow(now: Date, pref: Preferences) {
  const hour = new Date(+now + 330 * 60000).getUTCHours();
  if (hour >= pref.fromHour && hour < pref.untilHour) return null;
  const day = addDays(istDate(now), hour >= pref.untilHour ? 1 : 0);
  return new Date(day + 'T' + String(pref.fromHour).padStart(2, '0') + ':00:00+05:30');
}

export async function reminderGate(accountId: string, cycle: string, now: Date) {
  const trial = cycle.startsWith('trial:');
  const [account, sub, pref, task] = await Promise.all([
    db.account.findUnique({ where: { id: accountId }, select: { suspendedAt: true } }),
    db.subscription.findUnique({ where: { accountId } }),
    preferences(accountId),
    db.renewalFollowUp.findUnique({ where: { accountId_cycle: { accountId, cycle } } }),
  ]);
  const end = trial ? sub?.trialEndsAt : sub?.currentPeriodEnd;
  if (!account || account.suspendedAt || !sub || sub.cancelAtPeriodEnd || sub.status !== (trial ? 'trialing' : 'active')
      || !end || !cycle.endsWith(':' + istDate(end))) return 'The plan or billing period changed.';
  if (task?.refusedAt) return 'The customer declined this follow-up.';
  if (!(trial ? pref.trials : pref.renewals)) return 'The account turned off these reminders.';
  return nextWindow(now, pref);
}

// Check immediately before delivery as well as when scheduling. This path
// also covers an old outbox row claimed by the retry job after a restart.
export async function beforeReminder(row: EmailOutbox, now: Date, initialSource?: 'manual' | 'automatic', scheduledStep?: string): Promise<Date | string | null> {
  const { accountId, relatedId, relatedType, templateKey } = row;
  const trial = relatedType === 'TrialReminder';
  const invoice = relatedType === 'BillingInvoice' && ASKING_TEMPLATES.includes(templateKey);
  if (!trial && !invoice) return null;
  if (!accountId || !relatedId) return 'The account or payment record is missing.';
  return outsideTenant('billing: verify the reminder before delivery', async () => {
    let cycle: string | null = null;
    let scheduledWindow: Date | null = null;
    if (trial) {
      const sub = await db.subscription.findUnique({ where: { accountId } });
      const end = sub?.trialEndsAt;
      const step = end && trialStep(end, now);
      if (!sub || !end || !step || templateKey !== trialTemplate(step) ||
          relatedId !== [sub.id, istDate(end), step].join(':')) return 'This trial reminder is out of date.';
      const owner = await trialRecipient(accountId);
      if (!owner || owner.email !== row.toEmail) return 'The trial owner changed.';
      // A 7-day step can also cover 6, 5 or 4 days left. Retrying the
      // rendered message after its countdown changes would mislead the owner.
      if (step !== 'ended' && now > row.createdAt && trialDaysLeft(end, now) !== trialDaysLeft(end, row.createdAt)) {
        return trialCountdownExpired;
      }
      cycle = 'trial:' + istDate(end);
    } else {
      const inv = await db.billingInvoice.findFirst({ where: { accountId, id: relatedId } });
      if (!inv || inv.status !== 'ISSUED' || inv.paymentReviewId) return 'The invoice no longer requires a payment request.';
      const { recipientFor } = await import('./invoiceEmail.js');
      const recipient = await recipientFor(inv);
      if (!recipient || recipient.email.trim().toLowerCase() !== row.toEmail.trim().toLowerCase()) return 'The billing recipient changed.';
      // A requested copy and the original invoice are billing documents.
      // They still require a current recipient and an open, undisputed bill.
      if (templateKey === 'billing.invoice_issued') return null;
      if (templateKey === 'billing.renewal_invoice') {
        const sub = await db.subscription.findUnique({ where: { accountId } });
        if (!await db.account.count({ where: { id: accountId, suspendedAt: null } })) return 'Account access is paused.';
        return !sub || sub.status !== 'active' || sub.cancelAtPeriodEnd || !sub.currentPeriodEnd || istDate(sub.currentPeriodEnd) !== inv.renewalFor
          ? 'The renewal is no longer current.' : null;
      }
      // Only a confirmed manual reminder can override an automation stop.
      // The first attempt precedes the outbox link. Retries need a matching
      // record, and a failed-payment notice is always automatic.
      const automaticNotice = templateKey === 'billing.payment_failed';
      const record = !automaticNotice && !initialSource ? await db.billingInvoiceSend.findFirst({ where: {
        invoiceId: inv.id, accountId, outboxId: row.id, kind: 'REMINDER', toEmail: row.toEmail,
      }, select: { auto: true, step: true } }) : null;
      const manual = !automaticNotice && (initialSource === 'manual' || record?.auto === false);
      if (!manual && inv.remindersOff) return 'Automatic reminders stopped on this invoice.';
      if (!manual) {
        const { reminders } = await invoicing();
        if (!reminders.on) return 'Automatic reminders are switched off.';
        if (!automaticNotice && (!initialSource || scheduledStep)) {
          // A retry already used its place under the cap. Never replay a
          // superseded step, outdated overdue wording or an unlinked request.
          const { dueStep, stepOffset, inSendingHours } = await import('./invoiceReminders.js');
          const step = scheduledStep ?? record?.step;
          if (!step || !reminders.since || !inv.issueDate || inv.issueDate < new Date(reminders.since)
              || inv.reminderCount + (scheduledStep ? 1 : 0) > reminders.cap || dueStep(inv, reminders, now) !== step
              || (templateKey === 'billing.invoice_overdue' && istDate(row.createdAt) !== istDate(now))
              || (templateKey === 'billing.invoice_reminder' && inv.dueDate && istDate(now) > istDate(inv.dueDate)))
            return 'This reminder is no longer on the current schedule.';
          const history = await db.billingInvoiceSend.findMany({ where: { invoiceId: inv.id, accountId, kind: 'REMINDER', auto: true }, select: { step: true } });
          if (history.some(h => (stepOffset(h.step) ?? Infinity) > stepOffset(step)!)) return 'A later reminder replaced this one.';
          if (!inv.renewalFor && !inSendingHours(now)) scheduledWindow = nextWindow(now, defaults);
        }
      }
      if (!inv.renewalFor && !await db.account.count({ where: { id: accountId, suspendedAt: null } })) return 'Account access is paused.';
      if (inv.renewalFor) cycle = 'renewal:' + inv.renewalFor;
    }
    const stopped = await db.emailOptOut.findUnique({ where: { email_templateKey: { email: row.toEmail.trim().toLowerCase(), templateKey } } });
    if (stopped) return 'The recipient stopped these reminders.';
    return cycle ? reminderGate(accountId, cycle, now) : scheduledWindow;
  });
}
