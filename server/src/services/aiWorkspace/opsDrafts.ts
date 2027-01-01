import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { changed, source, readTeam, candidates, ownerExceptions, preparedQuestion } from './team.js';
import { istDate } from '../../utils/istDate.js';
import { switchState } from '../platformSwitches.js';
import { DraftError, todayIST } from './support.js';
import { founderBrief } from './brief.js';
import { weeklyMarketingPlan } from './marketingPlan.js';
import { liveChecks } from './enquiryChecks.js';
import { orderedSales } from './salesRouting.js';
import { deviceGuide, centralEnabled, localModel, suggest, validWording, wordingSource } from './localModel.js';

const MAX_PER_DAY = 30;
const created = 'OPS_ASSISTANT_PREVIEW';
const kind = z.enum(['sales', 'finance']);
export const draftRequest = z.object({
  kind, id: z.string().min(1).max(100), updatedAt: z.string().datetime(),
}).strict();
export const previewRequest = draftRequest.extend({ deviceQuestion: z.string().max(147).optional() });
export const reviewRequest = z.object({
  decision: z.enum(['COPY', 'DISCARD']), text: z.string().min(1).max(1000),
}).strict();
type Input = z.infer<typeof draftRequest>;
const saved = draftRequest.extend({
  digest: z.string(), revision: z.string(), task: z.string().optional(), source: z.string().optional(),
});
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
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
  const saved = owner ? readTeam(now, revision) : Promise.resolve(null);
  const [brief, queues, run, urgent, used, prices, checks] = await Promise.all([
    owner ? founderBrief(now, operator) : null,
    candidates(now, role),
    saved,
    owner ? saved.then(plan => ownerExceptions(now, plan)) : null,
    db.operatorAuditEvent.count({ where: count(operator) }),
    owner || role === 'SALES' ? db.priceBook.findFirst({ where: { status: 'PUBLISHED' }, select: { version: true } }) : null,
    owner ? saved.then(liveChecks) : null,
  ]);
  const sorted = queues.sales && run?.salesRanking ? await orderedSales(queues.sales, run.work, run.salesRanking) : undefined;
  if (await requireEnabled() !== revision) throw changed();
  const { sales, finance, reviewed } = queues;
  const team = owner ? { followUpsDue: brief?.work.due, ...(sorted && { salesRanked: true }), lastRun: run?.at ?? null, urgent, reviewed,
    // A fresh scheduled Sales check is required, including when there are zero leads.
    ...(checks?.sales != null && { marketing: weeklyMarketingPlan(now) }),
    ...(checks && { attention: { sales: checks.sales, support: checks.support } }),
    work: run?.work.map(({ id, kind, updatedAt, held }) => ({ id, kind, updatedAt, held })) ?? [] } : null;
  return { brief, sales: sorted ?? sales, finance, team, used, limit: MAX_PER_DAY, prices: prices?.version ?? null, centralEnabled: centralEnabled(), modelConfigured: centralEnabled() || Boolean(localModel()), wordingSource: wordingSource() };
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

// Check the same role, step-up, switch, opt-outs and version for both calls.
// The device only sees a generic writing brief, never the underlying record.
export async function draftGuide(input: Input) {
  const revision = await requireEnabled();
  const { task } = await source(input, new Date());
  if (await requireEnabled() !== revision) throw changed();
  return { guide: deviceGuide(task) };
}

export async function preview(operator: string, input: Input, deviceQuestion?: string) {
  const revision = await requireEnabled();
  const item = await source(input, new Date());
  const { task } = item;
  // Treat browser output as untrusted, even if the device claims to have run a model.
  const question = deviceQuestion && deviceGuide(task) && validWording(task, deviceQuestion)
    ? { text: deviceQuestion, source: 'on-device' }
    : await preparedQuestion(input, revision, task) ?? await suggest(task);
  const inv = item.invoice;
  const amount = inv && (inv.total / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
  const invoiceLabel = inv?.renewalFor ? 'renewal invoice ' : 'invoice ';
  const line = inv ? 'Our records show ' + invoiceLabel + inv.number + ' for ' + amount + ', due on ' + istDate(inv.dueDate!) + ', as unpaid.'
    : item.opening;
  const text = ['Hello,', line + ' ' + question.text + (inv ? ' If you have already paid, please disregard this reminder.' : ''), 'CLOR team'].join('\n\n');
  // Keep the exact preview bound to this operator without persisting its text.
  const audit = await db.$transaction(async tx => {
    await lockVersion(tx, input, revision);
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${operator} FOR UPDATE`;
    if (await tx.operatorAuditEvent.count({ where: count(operator) }) >= MAX_PER_DAY)
      throw new DraftError(429, 'Your daily preview limit resets at midnight IST.');
    return tx.operatorAuditEvent.create({ data: {
      // Use the same UTC clock as review expiry and the IST reporting windows.
      at: new Date(), operatorUserId: operator, action: created, targetAccountId: item.accountId,
      detail: { ...input, digest: digest(text), revision, task, source: question.source },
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
    const age = Date.now() - +row.at;
    if (age < 0 || age >= 15 * 60_000 || data.revision !== await requireEnabled()) throw changed();
    await source(data, new Date());
  }
  // Concurrent decisions share a single unique audit ID, even across API instances.
  const result = await db.$transaction(async tx => {
    if (input.decision === 'COPY') await lockVersion(tx, data, data.revision);
    return tx.operatorAuditEvent.createMany({ skipDuplicates: true, data: [{
      id: 'ai-review-' + id, at: new Date(), operatorUserId: operator, targetAccountId: row.targetAccountId,
      action: input.decision === 'COPY' ? 'OPS_ASSISTANT_COPY_APPROVED' : 'OPS_ASSISTANT_DISCARDED',
      detail: { previewId: id, kind: data.kind },
    }] });
  });
  if (!result.count) throw new DraftError(409, 'This draft was already reviewed.');
  return { decision: input.decision };
}
