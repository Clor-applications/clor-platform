import { runInTenant } from '../utils/tenantScope.js';
import { getFeatures } from './features.js';
import { appAccess } from './subscriptions.js';

/** The apps a company can open under its switches and the account's plan. */
export async function enabledAppsByCompany(accountId: string, orgIds: string[]) {
  const access = await appAccess(accountId);
  const appsByOrg = new Map<string, string[]>();
  for (const orgId of orgIds) {
    const features = await runInTenant(orgId, () => getFeatures(accountId, orgId));
    const enabled = ['accounting', ...(['people', 'attendance', 'payroll'] as const).filter((app) => features[app])];
    appsByOrg.set(orgId, access.restricted ? enabled.filter((app) => access.ownedApps.includes(app)) : enabled);
  }
  return appsByOrg;
}
