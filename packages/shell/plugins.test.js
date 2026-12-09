import { describe, expect, it, afterEach } from 'vitest';

import { pluginScreenKey, pluginsFor, slotContributions, withPlugins } from '@platform/plugins';
import { appById, setActivePlugins } from './registry';

/**
 * Plugins add to host apps only where a host allows it, only for a company
 * that has the plugin and an app it works with, and never change what a
 * company without plugins sees (docs/platform/PLUGINS-PLAN.md, step 1).
 */

const Hello = () => null;
const Card = () => null;
const hello = {
  id: 'hello',
  name: 'Hello',
  requires: ['people'],
  contributes: {
    rail: [{ app: 'people', label: 'Hello', items: [{ key: 'greet', label: 'Greet', permission: 'PEOPLE::Employees::VIEW' }, { key: 'missing', label: 'No screen' }] }],
    screens: { greet: Hello },
    slots: [{ slot: 'people.employee', label: 'Hello', component: Card }, { slot: 'payroll.run', label: 'Hello', component: Card }],
  },
};

afterEach(() => setActivePlugins([]));

describe('which plugins a company has', () => {
  it('needs the plugin bought and an app it works with', () => {
    expect(pluginsFor(['people', 'hello'], [hello])).toEqual([hello]);
    expect(pluginsFor(['people'], [hello])).toEqual([]);
    expect(pluginsFor(['payroll', 'hello'], [hello])).toEqual([]);
  });
});

describe('merging into a host app', () => {
  const people = appById('people');

  it('adds the rail group, its screens under plugin keys, and a module before Settings', () => {
    const app = withPlugins(people, [hello]);
    const key = pluginScreenKey('hello', 'greet');
    expect(app.screens[key]).toBe(Hello);
    expect(app.nav.find((n) => n.key === key)).toMatchObject({ label: 'Greet', plugin: 'hello' });
    const mods = app.modules.map((m) => m.key);
    const at = mods.indexOf('plugin:hello:Hello');
    expect(at).toBeGreaterThan(-1);
    if (mods.includes('settings')) expect(at).toBe(mods.indexOf('settings') - 1);
  });

  it('leaves out an item with no screen', () => {
    const app = withPlugins(people, [hello]);
    expect(app.nav.some((n) => n.key === 'hello:missing')).toBe(false);
  });

  it('keeps the host as it was: no plugins, a host that allows no rail, or another app', () => {
    expect(withPlugins(people, [])).toBe(people);
    expect(withPlugins({ ...people, slots: [] }, [hello]).nav).toBe(people.nav);
    const payroll = appById('payroll');
    expect(withPlugins(payroll, [hello])).toBe(payroll);
  });

  it('never overwrites a host screen', () => {
    const app = withPlugins(people, [hello]);
    for (const key of Object.keys(people.screens)) expect(app.screens[key]).toBe(people.screens[key]);
  });
});

describe('the shell registry', () => {
  it('answers with plugins merged for the company being worked in, and plainly otherwise', () => {
    const plain = appById('people');
    setActivePlugins(['people', 'hello'], [hello]);
    const withHello = appById('people');
    expect(withHello.screens['hello:greet']).toBe(Hello);
    expect(appById('people')).toBe(withHello);
    setActivePlugins(['people'], [hello]);
    expect(appById('people')).toBe(plain);
  });
});

describe('named places on host screens', () => {
  it('gives a slot only what was contributed to it, and only where the host allows it', () => {
    const host = { id: 'people', slots: ['rail', 'people.employee'] };
    expect(slotContributions(host, [hello], 'people.employee')).toEqual([{ slot: 'people.employee', label: 'Hello', component: Card, plugin: 'hello' }]);
    expect(slotContributions({ id: 'payroll', slots: ['rail'] }, [hello], 'payroll.run')).toEqual([]);
  });
});

describe('the company app list', () => {
  it('adds plugins the server counts as usable, beside the switched-on apps', async () => {
    const { visibleApps } = await import('@platform/auth');
    const billing = { restricted: true, ownedApps: ['people', 'payroll', 'compliance'], entitledApps: ['people', 'payroll', 'compliance'] };
    expect(visibleApps(['accounting', 'people', 'payroll'], billing)).toEqual(['people', 'payroll', 'compliance']);
    /* An app with its switch off stays off even though it is entitled. */
    expect(visibleApps(['accounting', 'people'], billing)).toEqual(['people', 'compliance']);
    expect(visibleApps(['accounting', 'people'], { restricted: true, ownedApps: ['people'], entitledApps: ['people'] })).toEqual(['people']);
    expect(visibleApps(['accounting'], null)).toEqual(['accounting']);  });

  it('keeps a lapsed company reading the plugins it owns, as it reads its apps', async () => {
    const { visibleApps } = await import('@platform/auth');
    const lapsed = { restricted: true, ownedApps: ['accounting', 'people', 'analytics'], entitledApps: [] };
    expect(visibleApps(['accounting', 'people'], lapsed)).toEqual(['accounting', 'people', 'analytics']);
    /* Not restricted: only what is entitled now. */
    expect(visibleApps(['accounting', 'people'], { restricted: false, ownedApps: ['analytics'], entitledApps: [] })).toEqual(['accounting', 'people']);
  });
});
