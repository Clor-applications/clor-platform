import { isDraftDocument, documentTitle } from '../utils/draftDocument';
import { PermissionButton } from '../permissions/ActionGuard';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { getJournalEntries } from '../api/ledger';
import { hasApiSession } from '../api/purchaseDocs';
import BillPreview from '../features/purchase/BillPreview';
import ExpenseVoucher from '../features/expenses/ExpenseVoucher';
import ReceiptVoucher from '../features/payments/ReceiptVoucher';
import InvoiceJournal, { documentJournalRows } from '../features/sales/InvoiceJournal';
import DocumentPrintView from './DocumentPrintView';
import DocumentActivityDrawer from './DocumentActivityDrawer';
import EntryAttachments from './EntryAttachments';
import { formatDateIn } from '../utils/dates';
import { formatMoney } from '../utils/money';
import { getDocSettings } from '../utils/docSettings';
import { getInvoicePrintSettings } from '../utils/invoicePrintSettings';
import { printElement } from '../utils/printElement';
import { exportListXlsx } from '../utils/listXlsx';

const TemplateDesigner = lazy(() => import('../features/settings/InvoiceTemplateDesigner'));
const config = {
 bill: ['Purchase bill', 'Payments', 'bill'], expense: ['Expense', 'Payments', 'expense'],
 creditNote: ['Sales return', 'Settlements', 'creditNote'], debitNote: ['Purchase return', 'Settlements', 'debitNote'],
 receipt: ['Receipt', 'Allocations', 'receipt'], payment: ['Payment', 'Allocations', 'payment'],
};
const list = value => Array.isArray(value) ? value : [];
const cents = value => Math.round(Number(value || 0) * 100);

function PostedDocumentJournal({ docId, type, partyName, parties, billDescription, ...props }) {
 const [result, setResult] = useState(null);
 useEffect(() => {
   let active = true;
   getJournalEntries(200, type.toUpperCase(), { docId, allBranches: true }).then(({ entries }) => {
     const entry = entries.find(row => row.status === 'POSTED' && !row.reversedById &&
       !row.lines.every(line => String(line.description || '').startsWith('Reversal:')));
     if (active) setResult({ entry });
   }).catch(() => { if (active) setResult({ error: true }); });
   return () => { active = false; };
 }, [docId, type]);
 if (!result) return <p role="status">Loading posted journal…</p>;
 if (result.error) return <p role="alert">Could not load the posted journal.</p>;
 const rows = (result.entry?.lines || []).map(line => {
   const account = line.ledgerAccount;
   const party = line.partyId && parties.find(row => [row.id, row.backendPartyId].some(id => String(id) === String(line.partyId)));
   const name = party?.displayName || party?.name || partyName;
   return { ledger: (['AR', 'AP'].includes(account?.controlKind) && name) || account?.name,
     description: type === 'bill' && account?.controlKind === 'AP' ? billDescription : line.description, debit: cents(line.debit), credit: cents(line.credit) };
 });
 return <InvoiceJournal {...props} rows={rows} emptyMessage="No posted journal found for this voucher." />;
}

export default function TransactionDetailPage({ document: doc, documentType: type, db, setDb, currentCompany: company, backLabel = 'Back to list', onBack, onEdit, onSettle, approvalActions, records = [], onSelect }) {
 const [tab, setTab] = useState('document');
 const [templates, setTemplates] = useState(false);
 const paper = useRef(null);
 const [label, settlementLabel, voucherKey] = config[type];
 const receipt = type === 'receipt';
 const money = receipt || type === 'payment';
 const draft = !money && isDraftDocument(doc);
 const exportTitle = money ? label : documentTitle(doc, label);
 const customerSide = receipt || type === 'creditNote';
 const party = list(customerSide ? db.customers : db.vendors).find(row => String(row.id) === String(customerSide ? doc.customerId : doc.vendorId));
 const partyName = party?.displayName || party?.name || doc.customerName || doc.vendorName || doc.partyName || '';
 const accounts = list(db.chartOfAccounts).filter(row => String(row.companyId) === String(company.id));
 const accountName = id => id == null ? '' : accounts.find(row => String(row.id) === String(id) || String(row.serverLedgerAccountId) === String(id))?.name || '';
 const editPermission = ({ bill: 'PURCHASE::Bills', expense: 'EXPENSES::Expenses', creditNote: 'SALES::Credit Notes', debitNote: 'PURCHASE::Debit Notes', receipt: 'SALES::Receipts', payment: 'PURCHASE::Payments' })[type] + '::EDIT';
 const number = doc.number || doc.receiptNo || doc.paymentNo || label;
 const index = records.findIndex(row => String(row.id) === String(doc.id));
 const backendId = doc.backendDocId || doc.backendBillId || doc.backendExpenseId || doc.backendPaymentId || doc.id;
 const postedId = approvalActions ? null : money ? doc.backendPaymentId : type === 'expense' && !draft ? doc.backendExpenseId || doc.backendDocId : type === 'bill' ? doc.backendBillId || doc.backendDocId : null;
 const lines = list(doc.items || doc.lines);
 const settings = getDocSettings(db, company, { branchId: doc.branchId });
 const allocationsFor = row => list(row.allocations).length ? row.allocations : row.voucherId && row.voucherType ? [{ voucherType: row.voucherType, voucherId: row.voucherId, amount: row.allocatedAmount ?? row.amount }] : [];
 const paymentTemplate = settings.templates?.payment || {};
 const settlements = money || type === 'creditNote' || type === 'debitNote'
  ? allocationsFor(doc).map((allocation, i) => {
    const collection = allocation.voucherType === 'invoice' || allocation.docType === 'INVOICE' || type === 'creditNote' ? db.invoices : db.bills;
    const linked = list(collection).find(row => String(row.id) === String(allocation.voucherId ?? allocation.docId ?? allocation.documentId));
    return { id: i, number: allocation.documentNumber || allocation.number || linked?.number || '—', date: allocation.date || linked?.date, amount: allocation.amount };
   })
  : list(db.payments).filter(row => String(row.companyId) === String(company.id)).flatMap(row => {
    const applied = allocationsFor(row).filter(allocation => String(allocation.voucherType || allocation.docType || '').toLowerCase() === type && String(allocation.voucherId ?? allocation.docId) === String(doc.id));
    return applied.length ? [{ id: row.id, number: row.number || row.paymentNo || '—', date: row.date, amount: applied.reduce((sum, allocation) => sum + Number(allocation.amount || 0), 0) }] : [];
   });
 const journalRows = money ? (() => {
  const debit = receipt ? 'debit' : 'credit';
  const credit = receipt ? 'credit' : 'debit';
  const rows = [{ ledger: accountName(doc.ledgerAccountId || doc.cashBankAccountId) || doc.accountName || 'Cash / bank', description: label, [debit]: cents(doc.netCashAmount ?? (Number(doc.amount || 0) - Number(doc.tdsAmount || 0) - Number(doc.bankCharges || 0) - Number(doc.otherCharges || 0))) }];
  const allocations = list(doc.ledgerAllocations);
  if (allocations.length) rows.push(...allocations.map(line => ({ ledger: accountName(line.ledgerId) || line.ledgerName || partyName || 'Party', description: line.description || '', [credit]: cents(line.amount), dimensions: line.dimensions })));
  else rows.push({ ledger: partyName || 'Party', description: label, [credit]: cents(doc.amount) });
  for (const [key, title] of [['tdsAmount', accountName(doc.tdsLedgerId) || (receipt ? 'TDS Receivable' : 'TDS Payable')], ['bankCharges', 'Bank Charges'], ['otherCharges', 'Other Charges']]) if (cents(doc[key])) rows.push({ ledger: title, description: title, [debit]: cents(doc[key]) });
  return rows;
 })() : documentJournalRows(type, { ...doc, tdsLedgerName: doc.tdsLedgerName || accountName(doc.tdsLedgerId), lines: lines.map(line => ({ ...line, ...(type === 'expense' ? { ledgerName: line.ledgerName || accountName(line.ledgerAccountId) || accountName(line.ledgerId) } : {}), description: line.description || line.ledgerName || accountName(line.ledgerId) })) }, partyName, doc.dimensions, doc.tdsAmount).map(row => ['AR', 'AP'].includes(row.kind) && partyName ? { ...row, ledger: partyName } : row);
 const print = () => {
  const frame = paper.current?.querySelector('iframe');
  if (frame?.contentWindow) { frame.contentWindow.focus(); frame.contentWindow.print(); return; }
  printElement({ element: paper.current, title: String(number), page: getInvoicePrintSettings({ templates: { invoice: settings.templates?.[voucherKey] || {} } }) });
 };
 const excel = () => exportListXlsx({ fileName: (draft ? 'Draft-' : '') + number, sheetName: exportTitle.slice(0, 31), metaLines: [company.name || '', `${exportTitle}: ${number}`, `Party: ${partyName}`, `Date: ${formatDateIn(doc.date, company)}`, `Total: ${formatMoney(doc.total ?? doc.amount, company)}`], columns: [{ key: 'item', label: 'Item / Ledger', value: row => row.name || row.ledgerName || accountName(row.ledgerId) || row.description || partyName }, { key: 'description', label: 'Description' }, { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'rate', label: 'Rate', type: 'number' }, { key: 'amount', label: 'Amount', type: 'number', value: row => Number(row.amount ?? row.taxableAmount ?? 0) }], rows: lines.length ? lines : list(doc.ledgerAllocations).length ? doc.ledgerAllocations : [{ description: partyName, amount: doc.total ?? doc.amount }] });
 if (templates) return <Suspense fallback={<p role="status">Loading template…</p>}><TemplateDesigner db={db} setDb={setDb} currentCompany={company} initialVoucherKey={voucherKey} lockedVoucherKey onBack={() => setTemplates(false)}/></Suspense>;
 const activity = <DocumentActivityDrawer embedded open documentId={backendId} documentType={type} documentReference={number} currentCompany={company}/>;
 const documentView = type === 'bill' ? <BillPreview db={db} currentCompany={company} bill={doc} documentOnly/>
  : type === 'expense' ? <ExpenseVoucher db={db} currentCompany={company} expense={{ ...doc, lines: lines.map(line => ({ ...line, ledgerName: line.ledgerName || accountName(line.ledgerId) || accountName(doc.ledgerId) || doc.category, lineTotal: line.lineTotal ?? (Number(line.amount || 0) + Number(line.gstAmount || 0)) })) }} documentOnly/>
  : receipt ? <ReceiptVoucher db={db} company={company} receipt={{ ...doc, customerName: partyName, accountName: accountName(doc.ledgerAccountId || doc.cashBankAccountId) }} template={settings.templates?.receipt || {}}/>
  : type === 'payment' ? <section className="space-y-5"><header><h2 className="ui-t-page">{company.name}</h2><h3 className="ui-t-sec mt-2">{paymentTemplate.printTitle || 'Payment voucher'}</h3></header><dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">{[['Payment no.', number], ['Date', formatDateIn(doc.date, company)], ['Paid to', partyName], ['Paid from', accountName(doc.ledgerAccountId || doc.cashBankAccountId)], ['Mode', doc.mode], ['Reference', doc.reference || doc.instrumentRef]].filter(([key]) => paymentTemplate.printOptions?.[({ 'Paid to': 'payeeDetails', 'Paid from': 'paymentMode', Mode: 'paymentMode', Reference: 'referenceNumber' })[key]] !== false).map(([key, value]) => <div key={key}><dt className="ui-caption">{key}</dt><dd className="text-sm break-words">{value || '—'}</dd></div>)}</dl>{paymentTemplate.printOptions?.expenseAccount !== false && <table className="ui-table w-full"><thead><tr><th>Ledger</th><th>Description</th><th className="ui-num">Amount</th></tr></thead><tbody>{(list(doc.ledgerAllocations).length ? doc.ledgerAllocations : [{ ledgerName: partyName, amount: doc.amount }]).map((row, i) => <tr key={i}><td>{row.ledgerName || accountName(row.ledgerId) || partyName}</td><td>{row.description || '—'}</td><td className="ui-num">{formatMoney(row.amount, company)}</td></tr>)}</tbody></table>}<dl className="ms-auto max-w-sm space-y-2">{[['Amount', doc.amount], ['TDS', doc.tdsAmount], ['Bank charges', doc.bankCharges], ['Other charges', doc.otherCharges], ['Net paid', doc.netCashAmount ?? doc.amount]].filter(([, value]) => value != null).map(([key, value]) => <div key={key} className="flex justify-between gap-3 text-sm"><dt>{key}</dt><dd>{formatMoney(value, company)}</dd></div>)}</dl>{paymentTemplate.printOptions?.narration !== false && (doc.notes || doc.narration) ? <p className="text-sm whitespace-pre-wrap">{doc.notes || doc.narration}</p> : null}</section>
  : <DocumentPrintView db={db} currentCompany={company} docTitle={type === 'creditNote' ? 'CREDIT NOTE' : 'DEBIT NOTE'} doc={doc} party={party || { name: partyName }} partyLabel={customerSide ? 'Customer' : 'Vendor'} footNote={customerSide ? 'Credit note under section 34 of the CGST Act. The tax charged on the original invoice is reduced by the amount shown above.' : 'Debit note under section 34 of the CGST Act. The input tax credit claimed on the original bill is reduced by the tax shown above.'} metaRows={[{ label: customerSide ? 'Against invoice' : 'Against bill', value: doc.originalInvoiceNumber || doc.originalBillNumber }, { label: 'Original date', value: doc.originalInvoiceDate || doc.originalBillDate }]} sideRows={[{ label: 'GSTIN', value: doc.customerGstin || doc.vendorGstin }, { label: 'Reason', value: doc.reasonLabel || doc.reason }]}/>;
 return <section className="min-w-0 space-y-3" aria-label={`${label} details`}>
  <header className="ui-card px-4 py-3 flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><button className="ui-icon-btn" type="button" aria-label={backLabel} onClick={onBack}><ArrowLeft size={18}/></button><h1 className="ui-t-page break-words">{number}</h1>{draft && <span className="rounded-md bg-[rgb(var(--warn-soft))] px-2 py-0.5 text-xs font-semibold">Draft</span>}<button type="button" className="ui-icon-btn" aria-label="Previous document" disabled={!onSelect || index <= 0} onClick={() => onSelect(records[index - 1])}><ChevronLeft size={16}/></button><button type="button" className="ui-icon-btn" aria-label="Next document" disabled={!onSelect || index < 0 || index === records.length - 1} onClick={() => onSelect(records[index + 1])}><ChevronRight size={16}/></button></div>
   <div className="flex flex-wrap items-center gap-2">{approvalActions || <>{onEdit && <PermissionButton permission={editPermission} className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onEdit}>Edit</PermissionButton>}{onSettle && !draft && <PermissionButton permission={money ? editPermission : ['bill', 'expense'].includes(type) ? 'PURCHASE::Payments::CREATE' : editPermission} className="ui-btn ui-btn-primary ui-btn-sm" onClick={onSettle}>{['creditNote', 'debitNote'].includes(type) ? 'Settle' : 'Record payment'}</PermissionButton>}<button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={print}>Print</button><details className="relative"><summary className="ui-btn ui-btn-secondary ui-btn-sm list-none cursor-pointer">Export</summary><div className="ui-card absolute end-0 top-full z-30 mt-1 w-36 p-1"><button type="button" className="w-full text-left px-3 py-2 text-sm ui-hover-sunken" onClick={print}>PDF</button><button type="button" className="w-full text-left px-3 py-2 text-sm ui-hover-sunken" onClick={excel}>Excel</button></div></details>{setDb && <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setTemplates(true)}>Template</button>}</>}</div>
  </header>
  <div className={`grid min-w-0 grid-cols-1 gap-4 ${tab !== 'activity' ? '2xl:grid-cols-[minmax(0,1fr)_300px]' : ''}`}><div className="min-w-0 space-y-3"><nav className="ui-card flex flex-wrap gap-1 p-1" aria-label="Document sections">{[['document', label], ['journal', 'Journal entry'], ['settlements', settlementLabel], ['attachments', 'Attachments'], ['activity', 'Activity log']].map(([key, title]) => <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} className={`ui-btn ui-btn-sm ${tab === key ? 'ui-btn-primary' : 'ui-btn-ghost'}`} onClick={() => setTab(key)}>{title}</button>)}</nav><div className="ui-card min-w-0 overflow-x-auto p-3 sm:p-5"><div hidden={tab !== 'document'}><div ref={paper}>{documentView}</div></div>{tab === 'journal' && postedId && hasApiSession() ? <PostedDocumentJournal key={type + postedId} docId={postedId} billDescription={doc.notes?.trim() || doc.narration?.trim() || doc.description?.trim() || 'Purchase Accounts'} type={type} partyName={partyName}
 parties={list(customerSide ? db.customers : db.vendors).filter(row => String(row.companyId) === String(company.id))}
 company={company} number={number} date={doc.date} title={label + ' journal'}/> : tab === 'journal' && <InvoiceJournal rows={journalRows} company={company} number={number} date={doc.date} accounts={accounts} centres={db.accountingDimensions || []} title={`${label} journal`}/>} {tab === 'attachments' && <EntryAttachments entityType={type} entityId={doc.id} branchId={doc.branchId || localStorage.getItem('activeBranchId')}/>} {tab === 'activity' && activity}{tab === 'settlements' && <section><h2 className="ui-t-sec mb-3">{settlementLabel}</h2>{settlements.length ? <table className="ui-table w-full"><thead><tr><th>Document no.</th><th>Date</th><th className="ui-num">Amount</th></tr></thead><tbody>{settlements.map(row => <tr key={row.id}><td>{row.number}</td><td>{formatDateIn(row.date, company) || '—'}</td><td className="ui-num">{formatMoney(row.amount, company)}</td></tr>)}</tbody></table> : <p className="ui-muted text-sm">No linked {settlementLabel.toLowerCase()} recorded.</p>}</section>}</div></div>{tab !== 'activity' && <div className="hidden 2xl:block min-w-0">{activity}</div>}</div>
 </section>;
}
