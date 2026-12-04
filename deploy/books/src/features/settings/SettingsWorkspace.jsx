import { useMemo } from 'react';
import { ArrowLeft } from 'lucide-react';

import { settingFor, visibleCategories } from './settingsRegistry';

export const SettingsCatalogNav = ({ activeKey = '', can = () => true, isEnabled = () => true, onSelect }) => {
  const categories = useMemo(() => visibleCategories({ can, isEnabled }), [can, isEnabled]);

  return (
    <aside className="settings-catalog ui-rail hidden w-[15rem] flex-none overflow-y-auto sm:block" aria-label="Settings navigation">
      <nav>
        {categories.map((category) => (
          <section key={category.id} className="settings-catalog-group" aria-labelledby={`settings-heading-${category.id}`}>
            <h2 id={`settings-heading-${category.id}`} className="settings-catalog-heading">{category.title}</h2>
            <div className="settings-catalog-items">
              {category.items.map((item) => {
                const Icon = item.icon;
                const selected = item.key === activeKey;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    data-active={selected ? 'true' : undefined}
                    onClick={() => onSelect(item.key)}
                    className="settings-catalog-link ui-nav-item"
                    data-tone="settings"
                  >
                    <Icon size={14} aria-hidden="true" className="shrink-0" />
                    <span className="min-w-0 truncate text-left">{item.title}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </nav>
    </aside>
  );
};

export default function SettingsWorkspace({ activeKey, can, isEnabled, onNavigate, onExit, children }) {
  const item = settingFor(activeKey);

  return (
    <div className="space-y-0">
      <div
        className="settings-page-bar settings-compact-page-bar sticky top-0 z-50 flex items-center border-b ui-border-c"
      >
          <div className="settings-compact-topbar flex min-w-0 flex-1 items-center">
            {onExit ? (
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm settings-compact-back" onClick={onExit} aria-label="Back to application">
                <ArrowLeft size={15} aria-hidden="true" /> Back to app
              </button>
            ) : null}
            {['settingsUsers', 'settingsRoles', 'settingsBranches', 'settingsWarehouses'].includes(activeKey) ? (
              <div id={`${activeKey}-header-slot`} className="settings-compact-header-slot min-w-0" />
            ) : <h1 className="ui-t-page settings-compact-title">{item?.title || 'Settings'}</h1>}
          </div>
      </div>

      <div className="settings-workspace flex min-h-[calc(100dvh-12rem)] overflow-hidden border ui-border-c bg-[rgb(var(--surface))]">
        <SettingsCatalogNav activeKey={activeKey} can={can} isEnabled={isEnabled} onSelect={onNavigate} />
        <main className="settings-content min-w-0 flex-1 overflow-y-auto p-4 lg:p-5">
          <div className="min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}
