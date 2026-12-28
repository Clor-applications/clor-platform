import { platformPrisma as db, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { withInvitationDelivery } from '../invitationDelivery.js';
import { istDate, dayWords } from '../../utils/istDate.js';
import { sendNotice, type Notice } from '../notifications.js';
import { isSampleOrg } from '../sampleIdentity.js';
import { automation, automationHistory, automationVersions, AutomationError, companyUsers, ownerUsers, recipientUsers, withCurrentRule,
  type Setting } from '../people/engagement/automations.js';

export const reminderRules = ['workspace.invitationWaiting', 'workspace.outsideAccessEnding'] as const;
type Rule = typeof reminderRules[number];
type Scope = { accountId: string; orgId: string };
type Target = { subjectId: string; dedupeKey: string; recipientId: string };
const deliveryAdvice = {
  stopped: 'Email stopped. Check the address and ask Support to check delivery.',
  unknown: 'Delivery unconfirmed. Check with the recipient before requesting a new link.',
  waiting: 'Delivery pending. Refresh invitations before requesting a new link.',
  sent: 'Sent to the email service. Check with the recipient and ask them to look in spam.',
};
type Candidate = Target & { notice: Notice; delivery?: keyof typeof deliveryAdvice };
const day = 86400000;
const limit = 3;
const daysWord = (n: number) => n + (n === 1 ? ' day' : ' days');

function includesCompany(grants: string, orgId: string) {
  try {
    const parsed = JSON.parse(grants);
    return Array.isArray(parsed) && parsed.some(g => g?.orgId === orgId);
  } catch { return false; }
}

async function names(orgId: string, ids: string[]) {
  return new Map((await companyUsers(orgId, [...new Set(ids)])).map(u => [u.id, u.fullName]));
}

// Use the same company and date checks for preview, the morning job and a retry.
// The platform transaction locks the subject before requesting one fresh match.
async function candidates(scope: Scope, rule: Rule, setting: Setting, now: Date, client: PlatformDb = db, id?: string) {
  const { accountId, orgId } = scope;
  const days = setting.n!;
  const rows: Candidate[] = [];
  if (rule === reminderRules[0]) {
    const pending = await client.accountInvitation.findMany({
      where: { accountId, id, status: 'PENDING', expiresAt: { gt: now }, lastSentAt: { lte: new Date(+now - days * day) } },
      select: { id: true, email: true, grants: true, invitedByUserId: true, sendCount: true, expiresAt: true },
      orderBy: { expiresAt: 'asc' },
    });
    const waiting = pending.filter(i => includesCompany(i.grants, orgId));
    if (!waiting.length) return rows;
    // Account invitations have no per-company outbox entry. Look up only
    // current issues granted to this company, after checking the grant.
    const issues = await outsideTenant('reminders: delivery status for this company’s account invitations', () =>
      withInvitationDelivery(accountId, waiting));
    const active = await names(orgId, waiting.map(i => i.invitedByUserId));
    let owners: string[] | undefined;
    for (const i of issues) {
      const ids = active.has(i.invitedByUserId) ? [i.invitedByUserId] : (owners ??= await ownerUsers(accountId, orgId));
      for (const recipientId of ids) rows.push({
        subjectId: i.id, recipientId, delivery: i.delivery, dedupeKey: 'invitation-waiting:' + i.id + ':' + i.sendCount,
        notice: { kind: 'workspace.invitation_waiting', title: i.email + ' has not accepted the invitation yet',
          body: deliveryAdvice[i.delivery] + ' The link expires on ' + dayWords(istDate(i.expiresAt)) + '.',
          link: { app: 'admin', screen: 'invitations' } },
      });
    }
  } else {
    const grants = await client.outsideAccess.findMany({ where: { ...scope, id, status: 'ACTIVE',
      expiresAt: { gt: now, lte: new Date(+now + days * day) } }, select: { id: true, userId: true, expiresAt: true }, orderBy: { expiresAt: 'asc' } });
    if (!grants.length) return rows;
    const ids = await recipientUsers(scope, setting.to, { fallback: ['OWNER'] });
    const who = await names(orgId, grants.map(g => g.userId));
    for (const grant of grants) {
      const on = istDate(grant.expiresAt!);
      const left = Math.max(1, Math.ceil((+grant.expiresAt! - +now) / day));
      for (const recipientId of ids) rows.push({
        subjectId: grant.id, recipientId, dedupeKey: 'outside-access-ending:' + grant.id + ':' + on,
        notice: { kind: 'workspace.outside_access_ending', title: (who.get(grant.userId) || 'An accountant') + '’s access ends in ' + daysWord(left),
          body: 'Access stops on ' + dayWords(on) + ' at ' + grant.expiresAt!.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST. Check whether their work is finished before extending access.',
          link: { app: 'admin', screen: 'outsideAccess', params: { grant: grant.id } } },
      });
    }
  }
  return rows;
}

const identity = (t: Pick<Target, 'recipientId' | 'dedupeKey'>) => t.recipientId + '/' + t.dedupeKey;

export async function planReminders(scope: Scope, rule: Rule, now: Date, draft?: { n: number; to?: string[] }) {
  const saved = await automation(scope.orgId, rule);
  const setting = { ...saved, ...draft };
  const rows = await candidates(scope, rule, setting, now);
  const keys = [...new Set(rows.map(r => r.dedupeKey))];
  const [past, sent, muted, sample] = await Promise.all([
    db.workspaceReminder.findMany({ where: { ...scope, rule, OR: [{ dedupeKey: { in: keys } }, { status: 'FAILED', attempts: { lt: limit } }] } }),
    db.notification.findMany({ where: { ...scope, dedupeKey: { in: keys } }, select: { userId: true, dedupeKey: true } }),
    db.notificationMute.findMany({ where: { orgId: scope.orgId, kind: rows[0]?.notice.kind ?? '' }, select: { userId: true } }),
    isSampleOrg(scope.orgId),
  ]);
  const previous = new Map(past.map(p => [identity(p), p]));
  const notified = new Set(sent.map(s => identity({ recipientId: s.userId, dedupeKey: s.dedupeKey! })));
  const mutedIds = new Set(muted.map(m => m.userId));
  const skips = { notified: 0, muted: 0, exhausted: 0, sample: 0 };
  const ready = rows.filter(r => {
    const p = previous.get(identity(r));
    if (notified.has(identity(r)) || p?.status === 'SENT') { skips.notified++; return false; }
    if (p && p.attempts >= limit) { skips.exhausted++; return false; }
    if (sample) { skips.sample++; return false; }
    if (mutedIds.has(r.recipientId)) { skips.muted++; return false; }
    return true;
  });
  // Recheck failed records that have disappeared from the candidate list too.
  const pending = new Map<string, Target>(past.filter(p => p.status === 'FAILED' && p.attempts < limit).map(p => [identity(p), p]));
  for (const r of ready) pending.set(identity(r), r);
  return { ready, pending: [...pending.values()], skips, version: saved.version ?? 0, on: saved.on };
}

type Retry = { actor: string; attempts: number; id: string };
const stale = () => new AutomationError('The rule or notice changed. Refresh before trying again.', 409);

export async function deliverReminder(scope: Scope, rule: Rule, version: number, target: Target, now: Date, retry?: Retry) {
  const { accountId, orgId } = scope;
  const { recipientId, dedupeKey, subjectId } = target;
  const key = { orgId_recipientId_dedupeKey: { orgId, recipientId, dedupeKey } };
  return withCurrentRule(orgId, rule, async current => {
    const previous = await db.workspaceReminder.findUnique({ where: key });
    if (retry && (!current.on || current.version !== version || previous?.id !== retry.id || previous.status !== 'FAILED'
      || previous.attempts !== retry.attempts || previous.version !== version)) throw stale();
    if (previous?.status === 'SENT' || (previous?.attempts ?? 0) >= limit) {
      if (retry) throw stale();
      return { status: 'SKIPPED', reason: 'Already processed.' };
    }
    const data = { ...scope, rule, version, subjectId, recipientId, dedupeKey, retriedBy: retry?.actor ?? null };
    const attempts = previous?.attempts ?? 0;
    const log = async (tx: PlatformDb, status: string, reason: string) => {
      const entry = { ...data, status, reason, attempts: attempts + (status === 'SKIPPED' ? 0 : 1) };
      await tx.workspaceReminder.upsert({ where: key, create: entry, update: entry });
      return { status, reason };
    };
    if (!current.on) return log(db, 'SKIPPED', 'The rule was paused.');
    if (current.version !== version) return log(db, 'SKIPPED', 'The rule changed after this check started.');
    try {
      return await db.$transaction(async tx => {
        const available = await tx.org.count({ where: { id: orgId, accountId, archivedAt: null, account: { suspendedAt: null } } });
        if (!available) return log(tx, 'SKIPPED', 'The company is archived or its account is suspended.');
        if (rule === reminderRules[0]) {
          const [row] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "AccountInvitation" WHERE id=${subjectId} AND "accountId"=${accountId} FOR UPDATE`;
          if (row?.status === 'ACCEPTED') return log(tx, 'SKIPPED', 'The invitation was accepted.');
        } else {
          await tx.$queryRaw`SELECT id FROM "OutsideAccess" WHERE id=${subjectId} AND "orgId"=${orgId} AND "accountId"=${accountId} FOR UPDATE`;
        }
        const matches = await candidates(scope, rule, current, now, tx, subjectId);
        const fresh = matches.find(m => identity(m) === identity(target));
        if (!fresh) return log(tx, 'SKIPPED', rule === reminderRules[0]
          ? 'The invitation expired, was replaced or no longer has this recipient.'
          : 'Access ended, the end date changed or the recipient changed.');
        const count = await sendNotice(accountId, orgId, [recipientId], fresh.notice, { dedupeKey, db: tx });
        return count ? log(tx, 'SENT', 'Posted in the app.') : log(tx, 'SKIPPED', 'Already posted, muted or a sample company.');
      });
    } catch {
      // The notice and success record roll back together. Do not store exception text or addresses.
      return log(db, 'FAILED', 'Could not post the notice. Check the recipient and try again.');
    }
  });
}

export async function runReminders(scope: Scope, rule: Rule, now: Date) {
  const plan = await planReminders(scope, rule, now);
  let count = 0, failed = 0;
  const told = new Set<string>();
  for (const row of plan.pending) {
    const result = await deliverReminder(scope, rule, plan.version, row, now);
    if (result.status === 'SENT') { count++; told.add(row.recipientId); }
    if (result.status === 'FAILED') failed++;
  }
  return { count, failed, recipients: [...(await names(scope.orgId, [...told])).values()] };
}

export async function previewReminders(scope: Scope, rule: Rule, draft: { n: number; to?: string[] }) {
  if (draft.to && (rule === reminderRules[0] || draft.to.some(x => x !== 'OWNER' && !/^PERSON:.+$/.test(x))))
    throw new AutomationError('Choose the owner or a current company member.');
  const chosen = draft.to?.filter(t => t.startsWith('PERSON:')).map(t => t.slice(7)) ?? [];
  if (chosen.length && (await names(scope.orgId, chosen)).size !== new Set(chosen).size)
    throw new AutomationError('Choose a current company member.');
  const { ready, skips, version } = await planReminders(scope, rule, new Date(), draft);
  // These counts are per notice, including fallback owners. Prioritise
  // problems in the preview without changing the morning delivery order.
  const invitationDelivery = { stopped: 0, unknown: 0, waiting: 0, sent: 0 };
  if (rule === reminderRules[0]) {
    const priority = { stopped: 0, unknown: 1, waiting: 2, sent: 3 };
    for (const row of ready) invitationDelivery[row.delivery!]++;
    ready.sort((a, b) => priority[a.delivery!] - priority[b.delivery!]);
  }
  const sample = ready.slice(0, 10);
  const who = await names(scope.orgId, sample.map(c => c.recipientId));
  const org = await db.org.findFirstOrThrow({ where: { accountId: scope.accountId, id: scope.orgId }, select: { name: true } });
  return { version, company: org.name, total: ready.length, skips, ...(rule === reminderRules[0] && { invitationDelivery }), sample: sample.map(r => ({
    recipient: who.get(r.recipientId) || 'Company administrator', title: r.notice.title, body: r.notice.body,
  })) };
}

export async function reminderActivity(scope: Scope, rule: Rule) {
  const [rows, versions, current, history] = await Promise.all([
    db.workspaceReminder.findMany({ where: { ...scope, rule }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 50 }),
    automationVersions(scope.orgId, rule), automation(scope.orgId, rule), automationHistory(scope.orgId, rule),
  ]);
  // Resolve only records that still belong to this company. Keep addresses
  // and message content out of the permanent delivery log.
  const ids = [...new Set(rows.map(r => r.subjectId))];
  const subjects = new Map<string, string>();
  if (rule === reminderRules[0]) {
    const invitations = await db.accountInvitation.findMany({ where: { accountId: scope.accountId, id: { in: ids } },
      select: { id: true, grants: true, email: true } });
    for (const i of invitations) if (includesCompany(i.grants, scope.orgId)) subjects.set(i.id, i.email);
  } else {
    const grants = await db.outsideAccess.findMany({ where: { ...scope, id: { in: ids } }, select: { id: true, userId: true } });
    const who = await names(scope.orgId, grants.map(g => g.userId));
    for (const g of grants) subjects.set(g.id, who.get(g.userId) || 'Former accountant');
  }
  const labels = await names(scope.orgId, [...rows.map(r => r.recipientId), ...versions.flatMap(v => v.to ?? []).map(t => t.slice(7)).filter(Boolean)]);
  return {
    history,
    versions: versions.map(v => ({ ...v, to: v.to?.map(t => t === 'OWNER' ? 'Owner' : labels.get(t.slice(7)) || 'Former member') })),
    actions: rows.map(r => ({ id: r.id, subject: subjects.get(r.subjectId) || 'Record no longer available',
      recipient: labels.get(r.recipientId) || 'Former member', status: r.status, reason: r.reason,
      attempts: r.attempts, at: r.updatedAt, version: r.version, manual: Boolean(r.retriedBy),
      retryable: current.on && r.status === 'FAILED' && r.attempts < limit && current.version === r.version })),
  };
}

export async function retryReminder(scope: Scope, rule: Rule, retry: Retry) {
  const target = await db.workspaceReminder.findFirst({ where: { ...scope, rule, id: retry.id } });
  if (!target) throw new AutomationError('No such reminder for this company.', 404);
  // Manual retries have their own log. Creating a daily run here would
  // consume the scheduler's claim and skip other notices due this morning.
  return deliverReminder(scope, rule, target.version, target, new Date(), retry);
}
