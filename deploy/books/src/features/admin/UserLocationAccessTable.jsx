import React from 'react';
import { Plus, Trash2 } from 'lucide-react';

const id = (value) => String(value ?? '');
const label = (item) => item?.branchName || item?.warehouseName || item?.name || 'Unnamed';

export default function UserLocationAccessTable({ branches, warehouses, roles, value, onChange }) {
  const assignedBranches = value.branches || [];
  const selectedWarehouseIds = value.warehouseIds || [];
  const warehouseRoles = value.warehouseRoles || [];
  const availableBranches = branches.filter((branch) => !assignedBranches.some((row) => id(row.branchId) === id(branch.id)));
  const availableWarehouses = warehouses.filter((warehouse) => assignedBranches.some((row) => id(row.branchId) === id(warehouse.branchId)) && !selectedWarehouseIds.some((warehouseId) => id(warehouseId) === id(warehouse.id)));

  const removeBranch = (branchId) => {
    const removedWarehouseIds = warehouses.filter((warehouse) => id(warehouse.branchId) === branchId).map((warehouse) => id(warehouse.id));
    onChange({ ...value, branches: assignedBranches.filter((row) => id(row.branchId) !== branchId), warehouseIds: selectedWarehouseIds.filter((warehouseId) => !removedWarehouseIds.includes(id(warehouseId))), warehouseRoles: warehouseRoles.filter((row) => !removedWarehouseIds.includes(id(row.warehouseId))) });
  };
  const removeWarehouse = (warehouseId) => onChange({ ...value, warehouseIds: selectedWarehouseIds.filter((item) => id(item) !== warehouseId), warehouseRoles: warehouseRoles.filter((row) => id(row.warehouseId) !== warehouseId) });

  const rows = [
    ...assignedBranches.map((row) => ({ type: 'Branch', branchId: id(row.branchId), roleId: id(row.roleId) })),
    ...selectedWarehouseIds.map((warehouseId) => {
      const warehouse = warehouses.find((item) => id(item.id) === id(warehouseId));
      return { type: 'Warehouse', branchId: id(warehouse?.branchId), warehouseId: id(warehouseId), roleId: id(warehouseRoles.find((row) => id(row.warehouseId) === id(warehouseId))?.roleId) };
    }),
  ];

  return <section className="ui-surface rounded-lg border overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div>
        <h3 className="ui-t-sec">Location &amp; Role Access</h3>
        <p className="ui-caption ui-muted">Assign a role at each location or warehouse.</p>
      </div>
      <div className="flex gap-2">
        <button type="button" className="ui-btn ui-btn-secondary ui-ctl-compact" disabled={!availableBranches.length} onClick={() => onChange({ ...value, branches: [...assignedBranches, { branchId: id(availableBranches[0].id), roleId: '' }] })}><Plus size={15} /> Add Location</button>
        <button type="button" className="ui-btn ui-btn-secondary ui-ctl-compact" disabled={!availableWarehouses.length} onClick={() => onChange({ ...value, warehouseIds: [...selectedWarehouseIds, id(availableWarehouses[0].id)] })}><Plus size={15} /> Add Warehouse</button>
      </div>
    </div>
    <div className="overflow-x-auto">
      <table className="ui-table w-full min-w-[680px]">
        <thead className="ui-sunken"><tr><th className="ui-th w-10">#</th><th className="ui-th">Location Type</th><th className="ui-th">Location</th><th className="ui-th">Warehouse</th><th className="ui-th">Role</th><th className="ui-th w-12"><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>
          {rows.map((row, index) => {
            const branch = branches.find((item) => id(item.id) === row.branchId);
            const warehouse = warehouses.find((item) => id(item.id) === row.warehouseId);
            const roleOptions = roles.filter((role) => !role.branchId || id(role.branchId) === row.branchId);
            return <tr key={`${row.type}-${row.branchId}-${row.warehouseId || ''}`}>
              <td className="px-3 py-2 ui-muted">{index + 1}</td>
              <td className="px-3 py-2"><span className="ui-fg">{row.type === 'Branch' ? 'Location' : row.type}</span></td>
              <td className="px-3 py-2">
                {row.type === 'Branch' ? <select aria-label={`Location for location ${index + 1}`} className="ui-select w-full" value={row.branchId} onChange={(event) => { const nextId = event.target.value; onChange({ ...value, branches: assignedBranches.map((item) => id(item.branchId) === row.branchId ? { branchId: nextId, roleId: '' } : item), warehouseIds: selectedWarehouseIds.filter((warehouseId) => id(warehouses.find((item) => id(item.id) === id(warehouseId))?.branchId) !== row.branchId), warehouseRoles: warehouseRoles.filter((item) => id(warehouses.find((warehouse) => id(warehouse.id) === id(item.warehouseId))?.branchId) !== row.branchId) }); }}>
                  <option value={row.branchId}>{label(branch)}</option>{availableBranches.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
                </select> : <span>{label(branch)}</span>}
              </td>
              <td className="px-3 py-2">{row.type === 'Warehouse' ? <select aria-label={`Warehouse for location ${index + 1}`} className="ui-select w-full" value={row.warehouseId} onChange={(event) => onChange({ ...value, warehouseIds: selectedWarehouseIds.map((item) => id(item) === row.warehouseId ? event.target.value : item), warehouseRoles: warehouseRoles.filter((item) => id(item.warehouseId) !== row.warehouseId) })}>
                <option value={row.warehouseId}>{label(warehouse)}</option>{availableWarehouses.filter((item) => id(item.branchId) === row.branchId).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
              </select> : <span className="ui-muted">All warehouses</span>}</td>
              <td className="px-3 py-2"><select aria-label={`Role for location ${index + 1}`} className="ui-select w-full" required={row.type === 'Branch'} value={row.roleId} onChange={(event) => row.type === 'Branch' ? onChange({ ...value, branches: assignedBranches.map((item) => id(item.branchId) === row.branchId ? { ...item, roleId: event.target.value } : item) }) : onChange({ ...value, warehouseRoles: [...warehouseRoles.filter((item) => id(item.warehouseId) !== row.warehouseId), ...(event.target.value ? [{ warehouseId: row.warehouseId, roleId: event.target.value }] : [])] })}>
                <option value="">{row.type === 'Branch' ? 'Select role' : 'Use location role'}</option>{roleOptions.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select></td>
              <td className="px-2 py-2"><button type="button" className="ui-btn ui-btn-ghost ui-ctl-compact" aria-label={`Remove location ${index + 1}`} onClick={() => row.type === 'Branch' ? removeBranch(row.branchId) : removeWarehouse(row.warehouseId)}><Trash2 size={15} /></button></td>
            </tr>;
          })}
          {!rows.length && <tr><td colSpan={6} className="px-4 py-5 text-center ui-muted">Add a location to assign access.</td></tr>}
        </tbody>
      </table>
    </div>
  </section>;
}
