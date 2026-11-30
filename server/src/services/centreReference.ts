import type { DbClient } from '../utils/dbClient.js';

/** Keep the existing accounting-owned reference contract used by Payroll. */
export async function syncCentreReference(db: DbClient, centre: { id: string; sharedKey: string | null; accountId: string; orgId: string; name: string; isActive: boolean; createdByUserId: string }) {
  const id = centre.sharedKey || centre.id;
  await db.orgMaster.upsert({ where: { id }, create: { id, accountId: centre.accountId, orgId: centre.orgId, kind: 'COST_CENTER', name: centre.name, isActive: centre.isActive, createdByUserId: centre.createdByUserId, dataJson: '{}' }, update: { name: centre.name, isActive: centre.isActive } });
}
