import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { switchState } from '../platformSwitches.js';
import { salesDue } from './brief.js';
import { requireEnabled } from './internalAccess.js';
import { DraftError, draftAvailable } from './support.js';
import { decisions, changed } from './team.js';
import { products } from './replyContext.js';

export const enquiryQuery = z.strictObject({
  kind: z.enum(['sales', 'support']),
  page: z.coerce.number().int().min(0).max(10000).default(0),
});
const size = 6;

async function sales(operator: string, now: Date, page: number) {
  const [rows, reviews] = await Promise.all([
    db.demoRequest.findMany({
      where: { ...salesDue(now), AND: [{ OR: [{ assignedToUserId: null }, { assignedToUserId: operator }] }] },
      select: { id: true, company: true, status: true, apps: true, assignedToUserId: true,
        followUpAt: true, createdAt: true, updatedAt: true },
      orderBy: [{ followUpAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], skip: page * size, take: size + 1,
    }),
    decisions(now),
  ]);
  return { more: rows.length > size, items: rows.slice(0, size).map(r => ({
    id: r.id, updatedAt: r.updatedAt, mine: Boolean(r.assignedToUserId), title: r.company,
    products: products(r.apps), status: r.status, receivedAt: r.createdAt, followUpAt: r.followUpAt,
    reviewed: reviews.some(v => v.kind === 'sales' && r.id === v.id && v.updatedAt === r.updatedAt.toISOString()),
  })) };
}

type Ticket = {
  id: string; number: number; orgId: string | null; accountId: string; mine: boolean;
  priority: string; status: string; app: string | null; updatedAt: Date; receivedAt: Date;
  followUpAt: Date | null; followUpAction: string | null; awaitingReply: boolean;
};

async function support(operator: string, now: Date, page: number) {
  const clock = now.toISOString();
  // Only the direction and time of the latest public message are relevant.
  // Ticket bodies stay behind the existing tenant-scoped draft and review flow.
  const rows = await db.$queryRaw<Ticket[]>`
    SELECT t.id, t.number, t."orgId", t."accountId", t.priority, t.status, t.app, t."updatedAt",
      t."assignedOperatorId" IS NOT NULL AS mine, t."followUpAt", t."followUpAction",
      coalesce(m."createdAt", t."createdAt") AS "receivedAt",
      (t.status='OPEN' AND m."fromStaff" IS FALSE) AS "awaitingReply"
    FROM "SupportTicket" t
    LEFT JOIN LATERAL (
      SELECT "fromStaff", "createdAt" FROM "SupportMessage"
      WHERE "ticketId"=t.id AND internal=false ORDER BY "createdAt" DESC, id DESC LIMIT 1
    ) m ON true
    WHERE (t."assignedOperatorId" IS NULL OR t."assignedOperatorId"=${operator})
      AND t.status IN ('OPEN','WAITING')
      AND (t."followUpAt" <= (${clock}::timestamptz AT TIME ZONE 'UTC')
        OR (t."followUpAt" IS NULL AND t.status='OPEN' AND m."fromStaff" IS FALSE))
    ORDER BY CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,
      coalesce(t."followUpAt", m."createdAt", t."createdAt"), t.id
    LIMIT ${size + 1} OFFSET ${page * size}`;
  const setting = await switchState('aiWorkspace');
  const items = await Promise.all(rows.slice(0, size).map(async r => ({
    id: r.id, updatedAt: r.updatedAt, mine: r.mine, title: 'T-' + r.number, priority: r.priority,
    products: products(r.app ? [r.app] : []), status: r.status, receivedAt: r.receivedAt,
    followUpAt: r.followUpAt, task: r.followUpAction, awaitingReply: r.awaitingReply,
    canDraft: Boolean(setting.open && r.awaitingReply && r.orgId &&
      await draftAvailable({ orgId: r.orgId, accountId: r.accountId })),
  })));
  return { items, more: rows.length > size };
}

export async function enquiries(operator: string, role: string, query: z.infer<typeof enquiryQuery>) {
  if (role !== 'SUPER_ADMIN' && role !== query.kind.toUpperCase()) {
    throw new DraftError(403, 'This queue requires the matching staff role.');
  }
  const revision = await requireEnabled();
  const now = new Date();
  const queue = await (query.kind === 'sales' ? sales : support)(operator, now, query.page);
  if (await requireEnabled() !== revision) throw changed();
  return { ...queue, at: now, page: query.page, kind: query.kind };
}
