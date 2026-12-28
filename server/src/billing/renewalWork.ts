import { lockWorkOwner } from '../services/ops/workOwners.js';
import { z } from 'zod';
import type { Subscription } from '../generated/platform/index.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { addDays, istDate } from '../utils/istDate.js';
import { PaymentsError } from './providers.js';
import { dueStep as invoiceStep, stepOffset } from './invoiceReminders.js';
import { defaults, nextWindow, preferences, trialCountdownExpired, trialRecipient, trialTemplate, trialStep, trialSteps } from './reminderPolicy.js';
import { renewalCandidates } from './renewalCandidates.js';
import { cycleFor, renewalPrices } from './renewalPricing.js';
import { invoicing } from './invoicing.js';

export const querySchema = z.object({
  accountId: z.string().trim().min(1).max(64).optional(),
  view: z.enum(['all', 'mine', 'trial', 'offers', 'renewal', 'review', 'declined']).default('all'),
  page: z.coerce.number().int().min(0).max(10000).default(0),
  q: z.string().trim().max(100).default(''),
}).strict();
const recordSchema = z.object({
  action: z.enum(['CLAIM', 'CONTACT', 'DECLINE', 'REOPEN']),
  cycle: z.string().min(1).max(50), version: z.number().int().nonnegative(),
  note: z.string().trim().min(5).max(500).optional(), next: z.iso.date().optional(),
}).strict();

export const updateSchema = z.discriminatedUnion('action', [
  recordSchema,
  recordSchema.pick({ cycle: true, version: true }).extend({
    action: z.literal('TRANSFER'), ownerId: z.string().min(1).max(64), previousOwnerId: z.string().min(1).max(64).nullable(),
  }).strict(),
]);

type Item = Subscription & {
  ownerId: string | null; version: number | null; owner: string | null; contactAt: Date | null;
  nextAt: Date | null; note: string | null; refusedAt: Date | null; attention: boolean;
};

export async function followUps(query: z.infer<typeof querySchema>, actor: string, canAssign = false, now = new Date()) {
  const { view, page, q } = query;
  const size = 25;
  // Page after excluding closed cycles. Period keys follow the same India
  // calendar as renewalFor. Keep a paused or disputed account visible for review.
  const rows = await db.$queryRaw<Item[]>`
    SELECT * FROM (${renewalCandidates(now, query.accountId, q)}) AS current_work
    WHERE (CASE WHEN ${view}='declined' THEN "refusedAt" IS NOT NULL ELSE "refusedAt" IS NULL END)
      AND CASE ${view} WHEN 'mine' THEN "ownerId"=${actor} WHEN 'trial' THEN status='trialing'
        WHEN 'offers' THEN ending WHEN 'renewal' THEN status='active' AND finish<=clock+interval '30 days'
        WHEN 'review' THEN attention ELSE true END
    ORDER BY "workDue", id
    LIMIT ${size + 1} OFFSET ${page * size}
  `;
  const items = rows.slice(0, size);
  const ids = items.map(r => r.accountId);
  const [prices, prefs, callbacks, deliveries] = await Promise.all([
    renewalPrices(items, now),
    db.billingReminderPreference.findMany({ where: { accountId: { in: ids } } }),
    db.demoRequest.findMany({
      where: { accountId: { in: items.filter(r => r.status === 'trialing').map(r => r.accountId) },
        status: 'ACCOUNT_CREATED', followUpAt: { not: null } },
      select: { id: true, accountId: true, followUpAt: true },
    }),
    db.$queryRaw<Array<{accountId: string; status: string; sentAt: Date | null; createdAt: Date; attempts: number; nextAttemptAt: Date | null; templateKey: string; stoppedBecause: string | null}>>`
      SELECT r.* FROM unnest(${ids}::text[]) AS a(id)
      CROSS JOIN LATERAL (
        SELECT "accountId",status,"sentAt","createdAt",attempts,"nextAttemptAt","templateKey",
          CASE WHEN status='SUPPRESSED' AND "relatedType"='TrialReminder' THEN
            CASE "lastError"
              WHEN ${trialCountdownExpired} THEN 'TRIAL_COUNTDOWN'
              WHEN 'This trial reminder is out of date.' THEN 'TRIAL_CHANGED'
              WHEN 'The trial owner changed.' THEN 'TRIAL_OWNER'
              WHEN 'The recipient stopped these reminders.' THEN 'TRIAL_PREFERENCE'
              WHEN 'The account turned off these reminders.' THEN 'TRIAL_PREFERENCE'
              WHEN 'The customer declined this follow-up.' THEN 'TRIAL_PREFERENCE'
            END
          END AS "stoppedBecause" FROM "EmailOutbox"
        WHERE "accountId"=a.id AND "templateKey" IN ('billing.trial_ending','billing.trial_ended','billing.renewal_invoice','billing.invoice_reminder','billing.invoice_overdue','billing.payment_failed')
        ORDER BY "createdAt" DESC LIMIT 5
      ) r`,
  ]);
  return { more: rows.length > size, items: prices.map(({ customer, cycle, name, code, priceChanged, inv }, index) => {
    const r = items[index];
    const callback = callbacks.find(d => d.accountId === r.accountId);
    const pref = prefs.find(p => p.accountId === r.accountId) ?? defaults;
    return {
      accountId: r.accountId, name, code, cycle, version: r.version ?? 0, status: r.status,
      next: r.nextAt && istDate(r.nextAt), owner: r.ownerId ? r.owner || 'Assigned staff' : null,
      ...(canAssign && { ownerId: r.ownerId }), mine: r.ownerId === actor, contactAt: r.contactAt, declined: Boolean(r.refusedAt), note: r.note,
      attention: r.attention, priceChanged, ...customer,
      enabled: !r.refusedAt && !customer.paused && !customer.invoice?.held && customer.invoice?.status !== 'VOID'
        && (customer.trial ? pref.trials : pref.renewals && r.status === 'active' && !inv?.remindersOff), fromHour: pref.fromHour, untilHour: pref.untilHour,
      ...(callback?.followUpAt && { demoRequestId: callback.id, trialContact: {
        declined: Boolean(r.refusedAt), next: r.nextAt && !r.refusedAt ? istDate(r.nextAt) : null, demo: istDate(callback.followUpAt),
      } }),
      delivery: deliveries.filter(d => d.accountId === r.accountId),
    };
  }) };
}

export async function recordFollowUp(accountId: string, actor: string, input: z.infer<typeof updateSchema>, now = new Date()) {
  const { action, cycle, version } = input;
  const { note, next } = input.action === 'TRANSFER' ? {} : input;
  const stale = () => new PaymentsError('The plan or follow-up changed. Refresh before continuing.', 409);
  if (action !== 'CLAIM' && action !== 'TRANSFER' && !note) throw new PaymentsError('Record the reason in at least five characters.', 400);
  if (next && action !== 'CONTACT' && action !== 'REOPEN') throw new PaymentsError('Choose a date only for a requested follow-up.', 400);
  if ((action === 'CONTACT' && !next) || (next && next < istDate(now))) throw new PaymentsError('Choose today or a later date for the next conversation.', 400);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "accountId"=${accountId} FOR UPDATE`;
    const sub = await tx.subscription.findUnique({ where: { accountId } });
    if (!sub || sub.cancelAtPeriodEnd || sub.status === 'cancelled' || cycleFor(sub).cycle !== cycle) throw stale();
    const { trial, date } = cycleFor(sub);
    const invoice = !trial && date ? await tx.billingInvoice.findUnique({ where: { accountId_renewalFor: { accountId, renewalFor: date } } }) : null;
    if (invoice?.status === 'PAID') throw stale();
    const key = { accountId, cycle };
    const row = await tx.renewalFollowUp.findUnique({ where: { accountId_cycle: key } });
    if ((row?.version ?? 0) !== version || Boolean(row?.refusedAt) !== (action === 'REOPEN')) throw stale();
    if (input.action === 'TRANSFER') {
      const { ownerId, previousOwnerId } = input;
      if ((row?.ownerId ?? null) !== previousOwnerId || ownerId === previousOwnerId) throw stale();
      const owner = await lockWorkOwner(tx, 'renewal', ownerId);
      if (!owner) throw new PaymentsError('That colleague is unavailable. Check the team before assigning work.', 409);
      // Assignment must never record contact, change a deadline or restart reminders.
      const saved = await tx.renewalFollowUp.upsert({
        where: { accountId_cycle: key }, create: { ...key, ownerId },
        update: { ownerId, version: { increment: 1 } },
      });
      const nextDate = saved.nextAt && istDate(saved.nextAt);
      await tx.operatorAuditEvent.create({ data: { operatorUserId: actor, targetAccountId: accountId,
        action: 'RENEWAL_TRANSFER', detail: { cycle, version: saved.version, previousOwnerId, ownerId,
          note: 'Assigned to ' + (owner.fullName || 'Staff') + (nextDate ? ' · Next contact ' + nextDate + ' (India)' : ' · No callback scheduled'),
          next: nextDate } } });
      return { ...key, ownerId, version: saved.version, next: nextDate };
    }
    if (!['CLAIM','REOPEN'].includes(action) && row?.ownerId !== actor) throw new PaymentsError('Assign this follow-up to yourself first.', 403);
    if ((action === 'CONTACT' || action === 'REOPEN') && (invoice?.paymentReviewId || sub.status === 'paused' || invoice?.status === 'VOID'
        || await tx.account.count({ where: { id: accountId, suspendedAt: { not: null } } })))
      throw new PaymentsError('Resolve the account or invoice review before following up.', 409);
    const saved = await tx.renewalFollowUp.upsert({
      where: { accountId_cycle: key },
      create: { ...key, ownerId: actor },
      update: { ownerId: actor, version: { increment: 1 }, note: action === 'CLAIM' ? undefined : note,
        contactAt: ['CONTACT','DECLINE'].includes(action) ? now : undefined,
        refusedAt: action === 'DECLINE' ? now : null,
        nextAt: action === 'CLAIM' ? undefined : next ? new Date(next + 'T00:00:00+05:30') : null },
    });
    await tx.operatorAuditEvent.create({ data: { operatorUserId: actor, targetAccountId: accountId,
      action: 'RENEWAL_' + action, detail: { cycle, version: saved.version, note: note || null, next: next || null } } });
    return { version: saved.version };
  });
}

export async function renewalForCustomer(accountId: string, now = new Date()) {
  const [sub, pref, settings] = await Promise.all([db.subscription.findUnique({ where: { accountId } }), preferences(accountId), invoicing()]);
  if (!sub) return { preferences: pref, period: null };
  const [{ customer, cycle, inv }] = await renewalPrices([sub], now);
  const task = await db.renewalFollowUp.findUnique({ where: { accountId_cycle: { accountId, cycle } } });
  const { reminders } = settings;
  const result = { period: customer, preferences: pref, declined: Boolean(task?.refusedAt), dates: [] as string[] };
  if (task?.refusedAt || customer.stopping || customer.paused || customer.invoice?.held) return result;

  // Forecast the first eligible date, using the same step boundaries and
  // history as the schedulers. A late pass can only send the latest step.
  const earliest = (at: Date) => {
    const candidate = at > now ? at : now;
    return nextWindow(candidate, pref) ?? candidate;
  };
  if (customer.trial && sub.trialEndsAt && pref.trials) {
    const recipient = await trialRecipient(accountId);
    if (!recipient) return { ...result, trialNotice: 'UNAVAILABLE' };
    const stopped = await db.emailOptOut.findMany({ where: { email: recipient.email.trim().toLowerCase(),
      templateKey: { in: ['billing.trial_ending', 'billing.trial_ended'] } }, select: { templateKey: true } });
    const end = sub.trialEndsAt;
    const prefix = sub.id + ':' + istDate(end) + ':';
    const sent = await db.emailOutbox.findMany({ where: { accountId, relatedType: 'TrialReminder', relatedId: { startsWith: prefix } },
      select: { relatedId: true } });
    const remaining = Math.min(Infinity, ...sent.map(m => Number(m.relatedId!.slice(prefix.length)) || 0));
    let unavailable = false;
    for (const days of [...trialSteps, 0]) {
      const at = earliest(new Date(+end - days * 86400000));
      const step = trialStep(end, at);
      if (step && (step === 'ended' ? 0 : Number(step)) < remaining) {
        if (stopped.some(row => row.templateKey === trialTemplate(step))) {
          unavailable = true;
          continue;
        }
        return { ...result, dates: [istDate(at)], trialNotice: step === 'ended' ? 'ENDED' : 'ENDING' };
      }
    }
    if (unavailable) return { ...result, trialNotice: 'UNAVAILABLE' };
  } else if (sub.status === 'active' && pref.renewals && reminders.on && reminders.since && inv?.status === 'ISSUED'
      && inv.dueDate && inv.issueDate && inv.issueDate >= new Date(reminders.since) && !inv.remindersOff && inv.reminderCount < reminders.cap) {
    const sent = await db.billingInvoiceSend.findMany({ where: { invoiceId: inv.id, auto: true, kind: 'REMINDER' }, select: { step: true } });
    const latest = Math.max(-Infinity, ...sent.map(row => stepOffset(row.step) ?? Infinity));
    const days = [...reminders.daysBefore.map(n => -n), ...(reminders.onDueDate ? [0] : []), ...reminders.daysAfter];
    for (const offset of days.sort((a, b) => a - b)) {
      const at = earliest(new Date(addDays(istDate(inv.dueDate), offset) + 'T00:00:00+05:30'));
      const step = invoiceStep(inv, reminders, at);
      if (step && stepOffset(step)! > latest) {
        result.dates.push(istDate(at));
        break;
      }
    }
  }
  return result;
}
