import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '@platform/http';
import { formatDateIn } from '@ui/utils/dates';

const types = { journal: 'JOURNAL', creditNote: 'CREDIT_NOTE', debitNote: 'DEBIT_NOTE', salesOrder: 'SALES_ORDER', purchaseOrder: 'PURCHASE_ORDER', deliveryChallan: 'DELIVERY_CHALLAN', branchTransfer: 'STOCK_TRANSFER', warehouseTransfer: 'STOCK_TRANSFER' };

export default function DocumentActivityDrawer(props) {
  if (!props.open) return null;
  const orgId = localStorage.getItem('activeOrgId');
  // A late page of history belongs to the document that requested it.
  const key = JSON.stringify([orgId, props.documentType, props.documentId]);
  return <DocumentHistory key={key} {...props} orgId={orgId} />;
}

function DocumentHistory({ orgId, documentId, documentType, documentReference, onClose, currentCompany }) {
  const [entries, setEntries] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (next, live = () => true) => {
    if (!orgId || !documentId) return;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ entity: types[documentType] || documentType.toUpperCase(), entityId: String(documentId), app: 'accounting', documentOnly: 'true', limit: '30' });
      if (next) query.set('cursor', next);
      const result = await apiFetch(`/orgs/${encodeURIComponent(orgId)}/audit?${query}`);
      if (!live()) return;
      const page = result.entries.map((entry) => ({
        ...entry, metadata: { ...entry.metadata, changes: entry.changes || entry.metadata?.changes },
      }));
      setEntries((previous) => next ? [...previous, ...page] : page);
      setCursor(result.nextCursor);
    } catch (cause) {
      if (live()) setError(cause.message || 'Unable to load activity');
    } finally {
      if (live()) setLoading(false);
    }
  }, [documentId, documentType, orgId]);

  useEffect(() => {
    let live = true;
    load(null, () => live);
    return () => { live = false; };
  }, [load]);

  const label = documentType === 'invoice' ? 'Invoice' : documentType.replace(/([A-Z])/g, ' $1');
  const description = (entry) => {
    if (entry.action === 'JOURNAL_CREATED') return 'Accounting journal entry created.';
    const verb = { CREATE: 'created', UPDATE: 'updated', DELETE: 'deleted', APPROVED: 'approved', REJECTED: 'rejected' }[entry.action];
    if (verb) return `${label} ${verb}.`;
    if (entry.action === 'STATUS') { const change = entry.metadata?.changes?.status; return change ? `${label} marked as ${String(change.to).toLowerCase()}.` : `${label} status updated.`; }
    return entry.message || entry.action.replaceAll('_', ' ').toLowerCase();
  };
  return <><button className="settings-drawer-backdrop print:hidden" aria-label="Close activity log" onClick={onClose}/><aside role="dialog" aria-modal="true" aria-label="Activity log" className="settings-side-drawer print:hidden flex flex-col" style={{ width: 'min(460px, 100vw)' }}><header className="flex items-center justify-between border-b ui-border-c p-4"><div><h2 className="ui-t-sec">Activity log</h2><p className="ui-caption">{documentReference}</p></div><button className="ui-icon-btn" aria-label="Close" onClick={onClose}><X size={18}/></button></header><div className="min-h-0 flex-1 overflow-y-auto p-4">{error && <p role="alert" className="text-sm text-[rgb(var(--neg))]">{error}</p>}{entries.map((entry) => <article key={entry.id} className="relative border-l ui-border-c pb-5 pl-6"><span className="absolute -left-3 grid h-6 w-6 place-items-center rounded-full bg-[rgb(var(--heading-bg))] text-xs ui-muted">{(entry.by?.name || 'U').slice(0,1).toUpperCase()}</span><div className="mb-2 flex flex-wrap items-baseline gap-1.5"><span className="text-xs">{entry.by?.name || 'Unknown user'}</span><span className="text-[10px] ui-muted">· {formatDateIn(entry.at, currentCompany)} {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div><div className="rounded bg-[rgb(var(--app-bg))] px-3 py-2 text-xs">{description(entry)}{entry.metadata?.changes && <details className="mt-2"><summary className="cursor-pointer ui-muted">View changes</summary>{Object.entries(entry.metadata.changes).map(([field, change]) => <div key={field} className="mt-2 break-words"><strong>{field.replace(/([A-Z])/g, ' $1')}</strong><div className="ui-muted">Previous: {String(change.from ?? '—')}</div><div>New: {String(change.to ?? '—')}</div></div>)}</details>}</div></article>)}{!entries.length && !loading && !error && <p className="ui-muted text-sm">No recorded activity.</p>}{loading && <p role="status" className="ui-muted text-sm">Loading activity…</p>}{cursor && !loading && <button className="ui-btn ui-btn-secondary" onClick={() => load(cursor)}>Load more</button>}</div></aside></>;
}
