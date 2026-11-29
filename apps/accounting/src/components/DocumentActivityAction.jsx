import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { History } from 'lucide-react';
import DocumentActivityDrawer from './DocumentActivityDrawer';

export default function DocumentActivityAction({ document, documentType, currentCompany }) {
  const [open, setOpen] = useState(false);
  if (!document?.id) return null;
  const backendKey = { invoice: 'backendInvoiceId', bill: 'backendBillId', expense: 'backendExpenseId', journal: 'backendJournalEntryId', payment: 'backendPaymentId', receipt: 'backendPaymentId' }[documentType];
  const documentId = document[backendKey] || document.backendDocId || document.backendEntryId || document.id;
  return <><button type="button" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken flex items-center gap-2" onClick={(event) => { event.stopPropagation(); setOpen(true); }}><History size={15}/> Activity log</button>{open && createPortal(<div onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}><DocumentActivityDrawer documentId={documentId} documentType={documentType} documentReference={document.number || document.entryNo || document.reference || ''} currentCompany={currentCompany} open onClose={() => setOpen(false)}/></div>, window.document.body)}</>;
}
