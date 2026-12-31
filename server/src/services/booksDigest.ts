import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { booksRules } from './booksAutomations.js';
import { automationsFor, recordRun } from './people/engagement/automations.js';
import { adminUserIds } from './roleGuards.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { addDays } from '../utils/istDate.js';
import { notifyUsersOnce, notifyPermissionOnce } from './notifications.js';
import { exclusive, leaseFor } from './jobLease.js';
import { appLive } from './principalAllowed.js';
import { registerJob } from './jobRegistry.js';
import { todayIst as istToday } from '../utils/istDate.js';

/**
 * What Accounting's own bell used to work out in the browser — invoices past
 * due, and bills and expenses falling due within a week — now worked out on
 * the server once a day and delivered to the bell every app shares, to the
 * people who look after receivables and payables. One unread reminder of each
 * at a time: a person who has not read yesterday's is not given another.
 */
const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CLOSED = ['Draft', 'Cancelled', 'Paid', 'Void'];

export async function booksDigestFor(orgId: string, now = new Date()) {
  const today = istToday(now);
  const week = istToday(new Date(now.getTime() + 7 * 86_400_000));
  const [invoices, bills, expenses] = await Promise.all([
    prisma.invoice.findMany({ where: { orgId, status: { notIn: CLOSED }, dueDate: { not: null, lt: today } }, select: { id: true, total: true, paidAmount: true } }),
    prisma.bill.findMany({ where: { orgId, status: { notIn: CLOSED }, dueDate: { not: null, gte: today, lte: week } }, select: { id: true, total: true } }),
    prisma.expense.findMany({ where: { orgId, status: { notIn: CLOSED }, dueDate: { not: null, gte: today, lte: week } }, select: { id: true, total: true } }),
  ]);
  const overdue = invoices.map((i) => Number(i.total) - Number(i.paidAmount || 0)).filter((d) => d > 0.005);
  /* Bills keep what was paid against them as allocations. */
  const billIds = [...bills, ...expenses].map((b) => b.id);
  const paid = billIds.length ? await prisma.paymentAllocation.groupBy({ by: ['docId'], where: { orgId, docId: { in: billIds } }, _sum: { amount: true } }) : [];
  const paidOf = new Map(paid.map((p: any) => [p.docId, Number(p._sum.amount || 0)]));
  const payable = [...bills, ...expenses].map((b) => Number(b.total) - (paidOf.get(b.id) || 0)).filter((d) => d > 0.005);
  return {
    overdue: { count: overdue.length, amount: overdue.reduce((s, n) => s + n, 0) },
    payable: { count: payable.length, amount: payable.reduce((s, n) => s + n, 0) },
  };
}

async function digestCompany(accountId: string, orgId: string, now: Date) {
  if (await appLive(accountId, orgId, 'accounting')) return 0;
  const settings = await automationsFor(orgId);
  const rule = (key: keyof typeof booksRules) => settings[booksRules[key].id];
  let sent = 0;
  async function record(key: keyof typeof booksRules, count: number) {
    sent += count;
    if (count) await recordRun(accountId, orgId, booksRules[key].id, count, [], now);
  }
  if (rule('overdue').on || rule('payables').on) {
    const d = await booksDigestFor(orgId, now);
    if (rule('overdue').on && d.overdue.count) {
      await record('overdue', await notifyPermissionOnce(accountId, orgId, 'SALES::Invoices::VIEW', {
        kind: 'books.overdue',
        title: `${d.overdue.count} invoice${d.overdue.count === 1 ? '' : 's'} overdue`,
        body: `${money(d.overdue.amount)} past due date`,
        link: { app: 'accounting', screen: 'invoices' },
        dedupeKey: 'books.overdue',
      }));
    }
    if (rule('payables').on && d.payable.count) {
      await record('payables', await notifyPermissionOnce(accountId, orgId, 'PURCHASE::Bills::VIEW', {
        kind: 'books.payables',
        title: `${d.payable.count} payable${d.payable.count === 1 ? '' : 's'} due this week`,
        body: `${money(d.payable.amount)} to schedule`,
        link: { app: 'accounting', screen: 'bills' },
        dedupeKey: 'books.payables',
      }));
    }
  }

  // These two checks span all branches. Only company-wide administrators
  // receive them. Neither check approves, posts or sends a customer document.
  if (!rule('drafts').on && !rule('approvals').on) return sent;
  const admins = [...await adminUserIds(platformPrisma, accountId, orgId)];
  if (!admins.length) return sent;
  const drafts = rule('drafts');
  if (drafts.on && drafts.n) {
    const count = await prisma.invoice.count({ where: {
      accountId, orgId, status: { equals: 'Draft', mode: 'insensitive' },
      date: { gte: '0001-01-01', lte: addDays(istToday(now), -drafts.n) },
    } });
    if (count) await record('drafts', await notifyUsersOnce(accountId, orgId, admins, {
      kind: 'books.drafts', title: `${count} draft invoice${count === 1 ? '' : 's'} awaiting review`,
      body: 'Review the drafts before issuing them.', link: { app: 'accounting', screen: 'invoices' },
      dedupeKey: 'books.drafts',
    }));
  }
  const approvals = rule('approvals');
  if (approvals.on && approvals.n) {
    const count = await prisma.approvalRequest.count({ where: {
      accountId, orgId, status: 'PENDING', createdAt: { lte: new Date(now.getTime() - approvals.n * 86_400_000) },
    } });
    if (count) await record('approvals', await notifyUsersOnce(accountId, orgId, admins, {
      kind: 'books.approvals', title: `${count} Books approval${count === 1 ? '' : 's'} waiting`,
      body: 'Check who needs to review the pending requests.', link: { app: 'accounting', screen: 'approvals' },
      dedupeKey: 'books.approvals',
    }));
  }
  return sent;
}

export async function runBooksDigest(now = new Date()) {
  const orgs = await outsideTenant('Books reminders: list companies', () =>
    platformPrisma.org.findMany({ select: { id: true, accountId: true } }));
  let sent = 0;
  for (const o of orgs) {
    try {
      sent += await runInTenant(o.id, () => digestCompany(o.accountId, o.id, now));
    } catch (e) {
      console.error(`[books-digest] ${o.id}:`, e instanceof Error ? e.message : e);
    }
  }
  return sent;
}

/** Each morning (and a few minutes after start). */
export function startBooksDigest({ intervalMs = 24 * 3_600_000, startupDelayMs = 300_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () => exclusive('books.digest', leaseFor(intervalMs), () => runBooksDigest(), { idempotent: true }).catch((e) => console.error('[books-digest] failed:', e instanceof Error ? e.message : e));
  registerJob('startBooksDigest', tick, intervalMs, 'books.digest');
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}
