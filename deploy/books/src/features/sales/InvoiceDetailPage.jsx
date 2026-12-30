import React, { useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import InvoicePreview from './InvoicePreview';
import InvoiceJournal from './InvoiceJournal';
import DocumentActivityDrawer from '../../components/DocumentActivityDrawer';
import DocumentPrintView from '../../components/DocumentPrintView';
import Modal from '../../components/ui/Modal';
import { usePermissions } from '../../permissions/usePermissions';
import EntryAttachments from '../../components/EntryAttachments';
import { PermissionButton } from '../../permissions/ActionGuard';

import { formatDateIn } from '../../utils/dates';
import { formatMoney } from '../../utils/money';

export default function InvoiceDetailPage({ invoice, db, currentCompany, status, actions, backLabel = 'Back to invoices', previewRef, onBack, onEdit, onReceipt, onPrevious, onNext }) {
  const [tab, setTab] = useState('invoice');
  const [showSourceOrder, setShowSourceOrder] = useState(false);
  const { can } = usePermissions();
  const backendOrderId = String(invoice.sourceSalesOrderBackendId || '');
  const localOrderId = String(invoice.sourceSalesOrderId || '');
  const hasSourceOrder = Boolean(backendOrderId || localOrderId);
  const sourceOrder = can('SALES::Sales Orders::VIEW') && hasSourceOrder
    ? (db.salesOrders || []).find((order) => String(order.companyId) === String(currentCompany.id) &&
      (backendOrderId ? String(order.backendDocId) === backendOrderId : String(order.id) === localOrderId && (!invoice.refNo || order.number === invoice.refNo)))
    : null;
  const customer = (db.customers || []).find(row => String(row.id) === String(invoice.customerId));
  const receiptRecords = [...(db.receipts || []), ...(db.payments || []).filter(row => row.voucherType === 'receipt' || row.direction === 'IN')];
  const receipts = [...new Map(receiptRecords.map(row => [String(row.id), row])).values()].filter(row => String(row.companyId) === String(currentCompany.id))
    .flatMap(row => {
      const allocations = (row.allocations || []).filter(line => (!line.voucherType || line.voucherType === 'invoice') && String(line.voucherId ?? line.invoiceId) === String(invoice.id));
      return allocations.length ? [{ ...row, appliedAmount: allocations.reduce((sum, line) => sum + Number(line.amount || 0), 0) }] : [];
    });
  const canReceive = !['Paid', 'Draft', 'Cancelled'].includes(status);
  return <section className="space-y-3 min-w-0" aria-label="Invoice details">
    <header className="ui-card px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" className="ui-icon-btn shrink-0" aria-label={backLabel} onClick={onBack}><ArrowLeft size={18}/></button>
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="ui-t-page break-words">{invoice.number || 'Invoice'}</h1>
          {status === 'Draft' && <span className="rounded-md bg-[rgb(var(--warn-soft))] px-2 py-0.5 text-xs font-semibold">Draft</span>}
          <button type="button" className="ui-icon-btn" aria-label="Previous invoice" title="Previous invoice" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft size={16}/></button>        <button type="button" className="ui-icon-btn" aria-label="Next invoice" title="Next invoice" disabled={!onNext} onClick={onNext}><ChevronRight size={16}/></button></div>

        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">


        {onEdit && <PermissionButton permission="SALES::Sales Invoices::EDIT" type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onEdit}>Edit</PermissionButton>}
        {onReceipt && canReceive && <PermissionButton permission="SALES::Receipts::CREATE" type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={onReceipt}>Record receipt</PermissionButton>}
        {actions}
      </div>
    </header>
    {hasSourceOrder ? (
      <div className="ui-card px-4 py-2 text-sm">
        {sourceOrder ? <button type="button" className="ui-link" onClick={() => setShowSourceOrder(true)}>Open sales order {sourceOrder.number}</button> : (
          <span>Sales order {invoice.refNo || 'reference'} is unavailable in this scope.</span>
        )}
      </div>
    ) : null}
    {showSourceOrder && sourceOrder ? (
      <Modal title={`Sales order ${sourceOrder.number}`} onClose={() => setShowSourceOrder(false)}>
        <DocumentPrintView db={db} currentCompany={currentCompany} docTitle="SALES ORDER" doc={sourceOrder} party={customer} partyLabel="Customer" />
      </Modal>
    ) : null}
    <div className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-3">
        <nav className="ui-card flex flex-wrap gap-1 p-1" aria-label="Invoice sections">
          {['invoice', 'journal', 'payments', 'attachments', 'activity'].map(key => <button type="button" key={key} aria-current={tab === key ? 'page' : undefined} className={`ui-btn ui-btn-sm ${tab === key ? 'ui-btn-primary' : 'ui-btn-ghost'}`} onClick={() => setTab(key)}>{({ invoice: 'Invoice', payments: 'Receipts', attachments: 'Attachments', journal: 'Journal entry', activity: 'Activity log' })[key]}</button>)}
        </nav>
        <div className="ui-card min-w-0 overflow-x-auto p-3 sm:p-5" data-invoice-detail>
          <div ref={previewRef} hidden={tab !== 'invoice'}><InvoicePreview db={db} currentCompany={currentCompany} invoice={invoice}/></div>
          {tab === 'activity' && <DocumentActivityDrawer embedded open documentId={invoice.backendInvoiceId || invoice.id} documentType="invoice" documentReference={invoice.number} currentCompany={currentCompany}/>}
          {tab === 'attachments' && <EntryAttachments entityType="invoice" entityId={invoice.id} branchId={invoice.branchId || localStorage.getItem('activeBranchId')}/>}
          {tab === 'journal' && <InvoiceJournal invoice={invoice} number={invoice.number} date={invoice.date} customer={customer} company={currentCompany} accounts={db.chartOfAccounts || []} centres={db.accountingDimensions || []}/>}
          {tab === 'payments' && <section aria-label="Invoice receipts"><h2 className="ui-t-sec mb-3">Receipts</h2>{receipts.length ? <table className="ui-table w-full"><thead><tr><th>Receipt no.</th><th>Date</th><th className="ui-num">Applied amount</th></tr></thead><tbody>{receipts.map(row => <tr key={row.id}><td>{row.number || row.receiptNo || '—'}</td><td>{formatDateIn(row.date, currentCompany)}</td><td className="ui-num">{formatMoney(row.appliedAmount, currentCompany)}</td></tr>)}</tbody></table> : <p className="ui-muted text-sm">No linked receipts recorded.</p>}</section>}
        </div>
      </div>
      {tab !== 'activity' && <div className="hidden 2xl:block min-w-0"><DocumentActivityDrawer embedded open documentId={invoice.backendInvoiceId || invoice.id} documentType="invoice" documentReference={invoice.number} currentCompany={currentCompany}/></div>}
    </div>
  </section>;
}
