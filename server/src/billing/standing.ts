import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { istDate } from '../utils/istDate.js';

/**
 * The time a customer has between the end of a paid period and read-only.
 *
 * A renewal invoice is issued a few days before the period ends and is due
 * after it, so an account used to go read-only before its invoice was even
 * due. While the invoice for the next period is issued and unpaid, the account
 * keeps working until GRACE_DAYS after the invoice's due date. While Finance
 * is checking a payment for it, the account keeps working: the customer has
 * paid as far as they know.
 *
 * Worked out from the invoice each time, never stored, so paying, cancelling
 * the invoice or moving its due date takes effect at once. No invoice, no
 * grace: a plan set to stop, or a grant that ran out, ends on its day.
 */
export const GRACE_DAYS = 7;
const DAY = 86_400_000;

type Sub = { accountId: string; status: string; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean };
export type Grace = { invoiceId: string; number: string | null; dueDate: Date; until: Date; checking: boolean };

const ranOut = (s: Sub, now: Date): s is Sub & { currentPeriodEnd: Date } =>
  s.status === 'active' && !s.cancelAtPeriodEnd && Boolean(s.currentPeriodEnd && s.currentPeriodEnd <= now);

/** The accounts, of these, that keep working on an unpaid renewal, and until when. */
export async function graceFor(subs: Sub[], now = new Date(), db: PlatformDb = platformPrisma): Promise<Map<string, Grace>> {
  const out = new Map<string, Grace>();
  const nextStart = new Map(subs.filter((s) => ranOut(s, now)).map((s) => [s.accountId, istDate(s.currentPeriodEnd!)]));
  if (!nextStart.size) return out;
  const invoices = await db.billingInvoice.findMany({
    where: { accountId: { in: [...nextStart.keys()] }, status: 'ISSUED', source: { not: 'ADDON' }, dueDate: { not: null } },
    orderBy: { dueDate: 'asc' },
    select: { id: true, accountId: true, number: true, dueDate: true, renewalFor: true, periodStart: true, paymentReviewId: true },
  });
  for (const i of invoices) {
    const start = nextStart.get(i.accountId);
    if (i.renewalFor !== start && i.periodStart !== start) continue;
    const until = new Date(i.dueDate!.getTime() + GRACE_DAYS * DAY);
    const checking = Boolean(i.paymentReviewId);
    if (checking || until > now) out.set(i.accountId, { invoiceId: i.id, number: i.number, dueDate: i.dueDate!, until, checking });
  }
  return out;
}

/** Days before a trial ends that the strip under the top bar starts to count them. */
export const TRIAL_NOTICE_DAYS = 14;
/** `late`: the due date has passed, so the strip is drawn as a warning. */
export type Notice = { kind: 'trial' | 'unpaid'; late: boolean; text: string; invoiceId: string | null };
const words = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** What to tell the people who look after the plan while everything still works, or null. */
export function standingNotice(sub: { status: string; trialEndsAt: Date | null } | null | undefined, grace: Grace | null | undefined, now = new Date()): Notice | null {
  if (grace && !grace.checking) {
    const invoice = grace.number ? `Invoice ${grace.number}` : 'Your invoice';
    return { kind: 'unpaid', late: grace.dueDate < now, invoiceId: grace.invoiceId, text: `${invoice} ${grace.dueDate < now ? 'was due on' : 'is due by'} ${words(grace.dueDate)}. If it is not paid, CLOR becomes read-only on ${words(grace.until)}.` };
  }
  if (sub?.status !== 'trialing' || !sub.trialEndsAt || sub.trialEndsAt <= now) return null;
  const days = Math.ceil((sub.trialEndsAt.getTime() - now.getTime()) / DAY);
  if (days > TRIAL_NOTICE_DAYS) return null;
  return { kind: 'trial', late: false, invoiceId: null, text: `Your free trial ends on ${words(sub.trialEndsAt)}, ${days === 1 ? 'within a day' : `in ${days} days`}. Choose a plan to keep working after that.` };
}
