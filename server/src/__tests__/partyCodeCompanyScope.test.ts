import { expect, it } from 'vitest';
import { getFeatures } from '../services/features.js';

it('keeps customer and vendor code switches specific to each company', async () => {
  const profiles: Record<string, string> = {
    configured: JSON.stringify({ partyCodeSettings: { customer: { prefix: 'CU' }, vendor: { prefix: 'VE' } } }),
    fresh: '{}',
  };
  const db = {
    featureSetting: { findMany: async () => [] },
    org: { findFirst: async ({ where }: { where: { id: string } }) => ({ profileJson: profiles[where.id] }) },
    orgMaster: { findFirst: async () => null },
    accountEntitlement: { findUnique: async () => null },
  } as any;

  const configured = await getFeatures('account', 'configured', db);
  const fresh = await getFeatures('account', 'fresh', db);

  expect(configured.customerCodes).toBe(true);
  expect(configured.vendorCodes).toBe(true);
  expect(fresh.customerCodes).toBe(false);
  expect(fresh.vendorCodes).toBe(false);
});
