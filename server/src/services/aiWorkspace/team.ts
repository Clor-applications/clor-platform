import { prepareMarketing } from './marketingResearch.js';
import { prepareTriage, reviewTriage, triagePlan } from './triage.js';
import { ranking, rankSales } from './salesRouting.js';
import { checkEnquiries, enquiryChecks } from './enquiryChecks.js';
import { runAgents } from './agents.js';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { recipientFor } from '../../billing/invoiceEmail.js';
import { reminderGate } from '../../billing/reminderPolicy.js';
import { switchState } from '../platformSwitches.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { DraftError, todayIST } from './support.js';
import { overdue, salesDue } from './brief.js';
import { salesContext, salesGuidance } from './replyContext.js';
import { currentWording, questionTasks, suggest } from './localModel.js';

type Input = { id: string; kind: 'sales' | 'finance'; updatedAt: string };
export const changed = () => new DraftError(409, 'The record or settings changed. Refresh the workspace and check the source.');

// These are CLOR's internal leads and subscription invoices. Never read a
// tenant's accounting or payroll records. Recheck the source on final review.
export async function source(input: Input, now: Date) {
  const where = { id: input.id, updatedAt: new Date(input.updatedAt) };
  if (input.kind === 'sales') {
    const lead = await db.demoRequest.findFirst({ where: { ...where, ...salesDue(now) }, select: { status: true, apps: true, users: true, message: true, note: true, sourceDetail: true } });
    if (!lead) throw changed();
    const context = salesContext(lead);
    if (!context) throw new DraftError(409, 'Check the contact preference before following up.');
    return { ...context, accountId: null, invoice: null };
  }
  const inv = await db.billingInvoice.findFirst({
    where: { ...where, ...overdue(now), remindersOff: false },
    select: { number: true, accountId: true, buyer: true, total: true, dueDate: true, lastRemindedAt: true, renewalFor: true },
  });
  if (!inv || !inv.number || !/^[A-Za-z0-9/._-]{1,80}$/.test(inv.number) ||
      (inv.lastRemindedAt && inv.lastRemindedAt >= todayIST(+now))) throw changed();
  const recipient = await recipientFor(inv);
  if (!recipient || !await db.account.count({ where: { id: inv.accountId, suspendedAt: null } })) throw changed();
  if (await db.emailOptOut.count({ where: { email: recipient.email.trim().toLowerCase(),
    templateKey: { in: ['billing.invoice_reminder', 'billing.invoice_overdue'] } } })) {
    throw new DraftError(409, 'Payment reminders are turned off for this recipient.');
  }
  if (inv.renewalFor) {
    const gate = await reminderGate(inv.accountId, 'renewal:' + inv.renewalFor, now);
    if (gate) throw new DraftError(409, typeof gate === 'string' ? gate : 'Try again during the customer’s reminder hours.');
  }
  return { accountId: inv.accountId, task: inv.lastRemindedAt ? 'reminder' as const : 'payment' as const, invoice: inv };
}

const interval = 15 * 60_000;
const key = 'ops.ai.team';
const question = z.object({
  task: z.enum(questionTasks),
  text: z.string().max(150), source: z.enum(['template', 'local-model', 'reviewed-model', 'server-model']),
});
const workItem = z.object({
  kind: z.enum(['sales', 'finance']), id: z.string(), updatedAt: z.string().datetime(),
  held: z.boolean(), question: question.optional(),
});
const plan = z.object({
  checks: enquiryChecks.optional(), salesRanking: ranking.optional(), triage: triagePlan.optional(),
  revision: z.string().datetime(), at: z.string().datetime(), work: z.array(workItem).max(16),
  urgent: z.object({ incidents: z.number(), support: z.number(), payments: z.number() }),
});

export async function readTeam(now: Date, revision: string) {
  const row = await db.platformSetting.findUnique({ where: { key } });
  const result = plan.safeParse(row?.value);
  if (!result.success || result.data.revision !== revision) return null;
  const at = Date.parse(result.data.at);
  if (at < +todayIST(+now) || at > +now || +now - at > 2 * interval) return null;
  return result.data;
}

// Only reuse generic wording for the exact record version checked by the worker.
// The live source, opt-outs, payment state and owner approval are still checked.
export async function preparedQuestion(input: Input, revision: string, task: z.infer<typeof question>['task']) {
  const run = await readTeam(new Date(), revision);
  const match = run?.work.find(r => !r.held && r.kind === input.kind && r.id === input.id && r.updatedAt === input.updatedAt);
  const q = match?.question;
  if (q?.task !== task || !currentWording(task, q)) return null;
  return { source: q.source, text: q.text };
}

// Do not present a second copy of the same work after a human decision.
// A changed enquiry or bill is new work, even on the same Indian calendar day.
export async function decisions(now: Date) {
  return db.$queryRaw<Input[]>`
    SELECT DISTINCT p.detail->>'kind' AS kind, p.detail->>'id' AS id, p.detail->>'updatedAt' AS "updatedAt"
    FROM "OperatorAuditEvent" r JOIN "OperatorAuditEvent" p ON p.id = r.detail->>'previewId'
      AND p."operatorUserId" = r."operatorUserId" AND p.action = 'OPS_ASSISTANT_PREVIEW'
    WHERE r.action IN ('OPS_ASSISTANT_COPY_APPROVED', 'OPS_ASSISTANT_DISCARDED')
      AND r.at BETWEEN (${todayIST(+now)}::timestamptz AT TIME ZONE 'UTC') AND (${now}::timestamptz AT TIME ZONE 'UTC') AND p.detail->>'kind' IN ('sales','finance')`;
}

export async function candidates(now: Date, role: string) {
  const owner = role === 'SUPER_ADMIN';
  const reviewed = owner ? await decisions(now) : [];
  const omit = (kind: Input['kind']) => reviewed.filter(r => r.kind === kind)
    .map(r => ({ id: r.id, updatedAt: new Date(r.updatedAt) }));
  const [sales, finance] = await Promise.all([
    owner || role === 'SALES' ? db.demoRequest.findMany({
      where: { ...salesDue(now), NOT: omit('sales') },
      orderBy: [{ followUpAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 8,
      select: { id: true, company: true, status: true, updatedAt: true, createdAt: true, followUpAt: true,
        apps: true, users: true, message: true, note: true, sourceDetail: true },
    }) : null,
    owner || role === 'BILLING' ? db.billingInvoice.findMany({
      where: { ...overdue(now), remindersOff: false, NOT: omit('finance'),
        OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lt: todayIST(+now) } }] },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 8,
      select: { id: true, number: true, total: true, dueDate: true, updatedAt: true },
    }) : null,
  ]);
  return { sales: sales?.map(row => ({
    id: row.id, company: row.company, status: row.status, updatedAt: row.updatedAt,
    createdAt: row.createdAt, followUpAt: row.followUpAt, ...salesGuidance(row),
  })) ?? null, finance, reviewed: reviewed.length };
}

async function exceptions(now: Date) {
  const [incidents, support, payments] = await Promise.all([
    db.opsAlert.findMany({ where: { severity: 'critical', resolvedAt: null },
      orderBy: [{ firstSeenAt: 'asc' }, { id: 'asc' }], take: 3,
      select: { id: true, title: true, firstSeenAt: true, acknowledgedAt: true } }),
    db.supportTicket.findMany({ where: { priority: 'URGENT', status: 'OPEN' },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: 3,
      select: { id: true, number: true, updatedAt: true, assignedOperatorId: true, followUpAt: true,
        lastCustomerAt: true, lastStaffAt: true } }),
    db.billingInvoice.findMany({ where: { status: 'ISSUED', paymentReviewId: { not: null } },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: 3,
      select: { id: true, number: true, updatedAt: true, dueDate: true } }),
  ]);
  const today = todayIST(+now);
  return {
    incidents: incidents.map(({ acknowledgedAt, ...record }) => ({
      record, id: record.id, version: acknowledgedAt ?? record.firstSeenAt, signal: acknowledgedAt ? 'seen' : 'unacknowledged',
    })),
    support: support.map(({ assignedOperatorId, followUpAt, lastCustomerAt, lastStaffAt, ...record }) => ({
      record, id: record.id, version: record.updatedAt,
      signal: followUpAt && followUpAt <= now ? 'follow_up' : !assignedOperatorId ? 'unassigned' :
        !lastStaffAt || (lastCustomerAt && lastCustomerAt > lastStaffAt) ? 'reply' : 'assigned',
    })),
    payments: payments.map(({ dueDate, ...record }) => ({
      record, id: record.id, version: record.updatedAt, signal: dueDate && dueDate < today ? 'past_due' : 'pending',
    })),
  };
}

export async function ownerExceptions(now: Date, saved: Awaited<ReturnType<typeof readTeam>>) {
  const inbox = await exceptions(now);
  const orders = await reviewTriage(inbox, saved?.triage);
  function view<T>(items: { record: T; signal: string }[], order?: number[]) {
    return order ? order.map(i => ({ ...items[i].record, signal: items[i].signal })) : items.map(i => i.record);
  }
  return {
    incidents: view(inbox.incidents, orders?.incidents),
    support: view(inbox.support, orders?.support),
    payments: view(inbox.payments, orders?.payments),
  };
}

export async function prepareTeam(now = new Date()) {
  return outsideTenant('ops: prepare the internal work queue without contacting customers', async () => {
    const setting = await switchState('opsCopilots');
    if (!setting.open || !setting.updatedAt) {
      await db.platformSetting.deleteMany({ where: { key } });
      return;
    }
    const revision = setting.updatedAt.toISOString();
    const [queues, urgent] = await Promise.all([candidates(now, 'SUPER_ADMIN'), exceptions(now)]);
    const work: z.infer<typeof workItem>[] = [];
    // Bound the number of concurrent lookups and model calls on a shared server.
    for (const kind of ['sales', 'finance'] as const) {
      for (const row of queues[kind] ?? []) {
        const input = { kind, id: row.id, updatedAt: row.updatedAt.toISOString() };
        try {
          const item = await source(input, now);
          const { task } = item;
          work.push({ ...input, held: false, question: { task, ...await suggest(task) } });
        } catch (err) {
          if (!(err instanceof DraftError && err.status === 409)) throw err;
          work.push({ ...input, held: true });
        }
      }
    }
    // Never persist the source text, invoice values, names or addresses.
    const [salesRanking, triage, checks] = await Promise.all([
      rankSales(queues.sales ?? [], work, now), prepareTriage(urgent), checkEnquiries(now),
    ]);
    const value = { at: now.toISOString(), revision, work, ...(checks && { checks }), ...(salesRanking && { salesRanking }), ...(triage && { triage }), urgent: {
      incidents: urgent.incidents.length, support: urgent.support.length, payments: urgent.payments.length,
    } };
    const latest = await switchState('opsCopilots');
    if (!latest.open || latest.updatedAt?.toISOString() !== revision) return;
    await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await runAgents();
    if (checks?.sales != null) {
      await prepareMarketing(now, revision, checks.roster).catch(() => console.error('[ops.ai] Campaign suggestion unavailable'));
    }
  });
}

export function startTeam() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const tick = () => exclusive('ops.ai.team', leaseFor(interval), () => prepareTeam(), { idempotent: true })
    .catch(() => console.error('[ops.ai] Team preparation failed'));
  registerJob('ops.ai.team', tick, interval);
  setInterval(tick, interval).unref();
}
