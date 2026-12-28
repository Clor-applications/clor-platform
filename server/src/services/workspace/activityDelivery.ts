import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { runInTenant, outsideTenant } from '../../utils/tenantScope.js';
import { withFreshAccess } from '../../utils/accessCache.js';
import { addDays, addMonths, istDate } from '../../utils/istDate.js';
import { resolveAccess } from '../access.js';
import { ACCOUNT_ADMINS } from '../accountMembership.js';
import { companyEntryRefusal, entryRefusal } from '../signInRules.js';
import { closing } from '../principalAllowed.js';
import { activityKind, activityNotice } from './activityNotice.js';
import { sendNotice } from '../notifications.js';
import { isSampleOrg } from '../sampleIdentity.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';

const interval = 15 * 60000;
// Allow two scheduled runs before flagging a delayed check in both portals.
export const activityDelayMs = 2 * interval;

const key = z.string().max(40).regex(/^[\w.-]*$/);
const filters = z.object({
  app: z.enum(['', 'company', 'accounting', 'attendance-only', 'people', 'payroll']),
  entity: key, action: key,
  columns: z.array(z.enum(['when', 'branch', 'app', 'action', 'record', 'reference', 'recordId', 'decisionNote', 'message', 'by', 'actorType', 'email', 'company']))
    .max(13).refine(keys => keys.includes('action') && new Set(keys).size === keys.length),
}).strict();
const cadence = z.enum(['daily', 'weekly', 'monthly']);
// Bound the number of permission checks and writes in a single review.
export const activityRecipientLimit = 25;
const target = z.object({
  recipientId: z.string().min(1).max(60),
  replace: z.object({ id: z.string().min(1), updatedAt: z.iso.datetime() }).strict().optional(),
}).strict();
const common = { branchId: z.string().min(1).max(60), cadence, filters };
export const scheduleInput = z.union([
  target.extend({ ...common, reviewedNextAt: z.iso.datetime().optional() }),
  z.object({ ...common, reviewedNextAt: z.iso.datetime(),
    recipients: z.array(target).min(2).max(activityRecipientLimit).refine(rows => new Set(rows.map(row => row.recipientId)).size === rows.length),
  }).strict(),
]);
type Scope = { accountId: string; orgId: string; branchId: string };
type Interval = z.infer<typeof cadence>;

// One 9 am Indian slot per period. After downtime deliver just the most
// recent completed period, never a backlog of links.
export function activitySlot(interval: Interval, now: Date) {
  const day = istDate(new Date(+now - 9 * 3600000));
  const step = (date: string, n: number) => interval === 'monthly' ? addMonths(date, n) : addDays(date, interval === 'weekly' ? n * 7 : n);
  const slot = interval === 'monthly' ? day.slice(0, 7) + '-01' : interval === 'weekly'
    ? addDays(day, -((new Date(day).getUTCDay() + 6) % 7)) : day;
  return { from: step(slot, -1), to: addDays(slot, -1), nextAt: new Date(step(slot, 1) + 'T09:00:00+05:30') };
}

// Reopen the period using the ordinary report reader, which checks the
// signed-in viewer's current branch access. This never posts another link.
export function scheduleStatus(row: { cadence: string; enabled: boolean; lastAt: Date | null; nextAt: Date; outcome: string | null }, now: Date) {
  const due = row.enabled && row.nextAt <= now;
  const delayed = due && +now - +row.nextAt >= activityDelayMs;
  const checked = row.outcome === 'delivered' || row.outcome === 'skipped' ? row.lastAt : null;
  const at = due ? now : checked;
  if (!at) return { due, delayed, period: null };
  const { from, to } = activitySlot(cadence.parse(row.cadence), at);
  return { due, delayed, period: { from, to } };
}

type DeliveryResult = {
  id: string; recipientId: string; cadence: string; filters: unknown; lastAt: Date | null; outcome: string | null;
};

const deliveryKey = (id: string, to: string) => 'activity:' + id + ':' + to;
const reportView = ({ orgId, branchId }: Scope, saved: unknown, from: string, to: string) =>
  ({ ...filters.parse(saved), org: orgId, branchId, span: 'custom', from, to });

// Older replacements kept the preceding result. Verify the actual link in
// one scoped read before presenting a delivery as proof for today's filters.
// Neither the notification nor anyone's inbox preferences leave the service.
export async function verifyActivityLinks(scope: Scope, schedules: DeliveryResult[], viewerId: string) {
  const reminders = new Map<string, Date>();
  const { accountId, orgId } = scope;
  const posted = schedules.flatMap(row => {
    if (row.outcome !== 'delivered' || !row.lastAt) return [];
    const { from, to } = activitySlot(cadence.parse(row.cadence), row.lastAt);
    return [{ row, from, to, key: deliveryKey(row.id, to) }];
  });
  if (!posted.length) return reminders;
  const notices = await db.notification.findMany({
    where: { accountId, orgId, kind: activityKind, dedupeKey: { in: posted.map(item => item.key) },
      userId: { in: [...new Set(posted.map(item => item.row.recipientId))] } },
    select: { userId: true, dedupeKey: true, linkJson: true, snoozedUntil: true },
  });
  const links = new Map(notices.map(n => [n.dedupeKey, n]));
  for (const { row, key, from, to } of posted) {
    const notice = links.get(key);
    if (notice?.userId === row.recipientId && notice.linkJson) {
      try {
        const link = JSON.parse(notice.linkJson);
        const expected = reportView(scope, row.filters, from, to);
        if (link.app === 'admin' && link.screen === 'audit' && isDeepStrictEqual(JSON.parse(link.params.activity), expected)) {
          // A schedule creator must not learn a colleague's private inbox choices.
          if (viewerId === row.recipientId && notice.snoozedUntil) reminders.set(row.id, notice.snoozedUntil);
          continue;
        }
      } catch { /* An unreadable link cannot confirm delivery. */ }
    }
    row.outcome = 'unverified';
  }
  return reminders;
}

export async function reportMember(scope: Scope, id: string, client: PlatformDb = db) {
  const { accountId, orgId, branchId } = scope;
  const membership = await client.userBranchMembership.findFirst({ where: { ...scope, userId: id,
    user: { accountId, isActive: true, leftAt: null }, branch: { accountId, orgId, isActive: true } },
    select: { user: { select: { fullName: true } } } });
  if (!membership) return null;
  const [org, member, suspended, denied, access] = await Promise.all([
    client.org.findFirst({ where: { id: orgId, accountId, archivedAt: null, account: { suspendedAt: null } }, select: { id: true } }),
    client.userOrgMembership.findFirst({ where: { accountId, orgId, userId: id }, select: { id: true } }),
    client.accountMembership.findFirst({ where: { accountId, userId: id, status: 'SUSPENDED' }, select: { id: true } }),
    companyEntryRefusal(id, orgId, accountId),
    resolveAccess(accountId, orgId, id, branchId),
  ]);
  if (!org || !member || suspended || denied || !access.permissions.has('SETTINGS::Audit trail::VIEW')) return null;
  return { id, name: membership.user.fullName, admin: access.isAdmin };
}

// Batch the directory checks for this one permission. Save and delivery
// still resolve the selected person's full access independently.
export async function reportRecipients({ accountId, orgId, branchId }: Scope, except: string) {
  const org = { accountId, orgId };
  const branch = { ...org, OR: [{ branchId }, { branchId: null }] };
  const roles = await db.rolePermission.findMany({
    where: { ...org, allowed: true, permission: { module: 'SETTINGS', subModule: 'Audit trail', action: 'VIEW' } },
    select: { roleId: true },
  });
  const roleId = { in: roles.map(r => r.roleId) };
  const profiles = await db.roleProfileRole.findMany({ where: { ...org, roleId }, select: { profileId: true } });
  const assigned = await db.userRoleProfile.findMany({
    where: { ...branch, profileId: { in: profiles.map(p => p.profileId) } }, select: { userId: true },
  });
  const [users, rules, members] = await Promise.all([
    db.user.findMany({
      where: { id: { not: except }, accountId, isActive: true, leftAt: null,
        orgMemberships: { some: org }, branchMemberships: { some: { ...org, branchId } },
        OR: [{ roleAssignments: { some: { ...branch, roleId } } }, { id: { in: assigned.map(p => p.userId) } }] },
      select: { id: true, fullName: true, email: true, emailVerifiedAt: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    }),
    db.authPolicy.findUnique({ where: { orgId }, select: { requireVerifiedEmail: true, allowedEmailDomains: true } }),
    db.accountMembership.findMany({ where: { accountId }, select: { userId: true, role: true, status: true } }),
  ]);
  const standing = new Map(members.map(m => [m.userId, m]));
  const eligible = users.filter(user => {
    const member = standing.get(user.id);
    const accountAdmin = member?.status === 'ACTIVE' && (ACCOUNT_ADMINS as string[]).includes(member.role);
    return member?.status !== 'SUSPENDED' && !entryRefusal(rules, user, { accountAdmin });
  });
  // The picker also uses these two labels for the viewer and unavailable staff.
  const names = new Set(['you', 'former recipient']), repeats = new Set<string>();
  const key = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const u of eligible) {
    const label = key(u.fullName);
    if (names.has(label)) repeats.add(label);
    names.add(label);
  }
  return eligible.map(u => ({ id: u.id, name: repeats.has(key(u.fullName)) ? u.fullName + ' (' + u.email + ')' : u.fullName }));
}

export async function canDeliver(scope: Scope, sender: string, recipients: string[], client: PlatformDb = db) {
  const author = await reportMember(scope, sender, client);
  if (!author || await closing(scope.orgId) || await isSampleOrg(scope.orgId)) return false;
  for (const id of recipients) {
    if (id !== sender && (!author.admin || !await reportMember(scope, id, client))) return false;
  }
  return true;
}

export async function deliverActivity(orgId: string, id: string, now: Date) {
  return withFreshAccess(() => runInTenant(orgId, () => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "ActivityDelivery" WHERE id=${id} AND "orgId"=${orgId} FOR UPDATE`;
    const row = await tx.activityDelivery.findFirst({ where: { orgId, id, enabled: true, nextAt: { lte: now } } });
    if (!row) return 'idle';
    const { branchId, accountId, creatorId, recipientId } = row;
    const scope = { accountId, orgId, branchId };
    // A concurrent removal must be ordered before or after the notice.
    await tx.$queryRaw`SELECT id FROM "UserBranchMembership" WHERE "orgId"=${orgId} AND "accountId"=${accountId}
      AND "branchId"=${branchId} AND "userId" IN (${creatorId}, ${recipientId}) ORDER BY id FOR SHARE`;
    if (!await canDeliver(scope, creatorId, [recipientId], tx)) {
      await tx.activityDelivery.update({ where: { id }, data: { enabled: false, lastAt: now, outcome: 'access_changed' } });
      return 'access_changed';
    }
    const { from, to, nextAt } = activitySlot(cadence.parse(row.cadence), now);
    const activity = JSON.stringify(reportView(scope, row.filters, from, to));
    const sent = await sendNotice(accountId, orgId, [recipientId], {
      kind: activityKind, ...activityNotice(from, to),
      link: { app: 'admin', screen: 'audit', params: { activity } },
    }, { dedupeKey: deliveryKey(id, to), db: tx });
    const outcome = sent ? 'delivered' : 'skipped';
    await tx.activityDelivery.update({ where: { id }, data: { lastAt: now, nextAt, outcome } });
    return outcome;
  }, { timeout: 15000 })));
}

export async function runActivityDeliveries(now = new Date()) {
  const due = await outsideTenant('company activity: due schedule identifiers', () => db.activityDelivery.findMany({
    where: { enabled: true, nextAt: { lte: now } }, orderBy: [{ nextAt: 'asc' }, { id: 'asc' }],
    select: { id: true, orgId: true },
  }));
  let failures = 0;
  let delivered = 0;
  for (const item of due) {
    try { if (await deliverActivity(item.orgId, item.id, now) === 'delivered') delivered++; }
    catch { failures++; }
  }
  if (failures) throw new Error('Some company activity reminders could not be checked.');
  return delivered;
}

export function startActivityDeliveries() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const tick = () => exclusive('workspace.activity', leaseFor(interval), () => runActivityDeliveries(), { idempotent: true })
    .catch(() => console.error('[workspace.activity] Delivery check failed'));
  registerJob('startActivityDeliveries', tick, interval);
  setInterval(tick, interval).unref();
  setTimeout(tick, 120000).unref();
}
