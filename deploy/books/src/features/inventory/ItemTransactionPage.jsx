import { InventoryJournalDetails } from './InventoryJournals';
import StockAdjustments from './StockAdjustments';
import { StockTransfersList } from './StockTransferModule';
import InvoiceDetailPage from '../sales/InvoiceDetailPage';
import TransactionDetailPage from '../../components/TransactionDetailPage';
import { ArrowLeft } from 'lucide-react';
import ListPeriodPicker from '../../components/list/ListPeriodPicker';
import ReportLayoutPicker from '../reports/ReportLayoutPicker';
import './ItemTransactionPage.css';
import React, { useMemo, useRef, useState } from 'react';
import { formatDateIn } from '../../utils/dates';
import { formatMoney, formatNumber } from '../../utils/money';
import { printElement } from '../../utils/printElement';
import { runListExport } from '../../components/list/exportMenu';
import { buildItemTransactionHistory } from './itemTransactionHistory';

const DEFAULT_COLUMNS = ['date', 'number', 'type', 'party', 'location', 'warehouse', 'quantity', 'amount'];
const localIso = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;

const PERIODS = { all: 'All periods', month: 'This month', year: 'This financial year', custom: 'Custom period' };

export default function ItemTransactionPage({ db, setDb, openModal, currentCompany:company, itemId, warehouseIds=null, scopeLabel='', onBack }) {
 const [selectedKeys, setSelectedKeys] = useState(DEFAULT_COLUMNS);
 const detailPaper = useRef(null);
 const [period,setPeriod]=useState('all');
 const [from,setFrom]=useState(''); const [to,setTo]=useState('');
 const [query,setQuery]=useState(''); const [selected,setSelected]=useState(null);
 const [exportOpen,setExportOpen]=useState(false); const paper=useRef(null);
 const range=useMemo(()=>{
  const today=new Date();
  if(period==='custom') return {fromDate:from,toDate:to};
  if(period==='month') return {fromDate:localIso(new Date(today.getFullYear(),today.getMonth(),1)),toDate:localIso(today)};
  if(period==='year') { const [month,day]=String(company.fiscalYearStart || '04-01').split('-').map(Number); let start=new Date(today.getFullYear(),(month||4)-1,day||1); if(start>today) start=new Date(today.getFullYear()-1,(month||4)-1,day||1); return {fromDate:localIso(start),toDate:localIso(today)}; }
  return {fromDate:'',toDate:''};
 },[period,from,to,company.fiscalYearStart]);
 const ledger=useMemo(()=>buildItemTransactionHistory({db,companyId:company.id,itemId,warehouseIds,...range}),[db,company.id,itemId,warehouseIds,range]);
 const rows=ledger.rows.filter(row=>[row.voucherNumber,row.typeLabel,row.refNo,row.partyName,row.warehouseName,row.locationName].some(value=>String(value||'').toLowerCase().includes(query.toLowerCase().trim())));
 const date=value=>formatDateIn(value,company)||'—'; const num=value=>formatNumber(value||0,company);
 const availableColumns = [
  { key: 'date', label: 'Date', cell: row => date(row.date) },
  { key: 'number', label: 'Document no.', cell: row => row.voucherNumber },
  { key: 'type', label: 'Transaction type', cell: row => row.typeLabel },
  { key: 'party', label: 'Party', cell: row => row.partyName },
  { key: 'location', label: 'Location', cell: row => row.locationName },
  { key: 'warehouse', label: 'Warehouse', cell: row => row.warehouseName },
  { key: 'quantity', label: 'Quantity', numeric: true, cell: row => row.qtyIn - row.qtyOut },
  { key: 'amount', label: 'Amount', numeric: true, money: true, cell: row => row.amount },
  { key: 'refNo', label: 'Ref no.', cell: row => row.refNo },
  { key: 'refDate', label: 'Ref date', cell: row => date(row.refDate) },
  { key: 'itemCode', label: 'Item code', cell: () => ledger.item?.code },
  { key: 'unit', label: 'Unit', cell: row => row.unit || ledger.item?.unit },
  { key: 'rate', label: 'Rate', numeric: true, money: true, cell: row => row.rate },
  { key: 'in', label: 'Stock in', numeric: true, cell: row => row.qtyIn },
  { key: 'out', label: 'Stock out', numeric: true, cell: row => row.qtyOut },
  { key: 'balance', label: 'Running balance', numeric: true, cell: row => row.balanceQty },
  { key: 'status', label: 'Status', cell: row => row.status },
  { key: 'notes', label: 'Notes', cell: row => row.note },
 ];
 const visibleColumns = selectedKeys.map(key => availableColumns.find(column => column.key === key)).filter(Boolean);
 const columns = visibleColumns.map(column => ({ ...column, header: column.label }));
 const displayCell = (column, row) => {
  const value = column.cell(row);
  if (value == null || value === '') return '—';
  if (column.money) return formatMoney(Number(value), company);
  return column.numeric ? num(value) : value;
 };
 const openRecord = setSelected;
 if(!ledger.item) return <section className="ui-card p-4"><button className="ui-btn ui-btn-secondary" onClick={onBack}>Back to inventory</button><p className="mt-3 ui-muted">Item not found.</p></section>;
 const item=ledger.item;
 const exportHistory=format=>{setExportOpen(false);runListExport({format,fileName:`item_transactions_${item.code||item.id}`,title:`${item.name} — transactions`,subtitle:`${range.fromDate?date(range.fromDate):'All history'}${range.toDate?` – ${date(range.toDate)}`:''}`,columns,rows,label:'transactions'});};
 if (selected) {
  const onBackToHistory = () => setSelected(null);
  const kind = selected.voucherType;
  const printRecord = () => printElement({ element: detailPaper.current, title: selected.voucherNumber || selected.typeLabel });
  if (selected.document && kind === 'invoice') {
   return <InvoiceDetailPage key={selected.id} invoice={selected.document} db={db} currentCompany={company}
    backLabel="Back to transactions" onBack={onBackToHistory}
    actions={<button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={printRecord}>Print</button>}
    previewRef={detailPaper}/>;
  }
  if (selected.document && ['bill', 'creditNote', 'debitNote'].includes(kind)) {
   return <TransactionDetailPage key={selected.id} document={selected.document} documentType={kind} db={db}
    currentCompany={company} backLabel="Back to transactions" onBack={onBackToHistory}/>;
  }
  const stockPageProps = {
   db, setDb, currentCompany: company, branches: db.branches, warehouses: db.warehouses,
   initialDocumentId: selected.document?.id, onBackFromDocument: onBackToHistory,
  };
  if (selected.document && kind === 'stockTransfer') {
   return <StockTransfersList key={selected.id} {...stockPageProps} mode="all" openModal={openModal}/>;
  }
  if (selected.document && kind === 'inventoryJournal') {
   return <InventoryJournalDetails key={selected.id} document={selected.document} currentCompany={company}
    warehouses={db.warehouses || []} branches={db.branches || []} onBack={onBackToHistory} />;
  }
  if (selected.document && kind === 'stockAdjustment') {
   return <StockAdjustments key={selected.id} {...stockPageProps}/>;
  }
  return <section className="ui-card space-y-3 p-4">
   <button type="button" className="ui-btn ui-btn-secondary" onClick={onBackToHistory}>Back to transactions</button>
   <p>The source entry is unavailable.</p>
  </section>;
 }
 return <section className="item-transaction-page min-w-0 space-y-3" aria-label="Item transaction page">
  <header className="ui-page-heading mb-2 flex flex-wrap items-center justify-between gap-3">
   <div className="flex min-w-0 items-center gap-2">
    <button type="button" className="ui-icon-btn shrink-0" aria-label="Back to inventory"
     title="Back to inventory" onClick={onBack}>
     <ArrowLeft size={18} aria-hidden="true"/>
    </button>
    <h1 className="ui-t-page break-words">{item.name}</h1>
   </div>
   <div className="item-history-actions flex items-center gap-2"><><input type="search" className="ui-input w-40 min-w-0" aria-label="Search item transactions" placeholder="Search transactions…" value={query} onChange={event=>setQuery(event.target.value)}/><ListPeriodPicker options={PERIODS} period={period} from={from} to={to} company={company} onApply={(nextPeriod, start, end) => {
   setPeriod(nextPeriod);
   if (nextPeriod === 'custom') { setFrom(start); setTo(end); }
  }}/><ReportLayoutPicker title="item transactions" columns={availableColumns} defaultKeys={DEFAULT_COLUMNS} selectedKeys={selectedKeys} onSelect={setSelectedKeys} storageKey={`inventory-item-history-layouts:${company.id}`}/></><div className="relative"><button type="button" aria-expanded={exportOpen} className="ui-btn ui-btn-secondary ui-btn-sm" onClick={()=>setExportOpen(!exportOpen)}>Export</button>{exportOpen && <div className="ui-card absolute right-0 top-full z-30 mt-1 min-w-32 p-1" role="menu" aria-label="Export item transactions">{[['xlsx','Excel'],['csv','CSV'],['pdf','PDF']].map(([key,label])=><button type="button" role="menuitem" key={key} className="ui-btn ui-btn-ghost w-full justify-start" onClick={()=>exportHistory(key)}>{label}</button>)}</div>}</div><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={()=>printElement({element:paper.current,title:`${item.name} transactions`,page:{orientation:'landscape'}})}>Print</button></div>
  </header>
  <div ref={paper} className="min-w-0 space-y-3"><div className="hidden print:block"><h2>{item.name} — item transactions</h2><p>{company.name} · {scopeLabel || 'All permitted warehouses'}</p></div>
   <div className="ui-card min-w-0 overflow-hidden">
    <table className="ui-table w-full table-fixed" aria-label="Item transactions">
     <thead><tr>{visibleColumns.map(column => <th key={column.key} className={column.numeric ? 'ui-num' : ''}>{column.label}</th>)}</tr></thead>
     <tbody>{rows.length ? rows.map(row => <tr key={row.id} className="cursor-pointer" onClick={() => openRecord(row)}>
      {visibleColumns.map((column, index) => <td key={column.key} className={column.numeric ? 'ui-num' : ''}>
       {column.key === 'number' || (index === 0 && !selectedKeys.includes('number')) ? <>
        <button type="button" className="text-left print:hidden" aria-label={`View ${row.voucherNumber || row.typeLabel}`}>{displayCell(column, row)}</button>
        <span className="hidden print:inline">{displayCell(column, row)}</span>
       </> : displayCell(column, row)}
      </td>)}
     </tr>) : <tr><td colSpan={visibleColumns.length} className="py-8 text-center ui-muted">No transactions for this selection.</td></tr>}</tbody>
    </table>
   </div>
  </div>
 </section>;
}
