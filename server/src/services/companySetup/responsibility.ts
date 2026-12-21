import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { ACCOUNT_ADMINS } from '../accountMembership.js';
import { enabledAppsByCompany } from '../companyApps.js';
import { isSampleOrg } from '../sampleIdentity.js';
import { closing } from '../principalAllowed.js';
import { sendNotice } from '../notifications.js';
import { tellStaff, ticketCode, TicketError, writeTicket } from '../support/tickets.js';

const tasks = {
  company: 'Add company details', invite: 'Invite your team', access: 'Check app access for active members',
  secure: 'Protect admin sign-in', people: 'Check employees in People',
  accounting: 'Check customers in Books', attendance: 'Check attendance records', payroll: 'Check payroll profiles',
};
const issues = {
  permission: 'I cannot open this step.',
  information: 'I need help with the required information.',
  error: 'The step stops with an error.',
  result: 'I finished this step but the result looks wrong.',
};
type Scope = { accountId: string; orgId: string; userId: string; branchId: string };
const common = { step: z.enum(tasksKeys()), version: z.number().int().min(0) };
function tasksKeys() { return Object.keys(tasks) as (keyof typeof tasks)[]; }
export const changeWork = z.discriminatedUnion('action', [
  z.strictObject({ ...common, action: z.literal('assign'), ownerId: z.string().min(1).max(80) }),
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
  return tasksKeys().filter(step => ['company', 'invite', 'access', 'secure'].includes(step) || apps.includes(step));
}

export async function readSetupWork(scope: Scope) {
  const { accountId, orgId, userId } = scope;
  const members = await administrators(db, scope);
  const [steps, rows, scheduled, sample] = await Promise.all([
    available(scope), db.companySetupWork.findMany({ where: { orgId, accountId } }), closing(orgId), isSampleOrg(orgId),
  ]);
  const readOnly = sample ? 'Assignments are off in the sample company.'
    : scheduled ? 'This company is scheduled to close. Setup assignments are read-only.' : null;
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
  const { step, version } = change;
  if (!(await available(scope)).includes(step) || await closing(orgId) || await isSampleOrg(orgId)) throw refused();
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
    await sendNotice(accountId, orgId, [change.ownerId], {
      kind: 'workspace.setup_assigned', title: 'A setup step is yours', body: tasks[step] + '. Open Company setup on Home to review it.',
      link: { app: 'admin', screen: 'home' },
    }, { dedupeKey: 'setup:' + orgId + ':' + step + ':' + (version + 1) }).catch(() => {});
  }
  return { saved: true, ticketCode: outcome ? ticketCode(outcome.number) : null };
}
