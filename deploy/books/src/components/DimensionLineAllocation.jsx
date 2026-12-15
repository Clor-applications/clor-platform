import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import CentrePicker from './pickers/CentrePicker';

export default function DimensionLineAllocation({ kind, title, setting, centres = [], group, amount, onChange, inline = false }) {
  if (!setting?.enabled || !setting.lineAllocation) return null;
  const options = centres.filter((row) => row.isActive || group?.allocations?.some((item) => item.dimensionId === row.id));
  const rows = group?.allocations || [];
  const mode = group?.mode || 'percentage';
  const setRows = (next, nextMode = mode) => onChange(next.length ? { kind, mode: next.length === 1 ? 'percentage' : nextMode, allocations: next.length === 1 ? [{ dimensionId: next[0].dimensionId, percentage: 100 }] : next, source: 'MANUAL' } : null);
  const setSimple = (id) => setRows(id ? [{ dimensionId: id, percentage: 100 }] : [], 'percentage');
  const setSplit = () => {
    if (rows.length > 1) setRows(rows.slice(0, 1).map((row) => ({ dimensionId: row.dimensionId, percentage: 100 })), 'percentage');
    else setRows([{ dimensionId: rows[0]?.dimensionId || '', percentage: 50 }, { dimensionId: '', percentage: 50 }], 'percentage');
  };
  const total = rows.reduce((sum, row) => sum + Number(mode === 'amount' ? row.amount : row.percentage || 0), 0);
  const target = mode === 'amount' ? Number(amount || 0) : 100;

  return <div className={inline ? 'min-w-0' : 'min-w-0 border-t mt-1 pt-1.5'} aria-label={`${title} allocation`}>
    <div className="flex items-center gap-2">{!inline && <span className="ui-caption font-semibold shrink-0">{title}</span>}
      {rows.length <= 1 ? <CentrePicker centres={options} value={rows[0]?.dimensionId || ''} onChange={setSimple} ariaLabel={`${title} centre`} placeholder={setting.defaultDimensionId ? 'Use default / rule' : 'Unallocated'} emptyLabel={setting.defaultDimensionId ? 'Use default / rule' : 'Unallocated'} compact /> : null}
      {setting.multipleAllocations && <button type="button" className="ui-btn ui-btn-secondary !px-2 !py-1" onClick={setSplit}>{rows.length > 1 ? 'Single' : 'Split'}</button>}
    </div>
    {rows.length > 1 && <div className="mt-2 space-y-1">
      <div className="flex justify-end"><select className="ui-select !py-1" value={mode} onChange={(e) => setRows(rows.map((row) => ({ dimensionId: row.dimensionId, [e.target.value === 'amount' ? 'amount' : 'percentage']: 0 })), e.target.value)} aria-label={`${title} split mode`}><option value="percentage">Percent</option><option value="amount">Amount</option></select></div>
      {rows.map((row, index) => <div key={index} className="flex gap-1"><CentrePicker centres={options} value={row.dimensionId} onChange={(id) => setRows(rows.map((item, i) => i === index ? { ...item, dimensionId: id } : item))} ariaLabel={`${title} centre ${index + 1}`} placeholder="Select centre" compact /><input type="number" className="ui-input w-20 !py-1 text-right" min="0" step="0.01" value={mode === 'amount' ? row.amount ?? '' : row.percentage ?? ''} onChange={(e) => setRows(rows.map((item, i) => i === index ? { dimensionId: item.dimensionId, [mode]: e.target.value === '' ? 0 : Number(e.target.value) } : item))} aria-label={`${title} ${mode} ${index + 1}`} /><button type="button" className="ui-icon-btn" aria-label={`Remove ${title} split ${index + 1}`} onClick={() => setRows(rows.filter((_, i) => i !== index))}><Trash2 size={14} /></button></div>)}
      <div className={`ui-caption text-right ${Math.abs(total - target) <= 0.001 ? '' : 'text-[rgb(var(--neg))]'}`}>Allocated {total.toFixed(2)} / {target.toFixed(2)} {mode === 'percentage' ? '%' : ''}</div>
      <button type="button" className="ui-btn ui-btn-secondary !px-2 !py-1" onClick={() => setRows([...rows, { dimensionId: '', [mode]: 0 }])}><Plus size={12} /> Add split</button>
    </div>}
  </div>;
}
