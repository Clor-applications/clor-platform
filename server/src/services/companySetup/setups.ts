import { platformPrisma } from '../../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { ACCOUNT_ADMINS, accountRoleOf } from '../accountMembership.js';
import { outsideAccessFor } from '../outsideAccess.js';
import { userIsAdmin } from '../roleGuards.js';
import { areaByKey, orderAreas } from './registry.js';

/**
 * Saved setups (plan U2, KTD1 and KTD4). A setup belongs to the saver's own
 * (home) account and is a snapshot: later changes to the source company never
 * reach it (R9).
 *
 * Who may save from a company:
 *  - an owner or administrator of their own account, and
 *  - the company is in that account, or the person reaches it through a live
 *    outside access (not suspended, revoked or expired) AND is an
 *    administrator inside that company (its Owner role or an ADMIN role).
 * Outside access alone is not enough: it may be scoped to a few apps, and a
 * setup reads roles and pay rules across all of them, so only somebody the
 * company itself made an administrator may take its setup away.
 */

export class SetupError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

const NAME_MAX = 80;
const cleanName = (v: unknown) => {
  const n = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!n) throw new SetupError(400, 'Give the setup a name.', 'SETUP_NAME_REQUIRED');
  if (n.length > NAME_MAX) throw new SetupError(400, `Keep the name under ${NAME_MAX} characters.`, 'SETUP_NAME_TOO_LONG');
  return n;
};

/** The caller is an owner or administrator of their own account; else 403. */
export async function assertAccountAdmin(accountId: string, userId: string) {
  const role = await accountRoleOf(accountId, userId);
  if (!role || !ACCOUNT_ADMINS.includes(role)) throw new SetupError(403, 'Only an owner or administrator of your account can manage saved setups.', 'ACCOUNT_ROLE_REQUIRED');
}

/** The company, when the caller may take its setup; 404 when they do not reach it at all. */
export async function reachableSource(accountId: string, userId: string, orgId: string) {
  const org = await outsideTenant('company setup: which account owns the source company', () =>
    platformPrisma.org.findUnique({ where: { id: String(orgId || '') }, select: { id: true, accountId: true, name: true } })
  );
  if (!org) throw new SetupError(404, 'Company not found.', 'COMPANY_NOT_FOUND');
  if (org.accountId === accountId) return org;
  const member = await outsideTenant('company setup: is the caller in that company', () =>
    platformPrisma.userOrgMembership.findFirst({ where: { orgId: org.id, userId }, select: { id: true } })
  );
  if (!member) throw new SetupError(404, 'Company not found.', 'COMPANY_NOT_FOUND');
  const access = await outsideAccessFor(userId, org.id, org.accountId);
  if (!access.own && 'refused' in access && access.refused) throw new SetupError(403, access.refused.error, access.refused.code);
  const admin = await outsideTenant('company setup: is the outside person an administrator there', () => userIsAdmin(org.accountId, org.id, userId));
  if (!admin) throw new SetupError(403, 'Only an administrator of that company can save its setup.', 'COMPANY_ADMIN_REQUIRED');
  return org;
}

/** Read the chosen areas from one company, as plain JSON keyed by area. */
export async function captureAreas(source: { accountId: string; orgId: string; userId: string }, keys: string[]) {
  const data: Record<string, unknown> = {};
  for (const key of keys) {
    const area = areaByKey.get(key)!;
    data[key] = await runInTenant(source.orgId, () => area.capture(source));
  }
  return data;
}

const view = (s: { id: string; name: string; sourceOrgId: string; areas: unknown; createdByUserId: string; createdAt: Date; updatedAt: Date }) => ({
  id: s.id,
  name: s.name,
  sourceOrgId: s.sourceOrgId,
  areas: s.areas,
  createdByUserId: s.createdByUserId,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});

const scoped = <T>(fn: () => Promise<T>) => outsideTenant('company setups: account-owned, checked against the caller\'s account', fn);

export async function listSetups(accountId: string) {
  const rows = await scoped(() => platformPrisma.companySetup.findMany({ where: { accountId }, orderBy: { createdAt: 'desc' } }));
  /* The source company's and the saver's names, for the list (U5); a company since closed or a person since gone shows none. */
  const [orgs, users] = await scoped(() =>
    Promise.all([
      platformPrisma.org.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sourceOrgId))] } }, select: { id: true, name: true } }),
      platformPrisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdByUserId))] } }, select: { id: true, fullName: true, email: true } }),
    ])
  );
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const userName = new Map(users.map((u) => [u.id, u.fullName || u.email]));
  return rows.map((r) => ({ ...view(r), sourceName: orgName.get(r.sourceOrgId) || null, createdByName: userName.get(r.createdByUserId) || null }));
}

export async function saveSetup(input: { accountId: string; userId: string; orgId: unknown; name: unknown; areas: unknown }) {
  await assertAccountAdmin(input.accountId, input.userId);
  const name = cleanName(input.name);
  const keys = orderAreas(input.areas);
  if (!keys.length) throw new SetupError(400, 'Pick at least one area to save.', 'SETUP_AREAS_REQUIRED');
  const org = await reachableSource(input.accountId, input.userId, String(input.orgId || ''));
  const data = await captureAreas({ accountId: org.accountId, orgId: org.id, userId: input.userId }, keys);
  try {
    const row = await scoped(() =>
      platformPrisma.companySetup.create({ data: { accountId: input.accountId, name, sourceOrgId: org.id, areas: keys, data: data as any, createdByUserId: input.userId } })
    );
    return view(row);
  } catch (err: any) {
    if (err?.code === 'P2002') throw new SetupError(409, 'A setup with that name already exists.', 'SETUP_NAME_TAKEN');
    throw err;
  }
}

async function ownSetup(accountId: string, id: string) {
  const row = await scoped(() => platformPrisma.companySetup.findFirst({ where: { id: String(id || ''), accountId } }));
  if (!row) throw new SetupError(404, 'Setup not found.', 'SETUP_NOT_FOUND');
  return row;
}

/** The whole setup, data included, for the apply engine. */
export const loadSetup = (accountId: string, id: string) => ownSetup(accountId, id);

export async function renameSetup(input: { accountId: string; userId: string; id: string; name: unknown }) {
  await assertAccountAdmin(input.accountId, input.userId);
  const name = cleanName(input.name);
  await ownSetup(input.accountId, input.id);
  try {
    return view(await scoped(() => platformPrisma.companySetup.update({ where: { id: input.id }, data: { name } })));
  } catch (err: any) {
    if (err?.code === 'P2002') throw new SetupError(409, 'A setup with that name already exists.', 'SETUP_NAME_TAKEN');
    throw err;
  }
}

export async function deleteSetup(input: { accountId: string; userId: string; id: string }) {
  await assertAccountAdmin(input.accountId, input.userId);
  await scoped(() => platformPrisma.$transaction(async tx => {
    // A waiting client will still need the saved areas after they open the link.
    const [setup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CompanySetup" WHERE id=${input.id} AND "accountId"=${input.accountId} FOR UPDATE`;
    if (!setup) throw new SetupError(404, 'Setup not found.', 'SETUP_NOT_FOUND');
    const inUse = await tx.companyStart.findFirst({
      where: { accountId: input.accountId, setupId: input.id, status: { in: ['waiting', 'setting_up', 'failed'] } }, select: { id: true },
    });
    if (inUse) throw new SetupError(409, 'A client still needs this setup. Check Client companies before deleting it.', 'SETUP_IN_USE');
    await tx.companySetup.delete({ where: { id: input.id } });
  }));
}
