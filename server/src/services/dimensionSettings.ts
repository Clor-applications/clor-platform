import type { DbClient } from '../utils/dbClient.js';
import { isFeatureEnabled } from './features.js';

/** Organisation feature owns availability; per-kind rows own allocation preferences. */
export async function dimensionSettingsFor(db: DbClient, accountId: string, orgId: string) {
  const enabled = await isFeatureEnabled(accountId, orgId, 'costCenters');
  const rows = await db.dimensionSetting.findMany({ where: { accountId, orgId } });
  return (['COST_CENTRE', 'PROFIT_CENTRE'] as const).map(kind => ({
    kind, mandatory: false, headerAllocation: true, lineAllocation: true, multipleAllocations: false,
    automaticRules: false, defaultDimensionId: null as string | null,
    ...rows.find(row => row.kind === kind), enabled,
  }));
}
