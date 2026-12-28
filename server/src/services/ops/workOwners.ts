import { operatorUserIds, type OperatorRole } from '../../middleware/operator.js';
import { platformPrisma, type PlatformDb } from '../../utils/platformPrisma.js';

const roles = {
  demo: ['SALES', 'BILLING', 'SUPPORT', 'SUPER_ADMIN'],
  renewal: ['SALES', 'BILLING', 'SUPER_ADMIN'],
  ticket: ['SUPPORT', 'SUPER_ADMIN'],
} satisfies Record<string, OperatorRole[]>;
type Kind = keyof typeof roles;

export async function workOwners(kind: Kind) {
  const admins = operatorUserIds();
  const people = await platformPrisma.user.findMany({
    where: { isActive: true, totpEnabledAt: { not: null },
      OR: [{ id: { in: [...admins] } }, { platformOperator: { active: true, role: { in: roles[kind] } } }] },
    select: { id: true, fullName: true, email: true, platformOperator: { select: { role: true } } },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
  });
  const counts = new Map<string, number>();
  for (const p of people) if (p.fullName) counts.set(p.fullName, (counts.get(p.fullName) ?? 0) + 1);
  return people.map(p => ({
    userId: p.id, role: admins.has(p.id) ? 'SUPER_ADMIN' : p.platformOperator?.role,
    name: !p.fullName ? p.email : counts.get(p.fullName) === 1 ? p.fullName : p.fullName + ' (' + p.email + ')',
  }));
}

// Keep sign-in and role valid until the write commits. Locking the person also
// serializes competing bookings when a demo host has no existing appointments.
export async function lockWorkOwner(tx: PlatformDb, kind: Kind, id: string) {
  const [person] = await tx.$queryRaw<{ fullName: string | null }[]>`
    SELECT "fullName" FROM "User" WHERE id = ${id} AND "isActive" AND "totpEnabledAt" IS NOT NULL FOR NO KEY UPDATE`;
  if (!person || operatorUserIds().has(id)) return person ?? null;
  const staff = await tx.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM "PlatformOperator"
    WHERE "userId" = ${id} AND active AND role = ANY(${roles[kind]}::text[]) FOR SHARE`;
  return staff.length ? person : null;
}
