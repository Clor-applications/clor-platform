import { selectedDimensionOrg } from '../../api/dimensions';
import React, { useEffect, useState } from 'react';
import { PageHeader } from '../../components/ui/Primitives';
import { createDimensionRule, listDimensionRules, listDimensions, updateDimensionRule } from '../../api/dimensions';
import { apiFetch } from '../../api/http';
import { notify } from '../../components/ui/notify';
import CentrePicker from '../../components/pickers/CentrePicker';

const blank = { name: '', priority: 100, effectiveFrom: '', effectiveTo: '', criteria: {}, allocations: [{ dimensionId: '', percentage: 100 }], isActive: true };
const criteria = [['branchId', 'Location'], ['transactionType', 'Transaction type'], ['customerId', 'Customer ID'], ['vendorId', 'Vendor ID'], ['salespersonId', 'Salesperson ID'], ['itemId', 'Item ID'], ['warehouseId', 'Warehouse ID']];
const docTypes = ['INVOICE', 'BILL', 'EXPENSE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'JOURNAL', 'POS'];

export default function DimensionRules({ currentCompany, canCreate = false, canEdit = false }) {
  const [kind, setKind] = useState('COST_CENTRE');
  const [rules, setRules] = useState([]);
  const [centres, setCentres] = useState([]);
  const [branches, setBranches] = useState([]);
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const orgId = selectedDimensionOrg(currentCompany);
  const load = async () => {
    const [master, list] = await Promise.all([listDimensions(kind, orgId), listDimensionRules(kind, orgId)]);
    setCentres(master.centres || []); setRules(list.rules || []);
  };
  useEffect(() => {
    if (!orgId) return;
    let live = true;
    Promise.all([listDimensions(kind, orgId), listDimensionRules(kind, orgId), apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches`, { skipWarehouseHeader: true })])
      .then(([master, list, branchData]) => { if (live) { setCentres(master.centres || []); setRules(list.rules || []); setBranches(branchData.branches || []); setForm(blank); setEditingId(null); } })
      .catch((error) => notify.error(String(error?.message || error)));
    return () => { live = false; };
  }, [kind, orgId]);
  const setCriterion = (key, value) => setForm((previous) => {
    const next = { ...previous.criteria };
    if (value) next[key] = value; else delete next[key];
    return { ...previous, criteria: next };
  });
  const save = async (event) => {
    event.preventDefault();
    const sum = form.allocations.reduce((total, row) => total + Number(row.percentage || 0), 0);
    if (Math.abs(sum - 100) > 0.000001 || form.allocations.some((row) => !row.dimensionId)) { notify.error('Choose centres whose percentages total 100%'); return; }
    if (new Set(form.allocations.map((row) => row.dimensionId)).size !== form.allocations.length) { notify.error('A centre can appear only once in a rule'); return; }
    setSaving(true);
    try {
      const body = { ...form, priority: Number(form.priority), effectiveFrom: form.effectiveFrom || null, effectiveTo: form.effectiveTo || null, allocations: form.allocations.map((row) => ({ dimensionId: row.dimensionId, percentage: Number(row.percentage) })) };
      if (editingId) await updateDimensionRule(kind, editingId, body, orgId); else await createDimensionRule(kind, body, orgId);
      await load(); setForm(blank); setEditingId(null); notify.success('Rule saved');
    } catch (error) { notify.error(String(error?.message || error)); }
    finally { setSaving(false); }
  };
  return <div className="space-y-3"><PageHeader entity="branch" title="Automatic Centre Rules" />
    <div className="ui-card p-3"><label className="ui-label">Centre type<select className="ui-select block mt-1" value={kind} onChange={(event) => { setKind(event.target.value); setForm(blank); setEditingId(null); }}><option value="COST_CENTRE">Cost centres</option><option value="PROFIT_CENTRE">Profit centres</option></select></label></div>
    {(canCreate || (editingId && canEdit)) && <form className="ui-card p-4 space-y-3" onSubmit={save}><h2 className="ui-t-sec">{editingId ? 'Edit rule' : 'New rule'}</h2><p className="ui-caption">The lowest priority number wins. A manual allocation always takes precedence.</p>
      <div className="grid gap-3 sm:grid-cols-4"><label className="ui-label">Name<input className="ui-input block mt-1" required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label className="ui-label">Priority<input className="ui-input block mt-1" required type="number" min="1" max="10000" value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })} /></label><label className="ui-label">From<input className="ui-input block mt-1" type="date" value={form.effectiveFrom} onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })} /></label><label className="ui-label">To<input className="ui-input block mt-1" type="date" value={form.effectiveTo} onChange={(event) => setForm({ ...form, effectiveTo: event.target.value })} /></label></div>
      <div className="grid gap-3 sm:grid-cols-3">{criteria.map(([key, label]) => <label key={key} className="ui-label">{label}{key === 'branchId' || key === 'transactionType' ? <select className="ui-select block mt-1 w-full" value={form.criteria[key] || ''} onChange={(event) => setCriterion(key, event.target.value)}><option value="">Any</option>{(key === 'branchId' ? branches.map((row) => [row.id, row.name]) : docTypes.map((value) => [value, value])).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select> : <input className="ui-input block mt-1 w-full" value={form.criteria[key] || ''} placeholder="Any" onChange={(event) => setCriterion(key, event.target.value.trim())} />}</label>)}</div>
      <div><h3 className="font-medium mb-2">Allocation</h3>{form.allocations.map((row, index) => <div className="flex gap-2 mb-2" key={index}><div className="min-w-0 flex-1"><CentrePicker centres={centres} value={row.dimensionId} required onChange={(id) => setForm((previous) => ({ ...previous, allocations: previous.allocations.map((item, i) => i === index ? { ...item, dimensionId: id } : item) }))} ariaLabel={`Allocation centre ${index + 1}`} placeholder="Select centre" /></div><input className="ui-input w-24" aria-label="Percentage" type="number" min="0.01" max="100" step="0.01" value={row.percentage} onChange={(event) => setForm((previous) => ({ ...previous, allocations: previous.allocations.map((item, i) => i === index ? { ...item, percentage: event.target.value } : item) }))} /><span className="self-center">%</span>{form.allocations.length > 1 && <button type="button" className="ui-btn ui-btn-soft" onClick={() => setForm((previous) => ({ ...previous, allocations: previous.allocations.filter((_, i) => i !== index) }))}>Remove</button>}</div>)}<button type="button" className="ui-btn ui-btn-soft" onClick={() => setForm((previous) => ({ ...previous, allocations: [...previous.allocations, { dimensionId: '', percentage: 0 }] }))}>Add centre</button></div>
      <div className="flex gap-2 justify-end"><label className="self-center"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> Active</label>{editingId && <button type="button" className="ui-btn ui-btn-soft" onClick={() => { setEditingId(null); setForm(blank); }}>Cancel</button>}<button type="submit" className="ui-btn ui-btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save Rule'}</button></div>
    </form>}
    <div className="ui-card overflow-x-auto"><table className="ui-table w-full"><thead><tr>{['Priority', 'Rule', 'Criteria', 'Allocation', 'Status', ''].map((label) => <th key={label} className="ui-th text-left">{label}</th>)}</tr></thead><tbody>{rules.map((rule) => <tr key={rule.id}><td className="px-3 py-2">{rule.priority}</td><td className="px-3 py-2">{rule.name}</td><td className="px-3 py-2">{Object.entries(rule.criteria).map(([key, value]) => `${key}: ${value}`).join(', ') || 'All entries'}</td><td className="px-3 py-2">{rule.allocations.map((row) => `${centres.find((centre) => centre.id === row.dimensionId)?.name || '?'} ${row.percentage}%`).join(', ')}</td><td className="px-3 py-2">{rule.isActive ? 'Active' : 'Inactive'}</td><td className="px-3 py-2">{canEdit && <button type="button" className="ui-btn ui-btn-soft" onClick={() => { setEditingId(rule.id); setForm({ name: rule.name, priority: rule.priority, effectiveFrom: rule.effectiveFrom || '', effectiveTo: rule.effectiveTo || '', criteria: rule.criteria, allocations: rule.allocations, isActive: rule.isActive }); }}>Edit</button>}</td></tr>)}</tbody></table></div>
  </div>;
}
