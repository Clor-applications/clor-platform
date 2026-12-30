import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Clock3, Inbox, Search, X } from 'lucide-react';
import { decideApproval, getApprovalHistory, getApprovals, retryApprovalPosting } from '../../api/governance';
import { EmptyState, PageHeader, Spinner } from '../../components/ui/Primitives';
import { formatMoney } from '../../utils/money';
import { formatDateIn, formatDateTimeIn, localDateIso } from '../../utils/dates';

const VIEWS = {
  approvals: { title: 'My Approvals', scope: 'mine', status: 'PENDING' },
  approvalsOverview: { title: 'Approval Overview', scope: 'all', status: 'ALL' },
  approvalsMine: { title: 'My Approvals', scope: 'mine', status: 'PENDING' },
  approvalsRequests: { title: 'My Requests', scope: 'requested', status: 'PENDING' },
  approvalsAll: { title: 'All Approvals', scope: 'all', status: 'ALL' },
  approvalsHistory: { title: 'Approval History', scope: 'all', status: 'ALL' },
};
const statusTone = (s) => s === 'APPROVED' ? 'ui-pill-pos' : s === 'REJECTED' ? 'ui-pill-neg' : 'ui-pill-neutral';
const partyOrLedgerName = (request) => request.docType === 'JOURNAL'
  ? request.document?.lines?.[0]?.accountName || request.document?.lines?.[0]?.name || '—'
  : request.document?.customerName || request.document?.vendorName || request.document?.partyName || '—';

export const ApprovalsInbox = ({ currentCompany, view = 'approvals' }) => {
  const [baseView, documentType = 'ALL'] = view.startsWith('approvalsRequests_')
    ? ['approvalsRequests', view.slice('approvalsRequests_'.length)]
    : view.startsWith('approvalsMine_')
      ? ['approvalsMine', view.slice('approvalsMine_'.length)]
      : [view, 'ALL'];
  const config = VIEWS[baseView] || VIEWS.approvals;
  const [status, setStatus] = useState(config.status);
  const [requests, setRequests] = useState([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [events, setEvents] = useState([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await getApprovals(status, config.scope);
      setRequests(response?.requests || []);
    } catch (e) { setError(String(e?.message || e)); }
    finally { setLoading(false); }
  }, [status, config.scope]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setStatus(config.status); setSelected(null); }, [view]);

  const visible = useMemo(() => requests.filter((r) => {
    if (documentType !== 'ALL' && r.docType !== documentType) return false;
    if (view === 'approvalsHistory' && r.status === 'PENDING') return false;
    const needle = query.trim().toLowerCase();
    return !needle || [r.docType, r.docId, r.document?.number, partyOrLedgerName(r), r.requestedByName, r.status, r.comment]
      .some((value) => String(value || '').toLowerCase().includes(needle));
  }), [requests, query, view]);
  const counts = {
    pending: requests.filter((r) => r.status === 'PENDING').length,
    approved: requests.filter((r) => r.status === 'APPROVED').length,
    rejected: requests.filter((r) => r.status === 'REJECTED').length,
  };
  const open = async (request) => {
    setSelected(request); setComment(''); setEvents([]);
    try { setEvents((await getApprovalHistory(request.id))?.events || []); }
    catch (e) { setError(String(e?.message || e)); }
  };
  const decide = async (approve) => {
    if (!selected || (!approve && !comment.trim())) return;
    setBusy(true); setError('');
    try {
      const result = await decideApproval(selected.id, approve, comment.trim());
      setNotice(approve ? (result?.posted ? 'Approved and posted' : 'Approved') : 'Rejected');
      setSelected(null); await load();
    } catch (e) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };
  const retryPosting = async () => {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      await retryApprovalPosting(selected.id);
      setNotice('Approved document posted');
      setSelected(null); await load();
    } catch (e) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };

  const document = selected?.document;
  const documentLines = document?.lines || (() => { try { return JSON.parse(document?.itemsJson || '[]'); } catch { return []; } })();
  if (selected) return <div className="space-y-3">
    <PageHeader entity="report" title={`${selected.docType === 'JOURNAL' ? 'Journal Entry' : selected.docType.replaceAll('_', ' ')} ${document?.number || selected.docId}`} actions={<>
      <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setSelected(null)}>Back</button>
      <span className={`ui-pill ${statusTone(selected.status)}`}>{selected.status === 'REJECTED' ? 'CANCELLED' : selected.status}</span>
        {selected.status === 'PENDING' && config.scope === 'mine' && <>
          <button className="ui-btn ui-btn-secondary" disabled={busy || !comment.trim()} onClick={() => decide(false)}><X size={15}/> Reject</button>
          <button className="ui-btn ui-btn-primary" disabled={busy} onClick={() => decide(true)}><Check size={15}/> Approve</button>
        </>}</>} />
    {error && <div className="ui-card p-3 text-[rgb(var(--neg))]" role="alert">{error}</div>}
    <div className="ui-card p-5 space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
        <div><div className="ui-muted">Document No.</div><strong>{document?.number || selected.docId}</strong></div>
        <div><div className="ui-muted">Date</div><strong>{formatDateIn(document?.date, currentCompany) || '—'}</strong></div>
        {selected.docType === 'JOURNAL' && <>
          <div><div className="ui-muted">Ref No.</div><strong>{document?.refNo || '—'}</strong></div>
          <div><div className="ui-muted">Ref Date</div><strong>{formatDateIn(document?.refDate, currentCompany) || '—'}</strong></div>
        </>}
        <div><div className="ui-muted">Amount</div><strong>{formatMoney(selected.amount, currentCompany)}</strong></div>
        <div><div className="ui-muted">Party</div><strong>{document?.customerName || document?.partyName || '—'}</strong></div>
      </div>
      {document?.narration && <div className="text-sm"><span className="ui-muted">Narration: </span>{document.narration}</div>}
      {document?.description && <div className="text-sm"><span className="ui-muted">Description: </span>{document.description}</div>}
      {documentLines.length > 0 && <table className="w-full table-fixed text-sm"><thead><tr className="text-left ui-page-heading"><th className="p-2 w-10">#</th><th className="p-2 w-1/3">Ledger / Item</th><th className="p-2">Description</th><th className="p-2 w-28 text-right">Debit / Qty</th><th className="p-2 w-28 text-right">Credit / Amount</th></tr></thead><tbody>{documentLines.map((line, index) => <tr key={line.id || index} className="border-b ui-border-c"><td className="p-2">{index + 1}</td><td className="p-2 break-words">{line.accountName || line.itemName || line.name || line.itemId || '—'}</td><td className="p-2 break-words">{line.description || '—'}</td><td className="p-2 text-right">{selected.docType === 'JOURNAL' ? formatMoney(line.debit, currentCompany) : line.quantity ?? '—'}</td><td className="p-2 text-right">{selected.docType === 'JOURNAL' ? formatMoney(line.credit, currentCompany) : formatMoney(line.amount ?? line.total ?? 0, currentCompany)}</td></tr>)}</tbody></table>}
      {!document && <div className="ui-muted text-sm">The original entry could not be loaded.</div>}
      {selected.status === 'PENDING' && config.scope === 'mine' && <div><label className="ui-label" htmlFor="approval-comment">Decision note (required to reject)</label><textarea id="approval-comment" className="ui-input min-h-20" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} /></div>}
      {selected.status === 'APPROVED' && document?.status === 'Pending Approval' && config.scope === 'mine' && <button className="ui-btn ui-btn-primary" disabled={busy} onClick={retryPosting}>Retry posting</button>}
      {events.length > 0 && <div className="text-sm"><h2 className="font-semibold mb-2">Activity</h2>{events.map((event, index) => <div key={index} className="py-1">{event.action} · {formatDateTimeIn(event.createdAt, currentCompany)}</div>)}</div>}
    </div>
  </div>;

  return <div className="space-y-3">
    <PageHeader entity="report" title={config.title} />
    {error && <div className="ui-card p-3 text-sm text-[rgb(var(--neg))]" role="alert">{error}</div>}
    {notice && <div className="ui-pill ui-pill-pos" role="status">{notice}</div>}
    {view === 'approvalsOverview' && <div className="grid grid-cols-3 gap-2">
      {[['Pending', counts.pending], ['Approved', counts.approved], ['Rejected', counts.rejected]].map(([label, count]) =>
        <div className="ui-card p-3" key={label}><div className="ui-muted text-xs">{label}</div><div className="ui-title text-xl">{count}</div></div>)}
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1 max-w-sm"><Search size={15} className="absolute left-3 top-2.5 ui-muted" />
        <input className="ui-input !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search approvals" aria-label="Search approvals" /></div>
      {view !== 'approvalsHistory' && <select className="ui-select !w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Approval status">
        <option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Cancelled</option>
      </select>}
    </div>
    <div className="ui-card overflow-hidden">
      <table className="ui-table approvals-list-table w-full table-fixed text-sm" data-no-column-resize><colgroup>
        <col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '18%' }} /><col style={{ width: '12%' }} /><col style={{ width: '15%' }} /><col style={{ width: '15%' }} /><col style={{ width: '12%' }} />
      </colgroup><thead className="text-left"><tr>
        <th className="px-2 py-2">Document no.</th><th className="px-2 py-2">Transaction type</th><th className="px-2 py-2">Party / Ledger</th><th className="px-2 py-2 text-right">Amount</th>
        <th className="px-2 py-2">Requested by</th><th className="px-2 py-2">Submitted on</th><th className="px-2 py-2">Status</th>
      </tr></thead><tbody>
        {visible.map((r) => <tr key={r.id} className="cursor-pointer hover:bg-black/5" onClick={() => open(r)}>
          <td className="px-2 py-2 truncate" title={r.document?.number || r.docId}><strong>{r.document?.number || r.docId}</strong></td>
          <td className="px-2 py-2 break-words">{r.docType === 'JOURNAL' ? 'Journal' : r.docType.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())}</td>
          <td className="px-2 py-2 truncate" title={partyOrLedgerName(r)}>{partyOrLedgerName(r)}</td>
          <td className="px-2 py-2 text-right whitespace-nowrap">{formatMoney(r.amount, currentCompany)}</td>
          <td className="px-2 py-2 truncate" title={r.requestedByName || ''}>{r.requestedByName || '—'}</td>
          <td className="px-2 py-2 whitespace-nowrap">{formatDateIn(localDateIso(r.createdAt), currentCompany)}</td>
          <td className="px-2 py-2"><span className={`ui-pill ${statusTone(r.status)}`}>{r.status === 'REJECTED' ? 'CANCELLED' : r.status}</span></td>
        </tr>)}
      </tbody></table>
      {!loading && !visible.length && <EmptyState icon={Inbox} title="No approvals found" description="Requests matching this view will appear here." />}
      {loading && <div className="flex justify-center p-6"><Spinner /></div>}
    </div>
    {false && selected && <div className="fixed inset-0 z-[80] bg-black/35 flex justify-end" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
      <aside className="bg-white h-full w-full max-w-lg shadow-xl flex flex-col" aria-label="Approval details">
        <div className="ui-drawer-header flex items-center justify-between border-b"><div><div className="ui-title text-lg">{selected.docType} approval</div><div className="ui-muted text-xs">{selected.document?.number || selected.docId}</div></div>
          <button className="ui-btn ui-btn-ghost" onClick={() => setSelected(null)} aria-label="Close"><X size={18}/></button></div>
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
          <div className="grid grid-cols-2 gap-3"><div><div className="ui-muted text-xs">Amount</div><strong>{formatMoney(selected.amount, currentCompany)}</strong></div>
            <div><div className="ui-muted text-xs">Status</div><span className={`ui-pill ${statusTone(selected.status)}`}>{selected.status}</span></div>
            <div><div className="ui-muted text-xs">Workflow</div>{selected.rule?.name || '—'}</div>
            <div><div className="ui-muted text-xs">Submitted</div>{formatDateTimeIn(selected.createdAt, currentCompany)}</div>
            {selected.document && <><div><div className="ui-muted text-xs">Party</div>{selected.document.customerName || selected.document.partyName || '—'}</div>
              <div><div className="ui-muted text-xs">Accounting status</div>{selected.document.status}</div>
              <div><div className="ui-muted text-xs">Transaction date</div>{formatDateIn(selected.document.date, currentCompany)}</div></>}</div>
          {selected.comment && <div className="ui-card p-3"><strong>Decision note</strong><p className="mt-1">{selected.comment}</p></div>}
          {selected.status === 'APPROVED' && selected.document?.status === 'Pending Approval' && config.scope === 'mine' &&
            !requests.some((r) => r.docType === selected.docType && r.docId === selected.docId && r.sequence > selected.sequence) &&
            <button className="ui-btn ui-btn-primary" disabled={busy} onClick={retryPosting}>Retry posting</button>}
          <div><div className="ui-title text-sm mb-2">Activity</div><div className="space-y-3">
            {events.map((event, i) => <div className="flex gap-2" key={`${event.action}-${i}`}><Clock3 size={15} className="mt-0.5 ui-muted" />
              <div><strong>{event.action}</strong><div className="ui-muted text-xs">{formatDateTimeIn(event.createdAt, currentCompany)}</div>{event.message && <div>{event.message}</div>}</div></div>)}
          </div></div>
          {selected.status === 'PENDING' && config.scope === 'mine' && <div>
            <label className="ui-label" htmlFor="approval-comment">Decision note <span className="ui-muted">(required to reject)</span></label>
            <textarea id="approval-comment" className="ui-input min-h-20" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>}
        </div>
        {selected.status === 'PENDING' && config.scope === 'mine' && <div className="border-t p-4 flex gap-2 justify-end">
          <button className="ui-btn ui-btn-secondary" disabled={busy || !comment.trim()} onClick={() => decide(false)}><X size={15}/> Reject</button>
          <button className="ui-btn ui-btn-primary" disabled={busy} onClick={() => decide(true)}>{busy ? <Spinner/> : <Check size={15}/>} Approve</button>
        </div>}
      </aside>
    </div>}
  </div>;
};

export default ApprovalsInbox;
