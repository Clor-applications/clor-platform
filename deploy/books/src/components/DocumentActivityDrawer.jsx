import { DocumentActivityContext } from './DocumentActivityContext';
import { localDocumentActivities } from '../utils/localDocumentActivity';
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../api/http';
import { formatDateIn } from '../utils/dates';

export default function DocumentActivityDrawer({ documentId, documentType, documentReference, open, onClose, currentCompany, embedded = false, itemEntries = [] }) {
  const [entries, setEntries] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const local = useContext(DocumentActivityContext);
  const localEntries = useMemo(() => local ? localDocumentActivities(local.db, currentCompany?.id ?? local.companyId, documentType, documentId) : [], [local, currentCompany?.id, documentType, documentId]);
  const visibleEntries = [...entries, ...(documentType === 'item' ? itemEntries : localEntries)].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const orgId = localStorage.getItem('activeOrgId');
  const load = async (next, live = () => true) => {
    setLoading(true); setError('');
    try {
      const types = { stockTransfer: 'STOCK_TRANSFER', stockAdjustment: 'STOCK_ADJUSTMENT', journal: 'JOURNAL', creditNote: 'CREDIT_NOTE', debitNote: 'DEBIT_NOTE', salesOrder: 'SALES_ORDER', purchaseOrder: 'PURCHASE_ORDER', deliveryChallan: 'DELIVERY_CHALLAN', branchTransfer: 'STOCK_TRANSFER', warehouseTransfer: 'STOCK_TRANSFER' };
      const query = new URLSearchParams({ entity: types[documentType] || documentType.toUpperCase(), entityId: String(documentId),  });
      if (next) query.set('cursor', next);
      const result = documentType === 'item'
        ? await apiFetch(`/orgs/${encodeURIComponent(orgId)}/items/${encodeURIComponent(documentId)}/activity`)
        : await apiFetch(`/orgs/${encodeURIComponent(orgId)}/document-activities?${query}`);
      if (live()) { setEntries((previous) => next ? [...previous, ...result.entries] : result.entries); setCursor(result.nextCursor); }
    } catch (cause) { if (live()) setError(cause.message || 'Unable to load activity'); }
    finally { if (live()) setLoading(false); }
  };
  useEffect(() => {
    if (!open || !documentId || !orgId || documentType === 'inventoryJournal') return;
    let live = true; setEntries([]); setCursor(null); load(null, () => live);
    const refresh = () => { if (window.document.visibilityState !== 'hidden') load(null, () => live); };
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    window.addEventListener('attachments:changed', refresh);
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('attachments:changed', refresh); };
  }, [open, documentId, documentType, orgId]);
  if (!open) return null;
  const label = documentType === 'item' ? 'Item' : documentType === 'invoice' ? 'Invoice' : documentType.replace(/([A-Z])/g, ' $1');
  const description = (entry) => {
    if (entry.metadata?.sample) return entry.message;
    if (entry.action === 'JOURNAL_CREATED') return 'Accounting journal entry created.';
    const verb = { CREATE: 'created', UPDATE: 'updated', DELETE: 'deleted', APPROVED: 'approved', REJECTED: 'rejected' }[entry.action];
    if (verb) return `${label} ${verb}.`;
    if (entry.action === 'STATUS') { const change = entry.metadata?.changes?.status; return change ? `${label} marked as ${String(change.to).toLowerCase()}.` : `${label} status updated.`; }
    return entry.message || entry.action.replaceAll('_', ' ').toLowerCase();
  };
  return <>{!embedded && <button className="settings-drawer-backdrop print:hidden" aria-label="Close activity log" onClick={onClose}/>}<aside role={embedded ? "region" : "dialog"} aria-modal={embedded ? undefined : true} aria-label="Activity log" className={embedded ? "ui-card print:hidden min-w-0 self-start flex flex-col" : "settings-side-drawer print:hidden flex flex-col"} style={embedded ? undefined : { width: 'min(460px, 100vw)' }}><header className="flex items-center justify-between border-b ui-border-c p-4"><div><h2 className="ui-t-sec">Activity log</h2><p className="ui-caption">{documentReference}</p></div>{!embedded && <button className="ui-icon-btn" aria-label="Close" onClick={onClose}><X size={18}/></button>}</header><div className="min-h-0 flex-1 overflow-y-auto p-4">{error && <p role="alert" className="text-sm text-[rgb(var(--neg))]">{error}</p>}{visibleEntries.map((entry) => <article key={entry.id} className="relative border-l ui-border-c pb-5 pl-6"><span className="absolute -left-3 grid h-6 w-6 place-items-center rounded-full bg-[rgb(var(--heading-bg))] text-xs ui-muted">{(entry.by?.name || 'U').slice(0,1).toUpperCase()}</span><div className="mb-2 flex flex-wrap items-baseline gap-1.5"><span className="text-xs font-semibold">{entry.by?.name || 'Unknown user'}</span><span className="text-[10px] ui-muted">· {formatDateIn(entry.at, currentCompany)} {!entry.metadata?.dateOnly && new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div><div className="rounded bg-[rgb(var(--app-bg))] px-3 py-2 text-xs">{description(entry)}{entry.metadata?.changes && <details className="mt-2"><summary className="cursor-pointer ui-muted">View changes</summary>{Object.entries(entry.metadata.changes).map(([field, change]) => <div key={field} className="mt-2 break-words"><strong>{field.replace(/([A-Z])/g, ' $1')}</strong><div className="ui-muted">Previous: {String(change.from ?? '—')}</div><div>New: {String(change.to ?? '—')}</div></div>)}</details>}</div></article>)}{!visibleEntries.length && !loading && !error && <p className="ui-muted text-sm">No recorded activity.</p>}{loading && <p role="status" className="ui-muted text-sm">Loading activity…</p>}{cursor && !loading && <button className="ui-btn ui-btn-secondary" onClick={() => load(cursor)}>Load more</button>}</div></aside></>;
}
