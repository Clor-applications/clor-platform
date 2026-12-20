import React from 'react';

const idOf = (value) => String(value ?? '').trim();

export default function UserAccessFields({ branches, warehouses, roles, value, onChange }) {
  const selected = value?.branches || [];
  const selectedIds = new Set(selected.map((row) => idOf(row.branchId)));
  const availableWarehouses = warehouses.filter((row) => selectedIds.has(idOf(row.branchId)));
  const setBranches = (next) => {
    const warehouseIds = (value.warehouseIds || []).filter((id) => warehouses.some((row) => idOf(row.id) === idOf(id) && next.some((branch) => idOf(branch.branchId) === idOf(row.branchId))));
    onChange({ ...value, branches: next, warehouseIds, warehouseRoles: (value.warehouseRoles || []).filter((row) => warehouseIds.some((id) => idOf(id) === idOf(row.warehouseId))) });
  };

  return <div className="sm:col-span-2 space-y-3">
    <div className="ui-t-sec">Location, warehouse and role access</div>
    <div className="space-y-2">
      {branches.map((branch) => {
        const branchId = idOf(branch.id);
        const assignment = selected.find((row) => idOf(row.branchId) === branchId);
        const branchRoles = roles.filter((role) => !role.branchId || idOf(role.branchId) === branchId);
        return <div key={branchId} className="grid grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)] items-center gap-3 rounded-md border px-3 py-2">
          <label className="flex min-w-0 items-center gap-2 text-sm">
            <input type="checkbox" className="ui-checkbox" checked={Boolean(assignment)} onChange={(event) => setBranches(event.target.checked ? [...selected, { branchId, roleId: '' }] : selected.filter((row) => idOf(row.branchId) !== branchId))} />
            <span className="truncate">{branch.branchCode ? `${branch.branchCode} · ` : ''}{branch.branchName || branch.name}</span>
          </label>
          <select className="ui-select w-full" aria-label={`Role for ${branch.branchName || branch.name}`} disabled={!assignment} required={Boolean(assignment)} value={assignment?.roleId || ''} onChange={(event) => setBranches(selected.map((row) => idOf(row.branchId) === branchId ? { ...row, roleId: event.target.value } : row))}>
            <option value="">Select role</option>
            {branchRoles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
        </div>;
      })}
    </div>
    {availableWarehouses.length > 0 ? <div>
      <div className="ui-label mb-1">Warehouse access and additional roles</div>
      <div className="space-y-2">
        {availableWarehouses.map((warehouse) => {
          const warehouseId = idOf(warehouse.id);
          const enabled = (value.warehouseIds || []).some((id) => idOf(id) === warehouseId);
          const extraRole = (value.warehouseRoles || []).find((row) => idOf(row.warehouseId) === warehouseId);
          const branchRoles = roles.filter((role) => !role.branchId || idOf(role.branchId) === idOf(warehouse.branchId));
          return <div key={warehouseId} className="grid grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)] items-center gap-3 px-3 py-1">
            <label className="flex min-w-0 items-center gap-2 text-sm">
              <input type="checkbox" className="ui-checkbox" checked={enabled} onChange={(event) => onChange({ ...value, warehouseIds: event.target.checked ? [...(value.warehouseIds || []), warehouseId] : (value.warehouseIds || []).filter((id) => idOf(id) !== warehouseId), warehouseRoles: event.target.checked ? (value.warehouseRoles || []) : (value.warehouseRoles || []).filter((row) => idOf(row.warehouseId) !== warehouseId) })} />
              <span className="truncate">{warehouse.name || warehouse.warehouseName}</span>
            </label>
            <select className="ui-select w-full" aria-label={`Additional role for ${warehouse.name || warehouse.warehouseName}`} disabled={!enabled} value={extraRole?.roleId || ''} onChange={(event) => onChange({ ...value, warehouseRoles: [...(value.warehouseRoles || []).filter((row) => idOf(row.warehouseId) !== warehouseId), ...(event.target.value ? [{ warehouseId, roleId: event.target.value }] : [])] })}>
              <option value="">Location role only</option>
              {branchRoles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
          </div>;
        })}
      </div>
      <p className="text-xs text-slate-500">A warehouse role adds permissions at that warehouse only.</p>
    </div> : null}
  </div>;
}
