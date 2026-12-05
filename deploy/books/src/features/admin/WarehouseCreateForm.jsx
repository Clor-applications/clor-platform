import React, { useState } from 'react';
import { createWarehouse } from '../../api/admin';

export function WarehouseCreateForm({ orgId, branches = [], onCreated }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    branchId: '',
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

  const onChange = (k) => (e) => {
    const v = e?.target?.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((p) => ({ ...p, [k]: v }));
    setError('');
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        gstin: form.gstin ? form.gstin : null,
        contactPerson: form.contactPerson ? form.contactPerson : null,
        phone: form.phone ? form.phone : null,
        email: form.email ? form.email : null,
        state: form.state || null,
        city: form.city || null,
        addressLine1: form.addressLine1 || null,
        addressLine2: form.addressLine2 || null,
        country: form.country || null,
      };
      const res = await createWarehouse(orgId, payload);
      onCreated?.(res.warehouse);
      setForm((p) => ({ ...p, code: '', name: '', gstin: '' }));
    } catch (err) {
      setError(err.message || 'Failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="ui-surface border rounded-xl p-5 space-y-4">
      <div className="ui-t-sec">Create Warehouse</div>
      {error ? <div className="text-sm text-[rgb(var(--neg))]">{error}</div> : null}

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="ui-label">Location</label>
          <select className="ui-select w-full" value={form.branchId} onChange={onChange('branchId')} required>
            <option value="">Select location</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branchName || b.name || b.code || 'Location'}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="ui-label">Warehouse Name</label>
          <input className="ui-input w-full" value={form.name} onChange={onChange('name')} required />
        </div>
      </div>

      <div>
        <label className="ui-label">Warehouse Code *</label>
        <input className="ui-input w-full" value={form.code} onChange={onChange('code')} maxLength={20} required />
      </div>

      <div>
        <label className="ui-label">Address</label>
        <input className="ui-input w-full" value={form.addressLine1} onChange={onChange('addressLine1')} />
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className="ui-label">City</label>
          <input className="ui-input w-full" value={form.city} onChange={onChange('city')} />
        </div>
        <div>
          <label className="ui-label">State</label>
          <input className="ui-input w-full" value={form.state} onChange={onChange('state')} />
        </div>
        <div>
          <label className="ui-label">Country</label>
          <input className="ui-input w-full" value={form.country} onChange={onChange('country')} />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className="ui-label">GST Registration</label>
          <select className="ui-select w-full" value={form.gstRegistrationType} onChange={onChange('gstRegistrationType')}>
            <option value="REGULAR">Regular</option>
            <option value="COMPOSITION">Composition</option>
            <option value="UNREGISTERED">Unregistered</option>
          </select>
        </div>
        <div className="col-span-2">
          <label className="ui-label">GSTIN</label>
          <input className="ui-input w-full" value={form.gstin} onChange={onChange('gstin')} placeholder="15-char GSTIN" />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className="ui-label">Phone</label>
          <input className="ui-input w-full" value={form.phone} onChange={onChange('phone')} />
        </div>
        <div>
          <label className="ui-label">Email</label>
          <input className="ui-input w-full" value={form.email} onChange={onChange('email')} />
        </div>
        <div>
          <label className="ui-label">Contact Person</label>
          <input className="ui-input w-full" value={form.contactPerson} onChange={onChange('contactPerson')} />
        </div>
      </div>

      <div className="flex justify-end">
        <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary disabled:opacity-50">
          {saving ? 'Saving…' : 'Create Warehouse'}
        </button>
      </div>
    </form>
  );
}
