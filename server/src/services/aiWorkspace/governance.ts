import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { istDate } from '../../utils/istDate.js';
import { switchState } from '../platformSwitches.js';
import { agentKey, defaultLimit, todayIST } from './support.js';

const limit = z.number().int().min(1).max(50);
const policy = z.object({ enabled: z.boolean(), dailyLimit: limit, ticketDailyLimit: limit.nullable().default(null) });
export const settings = policy.extend({
  revision: z.string().datetime().nullable(), ticketDailyLimit: limit.nullable(),
}).strict().refine(s => s.ticketDailyLimit === null || s.ticketDailyLimit <= s.dailyLimit);

type Company = { orgId: string; accountId: string };
type Editor = { userId: string; branchId: string; correlationId?: string };

// Both first-time opt-in and subsequent edits must match the version the editor saw.
// Hold the same row lock as draft creation until outstanding previews are invalidated.
export async function savePolicy(company: Company, editor: Editor, input: z.infer<typeof settings>) {
  const { revision, ...values } = input;
  const key = { ...company, key: agentKey };
  const data = { ...values, updatedByUserId: editor.userId };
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
    await tx.auditLog.create({ data: {
      ...company, branchId: editor.branchId, createdByUserId: editor.userId, correlationId: editor.correlationId,
      entity: 'AgentDefinition', entityId: agent.id, action: 'UPDATE', createdAt: updatedAt,
      message: 'Support drafts ' + (values.enabled ? 'enabled' : 'disabled') + ' · Daily limit ' + values.dailyLimit
        + ' · Per ticket ' + (values.ticketDailyLimit ?? 'no extra limit'),
      metadata: JSON.stringify(values),
    } });
    return true;
  });
}

function readPolicy(metadata: string | null) {
  if (!metadata) return null;
  try {
    const result = policy.safeParse(JSON.parse(metadata));
    return result.success ? result.data : null;
  } catch { return null; }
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
    db.auditLog.findMany({
      where: { ...company, entity: 'AgentDefinition', entityId: config.id, action: 'UPDATE' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10,
      select: { createdAt: true, createdByUserId: true, metadata: true },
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
      const values = readPolicy(e.metadata);
      return values ? [{ at: e.createdAt, byMe: e.createdByUserId === userId, ...values }] : [];
    }),
  };
}
