import React from 'react';

const supportedAtWarehouse = new Set(['SALES', 'PURCHASE', 'INVENTORY']);
const words = value => String(value).toLowerCase().replaceAll('_', ' ');
const difference = (left, right) => [...left].filter(item => !right.has(item)).sort();
const labels = entries => new Map(entries.map(e => [e.id, e.branchName || e.warehouseName || e.name]));

function rights(roles, warehouseRole) {
  const grants = new Set();
  const add = (role, warehouse) => {
    for (const { allowed, permission: p } of role?.permissions || []) {
      if (!allowed || !p || (warehouse && !supportedAtWarehouse.has(p.module))) continue;
      // A company backup cannot be granted by a branch assignment.
      if (p.subModule === 'Company data' && p.action === 'EXPORT') continue;
      grants.add(words(p.action) + ' ' + p.subModule + ' (' + words(p.module) + ')');
    }
  };
  roles.forEach(role => add(role, false));
  if (warehouseRole) add(warehouseRole, true);
  return grants;
}

function Changes({ label, items }) {
  if (!items.length) return null;
  return <div>
    <strong>{label}</strong> · {items.slice(0, 3).join(', ')}
    {items.length > 3 && <details><summary>Show {items.length - 3} more</summary>
      <ul>{items.slice(3).map(item => <li key={item}>{item}</li>)}</ul>
    </details>}
  </div>;
}

export default function AccessChangePreview({ held, value, branches, warehouses, roles }) {
  const catalog = new Map(roles.map(role => [role.id, role]));
  const branchNames = labels(branches);
  const warehouseNames = labels(warehouses);
  const direct = (held.roles || []).filter(row => row.roleId);
  const profiles = held.profiles || [];
  const wide = direct.filter(row => !row.branchId);
  const changes = [];
  const roleNames = ids => ids.map(id => catalog.get(id)?.name || 'Unlisted role').join(', ');
  for (const id of new Set([...held.branchIds, ...value.branches.map(row => row.branchId)])) {
    const before = held.branchIds.includes(id);
    const after = value.branches.find(row => row.branchId === id);
    const inherited = profiles.filter(p => !p.branchId || p.branchId === id).flatMap(p => p.roleIds);
    const oldRoles = direct.filter(row => !row.branchId || row.branchId === id).map(row => row.roleId);
    const newRoles = after?.roleId ? [after.roleId] : [];
    const oldSet = before ? [...new Set([...oldRoles, ...inherited])].map(key => catalog.get(key)) : [];
    const newSet = after ? [...new Set([...newRoles, ...inherited])].map(key => catalog.get(key)) : [];
    if (!before || !after || oldRoles.length !== 1 || oldRoles[0] !== after.roleId || wide.length) {
      const from = rights(oldSet);
      const to = rights(newSet);
      const status = !after ? 'Lose branch' : !before ? 'Gain branch' : 'Change role';
      const ownOnly = list => list.length > 0 && list.every(role => role?.ownDocumentsOnly);
      changes.push(<li key={'b' + id}>
        <strong>{status} · {branchNames.get(id) || 'Unlisted branch'}</strong>
        <p>{before ? roleNames(oldRoles) || 'No direct role' : 'No access'} → {after ? roleNames(newRoles) || 'Choose a role' : 'No access'}</p>
        {after && !after.roleId ? <p>Select a role to review permissions.</p> : <>
          <Changes label="Gain" items={difference(to, from)} />
          <Changes label="Lose" items={difference(from, to)} />
          {after && ownOnly(oldSet) !== ownOnly(newSet) && <p>{ownOnly(newSet) ? 'Limited to their own documents.' : 'Their roles will no longer limit them to their own documents.'}</p>}
        </>}
      </li>);
    }
  }
  for (const id of new Set([...held.warehouseIds, ...value.warehouseIds])) {
    const before = held.warehouseIds.includes(id);
    const after = value.warehouseIds.includes(id);
    const oldId = held.warehouseRoles?.find(r => r.warehouseId === id)?.roleId;
    const newId = value.warehouseRoles.find(r => r.warehouseId === id)?.roleId;
    if (before === after && oldId === newId) continue;
    const from = rights([], catalog.get(oldId));
    const to = rights([], catalog.get(newId));
    changes.push(<li key={'w' + id}>
      <strong>{!after ? 'Lose warehouse' : !before ? 'Gain warehouse' : 'Change warehouse role'} · {warehouseNames.get(id) || 'Unlisted warehouse'}</strong>
      <p>{before ? catalog.get(oldId)?.name || 'Branch role' : 'No access'} → {after ? catalog.get(newId)?.name || 'Branch role' : 'No access'}</p>
      <Changes label="Warehouse role adds" items={difference(to, from)} />
      <Changes label="Warehouse role loses" items={difference(from, to)} />
    </li>);
  }
  return <section className="ws-access-preview" aria-labelledby="ws-access-preview-heading">
    <h3 className="ws-panel-title" id="ws-access-preview-heading">Review access changes</h3>
    <p role="status">{changes.length ? 'Changes take effect when you save. Other companies stay the same.' : 'No location or role changes.'}</p>
    {wide.length > 0 && <p>Saving replaces the company-wide roles ({roleNames(wide.map(r => r.roleId))}) with roles at the listed branches. Branch roles cannot download a full company backup.</p>}
    {profiles.length > 0 && <p>Profiles ({profiles.map(p => p.name).join(', ')}) stay assigned except at branches you remove. Restoring a branch later won’t restore its old profile.</p>}
    {!!changes.length && <><ul>{changes}</ul>
      <p>These are role permissions. App subscriptions and record restrictions still apply.</p></>}
  </section>;
}
