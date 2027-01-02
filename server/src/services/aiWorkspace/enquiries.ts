import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { switchState } from '../platformSwitches.js';
import { centralEnabled, wordingSource } from './localModel.js';
import { salesDue } from './brief.js';
import { requireEnabled } from './opsDrafts.js';
import { DraftError, draftAvailable } from './support.js';
import { Prisma } from '../../generated/platform/index.js';
import { type Checks, lateTickets, activeChecks, missedLeads, replyDeadline, ticketSource } from './enquiryChecks.js';
import { decisions, changed, readTeam } from './team.js';
import { products, salesGuidance } from './replyContext.js';

export const enquiryQuery = z.strictObject({
  kind: z.enum(['sales', 'support', 'salesReview', 'supportReview']),
  page: z.coerce.number().int().min(0).max(10000).default(0),
});
const size = 6;

async function sales(operator: string, now: Date, page: number) {
  const [rows, reviews] = await Promise.all([
    db.demoRequest.findMany({
      where: { ...salesDue(now), AND: [{ OR: [{ assignedToUserId: null }, { assignedToUserId: operator }] }] },
      select: { id: true, company: true, status: true, apps: true, assignedToUserId: true,
        message: true, note: true, users: true, sourceDetail: true,
        followUpAt: true, createdAt: true, updatedAt: true },
      orderBy: [{ followUpAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], skip: page * size, take: size + 1,
    }),
    decisions(now),
  ]);
  return { more: rows.length > size, items: rows.slice(0, size).map(r => ({
    id: r.id, updatedAt: r.updatedAt, mine: Boolean(r.assignedToUserId), title: r.company,
    ...salesGuidance(r), products: products(r.apps), status: r.status, receivedAt: r.createdAt, followUpAt: r.followUpAt,
    reviewed: reviews.some(v => v.kind === 'sales' && r.id === v.id && v.updatedAt === r.updatedAt.toISOString()),
  })) };
}

async function salesReview(operator: string, at: Date, page: number) {
  const rows = await db.$queryRaw<{
    id: string; company: string; status: string; apps: string[]; assignedToUserId: string | null; updatedAt: Date;
  }[]>`
    SELECT d.id, d.company, d.status, d.apps, d."assignedToUserId", d."updatedAt"
    ${missedLeads(at)}
    ORDER BY d."updatedAt", d.id LIMIT ${size + 1} OFFSET ${page * size}`;
  return { more: rows.length > size, items: rows.slice(0, size).map(r => ({
    id: r.id, updatedAt: r.updatedAt, title: r.company, products: products(r.apps), status: r.status,
    mine: r.assignedToUserId === operator, delegated: Boolean(r.assignedToUserId && r.assignedToUserId !== operator),
  })) };
}

type Ticket = {
  id: string; number: number; orgId: string | null; accountId: string; mine: boolean; delegated: boolean; deadline: Date | null;
  priority: string; status: string; app: string | null; updatedAt: Date; receivedAt: Date;
  followUpAt: Date | null; followUpAction: string | null; awaitingReply: boolean;
};

async function support(operator: string, now: Date, page: number, checks?: Checks) {
  const clock = now.toISOString();
  // Only the direction and time of the latest public message are relevant.
  // Ticket bodies stay behind the existing tenant-scoped draft and review flow.
  const source = checks ? lateTickets(now, checks) : Prisma.sql`${ticketSource}
    WHERE (t."assignedOperatorId" IS NULL OR t."assignedOperatorId"=${operator})
      AND t.status IN ('OPEN','WAITING')
      AND (t."followUpAt" <= (${clock}::timestamptz AT TIME ZONE 'UTC')
        OR (t."followUpAt" IS NULL AND t.status='OPEN' AND m."fromStaff" IS FALSE))`;
  const rows = await db.$queryRaw<Ticket[]>`
    SELECT t.id, t.number, t."orgId", t."accountId", t.priority, t.status, t.app, t."updatedAt",
      coalesce(t."assignedOperatorId"=${operator}, false) AS mine, t."followUpAt", t."followUpAction",
      coalesce(t."assignedOperatorId"<>${operator}, false) AS delegated,
      ${checks ? replyDeadline(checks) : Prisma.sql`NULL::timestamp`} AS deadline,
      coalesce(m."createdAt", t."createdAt") AS "receivedAt",
      (t.status='OPEN' AND m."fromStaff" IS FALSE) AS "awaitingReply"
    ${source}
    ORDER BY CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,
      coalesce(t."followUpAt", m."createdAt", t."createdAt"), t.id
    LIMIT ${size + 1} OFFSET ${page * size}`;
  const setting = await switchState('aiWorkspace');
  const items = await Promise.all(rows.slice(0, size).map(async r => ({
    id: r.id, updatedAt: r.updatedAt, mine: r.mine, title: 'T-' + r.number, priority: r.priority,
    products: products(r.app ? [r.app] : []), status: r.status, receivedAt: r.receivedAt,
    ...(checks && { delegated: r.delegated, deadline: r.followUpAt ?? r.deadline }),
    followUpAt: r.followUpAt, task: r.followUpAction, awaitingReply: r.awaitingReply,
    canDraft: Boolean(!r.delegated && setting.open && r.awaitingReply && r.orgId &&
      await draftAvailable({ orgId: r.orgId, accountId: r.accountId })),
  })));
  return { items, more: rows.length > size };
}

export async function enquiries(operator: string, role: string, query: z.infer<typeof enquiryQuery>) {
  if (role !== 'SUPER_ADMIN' && !((role === 'SALES' && query.kind === 'sales') || (role === 'SUPPORT' && query.kind === 'support'))) {
    throw new DraftError(403, 'This queue requires the matching staff role.');
  }
  const revision = await requireEnabled();
  const now = new Date();
  const { kind, page } = query;
  let queue;
  if (kind === 'sales' || kind === 'support') {
    queue = await (kind === 'sales' ? sales : support)(operator, now, page);
  } else {
    const plan = await readTeam(now, revision);
    const checks = await activeChecks(plan);
    const at = plan && new Date(plan.at);
    const total = kind === 'salesReview' ? checks?.sales : checks?.support;
    if (!at || !checks || !total) {
      queue = { items: [], more: false, unavailable: total == null };
    } else {
      queue = kind === 'salesReview' ? await salesReview(operator, at, page) : await support(operator, at, page, checks);
    }
  }
  if (await requireEnabled() !== revision) throw changed();
  return { ...queue, at: now, page: query.page, kind: query.kind,
    ...(kind === 'sales' && centralEnabled() && { centralEnabled: true, wordingSource: wordingSource() }) };
}
