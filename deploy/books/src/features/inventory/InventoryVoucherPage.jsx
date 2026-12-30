import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import EntryAttachments from '../../components/EntryAttachments';
import DocumentActivityDrawer from '../../components/DocumentActivityDrawer';

export default function InventoryVoucherPage({ title, label, document, entityType, attachmentEntityType = entityType, backendId, branchId, company, onBack, actions, children }) {
  const [section, setSection] = useState('document');
  return <section className="min-w-0 space-y-3" aria-label={`${label} details`}>
    <header className="ui-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" className="ui-icon-btn shrink-0" aria-label="Back to list" onClick={onBack}><ArrowLeft size={18} aria-hidden="true"/></button>
        <h1 className="ui-t-page break-words">{title}</h1>
      </div>
      {actions}
    </header>
    <nav className="ui-card flex flex-wrap gap-1 p-1" aria-label="Document sections">
      {Object.entries({ document: label, attachments: 'Attachments', activity: 'Activity log' }).map(([key, text]) =>
        <button key={key} type="button" aria-current={section === key ? 'page' : undefined} className={`ui-btn ui-btn-sm ${section === key ? 'ui-btn-primary' : 'ui-btn-ghost'}`} onClick={() => setSection(key)}>{text}</button>
      )}
    </nav>
    <div className="ui-card min-w-0 p-3 sm:p-5">
      <div hidden={section !== 'document'}>{children}</div>
      {section === 'attachments' && <EntryAttachments entityType={attachmentEntityType} entityId={document.id} branchId={branchId}/>}
      {section === 'activity' && <DocumentActivityDrawer embedded open documentId={backendId || document.id} documentType={entityType} documentReference={document.number} currentCompany={company}/>}
    </div>
  </section>;
}
