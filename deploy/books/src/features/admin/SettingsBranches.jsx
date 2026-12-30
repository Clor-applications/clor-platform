import React, { useMemo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader, TableSkeleton } from '../../components/ui/Primitives';
import { exportRows } from '../../components/ListToolbar';
import { confirmDialog, notify } from '../../components/ui/notify';
import { listWarehouses, listBranches, createBranch, updateBranch, deleteBranch } from '../../api/admin';
import AddressFields from './AddressFields';
import { GST_STATE_BY_CODE, getGstStateFromGstin } from '../../utils/gst';
import { gstinError } from '../../utils/gstinValidation';
import { useLocationRowMenu } from './useLocationRowMenu';
import { Download, Plus, Search } from 'lucide-react';

import { mergeLocationSeries } from '../../api/locationSeries';

const locationTypes = { SERVICE: 'Service', TRADING: 'Trade', BOTH: 'Service & Trade' };

function locationValues(b, companyGstEnabled = false) {
    return {
      branchCode: String(b.branchCode || ''),
      branchName: String(b.branchName || ''),
      branchType: String(b.branchType || 'BOTH'),
      addressLine1: String(b.addressLine1 || ''),
      addressLine2: String(b.addressLine2 || ''),
      city: String(b.city || ''),
      state: String(b.state || ''),
      country: String(b.country || 'India'),
      gstRegistrationType: companyGstEnabled && (!b.gstRegistrationType || b.gstRegistrationType === 'UNREGISTERED') ? 'REGULAR' : String(b.gstRegistrationType || 'UNREGISTERED'),
      gstin: String(b.gstin || ''),
      contactPerson: String(b.contactPerson || ''),
      phone: String(b.phone || ''),
      email: String(b.email || ''),
    };
}

export function SettingsBranches({ orgId, company, setDb, onBranchesChanged }) {
  const [headerHost, setHeaderHost] = useState(null);
  useEffect(() => { setHeaderHost(document.getElementById('settingsBranches-header-slot')); }, []);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewBranchId, setViewBranchId] = useState(null);
  const [editingBranchId, setEditingBranchId] = useState(null);
  const [editSaving, setEditSaving] = useState(false);
  const [createForm, setCreateForm] = useState({
    branchCode: '',
    branchName: '',
    branchType: '',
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
  const [sameAddress, setSameAddress] = useState(true);
  const [warehouseForm, setWarehouseForm] = useState({ code: '', name: '', addressLine1: '', addressLine2: '', city: '', state: '', country: 'India' });

  const [editForm, setEditForm] = useState({
    branchCode: '',
    branchName: '',
    branchType: 'BOTH',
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

  const stateOptions = useMemo(() => {
    return Object.keys(GST_STATE_BY_CODE || {})
      .sort()
      .map((code) => ({
        value: String(GST_STATE_BY_CODE[code] || '').trim(),
        label: String(GST_STATE_BY_CODE[code] || '').trim(),
      }))
      .filter((o) => o.value);
  }, []);

  const companyDefaults = useMemo(() => {
    const profile = company?.profile?.companySettings || {};
    return {
      branchName: 'Head Office',
      addressLine1: company?.address || profile.regAddress1 || '',
      addressLine2: profile.regAddress2 || '',
      city: company?.city || profile.regCity || '',
      state: company?.state || profile.regStateName || '',
      country: company?.country || profile.regCountry || 'India',
      gstin: company?.gstin || profile.gstin || '',
      gstRegistrationType: (company?.gstin || profile.gstin) ? 'REGULAR' : 'UNREGISTERED',
      phone: profile.phone || '',
      email: profile.officialEmail || '',
    };
  }, [company]);
  const companyGstEnabled = Boolean(company?.profile?.taxCompliances?.gstEnabled ?? company?.gstEnabled ?? company?.gstin);

  useEffect(() => {
    if (!companyGstEnabled) return;
    setCreateForm((current) => current.gstRegistrationType === 'UNREGISTERED' ? { ...current, gstRegistrationType: 'REGULAR' } : current);
    setEditForm((current) => current.gstRegistrationType === 'UNREGISTERED' ? { ...current, gstRegistrationType: 'REGULAR' } : current);
  }, [companyGstEnabled]);

  const loadBranches = async () => {
    if (!orgId) return;
    setLoading(true);
    setError('');
    try {
      const res = await listBranches(orgId);
      let rows = Array.isArray(res.branches) ? res.branches : [];
      const headOffice = rows.find((branch) => String(branch.branchCode || '').trim().toUpperCase() === 'HO');
      if (headOffice) {
        const legacyInvalidGstin = Boolean(gstinError(headOffice.gstin));
        const fill = Object.fromEntries(Object.entries(companyDefaults).filter(([key, value]) => value && !String(headOffice[key] || '').trim() && (key !== 'gstin' || !gstinError(value)) && !(legacyInvalidGstin && ['state', 'gstRegistrationType'].includes(key))));
        if (Object.keys(fill).length) {
          const synced = await updateBranch(orgId, headOffice.id, fill);
          if (synced?.branch) rows = rows.map((branch) => String(branch.id) === String(headOffice.id) ? synced.branch : branch);
        }
      }
      setBranches(rows);
    } catch (err) {
      setError(err.message || 'Failed to load locations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBranches();
  }, [orgId, companyDefaults]);

  const selectedBranch = viewBranchId ? branches.find((b) => String(b.id) === String(viewBranchId)) || null : null;
  const viewing = Boolean(selectedBranch && !editingBranchId);
  const form = viewing ? locationValues(selectedBranch) : editingBranchId ? editForm : createForm;
  const setForm = editingBranchId ? setEditForm : setCreateForm;
  const busy = editingBranchId ? editSaving : saving;
  const cancelEditor = () => {
    setError('');
    setEditingBranchId(null);
    setShowForm(false);
  };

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

  const [linked, setLinked] = useState(null);
  useEffect(() => {
    if (!viewBranchId || form.branchType === 'SERVICE') return;
    let active = true;
    listWarehouses(orgId).then(result => {
      if (active) setLinked((result.warehouses || []).filter(w => String(w.branchId) === viewBranchId));
    }).catch(() => { if (active) setLinked(false); });
    return () => { active = false; };
  }, [viewBranchId, form.branchType, orgId]);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!form.branchType) { setError('Select a location type.'); return; }
    if (!String(form.state || '').trim()) {
      setError('State is required — pick the location state.');
      notify.error('State is required — pick the location state.');
      return;
    }
    if (companyGstEnabled && !String(form.gstin || '').trim()) {
      setError('GSTIN is mandatory while GST is enabled.');
      notify.error('GSTIN is mandatory while GST is enabled.');
      return;
    }
    const invalidGstin = gstinError(form.gstin);
    if (invalidGstin) { setError(invalidGstin); notify.error(invalidGstin); return; }
    const { addressLine1, addressLine2, city, state, country } = form;
    const warehouse = sameAddress ? { ...warehouseForm, addressLine1, addressLine2, city, state, country } : warehouseForm;
    if (form.branchType !== 'SERVICE' && (!warehouseForm.code.trim() || !warehouseForm.name.trim() || !warehouse.addressLine1.trim() || !warehouse.state.trim())) {
      setError('Warehouse code, name, address, and state are required for this location.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        branchCode: form.branchCode.trim(),
        gstRegistrationType: companyGstEnabled && form.gstRegistrationType === 'UNREGISTERED' ? 'REGULAR' : form.gstRegistrationType,
        gstin: form.gstin || null,
        warehouse: form.branchType === 'SERVICE' ? undefined : { ...warehouse, code: warehouseForm.code.trim().toUpperCase(), name: warehouseForm.name.trim(), addressLine1: warehouse.addressLine1.trim(), state: warehouse.state.trim() },
      };
      const res = await createBranch(orgId, payload);
      if (res.series?.length) {
        setDb?.(old => ({ ...old, companies: old.companies.map(item => item.id === company?.id
          ? { ...item, docSettings: mergeLocationSeries(item.docSettings || {}, res.branch.id, res.series) }
          : item) }));
      }
      setBranches((prev) => [...prev, res.branch]);
      /*
       * Saving opens what was saved. A create used to drop you back on the
       * list with a toast, so the only way to check what had actually been
       * stored was to find the row again and open it — and with several
       * branches that is a search through a list you have just added to.
       */
      if (res?.branch?.id) setViewBranchId(String(res.branch.id));
      setForm({ branchCode: '', branchName: '', branchType: '', addressLine1: '', addressLine2: '', city: '', state: '', country: 'India', gstRegistrationType: companyGstEnabled ? 'REGULAR' : 'UNREGISTERED', gstin: '', contactPerson: '', phone: '', email: '' });
      setSameAddress(true);
      setWarehouseForm({ code: '', name: '', addressLine1: '', addressLine2: '', city: '', state: '', country: 'India' });
      setShowForm(false);
      notify.success(`Location "${res.branch?.branchName || payload.branchName}" created.`);
      onBranchesChanged?.();
    } catch (err) {
      setError(err.message || 'Failed to create location');
      notify.error(err.message || 'Failed to create location');
    } finally {
      setSaving(false);
    }
  };

  const removeBranch = async (id) => {
    if (!await confirmDialog({ title: 'Delete location?', message: 'The location can be deleted only when it has no associated transactions.', confirmLabel: 'Delete location' })) return;
    try {
      await deleteBranch(orgId, id);
      setBranches((prev) => prev.filter((b) => b.id !== id));
      if (String(viewBranchId) === String(id)) closeView();
      notify.success('Location deleted.');
      onBranchesChanged?.();
    } catch (err) {
      const message = err.message || 'Failed to delete location';
      setError(message);
      notify.error(message);
    }
  };

  const toggleBranchStatus = async (branch) => {
    setError('');
    try {
      const res = await updateBranch(orgId, branch.id, { isActive: branch.isActive === false });
      const updated = res?.branch;
      if (updated) setBranches((prev) => prev.map((item) => String(item.id) === String(updated.id) ? updated : item));
      notify.success(`Location marked ${updated?.isActive === false ? 'inactive' : 'active'}.`);
      onBranchesChanged?.();
    } catch (err) {
      const message = err.message || 'Failed to update location status';
      setError(message);
      notify.error(message);
    }
  };

  const openView = (id) => {
    setLinked(null);
    setViewBranchId(String(id));
    setEditingBranchId(null);
  };

  const closeView = () => {
    setViewBranchId(null);
    setEditingBranchId(null);
  };

  const beginEdit = (b) => {
    if (!selectedBranch) setLinked(null);
    setViewBranchId(String(b.id));
    setEditingBranchId(String(b.id));
    setEditForm(locationValues(b, companyGstEnabled));
    setError('');
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    if (!editingBranchId) return;
    setEditSaving(true);
    setError('');
    try {
      const payload = {
        branchCode: String(editForm.branchCode || '').trim(),
        branchName: String(editForm.branchName || '').trim(),
        branchType: String(editForm.branchType || 'BOTH'),
        addressLine1: String(editForm.addressLine1 || '').trim(),
        addressLine2: String(editForm.addressLine2 || '').trim() || null,
        city: String(editForm.city || '').trim() || null,
        state: String(editForm.state || '').trim(),
        country: String(editForm.country || '').trim() || 'India',
        gstRegistrationType: String(editForm.gstRegistrationType || 'UNREGISTERED').trim(),
        gstin: String(editForm.gstin || '').trim() || null,
        contactPerson: String(editForm.contactPerson || '').trim() || null,
        phone: String(editForm.phone || '').trim() || null,
        email: String(editForm.email || '').trim() || null,
      };

      if (!payload.branchCode) throw new Error('Location code is required');
      if (!payload.branchName) throw new Error('Location name is required');
      if (!payload.addressLine1) throw new Error('Address is required');
      if (!payload.state) throw new Error('State is required');
      if ((companyGstEnabled || payload.gstRegistrationType !== 'UNREGISTERED') && !payload.gstin) {
        throw new Error('GSTIN is mandatory while GST is enabled');
      }
      const original = branches.find(branch => String(branch.id) === String(editingBranchId));
      const gstinChanged = String(payload.gstin || '').toUpperCase() !== String(original?.gstin || '').toUpperCase();
      if (gstinChanged && gstinError(payload.gstin)) throw new Error(gstinError(payload.gstin));
      const patch = Object.fromEntries(Object.entries(payload).filter(([key, value]) => String(value ?? '') !== String(original?.[key] ?? '')));
      if (!Object.keys(patch).length) { setEditingBranchId(null); return; }
      const res = await updateBranch(orgId, editingBranchId, patch);
      const updated = res?.branch;
      if (updated) {
        setBranches((prev) => prev.map((x) => (String(x.id) === String(updated.id) ? updated : x)));
      } else {
        await loadBranches();
      }
      // Back to the view of the record just saved, not out of it entirely.
      setEditingBranchId(null);
      setViewBranchId(String(editingBranchId));
      onBranchesChanged?.();
      notify.success(`Location "${payload.branchName}" saved.`);
    } catch (err) {
      setError(err.message || 'Failed to update location');
    } finally {
      setEditSaving(false);
    }
  };

  const query = String(search || '').trim().toLowerCase();
  const filteredBranches = query
    ? branches.filter((b) => {
        const code = String(b?.branchCode || '').toLowerCase();
        const name = String(b?.branchName || '').toLowerCase();
        const city = String(b?.city || '').toLowerCase();
        const state = String(b?.state || '').toLowerCase();
        const addr = String(b?.addressLine1 || '').toLowerCase();
        const gstin = String(b?.gstin || '').toLowerCase();
        const phone = String(b?.phone || '').toLowerCase();
        const email = String(b?.email || '').toLowerCase();
        return [code, name, city, state, addr, gstin, phone, email].some((s) => s.includes(query));
      })
    : branches;


  const rowActions = useLocationRowMenu(openView, beginEdit, toggleBranchStatus, removeBranch);
  const toolbar = (
    <PageHeader title="Locations" actions={<>
          <div className="relative w-64 max-w-full">
            <Search size={14} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 ui-muted" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search locations"
              className="ui-input w-full bg-[rgb(var(--surface))] ps-8"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              exportRows({
                fileName: 'Locations',
                label: 'location(es)',
                columns: [
              { key: 'branchCode', label: 'Code' },
              { key: 'branchName', label: 'Location' },
              { key: 'city', label: 'City' },
              { key: 'state', label: 'State' },
              { key: 'gstin', label: 'GSTIN' },
                ],
                rows: filteredBranches,
              })
            }
            className="ui-btn ui-btn-secondary ui-btn-sm"
          >
            <Download size={14} aria-hidden="true" /> Export
          </button>
          <button
            type="button"
            onClick={() => { setShowForm((value) => !value); closeView(); }}
            className="ui-btn ui-btn-primary ui-btn-sm"
          >
            <Plus size={14} aria-hidden="true" /> Create Location
          </button>
    </>} />
  );

  return (
    <div className="settings-branches space-y-3">
      {headerHost ? createPortal(toolbar, headerHost) : toolbar}

      {error && !editingBranchId && !showForm && <div className="text-sm text-[rgb(var(--neg))] bg-[rgb(var(--neg-soft))] border border-[rgb(var(--neg)/0.35)] rounded-lg p-3">{error}</div>}

      {selectedBranch || showForm ? <button type="button" className="settings-drawer-backdrop" aria-label="Close location drawer" onClick={() => { setShowForm(false); closeView(); }} /> : null}

      {(showForm || selectedBranch) && (
        <form onSubmit={viewing ? e => e.preventDefault() : editingBranchId ? saveEdit : onSubmit} className="settings-side-drawer branch-create-form branch-editor-form location-form">
          <div className="settings-drawer-heading flex items-center justify-between gap-2">
            <h2 className="ui-t-sec">{viewing ? 'Location Details' : editingBranchId ? 'Edit Location' : 'New Location'}</h2>
            {selectedBranch && <span className={selectedBranch.isActive === false ? 'ui-pill ui-pill-neutral' : 'ui-pill ui-pill-pos'}>{selectedBranch.isActive === false ? 'Inactive' : 'Active'}</span>}
            {viewing ? <div key="view-actions" className="flex items-center gap-2">
              <button type="button" onClick={closeView} className="ui-btn ui-btn-secondary ui-btn-sm">Close</button>
              <button type="button" onClick={event => { event.preventDefault(); beginEdit(selectedBranch); }} className="ui-btn ui-btn-primary ui-btn-sm">Edit</button>
            </div> : <div key="save-actions" className="flex items-center gap-2">
              <button type="button" disabled={busy} onClick={cancelEditor} className="ui-btn ui-btn-secondary ui-btn-sm">Cancel</button>
              <button type="submit" disabled={busy} className="ui-btn ui-btn-primary ui-btn-sm">
                {editingBranchId ? (editSaving ? 'Saving…' : 'Save Changes') : (saving ? 'Creating…' : 'Create Location')}
              </button>
            </div>}
          </div>
          {error && <div role="alert" className="ui-caption text-[rgb(var(--neg))]">{error}</div>}
          <fieldset className="location-body" disabled={viewing}>
          <div className="location-fields location-identity">
            <label className="ui-label">Code *<input className="ui-input w-full" value={form.branchCode} readOnly={Boolean(editingBranchId)}
              title={editingBranchId ? 'Location code cannot be changed after creation' : undefined} onChange={onChange('branchCode')} required /></label>
            <label className="ui-label">Location Name *<input className="ui-input w-full" value={form.branchName} onChange={onChange('branchName')} required /></label>
            <label className="ui-label">Type *<select className="ui-select w-full" value={form.branchType} onChange={onChange('branchType')} required>
              <option value="">Select type</option>
              {Object.entries(locationTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          </div>
          <div className="branch-editor-section-title">Address</div>
          <AddressFields address={form} disabled={viewing} stateOptions={stateOptions} update={(key, value) => {
            setForm(old => ({ ...old, [key]: value }));
            setError('');
          }} />
          <div className="branch-editor-section-title">GST &amp; Contact</div>
          <div className="location-fields">
            <div>
              <label className="ui-label">GST Registration</label>
              <select className="ui-select w-full ui-surface" value={form.gstRegistrationType} onChange={onChange('gstRegistrationType')}>
                <option value="REGULAR">Regular</option>
                <option value="COMPOSITION">Composition</option>
                {!companyGstEnabled || viewing ? <option value="UNREGISTERED">Unregistered</option> : null}
              </select>
            </div>
            <div>
              <label className="ui-label">GSTIN</label>
              <input className="ui-input w-full" value={form.gstin} onChange={onChange('gstin')} placeholder="15-char GSTIN" />
              {String(form.gstin || '').trim().length >= 15 && gstinError(form.gstin) ? <div className="mt-1 text-xs text-[rgb(var(--neg))]" role="alert">{gstinError(form.gstin)}{editingBranchId && form.gstin.trim().toUpperCase() === selectedBranch?.gstin?.trim().toUpperCase() ? ' Other location details can still be saved.' : ''}</div> : null}
            </div>
          </div>
          <div className="location-fields">
            <div><label className="ui-label">Contact Person</label><input className="ui-input w-full" value={form.contactPerson} onChange={onChange('contactPerson')} /></div>
            <div><label className="ui-label">Phone</label><input type="tel" className="ui-input w-full" value={form.phone} onChange={onChange('phone')} /></div>
            <div><label className="ui-label">Email</label><input type="email" className="ui-input w-full" value={form.email} onChange={onChange('email')} /></div>
          </div>
          {form.branchType && form.branchType !== 'SERVICE' && <>
            <div className="branch-editor-section-title">Warehouse</div>
            <p className="ui-caption">A warehouse is required for Trade and Service &amp; Trade locations.</p>
            {selectedBranch ? (
              linked === null ? 'Loading…' : linked === false ? 'Could not load warehouses.' : !linked.length ? 'No linked warehouses' :
                linked.map(w => <div className="grid grid-cols-2 gap-3" key={w.id}>
                  <label className="ui-label">Warehouse code<input className="ui-input w-full mt-1" value={w.code || ''} readOnly /></label>
                  <label className="ui-label">Warehouse name<input className="ui-input w-full mt-1" value={w.name || ''} readOnly /></label>
                </div>)
            ) : <>
              <div className="location-fields">
              <label className="ui-label">Warehouse Code *<input className="ui-input w-full mt-1" maxLength={20} value={warehouseForm.code} onChange={e => setWarehouseForm(p => ({ ...p, code: e.target.value }))} required /></label>
              <label className="ui-label">Warehouse Name *<input className="ui-input w-full mt-1" value={warehouseForm.name} onChange={e => setWarehouseForm(p => ({ ...p, name: e.target.value }))} required /></label>
              </div>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={sameAddress} onChange={e => setSameAddress(e.target.checked)} />
                Use location address
              </label>
              {!sameAddress && <AddressFields address={warehouseForm} stateOptions={stateOptions}
                update={(key, value) => setWarehouseForm(old => ({ ...old, [key]: value }))} />}
            </>}
          </>}
          </fieldset>
          {showForm && <p className="ui-caption" role="note">
            Head Office default format + location code. Each series starts at 1.
          </p>}
        </form>
      )}

      <div className="branch-table-wrap ui-surface border rounded-lg overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : branches.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No locations yet. Click "Create Location" to add one.</div>
        ) : filteredBranches.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No locations found.</div>
        ) : (
          <table className="branch-table ui-table w-full ui-settled">
            <thead className="ui-sunken border-b">
              <tr>
                <th className="ui-th">Location Code</th>
                <th className="ui-th">Location Name</th>
                <th className="ui-th">Type</th>
                <th className="ui-th">City</th>
                <th className="ui-th">GSTIN</th>
                <th className="ui-th">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredBranches.map((b) => (
                <tr key={b.id} {...rowActions.props(b)}>
                  <td>
                    <button type="button" className="text-left hover:underline" onClick={() => openView(b.id)}>
                      {b.branchCode || ''}
                    </button>
                  </td>
                  <td><button type="button" className="text-left hover:underline" onClick={() => openView(b.id)}>{b.branchName || ''}</button></td>
                  <td>{locationTypes[b.branchType] || locationTypes.BOTH}</td>
                  <td>{b.city || ''}</td>
                  <td>{b.gstin || ''}</td>
                  <td>
                    <span className={`ui-pill ${b.isActive !== false ? 'bg-[rgb(var(--pos-soft))] text-[rgb(var(--pos))]' : 'bg-[rgb(var(--neg-soft))] text-[rgb(var(--neg))]'}`}>
                      {b.isActive !== false ? 'Active' : 'Inactive'}
                    </span>
                  </td>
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
