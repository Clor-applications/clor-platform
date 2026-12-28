import { istDate } from '../utils/istDate.js';
import { invitationDelivery, invitationIssue, withInvitationDelivery } from './invitationDelivery.js';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import type { Request } from 'express';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { adminUserIds, userIsAdmin } from './roleGuards.js';
import { userLimitReason } from './entitlements.js';
import { sendTemplate } from './mailer.js';
import { ACCOUNT_ADMINS, accountRoleOf, recordAccountEvent, type AccountRole } from './accountMembership.js';
import { lockQuota } from './quotaLock.js';
import { domainRefusalFor, policyForOrgs, validatePassword } from './policy.js';
import { statusWords } from '../utils/statusWords.js';

/**
 * Workspace W-3: inviting a person into the account.
 *
 * Replaces "an administrator types a password for somebody else": the person
 * gets a link, and they choose their own password (or use the login they
 * already have). The rules, from the spec (§9) and decision D-2:
 *
 *  - Only an owner or administrator of the account invites. Nobody is invited
 *    as an owner: an owner is made by another owner, with step-up.
 *  - Granting a role in a company needs the inviter to administer that
 *    company — nobody grants more than they hold.
 *  - The token is shown once (in the email) and stored only as a hash. It
 *    works once: accepting moves PENDING → ACCEPTED under a conditional
 *    update, so a second accept (a double click, two tabs) creates nothing.
 *  - It expires (INVITE_DAYS); resending issues a new token and a new date;
 *    revoking ends it. Every step is in the account's audit.
 *  - Seats: a pending invitation reserves no seat. The plan's user limit is
 *    checked when the invitation is sent (a warning) and enforced when it is
 *    accepted.
 *  - A person whose login belongs to another account is not invited here:
 *    they are let into a company through Outside access.
 */

export const INVITE_DAYS = 7;
export const INVITABLE_ROLES: AccountRole[] = ['ADMIN', 'BILLING_ADMIN', 'MEMBER'];
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const APP_URL = process.env.APP_URL || 'http://localhost:5173';

export type Grant = { orgId: string; branchIds: string[]; roleIds: string[]; roleScope?: 'branches' };

export class InvitationError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

const parseGrants = (raw: string): Grant[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** What an invitation looks like to the account's administrators (never the token). */
export const shapeInvitation = (i: {
  id: string; email: string; accountRole: string; grants: string; status: string; expiresAt: Date; invitedByUserId: string;
  acceptedAt: Date | null; revokedAt: Date | null; sendCount: number; lastSentAt: Date; createdAt: Date;
}, now = new Date()) => ({
  id: i.id,
  email: i.email,
  accountRole: i.accountRole,
  grants: parseGrants(i.grants),
  status: i.status === 'PENDING' && i.expiresAt <= now ? 'EXPIRED' : i.status,
  expiresAt: i.expiresAt,
  invitedByUserId: i.invitedByUserId,
  acceptedAt: i.acceptedAt,
  revokedAt: i.revokedAt,
  sendCount: i.sendCount,
  lastSentAt: i.lastSentAt,
  createdAt: i.createdAt,
});

/** Checks every grant belongs to the account and is within the inviter's authority; fills a default branch. */
async function checkGrants(accountId: string, inviterId: string, grants: Grant[]): Promise<Grant[]> {
  if (!grants.length) throw new InvitationError(400, 'Choose at least one company for this person.', 'NO_COMPANY');
  const out: Grant[] = [];
  for (const g of grants) {
    const orgId = String(g?.orgId || '');
    const org = await platformPrisma.org.findFirst({ where: { id: orgId, accountId }, select: { id: true } });
    if (!org) throw new InvitationError(400, 'One of the companies is not in this account.', 'FOREIGN_COMPANY');
    const branchIds = [...new Set((g.branchIds || []).map(String))];
    const roleIds = [...new Set((g.roleIds || []).map(String))];
    const result = await runInTenant(orgId, async () => {
      if (branchIds.length) {
        const n = await platformPrisma.branch.count({ where: { accountId, orgId, isActive: true, id: { in: branchIds } } });
        if (n !== branchIds.length) throw new InvitationError(400, 'Choose active branches in that company.', 'FOREIGN_BRANCH');
      }
      if (roleIds.length) {
        const roles = await platformPrisma.role.findMany({ where: { accountId, orgId, id: { in: roleIds } }, select: { roleType: true } });
        if (roles.length !== roleIds.length) throw new InvitationError(400, 'One of the roles is not in that company.', 'FOREIGN_ROLE');
        /* Nobody grants more than they hold: roles in a company are given by its administrators. */
        if (!(await userIsAdmin(accountId, orgId, inviterId))) {
          throw new InvitationError(403, 'You can only give roles in a company you administer.', 'ABOVE_AUTHORITY');
        }
        if (branchIds.length && roles.some(r => r.roleType === 'ADMIN')) {
          throw new InvitationError(400, 'A company administrator can use every branch. Choose a different role for specific branches.', 'ADMIN_BRANCH_SCOPE');
        }
      }
      /* No branch chosen: the head office, else the company's first branch. */
      let fallback = branchIds;
      if (!fallback.length) {
        const ho =
          (await platformPrisma.branch.findFirst({ where: { accountId, orgId, isActive: true, branchCode: 'HO' }, select: { id: true } })) ||
          (await platformPrisma.branch.findFirst({ where: { accountId, orgId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } }));
        fallback = ho ? [ho.id] : [];
      }
      // A default branch gets a person started. Only an explicit branch
      // selection limits where a starting role applies, even after a transfer.
      return { orgId, branchIds: fallback, roleIds, ...(branchIds.length && roleIds.length ? { roleScope: 'branches' as const } : {}) };
    });
    out.push(result);
  }
  return out;
}

async function sendInvitationEmail(accountId: string, inviterId: string, email: string, token: string, issue: { id: string; sendCount: number; expiresAt: Date }, grants: Grant[]) {
  const [account, inviter, orgs] = await Promise.all([
    platformPrisma.account.findUnique({ where: { id: accountId }, select: { name: true } }),
    platformPrisma.user.findUnique({ where: { id: inviterId }, select: { fullName: true, email: true } }),
    platformPrisma.org.findMany({ where: { accountId, id: { in: grants.map((g) => g.orgId) } }, select: { id: true, name: true } }),
  ]);
  const mail = await sendTemplate({
    templateKey: 'account.invited',
    to: email,
    accountId,
    relatedType: 'AccountInvitation',
    relatedId: invitationIssue(issue),
    transactional: true,
    data: {
      inviterName: inviter?.fullName || inviter?.email || 'Your administrator',
      accountName: account?.name || 'their account',
      companies: orgs.length ? ` (${orgs.map((o) => o.name).join(', ')})` : '',
      inviteUrl: `${APP_URL.replace(/\/$/, '')}/invite?token=${token}`,
      expiresOn: istDate(issue.expiresAt),
    },
  });
  return { companies: orgs, delivery: invitationDelivery(mail) };
}

// Requests can list companies, branches and roles in different orders. Compare
// every grant so a deliberate access change still replaces the invitation.
function invitationScope(grants: Grant[]) {
  return JSON.stringify(grants.map(g => JSON.stringify([
    g.orgId, g.roleScope || 'company', [...(g.branchIds || [])].sort(), [...(g.roleIds || [])].sort(),
  ])).sort());
}

type InvitationDb = Parameters<typeof adminUserIds>[0] & Pick<typeof platformPrisma, 'accountMembership'>;

// The inviter may have left or lost authority while the link was in a mailbox.
async function stillAuthorised(db: InvitationDb, accountId: string, userId: string, grants: Grant[]) {
  const membership = await db.accountMembership.findUnique({
    where: { accountId_userId: { accountId, userId } }, select: { role: true, status: true },
  });
  if (membership?.status !== 'ACTIVE' || !ACCOUNT_ADMINS.includes(membership.role as AccountRole)) return false;
  for (const g of grants) {
    if (g.roleIds.length && !(await adminUserIds(db, accountId, g.orgId)).has(userId)) return false;
  }
  return true;
}

const changedInviter = () => new InvitationError(409, 'The person who invited you can no longer grant this access. Ask an administrator for a new invitation.', 'INVITER_CHANGED');

/** POST /account/invitations — the caller is an owner or administrator (checked here, not only by the route). */
export async function createInvitation(req: Request, input: { email?: unknown; accountRole?: unknown; grants?: unknown; createOnly?: boolean; replace?: { id?: unknown; sendCount?: unknown } }) {
  const accountId = String(req.tenant?.accountId || '');
  const inviterId = String(req.auth?.userId || '');
  const email = String(input.email || '').trim().toLowerCase();
  const accountRole = (String(input.accountRole || 'MEMBER').toUpperCase() as AccountRole);
  const requestId = String(req.headers['x-request-id'] || '') || null;

  const role = await accountRoleOf(accountId, inviterId);
  if (!role || !ACCOUNT_ADMINS.includes(role)) throw new InvitationError(403, 'Only an owner or administrator of this account can invite people.', 'ACCOUNT_ROLE_REQUIRED');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InvitationError(400, 'That is not an email address.', 'BAD_EMAIL');
  if (!INVITABLE_ROLES.includes(accountRole)) {
    throw new InvitationError(400, 'A person can be invited as an administrator, a billing administrator or a member. An owner is made by another owner afterwards.', 'BAD_ROLE');
  }

  return outsideTenant('account invitation: create', async () => {
    const existing = await platformPrisma.user.findFirst({ where: { email }, select: { id: true, accountId: true } });
    if (existing && existing.accountId !== accountId) {
      throw new InvitationError(409, 'This person has a CLOR sign-in in another account. Let them into a company under Outside access instead.', 'OTHER_ACCOUNT');
    }
    if (existing && input.createOnly) throw new InvitationError(409, 'A sign-in already exists. Review their access in Members.', 'ALREADY_MEMBER');
    if (existing) {
      const m = await platformPrisma.accountMembership.findUnique({ where: { accountId_userId: { accountId, userId: existing.id } }, select: { status: true } });
      if (m?.status === 'ACTIVE') throw new InvitationError(409, 'This person is already in the account. Change their access under Users instead.', 'ALREADY_MEMBER');
    }
    const grants = await checkGrants(accountId, inviterId, (Array.isArray(input.grants) ? input.grants : []) as Grant[]);
    /* #4: every company named must allow this address's domain. */
    const domainRefused = await domainRefusalFor(grants.map((g) => g.orgId), email);
    if (domainRefused) throw new InvitationError(400, domainRefused, 'EMAIL_DOMAIN_NOT_ALLOWED');
    const seatWarning = existing ? null : await userLimitReason(accountId);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
    const { row, reused } = await platformPrisma.$transaction(async (tx) => {
      // Two tabs can submit before the first response arrives. Keep the
      // first link usable and leave a deliberate resend to the resend action.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`invitation:${accountId}:${email}`}, 0))`;
      // Recheck inside the same email lock as manual invites. A spreadsheet
      // never replaces a link or reopens an expired or withdrawn invitation.
      if (input.createOnly && await tx.accountInvitation.findFirst({ where: { accountId, email }, select: { id: true } }))
        throw new InvitationError(409, 'An invitation already exists. Review it in Invitations.', 'INVITATION_EXISTS');
      const open = await tx.accountInvitation.findFirst({
        where: { accountId, email, status: { in: ['PENDING', 'EXPIRED'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const changed = () => new InvitationError(409, 'The invitation changed. Check the latest request before changing access.', 'INVITATION_CHANGED');
      if (input.replace !== undefined && (!open || input.replace?.id !== open.id || input.replace?.sendCount !== open.sendCount)) throw changed();
      if (open) {
        if (open.status === 'PENDING' && open.expiresAt > new Date() && open.accountRole === accountRole
          && invitationScope(parseGrants(open.grants)) === invitationScope(grants)
          && (open.invitedByUserId === inviterId || await stillAuthorised(tx, accountId, open.invitedByUserId, grants))) {
          return { row: open, reused: true };
        }
        if (!input.replace) throw new InvitationError(409, 'An invitation already exists. Review it before replacing the link.', 'INVITATION_REVIEW_REQUIRED');
        // Resend, acceptance and withdrawal can happen outside the creation lock.
        const replaced = await tx.accountInvitation.updateMany({
          where: { id: open.id, accountId, email, sendCount: open.sendCount, status: { in: ['PENDING', 'EXPIRED'] } },
          data: { status: 'REVOKED', revokedAt: new Date(), revokedByUserId: inviterId },
        });
        if (replaced.count !== 1) throw changed();
      }
      const created = await tx.accountInvitation.create({ data: { accountId, email, accountRole, grants: JSON.stringify(grants), tokenHash: sha256(token), expiresAt, invitedByUserId: inviterId } });
      return { row: created, reused: false };
    });
    if (reused) return { invitation: shapeInvitation(row), seatWarning, alreadyPending: true };
    const { companies, delivery } = await sendInvitationEmail(accountId, inviterId, email, token, row, grants);
    const scope = companies.map((o) => o.name);
    await recordAccountEvent({ accountId, actorUserId: inviterId, action: 'INVITATION_SENT', targetType: 'AccountInvitation', targetId: row.id, message: `Invited ${email} as ${accountRole}${scope.length ? ` in ${scope.join(', ')}` : ''}`, metadata: { accountRole, companies: grants.map((g) => g.orgId), companyNames: scope, ...(input.replace && { replacedInvitationId: input.replace.id }) }, requestId });
    return { invitation: { ...shapeInvitation(row), delivery }, seatWarning };
  });
}

type InvitationQuery = {
  view: 'all' | 'open' | 'pending' | 'delivery' | 'search' | 'summary';
  page: number; pageSize: number; email?: string; q?: string;
};

export async function listInvitations(accountId: string, orgId: string, query: InvitationQuery) {
  return outsideTenant('account invitation: list', async () => {
    const now = new Date();
    const pending = { status: 'PENDING', expiresAt: { gt: now } };
    // Prisma uses LIKE for 'contains'. Treat punctuation in an email literally.
    const part = query.q?.toLowerCase().replace(/[\\%_]/g, '\\$&');
    const scope = { accountId, ...(query.email ? { email: query.email.toLowerCase() } : part ? { email: { contains: part } } : {}) };
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

    if (query.view === 'search') {
      const matches = await platformPrisma.accountInvitation.findMany({
        where: { ...scope, status: { not: 'ACCEPTED' } }, orderBy, take: 5,
        select: { id: true, email: true, status: true, expiresAt: true },
      });
      return { invitations: matches.map(({ id, email, status, expiresAt }) => ({
        id, email, status: status === 'PENDING' && expiresAt <= now ? 'EXPIRED' : status,
      })) };
    }

    const { view, pageSize } = query;
    const result = await platformPrisma.$transaction(async tx => {
      if (view === 'summary' || view === 'delivery') {
        // Home needs only counts. Match the actual company grant, not a branch
        // or role containing the same identifier. Read the current issue once.
        const candidates = await tx.accountInvitation.findMany({
          where: { ...scope, ...pending, grants: { contains: JSON.stringify(orgId) } },
          select: { id: true, sendCount: true, grants: true }, orderBy,
        });
        const here = await withInvitationDelivery(accountId,
          candidates.filter(r => parseGrants(r.grants).some(g => g.orgId === orgId)), tx);
        if (view === 'summary') {
          const pendingCount = await tx.accountInvitation.count({ where: { accountId, ...pending } });
          const pendingDeliveryHere = { stopped: 0, waiting: 0, unknown: 0, sent: 0 };
          for (const row of here) pendingDeliveryHere[row.delivery]++;
          return { pendingCount, pendingHere: here.length > 0, ...(here.length && { pendingDeliveryHere }) };
        }
        // Prioritise stopped mail, then unknown and queued messages, before paging.
        const unresolved = (['stopped', 'unknown', 'waiting'] as const).flatMap(state => here.filter(r => r.delivery === state));
        const total = unresolved.length;
        const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
        const selected = unresolved.slice((page - 1) * pageSize, page * pageSize);
        const records = await tx.accountInvitation.findMany({ where: { accountId, id: { in: selected.map(r => r.id) } } });
        const byId = new Map(records.map(r => [r.id, r]));
        const rows = selected.map(r => ({ ...shapeInvitation(byId.get(r.id)!, now), delivery: r.delivery }));
        return { rows, total, page, counts: { PENDING: total, ACCEPTED: 0, EXPIRED: 0, REVOKED: 0 } };
      }
      const statuses = await tx.accountInvitation.groupBy({ by: ['status'], where: scope, _count: true });
      const count = (status: string) => statuses.find(s => s.status === status)?._count ?? 0;
      const waiting = await tx.accountInvitation.count({ where: { ...scope, ...pending } });
      const expired = count('EXPIRED') + count('PENDING') - waiting;
      const counts = { PENDING: waiting, EXPIRED: expired, ACCEPTED: count('ACCEPTED'), REVOKED: count('REVOKED') };
      const total = view === 'pending' ? waiting : view === 'open' ? waiting + expired : statuses.reduce((sum, s) => sum + s._count, 0);
      const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
      const state = view === 'pending' ? pending : view === 'open' ? { status: { in: ['PENDING', 'EXPIRED'] } } : {};
      const rows = await tx.accountInvitation.findMany({
        where: { ...scope, ...state }, orderBy, skip: (page - 1) * pageSize, take: pageSize,
      });
      return { rows: await withInvitationDelivery(accountId, rows.map(row => shapeInvitation(row, now)), tx), counts, total, page };
    }, { isolationLevel: 'RepeatableRead' });
    if ('pendingCount' in result) return result;
    const { rows, counts, total, page } = result;
    const ids = [...new Set(rows.flatMap(r => r.grants.map(g => g.orgId)))];
    const orgs = ids.length ? await platformPrisma.org.findMany({ where: { accountId, id: { in: ids } }, select: { id: true, name: true } }) : [];
    const names = new Map(orgs.map(org => [org.id, org.name]));
    const invitations = rows.map(row => ({
      ...row, companies: row.grants.map(({ orgId }) => ({ orgId, name: names.get(orgId) || null })),
    }));
    return { invitations, counts, total, page, pageSize };
  });
}

/**
 * Resend: a new token and a new expiry; the old link stops working.
 * `asOperator`: a CLOR operator resends from the console (routes/opsCustomers.ts),
 * outside the account; the mail still names the person who invited them, and
 * the operator's own record is kept by the console.
 */
export async function resendInvitation(req: Request, id: string, asOperator?: { accountId: string }) {
  const accountId = String(asOperator?.accountId || req.tenant?.accountId || '');
  const actor = String(req.auth?.userId || '');
  return outsideTenant('account invitation: resend', async () => {
    const row = await platformPrisma.accountInvitation.findFirst({ where: { id, accountId } });
    if (!row) throw new InvitationError(404, 'No such invitation.', 'NOT_FOUND');
    if (row.status !== 'PENDING' && row.status !== 'EXPIRED') throw new InvitationError(409, `This invitation was already ${statusWords(row.status)}. Check the latest status in Invitations.`, 'NOT_PENDING');
    const changed = () => new InvitationError(409, 'The invitation changed. Check the latest email status and time before resending.', 'INVITATION_CHANGED');
    if (req.body?.reviewedSendCount !== row.sendCount) throw changed();
    const grants = parseGrants(row.grants);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
    const domainRefused = await domainRefusalFor(grants.map(g => g.orgId), row.email);
    if (domainRefused) throw new InvitationError(403, domainRefused, 'EMAIL_DOMAIN_NOT_ALLOWED');
    const updated = await platformPrisma.$transaction(async tx => {
      // Both portals confirm the issue they saw. Only one can replace it.
      const done = await tx.accountInvitation.updateMany({
        where: { id, accountId, sendCount: row.sendCount, status: { in: ['PENDING', 'EXPIRED'] } },
        data: { tokenHash: sha256(token), expiresAt, status: 'PENDING', sendCount: { increment: 1 }, lastSentAt: new Date() },
      });
      if (!done.count) throw changed();
      if (!await stillAuthorised(tx, accountId, row.invitedByUserId, grants)) throw changedInviter();
      // Do not replace a link when its access can no longer be granted.
      for (const g of grants) {
        const within = { accountId, orgId: g.orgId };
        const active = await tx.branch.count({ where: { ...within, isActive: true, id: { in: g.branchIds } } });
        const roles = await tx.role.findMany({ where: { ...within, id: { in: g.roleIds } }, select: { roleType: true } });
        if (active !== g.branchIds.length || roles.length !== g.roleIds.length ||
            (g.roleScope === 'branches' && (!g.branchIds.length || roles.some(r => r.roleType === 'ADMIN')))) {
          throw new InvitationError(409, 'The branch or role changed. Ask a company administrator to review access and send a new invitation.', 'ACCESS_CHANGED');
        }
      }
      return tx.accountInvitation.findUniqueOrThrow({ where: { id } });
    });
    const { companies, delivery } = await sendInvitationEmail(accountId, asOperator ? row.invitedByUserId : actor, row.email, token, updated, grants);
    if (asOperator) return { ...shapeInvitation(updated), delivery };
    const scope = companies.map((o) => o.name);
    await recordAccountEvent({ accountId, actorUserId: actor, action: 'INVITATION_RESENT', targetType: 'AccountInvitation', targetId: id, message: `Requested a replacement invitation for ${row.email}${scope.length ? ` for ${scope.join(', ')}` : ''}`, metadata: { delivery, companies: grants.map((g) => g.orgId), companyNames: scope } });
    return { ...shapeInvitation(updated), delivery };
  });
}

export async function revokeInvitation(req: Request, id: string) {
  const accountId = String(req.tenant?.accountId || '');
  const actor = String(req.auth?.userId || '');
  const sendCount: unknown = req.body?.reviewedSendCount;
  const changed = () => new InvitationError(409, 'The invitation changed. Check the latest request before withdrawing a link.', 'INVITATION_CHANGED');
  if (typeof sendCount !== 'number' || !Number.isInteger(sendCount) || sendCount < 1 || sendCount > 2147483647) throw changed();
  return outsideTenant('account invitation: revoke', () => platformPrisma.$transaction(async tx => {
    // Resend keeps the same invitation id. Only retire the issue the admin saw.
    const done = await tx.accountInvitation.updateMany({
      where: { id, accountId, sendCount, status: { in: ['PENDING', 'EXPIRED'] } },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedByUserId: actor },
    });
    if (!done.count) {
      const row = await tx.accountInvitation.findFirst({ where: { id, accountId }, select: { status: true } });
      if (!row) throw new InvitationError(404, 'No such invitation.', 'NOT_FOUND');
      if (row.status === 'ACCEPTED') throw new InvitationError(409, 'This person already joined. Check their access in Members.', 'ALREADY_ACCEPTED');
      throw changed();
    }
    await recordAccountEvent({ accountId, actorUserId: actor, action: 'INVITATION_REVOKED', targetType: 'AccountInvitation',
      targetId: id, message: 'Withdrew invitation request ' + sendCount, metadata: { sendCount } }, tx);
    return { revoked: true, id, sendCount };
  }));
}

async function liveByToken(token: string) {
  const row = await platformPrisma.accountInvitation.findUnique({ where: { tokenHash: sha256(String(token || '')) } });
  if (!row) throw new InvitationError(404, 'This invitation link is not valid. Ask for a new one.', 'INVALID_TOKEN');
  if (row.status === 'ACCEPTED') throw new InvitationError(409, 'This invitation has already been accepted. Sign in instead.', 'ALREADY_ACCEPTED');
  if (row.status === 'REVOKED') throw new InvitationError(410, 'This invitation was withdrawn. Ask for a new one.', 'REVOKED');
  if (row.status === 'EXPIRED' || row.expiresAt < new Date()) throw new InvitationError(410, 'This invitation has expired. Ask for a new one.', 'EXPIRED');
  return row;
}

/** What the person sees before accepting: who invited them, to what. No token or account id goes back. */
export async function previewInvitation(token: string) {
  return outsideTenant('account invitation: preview', async () => {
    const row = await liveByToken(token);
    const grants = parseGrants(row.grants);
    if (!await stillAuthorised(platformPrisma, row.accountId, row.invitedByUserId, grants)) throw changedInviter();
    const [account, inviter, orgs, existing] = await Promise.all([
      platformPrisma.account.findUnique({ where: { id: row.accountId }, select: { name: true } }),
      platformPrisma.user.findUnique({ where: { id: row.invitedByUserId }, select: { fullName: true } }),
      platformPrisma.org.findMany({ where: { accountId: row.accountId, id: { in: grants.map((g) => g.orgId) } }, select: { id: true, name: true } }),
      platformPrisma.user.findFirst({ where: { email: row.email }, select: { id: true } }),
    ]);
    // Describe only the invited workspaces. Never return internal identifiers.
    const access = await Promise.all(grants.map(async g => {
      const within = { accountId: row.accountId, orgId: g.orgId };
      const [branches, roles] = await Promise.all([
        platformPrisma.branch.findMany({ where: { ...within, id: { in: g.branchIds }, isActive: true }, select: { branchName: true } }),
        platformPrisma.role.findMany({ where: { ...within, id: { in: g.roleIds } }, select: { name: true, roleType: true } }),
      ]);
      if (branches.length !== g.branchIds.length || roles.length !== g.roleIds.length || (g.roleScope === 'branches' && roles.some(r => r.roleType === 'ADMIN'))) {
        throw new InvitationError(409, 'Your access has changed. Ask the administrator for an updated invitation.', 'ACCESS_CHANGED');
      }
      return {
        company: orgs.find(o => o.id === g.orgId)?.name,
        branches: branches.map(b => b.branchName),
        roles: roles.map(r => r.name),
        branchRoles: g.roleScope === 'branches',
        allBranches: roles.some(r => r.roleType === 'ADMIN'),
      };
    }));
    return {
      access,
      email: row.email,
      accountName: account?.name || '',
      companies: orgs.map((o) => o.name),
      accountRole: row.accountRole,
      invitedBy: inviter?.fullName || null,
      expiresAt: row.expiresAt,
      /* Whether to show "sign in to accept" or "choose a password". */
      hasLogin: Boolean(existing),
    };
  });
}

/**
 * Accept. Either the caller is signed in with the invited email, or there is
 * no login for it yet and one is made with the password they chose. The
 * status change is the guard: only the request that moves PENDING to
 * ACCEPTED goes on to create memberships.
 */
export async function acceptInvitation(input: { token?: unknown; signedInUserId?: string | null; fullName?: unknown; password?: unknown }) {
  return outsideTenant('account invitation: accept', async () => {
    const row = await liveByToken(String(input.token || ''));
    const grants = parseGrants(row.grants);
    let user = await platformPrisma.user.findFirst({ where: { email: row.email }, select: { id: true, accountId: true, isActive: true } });

    if (user) {
      if (!input.signedInUserId) {
        /* The login may have been made a moment ago by this same invitation (a double click): say so, not "sign in". */
        const now = await platformPrisma.accountInvitation.findUnique({ where: { id: row.id }, select: { status: true } });
        if (now?.status === 'ACCEPTED') throw new InvitationError(409, 'This invitation has already been used.', 'ALREADY_ACCEPTED');
        throw new InvitationError(401, 'You already have a CLOR sign-in. Sign in with it to accept.', 'SIGN_IN_REQUIRED');
      }
      if (input.signedInUserId !== user.id) throw new InvitationError(403, `This invitation is for ${row.email}. Sign in with that address to accept it.`, 'WRONG_PERSON');
      if (user.accountId !== row.accountId) throw new InvitationError(409, 'Your sign-in belongs to another account; ask to be let in under Outside access.', 'OTHER_ACCOUNT');
      if (!user.isActive) throw new InvitationError(403, 'Your sign-in is switched off in this account.', 'INACTIVE');
    } else {
      /* Signed in as somebody else, for an address that has no login: not theirs to accept. */
      if (input.signedInUserId) throw new InvitationError(403, `This invitation is for ${row.email}. Sign out, then open the link again to accept it.`, 'WRONG_PERSON');
      const password = String(input.password || '');
      const fullName = String(input.fullName || '').trim();
      if (fullName.length < 2) throw new InvitationError(400, 'Tell us your name.', 'BAD_NAME');
      /*
       * The same rule as signing up, and as an administrator adding someone:
       * the product's own (length, not a common password) and the strictest
       * password rules of the companies the invitation opens. Only length was
       * checked, so "password1" was taken here and refused everywhere else.
       */
      const weak = validatePassword(password, await policyForOrgs(grants.map((g) => g.orgId)));
      if (weak) throw new InvitationError(400, weak, 'WEAK_PASSWORD');
    }
    /* #4: a company may have narrowed its allowed domains since the invitation went out. */
    const domainRefused = await domainRefusalFor(grants.map((g) => g.orgId), row.email);
    if (domainRefused) throw new InvitationError(403, domainRefused, 'EMAIL_DOMAIN_NOT_ALLOWED');

    /* W-6.1: a new login is counted against the plan under the account's quota lock. */
    const releaseQuota = user ? null : await lockQuota(row.accountId, 'USERS');
    let userId: string;
    let companyCode: string | null = null;
    try {
      if (!user) {
        const full = await userLimitReason(row.accountId);
        if (full) throw new InvitationError(403, full, 'USER_LIMIT');
      }
      const passwordHash = user ? null : await bcrypt.hash(String(input.password), Number(process.env.BCRYPT_ROUNDS || 12));
      const known = user;

      /*
       * The claim and everything it grants, in one transaction: a failure part
       * way used to leave the invitation ACCEPTED with no access, and a retry
       * was told it had already been used. Now it all happens or none of it.
       * Inside outsideTenant, so the transaction may write each company's rows.
       */
      userId = await platformPrisma.$transaction(async (tx) => {
        /* The guard: exactly one request moves it to ACCEPTED. */
        const claimed = await tx.accountInvitation.updateMany({ where: { id: row.id, sendCount: row.sendCount, status: 'PENDING', expiresAt: { gt: new Date() } }, data: { status: 'ACCEPTED', acceptedAt: new Date() } });
        if (!claimed.count) {
          const current = await tx.accountInvitation.findUnique({ where: { id: row.id }, select: { status: true } });
          if (current?.status === 'ACCEPTED') throw new InvitationError(409, 'This invitation has already been used.', 'ALREADY_ACCEPTED');
          throw new InvitationError(409, 'This link is no longer current. Check the latest invitation with your administrator.', 'INVITATION_CHANGED');
        }
        if (!await stillAuthorised(tx, row.accountId, row.invitedByUserId, grants)) throw changedInviter();
        const uid = known
          ? known.id
          : (
              await tx.user.create({
                data: {
                  accountId: row.accountId,
                  email: row.email,
                  fullName: String(input.fullName).trim(),
                  passwordHash: passwordHash!,
                  /* They opened the link sent to this address. */
                  emailVerifiedAt: new Date(),
                  isActive: true,
                },
                select: { id: true },
              })
            ).id;
        await tx.accountMembership.upsert({
          where: { accountId_userId: { accountId: row.accountId, userId: uid } },
          update: { status: 'ACTIVE', ...(row.accountRole !== 'MEMBER' ? { role: row.accountRole } : {}) },
          create: { accountId: row.accountId, userId: uid, role: row.accountRole, addedByUserId: row.invitedByUserId },
        });
        for (const g of grants) {
          await tx.userOrgMembership.upsert({ where: { accountId_orgId_userId: { accountId: row.accountId, orgId: g.orgId, userId: uid } }, update: {}, create: { accountId: row.accountId, orgId: g.orgId, userId: uid } });
          if (g.branchIds.length) {
            const active = await tx.branch.count({ where: { accountId: row.accountId, orgId: g.orgId, isActive: true, id: { in: g.branchIds } } });
            if (active !== g.branchIds.length) throw new InvitationError(409, 'A branch on this invitation is no longer available. Ask the administrator for an updated invitation.', 'BRANCH_UNAVAILABLE');
          }
          for (const branchId of g.branchIds) {
            await tx.userBranchMembership.upsert({
              where: { accountId_orgId_branchId_userId: { accountId: row.accountId, orgId: g.orgId, branchId, userId: uid } },
              update: {},
              create: { accountId: row.accountId, orgId: g.orgId, branchId, userId: uid },
            });
          }
          /* A role they already hold is skipped (ON CONFLICT DO NOTHING): a failed insert would end the transaction. */
          if (g.roleIds.length) {
            const roles = await tx.role.findMany({
              where: { accountId: row.accountId, orgId: g.orgId, id: { in: g.roleIds } }, select: { roleType: true },
            });
            if (roles.length !== g.roleIds.length || (g.roleScope === 'branches' && (!g.branchIds.length || roles.some(r => r.roleType === 'ADMIN')))) {
              throw new InvitationError(409, 'The role on this invitation has changed. Ask for an updated invitation.', 'ROLE_UNAVAILABLE');
            }
            const scopes = g.roleScope === 'branches' ? g.branchIds : [null];
            await tx.userRoleAssignment.createMany({
              data: scopes.flatMap(branchId => g.roleIds.map(roleId => ({
                accountId: row.accountId, orgId: g.orgId, branchId, userId: uid, roleId, createdByUserId: row.invitedByUserId,
              }))),
              skipDuplicates: true,
            });
          }
        }
        // Open the company that has their starting role, even when another
        // company was first in the list or was used earlier in this tab.
        const first = grants.find(g => g.roleIds.length) || grants[0];
        if (first) {
          const company = await tx.org.findFirst({ where: { accountId: row.accountId, id: first.orgId }, select: { code: true } });
          companyCode = company?.code ?? null;
        }
        await tx.accountInvitation.update({ where: { id: row.id }, data: { acceptedByUserId: uid } });
        return uid;
      });
    } finally {
      if (releaseQuota) await releaseQuota();
    }
    await recordAccountEvent({ accountId: row.accountId, actorUserId: userId, action: 'INVITATION_ACCEPTED', targetType: 'AccountInvitation', targetId: row.id, message: `${row.email} joined as ${row.accountRole}`, metadata: { companies: grants.map((g) => g.orgId) } });
    return { accepted: true, email: row.email, created: !input.signedInUserId, companyCode };
  });
}
