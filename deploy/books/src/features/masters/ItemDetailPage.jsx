import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import DocumentActivityDrawer from '../../components/DocumentActivityDrawer';
import ItemForm from './ItemForm';
import { listItemPriceHistory } from '../../api/masters';
import { hasApiSession } from '../../api/purchaseDocs';
import { formatDateTimeIn } from '../../utils/dates';
import { formatMoney } from '../../utils/money';

const priceLabels = { salePrice: 'Selling Price', purchasePrice: 'Purchase Price', mrp: 'MRP' };

function PriceHistory({ item, company }) {
  const [server, setServer] = useState(null);
  const id = item.backendItemId;
  const remote = Boolean(id && hasApiSession());
  useEffect(() => {
    if (!remote) return;
    let live = true;
    Promise.resolve().then(() => listItemPriceHistory(id))
      .then(({ entries }) => { if (live) setServer({ entries }); })
      .catch(() => { if (live) setServer({ error: true }); });
    return () => { live = false; };
  }, [id, remote]);

  const entries = [...(item.priceHistory || []), ...(server?.entries || [])]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const price = (amount) => amount == null ? '—' : formatMoney(amount, company);
  return <div className="ui-card">
    {entries.length > 0 && <div className="ui-table-scroll">
      <table className="ui-table table-fixed break-words" style={{ minWidth: 0, width: '100%' }}>
        <thead><tr><th>Date &amp; time</th><th>Price</th><th className="ui-num">Previous</th><th className="ui-num">New</th><th>Updated by</th><th>Source</th><th>Remarks</th></tr></thead>
        <tbody className="ui-rows">{entries.map((entry, index) => <tr key={`${entry.at}:${entry.field}:${index}`}>
          <td>{formatDateTimeIn(entry.at, company)}</td><td>{priceLabels[entry.field]}</td>
          <td className="ui-num">{price(entry.previous)}</td><td className="ui-num">{price(entry.next)}</td>
          <td>{entry.by || '—'}</td><td>{entry.source || '—'}</td><td>{entry.remarks || '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {remote && !server && <p className="ui-muted p-4" role="status">Loading price history…</p>}
    {server?.error && <p className="ui-muted p-4" role="status">Could not load shared price history.</p>}
    {!entries.length && (!remote || (server && !server.error)) && <p className="ui-muted p-4">No price changes recorded.</p>}
  </div>;
}

export default function ItemDetailPage({ item, currentCompany, db, branches, warehouses, onBack, onEdit, onPrevious, onNext }) {
  const [section, setSection] = useState('details');
  return <section className="min-w-0 space-y-3" aria-label="Item record">
    <header className="ui-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" className="ui-icon-btn shrink-0" aria-label="Back to items" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /></button>
        <h1 className="ui-t-page break-words">{item.name}</h1>
        {item.category && <span className="ui-caption">{item.category}</span>}
        <button type="button" className="ui-icon-btn shrink-0" aria-label="Previous item" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft size={16} aria-hidden="true" /></button>
        <button type="button" className="ui-icon-btn shrink-0" aria-label="Next item" disabled={!onNext} onClick={onNext}><ChevronRight size={16} aria-hidden="true" /></button>
      </div>
      {onEdit && <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onEdit}>Edit</button>}
    </header>
    <nav className="ui-card flex flex-wrap gap-1 p-1" aria-label="Item sections">
      {Object.entries({ details: 'Item Details', prices: 'Price History', activity: 'Activity Log' }).map(([key, label]) =>
        <button type="button" key={key} aria-current={section === key ? 'page' : undefined}
          className={`ui-btn ui-btn-sm ${section === key ? 'ui-btn-primary' : 'ui-btn-ghost'}`} onClick={() => setSection(key)}>{label}</button>)}
    </nav>
    {section === 'activity' ? <DocumentActivityDrawer open embedded documentType="item"
      documentId={hasApiSession() ? item.backendItemId : null} documentReference={item.code}
      currentCompany={currentCompany} itemEntries={item.activityLog || []} /> : section === 'prices' ? <PriceHistory item={item} company={currentCompany} /> : <ItemForm readOnly initialData={item} db={db} currentCompany={currentCompany} branches={branches} warehouses={warehouses} />}
  </section>;
}
