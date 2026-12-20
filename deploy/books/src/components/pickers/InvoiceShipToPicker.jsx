import React, { useState } from 'react';
import Drawer from '../ui/Drawer';
import PopupSelect from './PopupSelect';
import { useCustomerAddressLocations, customerAddressCountries, customerAddressStates, customerAddressCities } from './customerFormParts';
import './InvoiceShipToPicker.css';
import { GST_STATE_BY_CODE } from '../../utils/gst';
import { toServerCustomer, updateCustomer } from '../../api/masters';

const summary = address => [address?.line1, address?.line2, address?.city, address?.district, address?.state, address?.pincode, address?.country].filter(Boolean).join(', ');
const empty = () => ({ label: '', line1: '', line2: '', city: '', district: '', state: '', pincode: '', country: 'India' });

const shipToOptionsFor = (customer) => {
    if (!customer) return [];
    const options = [];
    const add = (value, label, address, id = '') => {
      if (!address || ![address.line1, address.line2, address.city, address.district, address.state, address.pincode].some((part) => String(part || '').trim())) return;
      options.push({ value, label, address, id: String(id || value) });
    };
    add('SHIPPING', 'Shipping address', customer.shippingAddress, customer.shippingAddress?.id || 'SHIPPING');
    (Array.isArray(customer.shipToAddresses) ? customer.shipToAddresses : []).forEach((address, index) => {
      const id = address.id || address.key || address.code || `SHIP-${index + 1}`;
      add(String(id), address.label || address.code || `Ship-to ${index + 2}`, address, id);
    });
    return options;
  };

export default function InvoiceShipToPicker({ customer, currentCompany, setDb, options = shipToOptionsFor(customer), value, address, onChange }) {
  const locationApi = useCustomerAddressLocations();
  const countries = customerAddressCountries(locationApi);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [draft, setDraft] = useState(empty);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const change = (key, value) => { setDraft(previous => ({ ...previous, [key]: value })); setError(''); };
  const states = locationApi ? customerAddressStates(locationApi, draft.country) : draft.country === 'India' ? Object.values(GST_STATE_BY_CODE).map(name => ({ name })) : [];
  const cities = customerAddressCities(locationApi, draft.country, draft.state);
  const open = () => { setDraft(empty()); setError(''); setEditingCustomer(customer); };
  const save = async () => {
    if (saving || !editingCustomer) return;
    const clean = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, String(value).trim()]));
    if (!clean.label || !clean.line1 || !clean.city || !clean.country || !clean.state) { setError('Enter the address name, address line 1, city, state and country.'); return; }
    if (clean.country.toLowerCase() === 'india' && !/^\d{6}$/.test(clean.pincode)) { setError('Enter a valid 6-digit PIN code.'); return; }
    if ((editingCustomer.shipToAddresses || []).some(item => String(item.label).trim().toLowerCase() === clean.label.toLowerCase())) { setError('An address with this name already exists. Use a different name.'); return; }
    let savedAddress = { ...clean, id: `SHIP-${globalThis.crypto.randomUUID()}` };
    const updated = { ...editingCustomer, shipToAddresses: [...(editingCustomer.shipToAddresses || []), savedAddress] };
    setSaving(true);
    try {
      // Save to the same customer master API used by Customer creation/editing.
      // Send only address fields so unrelated customer details remain untouched.
      if (editingCustomer.backendPartyId) {
        const result = await updateCustomer(editingCustomer.backendPartyId, { extraAddresses: toServerCustomer(updated).extraAddresses });
        const persisted = result?.party?.addresses?.find(item => !item.builtIn && item.label === clean.label);
        if (persisted?.id || persisted?.key) savedAddress = { ...savedAddress, id: String(persisted.id || persisted.key) };
      }
      setDb(previous => ({ ...previous, customers: (previous.customers || []).map(row => String(row.companyId) === String(currentCompany.id) && String(row.id) === String(editingCustomer.id) ? { ...row, shipToAddresses: [...(row.shipToAddresses || []), savedAddress] } : row) }));
      if (String(customer?.id) === String(editingCustomer.id)) onChange({ value: savedAddress.id, id: savedAddress.id, address: savedAddress });
      setEditingCustomer(null);
    } catch (failure) { setError(failure?.message || 'Could not save the shipping address. Please try again.'); }
    finally { setSaving(false); }
  };
  return <>
    <div>
      <label className="ui-label" htmlFor="invoice-ship-to">Ship To</label>
      <select id="invoice-ship-to" aria-label="Ship To" className="ui-select w-full" value={value} disabled={!customer} onChange={event => {
        if (event.target.value === '__CREATE_SHIP_TO__') { open(); return; }
        onChange(options.find(option => option.value === event.target.value) || null);
      }}>
        <option value="">Same as billing address</option>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        <option value="__CREATE_SHIP_TO__">+ Create new Ship to</option>
      </select>
      <p className="invoice-address mt-1 ui-muted">{customer ? summary(address || customer.billingAddress) || 'Billing address not configured' : 'Select a customer first'}</p>
    </div>
    <Drawer open={Boolean(editingCustomer)} onClose={() => { if (!saving) setEditingCustomer(null); }} title="New shipping address" description={editingCustomer?.displayName || editingCustomer?.name || ''} widthClass="ship-to-create-drawer" actions={<><button type="button" className="ui-btn ui-btn-secondary" disabled={saving} onClick={() => setEditingCustomer(null)}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></>}>
      <div className="customer-create-form"><section className="party-tabs-card"><div className="party-tab-body ship-to-address-fields grid grid-cols-2 gap-3">
        {[
          ['label', 'Address name', true, true], ['line1', 'Address line 1', true, true], ['line2', 'Address line 2', false, true],

        ].map(([key, label, required, wide]) => <div key={key} className={wide ? 'col-span-2' : ''}><label className="ui-label" htmlFor={`ship-to-${key}`}>{label}{required ? ' *' : ''}</label><input id={`ship-to-${key}`} className="ui-input w-full" value={draft[key]} autoComplete="off" maxLength={key === 'pincode' ? 12 : 250} onChange={event => change(key, event.target.value)} /></div>)}
        <PopupSelect label="Country *" ariaLabel="Shipping country" title="Select Country" icon={null} value={draft.country} options={countries.map(country => ({ value: country.name, label: country.name }))} alwaysSearch onChange={value => { change('country', value); change('state', ''); change('city', ''); }} />
        <PopupSelect label="State *" ariaLabel="Shipping state" title="Select State" icon={null} value={draft.state} options={states.map(state => ({ value: state.name, label: state.name }))} alwaysSearch onChange={value => { change('state', value); change('city', ''); }} />
        <PopupSelect label="City *" ariaLabel="City *" title="Select City" icon={null} value={draft.city} options={cities.map(city => ({ value: city.name, label: city.name }))} allowCustom alwaysSearch onChange={value => change('city', value)} />

        {[["district", "District"], ["pincode", "PIN / Postal code *"]].map(([key, label]) => <div key={key}><label className="ui-label" htmlFor={`ship-to-${key}`}>{label}</label><input id={`ship-to-${key}`} className="ui-input w-full" value={draft[key]} maxLength={key === 'pincode' ? 12 : 250} onChange={event => change(key, event.target.value)} /></div>)}
      </div></section></div>
      {error && <p role="alert" className="mt-4 text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p>}
    </Drawer>
  </>;
}

