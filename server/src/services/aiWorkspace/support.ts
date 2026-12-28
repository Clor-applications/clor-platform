import { platformPrisma, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { istDate } from '../../utils/istDate.js';
import { emitEvent } from '../events/bus.js';
import { supportOpening } from './replyContext.js';
import { matchSupportReply } from './matchSupportReply.js';

export const agentKey = 'support-reply';
export const defaultLimit = 20;
export const todayIST = (now = Date.now()) => new Date(istDate(new Date(now)) + 'T00:00:00+05:30');

// Staff audit events also power the Ops counters. No cross-tenant access
// to agent definitions, runs or ticket content is needed to count activity.
const actions = { created: 'SUPPORT_DRAFT_CREATED', used: 'SUPPORT_DRAFT_USED', discarded: 'SUPPORT_DRAFT_DISCARDED' };
export async function activityToday() {
  const rows = await outsideTenant('ops: count support draft decisions today', () =>
    platformPrisma.operatorAuditEvent.groupBy({
      by: ['action'], where: { action: { in: Object.values(actions) }, at: { gte: todayIST() } }, _count: true,
    }));
  const count = (action: string) => rows.find(r => r.action === action)?._count ?? 0;
  return { created: count(actions.created), used: count(actions.used), discarded: count(actions.discarded) };
}

export class DraftError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Company = { accountId: string; orgId: string };
type Review = { runId: string; decision: 'USED' | 'DISCARDED' | 'CHECK'; preview: string };

export async function draftAvailable(company: Company) {
  return runInTenant(company.orgId, async () => Boolean(await platformPrisma.agentDefinition.findFirst({
    where: { ...company, key: agentKey, enabled: true }, select: { id: true },
  })));
}

// Serialize requests for one company before counting. A pause or opt-out also
// takes effect before the next request, including a request to use a preview.
async function lockSettings(tx: PlatformDb, company: Company) {
  const [global] = await tx.$queryRaw<{ updatedAt: Date }[]>`
    SELECT "updatedAt" FROM "PlatformSetting"
    WHERE "key" = 'switch.aiWorkspace' AND "value"->'open' = 'true'::jsonb FOR SHARE`;
  if (!global) throw new DraftError(403, 'AI Workspace is off in Ops.');
  const [agent] = await tx.$queryRaw<{ id: string; dailyLimit: number; ticketDailyLimit: number | null; updatedAt: Date }[]>`
    SELECT id, "dailyLimit", "ticketDailyLimit", "updatedAt" FROM "AgentDefinition"
    WHERE "orgId" = ${company.orgId} AND "accountId" = ${company.accountId}
      AND "key" = ${agentKey} AND enabled FOR UPDATE`;
  if (!agent) throw new DraftError(403, 'This company has not enabled support drafts.');
  return { ...agent, validFrom: new Date(Math.max(+global.updatedAt, +agent.updatedAt)) };
}

export async function supportDraft(ticketId: string, operator: string, reviewedAt: string, review?: Review) {
  // The staff route resolves the company from the ticket. No caller-provided
  // account, prompt, attachment, private note or staff message is an input.
  const ticket = await outsideTenant('ops: resolve company for a support ticket', () =>
    platformPrisma.supportTicket.findUnique({ where: { id: ticketId }, select: { orgId: true, accountId: true } }));
  if (!ticket) throw new DraftError(404, 'No such ticket.');
  if (!ticket.orgId) throw new DraftError(409, 'Drafts require a company ticket.');
  const company = { orgId: ticket.orgId, accountId: ticket.accountId };
  return runInTenant(company.orgId, () => platformPrisma.$transaction(async tx => {
    const agent = await lockSettings(tx, company);
    const [current] = await tx.$queryRaw<{ updatedAt: Date; number: number; app: string | null }[]>`
      SELECT "updatedAt", number, app FROM "SupportTicket" WHERE id = ${ticketId}
        AND "orgId" = ${company.orgId} AND "accountId" = ${company.accountId} AND status = 'OPEN' FOR SHARE`;
    if (!current || +current.updatedAt !== Date.parse(reviewedAt)) throw new DraftError(409, 'Reload and review the latest ticket.');
    const last = await tx.supportMessage.findFirst({
      where: { ticketId, internal: false }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, body: true, fromStaff: true },
    });
    if (!last || last.fromStaff) throw new DraftError(409, 'Wait for a customer message.');
    const { key, text: question } = matchSupportReply(last.body);
    const text = supportOpening(current.number, current.app) + '\n\n' + question;
    const now = new Date();
    const source = { ...company, agentId: agent.id, subjectId: ticketId, subjectUpdatedAt: current.updatedAt,
      sourceMessageId: last.id, createdByUserId: operator, templateKey: key };
    // A lost decision can be checked only for this operator, the same ticket version,
    // the same template and the original lifetime. Never create or decide a run on CHECK.
    const checking = review?.decision === 'CHECK';
    const run = await tx.agentRun.findFirst({
      where: { ...source, ...(review && { id: review.runId }), startedAt: { gte: agent.validFrom },
        approval: { ...(!checking && { status: 'PENDING' }), expiresAt: { gt: now } } },
      select: { id: true, approval: { select: { expiresAt: true, status: true, decidedByUserId: true } } },
    });
    const audit = (action: string, runId: string) => tx.operatorAuditEvent.create({ data: {
      at: now, operatorUserId: operator, action, targetAccountId: company.accountId, detail: { ticketId, runId },
    } });
    if (review) {
      if (!run?.approval || review.preview !== text) throw new DraftError(409, 'This draft changed or expired. Check the latest ticket.');
      if (review.decision === 'CHECK') {
        const { status, decidedByUserId } = run.approval;
        if (status === 'PENDING') return { decision: status };
        if (decidedByUserId !== operator || (status !== 'USED' && status !== 'DISCARDED')) {
          throw new DraftError(409, 'Check the latest ticket before preparing another reply.');
        }
        return { decision: status, ...(status === 'USED' && { text }) };
      }
      const result = await tx.agentActionApproval.updateMany({
        where: { orgId: company.orgId, runId: run.id, status: 'PENDING', expiresAt: { gt: now } },
        data: { status: review.decision, decidedAt: now, decidedByUserId: operator },
      });
      if (!result.count) throw new DraftError(409, 'Already reviewed.');
      await audit(review.decision === 'USED' ? actions.used : actions.discarded, run.id);
      await emitEvent(tx, company, 'workspace.agent.reviewed.v1', { agent: agentKey, decision: review.decision }, run.id);
      return { decision: review.decision, ...(review.decision === 'USED' && { text }) };
    }
    if (run?.approval) return { runId: run.id, text, topic: key, expiresAt: run.approval.expiresAt };
    const today = { ...company, agentId: agent.id, startedAt: { gte: todayIST(+now) } };
    const used = await tx.agentRun.count({ where: today });
    if (used >= agent.dailyLimit) throw new DraftError(429, 'Daily draft limit reached. It resets at midnight IST.');
    if (agent.ticketDailyLimit !== null) {
      const forTicket = await tx.agentRun.count({ where: { ...today, subjectId: ticketId } });
      if (forTicket >= agent.ticketDailyLimit) throw new DraftError(429, 'This ticket reached its daily draft limit. It resets at midnight IST.');
    }
    const expiresAt = new Date(+now + 15 * 60_000);
    const created = await tx.agentRun.create({ data: { ...source, startedAt: now } });
    await tx.agentActionApproval.create({ data: { orgId: company.orgId, runId: created.id, expiresAt } });
    await audit(actions.created, created.id);
    await emitEvent(tx, company, 'workspace.agent.drafted.v1', { agent: agentKey }, created.id);
    return { runId: created.id, text, topic: key, expiresAt };
  }));
}
