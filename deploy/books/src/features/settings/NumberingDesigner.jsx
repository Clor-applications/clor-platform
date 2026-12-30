import SeriesSequence from '../../components/SeriesSequence';
import SeriesCounter, { counterError } from '../../components/SeriesCounter';
import { useState } from 'react';
import { ChevronRight, FileText, RotateCcw } from 'lucide-react';
import { notify } from '../../components/ui/notify';
import { NUMBERING_VOUCHER_DEFS, formatVoucherNumberPreview, invoiceLengthNote, voucherDateFormats, voucherDigitOptions, getDocSettings } from '../../utils/docSettings';

const PREFIXES = { invoice: 'INV-', estimate: 'EST-', bill: 'BILL-', purchaseOrder: 'PO-', expense: 'EXP-', creditNote: 'CN-', debitNote: 'DN-', journalEntry: 'JE-', warehouseTransfer: 'WT-', branchTransfer: 'BT-', salesOrder: 'SO-', pos: 'POS-', deliveryChallan: 'DC-', receipt: 'RCPT-', payment: 'PAY-', stockAdjustment: 'ADJ-' };
const CODES = { invoice: 'INV', estimate: 'EST', bill: 'PINV', purchaseOrder: 'PO', expense: 'EXP', creditNote: 'CN', debitNote: 'DN', journalEntry: 'JV', warehouseTransfer: 'WT', branchTransfer: 'BT', salesOrder: 'SO', pos: 'POS', deliveryChallan: 'DC', receipt: 'RV', payment: 'PV', stockAdjustment: 'ADJ' };
const LABELS = { invoice: 'Sales Invoice', estimate: 'Quotation', bill: 'Purchase Invoice', purchaseOrder: 'Purchase Order', expense: 'Expense Voucher', creditNote: 'Sales Credit Note', debitNote: 'Purchase Debit Note', journalEntry: 'Journal Voucher', warehouseTransfer: 'Warehouse Transfer', branchTransfer: 'Branch Transfer', salesOrder: 'Sales Order', pos: 'POS Invoice', deliveryChallan: 'Delivery Challan', receipt: 'Receipt Voucher', payment: 'Payment Voucher', stockAdjustment: 'Stock Adjustment' };

const Toggle = ({ checked, onChange, label, hint }) => <label className="numbering-switch-row"><span><b>{label}</b><small>{hint}</small></span><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>;
const Field = ({ label, required = false, hint = '', children }) => <label className="numbering-field"><span>{label}{required ? <em>*</em> : null}</span>{children}{hint ? <small>{hint}</small> : null}</label>;

export default function NumberingDesigner({ db, setDb, currentCompany, branches }) {
  const [selectedKey, setSelectedKey] = useState('invoice');
  const [draft, setDraft] = useState(() => getDocSettings(db, currentCompany));
  const docSettings = draft;
  const definition = NUMBERING_VOUCHER_DEFS.find((item) => item.key === selectedKey) || NUMBERING_VOUCHER_DEFS[0];
  const cfg = docSettings.numbering?.[selectedKey] || {};
  const label = LABELS[selectedKey] || definition.label;
  const patch = (change) => setDraft((old) => ({ ...old, numbering: { ...old.numbering, [selectedKey]: { ...old.numbering?.[selectedKey], ...change } } }));
  const resetSelected = () => patch({ componentOrder: undefined, enabled: true, mode: 'auto', prefix: PREFIXES[selectedKey] || '', suffix: '', nextNumber: 1, digits: 4, dateFormat: 'yyyy', separator: '', resetFrequency: 'yearly', includeBranchCode: false, includeLocationCode: false, includeDocumentTypeCode: false, branchCode: '', locationCode: '', documentTypeCode: CODES[selectedKey] || '' });
  const save = () => {
    if (counterError(cfg)) return;
    setDb((old) => ({ ...old, companies: old.companies.map((company) => {
      if (company.id !== currentCompany.id) return company;
      const base = company.docSettings || {};
      return { ...company, docSettings: { ...base, numbering: { ...(base.numbering || {}), ...(docSettings.numbering || {}) } } };
    }) }));
    notify.success(`${label} numbering saved.`);
  };
  const companyBranches = (Array.isArray(branches) ? branches : db?.branches || []).filter((branch) => !branch?.companyId || String(branch.companyId) === String(currentCompany?.id || ''));
  const [previewBranchId, setPreviewBranchId] = useState('');
  const previewBranch = companyBranches.find((branch) => String(branch.id) === previewBranchId) || companyBranches[0];
  const previewBranchCode = String(previewBranch?.branchCode || previewBranch?.code || '').trim();
  const withPreviewBranch = (numbering) => ({ ...numbering, branchCode: previewBranchCode });
  const preview = formatVoucherNumberPreview(withPreviewBranch(cfg));
  const lengthNote = invoiceLengthNote(selectedKey, cfg, preview);

  return <div className="numbering-designer"><header className="numbering-titlebar"><h1 className="ui-t-page">Transaction series</h1><div className="numbering-title-actions"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={resetSelected}><RotateCcw size={14} /> Reset selected</button><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setDraft(getDocSettings(db, currentCompany))}>Cancel</button><button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!!counterError(cfg)} onClick={save}>Save</button></div></header><div className="numbering-layout"><aside className="numbering-types ui-card"><div className="numbering-pane-heading"><b>Document Types</b></div><nav>{NUMBERING_VOUCHER_DEFS.map((item) => { const current = docSettings.numbering?.[item.key]; return <button type="button" key={item.key} data-active={selectedKey === item.key || undefined} onClick={() => setSelectedKey(item.key)}><span className="numbering-doc-icon"><FileText size={14} /></span><span><b>{LABELS[item.key] || item.label}</b><small>Current: {formatVoucherNumberPreview(withPreviewBranch(current))}</small></span><ChevronRight size={14} /></button>; })}</nav></aside><main className="numbering-editor ui-card"><div className="numbering-editor-head"><div><h2 className="ui-t-sec">{label} Numbering</h2></div><div className="numbering-head-preview"><span>Format</span><strong>{preview}</strong>{lengthNote && <p role="status" className="mt-1 text-xs text-[var(--warn)]">{lengthNote}</p>}</div><Toggle label="Enable Automatic Numbering" checked={cfg.enabled !== false && cfg.mode !== 'manual'} onChange={(checked) => patch({ enabled: checked, mode: checked ? 'auto' : 'manual' })} /></div><section className="numbering-format-card"><div className="numbering-fields"><Field label="Custom text 1" required hint="Example: INV"><input className="ui-input ui-ctl-compact" value={cfg.prefix || ''} onChange={(e) => patch({ prefix: e.target.value })} /></Field><Field label="Number of Digits" required hint="Padded with zeroes"><select className="ui-select ui-ctl-compact" value={cfg.digits || 0} onChange={(e) => patch({ digits: Number(e.target.value) })}><option value="0">No padding</option>{voucherDigitOptions.map((n) => <option key={n} value={n}>{n}</option>)}</select></Field><Field label="Starting Number" required><SeriesCounter className="ui-input ui-ctl-compact" settings={cfg} patch={patch} /></Field><Field label="Date Format"><select className="ui-select ui-ctl-compact" value={cfg.dateFormat || 'none'} onChange={(e) => patch({ dateFormat: e.target.value })}>{voucherDateFormats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field><Field label="Reset Frequency"><select className="ui-select ui-ctl-compact" value={cfg.resetFrequency || 'never'} onChange={(e) => patch({ resetFrequency: e.target.value })}><option value="never">Never</option><option value="yearly">Yearly</option><option value="financial-year">Financial year</option><option value="monthly">Monthly</option></select></Field></div></section><section className="numbering-direct-options"><Toggle label="Include Location Code" checked={Boolean(cfg.includeBranchCode)} onChange={(checked) => patch({ includeBranchCode: checked, branchCode: '' })} />{cfg.includeBranchCode && companyBranches.length > 1 ? <Field label="Preview location"><select className="ui-select ui-ctl-compact" value={previewBranch?.id || ''} onChange={(e) => setPreviewBranchId(e.target.value)}>{companyBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name || branch.branchName} ({branch.branchCode || branch.code})</option>)}</select></Field> : null}<Toggle label="Allow Manual Override" checked={Boolean(cfg.allowManualOverride)} onChange={(checked) => patch({ allowManualOverride: checked })} /><SeriesSequence settings={cfg} patch={patch} /></section></main></div></div>;
}
