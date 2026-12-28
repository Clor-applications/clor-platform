import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { istDate } from '../../utils/istDate.js';
import { switchState } from '../platformSwitches.js';
import { agentKey, defaultLimit, todayIST } from './support.js';

const limit = z.number().int().min(1).max(50);
const policy = z.object({ enabled: z.boolean(), dailyLimit: limit, ticketDailyLimit: limit.nullable().default(null) });
export const settings = policy.extend({
  revision: z.string().datetime().nullable(), ticketDailyLimit: limit.nullable(),
  consentReference: z.string().trim().min(3).max(120).optional(),
  consentVerified: z.literal(true).optional(),
}).strict().refine(s => !s.enabled || (s.consentVerified && s.consentReference))
  .refine(s => s.ticketDailyLimit === null || s.ticketDailyLimit <= s.dailyLimit);

type Company = { orgId: string; accountId: string };
const action = 'SUPPORT_DRAFT_POLICY_CHANGED';

// Both first-time opt-in and subsequent edits must match the version the editor saw.
// Hold the same row lock as draft creation until outstanding previews are invalidated.
export async function savePolicy(company: Company, userId: string, input: z.infer<typeof settings>) {
  const { revision, consentReference, consentVerified, ...values } = input;
  const key = { ...company, key: agentKey };
  const data = { ...values, updatedByUserId: userId };
  return db.$transaction(async tx => {
    const previous = await tx.agentDefinition.findFirst({ where: key });
    if ((previous?.updatedAt.toISOString() ?? null) !== revision) return false;
    if (previous && previous.enabled === values.enabled && previous.dailyLimit === values.dailyLimit &&
        previous.ticketDailyLimit === values.ticketDailyLimit) return true;
    const updatedAt = new Date(Math.max(Date.now(), previous ? +previous.updatedAt + 1 : 0));
    const changed = previous
      ? await tx.agentDefinition.updateMany({ where: { ...key, updatedAt: previous.updatedAt }, data: { ...data, updatedAt } })
      : await tx.agentDefinition.createMany({ data: [{ ...key, ...data, updatedAt }], skipDuplicates: true });
    if (!changed.count) return false;
    const agent = previous ?? await tx.agentDefinition.findFirstOrThrow({ where: key });
    if (previous) await tx.agentActionApproval.updateMany({
      where: { orgId: company.orgId, run: { ...company, agentId: agent.id }, status: 'PENDING', expiresAt: { gt: updatedAt } },
      data: { expiresAt: updatedAt },
    });
    await tx.operatorAuditEvent.create({ data: {
      at: updatedAt, operatorUserId: userId, action, targetAccountId: company.accountId,
      detail: { orgId: company.orgId, agentId: agent.id, ...values,
        ...(values.enabled && { consentReference, consentVerified }) },
    } });
    return true;
  });
}

export async function companyReport(company: Company, userId: string) {
  const [global, config] = await Promise.all([
    switchState('aiWorkspace'), db.agentDefinition.findFirst({ where: { ...company, key: agentKey } }),
  ]);
  const now = new Date();
  const today = todayIST(+now);
  const summary = {
    available: global.open, enabled: config?.enabled ?? false, dailyLimit: config?.dailyLimit ?? defaultLimit,
    ticketDailyLimit: config?.ticketDailyLimit ?? null, revision: config?.updatedAt ?? null, asOf: now,
  };
  if (!config) return { ...summary, used: 0, recent: [], changes: [] };

  // The company cap bounds the last 30 IST days at 1,500 attempts. Only return
  // dates and outcomes. Ticket IDs stay on the server, including for expired drafts.
  const [runs, edits] = await Promise.all([
    db.agentRun.findMany({
      where: { ...company, agentId: config.id, startedAt: { gte: new Date(+today - 29 * 86400000), lte: now } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { startedAt: true, subjectId: true, subjectUpdatedAt: true,
        approval: { select: { status: true, expiresAt: true, decidedAt: true } } },
    }),
    db.operatorAuditEvent.findMany({
      where: { action, targetAccountId: company.accountId, detail: { path: ['agentId'], equals: config.id } },
      orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 10,
      select: { at: true, operatorUserId: true, detail: true },
    }),
  ]);
  const validFrom = Math.max(+config.updatedAt, +(global.updatedAt ?? 0));
  const pending = (r: typeof runs[number]) => global.open && config.enabled && +r.startedAt >= validFrom &&
    r.approval?.status === 'PENDING' && r.approval.expiresAt > now;
  const ids = runs.filter(pending).map(r => r.subjectId);
  const tickets = ids.length ? await db.supportTicket.findMany({
    where: { ...company, id: { in: ids }, status: 'OPEN' }, select: { id: true, updatedAt: true },
  }) : [];
  const versions = new Map(tickets.map(t => [t.id, +t.updatedAt]));
  return {
    ...summary, used: runs.filter(r => r.startedAt >= today).length,
    recent: runs.map(r => {
      const status = r.approval?.status;
      const active = pending(r) && versions.get(r.subjectId) === +r.subjectUpdatedAt;
      return { startedAt: r.startedAt, date: istDate(r.startedAt), decidedAt: r.approval?.decidedAt,
        status: status === 'USED' || status === 'DISCARDED' ? status : active ? 'PENDING' : 'EXPIRED' };
    }),
    changes: edits.flatMap(e => {
      const values = policy.safeParse(e.detail);
      return values.success ? [{ at: e.at, byMe: e.operatorUserId === userId, ...values.data }] : [];
    }),
  };
}
