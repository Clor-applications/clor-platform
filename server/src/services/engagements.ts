import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { ROLE_PRESETS } from '../constants/permissionCatalog.js';
import { ensureDefaultRoles } from './defaultRoles.js';
import { OUTSIDE_APPS, grantOutsideAccess } from './outsideAccess.js';
import { notifyUsers, usersWithPermission } from './notifications.js';
import { sendTemplate } from './mailer.js';
import { exclusive, leaseFor } from './jobLease.js';
import { registerJob } from './jobRegistry.js';
import { dateWords } from '../utils/istDate.js';
import { createHash } from 'node:crypto';
import { fileStore, keyFor } from './fileStore.js';
import { sniffMime } from './fileType.js';

/**
 * Client-approved engagements: a CA firm (the firm's own account) asks to
 * work in a client company; the client's owner approves or declines. On
 * approval the firm's named people reach the company with the Accountant role,
 * through OutsideAccess rows this engagement owns. OutsideAccess stays the
 * only gate (middleware/tenantContext.ts); every change here keeps the two in
 * step.
 *
 * Plan: docs/plans/2026-12-08-1500-feat-client-engagements-plan.md (U1).
 */

export class EngagementError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Who decides for the client company: whoever may manage its users. */
export const CLIENT_DECIDES = 'SETTINGS::Users::EDIT';
const OPEN = ['REQUESTED', 'ACTIVE'];

const clean = {
  apps(v: unknown) {
    if (v == null) return null;
    if (!Array.isArray(v)) throw new EngagementError(400, 'Apps must be a list.');
    const list = [...new Set(v.map(String))];
    const bad = list.filter((a) => !(OUTSIDE_APPS as readonly string[]).includes(a));
    if (bad.length) throw new EngagementError(400, `No such app: ${bad.join(', ')}.`);
    if (!list.length) throw new EngagementError(400, 'Choose at least one app.');
    return list.join(',');
  },
  date(v: unknown, what: string) {
    if (v == null || v === '') return null;
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new EngagementError(400, `${what} is not a date.`);
    return d;
  },
  endsAt(v: unknown, now: Date) {
    const d = clean.date(v, 'The end date');
    if (d && d <= now) throw new EngagementError(400, 'The end date must be in the future.');
    return d;
  },
  documents(v: unknown) {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new EngagementError(400, 'Documents must be a list.');
    const names = [...new Set(v.map((d) => String(d ?? '').trim()).filter(Boolean))];
    if (names.length > 50) throw new EngagementError(400, 'Ask for at most 50 documents at a time.');
    return names.map((n) => n.slice(0, 200));
  },
  note(v: unknown) {
    return v == null ? null : String(v).trim().slice(0, 1000) || null;
  },
};

/** The firm's people named on a request: each must belong to the firm's own account. */
async function firmPeople(firmAccountId: string, userIds: unknown) {
  if (!Array.isArray(userIds) || !userIds.length) throw new EngagementError(400, 'Name at least one person from your firm.');
  const ids = [...new Set(userIds.map(String))];
  const users = await outsideTenant('engagements: the firm people named on a request', () =>
    platformPrisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, accountId: true } })
  );
  const ours = new Set(users.filter((u) => u.accountId === firmAccountId).map((u) => u.id));
  const strangers = ids.filter((id) => !ours.has(id));
  if (strangers.length) throw new EngagementError(400, 'Only people from your own firm can be named on a request.');
  return ids;
}

/**
 * The client company a request goes to: found by its owner's email, and by
 * company name when that owner's account has several. An email with no CLOR
 * sign-in is a new client: they start through client start, not here.
 */
async function findClient(ownerEmail: unknown, companyName: unknown) {
  const email = String(ownerEmail ?? '').trim().toLowerCase();
  if (!email || !email.includes('@')) throw new EngagementError(400, 'Enter the email of the client company owner.');
  return outsideTenant('engagements: find the client company a CA asks to work in', async () => {
    const owner = await platformPrisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, accountId: true } });
    if (!owner) {
      throw new EngagementError(404, 'Nobody uses CLOR with that email yet. Start their company for them from Company setups instead.', 'NO_CLIENT_SIGN_IN');
    }
    const orgs = await platformPrisma.org.findMany({ where: { accountId: owner.accountId }, select: { id: true, name: true } });
    const name = String(companyName ?? '').trim().toLowerCase();
    const matches = orgs.length === 1 && !name ? orgs : orgs.filter((o) => o.name.trim().toLowerCase() === name);
    if (matches.length !== 1) {
      throw new EngagementError(400, orgs.length > 1 && !name ? 'That owner has more than one company. Enter the company name too.' : 'No company by that name belongs to that owner.', 'WHICH_COMPANY');
    }
    const deciders = await usersWithPermission(owner.accountId, matches[0].id, CLIENT_DECIDES);
    if (!deciders.includes(owner.id)) throw new EngagementError(400, 'That person cannot let a firm into this company. Ask for the owner\'s email.', 'NOT_OWNER');
    return { accountId: owner.accountId, orgId: matches[0].id, ownerUserId: owner.id };
  });
}

/** Let one firm person in: membership, the Accountant role (never Owner), and outside access tied to the engagement. */
export async function admitOutsider(t: {
  accountId: string;
  orgId: string;
  userId: string;
  homeAccountId: string;
  byUserId: string;
  apps: string | null;
  expiresAt?: Date | null;
  engagementId?: string | null;
}) {
  await runInTenant(t.orgId, async () => {
    const branch = await platformPrisma.branch.findFirst({ where: { orgId: t.orgId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    await platformPrisma.userOrgMembership.upsert({
      where: { accountId_orgId_userId: { accountId: t.accountId, orgId: t.orgId, userId: t.userId } },
      update: {},
      create: { accountId: t.accountId, orgId: t.orgId, userId: t.userId },
    });
    if (branch) {
      await platformPrisma.userBranchMembership.upsert({
        where: { accountId_orgId_branchId_userId: { accountId: t.accountId, orgId: t.orgId, branchId: branch.id, userId: t.userId } },
        update: {},
        create: { accountId: t.accountId, orgId: t.orgId, branchId: branch.id, userId: t.userId },
      });
    }
    /* The standard Accountant role, never Owner: the client owns the company and can narrow or widen it from the users screen. */
    await ensureDefaultRoles(t.accountId, t.orgId, t.byUserId);
    const accountant = await platformPrisma.role.findFirst({
      where: { accountId: t.accountId, orgId: t.orgId, branchId: null, name: ROLE_PRESETS.ACCOUNTANT.label },
      select: { id: true },
    });
    if (accountant) {
      await platformPrisma.userRoleAssignment
        .create({ data: { accountId: t.accountId, orgId: t.orgId, branchId: null, userId: t.userId, roleId: accountant.id, createdByUserId: t.byUserId } })
        .catch((err: any) => {
          if (String(err?.code || '') !== 'P2002') throw err;
        });
    }
    await grantOutsideAccess({
      accountId: t.accountId,
      orgId: t.orgId,
      userId: t.userId,
      homeAccountId: t.homeAccountId,
      byUserId: t.byUserId,
      apps: t.apps ? t.apps.split(',') : null,
      expiresAt: t.expiresAt ?? null,
    });
    await platformPrisma.outsideAccess.update({ where: { orgId_userId: { orgId: t.orgId, userId: t.userId } }, data: { engagementId: t.engagementId ?? null } });
  });
}

/**
 * An administrator adding an outside accountant from the users screen is the
 * client's approval: tie the grant to the firm's open engagement, starting an
 * approved one when there is none, so every outside person sits in one.
 */
export async function joinEngagementFromInvite(t: { accountId: string; orgId: string; userId: string; homeAccountId: string; byUserId: string }) {
  await runInTenant(t.orgId, async () => {
    const grant = await platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: t.orgId, userId: t.userId } } });
    if (!grant || grant.status !== 'ACTIVE') return;
    let eng = await platformPrisma.engagement.findFirst({
      where: { orgId: t.orgId, firmAccountId: t.homeAccountId, status: { in: ['REQUESTED', 'ACTIVE'] } },
      select: { id: true, status: true },
    });
    if (!eng) {
      const now = new Date();
      eng = await platformPrisma.engagement.create({
        data: {
          accountId: t.accountId, orgId: t.orgId, firmAccountId: t.homeAccountId, requestedByUserId: t.byUserId,
          status: 'ACTIVE', apps: grant.apps, endsAt: grant.expiresAt, note: 'Added from the users screen',
          approvedByUserId: t.byUserId, approvedAt: now, decidedAt: now,
        },
        select: { id: true, status: true },
      });
    }
    await platformPrisma.engagementMember.upsert({
      where: { engagementId_userId: { engagementId: eng.id, userId: t.userId } },
      update: { removedAt: null, removedByUserId: null },
      create: { engagementId: eng.id, orgId: t.orgId, userId: t.userId, addedByUserId: t.byUserId },
    });
    if (eng.status === 'ACTIVE') {
      await platformPrisma.outsideAccess.update({ where: { orgId_userId: { orgId: t.orgId, userId: t.userId } }, data: { engagementId: eng.id } });
    }
  });
}

/** End one person's access that this engagement gave; leaves anyone let in some other way alone. */
async function closeAccess(orgId: string, engagementId: string, userIds: string[], byUserId: string, reason: string) {
  if (!userIds.length) return;
  await platformPrisma.outsideAccess.updateMany({
    where: { orgId, engagementId, userId: { in: userIds }, status: { not: 'REVOKED' } },
    data: { status: 'REVOKED', endedByUserId: byUserId, endedAt: new Date(), reason },
  });
}

export async function firmName(firmAccountId: string) {
  return outsideTenant('engagements: the firm\'s name for the client', async () => {
    const org = await platformPrisma.org.findFirst({ where: { accountId: firmAccountId }, orderBy: { createdAt: 'asc' }, select: { name: true } });
    return org?.name || 'A CA firm';
  });
}

export const link = (id: string) => ({ app: 'admin', screen: 'engagements', params: { id } });
const openUrl = () => `${process.env.APP_URL || 'http://localhost:5173'}/admin/engagements`;

/** The bell and an email, to each person: every engagement event reaches both sides by both. Run in that company's scope. */
export async function tell(accountId: string, orgId: string, userIds: string[], notice: { kind: string; title: string; body?: string | null; link?: any }) {
  if (!userIds.length) return;
  await notifyUsers(accountId, orgId, userIds, notice);
  const people = await outsideTenant('engagements: email addresses for a notice', () => platformPrisma.user.findMany({ where: { id: { in: userIds } }, select: { email: true, fullName: true } }));
  for (const u of people) {
    if (!u.email) continue;
    await sendTemplate({ templateKey: 'engagement.notice', to: u.email, toName: u.fullName || undefined, accountId, orgId, relatedType: 'Engagement', transactional: true, data: { title: notice.title, detail: notice.body || '', openUrl: openUrl() } });
  }
}

/**
 * The firm asks to work in a client company. A second request from the same
 * firm while one is open becomes a change to that engagement, for the owner
 * to decide.
 */
export async function requestEngagement(firm: { accountId: string; userId: string }, input: {
  ownerEmail?: unknown;
  companyName?: unknown;
  userIds?: unknown;
  apps?: unknown;
  periodFrom?: unknown;
  periodTo?: unknown;
  endsAt?: unknown;
  documents?: unknown;
  note?: unknown;
}, now = new Date()) {
  const terms = {
    apps: clean.apps(input.apps),
    periodFrom: clean.date(input.periodFrom, 'The start of the period'),
    periodTo: clean.date(input.periodTo, 'The end of the period'),
    endsAt: clean.endsAt(input.endsAt, now),
    note: clean.note(input.note),
  };
  if (terms.periodFrom && terms.periodTo && terms.periodFrom > terms.periodTo) throw new EngagementError(400, 'The period ends before it starts.');
  const documents = clean.documents(input.documents);
  const people = await firmPeople(firm.accountId, input.userIds);
  const client = await findClient(input.ownerEmail, input.companyName);
  if (client.accountId === firm.accountId) throw new EngagementError(400, 'That company is your own. Engagements are for client companies.');

  const created = await runInTenant(client.orgId, async () => {
    const open = await platformPrisma.engagement.findFirst({ where: { orgId: client.orgId, firmAccountId: firm.accountId, status: { in: OPEN } } });
    if (open) {
      const change = await platformPrisma.engagementChange.create({
        data: { engagementId: open.id, orgId: client.orgId, kind: 'TERMS', payload: { ...terms, userIds: people, documents } as any, askedByUserId: firm.userId },
      });
      return { engagement: open, change };
    }
    try {
      const engagement = await platformPrisma.engagement.create({
        data: {
          accountId: client.accountId,
          orgId: client.orgId,
          firmAccountId: firm.accountId,
          requestedByUserId: firm.userId,
          ...terms,
          members: { create: people.map((userId) => ({ orgId: client.orgId, userId, addedByUserId: firm.userId })) },
          documents: { create: documents.map((name) => ({ orgId: client.orgId, name })) },
        },
      });
      return { engagement, change: null };
    } catch (err: any) {
      if (String(err?.code || '') === 'P2002') throw new EngagementError(409, 'Your firm already has an open request with this company. Refresh and try again.', 'ALREADY_OPEN');
      throw err;
    }
  });

  const name = await firmName(firm.accountId);
  await runInTenant(client.orgId, () => tell(client.accountId, client.orgId, [client.ownerUserId], {
    kind: created.change ? 'engagement.change' : 'engagement.request',
    title: created.change ? `${name} asks to change its engagement` : `${name} asks to work in your company`,
    body: 'Open it to see who, which apps and until when, then approve or decline.',
    link: link(created.engagement.id),
  }));
  return { id: created.engagement.id, changeId: created.change?.id ?? null };
}

async function loadForClient(orgId: string, id: string) {
  const e = await platformPrisma.engagement.findFirst({ where: { id, orgId }, include: { members: true } });
  if (!e) throw new EngagementError(404, 'No such engagement.');
  return e;
}

/** Move status only if it is still what was read: two owners deciding at once get a 409, not a double grant. */
async function claim(id: string, from: string, data: Record<string, unknown>) {
  const r = await platformPrisma.engagement.updateMany({ where: { id, status: from }, data });
  if (!r.count) throw new EngagementError(409, 'Someone changed this engagement a moment ago. Refresh to see it as it is now.', 'ENGAGEMENT_CHANGED');
}

async function tellFirm(e: { firmAccountId: string; requestedByUserId: string }, notice: { kind: string; title: string; body?: string }) {
  /* Read from the firm's side, whatever company scope the caller is in. */
  const firmOrg = await outsideTenant('engagements: the firm company to notify', () =>
    platformPrisma.org.findFirst({ where: { accountId: e.firmAccountId }, orderBy: { createdAt: 'asc' }, select: { id: true } })
  );
  if (firmOrg) await runInTenant(firmOrg.id, () => tell(e.firmAccountId, firmOrg.id, [e.requestedByUserId], { ...notice, link: { app: 'admin', screen: 'engagements' } }));
}

async function companyName(orgId: string) {
  const org = await platformPrisma.org.findUnique({ where: { id: orgId }, select: { name: true } });
  return org?.name || 'The client';
}

/** Run in the client company's scope. */
export async function approveEngagement(orgId: string, id: string, byUserId: string, now = new Date()) {
  const e = await loadForClient(orgId, id);
  if (e.status !== 'REQUESTED') throw new EngagementError(409, 'This request has already been decided.');
  if (e.endsAt && e.endsAt <= now) throw new EngagementError(409, 'The end date on this request has passed. Ask the firm to send a new one.');
  await claim(e.id, 'REQUESTED', { status: 'ACTIVE', approvedByUserId: byUserId, approvedAt: now, decidedAt: now });
  for (const m of e.members.filter((x) => !x.removedAt)) {
    await admitOutsider({ accountId: e.accountId, orgId, userId: m.userId, homeAccountId: e.firmAccountId, byUserId, apps: e.apps, expiresAt: e.endsAt, engagementId: e.id });
  }
  await tellFirm(e, { kind: 'engagement.approved', title: `${await companyName(orgId)} approved your engagement` });
}

export async function declineEngagement(orgId: string, id: string, byUserId: string, reason?: unknown, now = new Date()) {
  const e = await loadForClient(orgId, id);
  if (e.status !== 'REQUESTED') throw new EngagementError(409, 'This request has already been decided.');
  await claim(e.id, 'REQUESTED', { status: 'DECLINED', decidedAt: now, endedByUserId: byUserId, endReason: clean.note(reason) });
  await tellFirm(e, { kind: 'engagement.declined', title: `${await companyName(orgId)} declined your engagement` });
}

/** The client ends it, or the firm withdraws it. Every person's access goes at once. */
export async function endEngagement(orgId: string, id: string, byUserId: string, reason?: unknown, now = new Date()) {
  const e = await loadForClient(orgId, id);
  if (!OPEN.includes(e.status)) throw new EngagementError(409, 'This engagement has already ended.');
  const ended = e.status === 'ACTIVE';
  await claim(e.id, e.status, { status: ended ? 'ENDED' : 'CANCELLED', endedAt: now, endedByUserId: byUserId, endReason: clean.note(reason) });
  await closeAccess(orgId, e.id, e.members.map((m) => m.userId), byUserId, 'Engagement ended');
  if (!ended) return;
  const summary = await summarise(e.id, e.apps);
  await platformPrisma.engagement.update({ where: { id: e.id }, data: { summary: summary as any } });
  const words = summaryWords(summary);
  const deciders = await usersWithPermission(e.accountId, orgId, CLIENT_DECIDES);
  await tell(e.accountId, orgId, deciders, { kind: 'engagement.ended', title: `Your engagement with ${await firmName(e.firmAccountId)} has ended`, body: `Their access has stopped. ${words}`, link: link(e.id) });
  await tellFirm(e, { kind: 'engagement.ended', title: `Your engagement with ${await companyName(orgId)} has ended`, body: 'Your access to the company has stopped. You can send a renewal from Engagements.' });
}

const APP_OF: Array<[RegExp, string]> = [
  [/^(ACCOUNTING|BOOKS|LEDGER|INVOICE|SALES|PURCHASE|GST|BANK)/, 'accounting'],
  [/^(PAYROLL|SALARY|PAYSLIP)/, 'payroll'],
  [/^(ATTENDANCE|LEAVE|SHIFT|HOLIDAY)/, 'attendance'],
  [/^(PEOPLE|EMPLOYEE)/, 'people'],
];
const appOfEntity = (entity: string) => APP_OF.find(([re]) => re.test(entity.toUpperCase()))?.[1] || 'other';

type Summary = { apps: Record<string, { added: number; edited: number; deleted: number; other: number }>; quiet: string[]; total: number };

/**
 * What the firm changed, by app, from the audit lines tied to the engagement.
 * Only what the audit log records: an app with no lines is listed as "no
 * changes recorded", which may also mean the log does not cover that app yet.
 */
export async function summarise(engagementId: string, apps: string | null): Promise<Summary> {
  const rows = await platformPrisma.auditLog.groupBy({ by: ['entity', 'action'], where: { engagementId }, _count: { _all: true } });
  const out: Summary = { apps: {}, quiet: [], total: 0 };
  for (const r of rows) {
    const app = appOfEntity(r.entity);
    const a = (out.apps[app] ||= { added: 0, edited: 0, deleted: 0, other: 0 });
    const n = r._count._all;
    if (r.action === 'CREATE') a.added += n;
    else if (r.action === 'UPDATE') a.edited += n;
    else if (r.action === 'DELETE') a.deleted += n;
    else a.other += n;
    out.total += n;
  }
  const scope = apps ? apps.split(',') : [...OUTSIDE_APPS];
  out.quiet = scope.filter((a) => !out.apps[a]);
  return out;
}

const NAMES: Record<string, string> = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', other: 'Other' };
export function summaryWords(s: Summary) {
  if (!s.total) return 'No changes by the firm were recorded.';
  const parts = Object.entries(s.apps).map(([app, a]) => `${NAMES[app] || app}: ${[a.added && `${a.added} added`, a.edited && `${a.edited} edited`, a.deleted && `${a.deleted} deleted`, a.other && `${a.other} other`].filter(Boolean).join(', ')}`);
  const quiet = s.quiet.length ? ` No changes recorded in ${s.quiet.map((a) => NAMES[a] || a).join(', ')}.` : '';
  return `What the firm changed: ${parts.join('; ')}.${quiet}`;
}

/**
 * The firm asks to carry on. An engagement still running gets a new end date
 * (a change the owner approves); one that has ended becomes a fresh request
 * with the same people, apps and documents.
 */
export async function renewEngagement(firm: { accountId: string; userId: string }, id: string, input: { endsAt?: unknown }, now = new Date()) {
  const endsAt = clean.endsAt(input.endsAt, now);
  if (!endsAt) throw new EngagementError(400, 'Choose the new end date.');
  const e = await outsideTenant('engagements: the firm renews', () =>
    platformPrisma.engagement.findFirst({ where: { id, firmAccountId: firm.accountId }, include: { members: true, documents: true } })
  );
  if (!e) throw new EngagementError(404, 'No such engagement.');
  if (e.status === 'ACTIVE') {
    if (e.endsAt && endsAt <= e.endsAt) throw new EngagementError(400, 'The new end date must be after the current one.');
    const change = await runInTenant(e.orgId, () =>
      platformPrisma.engagementChange.create({ data: { engagementId: e.id, orgId: e.orgId, kind: 'TERMS', payload: { endsAt } as any, askedByUserId: firm.userId } })
    );
    const deciders = await runInTenant(e.orgId, () => usersWithPermission(e.accountId, e.orgId, CLIENT_DECIDES));
    await runInTenant(e.orgId, async () => tell(e.accountId, e.orgId, deciders, { kind: 'engagement.renew', title: `${await firmName(e.firmAccountId)} asks to carry on until ${dateWords(endsAt)}`, body: 'Approve it in one tap, or let the engagement end.', link: link(e.id) }));
    return { id: e.id, changeId: change.id };
  }
  if (e.status !== 'ENDED') throw new EngagementError(409, 'Only a running or ended engagement can be renewed.');
  const fresh = await runInTenant(e.orgId, async () => {
    try {
      return await platformPrisma.engagement.create({
        data: {
          accountId: e.accountId,
          orgId: e.orgId,
          firmAccountId: e.firmAccountId,
          requestedByUserId: firm.userId,
          apps: e.apps,
          endsAt,
          note: e.note,
          renewalOfId: e.id,
          members: { create: e.members.filter((m) => !m.removedAt).map((m) => ({ orgId: e.orgId, userId: m.userId, addedByUserId: firm.userId })) },
          documents: { create: e.documents.map((d) => ({ orgId: e.orgId, name: d.name })) },
        },
      });
    } catch (err: any) {
      if (String(err?.code || '') === 'P2002') throw new EngagementError(409, 'Your firm already has an open request with this company.', 'ALREADY_OPEN');
      throw err;
    }
  });
  const deciders = await runInTenant(e.orgId, () => usersWithPermission(e.accountId, e.orgId, CLIENT_DECIDES));
  await runInTenant(e.orgId, async () => tell(e.accountId, e.orgId, deciders, { kind: 'engagement.request', title: `${await firmName(e.firmAccountId)} asks to work in your company again`, body: `Same people and apps, until ${dateWords(endsAt)}. Approve it in one tap.`, link: link(fresh.id) }));
  return { id: fresh.id, changeId: null };
}

/**
 * The hourly job: a reminder to both sides seven days before the end, then the
 * end itself. What is due is read from the database, so a run after downtime
 * catches up; the reminder is sent once (reminderSentAt).
 */
export async function runEngagementTick(now = new Date()) {
  const week = new Date(now.getTime() + 7 * 86_400_000);
  const due = await outsideTenant('engagements: which are ending soon or past their end', () =>
    platformPrisma.engagement.findMany({ where: { status: 'ACTIVE', endsAt: { not: null, lte: week } }, select: { id: true, orgId: true, accountId: true, endsAt: true, reminderSentAt: true, firmAccountId: true, requestedByUserId: true } })
  );
  let reminded = 0;
  let ended = 0;
  for (const e of due) {
    await runInTenant(e.orgId, async () => {
      if (e.endsAt! <= now) {
        await endEngagement(e.orgId, e.id, 'system', 'The end date passed', now).catch((err) => {
          if (!(err instanceof EngagementError)) throw err;
        });
        ended++;
        return;
      }
      if (e.reminderSentAt) return;
      const r = await platformPrisma.engagement.updateMany({ where: { id: e.id, reminderSentAt: null }, data: { reminderSentAt: now } });
      if (!r.count) return;
      const when = dateWords(e.endsAt!);
      const deciders = await usersWithPermission(e.accountId, e.orgId, CLIENT_DECIDES);
      await tell(e.accountId, e.orgId, deciders, { kind: 'engagement.ending', title: `Your engagement with ${await firmName(e.firmAccountId)} ends on ${when}`, body: 'Their access stops then. You will get a summary of what they changed.', link: link(e.id) });
      await tellFirm(e, { kind: 'engagement.ending', title: `Your engagement with ${await companyName(e.orgId)} ends on ${when}`, body: 'Send a renewal from Engagements if the work goes on.' });
      reminded++;
    });
  }
  return { reminded, ended };
}

export function startEngagementJob({ intervalMs = 3_600_000, startupDelayMs = 180_000 } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return () => {};
  const tick = () => exclusive('engagements.tick', leaseFor(intervalMs), () => runEngagementTick(), { idempotent: true }).catch((e) => console.error('[engagements] tick failed:', e instanceof Error ? e.message : e));
  registerJob('startEngagementJob', tick, intervalMs);
  const t = setTimeout(() => {
    tick();
    const i = setInterval(tick, intervalMs);
    i.unref?.();
  }, startupDelayMs);
  return () => clearTimeout(t);
}

/** The client removes one firm person. */
export async function removeMember(orgId: string, id: string, userId: string, byUserId: string, now = new Date()) {
  const e = await loadForClient(orgId, id);
  const m = e.members.find((x) => x.userId === userId && !x.removedAt);
  if (!m) throw new EngagementError(404, 'That person is not on this engagement.');
  await platformPrisma.engagementMember.update({ where: { id: m.id }, data: { removedAt: now, removedByUserId: byUserId } });
  await closeAccess(orgId, e.id, [userId], byUserId, 'Removed from the engagement');
}

/**
 * The firm adds or removes its own people on an open engagement. No fresh
 * approval (owner, 8 Dec): the client is told each time and can remove anyone.
 */
export async function changeTeam(firm: { accountId: string; userId: string }, id: string, input: { add?: unknown; remove?: unknown }, now = new Date()) {
  const e = await outsideTenant('engagements: the firm changes its own team', () =>
    platformPrisma.engagement.findFirst({ where: { id, firmAccountId: firm.accountId }, include: { members: true } })
  );
  if (!e) throw new EngagementError(404, 'No such engagement.');
  if (!OPEN.includes(e.status)) throw new EngagementError(409, 'This engagement has ended.');
  const add = input.add == null ? [] : await firmPeople(firm.accountId, input.add);
  const remove = Array.isArray(input.remove) ? input.remove.map(String) : [];
  if (!add.length && !remove.length) throw new EngagementError(400, 'Nothing to change.');
  await runInTenant(e.orgId, async () => {
    for (const userId of add) {
      const had = e.members.find((m) => m.userId === userId);
      if (had && !had.removedAt) continue;
      if (had) await platformPrisma.engagementMember.update({ where: { id: had.id }, data: { removedAt: null, removedByUserId: null, addedAt: now, addedByUserId: firm.userId } });
      else await platformPrisma.engagementMember.create({ data: { engagementId: e.id, orgId: e.orgId, userId, addedByUserId: firm.userId } });
      if (e.status === 'ACTIVE') {
        await admitOutsider({ accountId: e.accountId, orgId: e.orgId, userId, homeAccountId: e.firmAccountId, byUserId: firm.userId, apps: e.apps, expiresAt: e.endsAt, engagementId: e.id });
      }
    }
    const gone = e.members.filter((m) => remove.includes(m.userId) && !m.removedAt);
    for (const m of gone) await platformPrisma.engagementMember.update({ where: { id: m.id }, data: { removedAt: now, removedByUserId: firm.userId } });
    await closeAccess(e.orgId, e.id, gone.map((m) => m.userId), firm.userId, 'Removed by the firm');
    const deciders = await usersWithPermission(e.accountId, e.orgId, CLIENT_DECIDES);
    await tell(e.accountId, e.orgId, deciders, {
      kind: 'engagement.team',
      title: `${await firmName(e.firmAccountId)} changed who works on your company`,
      body: [add.length ? `${add.length} added` : '', gone.length ? `${gone.length} removed` : ''].filter(Boolean).join(', ') + '. You can remove anyone from the engagement.',
      link: link(e.id),
    });
  });
}

/** The owner approves or declines a change the firm asked for. */
export async function decideChange(orgId: string, id: string, changeId: string, approve: boolean, byUserId: string, now = new Date()) {
  const e = await loadForClient(orgId, id);
  const change = await platformPrisma.engagementChange.findFirst({ where: { id: changeId, engagementId: e.id } });
  if (!change) throw new EngagementError(404, 'No such change.');
  const r = await platformPrisma.engagementChange.updateMany({ where: { id: change.id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'DECLINED', decidedByUserId: byUserId, decidedAt: now } });
  if (!r.count) throw new EngagementError(409, 'This change has already been decided.');
  if (!approve) return;
  const p = change.payload as any;
  const data: Record<string, unknown> = {};
  for (const k of ['apps', 'note'] as const) if (k in p) data[k] = p[k];
  for (const k of ['periodFrom', 'periodTo', 'endsAt'] as const) if (k in p) data[k] = p[k] ? new Date(p[k]) : null;
  if (Object.keys(data).length) await platformPrisma.engagement.update({ where: { id: e.id }, data });
  if (Array.isArray(p.documents)) {
    const have = new Set((await platformPrisma.engagementDocument.findMany({ where: { engagementId: e.id }, select: { name: true } })).map((d) => d.name));
    const fresh = p.documents.filter((n: string) => !have.has(n));
    if (fresh.length) await platformPrisma.engagementDocument.createMany({ data: fresh.map((name: string) => ({ engagementId: e.id, orgId, name })) });
  }
  const after = await platformPrisma.engagement.findUniqueOrThrow({ where: { id: e.id } });
  /* New people on the change join; the terms of everyone already in follow the new apps and end date. */
  if (Array.isArray(p.userIds)) {
    const have = new Set(e.members.filter((m) => !m.removedAt).map((m) => m.userId));
    for (const userId of p.userIds.filter((u: string) => !have.has(u))) {
      await platformPrisma.engagementMember.upsert({
        where: { engagementId_userId: { engagementId: e.id, userId } },
        update: { removedAt: null, removedByUserId: null },
        create: { engagementId: e.id, orgId, userId, addedByUserId: change.askedByUserId },
      });
    }
  }
  if (after.status === 'ACTIVE') {
    const members = await platformPrisma.engagementMember.findMany({ where: { engagementId: e.id, removedAt: null } });
    for (const m of members) {
      await admitOutsider({ accountId: e.accountId, orgId, userId: m.userId, homeAccountId: e.firmAccountId, byUserId, apps: after.apps, expiresAt: after.endsAt, engagementId: e.id });
    }
  }
}

/* A document as lists show it: never its bytes. */
const DOC_LIST = { id: true, name: true, fileId: true, uploadedAt: true, fileName: true, size: true } as const;

const shape = (e: any, names: Map<string, string | null>) => ({
  id: e.id,
  status: e.status,
  apps: e.apps ? e.apps.split(',') : null,
  periodFrom: e.periodFrom,
  periodTo: e.periodTo,
  endsAt: e.endsAt,
  note: e.note,
  approvedAt: e.approvedAt,
  endedAt: e.endedAt,
  endReason: e.endReason,
  createdAt: e.createdAt,
  summary: e.summary ?? null,
  people: (e.members || []).filter((m: any) => !m.removedAt).map((m: any) => ({ id: m.userId, name: names.get(m.userId) ?? null })),
  documents: (e.documents || []).map((d: any) => ({ id: d.id, name: d.name, uploaded: Boolean(d.fileId), uploadedAt: d.uploadedAt, fileName: d.fileName ?? null, size: d.size ?? null })),
  pendingChanges: (e.changes || []).filter((c: any) => c.status === 'PENDING').map((c: any) => ({ id: c.id, kind: c.kind, payload: c.payload, createdAt: c.createdAt })),
});

async function namesOf(rows: any[]) {
  const ids = [...new Set(rows.flatMap((e) => (e.members || []).map((m: any) => m.userId)))];
  if (!ids.length) return new Map<string, string | null>();
  const users = await outsideTenant('engagements: names of the firm people', () => platformPrisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }));
  return new Map(users.map((u) => [u.id, u.fullName]));
}

/** The client's one list of every outside firm: run in the client company's scope. */
export async function listForClient(orgId: string) {
  const rows = await platformPrisma.engagement.findMany({ where: { orgId }, include: { members: true, documents: { select: DOC_LIST }, changes: true }, orderBy: [{ createdAt: 'desc' }] });
  const names = await namesOf(rows);
  const firms = new Map<string, string>();
  for (const f of new Set(rows.map((r) => r.firmAccountId))) firms.set(f, await firmName(f));
  return rows.map((e) => ({ ...shape(e, names), firm: { name: firms.get(e.firmAccountId) } }));
}

/** The firm's own requests across its clients. */
export async function listForFirm(firmAccountId: string) {
  return outsideTenant('engagements: the firm\'s requests across its clients', async () => {
    const rows = await platformPrisma.engagement.findMany({ where: { firmAccountId }, include: { members: true, documents: { select: DOC_LIST }, changes: true }, orderBy: [{ createdAt: 'desc' }] });
    const names = await namesOf(rows);
    const orgs = await platformPrisma.org.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.orgId))] } }, select: { id: true, name: true } });
    const byId = new Map(orgs.map((o) => [o.id, o.name]));
    return rows.map((e) => ({ ...shape(e, names), orgId: e.orgId, client: { name: byId.get(e.orgId) ?? null } }));
  });
}

/* ------------------------------------------------------------------ documents */

const DOC_MAX_BYTES = 5 * 1024 * 1024;
const DOC_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/csv',
]);

/** data:<mime>;base64,… The bytes must prove the type (A-42): PDF, photo, Excel, Word or CSV up to 5 MB. */
export function decodeDocument(input: unknown) {
  const m = /^data:([\w.+/-]+);base64,(.+)$/s.exec(String(input || ''));
  if (!m) throw new EngagementError(400, 'The file did not come through. Choose it again.');
  const claimed = m[1].toLowerCase();
  const data = Buffer.from(m[2], 'base64');
  if (!data.length) throw new EngagementError(400, 'The file is empty.');
  if (data.length > DOC_MAX_BYTES) throw new EngagementError(400, 'Files up to 5 MB. Split a larger one, or share it as a PDF.');
  const real = sniffMime(data);
  /* A CSV is plain text to the bytes; anything else must be what it claims. */
  const mime = real === 'text/plain' && claimed === 'text/csv' ? 'text/csv' : real;
  if (!mime || mime !== claimed || !DOC_TYPES.has(mime)) throw new EngagementError(400, 'Share a PDF, a photo, an Excel or Word file, or a CSV.');
  return { mime, data, sha256: createHash('sha256').update(data).digest('hex') };
}

const cleanFileName = (v: unknown) => String(v ?? '').replace(/[\\/\r\n"]/g, ' ').trim().slice(0, 150) || 'document';

/** The client shares the file for one requested document; sharing again replaces it. Run in the client company's scope. */
export async function uploadDocument(orgId: string, id: string, docId: string, byUserId: string, input: { file?: unknown; fileName?: unknown }, now = new Date()) {
  const e = await loadForClient(orgId, id);
  if (!OPEN.includes(e.status)) throw new EngagementError(409, 'This engagement has ended. Files can no longer be shared on it.');
  const doc = await platformPrisma.engagementDocument.findFirst({ where: { id: docId, engagementId: e.id } });
  if (!doc) throw new EngagementError(404, 'No such document on this engagement.');
  const file = decodeDocument(input.file);
  const store = fileStore();
  const key = store ? keyFor(orgId, 'engagement-documents', doc.id) : null;
  if (store && key) await store.put(orgId, key, file.data, file.mime);
  await platformPrisma.engagementDocument.update({
    where: { id: doc.id },
    data: { fileId: doc.id, fileName: cleanFileName(input.fileName), mime: file.mime, size: file.data.length, sha256: file.sha256, data: store ? null : file.data, storageKey: key, uploadedByUserId: byUserId, uploadedAt: now },
  });
  await tellFirm(e, { kind: 'engagement.document', title: `${await companyName(orgId)} shared ${doc.name}`, body: 'Open Client work to download it.' });
}

async function bytesOf(orgId: string, doc: { data: Uint8Array | null; storageKey: string | null }) {
  if (doc.storageKey) {
    const store = fileStore();
    const b = store ? await store.get(orgId, doc.storageKey) : null;
    if (!b) throw new EngagementError(404, 'The file is missing from storage. Ask the client to share it again.');
    return b;
  }
  if (doc.data?.length) return Buffer.from(doc.data);
  throw new EngagementError(404, 'Nothing has been shared for this document yet.');
}

/** The client reads its own shared file, whatever the engagement's state. Run in the client company's scope. */
export async function readDocumentForClient(orgId: string, id: string, docId: string) {
  const doc = await platformPrisma.engagementDocument.findFirst({ where: { id: docId, engagementId: id, orgId } });
  if (!doc?.fileId) throw new EngagementError(404, 'Nothing has been shared for this document yet.');
  return { name: doc.fileName || doc.name, mime: doc.mime || 'application/octet-stream', bytes: await bytesOf(orgId, doc) };
}

/** The firm downloads a shared file while the engagement runs; once it ends, the files stay with the client. */
export async function readDocumentForFirm(firmAccountId: string, id: string, docId: string) {
  const e = await outsideTenant('engagements: the firm opens a shared document', () => platformPrisma.engagement.findFirst({ where: { id, firmAccountId }, select: { id: true, orgId: true, status: true } }));
  if (!e) throw new EngagementError(404, 'No such engagement.');
  if (e.status !== 'ACTIVE') throw new EngagementError(403, 'This engagement is not running, so its files stay with the client.', 'ENGAGEMENT_NOT_ACTIVE');
  return runInTenant(e.orgId, () => readDocumentForClient(e.orgId, e.id, docId));
}
