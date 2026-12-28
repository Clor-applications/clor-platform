import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/platform/index.js';
import { z } from 'zod';
import type { PlatformDb } from '../../utils/platformPrisma.js';

export const DIRECTORY_PAGE = 50;
const FULL_LIMIT = 5000;
const positions = z.string().max(149).regex(/^(?:[0-9]|[1-4][0-9])(?:,(?:[0-9]|[1-4][0-9]))*$/)
  .transform(value => value.split(',').map(Number))
  .refine(list => list.every((index, i) => !i || index > list[i - 1]));

export const directoryQuery = z.strictObject({
  q: z.string().trim().max(120).default(''),
  account: z.string().trim().max(64).optional(),
  status: z.enum(['all', 'active', 'locked', 'deactivated', 'never', 'suspended', 'no-membership', 'left']).default('all'),
  sort: z.enum(['recent', 'oldest', 'nameAsc', 'nameDesc']).default('recent'),
  signIn: z.enum(['all', 'twofactor', 'password', 'sso']).default('all'),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
  exportCount: z.coerce.number().int().min(1).optional(),
  exportScope: z.enum(['page', 'selected', 'all']).optional(),
  positions: positions.optional(),
  reviewedVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).refine(({ exportCount, exportScope, positions, reviewedVersion, page }) => {
  if (!exportCount) return !exportScope && !positions && !reviewedVersion;
  if ((exportScope === 'selected') !== Boolean(positions)) return false;
  if (!exportScope || exportScope === 'all') return exportCount <= FULL_LIMIT && page === 0;
  return page * DIRECTORY_PAGE + (positions?.at(-1) ?? 0) < exportCount;
});
type Query = z.infer<typeof directoryQuery>;

type Entry = {
  id: string; accountId: string; fullName: string; email: string; code: string | null;
  createdAt: Date; lastLoginAt: Date | null; status: string; staff: string | null;
  authenticator: boolean; sms: boolean; method: 'sso' | 'password' | 'unknown'; provider: string | null;
};

// One definition for both the displayed state and the filter, before LIMIT.
// An older SSO login must not override a later successful password login.
export async function directoryEntries(db: PlatformDb, query: Query, now: Date) {
  const { q, account, status, signIn, sort, page, exportCount, exportScope } = query;
  const filters: Prisma.Sql[] = [];
  if (q) {
    const search = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    filters.push(Prisma.sql`(u.email ILIKE ${search} OR u."fullName" ILIKE ${search} OR u.code ILIKE ${search} OR u.id = ${q})`);
  }
  if (account) filters.push(Prisma.sql`(u."accountId" = ${account} OR EXISTS (
    SELECT 1 FROM "AccountMembership" m WHERE m."userId" = u.id AND m."accountId" = ${account}))`);
  if (signIn === 'twofactor') filters.push(Prisma.sql`(u."totpEnabledAt" IS NOT NULL OR u."smsTwoFactorEnabledAt" IS NOT NULL)`);
  if (signIn === 'password') filters.push(Prisma.sql`u."totpEnabledAt" IS NULL AND u."smsTwoFactorEnabledAt" IS NULL`);
  const state = Prisma.sql`CASE
    WHEN NOT u."isActive" THEN CASE WHEN u."leftAt" IS NULL THEN 'deactivated' ELSE 'left' END
    WHEN u."lockedUntil" > ${now} THEN 'locked'
    WHEN NOT EXISTS (SELECT 1 FROM "AccountMembership" m WHERE m."userId" = u.id) THEN 'no-membership'
    WHEN NOT EXISTS (SELECT 1 FROM "AccountMembership" m WHERE m."userId" = u.id AND m.status = 'ACTIVE') THEN 'suspended'
    WHEN u."lastLoginAt" IS NULL THEN 'never'
    ELSE 'active' END`;
  if (status !== 'all') filters.push(Prisma.sql`${state} = ${status}`);
  const login = Prisma.sql`LEFT JOIN LATERAL (
    SELECT e.id, e.detail FROM "AuthEvent" e WHERE e."userId" = u.id AND e."eventType" = 'LOGIN_SUCCESS'
    ORDER BY e."createdAt" DESC, e.id DESC LIMIT 1
  ) last_login ON TRUE`;
  if (signIn === 'sso') filters.push(Prisma.sql`last_login.detail LIKE 'SSO %'`);
  const where = filters.length ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}` : Prisma.empty;
  const [{ total }] = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM "User" u
    ${signIn === 'sso' ? login : Prisma.empty} ${where}`;
  if (exportCount && total !== exportCount) return null;
  const all = total <= FULL_LIMIT && (!exportCount || exportScope === 'all');
  const order = {
    nameAsc: Prisma.sql`u."fullName" ASC`, nameDesc: Prisma.sql`u."fullName" DESC`,
    oldest: Prisma.sql`u."lastLoginAt" ASC NULLS LAST, u."createdAt" DESC`,
    recent: Prisma.sql`u."lastLoginAt" DESC NULLS LAST, u."createdAt" DESC`,
  }[sort];
  // Never return an event detail as a password, code, or recovery hint.
  const users = await db.$queryRaw<Entry[]>`SELECT u.id, u."accountId", u."fullName", u.email, u.code,
    u."createdAt", u."lastLoginAt", ${state} AS status, staff.role AS staff,
    u."totpEnabledAt" IS NOT NULL AS authenticator, u."smsTwoFactorEnabledAt" IS NOT NULL AS sms,
    CASE WHEN last_login.detail LIKE 'SSO %' THEN 'sso'
         WHEN last_login.id IS NOT NULL AND (last_login.detail IS NULL OR last_login.detail = 'With a recovery code') THEN 'password'
         ELSE 'unknown' END AS method,
    CASE WHEN last_login.detail LIKE 'SSO %' THEN nullif(trim(substr(last_login.detail, 5)), '') END AS provider
    FROM "User" u ${login}
    LEFT JOIN "PlatformOperator" staff ON staff."userId" = u.id AND staff.active
    ${where} ORDER BY ${order}, u.id ASC LIMIT ${all ? total : DIRECTORY_PAGE} OFFSET ${all ? 0 : page * DIRECTORY_PAGE}`;
  return { users, total, all };
}

// The revision only checks freshness. Every request still needs current staff access.
export function directoryVersion(operator: string, role: string, query: Query, page: number | null, rows: unknown[]) {
  const { q, account, status, sort, signIn } = query;
  return createHash('sha256').update(JSON.stringify([operator, role, q, account, status, sort, signIn, page, rows])).digest('hex');
}
