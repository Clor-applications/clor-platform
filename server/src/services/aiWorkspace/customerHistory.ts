import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { salesDue } from './brief.js';
import { products, salesContext } from './replyContext.js';
import { DraftError } from './support.js';
import { tasks } from './wordingTasks.js';

export const historyInput = z.strictObject({
  kind: z.enum(['sales', 'support']), id: z.string().min(1).max(100), updatedAt: z.string().datetime(),
});

const leadEvents = {
  DEMO_REQUEST_STATUS: 'Stage or note updated',
  DEMO_REQUEST_ASSIGNED: 'Owner changed',
  DEMO_REQUEST_FOLLOW_UP: 'Follow-up changed',
  DEMO_APPOINTMENT: 'Demo schedule updated',
  DEMO_CALLBACK_RECORDED: 'Call outcome recorded',
};

const stale = () => new DraftError(409, 'Refresh enquiries and choose a current record.');

// Derive the timeline when opened. Never match contacts by name, email or phone.
// A single snapshot keeps ownership, ticket visibility and event times consistent.
export function customerHistory(operator: string, input: z.infer<typeof historyInput>) {
  const now = new Date();
  const version = { id: input.id, updatedAt: new Date(input.updatedAt) };
  return db.$transaction(async tx => {
    if (input.kind === 'sales') {
      const lead = await tx.demoRequest.findFirst({
        where: { ...version, ...salesDue(now), AND: [{ OR: [{ assignedToUserId: null }, { assignedToUserId: operator }] }] },
        select: { createdAt: true, status: true, apps: true, message: true, note: true, users: true, sourceDetail: true },
      });
      if (!lead) throw stale();
      const context = salesContext(lead);
      const audit = await tx.operatorAuditEvent.findMany({
        where: { action: { in: Object.keys(leadEvents) }, detail: { path: ['demoRequestId'], equals: input.id } },
        select: { action: true, at: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 10,
      });
      return { opened: lead.createdAt, held: !context, next: context ? tasks[context.task][1] : null,
        events: audit.map(row => ({ at: row.at, label: leadEvents[row.action as keyof typeof leadEvents] })), related: [] };
    }

    const mine = { OR: [{ assignedOperatorId: null }, { assignedOperatorId: operator }] };
    const ticket = await tx.supportTicket.findFirst({
      where: { ...version, ...mine, status: { in: ['OPEN', 'WAITING'] } },
      select: { accountId: true, orgId: true, status: true, createdAt: true, followUpAt: true,
        messages: { where: { internal: false }, select: { createdAt: true, fromStaff: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10 } },
    });
    if (!ticket || (ticket.followUpAt ? ticket.followUpAt > now :
      ticket.status !== 'OPEN' || ticket.messages[0]?.fromStaff !== false)) throw stale();
    const related = ticket.orgId ? await tx.supportTicket.findMany({
      where: { ...mine, accountId: ticket.accountId, orgId: ticket.orgId, id: { not: input.id } },
      select: { id: true, number: true, status: true, app: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 3,
    }) : [];
    return { opened: ticket.createdAt, events: ticket.messages.map(m => ({
      at: m.createdAt, label: m.fromStaff ? 'Staff reply' : 'Customer message',
    })), related: related.map(({ app, ...row }) => ({ ...row, product: products(app ? [app] : []) })) };
  }, { isolationLevel: 'RepeatableRead' });
}
