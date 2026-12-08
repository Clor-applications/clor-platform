import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * Plugins (docs/platform/PLUGINS-PLAN.md, step 1): bought like an app, usable
 * only beside one of the apps they work with, and guarded by the same
 * subscription ceiling as every app route.
 */

const db = vi.hoisted(() => ({ sub: null as any }));
vi.mock('../utils/platformPrisma.js', () => ({
  platformPrisma: {
    subscription: { findUnique: async () => db.sub },
    account: { findUnique: async () => null },
  },
}));

import { PLUGIN_CATALOG, pluginForModule, withPluginHosts } from '../constants/pluginCatalog.js';
import { APP_CATALOG } from '../constants/appCatalog.js';
import { appsForModule } from '../middleware/rbac.js';
import { appAccess, appStanding } from '../services/subscriptions.js';

const subWith = (codes: string[], status = 'active') => ({
  status,
  trialEndsAt: null,
  currentPeriodEnd: new Date(Date.now() + 30 * 864e5),
  items: codes.map((appCode) => ({ appCode })),
});

describe('plugin catalogue', () => {
  it('keeps plugins out of the app catalogue, so billing, pricing and signup never list them as apps', () => {
    const apps = new Set(APP_CATALOG.map((a) => a.code));
    for (const p of PLUGIN_CATALOG) expect(apps.has(p.code)).toBe(false);
  });

  it('names only real apps as what a plugin needs', () => {
    const apps = new Set(APP_CATALOG.map((a) => a.code));
    for (const p of PLUGIN_CATALOG) for (const r of p.requires) expect(apps.has(r)).toBe(true);
  });

  it('sells none of them yet', () => {
    expect(PLUGIN_CATALOG.every((p) => !p.available)).toBe(true);
  });

  it('drops a plugin with none of its apps beside it, and keeps every app', () => {
    expect(withPluginHosts(['pos'])).toEqual([]);
    expect(withPluginHosts(['pos', 'accounting'])).toEqual(['pos', 'accounting']);
    expect(withPluginHosts(['compliance', 'payroll'])).toEqual(['compliance', 'payroll']);
    expect(withPluginHosts(['pos', 'payroll'])).toEqual(['payroll']);
  });
});

describe('subscription ceiling for plugin routes', () => {
  it('maps each plugin module to its plugin, and leaves app modules alone', () => {
    expect(appsForModule('POS')).toEqual(['pos']);
    expect(appsForModule('COMPLIANCE')).toEqual(['compliance']);
    expect(appsForModule('ANALYTICS')).toEqual(['analytics']);
    expect(appsForModule('SALES')).toEqual(['accounting']);
    expect(pluginForModule('SALES')).toBeNull();
  });
});

describe('plugin entitlement', () => {
  beforeEach(() => {
    db.sub = null;
  });

  it('is usable when bought beside an app it works with', async () => {
    db.sub = subWith(['accounting', 'pos']);
    expect((await appAccess('a1')).entitledApps).toEqual(['accounting', 'pos']);
    expect(await appStanding('a1', 'pos')).toEqual({ state: 'entitled' });
  });

  it('is not on the plan when never bought', async () => {
    db.sub = subWith(['accounting']);
    expect(await appStanding('a1', 'pos')).toEqual({ state: 'none' });
  });

  it('reads but cannot change, with the reason, when its app is gone', async () => {
    db.sub = subWith(['payroll', 'pos']);
    expect((await appAccess('a1')).entitledApps).toEqual(['payroll']);
    const standing = await appStanding('a1', 'pos');
    expect(standing.state).toBe('lapsed');
    expect(standing.state === 'lapsed' && standing.reason).toMatch(/works with Books/);
  });

  it('lapses with the subscription like any app', async () => {
    db.sub = subWith(['accounting', 'pos'], 'past_due');
    expect((await appAccess('a1')).entitledApps).toEqual([]);
    expect((await appStanding('a1', 'pos')).state).toBe('lapsed');
  });

  it('is never given to a legacy account that was granted every app', async () => {
    db.sub = null;
    const access = await appAccess('a1');
    expect(access.entitledApps.some((c) => PLUGIN_CATALOG.some((p) => p.code === c))).toBe(false);
  });
});
