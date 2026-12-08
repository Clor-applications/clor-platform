import { platformPrisma } from '../../../utils/platformPrisma.js';
import { APP_CATALOG } from '../../../constants/appCatalog.js';
import { appAccess } from '../../subscriptions.js';
import { counter, type AreaModule } from '../types.js';

/**
 * Apps switched on, and the company's other feature switches. An app switch is
 * copied only when the new company's account owns that app: a setup cannot
 * switch on something the plan does not cover.
 */
export const appsArea: AreaModule = {
  key: 'apps',
  label: 'Apps switched on',
  description: 'Which apps the company has switched on.',
  db: 'platform',
  after: [],
  tables: ['platform.FeatureSetting'],
  offered: true,
  async capture(source) {
    const rows = await platformPrisma.featureSetting.findMany({ where: { orgId: source.orgId }, select: { key: true, enabled: true }, orderBy: { key: 'asc' } });
    return { switches: rows };
  },
  async apply(tx, target, data) {
    const c = counter();
    const owned = new Set((await appAccess(target.accountId)).ownedApps);
    const appKeys = new Map(APP_CATALOG.filter((a) => a.featureKey).map((a) => [a.featureKey!, a.code]));
    for (const s of (data?.switches || []) as Array<{ key: string; enabled: boolean }>) {
      const app = appKeys.get(s.key);
      if (app && s.enabled && !owned.has(app)) continue;
      const had = await tx.featureSetting.findUnique({ where: { orgId_key: { orgId: target.orgId, key: s.key } }, select: { id: true } });
      await tx.featureSetting.upsert({
        where: { orgId_key: { orgId: target.orgId, key: s.key } },
        update: { enabled: Boolean(s.enabled), updatedByUserId: target.userId },
        create: { accountId: target.accountId, orgId: target.orgId, key: s.key, enabled: Boolean(s.enabled), updatedByUserId: target.userId },
      });
      had ? c.reused++ : c.created++;
    }
    return c;
  },
};
