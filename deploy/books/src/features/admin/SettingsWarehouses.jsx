import AddressFields from './AddressFields';
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader, TableSkeleton } from '../../components/ui/Primitives';
import { exportRows } from '../../components/ListToolbar';
import { confirmDialog, notify } from '../../components/ui/notify';
import { listBranches, listWarehouses, createWarehouse, updateWarehouse, deleteWarehouse } from '../../api/admin';
import PopupSelect from '../../components/pickers/PopupSelect';
import { GST_STATE_BY_CODE, getGstStateFromGstin } from '../../utils/gst';
import { useLocationRowMenu } from './useLocationRowMenu';
import { Download, Plus, Search } from 'lucide-react';

function warehouseValues(w, companyGstEnabled = false) {
  return {
    branchId: String(w.branchId || ''),
    code: String(w.code || ''),
    name: String(w.name || '').trim(),
    addressLine1: String(w.addressLine1 || ''),
    addressLine2: String(w.addressLine2 || ''),
    city: String(w.city || ''),
    state: String(w.state || ''),
    country: String(w.country || 'India'),
    gstRegistrationType: companyGstEnabled && String(w.gstRegistrationType || '') === 'UNREGISTERED' ? 'REGULAR' : String(w.gstRegistrationType || 'UNREGISTERED'),
    gstin: String(w.gstin || ''),
    contactPerson: String(w.contactPerson || ''),
    phone: String(w.phone || ''),
    email: String(w.email || ''),
  };
}

export function SettingsWarehouses({ orgId, branchId, company, onWarehousesChanged }) {
  const [headerHost, setHeaderHost] = useState(null);
  useEffect(() => { setHeaderHost(document.getElementById('settingsWarehouses-header-slot')); }, []);
  const [warehouses, setWarehouses] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewWarehouseId, setViewWarehouseId] = useState(null);
  const [editingWarehouseId, setEditingWarehouseId] = useState(null);
  const [editSaving, setEditSaving] = useState(false);
  const [form, setForm] = useState({
    branchId: branchId ? String(branchId) : '',
    code: '',
    name: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    country: 'India',
    gstRegistrationType: 'UNREGISTERED',
    gstin: '',
    contactPerson: '',
    phone: '',
    email: '',
  });

  const [editForm, setEditForm] = useState({
    branchId: branchId ? String(branchId) : '',
    code: '',
    name: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    country: 'India',
    gstRegistrationType: 'UNREGISTERED',
    gstin: '',
    contactPerson: '',
    phone: '',
    email: '',
  });
  const companyGstEnabled = Boolean(company?.profile?.taxCompliances?.gstEnabled ?? company?.gstEnabled ?? company?.gstin);

  useEffect(() => {
    if (!companyGstEnabled) return;
    setForm((current) => current.gstRegistrationType === 'UNREGISTERED' ? { ...current, gstRegistrationType: 'REGULAR' } : current);
    setEditForm((current) => current.gstRegistrationType === 'UNREGISTERED' ? { ...current, gstRegistrationType: 'REGULAR' } : current);
  }, [companyGstEnabled]);

  const stateOptions = useMemo(() => {
    return Object.keys(GST_STATE_BY_CODE || {})
      .sort()
      .map((code) => ({
        value: String(GST_STATE_BY_CODE[code] || '').trim(),
        label: String(GST_STATE_BY_CODE[code] || '').trim(),
      }))
      .filter((o) => o.value);
  }, []);

  const branchOptions = useMemo(() => {
    return (Array.isArray(branches) ? branches : [])
      .map((b) => ({
        value: String(b.id),
        label: String(b.branchName || b.name || '').trim() || `Location ${String(b.id)}`,
        code: b.branchCode ? String(b.branchCode) : undefined,
        branchType: b.branchType,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [branches]);

  const branchLookup = useMemo(() => {
    const map = new Map();
    (Array.isArray(branches) ? branches : []).forEach((b) => map.set(String(b.id), b));
    return map;
  }, [branches]);

  const loadBranches = async () => {
    if (!orgId) return;
    try {
      setError('');
      const res = await listBranches(orgId);
      const rows = Array.isArray(res.branches) ? res.branches : [];
      setBranches(rows);
      setForm((current) => rows.find((item) => String(item.id) === String(current.branchId))?.branchType === 'SERVICE' ? { ...current, branchId: '' } : current);
    } catch (err) {
      setBranches([]);
      setError(err.message || 'Failed to load locations');
    }
  };

  const loadWarehouses = async () => {
    if (!orgId) return;
    setLoading(true);
    setError('');
    try {
      const res = await listWarehouses(orgId);
      setWarehouses(Array.isArray(res.warehouses) ? res.warehouses : []);
    } catch (err) {
      setError(err.message || 'Failed to load warehouses');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBranches();
    loadWarehouses();
  }, [orgId, branchId]);

  const onChange = (k) => (e) => {
    const next = e.target.value;
    if (k === 'gstin') {
      const maybeState = getGstStateFromGstin(String(next || '').trim());
      setForm((p) => ({ ...p, gstin: next, state: maybeState ? maybeState : p.state }));
      setError('');
      return;
    }
    setForm((p) => ({ ...p, [k]: next }));
    setError('');
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const selectedBranchId = String(form.branchId || '').trim();
      if (!selectedBranchId) {
        setError('Location is required');
        return;
      }
      if (branchLookup.get(selectedBranchId)?.branchType === 'SERVICE') {
        setError('Service locations cannot have warehouses. Select a Trade or Service & Trade location.');
        return;
      }

      const payload = {
        branchId: selectedBranchId,
        code: String(form.code || '').trim().toUpperCase(),
        name: String(form.name || '').trim(),
        addressLine1: String(form.addressLine1 || '').trim() || null,
        addressLine2: String(form.addressLine2 || '').trim() || null,
        city: String(form.city || '').trim() || null,
        state: String(form.state || '').trim() || null,
        country: String(form.country || '').trim() || null,
        gstRegistrationType: companyGstEnabled && form.gstRegistrationType === 'UNREGISTERED' ? 'REGULAR' : String(form.gstRegistrationType || 'UNREGISTERED').trim(),
        gstin: String(form.gstin || '').trim() || null,
        contactPerson: String(form.contactPerson || '').trim() || null,
        phone: String(form.phone || '').trim() || null,
        email: String(form.email || '').trim() || null,
      };

      if (!payload.code) {
        setError('Warehouse code is required');
        return;
      }
      if (!payload.name) {
        setError('Warehouse name is required');
        return;
      }

      if ((companyGstEnabled || payload.gstRegistrationType !== 'UNREGISTERED') && !payload.gstin) {
        setError('GSTIN is mandatory while GST is enabled');
        return;
      }

      const res = await createWarehouse(orgId, payload);
      setWarehouses((prev) => [...prev, res.warehouse]);
      // Saving opens what was saved, the same as a branch and a company.
      if (res?.warehouse?.id) setViewWarehouseId(String(res.warehouse.id));
      if (typeof onWarehousesChanged === 'function') onWarehousesChanged();
      setForm({
        branchId: branchLookup.get(String(branchId || ''))?.branchType === 'SERVICE' ? '' : branchId ? String(branchId) : '',
        code: '',
        name: '',
        addressLine1: '',
        addressLine2: '',
        city: '',
        state: '',
        country: 'India',
        gstRegistrationType: companyGstEnabled ? 'REGULAR' : 'UNREGISTERED',
        gstin: '',
        contactPerson: '',
        phone: '',
        email: '',
      });
      setShowForm(false);
    } catch (err) {
      setError(err.message || 'Failed to create warehouse');
    } finally {
      setSaving(false);
    }
  };

  const openView = (warehouseId) => {
    setViewWarehouseId(String(warehouseId));
    setEditingWarehouseId(null);
  };

  const closeDetails = () => {
    setViewWarehouseId(null);
    setEditingWarehouseId(null);
  };

  const beginEdit = (w) => {
    setEditingWarehouseId(String(w.id));
    setViewWarehouseId(String(w.id));
    setEditForm(warehouseValues(w, companyGstEnabled));
    setError('');
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    if (!editingWarehouseId) return;
    setEditSaving(true);
    setError('');
    try {
      const payload = {
        branchId: String(editForm.branchId || '').trim(),
        code: String(editForm.code || '').trim().toUpperCase(),
        name: String(editForm.name || '').trim(),
        addressLine1: String(editForm.addressLine1 || '').trim() || null,
        addressLine2: String(editForm.addressLine2 || '').trim() || null,
        city: String(editForm.city || '').trim() || null,
        state: String(editForm.state || '').trim() || null,
        country: String(editForm.country || '').trim() || null,
        gstRegistrationType: String(editForm.gstRegistrationType || 'UNREGISTERED').trim(),
        gstin: String(editForm.gstin || '').trim() || null,
        contactPerson: String(editForm.contactPerson || '').trim() || null,
        phone: String(editForm.phone || '').trim() || null,
        email: String(editForm.email || '').trim() || null,
      };

      if (!payload.branchId) throw new Error('Location is required');
      if (branchLookup.get(payload.branchId)?.branchType === 'SERVICE' && payload.branchId !== String(selectedWarehouse?.branchId || '')) throw new Error('Service locations cannot have warehouses. Select a Trade or Service & Trade location.');
      if (!payload.code) throw new Error('Warehouse code is required');
      if (!payload.name) throw new Error('Warehouse name is required');
      if ((companyGstEnabled || payload.gstRegistrationType !== 'UNREGISTERED') && !payload.gstin) {
        throw new Error('GSTIN is mandatory while GST is enabled');
      }

      const res = await updateWarehouse(orgId, editingWarehouseId, payload);
      const updated = res?.warehouse;
      if (updated) {
        setWarehouses((prev) => prev.map((x) => (String(x.id) === String(updated.id) ? updated : x)));
      } else {
        await loadWarehouses();
      }
      if (typeof onWarehousesChanged === 'function') onWarehousesChanged();
      // Back to the view of the record just saved, not out of it entirely.
      setEditingWarehouseId(null);
      setViewWarehouseId(String(editingWarehouseId));
      notify.success(`Warehouse "${payload.name}" saved.`);
    } catch (err) {
      setError(err.message || 'Failed to update warehouse');
    } finally {
      setEditSaving(false);
    }
  };

  const removeWarehouse = async (id) => {
    if (!await confirmDialog({ title: 'Please confirm', message: 'Delete this warehouse?', confirmLabel: 'Yes, continue' })) return;
    try {
      await deleteWarehouse(orgId, id);
      setWarehouses((prev) => prev.filter((w) => w.id !== id));
      if (typeof onWarehousesChanged === 'function') onWarehousesChanged();
    } catch (err) {
      setError(err.message || 'Failed to delete');
    }
  };

  const toggleWarehouseStatus = async (warehouse) => {
    setError('');
    try {
      const res = await updateWarehouse(orgId, warehouse.id, { isActive: warehouse.isActive === false });
      const updated = res?.warehouse;
      if (updated) setWarehouses((prev) => prev.map((item) => String(item.id) === String(updated.id) ? updated : item));
      notify.success(`Warehouse marked ${updated?.isActive === false ? 'inactive' : 'active'}.`);
      onWarehousesChanged?.();
    } catch (err) {
      const message = err.message || 'Failed to update warehouse status';
      setError(message);
      notify.error(message);
    }
  };

  const query = String(search || '').trim().toLowerCase();
  const filteredWarehouses = query
    ? warehouses.filter((w) => {
        const b = branchLookup.get(String(w.branchId || ''));
        const branchName = String((b && (b.branchName || b.name)) || '').toLowerCase();
        const name = String(w?.name || '').toLowerCase();
        const gstin = String(w?.gstin || '').toLowerCase();
        const city = String(w?.city || '').toLowerCase();
        const state = String(w?.state || '').toLowerCase();
        const phone = String(w?.phone || '').toLowerCase();
        const email = String(w?.email || '').toLowerCase();
        return [branchName, name, gstin, city, state, phone, email].some((s) => s.includes(query));
      })
    : warehouses;

  const selectedWarehouse = useMemo(() => {
    if (!viewWarehouseId) return null;
    return warehouses.find((w) => String(w.id) === String(viewWarehouseId)) || null;
  }, [warehouses, viewWarehouseId]);

  const viewing = !editingWarehouseId;
  const record = selectedWarehouse && viewing ? warehouseValues(selectedWarehouse) : editForm;
  const update = (key, value) => {
    const state = key === 'gstin' && getGstStateFromGstin(value.trim());
    setEditForm(previous => ({ ...previous, [key]: value, ...(state ? { state } : {}) }));
    setError('');
  };
  const change = key => event => update(key, event.target.value);
  const rowActions = useLocationRowMenu(openView, beginEdit, toggleWarehouseStatus, removeWarehouse);
  const toolbar = (
    <PageHeader title="Warehouses" actions={<>
          <div className="relative w-64 max-w-full">
            <Search size={14} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 ui-muted" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search warehouses"
              className="ui-input w-full bg-[rgb(var(--surface))] ps-8"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              exportRows({
                fileName: 'Warehouses',
                label: 'warehouse(s)',
                columns: [
              { key: 'name', label: 'Warehouse' },
              { key: 'code', label: 'Code' },
              { key: 'branchName', label: 'Location' },
              { key: 'city', label: 'City' },
                ],
                rows: filteredWarehouses,
              })
            }
            className="ui-btn ui-btn-secondary ui-btn-sm"
          >
            <Download size={14} /> Export
          </button>
          <button type="button" onClick={() => { setShowForm((value) => !value); closeDetails(); }} className="ui-btn ui-btn-primary ui-btn-sm">
            <Plus size={14} /> Create Warehouse
          </button>
    </>} />
  );

  return (
    <div className="settings-warehouses settings-branches space-y-3">
      {headerHost ? createPortal(toolbar, headerHost) : toolbar}

      {error && !editingWarehouseId && <div className="text-sm text-[rgb(var(--neg))] bg-[rgb(var(--neg-soft))] border border-[rgb(var(--neg)/0.35)] rounded-lg p-3">{error}</div>}

      {selectedWarehouse || showForm ? <button type="button" className="settings-drawer-backdrop" aria-label="Close warehouse drawer" onClick={() => { setShowForm(false); closeDetails(); }} /> : null}

      {selectedWarehouse && (
        <form onSubmit={saveEdit} className="settings-side-drawer branch-create-form branch-editor-form location-form">
          <div className="settings-drawer-heading flex items-center justify-between gap-2">
            <h2 className="ui-t-sec">{viewing ? 'Warehouse Details' : 'Edit Warehouse'}</h2>
            <span className={selectedWarehouse.isActive === false ? 'ui-pill ui-pill-neutral' : 'ui-pill ui-pill-pos'}>
              {selectedWarehouse.isActive === false ? 'Inactive' : 'Active'}
            </span>
            {viewing ? <div key="view" className="flex items-center gap-2">
              <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={closeDetails}>Close</button>
              <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={() => beginEdit(selectedWarehouse)}>Edit</button>
            </div> : <div key="edit" className="flex items-center gap-2">
              <button type="button" disabled={editSaving} className="ui-btn ui-btn-secondary ui-btn-sm"
                onClick={() => { setError(''); setEditingWarehouseId(null); }}>Cancel</button>
              <button type="submit" disabled={editSaving} className="ui-btn ui-btn-primary ui-btn-sm">
                {editSaving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>}
          </div>
          {editingWarehouseId && error && <div role="alert" className="ui-caption text-[rgb(var(--neg))]">{error}</div>}
          <fieldset className="location-body" disabled={viewing}>
            <div className="location-fields warehouse-identity">
              <label className="ui-label">Code *<input className="ui-input w-full" value={record.code} onChange={change('code')} required maxLength={20} /></label>
              <label className="ui-label">Warehouse Name *<input className="ui-input w-full" value={record.name} onChange={change('name')} required /></label>
            </div>
            <label className="ui-label">Location *
              <select id="edit-warehouse-branch" className="ui-select w-full" value={record.branchId} onChange={change('branchId')} required>
                <option value="">Select location</option>
                {branchOptions.map(option => <option key={option.value} value={option.value} disabled={option.branchType === 'SERVICE'}>
                  {option.code ? option.code + ' - ' : ''}{option.label}{option.branchType === 'SERVICE' ? ' (Service location)' : ''}
                </option>)}
              </select>
            </label>
            <div className="branch-editor-section-title">Address</div>
            <AddressFields address={record} update={update} stateOptions={stateOptions} required={false} disabled={viewing} />
            <div className="branch-editor-section-title">GST &amp; Contact</div>
            <div className="location-fields">
              <label className="ui-label">GST Registration
                <select className="ui-select w-full" value={record.gstRegistrationType} onChange={change('gstRegistrationType')}>
                  {(!companyGstEnabled || viewing) && <option value="UNREGISTERED">Unregistered</option>}
                  <option value="REGULAR">Regular</option>
                  <option value="COMPOSITION">Composition</option>
                </select>
              </label>
              <label className="ui-label">GSTIN<input className="ui-input w-full" value={record.gstin} onChange={change('gstin')} placeholder="15-char GSTIN" /></label>
            </div>
            <div className="location-fields">
              <label className="ui-label">Contact Person<input className="ui-input w-full" value={record.contactPerson} onChange={change('contactPerson')} /></label>
              <label className="ui-label">Phone<input type="tel" className="ui-input w-full" value={record.phone} onChange={change('phone')} /></label>
              <label className="ui-label">Email<input type="email" className="ui-input w-full" value={record.email} onChange={change('email')} /></label>
            </div>
          </fieldset>
        </form>
      )}

      {showForm && (
        <form onSubmit={onSubmit} className="settings-side-drawer branch-create-form branch-editor-form space-y-3">
          <div className="settings-drawer-heading flex items-center justify-between"><div><div className="ui-t-sec">New Warehouse</div><div className="ui-caption">Create a stock location under a location</div></div><button type="button" onClick={() => setShowForm(false)} className="ui-btn ui-btn-ghost ui-btn-sm">Close</button></div>

          <div className="branch-editor-section grid grid-cols-12 gap-3">
            <div className="col-span-12 sm:col-span-4">
              <label className="ui-label">Warehouse Code *</label>
              <input className="ui-input w-full ui-mono" value={form.code} onChange={onChange('code')} required maxLength={20} />
            </div>
            <div className="col-span-12 sm:col-span-4">
              <label className="ui-label" htmlFor="new-warehouse-branch">Location *</label>
              <select id="new-warehouse-branch" className="ui-select w-full" value={form.branchId || ''} onChange={(e) => { setForm((p) => ({ ...p, branchId: e.target.value })); setError(''); }} required>
                <option value="">Select location</option>
                {branchOptions.map((option) => <option key={option.value} value={option.value} disabled={option.branchType === 'SERVICE'}>{option.code ? `${option.code} - ` : ''}{option.label}{option.branchType === 'SERVICE' ? ' (Service location)' : ''}</option>)}
              </select>
            </div>
            <div className="col-span-12 sm:col-span-4">
              <label className="ui-label">Warehouse Name *</label>
              <input className="ui-input w-full" value={form.name} onChange={onChange('name')} required />
            </div>
          </div>

          <div className="branch-editor-section grid grid-cols-2 gap-3">
            <div className="branch-editor-section-title col-span-2">Address</div>
            <div>
              <label className="ui-label">Address Line 1</label>
              <input className="ui-input w-full" value={form.addressLine1} onChange={onChange('addressLine1')} />
            </div>
            <div>
              <label className="ui-label">Address Line 2</label>
              <input className="ui-input w-full" value={form.addressLine2} onChange={onChange('addressLine2')} />
            </div>
          </div>

          <div className="branch-editor-section grid grid-cols-3 gap-3">
            <div className="branch-editor-section-title col-span-3">Location</div>
            <div>
              <label className="ui-label">City</label>
              <input className="ui-input w-full" value={form.city} onChange={onChange('city')} />
            </div>
            <div>
              <PopupSelect
                label="State"
                value={form.state}
                onChange={(v) => {
                  setForm((p) => ({ ...p, state: v }));
                  setError('');
                }}
                options={stateOptions}
                placeholder="Select state"
              />
            </div>
            <div>
              <label className="ui-label">Country</label>
              <input className="ui-input w-full" value={form.country} onChange={onChange('country')} />
            </div>
          </div>

          <div className="branch-editor-section grid grid-cols-2 gap-3">
            <div className="branch-editor-section-title col-span-2">GST Details</div>
            <div>
              <label className="ui-label">GST Registration</label>
              <select className="ui-select w-full ui-surface" value={form.gstRegistrationType} onChange={onChange('gstRegistrationType')}>
                {!companyGstEnabled ? <option value="UNREGISTERED">Unregistered</option> : null}
                <option value="REGULAR">Regular</option>
                <option value="COMPOSITION">Composition</option>
              </select>
            </div>
            <div>
              <label className="ui-label">GSTIN</label>
              <input
                className="ui-input w-full"
                value={form.gstin}
                onChange={onChange('gstin')}
                placeholder="15 characters"
              />
            </div>
          </div>

          <div className="branch-editor-section grid grid-cols-3 gap-3">
            <div className="branch-editor-section-title col-span-3">Contact</div>
            <div>
              <label className="ui-label">Contact Person</label>
              <input className="ui-input w-full" value={form.contactPerson} onChange={onChange('contactPerson')} />
            </div>
            <div>
              <label className="ui-label">Phone</label>
              <input className="ui-input w-full" value={form.phone} onChange={onChange('phone')} />
            </div>
            <div>
              <label className="ui-label">Email</label>
              <input type="email" className="ui-input w-full" value={form.email} onChange={onChange('email')} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary disabled:opacity-50">
              {saving ? 'Creating…' : 'Create Warehouse'}
            </button>
          </div>
        </form>
      )}

      <div className="branch-table-wrap ui-surface border rounded-lg overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : warehouses.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No warehouses yet. Click "Create Warehouse" to add one.</div>
        ) : filteredWarehouses.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No warehouses found.</div>
        ) : (
          <table className="branch-table ui-table w-full ui-settled">
            <colgroup>
              <col style={{ width: '16%' }} />
              <col />
              <col style={{ width: '22%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '6rem' }} />
            </colgroup>
            <thead className="ui-sunken border-b">
              <tr>
                <th className="ui-th">Warehouse Code</th>
                <th className="ui-th">Warehouse Name</th>
                <th className="ui-th">Location</th>
                <th className="ui-th">GSTIN</th>
                <th className="ui-th">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredWarehouses.map((w) => (
                <tr key={w.id} {...rowActions.props(w)}>
                  <td>{w.code || ''}</td>
                  <td>
                    <button type="button" className="text-left hover:underline" onClick={() => openView(w.id)}>{w.name || ''}</button>
                  </td>
                  <td>
                    {(() => {
                      const b = branchLookup.get(String(w.branchId || ''));
                      return (b && (b.branchName || b.name)) ? String(b.branchName || b.name) : '—';
                    })()}
                  </td>
                  <td>{w.gstin || ''}</td>
                  <td><span className={`ui-pill ${w.isActive !== false ? 'bg-[rgb(var(--pos-soft))] text-[rgb(var(--pos))]' : 'bg-[rgb(var(--neg-soft))] text-[rgb(var(--neg))]'}`}>{w.isActive !== false ? 'Active' : 'Inactive'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {rowActions.menu}
    </div>
  );
}
