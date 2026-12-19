import { formatNumber } from '../../utils/money';
import { cloneElement, useId, useMemo, useState } from 'react';
import { MoreVertical, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { PageHeader, StatusPill } from '../../components/ui/Primitives';
import { notify } from '../../components/ui/notify';
import { fyRange } from '../../utils/tdsTcs';
import { tdsGroupSide } from '../../utils/tdsLedgers';
import { applyTdsSectionLedgerMappings, ledgerTdsNatureCode } from '../../utils/tdsMapping';
import { TDS_NATURES, resolveRule, ruleReference } from './ruleMaster';

const DEDUCTOR_TYPES = ['Company', 'Firm', 'Individual/HUF', 'AOP/BOI', 'Local Authority', 'Government', 'Others'];
const today = () => new Date().toISOString().slice(0, 10);
const blank = { code: '', name: '', applicableTo: 'Vendor', nature: '', rate: '', threshold: '', deducteeType: 'All', lowerDeduction: 'As per certificate', allowOverride: true, linkedLedgerId: '', active: true, custom: true };
const Field = ({ label, children, className = '' }) => {
  const generatedId = useId();
  const id = children.props.id || generatedId;
  const isControl = children.type === 'input' || children.type === 'select';
  return (
    <div className={className}>
      {isControl ? <label className="ui-label" htmlFor={id}>{label}</label> : <span className="ui-label">{label}</span>}
      {isControl ? cloneElement(children, { id }) : children}
    </div>
  );
};

export default function TdsSettings({ db, setDb, currentCompany, sectionsOnly = false, canEdit = true }) {
  const companyId = currentCompany?.id;
  const saved = currentCompany?.profile?.taxCompliances?.tds || {};
  const [tab, setTab] = useState(sectionsOnly ? 'sections' : 'defaults');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [type, setType] = useState('ALL');
  const [drawer, setDrawer] = useState(null);
  const [menu, setMenu] = useState(null);
  const [form, setForm] = useState({
    enabled: Boolean(saved.enabled), tan: String(saved.tan || ''), deductorName: String(saved.deductorName || currentCompany?.name || ''),
    deductorType: String(saved.deductorType || 'Company'), pan: String(saved.pan || currentCompany?.pan || ''),
    defaultNatureCode: String(saved.defaultNatureCode || ''), defaultPayableLedgerId: String(saved.defaultPayableLedgerId || ''),
    defaultReceivableLedgerId: String(saved.defaultReceivableLedgerId || ''), roundOffPreference: String(saved.roundOffPreference || 'NEAREST_RUPEE'),
    thresholdHandling: String(saved.thresholdHandling || 'STATUTORY'), responsiblePersonName: String(saved.responsiblePersonName || ''),
    responsiblePersonDesignation: String(saved.responsiblePersonDesignation || ''), responsiblePersonPan: String(saved.responsiblePersonPan || ''),
    responsiblePersonEmail: String(saved.responsiblePersonEmail || ''), responsiblePersonPhone: String(saved.responsiblePersonPhone || ''),
  });
  const changeForm = (patch) => setForm((old) => ({ ...old, ...patch }));
  const groups = useMemo(() => (db.accountGroups || []).filter((x) => Number(x.companyId) === Number(companyId)), [db.accountGroups, companyId]);
  const ledgers = useMemo(() => (db.chartOfAccounts || []).filter((x) => Number(x.companyId) === Number(companyId) && x.isActive !== false).map((x) => ({ ...x, side: String(x.tdsSide || '').toUpperCase() || tdsGroupSide(groups, x.groupId) })).sort((a, b) => String(a.name).localeCompare(String(b.name))), [db.chartOfAccounts, companyId, groups]);
  const [rows, setRows] = useState(() => [...TDS_NATURES.map((nature) => {
    const rule = resolveRule(nature.code, today()); const override = saved.rateOverrides?.[nature.code] || {};
    const linkedLedger = ledgers.find((ledger) => ledger.side === 'PAYABLE' && ledgerTdsNatureCode(ledger) === nature.code);
    return { code: ruleReference(rule) || nature.legacySection, legacyCode: nature.legacySection, natureCode: nature.code, name: nature.name, nature: override.nature || nature.name, applicableTo: override.applicableTo || 'Vendor', rate: Number(override.rate ?? rule?.rate ?? 0), threshold: Number(override.threshold ?? rule?.annual ?? rule?.single ?? rule?.monthly ?? 0), deducteeType: override.deducteeType || 'All', lowerDeduction: override.lowerDeduction || 'As per certificate', allowOverride: override.allowOverride !== false, linkedLedgerId: String(override.linkedLedgerId || linkedLedger?.id || ''), active: override.active !== false, custom: false };
  }), ...(Array.isArray(saved.customSections) ? saved.customSections : [])]);
  const filtered = rows.filter((row) => `${row.code} ${row.name}`.toLowerCase().includes(query.toLowerCase()) && (status === 'ALL' || row.active === (status === 'ACTIVE')) && (type === 'ALL' || row.applicableTo.toUpperCase() === type));
  const payable = ledgers.filter((x) => x.side === 'PAYABLE'); const receivable = ledgers.filter((x) => x.side === 'RECEIVABLE');

  const persist = (nextRows = rows, showNotice = true) => {
    if (!canEdit) return false;
    const tan = form.tan.trim().toUpperCase();
    if (form.enabled && !/^[A-Z]{4}\d{5}[A-Z]$/.test(tan)) { notify.error('Enter a valid TAN to enable TDS.'); return false; }
    const rateOverrides = Object.fromEntries(nextRows.filter((x) => !x.custom).map((x) => [x.natureCode, { rate: Number(x.rate) || 0, threshold: Number(x.threshold) || 0, applicableTo: x.applicableTo, nature: x.nature, deducteeType: x.deducteeType, lowerDeduction: x.lowerDeduction, allowOverride: x.allowOverride, linkedLedgerId: x.linkedLedgerId, active: x.active }]));
    setDb((old) => applyTdsSectionLedgerMappings({ ...old, companies: (old.companies || []).map((company) => Number(company.id) !== Number(companyId) ? company : ({ ...company, profile: { ...(company.profile || {}), taxCompliances: { ...(company.profile?.taxCompliances || {}), tds: { ...(company.profile?.taxCompliances?.tds || {}), ...form, tan, rateOverrides, customSections: nextRows.filter((x) => x.custom) } } } })) }, companyId, nextRows));
    if (showNotice) notify.success('TDS settings saved.'); return true;
  };
  const saveDrawer = (event) => { event.preventDefault(); const draft = drawer.draft; if (!draft.code.trim() || !draft.name.trim()) return notify.error('Section and description are required.'); if (rows.some((x, i) => i !== drawer.index && x.code.toUpperCase() === draft.code.trim().toUpperCase())) return notify.error('This TDS section already exists.'); const clean = { ...draft, code: draft.code.trim().toUpperCase(), name: draft.name.trim(), rate: Number(draft.rate) || 0, threshold: Number(draft.threshold) || 0 }; const next = drawer.index == null ? [...rows, clean] : rows.map((x, i) => i === drawer.index ? clean : x); setRows(next); persist(next, false); setDrawer(null); notify.success('TDS section saved.'); };
  const openMenu = (event, index) => {
    if (!canEdit) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu((old) => old?.index === index ? null : { index, top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) });
  };
  const openEditor = (index) => {
    const row = rows[index];
    setDrawer({ index, draft: { ...row, linkedLedgerId: payable.some((ledger) => String(ledger.id) === String(row.linkedLedgerId)) ? row.linkedLedgerId : '' } });
    setMenu(null);
  };
  const toggle = (index) => { const next = rows.map((x, i) => i === index ? { ...x, active: !x.active } : x); setRows(next); persist(next, false); setMenu(null); };
  const remove = (index) => { const next = rows[index].custom ? rows.filter((_, i) => i !== index) : rows.map((x, i) => i === index ? { ...x, active: false, linkedLedgerId: '' } : x); setRows(next); persist(next, false); setMenu(null); notify.success(rows[index].custom ? 'TDS section deleted.' : 'Section marked inactive.'); };
  const tabs = [['defaults', 'Defaults & Mapping'], ['filing', 'E-Filing Details']];

  return <div className="tds-settings-page space-y-1">
    <PageHeader entity="tds" title={sectionsOnly ? 'TDS Sections' : 'TDS'} actions={<>
      {!sectionsOnly ? <select className="ui-select ui-ctl-compact tds-view-select" value={tab} onChange={(event) => { setTab(event.target.value); setMenu(null); }} aria-label="TDS view">{tabs.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select> : null}
      {tab === 'sections' ? <div className="relative tds-header-search"><Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[rgb(var(--fg-muted))]" /><input className="ui-input w-full pl-8" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search sections" aria-label="Search TDS sections" /></div> : null}
      {tab === 'sections' ? <select className="ui-select ui-ctl-compact tds-header-filter" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Status"><option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select> : null}
      {tab === 'sections' ? <select className="ui-select ui-ctl-compact tds-header-filter" value={type} onChange={(event) => setType(event.target.value)} aria-label="Applicable to"><option value="ALL">All types</option><option value="VENDOR">Vendor</option><option value="CUSTOMER">Customer</option></select> : null}
      {tab === 'sections' ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!canEdit} onClick={() => setDrawer({ index: null, draft: { ...blank } })}><Plus size={14} /> Add Section</button> : null}
      {!sectionsOnly ? <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!canEdit} onClick={() => persist()}>Save</button> : null}
    </>} />

    {tab === 'sections' && <>
      <div className="ui-card overflow-hidden"><table className="ui-table tds-sections-table"><colgroup><col className="tds-col-section" /><col className="tds-col-description" /><col className="tds-col-applicable" /><col className="tds-col-rate" /><col className="tds-col-threshold" /><col className="tds-col-ledger" /><col className="tds-col-status" /><col className="tds-col-action" /></colgroup><thead><tr><th>Section</th><th>Description</th><th>Applicable To</th><th className="text-end">Rate (%)</th><th className="text-end">Threshold Limit (₹)</th><th>Linked Ledger</th><th>Status</th><th className="ui-action-col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{filtered.map((row) => { const index = rows.indexOf(row); const ledger = payable.find((x) => String(x.id) === row.linkedLedgerId); return <tr key={`${row.natureCode || 'custom'}-${row.code}`}><td className="font-semibold ui-mono" title={row.code}>{row.code}</td><td title={row.name}>{row.name}</td><td>{row.applicableTo}</td><td className="ui-money">{formatNumber(row.rate, currentCompany, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td className="ui-money">{formatNumber(row.threshold, currentCompany)}</td><td title={ledger?.name || ''}>{ledger?.name || '—'}</td><td><StatusPill status={row.active ? 'Active' : 'Inactive'} /></td><td className="ui-action-col"><div className="tds-row-actions"><button type="button" className="ui-icon-btn" aria-label={`Edit ${row.code}`} title="Edit" onClick={() => openEditor(index)}><Pencil size={13} /></button><button type="button" className="ui-icon-btn" aria-label={`Actions for ${row.code}`} title="More actions" onClick={(event) => openMenu(event, index)}><MoreVertical size={14} /></button></div></td></tr>; })}</tbody></table></div>
      {menu && <><button type="button" className="fixed inset-0 z-[89] cursor-default bg-transparent" aria-label="Close action menu" onClick={() => setMenu(null)} /><div className="fixed z-[90] w-40 rounded border border-[rgb(var(--border))] bg-[rgb(var(--surface))] p-1 shadow-lg" style={{ top: menu.top, right: menu.right }}><button type="button" className="report-menu-item flex items-center gap-2 whitespace-nowrap" onClick={() => openEditor(menu.index)}><Pencil size={14} /> Edit</button><button type="button" className="report-menu-item whitespace-nowrap" onClick={() => toggle(menu.index)}>{rows[menu.index]?.active ? 'Mark inactive' : 'Mark active'}</button><button type="button" className="report-menu-item flex items-center gap-2 whitespace-nowrap text-[rgb(var(--neg))]" onClick={() => remove(menu.index)}><Trash2 size={14} /> Delete</button></div></>}
    </>}

    <fieldset disabled={!canEdit} className="min-w-0">
    {tab === 'defaults' && <div className="grid grid-cols-1 gap-3 lg:grid-cols-2"><section className="ui-card p-4"><h3 className="ui-t-sec mb-3">TDS Profile</h3><div className="grid grid-cols-2 gap-3"><label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={form.enabled} onChange={(e) => changeForm({ enabled: e.target.checked })} /> Enable TDS for this company</label><Field label="TAN"><input aria-label="TAN" className="ui-input w-full uppercase" value={form.tan} onChange={(e) => changeForm({ tan: e.target.value })} /></Field><Field label="Deductor PAN"><input aria-label="Deductor PAN" className="ui-input w-full uppercase" value={form.pan} onChange={(e) => changeForm({ pan: e.target.value })} /></Field><Field label="Deductor Name"><input aria-label="Deductor Name" className="ui-input w-full" value={form.deductorName} onChange={(e) => changeForm({ deductorName: e.target.value })} /></Field><Field label="Deductor Type"><select aria-label="Deductor Type" className="ui-select w-full" value={form.deductorType} onChange={(e) => changeForm({ deductorType: e.target.value })}>{DEDUCTOR_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field></div></section>
      <section className="ui-card p-4"><h3 className="ui-t-sec mb-3">Defaults & Mapping</h3><div className="grid grid-cols-2 gap-3"><Field label="Default Nature"><select aria-label="Default Nature" className="ui-select w-full" value={form.defaultNatureCode} onChange={(e) => changeForm({ defaultNatureCode: e.target.value })}><option value="">None</option>{TDS_NATURES.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field><Field label="Financial Year"><div className="ui-input ui-sunken">{fyRange(today())?.label || '—'}</div></Field><Field label="Default Payable Ledger"><select aria-label="Default Payable Ledger" className="ui-select w-full" value={form.defaultPayableLedgerId} onChange={(e) => changeForm({ defaultPayableLedgerId: e.target.value })}><option value="">Pick per transaction</option>{payable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Field label="Default Receivable Ledger"><select aria-label="Default Receivable Ledger" className="ui-select w-full" value={form.defaultReceivableLedgerId} onChange={(e) => changeForm({ defaultReceivableLedgerId: e.target.value })}><option value="">Pick per transaction</option>{receivable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Field label="Threshold Handling"><select className="ui-select w-full" value={form.thresholdHandling} onChange={(e) => changeForm({ thresholdHandling: e.target.value })}><option value="STATUTORY">Apply statutory thresholds</option><option value="ALWAYS_DEDUCT">Always deduct</option></select></Field><Field label="Round-off"><select className="ui-select w-full" value={form.roundOffPreference} onChange={(e) => changeForm({ roundOffPreference: e.target.value })}><option value="NEAREST_RUPEE">Nearest rupee</option><option value="TWO_DECIMALS">Two decimals</option></select></Field></div></section></div>}

    {tab === 'filing' && <section className="ui-card p-4"><h3 className="ui-t-sec mb-3">E-Filing Details</h3><div className="grid grid-cols-1 gap-3 md:grid-cols-3">{[['Responsible Person', 'responsiblePersonName'], ['Designation', 'responsiblePersonDesignation'], ['PAN', 'responsiblePersonPan'], ['Email', 'responsiblePersonEmail'], ['Phone', 'responsiblePersonPhone']].map(([label, key]) => <Field key={key} label={label}><input className="ui-input w-full" value={form[key]} onChange={(e) => changeForm({ [key]: e.target.value })} /></Field>)}</div></section>}

    </fieldset>

    {canEdit && drawer && <><button type="button" className="settings-drawer-backdrop" aria-label="Close TDS section" onClick={() => setDrawer(null)} /><form className="settings-side-drawer branch-editor-form space-y-3" onSubmit={saveDrawer}><div className="settings-drawer-heading flex items-center justify-between"><div><div className="ui-t-sec">{drawer.index == null ? 'Add TDS Section' : 'Edit TDS Section'}</div><div className="ui-caption">Rate, threshold and ledger mapping</div></div><button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setDrawer(null)}>Close</button></div>
      <div className="branch-editor-section grid grid-cols-2 gap-3"><Field label="Section *"><input className="ui-input w-full uppercase" value={drawer.draft.code} readOnly={drawer.index != null && !drawer.draft.custom} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, code: e.target.value } }))} /></Field><Field label="Applicable To *"><select className="ui-select w-full" value={drawer.draft.applicableTo} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, applicableTo: e.target.value } }))}><option>Vendor</option><option>Customer</option></select></Field><Field label="Description *" className="col-span-2"><input className="ui-input w-full" value={drawer.draft.name} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, name: e.target.value, nature: e.target.value } }))} /></Field><Field label="Nature of Payment" className="col-span-2"><input className="ui-input w-full" value={drawer.draft.nature} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, nature: e.target.value } }))} /></Field><Field label="Rate (%) *"><input type="number" min="0" max="100" step="0.01" className="ui-input w-full" value={drawer.draft.rate} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, rate: e.target.value } }))} /></Field><Field label="Threshold Limit (₹)"><input type="number" min="0" className="ui-input w-full" value={drawer.draft.threshold} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, threshold: e.target.value } }))} /></Field></div>
      <div className="branch-editor-section grid grid-cols-2 gap-3"><div className="branch-editor-section-title col-span-2">Applicability</div><Field label="Deductee Type"><select className="ui-select w-full" value={drawer.draft.deducteeType} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, deducteeType: e.target.value } }))}><option>All</option><option>Company / Firm</option><option>Individual / HUF</option></select></Field><Field label="Lower / Nil Deduction"><select className="ui-select w-full" value={drawer.draft.lowerDeduction} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, lowerDeduction: e.target.value } }))}><option>As per certificate</option><option>Not allowed</option></select></Field><label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={drawer.draft.allowOverride} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, allowOverride: e.target.checked } }))} /> Allow override in transactions</label></div>
      <div className="branch-editor-section"><Field label="TDS Payable Ledger"><select className="ui-select w-full" value={drawer.draft.linkedLedgerId} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, linkedLedgerId: e.target.value } }))}><option value="">Not linked</option>{payable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></div><div className="flex justify-end gap-2"><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setDrawer(null)}>Cancel</button><button type="submit" className="ui-btn ui-btn-primary">Save</button></div></form></>}
  </div>;
}
