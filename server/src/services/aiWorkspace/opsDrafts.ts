import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { recipientFor } from '../../billing/invoiceEmail.js';
import { reminderGate } from '../../billing/reminderPolicy.js';
import { istDate } from '../../utils/istDate.js';
import { switchState } from '../platformSwitches.js';
import { DraftError, todayIST } from './support.js';
import { founderBrief, overdue, salesDue } from './brief.js';
import { localModel, suggest } from './localModel.js';

const MAX_PER_DAY = 30;
const created = 'OPS_ASSISTANT_PREVIEW';
const kind = z.enum(['sales', 'finance']);
export const draftRequest = z.object({
  kind, id: z.string().min(1).max(100), updatedAt: z.string().datetime(),
}).strict();
export const reviewRequest = z.object({
  decision: z.enum(['COPY', 'DISCARD']), text: z.string().min(1).max(1000),
}).strict();
type Input = z.infer<typeof draftRequest>;
const saved = draftRequest.extend({ digest: z.string(), revision: z.string() });
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const changed = () => new DraftError(409, 'The record or settings changed. Refresh the workspace and check the source.');
const count = (operatorUserId: string) => ({ operatorUserId, action: created, at: { gte: todayIST() } });

export async function requireEnabled() {
  const setting = await switchState('opsCopilots');
  if (!setting.open || !setting.updatedAt) throw new DraftError(403, 'Internal Ops assistants are off.');
  return setting.updatedAt.toISOString();
}

export async function dashboard(operator: string, role: string) {
  const revision = await requireEnabled();
  const now = new Date();
  const owner = role === 'SUPER_ADMIN';
  const [brief, sales, finance, used, prices] = await Promise.all([
    owner ? founderBrief(now) : null,
    owner || role === 'SALES' ? db.demoRequest.findMany({
      where: salesDue(now), orderBy: [{ followUpAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 8,
      select: { id: true, company: true, status: true, updatedAt: true, createdAt: true, followUpAt: true },
    }) : null,
    owner || role === 'BILLING' ? db.billingInvoice.findMany({
      where: { ...overdue(now), remindersOff: false, OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lt: todayIST(+now) } }] },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 8,
      select: { id: true, number: true, total: true, dueDate: true, updatedAt: true },
    }) : null,
    db.operatorAuditEvent.count({ where: count(operator) }),
    owner || role === 'SALES' ? db.priceBook.findFirst({ where: { status: 'PUBLISHED' }, select: { version: true } }) : null,
  ]);
  if (await requireEnabled() !== revision) throw changed();
  return { brief, sales, finance, used, limit: MAX_PER_DAY, prices: prices?.version ?? null, modelConfigured: Boolean(localModel()) };
}

// These are CLOR's internal leads and subscription invoices. Never read a
// tenant's accounting or payroll records. Recheck the source on final review.
async function source(input: Input, now: Date) {
  const where = { id: input.id, updatedAt: new Date(input.updatedAt) };
  if (input.kind === 'sales') {
    const lead = await db.demoRequest.findFirst({ where: { ...where, ...salesDue(now) }, select: { status: true } });
    if (!lead) throw changed();
    return { accountId: null, afterDemo: lead.status === 'DEMO_DONE', invoice: null };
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
  return { accountId: inv.accountId, afterDemo: false, invoice: inv };
}

// A slow model response must never validate an old enquiry, invoice or switch.
// Lock only for the final version check and the audit write, never for inference.
async function lockVersion(tx: PlatformDb, input: Input, revision: string) {
  // Compare Prisma timestamps as UTC instants, independent of the connection time zone.
  type Revision = { updatedAt: Date };
  const [enabled] = await tx.$queryRaw<Revision[]>`SELECT "updatedAt" FROM "PlatformSetting"
    WHERE "key" = 'switch.opsCopilots' AND "value"->'open' = 'true'::jsonb FOR SHARE`;
  if (!enabled || +enabled.updatedAt !== Date.parse(revision)) throw changed();
  const [row] = input.kind === 'sales'
    ? await tx.$queryRaw<Revision[]>`SELECT "updatedAt" FROM "DemoRequest" WHERE id = ${input.id} FOR SHARE`
    : await tx.$queryRaw<Revision[]>`SELECT "updatedAt" FROM "BillingInvoice" WHERE id = ${input.id} FOR SHARE`;
  if (!row || +row.updatedAt !== Date.parse(input.updatedAt)) throw changed();
}

export async function preview(operator: string, input: Input) {
  const revision = await requireEnabled();
  const item = await source(input, new Date());
  const question = await suggest(item.invoice ? 'payment' : item.afterDemo ? 'follow' : 'intro');
  const inv = item.invoice;
  const amount = inv && (inv.total / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
  const line = inv ? 'Our records show invoice ' + inv.number + ' for ' + amount + ', due on ' + istDate(inv.dueDate!) + ', as unpaid.'
    : item.afterDemo ? 'Thank you for taking the time to explore CLOR.' : 'Thank you for your interest in CLOR.';
  const text = ['Hello,', line + ' ' + question.text + (inv ? ' If you have already paid, please disregard this reminder.' : ''), 'CLOR team'].join('\n\n');
  // Keep the exact preview bound to this operator without persisting its text.
  const audit = await db.$transaction(async tx => {
    await lockVersion(tx, input, revision);
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${operator} FOR UPDATE`;
    if (await tx.operatorAuditEvent.count({ where: count(operator) }) >= MAX_PER_DAY)
      throw new DraftError(429, 'Your daily preview limit resets at midnight IST.');
    return tx.operatorAuditEvent.create({ data: {
      operatorUserId: operator, action: created, targetAccountId: item.accountId,
      detail: { ...input, digest: digest(text), revision },
    } });
  });
  return { id: audit.id, text, source: question.source };
}

export async function review(operator: string, role: string, id: string, input: z.infer<typeof reviewRequest>) {
  const row = await db.operatorAuditEvent.findFirst({ where: { id, action: created, operatorUserId: operator } });
  const meta = saved.safeParse(row?.detail);
  if (!row || !meta.success || digest(input.text) !== meta.data.digest) throw changed();
  const data = meta.data;
  if (role !== 'SUPER_ADMIN' && role !== (data.kind === 'sales' ? 'SALES' : 'BILLING')) throw new DraftError(403, 'Staff access changed.');
  if (input.decision === 'COPY') {
    if (Date.now() - +row.at >= 15 * 60_000 || data.revision !== await requireEnabled()) throw changed();
    await source(data, new Date());
  }
  // Concurrent decisions share a single unique audit ID, even across API instances.
  const result = await db.$transaction(async tx => {
    if (input.decision === 'COPY') await lockVersion(tx, data, data.revision);
    return tx.operatorAuditEvent.createMany({ skipDuplicates: true, data: [{
      id: 'ai-review-' + id, operatorUserId: operator, targetAccountId: row.targetAccountId,
      action: input.decision === 'COPY' ? 'OPS_ASSISTANT_COPY_APPROVED' : 'OPS_ASSISTANT_DISCARDED',
      detail: { previewId: id, kind: data.kind },
    }] });
  });
  if (!result.count) throw new DraftError(409, 'This draft was already reviewed.');
  return { decision: input.decision };
}
