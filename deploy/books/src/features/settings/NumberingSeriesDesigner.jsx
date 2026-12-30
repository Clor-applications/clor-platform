import SeriesSequence from '../../components/SeriesSequence';
import SeriesCounter, { counterError } from '../../components/SeriesCounter';
import { connected, saveSeries, useLocationSeries } from '../../api/locationSeries';
import { contextMenuAnchor, dispatchRowAction } from '../../components/table/rowActionProps';
import Popover from '../../components/ui/Popover';
import { useRef, useState } from 'react';
import { ChevronRight, FileText, Plus } from 'lucide-react';
import Drawer from '../../components/ui/Drawer';
import { notify } from '../../components/ui/notify';
import { NUMBERING_VOUCHER_DEFS, formatVoucherNumberPreview, invoiceLengthNote, voucherDateFormats, voucherDigitOptions, getNumberingDocuments, getVoucherSeries, voucherSeriesFormatKey } from '../../utils/docSettings';

const Field = ({ label, children }) => <label className="numbering-field"><span>{label}</span>{children}</label>;
const Toggle = ({ label, checked, onChange }) => <label className="numbering-switch-row"><span><b>{label}</b></span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;

export default function NumberingSeriesDesigner({ db, setDb, currentCompany, branches }) {
  const [selectedLocationId, setLocationId] = useState('');
  const [selectedKey, setSelectedKey] = useState('invoice');
  const [editor, setEditor] = useState(null);
  const [draft, setDraft] = useState(null);
  const [actionMenu, setActionMenu] = useState(null);
  const [saving, setSaving] = useState(false);
  const actionAnchorRef = useRef(null);
  const definition = NUMBERING_VOUCHER_DEFS.find((item) => item.key === selectedKey);
  const label = definition?.label || selectedKey;
  const companyBranches = (Array.isArray(branches) ? branches : db?.branches || []).filter((branch) => !branch?.companyId || String(branch.companyId) === String(currentCompany?.id || ''));
  const headOffice = companyBranches.find(row => String(row.branchCode || row.code || '').trim().toUpperCase() === 'HO');
  const location = companyBranches.find(row => String(row.id) === selectedLocationId) || headOffice || companyBranches[0];
  const locationId = String(location?.id ?? '');
  useLocationSeries(currentCompany?.id, setDb, locationId, selectedKey);
  const isHeadOffice = location === headOffice;
  const series = getVoucherSeries(currentCompany, selectedKey, locationId).map((item) => item.id === 'default' && !item.nextNumber
    ? { ...item, nextNumber: getNumberingDocuments(db, currentCompany?.id, selectedKey).length + 1 }
    : item);
  const branchCode = String(location?.branchCode || location?.code || '').trim();
  const target = draft && companyBranches.find(row => String(row.id) === draft.branchId);
  const targetCode = String(target?.branchCode || target?.code || '').trim();
  const seriesPreview = draft ? formatVoucherNumberPreview({ ...draft, branchCode: targetCode }) : '';
  const lengthNote = invoiceLengthNote(selectedKey, draft, seriesPreview);
  useLocationSeries(currentCompany?.id, setDb, target && target !== location ? draft.branchId : null, selectedKey);
  const preview = (item) => formatVoucherNumberPreview({ ...item, branchCode });
  const patch = (change) => setDraft((old) => ({ ...old, ...change }));
  const updateCompany = (transform) => setDb((old) => ({ ...old, companies: old.companies.map((company) => company.id === currentCompany.id ? { ...company, docSettings: transform(company.docSettings || {}) } : company) }));
  const openEditor = (item) => { setDraft({ ...item, branchId: locationId }); setEditor(item.id); };
  const create = () => openEditor({ ...series[0], serverId: undefined, branchId: locationId || undefined, includeBranchCode: Boolean(!isHeadOffice || series[0]?.includeBranchCode), id: 'new', name: '', separator: '', prefix: `${String(series[0]?.prefix || '').replace(/[\s./_-]+$/g, '')}S${series.length + 1}`, nextNumber: 1, isActive: true });
  const close = () => { setEditor(null); setDraft(null); };
  const save = async () => {
    if (counterError(draft)) return;
    if (!String(draft?.name || '').trim()) { notify.error('Enter a series name.'); return; }
    const nextNumber = Number(draft.nextNumber);
    if (!Number.isInteger(nextNumber) || nextNumber < 1) { notify.error('Starting number must be at least 1.'); return; }
    if (!target) { notify.error('Select a location.'); return; }
    if (getVoucherSeries(currentCompany, selectedKey, draft.branchId).some((item) => item.id !== editor && voucherSeriesFormatKey(item) === voucherSeriesFormatKey(draft))) {
      notify.error('Use a different prefix, suffix or format so this series cannot duplicate another.');
      return;
    }
    const id = editor === 'new' ? (globalThis.crypto?.randomUUID?.() || `series-${Date.now()}`) : editor;
    let saved = { ...draft, id, name: String(draft.name).trim(), nextNumber, digits: Number(draft.digits) || 0 };
    try { if (connected()) saved = await saveSeries(draft.branchId, selectedKey, saved); }
    catch (error) { notify.error(error.message); return; }
    updateCompany((base) => {
      if (id === 'default') {
        const byBranch = base.numberingByBranch || {};
        return { ...base, numberingByBranch: { ...byBranch, [locationId]: {
          ...byBranch[locationId], [selectedKey]: { ...saved, locationSpecific: true },
        } } };
      }
      const current = Array.isArray(base.numberingSeries?.[selectedKey]) ? base.numberingSeries[selectedKey] : [];
      return { ...base, numberingSeries: { ...(base.numberingSeries || {}), [selectedKey]: editor === 'new' ? [...current, saved] : current.map((item) => item.id === id && String(item.branchId) === draft.branchId ? saved : item) } };
    });
    setLocationId(draft.branchId);
    close();
    notify.success(`${saved.name} saved.`);
  };
  const toggleSeries = async (item) => {
    if (item.isActive && series.filter((entry) => entry.isActive).length === 1) {
      notify.error('Keep at least one active series for this document type.');
      return;
    }
    try { if (connected()) await saveSeries(locationId, selectedKey, { ...item, isActive: !item.isActive }); }
    catch (error) { notify.error(error.message); return; }
    updateCompany((base) => {
      const isActive = !item.isActive;
      if (item.id === 'default') {
        const byBranch = base.numberingByBranch || {};
        return { ...base, numberingByBranch: { ...byBranch, [locationId]: {
          ...byBranch[locationId], [selectedKey]: { ...item, locationSpecific: true, isActive },
        } } };
      }
      const entries = base.numberingSeries?.[selectedKey] || [];
      return { ...base, numberingSeries: { ...base.numberingSeries,
        [selectedKey]: entries.map(entry => entry.id === item.id && String(entry.branchId) === locationId
          ? { ...entry, isActive } : entry),
      } };
    });
    setActionMenu(null);
    notify.success(`Series ${item.isActive ? 'deactivated' : 'activated'}.`);
  };

  return <div className="numbering-designer">
    <header className="numbering-titlebar"><h1 className="ui-t-page">Transaction series</h1>
      <label className="flex items-center gap-2 text-sm">Location
        <select className="ui-select ui-ctl-compact max-w-[45vw]" value={locationId} disabled={!location}
          onChange={event => { setLocationId(event.target.value); setActionMenu(null); }}>
          {!location && <option value="">Head Office</option>}
          {companyBranches.map(row => <option key={row.id} value={row.id}>{row.branchName || row.name || row.branchCode}</option>)}
        </select>
      </label>
    </header>
    <div className="numbering-layout">
      <aside className="numbering-types ui-card"><div className="numbering-pane-heading"><b>Document Types</b></div><nav>{NUMBERING_VOUCHER_DEFS.map((item) => <button type="button" key={item.key} data-active={selectedKey === item.key || undefined} onClick={() => { setSelectedKey(item.key); setActionMenu(null); }}><span className="numbering-doc-icon"><FileText size={14} /></span><span><b>{item.label}</b></span><ChevronRight size={14} /></button>)}</nav></aside>
      <main className="numbering-editor ui-card"><div className="numbering-editor-head"><h2 className="ui-t-sec">{label} series</h2><button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!location} onClick={create}><Plus size={15} /> New series</button></div>
        <table className="ui-table numbering-series-table"><thead><tr><th>Series</th><th>Location</th><th>Next number</th><th>Format</th><th>Status</th></tr></thead><tbody>{series.map((item) => <tr key={item.id} tabIndex={0} onContextMenu={event => dispatchRowAction(event, (row, rect) => { actionAnchorRef.current = contextMenuAnchor(row, rect); setActionMenu({ id: item.id }); })} onKeyDown={event => dispatchRowAction(event, (row, rect) => { actionAnchorRef.current = contextMenuAnchor(row, rect); setActionMenu({ id: item.id }); })}><td><span className="font-medium">{item.id === 'default' ? 'Default series' : item.name}</span>{item.id === 'default' ? <span className="ui-pill ui-pill-neutral ml-2">Default</span> : null}</td><td>{location?.branchName || location?.name || branchCode}</td><td>{item.nextNumber || 1}</td><td>{preview(item)}</td><td><span className={`ui-pill ${item.isActive ? 'ui-pill-pos' : 'ui-pill-neutral'}`}>{item.isActive ? 'Active' : 'Inactive'}</span></td></tr>)}</tbody></table>
      </main>
    </div>
    {actionMenu ? <Popover anchorRef={actionAnchorRef} onClose={() => setActionMenu(null)} minWidth={160}><div role="menu"><button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-[rgb(var(--surface-sunken))]" onClick={() => { const item = series.find((entry) => entry.id === actionMenu.id); setActionMenu(null); if (item) openEditor(item); }}>Edit</button><button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-[rgb(var(--surface-sunken))]" onClick={() => { const item = series.find((entry) => entry.id === actionMenu.id); if (item) toggleSeries(item); }}>{series.find((entry) => entry.id === actionMenu.id)?.isActive ? 'Deactivate' : 'Activate'}</button></div></Popover> : null}
    <Drawer hideClose open={editor !== null} onClose={close} widthClass="w-[min(38rem,94vw)]" title={editor === 'new' ? `New ${label} series` : `Edit ${label} series`} actions={<><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={close}>Cancel</button><button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!!counterError(draft)} onClick={save}>Save series</button></>}>
      {draft ? <div className="space-y-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Location">
          <select className="ui-select w-full" required disabled={editor !== 'new'} value={draft.branchId}
            onChange={event => {
              const branchId = event.target.value;
              const next = companyBranches.find(row => String(row.id) === branchId);
              patch({ branchId, includeBranchCode: next !== headOffice || Boolean(getVoucherSeries(currentCompany, selectedKey, branchId)[0]?.includeBranchCode) });
            }}>
            {companyBranches.map(row => <option key={row.id} value={row.id}>{row.branchName || row.name || row.branchCode}</option>)}
          </select>
        </Field>
        <Field label="Series name"><input className="ui-input" value={draft.name || ''} disabled={editor === 'default'} onChange={(event) => patch({ name: event.target.value })} placeholder="e.g. Export invoices" /></Field>
        <Field label="Custom text 1"><input className="ui-input" value={draft.prefix || ''} onChange={(event) => patch({ prefix: event.target.value })} /></Field>
        <Field label="Custom text 2"><input className="ui-input" value={draft.suffix || ''} onChange={(event) => patch({ suffix: event.target.value })} /></Field>
        <Field label="Number of digits"><select className="ui-select" value={draft.digits || 0} onChange={(event) => patch({ digits: Number(event.target.value) })}><option value="0">No padding</option>{voucherDigitOptions.map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Field label="Starting / next number"><SeriesCounter className="ui-input" settings={draft} patch={patch} /></Field>
        <Field label="Date format"><select className="ui-select" value={draft.dateFormat || 'none'} onChange={(event) => patch({ dateFormat: event.target.value })}>{voucherDateFormats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Reset frequency"><select className="ui-select" value={draft.resetFrequency || 'never'} onChange={(event) => patch({ resetFrequency: event.target.value })}><option value="never">Never</option><option value="yearly">Yearly</option><option value="financial-year">Financial year</option><option value="monthly">Monthly</option></select></Field>
        </div>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Toggle label="Enable automatic numbering" checked={draft.enabled !== false && draft.mode !== 'manual'} onChange={(checked) => patch({ enabled: checked, mode: checked ? 'auto' : 'manual' })} />
          <Toggle label="Include location code" checked={Boolean(draft.includeBranchCode)} onChange={(checked) => patch({ includeBranchCode: checked })} />
          <Toggle label="Allow manual override" checked={Boolean(draft.allowManualOverride)} onChange={(checked) => patch({ allowManualOverride: checked })} />
        </div>
        <SeriesSequence settings={draft} patch={patch} />
        <div className="rounded-md bg-[rgb(var(--heading-bg))] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Preview</span>
            <strong className="ui-mono break-all">{seriesPreview}</strong>
          </div>
          {lengthNote && <p role="status" className="mt-1 text-xs text-[var(--warn)]">{lengthNote}</p>}</div></div> : null}
    </Drawer>
  </div>;
}
