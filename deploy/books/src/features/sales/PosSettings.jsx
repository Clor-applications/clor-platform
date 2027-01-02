import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { notify } from '../../components/ui/notify';
import PosPaymentAccounts from '../admin/PosPaymentAccounts';
import { connected } from '../../api/locationSeries';
import { newCheckoutId } from '../../api/posCheckout';
import { makeThumbnail, photoKey, posApi } from './posOptions';

function Pictures({ items, photos, updatePhoto, branchId }) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const update = async (item, file) => {
    setBusy(true);
    try {
      const key = photoKey(item);
      const src = file ? await makeThumbnail(file) : null;
      await posApi('photo', { key, src }, 'PUT', branchId);
      updatePhoto(key, src);
      notify.success(src ? 'Picture saved.' : 'Picture removed.');
    } catch (e) { notify.error(e.message); }
    finally { setBusy(false); }
  };
  const filtered = items.filter(i => [i.name, i.code].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-2">
    <input className="ui-input w-full max-w-sm" placeholder="Search item name or code" value={query} onChange={e => setQuery(e.target.value)} />
    <p className="ui-muted">Pictures are shared across locations. Choose JPG, PNG or WebP up to 5 MB.</p>
    <div className="ui-table-shell overflow-auto"><table className="ui-table w-full">
      <thead><tr><th>Picture</th><th>Item</th><th>Code</th><th>Upload</th></tr></thead>
      <tbody>{filtered.map(item => {
        const src = photos[photoKey(item)];
        return <tr key={item.id}>
          <td className="w-20">{src ? <img className="w-12 h-12 object-contain" alt={item.name} src={src} /> : '—'}</td>
          <td>{item.name}</td><td>{item.code}</td><td className="w-44">
            <div className="flex items-center gap-2">
              <label className="ui-btn ui-btn-secondary ui-btn-sm cursor-pointer focus-within:ring-2">{src ? 'Replace' : 'Add picture'}
                <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={busy}
                  aria-label={'Picture for ' + item.name} onChange={e => {
                    const file = e.target.files[0];
                    if (file) update(item, file);
                    e.target.value = '';
                  }} />
              </label>
              {src && <button type="button" disabled={busy} className="ui-icon-btn" aria-label={'Remove picture for ' + item.name}
                onClick={() => update(item, null)}><Trash2 size={15} /></button>}
            </div>
          </td>
        </tr>;
      })}{!filtered.length && <tr><td colSpan={4}>No matching items.</td></tr>}</tbody>
    </table></div>
  </div>;
}

const tabs = ['General', 'Payments', 'Item cards', 'Pictures', 'Rewards', 'Custom fields', 'Printing'];
export default function PosSettings({ customers = [], settings, onSaved, onOptionsChanged, photos, updatePhoto, currentCompany, db, branchId,
  warehouses = [], defaultWarehouseId = '', hasOpenBills, initialTab = 'General' }) {
  const customerLedgers = customers.filter(c => c.backendPartyId && c.companyId === currentCompany.id &&
    c.isActive !== false && (!c.branchId || String(c.branchId) === branchId));
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState(settings);
  const [series, setSeries] = useState([]);
  const defaultSeriesId = series.find(s => s.isDefault)?.id;
  const [loadingSeries, setLoadingSeries] = useState(false);
  const [seriesError, setSeriesError] = useState('');
  useEffect(() => {
    if (tab !== 'General' || !branchId || !connected()) return;
    let active = true;
    setLoadingSeries(true);
    setSeriesError('');
    posApi('series', undefined, 'GET', branchId).then(data => {
      if (active) setSeries(data.series);
    }).catch(error => {
      if (!active) return;
      setSeries([]);
      setSeriesError(error.message || 'Could not load POS invoice series.');
    }).finally(() => { if (active) setLoadingSeries(false); });
    return () => { active = false; };
  }, [tab, branchId]);
  const [saving, setSaving] = useState(false);
  const update = (key, value) => setForm(p => ({ ...p, [key]: value }));
  const patch = (key, index, changes) => update(key, form[key].map((row, i) => i === index ? { ...row, ...changes } : row));
  const remove = (key, index) => update(key, form[key].filter((_, i) => i !== index));
  const label = db.branches?.find(b => String(b.id) === branchId)?.name;
  const check = (key, text) => <label className="pos-check" key={key}>
    <input type="checkbox" checked={form[key]} onChange={e => update(key, e.target.checked)} />{text}</label>;
  const select = (key, text, values) => <label>{text}
    <select className="ui-input" value={form[key]} onChange={e => update(key, e.target.value)}>
      {values.map(v => <option key={v}>{v}</option>)}
    </select></label>;
  const number = (key, text, max) => <label>{text}<input type="number" min="1" max={max} step="1" required className="ui-input"
    value={form[key]} onChange={e => update(key, e.target.value === '' ? '' : Number(e.target.value))} /></label>;
  const save = async e => {
    e.preventDefault();
    if (saving) return;
    if (series.length && !loadingSeries && form.seriesId && !series.some(s => s.id === form.seriesId)) {
      setTab('General');
      return notify.error('Choose an active POS invoice series for this location.');
    }
    const warehouseId = form.warehouseId || defaultWarehouseId || undefined;
    if ((warehouses.length || warehouseId) && !warehouses.some(w => String(w.id) === warehouseId)) {
      setTab('General');
      return notify.error('Choose an available warehouse for this location.');
    }
    const labels = form.fields.map(f => f.label.trim().toLowerCase());
    if (labels.includes('') || new Set(labels).size !== labels.length) return notify.error('Enter a unique label for each custom field.');
    setSaving(true);
    try {
      const saved = await posApi('settings', { ...form, warehouseId }, 'PUT', branchId);
      setForm(saved.settings);
      onSaved(saved.settings);
      notify.success('POS settings saved.');
    } catch (err) { notify.error(err.message); }
    finally { setSaving(false); }
  };
  const direct = tab === 'Payments' || tab === 'Pictures';
  return <div className="pos-options space-y-3">
    <div className="pos-bills ui-card bg-zinc-100 p-1 flex-wrap">
      {tabs.map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}
    </div>
    {direct ? tab === 'Payments' ? <PosPaymentAccounts onOptionsChanged={onOptionsChanged} branchId={branchId} currentCompany={currentCompany} branchLabel={label} /> :
      <Pictures branchId={branchId} items={(db.items || []).filter(i => i.companyId === currentCompany.id)} photos={photos} updatePhoto={updatePhoto} /> :
    <form onSubmit={save} className="ui-card">
      <div className="ui-page-heading flex items-center justify-between">
        <h2 className="ui-t-sec">{label || 'Current location'} · {tab}</h2>
        <button type="submit" className="ui-btn ui-btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save POS settings'}</button>
      </div>
      <fieldset className="p-4 space-y-3 min-w-0" disabled={saving}>
        {tab === 'General' && <>
          <div className="pos-setting-grid">
            <label>Warehouse
              <select className="ui-input" value={form.warehouseId || defaultWarehouseId}
                disabled={!warehouses.length || (hasOpenBills &&
                  warehouses.some(w => String(w.id) === (settings.warehouseId || defaultWarehouseId)))}
                onChange={e => update('warehouseId', e.target.value)}>
                <option value="" disabled>{warehouses.length ? 'Select warehouse' : 'No available warehouse'}</option>
                {form.warehouseId && !warehouses.some(w => String(w.id) === form.warehouseId) &&
                  <option disabled value={form.warehouseId}>Warehouse unavailable</option>}
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            <label>Invoice series
              <select className="ui-input" value={form.seriesId || defaultSeriesId || ''}
                disabled={loadingSeries || !series.length || (hasOpenBills &&
                  (settings.seriesId ? series.some(s => s.id === settings.seriesId) : !!defaultSeriesId))}
                onChange={e => update('seriesId', e.target.value)}>
                <option value="" disabled>{loadingSeries ? 'Loading...' : 'Select invoice series'}</option>
                {form.seriesId && !series.some(s => s.id === form.seriesId) &&
                  <option disabled value={form.seriesId}>{loadingSeries ? 'Loading...' : 'Series unavailable'}</option>}
                {series.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label>Default customer ledger
              <select className="ui-input" value={form.walkInCustomerId || ''}
                onChange={e => update('walkInCustomerId', e.target.value || undefined)}>
                <option value="">Walk-in Customer (automatic)</option>
                {form.walkInCustomerId && !customerLedgers.some(c => c.backendPartyId === form.walkInCustomerId) &&
                  <option disabled value={form.walkInCustomerId}>Customer unavailable</option>}
                {customerLedgers.map(c => <option key={c.backendPartyId} value={c.backendPartyId}>{c.displayName || c.name}</option>)}
              </select>
            </label>
            {check('requireMobile', 'Require mobile number')}
            {check('requireName', 'Require customer name')}
          </div>
          {seriesError && <p role="alert" className="ui-amount-neg">{seriesError}</p>}
          {!loadingSeries && !seriesError && !series.length &&
            <p className="ui-muted">Set up an automatic POS Sale series in Master Data &gt; Transaction Series.</p>}
          {hasOpenBills && <p className="ui-muted">Finish or cancel open bills before changing the warehouse or invoice series.</p>}
          {!warehouses.length && <p className="ui-muted">Only services can be billed without a warehouse.</p>}
          <p className="ui-muted">Entering a new mobile number requires saving the customer before checkout.</p>
        </>}
        {tab === 'Item cards' && <>
          <div className="pos-setting-grid">{select('cardSize', 'Card size', ['Compact', 'Standard', 'Large'])}
            {check('showSoldOut', 'Show out-of-stock items')}{check('showPhotos', 'Show pictures')}
            {check('showCode', 'Item code')}{check('showStock', 'Available quantity')}{check('showBarcode', 'Barcode')}
            {check('showGst', 'GST rate')}{check('showMrp', 'MRP')}
          </div>
        </>}
        {tab === 'Rewards' && <>
          {check('rewards', 'Enable reward points')}
          <div className="pos-setting-grid">{number('points', 'Points earned', 10000)}{number('spend', 'For every amount paid (₹)', 1000000)}</div>
          <p className="ui-muted">Saved customers earn points on each full spending increment per paid bill, including tax. Points accumulate across locations.</p>
        </>}
        {tab === 'Printing' && <>
          <div className="pos-setting-grid">
            {select('printSize', 'Paper size', ['58mm Thermal', '80mm Thermal', 'A4'])}
            {number('copies', 'Receipt copies', 3)}
            {check('autoPrint', 'Print after checkout')}{check('printMobile', 'Print customer mobile')}
            <label>Receipt footer<input className="ui-input" value={form.footer} maxLength={180} onChange={e => update('footer', e.target.value)} /></label>
          </div>
          <p className="ui-muted">Choose the printer and matching paper in the browser print dialog.</p>
        </>}
        {tab === 'Custom fields' && <>
          {form.fields.map((f,i) => <div key={f.id} className="pos-setting-grid">
            <label>Field name<input className="ui-input" maxLength={40} required value={f.label} onChange={e => patch('fields', i, { label: e.target.value })} /></label>
            <label>Type<select className="ui-input" value={f.type} onChange={e => patch('fields', i, { type: e.target.value })}>
              <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option>
            </select></label>
            <div className="flex items-center gap-4">
              <label className="pos-check"><input type="checkbox" checked={f.required} onChange={e => patch('fields', i, { required: e.target.checked })} />Required</label>
              <button type="button" className="ui-icon-btn" aria-label={'Remove field ' + (i+1)} onClick={() => remove('fields', i)}><Trash2 size={16}/></button>
            </div>
          </div>)}
          <button type="button" className="ui-btn ui-btn-secondary" disabled={form.fields.length >= 20}
            onClick={() => update('fields', [...form.fields, { id: 'field_' + newCheckoutId(), label: '', type: 'text', required: false }])}>
            <Plus size={15}/>Add field</button>
          <p className="ui-muted">These fields appear on each POS bill and receipt.</p>
        </>}
      </fieldset>
    </form>}
  </div>;
}
