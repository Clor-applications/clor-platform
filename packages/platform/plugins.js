/**
 * Plugins in the shell (docs/platform/PLUGINS-PLAN.md, step 1).
 *
 * A plugin is a small manifest that adds to apps a company already has. It
 * never edits a host app: each host names the places a plugin may add to
 * (`slots` on its manifest), and the shell merges in what the company's
 * plugins contribute there. A contribution to a place the host did not name
 * is left out, so a host stays in charge of its own layout.
 *
 *   {
 *     id: 'compliance', name: 'Compliance', requires: ['accounting', 'payroll', 'people'],
 *     contributes: {
 *       rail:  [{ app: 'payroll', label: 'Compliance', items: [{ key, label, icon, permission }] }],
 *       screens: { auditPack: AuditPack },
 *       slots: [{ slot: 'people.employee', label: 'Edit log', component: EmployeeEditLog }],
 *     },
 *   }
 *
 * A plugin's screen keys are written `<plugin>:<key>` in the host, so they
 * can never clash with the host's own.
 *
 * Pure functions, tested without a browser. Whether a plugin may be used at
 * all is the server's answer (services/subscriptions.ts): the shell lists the
 * plugins in the subscription, and only those with an app they work with.
 */

/** The screen key a plugin's screen has inside a host app. */
export const pluginScreenKey = (pluginId, key) => `${pluginId}:${key}`;

/** The plugins this company has that may be used: bought, and beside an app they work with. */
export const pluginsFor = (subscriptions, catalogue) => {
  const mine = subscriptions || [];
  return (catalogue || []).filter((p) => mine.includes(p.id) && (p.requires || []).some((a) => mine.includes(a)));
};

/** Whether a host app lets plugins add to `slot` ('rail', 'home', 'people.employee', ...). */
export const hostAllows = (app, slot) => Boolean(app?.slots?.includes(slot));

/**
 * The host app with its plugins' rail groups and screens merged in. Returns
 * the app itself, unchanged, when nothing is added, so a company without
 * plugins sees exactly what it saw before.
 */
export const withPlugins = (app, plugins) => {
  if (!app || !hostAllows(app, 'rail') || !plugins?.length) return app;
  const nav = [...(app.nav || [])];
  const screens = { ...(app.screens || {}) };
  const modules = app.modules ? [...app.modules] : null;
  let added = false;

  for (const plugin of plugins) {
    const groups = (plugin.contributes?.rail || []).filter((g) => g.app === app.id && g.items?.length);
    for (const group of groups) {
      const items = group.items
        .filter((i) => plugin.contributes?.screens?.[i.key])
        .map((i) => ({ ...i, key: pluginScreenKey(plugin.id, i.key), plugin: plugin.id }));
      if (!items.length) continue;
      added = true;
      nav.push({ section: group.label }, ...items);
      for (const i of items) screens[i.key] = plugin.contributes.screens[i.key.slice(plugin.id.length + 1)];
      if (modules) {
        /* Before Settings, which stays last on every rail. */
        const at = modules.findIndex((m) => m.key === 'settings');
        const mod = { key: `plugin:${plugin.id}:${group.label}`, label: group.label, icon: group.icon || plugin.icon, plugin: plugin.id, items: items.map((i) => i.key) };
        modules.splice(at < 0 ? modules.length : at, 0, mod);
      }
    }
  }
  return added ? { ...app, nav, screens, ...(modules ? { modules } : {}) } : app;
};

/**
 * What the company's plugins put in one named place of a host screen, for
 * `<PluginSlot>`: `[{ plugin, label, component }]`. Empty when the host did
 * not name the place.
 */
export const slotContributions = (app, plugins, slot) => {
  if (!hostAllows(app, slot)) return [];
  return (plugins || []).flatMap((p) =>
    (p.contributes?.slots || []).filter((c) => c.slot === slot && c.component).map((c) => ({ ...c, plugin: p.id }))
  );
};
