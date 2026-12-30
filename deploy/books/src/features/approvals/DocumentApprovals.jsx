import React, { useEffect, useRef, useState } from 'react';
import { decideApproval, getApprovals, getApprovalHistory, retryApprovalPosting } from '../../api/governance';
import { useFeatures } from '../../permissions/useFeatures';
import { PageHeader, Spinner } from '../../components/ui/Primitives';
import { ListSearch } from '../../components/list/ListPageParts';
import DocumentPrintView from '../../components/DocumentPrintView';
import TransactionDetailPage from '../../components/TransactionDetailPage';
import InvoiceDetailPage from '../sales/InvoiceDetailPage';
import JournalEntryDetail from '../accounting/JournalEntryDetail';
import { mapPayment } from '../../utils/mapPayment';
import { formatMoney } from '../../utils/money';
import { formatDateIn, formatDateTimeIn } from '../../utils/dates';

const PENDING = 'Pending for approval';
const HISTORY = 'Approval history';
export const isApprovalFilter = value => value === PENDING || value === HISTORY;

// Held documents are read from the approval API, never the local posted register.
// Retire a local-only draft only after the server confirms it is held.
export function submittedForApproval(saved, setDb, collection, draft) {
  if (saved?.status !== 'Pending Approval') return false;
  if (draft?.status === 'Draft' && collection) {
    setDb(prev => ({ ...prev, [collection]: prev[collection].filter(row =>
      row.id !== draft.id || row.companyId !== draft.companyId || row.status !== 'Draft') }));
  }
  return true;
}

export function ApprovalOptions() {
  const { isEnabled } = useFeatures();
  if (!isEnabled('approvals')) return null;
  return <><option value={PENDING}>{PENDING}</option><option value={HISTORY}>{HISTORY}</option></>;
}

const transactionTypes = {
  BILL: 'bill', EXPENSE: 'expense', CREDIT_NOTE: 'creditNote', DEBIT_NOTE: 'debitNote',
  PAYMENT: 'payment', RECEIPT: 'receipt',
};

function ReviewDocument({ request, db, currentCompany, onBack, actions }) {
  const { docType, docId, document } = request;
  const doc = { ...document, id: docId, companyId: currentCompany.id, branchId: request.branchId };
  const common = { db, currentCompany, onBack, backLabel: 'Back to list' };
  if (docType === 'INVOICE') {
    return <InvoiceDetailPage {...common} invoice={{ ...doc, backendInvoiceId: docId }} status={doc.status} actions={actions} />;
  }
  if (docType === 'JOURNAL') {
    return <JournalEntryDetail entry={doc} db={db} company={currentCompany} onBack={onBack} approvalActions={actions} />;
  }
  if (docType === 'QUOTE') {
    return <div className="space-y-3">
      <PageHeader title={doc.number || 'Quotation'} actions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={onBack}>Back</button>{actions}</>} />
      <DocumentPrintView db={db} currentCompany={currentCompany} docTitle="QUOTATION" doc={doc}
        party={(db.customers || []).find(row => String(row.id) === String(doc.partyId || doc.customerId))}
        partyLabel="Quotation For" metaRows={[{ label: 'Valid until', value: doc.validUntil || doc.dueDate }]} />
    </div>;
  }
  const transaction = ['PAYMENT', 'RECEIPT'].includes(docType)
    ? { ...doc, ...mapPayment(doc, currentCompany.id) }
    : { ...doc, backendDocId: docId, [docType === 'CREDIT_NOTE' ? 'customerId' : 'vendorId']: doc.partyId,
        [docType === 'CREDIT_NOTE' ? 'customerName' : 'vendorName']: doc.partyName };
  return <TransactionDetailPage {...common} documentType={transactionTypes[docType]} document={transaction} approvalActions={actions} />;
}

function Review({ request, busy, onBack, onDecision, error, ...props }) {
  const [comment, setComment] = useState('');
  const [events, setEvents] = useState([]);
  const pending = request.status === 'PENDING';
  const retry = request.actionable && request.status === 'APPROVED' && request.document.status === 'Pending Approval' && !request.hasLaterLevel;
  useEffect(() => {
    let live = true;
    getApprovalHistory(request.id).then(result => {
      if (live) setEvents(result?.events || []);
    }).catch(() => { if (live) setEvents(null); });
    return () => { live = false; };
  }, [request.id]);

  const actions = <>
    <span className="ui-pill ui-pill-neutral">{pending ? PENDING : request.status}</span>
    {!request.actionable && pending && <span className="ui-muted text-sm">Awaiting the assigned approver</span>}
    {request.actionable && pending && <>
      <input className="ui-input ui-ctl-compact w-48" value={comment} maxLength={300}
        aria-label="Approval remarks" placeholder={request.requireApprovalRemarks ? 'Remarks required' : 'Remarks'} onChange={e => setComment(e.target.value)} disabled={busy} />
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy || !comment.trim()}
        title="Enter remarks to reject" onClick={() => onDecision('reject', comment.trim())}>Reject</button>
      <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy || (request.requireApprovalRemarks && !comment.trim())}
        onClick={() => onDecision('approve', comment.trim())}>Approve</button>
    </>}
    {retry && <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy}
      onClick={() => onDecision('retry')}>Retry posting</button>}
  </>;
  return <div className="space-y-2">
    {error && <div role="alert" className="ui-card p-2 text-sm">{error}</div>}
    <ReviewDocument {...props} request={request} actions={actions} onBack={busy ? undefined : onBack} />
    <details className="ui-card p-3 text-sm">
      <summary className="cursor-pointer">Requested by {request.requestedByName} · {request.rule?.name} · Level {request.sequence || 1}</summary>
      {request.comment && <p>{request.comment}</p>}
      {events === null ? <p>Could not load approval history.</p> : events.map((event, i) =>
        <p key={event.id || i}>{formatDateTimeIn(event.createdAt, props.currentCompany)} · {event.action} {event.message}</p>)}
    </details>
  </div>;
}

const party = doc => doc?.customerName || doc?.vendorName || doc?.partyName || doc?.lines?.[0]?.accountName || '—';

// Pending documents stay separate from posted collections and their totals.
export default function DocumentApprovals(props) {
  const branch = localStorage.getItem('activeBranchId') || localStorage.getItem('branchId');
  const scope = [props.currentCompany.id, localStorage.getItem('activeOrgId'), branch, props.type, props.status];
  return <ApprovalList key={JSON.stringify(scope)} {...props} />;
}

function ApprovalList({ type, title, status, picker, db, currentCompany }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [revision, setRevision] = useState(0);
  const history = status === HISTORY;
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    setRows([]);
    setSelected(null);
    const filter = history ? 'ALL' : 'PENDING';
    Promise.all(['mine', 'requested'].map(async scope => getApprovals(filter, scope, type)))
      .then(([mine, requested]) => {
        if (!live) return;
        const unique = new Map();
        for (const [result, actionable] of [[requested, false], [mine, true]]) {
          for (const row of result.requests || []) {
            if (row.docType !== type || (row.status === 'PENDING') === history) continue;
            unique.set(row.id, { ...row, actionable: row.canReview ?? actionable });
          }
        }
        setRows([...unique.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
      })
      .catch(e => { if (live) setError(e.message || 'Could not load approvals.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [history, type, revision]);

  const decide = async (action, comment) => {
    if (submitting.current || !selected?.actionable) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = action === 'retry' ? await retryApprovalPosting(selected.id)
        : await decideApproval(selected.id, action === 'approve', comment);
      setNotice(action === 'reject' ? 'Rejected' : result.nextLevel ? 'Approved and sent to the next level'
        : result.posted ? 'Approved and posted' : 'Approved');
      setSelected(null);
      setRevision(n => n + 1);
      window.dispatchEvent(new Event('books:approval-changed'));
    } catch (e) {
      setError(e.message || 'Could not save this decision.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  if (selected) return <Review request={selected} db={db} currentCompany={currentCompany} busy={busy} error={error}
    onBack={() => { setSelected(null); setError(''); setRevision(n => n + 1); }} onDecision={decide} />;

  const visible = rows.filter(row => [row.document?.number, party(row.document), row.requestedByName, row.document?.refNo, row.rule?.name]
    .some(value => String(value || '').toLowerCase().includes(query.trim().toLowerCase())));
  return <div className="sales-list-page invoice-list-page space-y-3">
    <PageHeader title={title} actions={<>{picker}
      <ListSearch value={query} onChange={setQuery} placeholder="Search documents..." label="Search approvals" />
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={() => setRevision(n => n + 1)}>Refresh</button>
    </>} />
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {loading ? <Spinner /> : error ? <p role="alert">{error}</p> :
      <div className="ui-card overflow-x-auto">
        <table className="ui-table ui-table-sticky w-full">
          <thead><tr><th>Document no.</th><th>{type === 'JOURNAL' ? 'Ledger' : 'Party'}</th><th>Date</th>
            <th className="text-right">Amount</th><th>Requested by</th><th>Status</th></tr></thead>
          <tbody className="ui-rows">{visible.map(row => {
            const doc = row.document;
            const open = () => { if (doc) { setSelected(row); setNotice(''); } };
            return <tr key={row.id} className={doc ? 'cursor-pointer' : ''} onClick={open}>
              <td><button type="button" disabled={!doc} onClick={e => { e.stopPropagation(); open(); }}>
                {doc ? doc.number || title : 'Document unavailable'}</button></td>
              <td>{party(doc)}</td><td>{formatDateIn(doc?.date, currentCompany) || '—'}</td>
              <td className="text-right">{formatMoney(row.amount, currentCompany)}</td><td>{row.requestedByName}</td>
              <td><span className="ui-pill ui-pill-neutral">{history ? row.status : PENDING}</span></td>
            </tr>;
          })}</tbody>
        </table>
        {!visible.length && <p className="ui-muted p-4 text-center text-sm">{query ? 'No matching documents.' : history ? 'No approval history.' : 'No documents pending for approval.'}</p>}
      </div>}
  </div>;
}
