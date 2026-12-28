import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '../generated/platform/index.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { withFreshAccess } from '../utils/accessCache.js';
import { activityKind } from '../services/workspace/activityNotice.js';
import { activityRecipientLimit, verifyActivityLinks, scheduleStatus, activitySlot, canDeliver, reportMember, reportRecipients, scheduleInput } from '../services/workspace/activityDelivery.js';

export const activityDeliveryRouter = Router();
const path = '/orgs/:orgId/activity-deliveries';
const denied = { error: 'Company membership and current branch activity access are required.' };
class ScheduleConflict extends Error {}
const changed = { error: 'The schedule changed. Refresh before making another change.' };
activityDeliveryRouter.use(path, (_req, _res, next) => withFreshAccess(() => next()), requireAuth, requireTenantContext,
  requirePermission('SETTINGS', PermissionAction.VIEW, 'Audit trail'), (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.params.orgId !== req.tenant!.orgId || req.tenant!.supportGrant) return res.status(403).json(denied);
    next();
  });

activityDeliveryRouter.get('/orgs/:orgId/activity-deliveries', async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const id = req.auth!.userId;
  const branchId = String(req.query.branchId ?? '');
  const scope = { accountId, orgId, branchId };
  const me = await reportMember(scope, id);
  if (!me) return res.status(403).json(denied);
  const recipients = [{ id, name: me.name }];
  // Never offer a company directory to a viewer. A branch administrator
  // can select only current internal members with this report permission.
  if (me.admin) recipients.push(...await reportRecipients(scope, id));
  const schedules = await db.activityDelivery.findMany({
    where: { ...scope, OR: [{ creatorId: id }, { recipientId: id }] },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, creatorId: true, recipientId: true, cadence: true, enabled: true, nextAt: true, lastAt: true, outcome: true, filters: true, updatedAt: true },
  });
  const reminders = await verifyActivityLinks(scope, schedules, id);
  const now = new Date();
  const periods = Object.fromEntries((['daily', 'weekly', 'monthly'] as const).map(interval => {
    const { nextAt } = activitySlot(interval, now);
    const { from, to } = activitySlot(interval, nextAt);
    return [interval, { nextAt, from, to }];
  }));
  const mute = await db.notificationMute.findFirst({ where: { accountId, orgId, userId: id, kind: activityKind }, select: { id: true } });
  res.json({ orgId, branchId, me: id, admin: me.admin, recipients, periods, recipientLimit: me.admin ? activityRecipientLimit : 1, checkedAt: now, muted: Boolean(mute),
    schedules: schedules.map(row => {
      const status = scheduleStatus(row, now);
      const until = reminders.get(row.id);
      // A later due period must never be labelled with yesterday's reminder.
      return { ...row, ...status, ...(!status.due && until && until > now ? { reminderAt: until } : {}) };
    }) });
});

activityDeliveryRouter.post('/orgs/:orgId/activity-deliveries', async (req, res) => {
  const parsed = scheduleInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a branch, recipient, interval and valid report filters.' });
  const { accountId, orgId } = req.tenant!;
  const { branchId, cadence, filters, reviewedNextAt } = parsed.data;
  const creatorId = req.auth!.userId;
  const targets = 'recipients' in parsed.data ? parsed.data.recipients : [parsed.data];
  const ids = targets.map(t => t.recipientId);
  const scope = { accountId, orgId, branchId };
  if (!await canDeliver(scope, creatorId, ids)) return res.status(403).json(denied);
  const { nextAt } = activitySlot(cadence, new Date());
  if (reviewedNextAt && Date.parse(reviewedNextAt) !== +nextAt) {
    return res.status(409).json({ error: 'The first report date has changed. Review the new dates before saving.' });
  }
  // Acquire rows in a consistent order for overlapping selections. Any
  // conflicting replacement must undo all the other changes in this review.
  const people = [...new Set([creatorId, ...ids])];
  // A replacement (including a restart) starts at the reviewed check.
  // Existing notifications keep their own dates and filters.
  const data = { filters, enabled: true, nextAt, lastAt: null, outcome: null };
  try {
    const saved = await db.$transaction(async tx => {
      const current = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "UserBranchMembership"
        WHERE "accountId"=${accountId} AND "orgId"=${orgId} AND "branchId"=${branchId}
          AND "userId" IN (${Prisma.join(people)}) ORDER BY id FOR SHARE`;
      if (current.length !== people.length) return false;
      for (const { recipientId, replace } of targets.sort((a, b) => a.recipientId.localeCompare(b.recipientId))) {
        const key = { ...scope, recipientId, creatorId, cadence };
        const result = replace
          ? await tx.activityDelivery.updateMany({ where: { ...key, id: replace.id, updatedAt: new Date(replace.updatedAt) }, data })
          : await tx.activityDelivery.createMany({ data: [{ ...key, ...data }], skipDuplicates: true });
        if (!result.count) throw new ScheduleConflict();
      }
      return true;
    }, { timeout: 15000 });
    if (!saved) return res.status(403).json(denied);
  } catch (error) {
    if (error instanceof ScheduleConflict) return res.status(409).json(changed);
    throw error;
  }
  res.json({ scheduled: true, nextAt, count: targets.length });
});

activityDeliveryRouter.post('/orgs/:orgId/activity-deliveries/:id/pause', async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const id = req.auth!.userId;
  const input = z.object({ branchId: z.string().min(1), updatedAt: z.iso.datetime() }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Select a current schedule.' });
  const scope = { accountId, orgId, branchId: input.data.branchId };
  if (!await reportMember(scope, id)) return res.status(403).json(denied);
  const result = await db.activityDelivery.updateMany({
    where: { ...scope, id: String(req.params.id), enabled: true, updatedAt: new Date(input.data.updatedAt), OR: [{ creatorId: id }, { recipientId: id }] },
    data: { enabled: false },
  });
  if (!result.count) return res.status(409).json(changed);
  res.json({ paused: true });
});
