import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { ROLE_PRESETS } from '../../constants/permissionCatalog.js';
import { ensureDefaultRoles } from '../defaultRoles.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { ACCOUNT_ADMINS, accountRoleOf } from '../accountMembership.js';
import { SIGNUP_APPS, createAccountWithOwner, createCompany } from '../accountProvisioning.js';
import { sendTemplate } from '../mailer.js';
import { grantOutsideAccess } from '../outsideAccess.js';
import { DEFAULT_POLICY, validatePassword } from '../policy.js';
import { trialOffer } from '../trialPlan.js';
import { applyStart, createStart } from './apply.js';
import { orderAreas } from './registry.js';
import { SetupError, assertAccountAdmin, loadSetup } from './setups.js';

/**
 * Start a client from a setup (plan U6, KTD5, R7, R8). The CA firm names the
 * client's company and email; CLOR keeps a CompanyStart row in `waiting` and
 * mails the client a proof link. Nothing else exists until the client opens the
 * link and accepts: then the client's account (the client owns it and its
 * trial), the company, the setup applied into it, and outside access for the
 * CA who started it. Until then nobody, the CA included, can use the company,
 * because there is none.
 *
 * The token is shown once, in the email, and stored only as a hash. Accepting
 * moves the row out of `waiting` under a conditional update, so a double click
 * or two tabs build one company.
 */

export const CLIENT_START_DAYS = 14;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const APP_URL = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
const scoped = <T>(label: string, fn: () => Promise<T>) => outsideTenant(`client start: ${label}`, fn);

const cleanCompanyName = (v: unknown) => {
  const n = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (n.length < 2) throw new SetupError(400, 'Give the client’s company name.', 'COMPANY_NAME_REQUIRED');
  if (n.length > 120) throw new SetupError(400, 'Keep the company name under 120 characters.', 'COMPANY_NAME_TOO_LONG');
  return n;
};
const cleanEmail = (v: unknown) => {
  const e = String(v ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new SetupError(400, 'Give the client’s email address.', 'CLIENT_EMAIL_REQUIRED');
  return e;
};

type StartRow = {
  id: string; setupId: string | null; companyName: string | null; clientEmail: string | null; status: string; areas: unknown;
  orgId: string | null; expiresAt: Date | null; lastSentAt: Date | null; sendCount: number; createdAt: Date; createdByUserId: string;
};

/** What the CA's page shows of a client start (never the token). */
const view = (s: StartRow) => ({
  id: s.id,
  setupId: s.setupId,
  companyName: s.companyName,
  clientEmail: s.clientEmail,
  status: s.status === 'waiting' && s.expiresAt && s.expiresAt < new Date() ? 'expired' : s.status,
  areas: s.areas,
  orgId: s.orgId,
  expiresAt: s.expiresAt,
  lastSentAt: s.lastSentAt,
  sendCount: s.sendCount,
  createdAt: s.createdAt,
});

async function mailClient(start: { id: string; accountId: string; createdByUserId: string; companyName: string; clientEmail: string }, token: string, expiresAt: Date) {
  const [ca, account] = await scoped('who started it, for the email', () =>
    Promise.all([
      platformPrisma.user.findUnique({ where: { id: start.createdByUserId }, select: { fullName: true, email: true } }),
      platformPrisma.account.findUnique({ where: { id: start.accountId }, select: { name: true } }),
    ])
  );
  const caName = ca?.fullName ? (account?.name && account.name !== ca.fullName ? `${ca.fullName} of ${account.name}` : ca.fullName) : account?.name || 'Your accountant';
  /* The outbox row is the account's, not one company's: written outside any company's scope, saying why. */
  await scoped('the proof email', () => sendTemplate({
    templateKey: 'company_start.invite',
    to: start.clientEmail,
    accountId: start.accountId,
    relatedType: 'CompanyStart',
    relatedId: start.id,
    transactional: true,
    data: {
      caName,
      companyName: start.companyName,
      acceptUrl: `${APP_URL()}/take-over?token=${token}`,
      expiresOn: expiresAt.toISOString().slice(0, 10),
    },
  }));
}

const freshToken = () => {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: sha256(token), expiresAt: new Date(Date.now() + CLIENT_START_DAYS * 86_400_000) };
};

/** POST /accounts/setups/:id/start — an owner or administrator of the setup's account. */
export async function startClient(input: { accountId: string; userId: string; setupId: string; companyName: unknown; clientEmail: unknown; areas?: unknown }) {
  await assertAccountAdmin(input.accountId, input.userId);
  const setup = await loadSetup(input.accountId, input.setupId);
  const companyName = cleanCompanyName(input.companyName);
  const clientEmail = cleanEmail(input.clientEmail);
  const saved = (setup.areas as string[]) || [];
  const areas = input.areas === undefined ? saved : orderAreas(input.areas).filter((k) => saved.includes(k));
  if (!areas.length) throw new SetupError(400, 'Pick at least one area to copy.', 'SETUP_AREAS_REQUIRED');
  const open = await scoped('one open start per client email', () =>
    platformPrisma.companyStart.findFirst({ where: { accountId: input.accountId, clientEmail, status: 'waiting', companyName }, select: { id: true } })
  );
  if (open) throw new SetupError(409, 'This client already has a start waiting for that company. Send the email again from the list.', 'START_WAITING');

  const start = await createStart({ accountId: input.accountId, userId: input.userId, orgId: null, source: 'setup', setupId: setup.id, areas, clientEmail, companyName, status: 'waiting' });
  const { token, tokenHash, expiresAt } = freshToken();
  const row = await scoped('the proof link', () =>
    platformPrisma.companyStart.update({ where: { id: start.id }, data: { tokenHash, expiresAt, lastSentAt: new Date(), sendCount: 1 } })
  );
  await mailClient({ id: row.id, accountId: row.accountId, createdByUserId: row.createdByUserId, companyName, clientEmail }, token, expiresAt);
  return { start: view(row), token };
}

/** The account's client starts, newest first. */
export async function listClientStarts(accountId: string, userId: string) {
  await assertAccountAdmin(accountId, userId);
  const rows = await scoped('the CA firm’s list', () =>
    platformPrisma.companyStart.findMany({ where: { accountId, source: 'setup', clientEmail: { not: null }, status: { not: 'cancelled' } }, orderBy: { createdAt: 'desc' } })
  );
  return rows.map(view);
}

async function ownWaiting(accountId: string, id: string) {
  const row = await scoped('one start of the account', () => platformPrisma.companyStart.findFirst({ where: { id: String(id || ''), accountId, source: 'setup' } }));
  if (!row) throw new SetupError(404, 'No such client start.', 'START_NOT_FOUND');
  if (row.status !== 'waiting') throw new SetupError(409, 'The client has already taken this company over, or it was cancelled.', 'START_NOT_WAITING');
  return row;
}

/** A new link and a new date; the old link stops working. */
export async function resendClientStart(input: { accountId: string; userId: string; id: string }) {
  await assertAccountAdmin(input.accountId, input.userId);
  const row = await ownWaiting(input.accountId, input.id);
  const { token, tokenHash, expiresAt } = freshToken();
  const next = await scoped('a fresh proof link', () =>
    platformPrisma.companyStart.update({ where: { id: row.id }, data: { tokenHash, expiresAt, lastSentAt: new Date(), sendCount: { increment: 1 } } })
  );
  await mailClient({ id: row.id, accountId: row.accountId, createdByUserId: row.createdByUserId, companyName: String(row.companyName), clientEmail: String(row.clientEmail) }, token, expiresAt);
  return { start: view(next), token };
}

export async function cancelClientStart(input: { accountId: string; userId: string; id: string }) {
  await assertAccountAdmin(input.accountId, input.userId);
  const row = await ownWaiting(input.accountId, input.id);
  const done = await scoped('cancel', () => platformPrisma.companyStart.updateMany({ where: { id: row.id, status: 'waiting' }, data: { status: 'cancelled', tokenHash: null } }));
  if (!done.count) throw new SetupError(409, 'The client has already taken this company over, or it was cancelled.', 'START_NOT_WAITING');
}

async function liveByToken(token: string) {
  const t = String(token || '');
  const row = t ? await platformPrisma.companyStart.findUnique({ where: { tokenHash: sha256(t) } }) : null;
  if (!row || row.status !== 'waiting') throw new SetupError(404, 'This link is not valid. Ask your accountant to send it again.', 'INVALID_TOKEN');
  if (!row.expiresAt || row.expiresAt < new Date()) throw new SetupError(410, 'This link has expired. Ask your accountant to send it again.', 'EXPIRED');
  return row;
}

/** What the client sees before taking the company over. */
export async function previewClientStart(token: string) {
  return scoped('preview', async () => {
    const row = await liveByToken(token);
    const [ca, account, existing] = await Promise.all([
      platformPrisma.user.findUnique({ where: { id: row.createdByUserId }, select: { fullName: true } }),
      platformPrisma.account.findUnique({ where: { id: row.accountId }, select: { name: true } }),
      platformPrisma.user.findFirst({ where: { email: { equals: String(row.clientEmail), mode: 'insensitive' } }, select: { id: true } }),
    ]);
    return {
      email: row.clientEmail,
      companyName: row.companyName,
      startedBy: ca?.fullName || null,
      firmName: account?.name || null,
      expiresAt: row.expiresAt,
      hasLogin: Boolean(existing),
    };
  });
}

/** The state the new company is registered in: the setup's source company's head office, when it is still there. */
async function sourceState(setupAccountId: string, setupId: string) {
  const setup = await loadSetup(setupAccountId, setupId).catch(() => null);
  if (!setup) return '';
  const branch = await platformPrisma.branch.findFirst({ where: { orgId: setup.sourceOrgId, parentBranchId: null }, orderBy: { createdAt: 'asc' }, select: { state: true } });
  return branch?.state || '';
}

/**
 * Take the company over. Either the caller is signed in with the client email
 * (and is an owner or administrator of their own account, where the company is
 * made), or no CLOR login exists for it and one is made with the name and
 * password given. The link proves the email either way.
 */
export async function acceptClientStart(input: { token?: unknown; signedInUserId?: string | null; fullName?: unknown; password?: unknown }) {
  return scoped('accept', async () => {
    const row = await liveByToken(String(input.token || ''));
    const email = String(row.clientEmail);
    let user = await platformPrisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, accountId: true, isActive: true } });

    if (user) {
      if (!input.signedInUserId) throw new SetupError(401, 'You already have a CLOR sign-in. Sign in with it to take the company over.', 'SIGN_IN_REQUIRED');
      if (input.signedInUserId !== user.id) throw new SetupError(403, `This link is for ${email}. Sign in with that address to take the company over.`, 'WRONG_PERSON');
      if (!user.isActive) throw new SetupError(403, 'Your sign-in is switched off.', 'INACTIVE');
      const role = await accountRoleOf(user.accountId, user.id);
      if (!role || !ACCOUNT_ADMINS.includes(role)) throw new SetupError(403, 'Only an owner or administrator of your account can add a company to it.', 'ACCOUNT_ROLE_REQUIRED');
    } else {
      if (input.signedInUserId) throw new SetupError(403, `This link is for ${email}. Sign out, then open the link again.`, 'WRONG_PERSON');
      const fullName = String(input.fullName || '').trim();
      if (fullName.length < 2) throw new SetupError(400, 'Tell us your name.', 'BAD_NAME');
      const weak = validatePassword(String(input.password || ''), DEFAULT_POLICY);
      if (weak) throw new SetupError(400, weak, 'WEAK_PASSWORD');
    }

    /* The guard: only the request that moves the row out of `waiting` builds anything. */
    const claimed = await platformPrisma.companyStart.updateMany({ where: { id: row.id, status: 'waiting' }, data: { status: 'setting_up', tokenHash: null } });
    if (!claimed.count) throw new SetupError(409, 'This company has already been taken over.', 'ALREADY_ACCEPTED');

    try {
      if (!user) {
        const offer = await trialOffer();
        const plan = { ...SIGNUP_APPS, status: 'trialing' as const, trialEndsAt: new Date(Date.now() + offer.trialDays * 86_400_000) };
        const passwordHash = await bcrypt.hash(String(input.password), Number(process.env.BCRYPT_ROUNDS || 12));
        const made = await createAccountWithOwner({ email, name: String(input.fullName).trim(), accountName: String(row.companyName), passwordHash, plan });
        user = { id: made.user.id, accountId: made.user.accountId, isActive: true };
      }
      /* The link went to this address and was opened: the address is proved. */
      await platformPrisma.user.updateMany({ where: { id: user.id, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });

      const { org, branch } = await createCompany({
        accountId: user.accountId,
        userId: user.id,
        companyName: String(row.companyName),
        state: await sourceState(row.accountId, String(row.setupId)),
      });
      await platformPrisma.companyStart.update({ where: { id: row.id }, data: { orgId: org.id } });
      await applyStart(row.id);

      /* The CA who started it works in it as an administrator from outside (OutsideAccess: every app the company has). */
      const ca = await platformPrisma.user.findUnique({ where: { id: row.createdByUserId }, select: { id: true, accountId: true } });
      if (ca && ca.id !== user.id) await letTheCaIn({ accountId: user.accountId, orgId: org.id, branchId: branch.id, caUserId: ca.id, caAccountId: ca.accountId, byUserId: user.id });

      return { accepted: true, email, orgId: org.id, created: !input.signedInUserId };
    } catch (err) {
      await platformPrisma.companyStart.update({ where: { id: row.id }, data: { status: 'failed' } }).catch(() => {});
      throw err;
    }
  });
}

async function letTheCaIn(t: { accountId: string; orgId: string; branchId: string; caUserId: string; caAccountId: string; byUserId: string }) {
  await runInTenant(t.orgId, async () => {
    await platformPrisma.userOrgMembership.upsert({
      where: { accountId_orgId_userId: { accountId: t.accountId, orgId: t.orgId, userId: t.caUserId } },
      update: {},
      create: { accountId: t.accountId, orgId: t.orgId, userId: t.caUserId },
    });
    await platformPrisma.userBranchMembership.upsert({
      where: { accountId_orgId_branchId_userId: { accountId: t.accountId, orgId: t.orgId, branchId: t.branchId, userId: t.caUserId } },
      update: {},
      create: { accountId: t.accountId, orgId: t.orgId, branchId: t.branchId, userId: t.caUserId },
    });
    /*
     * The CA gets the standard Accountant role, never Owner: the client owns
     * the company, and its owner can widen or narrow the CA's access (or give
     * the Accountant role to anyone else) from the users screen.
     */
    await ensureDefaultRoles(t.accountId, t.orgId, t.byUserId);
    const accountant = await platformPrisma.role.findFirst({
      where: { accountId: t.accountId, orgId: t.orgId, branchId: null, name: ROLE_PRESETS.ACCOUNTANT.label },
      select: { id: true },
    });
    if (accountant) {
      await platformPrisma.userRoleAssignment
        .create({ data: { accountId: t.accountId, orgId: t.orgId, branchId: null, userId: t.caUserId, roleId: accountant.id, createdByUserId: t.byUserId } })
        .catch((err: any) => {
          if (String(err?.code || '') !== 'P2002') throw err;
        });
    }
    await grantOutsideAccess({ accountId: t.accountId, orgId: t.orgId, userId: t.caUserId, homeAccountId: t.caAccountId, byUserId: t.byUserId, apps: null });
  });
}
