/**
 * @vitest-environment node
 *
 * This file reads source, it does not render it. A jsdom for it costs about
 * twenty-five seconds of wall clock and is never touched.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every screen the product can put in the address bar can be opened from it.
 *
 * The app writes `#/<screen>` on every move, and reads it back only for keys
 * it recognises — the rail's, and Settings'. Reports live behind the Reports
 * hub, so none of them were recognised: clicking Trial Balance put
 * `#/trialBalance` in the address bar, and following that link, or reloading
 * on it, opened something else entirely. Twenty-eight screens handed out URLs
 * that lied.
 *
 * Checked here because the next screen added behind a hub will inherit the
 * same silence — nothing fails, the link just goes somewhere else.
 */

const SRC = dirname(dirname(fileURLToPath(import.meta.url)));
const app = readFileSync(join(SRC, 'App.jsx'), 'utf8');
const registry = readFileSync(join(SRC, 'features/settings/settingsRegistry.js'), 'utf8');
const admin = readFileSync(new URL('../../../../apps/admin/manifest.jsx', import.meta.url), 'utf8');

/* Screens that genuinely cannot stand up from a cold link, with the reason. */
const NEEDS_A_DOCUMENT = new Set([
  /* The single-ledger view is a ledger's own page; without one it is blank. */
  'ledger',
]);

// ADR-010 places account management and billing in the Admin Centre.
const ADMIN_CENTRE_SCREENS = new Map([
  ['settingsAccount', 'account: AccountOverview'],
  ['settingsBilling', 'billing: BillingPreview'],
]);

const screensInSwitch = () => {
  const from = app.indexOf('switch (active)');
  expect(from).toBeGreaterThan(-1);
  return new Set([...app.slice(from).matchAll(/^ {6}case '([A-Za-z0-9]+)':/gm)].map((m) => m[1]));
};

const hubScreens = () => {
  const from = app.indexOf('const HUB_SCREENS = new Set([');
  expect(from).toBeGreaterThan(-1);
  const to = app.indexOf(']);', from);
  return new Set([...app.slice(from, to).matchAll(/'([A-Za-z0-9]+)'/g)].map((m) => m[1]));
};

/* A rail entry always carries an icon, a permission or a feature beside its
   key — which is what tells it apart from a table column of the same name. */
const railScreens = () => {
  const out = new Set();
  for (const line of app.split('\n')) {
    if (!line.includes('key:')) continue;
    if (!/(icon:|Icon:|perm:|permAny:|feature:)/.test(line)) continue;
    const m = line.match(/key: '([A-Za-z0-9_]+)'/);
    if (m) out.add(m[1]);
  }
  return out;
};

const settingsScreens = () =>
  new Set([...registry.matchAll(/key: '([A-Za-z0-9]+)'/g)].map((m) => m[1]));

describe('the address bar', () => {
  it('can open every screen the render switch knows', () => {
    const known = new Set([...hubScreens(), ...railScreens(), ...settingsScreens()]);
    const orphans = [...screensInSwitch()].filter((k) => !known.has(k) && !NEEDS_A_DOCUMENT.has(k) && !ADMIN_CENTRE_SCREENS.has(k)).sort();
    expect(orphans).toEqual([]);
  });

  it('keeps account management and billing routed in the Admin Centre', () => {
    for (const [booksKey, adminRoute] of ADMIN_CENTRE_SCREENS) {
      expect(hubScreens().has(booksKey)).toBe(false);
      expect(railScreens().has(booksKey)).toBe(false);
      expect(admin).toContain(adminRoute);
    }
  });

  it('keeps the reports reachable — the set that started this', () => {
    const hub = hubScreens();
    for (const key of ['trialBalance', 'profitLoss', 'balanceSheet', 'cashFlow', 'gstr1', 'gstr3b', 'tds']) {
      expect(hub.has(key)).toBe(true);
    }
  });
});
