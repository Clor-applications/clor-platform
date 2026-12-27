/**
 * The plugins CLOR sells (docs/platform/PLUGINS-PLAN.md, step 1).
 *
 * A plugin is not an app. It adds screens, cards and jobs to apps a company
 * already has, and it is worth nothing without one of them: Compliance needs
 * books, a payroll or a staff record to watch; POS needs Books to post to.
 * So a plugin is bought like an app (a subscription item whose `appCode` is
 * the plugin's code) but is usable only while one of the apps it `requires`
 * is usable too.
 *
 * Kept apart from APP_CATALOG on purpose: billing, pricing, signup and the
 * website list every app in that catalogue, and a plugin must not appear
 * there as if it were an app. Plugins reach those screens when they are
 * ready to sell, one by one.
 */
export type PluginDef = {
  code: string;
  name: string;
  blurb: string;
  /** Any one of these apps, usable, makes the plugin usable. */
  requires: string[];
  /** The permission module its routes are guarded by (middleware/rbac.ts). */
  module: string;
  /** False = planned, not sold yet. */
  available: boolean;
  /** Built enough for CLOR staff to put it on a customer's plan by hand (Ops, Change apps), before it is sold. */
  grantable: boolean;
};

export const PLUGIN_CATALOG: PluginDef[] = [
  {
    code: 'compliance',
    name: 'Compliance',
    blurb: 'Period locks, an auditor portal, audit packs and proof of every filing.',
    requires: ['accounting', 'payroll', 'people'],
    module: 'COMPLIANCE',
    available: false,
    grantable: true,
  },
  {
    code: 'analytics',
    name: 'Analytics',
    blurb: 'Trends and saved reports across your books, payroll and people.',
    requires: ['accounting', 'payroll', 'people', 'attendance'],
    module: 'ANALYTICS',
    available: false,
    grantable: false,
  },
  {
    code: 'pos',
    name: 'Point of sale',
    blurb: 'A till for the shop floor that posts each day to Books.',
    requires: ['accounting'],
    module: 'POS',
    available: false,
    grantable: false,
  },
];

export const PLUGIN_CODES = PLUGIN_CATALOG.map((p) => p.code);
export const pluginByCode = (code: string) => PLUGIN_CATALOG.find((p) => p.code === code) || null;
export const pluginForModule = (module: string) => PLUGIN_CATALOG.find((p) => p.module === module) || null;
export const isPlugin = (code: string) => Boolean(pluginByCode(code));
export const isGrantablePlugin = (code: string) => Boolean(pluginByCode(code)?.grantable);

/** Whether a plugin has one of the apps it needs among `apps`. */
export const pluginHostIn = (code: string, apps: string[]) => {
  const plugin = pluginByCode(code);
  return !plugin || plugin.requires.some((a) => apps.includes(a));
};

/**
 * The codes from `codes` that may be used, given the apps beside them: every
 * app stays, and a plugin stays only with one of the apps it requires.
 */
export const withPluginHosts = (codes: string[]) => codes.filter((c) => pluginHostIn(c, codes));

/** "Books, Payroll or People": the apps a plugin works with, as a sentence says them. */
export const requiresWords = (plugin: PluginDef, names: Record<string, string>) => {
  const list = plugin.requires.map((c) => names[c] || c);
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list[0] || '';
};
