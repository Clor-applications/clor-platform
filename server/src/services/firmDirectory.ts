import { platformPrisma as db } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { signInEntry } from './signInRules.js';

/** The firm's own staff and the clients this administrator is also allowed to
 * open. Never return a client's records or collect other firms' assignments. */
export function firmDirectory(accountId: string, userId: string) {
  return outsideTenant('CA workspace: current grants shared with the firm administrator', async () => {
    const [account, viewer] = await Promise.all([
      db.account.findFirst({ where: { id: accountId, isCaFirm: true, suspendedAt: null }, select: { id: true } }),
      db.user.findFirst({ where: { id: userId, accountId, isActive: true }, select: { email: true, emailVerifiedAt: true } }),
    ]);
    if (!account || !viewer) return null;
    const [staff, entry, grants] = await Promise.all([
      db.accountMembership.findMany({ where: { accountId, status: 'ACTIVE' }, select: { userId: true } }),
      signInEntry(userId, viewer),
      db.outsideAccess.findMany({
        where: { homeAccountId: accountId, accountId: { not: accountId }, status: 'ACTIVE',
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        select: { orgId: true, accountId: true, userId: true, expiresAt: true },
      }),
    ]);
    const members = new Set(staff.map(m => m.userId));
    if (!members.has(userId)) return null;
    const visible = grants.filter(g => g.userId === userId && !entry.closed.has(g.orgId));
    if (!visible.length) return { clients: [] };
    const links = await db.userOrgMembership.findMany({
      where: {
        orgId: { in: visible.map(g => g.orgId) }, userId: { in: [...members] },
        org: { archivedAt: null, account: { suspendedAt: null } }, user: { accountId, isActive: true },
      },
      select: { orgId: true, accountId: true, userId: true, user: { select: { fullName: true } } },
    });
    const key = (m: { accountId: string; orgId: string; userId: string }) => JSON.stringify([m.accountId, m.orgId, m.userId]);
    const byPerson = new Map(links.map(m => [key(m), m.user.fullName || 'Team member']));
    const teamByClient = new Map<string, string[]>();
    for (const grant of grants) {
      const name = byPerson.get(key(grant));
      if (!name || grant.userId === userId) continue;
      const team = teamByClient.get(grant.orgId) ?? [];
      team.push(name);
      teamByClient.set(grant.orgId, team);
    }
    const clients = visible.filter(client => byPerson.has(key(client))).map(client => ({
      orgId: client.orgId, expiresAt: client.expiresAt, team: (teamByClient.get(client.orgId) ?? []).sort(),
    }));
    return { clients };
  });
}
