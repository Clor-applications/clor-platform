import { platformPrisma } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { ACCOUNT_ADMINS } from '../accountMembership.js';

type Link = { id: string; createdByUserId: string; setupId: string | null };

// The person who issued the invitation will receive outside access on acceptance.
// Recheck the original firm, sender and saved setup even when a different admin resends.
export async function unavailableClientStarts(accountId: string, rows: Link[]) {
  if (!rows.length) return new Set<string>();
  return outsideTenant('client start: current firm, sender and template', async () => {
    const userIds = [...new Set(rows.map(r => r.createdByUserId))];
    const setupIds = [...new Set(rows.flatMap(r => r.setupId ? [r.setupId] : []))];
    const [firm, users, admins, setups] = await Promise.all([
      platformPrisma.account.findFirst({ where: { id: accountId, suspendedAt: null }, select: { id: true } }),
      platformPrisma.user.findMany({ where: { accountId, id: { in: userIds }, isActive: true }, select: { id: true } }),
      platformPrisma.accountMembership.findMany({ where: { accountId, userId: { in: userIds }, status: 'ACTIVE', role: { in: [...ACCOUNT_ADMINS] } }, select: { userId: true } }),
      platformPrisma.companySetup.findMany({ where: { accountId, id: { in: setupIds } }, select: { id: true } }),
    ]);
    const active = new Set(users.map(u => u.id));
    const allowed = new Set(admins.map(a => a.userId));
    const saved = new Set(setups.map(s => s.id));
    return new Set(rows.filter(r => !firm || !r.setupId || !saved.has(r.setupId)
      || !active.has(r.createdByUserId) || !allowed.has(r.createdByUserId)).map(r => r.id));
  });
}
