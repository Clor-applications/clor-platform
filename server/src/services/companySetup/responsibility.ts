import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { ACCOUNT_ADMINS } from '../accountMembership.js';
import { enabledAppsByCompany } from '../companyApps.js';
import { isSampleOrg } from '../sampleIdentity.js';
import { closing } from '../principalAllowed.js';
import { sendNotice } from '../notifications.js';
import { tellStaff, ticketCode, TicketError, writeTicket } from '../support/tickets.js';
import { tasks, taskKeys, setupStepKeys } from './setupTasks.js';

const issues = {
  permission: 'I cannot open this step.',
  information: 'I need help with the required information.',
  error: 'The step stops with an error.',
  result: 'I finished this step but the result looks wrong.',
};
type Scope = { accountId: string; orgId: string; userId: string; branchId: string };
const common = { step: z.enum(taskKeys), version: z.number().int().min(0) };
const person = z.string().min(1).max(80);
export const changeWork = z.discriminatedUnion('action', [
  z.strictObject({ ...common, action: z.literal('assign'), ownerId: person }),
  z.strictObject({ action: z.literal('transfer'), fromId: person, ownerId: person,
    steps: z.array(z.strictObject(common)).min(1).max(taskKeys.length) }),
  z.strictObject({ ...common, action: z.literal('block'), issue: z.enum(Object.keys(issues) as (keyof typeof issues)[]) }),
  z.strictObject({ ...common, action: z.literal('clear') }),
  z.strictObject({ ...common, action: z.literal('share'), consent: z.literal(true), subject: z.string().max(160), body: z.string().max(500) }),
]);
const refused = () => new TicketError('Only current account owners and administrators in this company can manage setup.', 403);
const changed = () => new TicketError('Setup changed. Reload and review the step again.', 409);
const preview = (step: keyof typeof tasks, issue: string) => ({
  subject: 'Setup help · ' + tasks[step],
  body: issues[issue as keyof typeof issues] + ' Please help me finish this step in Admin Centre.',
});
const activeTicket = (status: string) => status === 'OPEN' || status === 'WAITING';

async function administrators(tx: PlatformDb, scope: Scope) {
  const { accountId, orgId, branchId, userId } = scope;
  const admins = await tx.accountMembership.findMany({
    where: { accountId, role: { in: ACCOUNT_ADMINS }, status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }], select: { userId: true, role: true },
  });
  if (!admins.some(a => a.userId === userId)) throw refused();
  const users = await tx.user.findMany({
    where: { id: { in: admins.map(a => a.userId) }, accountId, leftAt: null, isActive: true,
      orgMemberships: { some: { accountId, orgId, org: { archivedAt: null, account: { suspendedAt: null } } } },
      branchMemberships: { some: { accountId, orgId, branch: { isActive: true } } } },
    select: { id: true, fullName: true, email: true,
      branchMemberships: { where: { orgId, accountId, branchId, branch: { isActive: true } }, select: { id: true } } },
  });
  if (!users.some(u => u.id === userId && u.branchMemberships.length)) throw refused();
  const byId = new Map(users.map(u => [u.id, u]));
  return admins.flatMap(a => {
    const u = byId.get(a.userId);
    if (!u) return [];
    const duplicate = users.some(person => person.id !== u.id && person.fullName === u.fullName);
    return [{ id: u.id, name: duplicate ? u.fullName + ' (' + u.email + ')' : u.fullName, role: a.role }];
  });
}

async function available({ accountId, orgId }: Scope) {
  const apps = (await enabledAppsByCompany(accountId, [orgId])).get(orgId) ?? [];
  return setupStepKeys(apps);
}

export async function readSetupWork(scope: Scope, assignedTo?: string) {
  const { accountId, orgId, userId } = scope;
  const members = await administrators(db, scope);
  const [steps, rows, scheduled, sample] = await Promise.all([
    available(scope), db.companySetupWork.findMany({ where: { orgId, accountId } }), closing(orgId), isSampleOrg(orgId),
  ]);
  const readOnly = sample ? 'Assignments are off in the sample company.'
    : scheduled ? 'This company is scheduled to close. Setup assignments are read-only.' : null;
  // Member handovers cover only explicit assignments. Default owner suggestions
  // on Home carry no assignment and should follow the next eligible owner.
  if (assignedTo) {
    const assigned = rows.filter(row => row.ownerId === assignedTo);
    return { orgId, assignedTo, readOnly, members, me: userId, steps: steps.flatMap(step => {
      const row = assigned.find(r => r.step === step);
      return row ? [{ step, title: tasks[step], version: row.version, blocked: Boolean(row.issue), linked: Boolean(row.ticketId) }] : [];
    }) };
  }
  const ids = rows.flatMap(r => r.ticketId ? [r.ticketId] : []);
  const tickets = await db.supportTicket.findMany({ where: { accountId, orgId, id: { in: ids } }, select: { id: true, number: true, status: true } });
  const defaultOwner = members.find(m => m.role === 'OWNER') || members[0];
  return { orgId, readOnly, members, me: userId, issues, steps: steps.map(step => {
    const row = rows.find(r => r.step === step);
    const owner = row?.ownerId ? members.find(m => m.id === row.ownerId) : defaultOwner;
    const t = tickets.find(t => t.id === row?.ticketId);
    return { step, ownerId: owner?.id ?? null, version: row?.version ?? 0, issue: row?.issue ?? null,
      ticket: t ? { id: t.id, code: ticketCode(t.number), status: t.status } : null,
      preview: row?.issue && !(t && activeTicket(t.status)) ? preview(step, row.issue) : null };
  }) };
}

export async function updateSetupWork(scope: Scope, change: z.infer<typeof changeWork>) {
  const { accountId, orgId, userId, branchId } = scope;
  if (await closing(orgId) || await isSampleOrg(orgId)) throw refused();
  const allowed = await available(scope);
  if (change.action === 'transfer') {
    const { steps, fromId, ownerId } = change;
    if (ownerId === fromId || new Set(steps.map(item => item.step)).size !== steps.length ||
        steps.some(item => !allowed.includes(item.step))) throw changed();
    const sorted = [...steps].sort((a, b) => a.step.localeCompare(b.step));
    await db.$transaction(async tx => {
      const recipient = (await administrators(tx, scope)).find(member => member.id === ownerId);
      if (!recipient) throw refused();
      // Lock in a stable order. A changed assignment rolls the entire handover back.
      for (const { step, version } of sorted) {
        const moved = await tx.companySetupWork.updateMany({
          where: { orgId, accountId, step, version, ownerId: fromId },
          data: { ownerId, updatedBy: userId, version: { increment: 1 } },
        });
        if (moved.count !== 1) throw changed();
        await tx.auditLog.create({ data: { accountId, orgId, branchId, createdByUserId: userId,
          entity: 'CompanySetup', entityId: step, action: 'SETUP_TRANSFER',
          message: tasks[step] + ' · Handed over to ' + recipient.name } });
      }
    });
    const first = sorted[0];
    const notified = ownerId !== userId && Boolean(await sendNotice(accountId, orgId, [ownerId], {
      kind: 'workspace.setup_assigned', title: 'Company setup handover',
      body: steps.map(item => tasks[item.step]).join(' · ') + '. Open Company setup on Home to review.',
      link: { app: 'admin', screen: 'home' },
    }, { dedupeKey: 'setup:' + orgId + ':' + first.step + ':' + (first.version + 1) }).catch(() => 0));
    return { saved: true, transferred: steps.length, notified };
  }
  const { step, version } = change;
  if (!allowed.includes(step)) throw refused();
  const where = { orgId, accountId, step };
  const outcome = await db.$transaction(async tx => {
    const admins = await administrators(tx, scope);
    const current = await tx.companySetupWork.findFirst({ where });
    if (version !== (current?.version ?? 0)) throw changed();
    const ownerId = change.action === 'assign' ? change.ownerId : current?.ownerId;
    if (change.action === 'assign' && !admins.some(a => a.id === ownerId)) throw refused();
    const issue = change.action === 'clear' ? null : change.action === 'block' ? change.issue : current?.issue;
    if (change.action === 'clear' && !current?.issue) throw changed();
    // Reserve this version before creating any ticket or notification.
    const data = { ownerId, issue, updatedBy: userId, version: version + 1 };
    const saved = current ? await tx.companySetupWork.updateMany({ where: { ...where, version }, data })
      : await tx.companySetupWork.createMany({ data: [{ ...where, ...data }], skipDuplicates: true });
    if (!saved.count) throw changed();
    let ticket = null;
    if (change.action === 'share') {
      if (!current?.issue) throw changed();
      const text = preview(step, current.issue);
      if (change.subject !== text.subject || change.body !== text.body) throw changed();
      if (current.ticketId) {
        const prior = await tx.supportTicket.findFirst({ where: { id: current.ticketId, accountId, orgId }, select: { status: true } });
        if (!prior || activeTicket(prior.status)) throw changed();
      }
      ticket = await writeTicket(tx, { accountId, orgId, userId, ...text, category: 'PROBLEM', app: 'workspace', urgent: false, requestId: null });
      await tx.companySetupWork.update({ where: { id: current.id }, data: { ticketId: ticket.id } });
    }
    await tx.auditLog.create({ data: { accountId, orgId, branchId, createdByUserId: userId, entity: 'CompanySetup', entityId: step,
      action: 'SETUP_' + change.action.toUpperCase(), message: tasks[step] + ' · ' + (ticket ? 'Shared with support as ' + ticketCode(ticket.number)
        : change.action === 'assign' ? 'Assigned to ' + admins.find(a => a.id === ownerId)!.name
        : change.action === 'clear' ? 'Blocker cleared' : 'Blocked') } });
    return ticket;
  });
  if (outcome) void outsideTenant('support: notify staff of confirmed setup request', () => tellStaff(outcome)).catch(() => {});
  if (change.action === 'assign' && change.ownerId !== userId) {
    const notices = await sendNotice(accountId, orgId, [change.ownerId], {
      kind: 'workspace.setup_assigned', title: 'A setup step is yours', body: tasks[step] + '. Open Company setup on Home to review it.',
      link: { app: 'admin', screen: 'home' },
    }, { dedupeKey: 'setup:' + orgId + ':' + step + ':' + (version + 1) }).catch(() => 0);
    return { saved: true, ticketCode: null, notified: notices > 0 };
  }
  return { saved: true, ticketCode: outcome ? ticketCode(outcome.number) : null };
}
