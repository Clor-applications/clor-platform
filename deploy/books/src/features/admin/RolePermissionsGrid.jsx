import React, { useState } from 'react';
import { Search } from 'lucide-react';

const ACTIONS = ['VIEW', 'CREATE', 'EDIT', 'DELETE', 'APPROVE', 'EXPORT'];
const keyFor = (module, resource, action) => `${module}::${resource}::${action}`;

export default function RolePermissionsGrid({ modules = [], selected, onChange, readOnly = false }) {
  const [search, setSearch] = useState('');
  const grants = selected instanceof Set ? selected : new Set(selected || []);
  const change = (keys, checked) => {
    if (!onChange) return;
    const next = new Set(grants);
    for (const key of keys) checked ? next.add(key) : next.delete(key);
    onChange(next);
  };
  const keysFor = (module, resources) => resources.flatMap((resource) => (resource.actions || []).map((action) => keyFor(resource.moduleKey || module.key, resource.key, action)));
  const salesReport = modules.find((module) => module.key === 'REPORTS')?.resources?.find((resource) => resource.key === 'Sales Reports');
  const groupedModules = modules.map((module) => module.key === 'SALES' && salesReport
    ? { ...module, resources: [...module.resources, { ...salesReport, moduleKey: 'REPORTS' }] }
    : module.key === 'REPORTS' && salesReport
      ? { ...module, resources: module.resources.filter((resource) => resource.key !== 'Sales Reports') }
      : module);
  const query = search.trim().toLowerCase();
  const visibleModules = groupedModules.map((module) => ({
    ...module,
    resources: (module.resources || []).map((resource) => ({ ...resource, label: String(resource.label || '').replace(/\bBranch\b/g, 'Location').replace(/\bbranch\b/g, 'location'), description: String(resource.description || '').replace(/\bbranches\b/g, 'locations').replace(/\bbranch\b/g, 'location') })).filter((resource) => !query || `${module.label} ${resource.label} ${resource.description || ''}`.toLowerCase().includes(query)),
  })).filter((module) => module.resources.length > 0);
  return <div className="rounded-md border overflow-hidden">
    <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
      <label className="relative block min-w-0 flex-1"><Search size={15} className="ui-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" /><input className="ui-input ui-ctl-compact w-full pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a module or permission" aria-label="Find a module or permission" /></label>
      <span className="ui-caption ui-muted whitespace-nowrap">{grants.size} selected</span>
    </div>
    <div className="overflow-x-auto">
    <table className="w-full min-w-[48rem] text-sm">
      <thead className="ui-sunken"><tr>
        <th className="px-3 py-2 text-left">Resource</th>
        <th className="px-2 py-2 text-center">Full</th>
        {ACTIONS.map((action) => <th key={action} className="px-2 py-2 text-center">{action[0] + action.slice(1).toLowerCase()}</th>)}
      </tr></thead>
      <tbody>
        {visibleModules.map((module) => {
          const moduleKeys = keysFor(module, module.resources || []);
          return <React.Fragment key={module.key}>
            <tr className="ui-sunken border-t"><th className="px-3 py-2 text-left">{module.label}</th><td className="text-center"><input type="checkbox" className="ui-checkbox" aria-label={`Full ${module.label}`} disabled={readOnly || !moduleKeys.length} checked={moduleKeys.length > 0 && moduleKeys.every((key) => grants.has(key))} onChange={(event) => change(moduleKeys, event.target.checked)} /></td><td colSpan={ACTIONS.length} /></tr>
            {(module.resources || []).map((resource) => {
              const resourceKeys = keysFor(module, [resource]);
              return <tr key={resource.key} className="border-t"><td className="px-3 py-2 pl-6">{resource.label}</td><td className="text-center"><input type="checkbox" className="ui-checkbox" aria-label={`Full ${resource.label}`} disabled={readOnly || !resourceKeys.length} checked={resourceKeys.length > 0 && resourceKeys.every((key) => grants.has(key))} onChange={(event) => change(resourceKeys, event.target.checked)} /></td>
                {ACTIONS.map((action) => <td key={action} className="text-center"><input type="checkbox" className="ui-checkbox" aria-label={`${resource.label} ${action.toLowerCase()}`} disabled={readOnly || !(resource.actions || []).includes(action)} checked={grants.has(keyFor(resource.moduleKey || module.key, resource.key, action))} onChange={(event) => change([keyFor(resource.moduleKey || module.key, resource.key, action)], event.target.checked)} /></td>)}
              </tr>;
            })}
          </React.Fragment>;
        })}
        {!visibleModules.length && <tr><td colSpan={ACTIONS.length + 2} className="px-4 py-6 text-center ui-muted">No permissions match your search.</td></tr>}
      </tbody>
    </table>
    </div>
  </div>;
}
