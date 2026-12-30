/** @vitest-environment node */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  SETTINGS_CATEGORIES,
  SETTINGS_ITEMS,
  breadcrumbFor,
  canOpenSetting,
  isSettingsKey,
  settingsBackTarget,
  groupedForCategory,
  searchSettingDestinations,
  searchSettings,
  settingFor,
  visibleCategories,
  visibleSettings,
} from './settingsRegistry';

/* src/features/settings/ → src/ */
const SRC = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const APP = readFileSync(join(SRC, 'App.jsx'), 'utf8');

const all = { can: () => true, isEnabled: () => true };

describe('nothing was lost on the way in', () => {
  /*
   * The rail group this replaces held thirty-four settings. A redesign that
   * quietly drops one is worse than the long rail it replaced: the setting is
   * still there, still doing something, and now unreachable.
   */
  it('every setting points at a screen the application already renders', () => {
    const missing = SETTINGS_ITEMS.filter((item) => !APP.includes(`case '${item.key}'`));
    expect(missing.map((m) => m.key)).toEqual([]);
  });

  /*
   * And nothing was lost on the way out either.
   *
   * The test above asks that every setting has a screen. Nobody asked the
   * reverse, and four screens fell through the gap: a working Backup page, a
   * second numbering page, a combined users-and-roles page and a terms page —
   * each rendering real code with no route to it from anywhere in the product.
   * Backup was the one that mattered: a company's own data, and the only way
   * out of it, reachable by nobody.
   */
  it('every settings screen has a route to it from somewhere', () => {
    /* Screens the switch answers to that look like settings. */
    const cases = [...APP.matchAll(/case '([A-Za-z0-9]+)':/g)].map((m) => m[1]);
    const settingsish = [...new Set(cases)].filter((k) => /^settings[A-Z]/.test(k));

    /*
     * Three ways in, and a screen needs one of them: the hub, the navigation
     * rail, or something in the product that navigates there — the profile is
     * reached from the account menu, and a person's own name is not a company
     * setting.
     */
    const inHub = new Set(SETTINGS_ITEMS.map((i) => i.key));

    const hub = APP.match(/const HUB_SCREENS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
    const directRoutes = new Set([...hub.matchAll(/^\s*'([^']+)',/gm)].map((m) => m[1]));

    const reachable = (key) =>
      inHub.has(key) ||
      directRoutes.has(key) ||
      APP.includes(`key: '${key}'`) ||
      APP.includes(`setActive('${key}')`);

    // Account and plan management are routed by the Admin Centre (ADR-010).
    const ownedByAdminCentre = new Set(['settingsAccount', 'settingsBilling']);
    expect(settingsish.filter((k) => !reachable(k) && !ownedByAdminCentre.has(k))).toEqual([]);
  });

  it('every setting belongs to a category that exists', () => {
    const ids = new Set(SETTINGS_CATEGORIES.map((c) => c.id));
    expect(SETTINGS_ITEMS.filter((i) => !ids.has(i.category)).map((i) => i.key)).toEqual([]);
  });

  it('names each screen once', () => {
    const keys = SETTINGS_ITEMS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('what a person may open', () => {
  /* The same two tests the rail applies, or a card counts what it cannot open. */
  it('hides a setting whose permission is refused', () => {
    const can = (p) => p !== 'SETTINGS::Users::VIEW';
    const keys = visibleSettings({ can, isEnabled: () => true }).map((i) => i.key);
    expect(keys).not.toContain('settingsUsers');
    expect(keys).toContain('settingsCompany');
  });

  it('keeps branch and warehouse administration under Organisation', () => {
    const isEnabled = (f) => f !== 'branches';
    const keys = visibleSettings({ can: () => true, isEnabled }).map((i) => i.key);
    expect(keys).toContain('settingsBranches');
    expect(keys).toContain('settingsWarehouses');
  });

  it('keeps centre settings out of the Organisation settings sidebar', () => {
    expect(visibleSettings({ can: () => true, isEnabled: () => true }).some((item) => item.key === 'dimensionSettings')).toBe(false);
  });

  it('lists Ledger codes only under Master Data', () => {
    const keys = visibleSettings({ can: () => true, isEnabled: () => true }).map((i) => i.key);
    expect(keys).not.toContain('codeNumbering');
    expect(SETTINGS_ITEMS.find((i) => i.key === 'codeNumbering')?.title).toBe('Ledger codes');
  });

  it('honours permission and feature checks on direct settings links', () => {
    expect(APP).toMatch(/if \(isSettingsRoute\(want\)[^\n]*return canOpenSetting\(want, \{ can, isEnabled \}\);/);
    expect(canOpenSetting('settingsCustomFields', all)).toBe(true);
    expect(canOpenSetting('settingsCustomFields', { ...all, can: () => false })).toBe(false);
    expect(canOpenSetting('settingsEmail', { ...all, isEnabled: (feature) => feature !== 'notifications' })).toBe(false);
    expect(canOpenSetting('unknown', all)).toBe(false);
  });

  it('drops a category once nothing in it is left', () => {
    const can = (p) => !['SETTINGS::Tax Settings::VIEW', 'MASTERS::GST Rates::VIEW'].includes(p);
    const ids = visibleCategories({ can, isEnabled: () => true }).map((c) => c.id);
    expect(ids).not.toContain('tax');
    expect(ids).toContain('organisation');
  });

  it('counts only what the card can open', () => {
    const can = (p) => p !== 'MASTERS::Company/Branch setup::VIEW';
    const org = visibleCategories({ can, isEnabled: () => true }).find((c) => c.id === 'organisation');
    expect(org.items.map((i) => i.key)).not.toContain('settingsBranches');
    expect(org.items.map((i) => i.key)).not.toContain('settingsWarehouses');
  });
});

describe('local navigation', () => {
  it('keeps Settings Back inside settings instead of jumping to reports', () => {
    expect(settingsBackTarget('reports')).toBe('settings');
    expect(settingsBackTarget('settingsCompany')).toBe('settings');
    expect(settingsBackTarget('settings')).toBe('settings');
  });

  it('returns to a document screen when settings was opened as an errand', () => {
    expect(settingsBackTarget('invoices')).toBe('invoices');
    expect(settingsBackTarget('bills')).toBe('bills');
  });

  it('omits the removed Security category and screens', () => {
    expect(groupedForCategory('security', all)).toEqual([]);
    expect(searchSettings('password', all)).toEqual([]);
  });

  it('keeps a group together wherever its members are declared', () => {
    // Exercise interleaving using a category whose normal settings have no group labels.
    const originalLength = SETTINGS_ITEMS.length;
    SETTINGS_ITEMS.push(
      { key: 'first', category: 'organisation', group: 'Documents' },
      { key: 'second', category: 'organisation', group: 'System' },
      { key: 'third', category: 'organisation', group: 'Documents' },
    );
    try {
      const groups = groupedForCategory('organisation', all).filter((group) => group.name);
      expect(groups.map((g) => [g.name, g.items.map((i) => i.key)])).toEqual([
        ['Documents', ['first', 'third']],
        ['System', ['second']],
      ]);
    } finally {
      SETTINGS_ITEMS.length = originalLength;
    }
  });

  /* One heading over the whole list says nothing the page title has not said. */
  it('leaves a short category ungrouped', () => {
    const groups = groupedForCategory('tax', all);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('');
    expect(groups[0].items.map((i) => i.key)).toEqual(['settingsTax', 'settingsTds']);
    const masters = APP.slice(APP.indexOf("key: 'mdm',"), APP.indexOf("type: 'group', key: 'settings'"));
    expect(masters).toContain("key: 'gstRates'");
  });
});

describe('search finds what people type', () => {
  it('matches a word the title does not contain', () => {
    /* "tds" used to reach the Payments pane by keyword; that pane was a
       capability surface and has gone to Features. The TDS settings page is
       what someone typing this is actually after. */
    expect(searchSettings('tds', all).map((i) => i.key)).toContain('settingsTds');
    expect(searchSettings('godown', all).map((i) => i.key)).toContain('settingsWarehouses');
  });

  it('puts the setting actually called that first', () => {
    expect(searchSettings('gst', all)[0].key).toBe('settingsTax');
    expect(searchSettings('roles', all)[0].key).toBe('settingsRoles');
  });

  it('finds the backup by the words somebody would reach for', () => {
    /* It was written, wired to a screen, and in no list — so no search could
       have found it either. */
    for (const word of ['backup', 'export', 'download', 'copy']) {
      expect(searchSettings(word, all).map((i) => i.key)).toContain('settingsDataBackup');
    }
    expect(visibleCategories(all).find((category) => category.id === 'organisation').items.map((item) => item.key)).toContain('settingsDataBackup');
  });

  it('keeps invoice configuration on the invoice and Master Data surfaces', () => {
    const invoiceActions = readFileSync(join(SRC, 'features/sales/RecurringInvoices.jsx'), 'utf8');
    const masters = APP.slice(APP.indexOf("key: 'mdm',"), APP.indexOf("type: 'group', key: 'settings'"));
    expect(invoiceActions).toContain("key: 'settingsInvoiceFields'");
    expect(masters).toContain("key: 'invoiceTemplates'");
    for (const key of ['settingsInvoiceFields', 'invoiceTemplates', 'recurringInvoices']) {
      expect(canOpenSetting(key, all)).toBe(true);
      expect(searchSettings('invoice', all).map((i) => i.key)).not.toContain(key);
    }
  });

  it('never offers what the person cannot open', () => {
    const can = (p) => p !== 'SETTINGS::Users::VIEW';
    expect(searchSettings('users', { can, isEnabled: () => true }).map((i) => i.key)).not.toContain('settingsUsers');
  });

  it('returns nothing for nothing', () => {
    expect(searchSettings('   ', all)).toEqual([]);
  });
});

describe('breadcrumbs', () => {
  it('reads Settings / category / setting, with the last one not a link', () => {
    const crumbs = breadcrumbFor('settingsRoles');
    expect(crumbs.map((c) => c.label)).toEqual(['Settings', 'User & Roles', 'Roles']);
    expect(crumbs[0].target).toBe('settings');
    expect(crumbs[1].target).toBe('category:usersRoles');
    expect(crumbs.at(-1).target).toBeNull();
  });

  it('falls back to Settings alone for a key it does not know', () => {
    expect(breadcrumbFor('nonsense').map((c) => c.label)).toEqual(['Settings']);
  });
});

describe('a whole screen is not framed as a settings panel', () => {
  /*
   * Recurring Invoices arrived in Settings with its own title, toolbar, five
   * summary tiles and a filterable table — and the settings frame added a
   * breadcrumb and a second copy of the title above it, then squeezed the
   * table into the column left over beside the settings nav.
   *
   * The rule that catches the next one: if the screen a setting opens renders
   * DocumentListShell, it is a list, not a setting, and must not be framed.
   */
  /** The component App returns for a key, read from its case arm. */
  const componentFor = (key) => {
    const at = APP.indexOf(`case '${key}':`);
    if (at < 0) return null;
    const arm = APP.slice(at, at + 800);
    const m = arm.match(/return\s*\(?\s*<([A-Z][A-Za-z0-9]*)/);
    return m ? m[1] : null;
  };

  /**
   * Whether that component builds a document list.
   *
   * Scoped to the component's own body, not its file: most of these live in
   * App.jsx, which mentions DocumentListShell in dozens of screens that have
   * nothing to do with this one. A file-level grep called every one of them a
   * list.
   */
  const isDocumentList = (name, sources) => {
    if (!name) return false;
    return sources.some((src) => {
      const at = Math.max(src.indexOf(`const ${name} = `), src.indexOf(`function ${name}(`));
      if (at < 0) return false;
      /* To the next top-level declaration, which is where this one ends. */
      const rest = src.slice(at + 1);
      const next = rest.search(/\n(?:export )?(?:const|function) [A-Z]/);
      return (next < 0 ? rest : rest.slice(0, next)).includes('DocumentListShell');
    });
  };

  it('no framed setting opens onto a document list', () => {
    const sources = readdirSync(SRC, { recursive: true })
      .filter((file) => file.endsWith('.jsx'))
      .map((file) => readFileSync(join(SRC, file), 'utf8'));
    const framed = SETTINGS_ITEMS.filter((i) => !i.standalone);
    const wrong = framed.filter((i) => isDocumentList(componentFor(i.key), sources));
    expect(wrong.map((i) => i.key)).toEqual([]);
  });

  it('opens the standalone ones outside the frame', () => {
    expect(isSettingsKey('recurringInvoices')).toBe(false);
    expect(isSettingsKey('paymentReminders')).toBe(false);
    /* A real settings panel still gets the frame. */
    expect(isSettingsKey('settingsTax')).toBe(true);
  });

  it('lists recurring invoices under Sales and finds standalone currency administration in Settings', () => {
    const sales = APP.slice(APP.indexOf("key: 'salesMenu',"), APP.indexOf("key: 'purchasesMenu',"));
    expect(sales).toContain("key: 'recurringInvoices'");
    expect(searchSettings('recurring', all)).toEqual([]);
    expect(searchSettings('forex', all).map((i) => i.key)).toEqual(['settingsCurrencies']);
    expect(settingFor('settingsCurrencies').standalone).toBe(true);
  });
  it('points directly to Sales for recurring invoices only when the user has access', () => {
    const find = (access) => searchSettingDestinations(' Recurring ', access).find((item) => item.key === 'recurringInvoices');
    expect(find(all)).toMatchObject({ key: 'recurringInvoices', destination: 'Opens in Sales' });
    expect(find({ ...all, can: () => false })).toBeUndefined();
    expect(find({ ...all, isEnabled: () => false })).toBeUndefined();
    expect(searchSettingDestinations('', all)).toEqual([]);
    expect(visibleCategories(all).flatMap((category) => category.items.map((item) => item.key))).not.toContain('recurringInvoices');
  });
});
