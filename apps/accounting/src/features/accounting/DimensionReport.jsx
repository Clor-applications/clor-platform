import { orgId as selectedOrganization } from '@platform/context';
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, Download } from 'lucide-react';
import { PageHeader } from '@ui/components/ui/Primitives';
import { getDimensionReport } from '../../api/dimensions';
import { formatMoney } from '@ui/utils/money';
import { formatDateIn } from '@ui/utils/dates';
import { combineCentreReports } from './centreReportModel';

const empty = { centres: [], summary: [], entries: [] };
const csvCell = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
const isoDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const thisMonth = () => { const now = new Date(); return { from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDate(now) }; };

export function unallocatedLedgerRows(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    if (entry.centreKey !== 'UNALLOCATED') continue;
    const key = String(entry.ledgerAccountId || entry.ledgerCode || entry.ledgerName || 'Unknown ledger');
    const row = grouped.get(key) || { key, name: entry.ledgerName || 'Unknown ledger', income: 0, expense: 0 };
    if (entry.accountType === 'INCOME') row.income += Number(entry.amount || 0);
    if (entry.accountType === 'EXPENSE') row.expense += Number(entry.amount || 0);
    grouped.set(key, row);
  }
  return [...grouped.values()].map((row) => ({ ...row, net: row.income - row.expense })).sort((a, b) => a.name.localeCompare(b.name));
}

function DimensionReportBody({ currentCompany, canExport = false }) {
  const [filters, setFilters] = useState(thisMonth);
  const [draftRange, setDraftRange] = useState(filters);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [centreKey, setCentreKey] = useState('');
  const [view, setView] = useState('summary');
  const [data, setData] = useState(empty);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const orgId = selectedOrganization();


  useEffect(() => {
    if (!orgId) return;
    let live = true;
    Promise.resolve().then(() => { if (live) { setLoading(true); setError(''); } });
    Promise.all(['COST_CENTRE', 'PROFIT_CENTRE'].map((kind) => getDimensionReport(kind, filters)))
      .then((reports) => { if (live) setData(combineCentreReports(reports)); })
      .catch((cause) => { if (live) { setData(empty); setError(String(cause?.message || cause)); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [orgId, filters.from, filters.to]);

  const summary = useMemo(() => data.summary.filter((row) => !centreKey || row.centreKey === centreKey), [data.summary, centreKey]);
  const entries = useMemo(() => data.entries.filter((row) => !centreKey || row.centreKey === centreKey), [data.entries, centreKey]);
  const names = useMemo(() => new Map(data.centres.map((centre) => [centre.id, centre.name])), [data.centres]);
  const totals = summary.reduce((result, row) => ({ income: result.income + row.income, expense: result.expense + row.expense, net: result.net + row.net }), { income: 0, expense: 0, net: 0 });
  const unallocatedLedgers = useMemo(() => unallocatedLedgerRows(entries), [entries]);

  const exportCsv = () => {
    const rows = [['Date', 'Document no.', 'Transaction type', 'Branch', 'Centre', 'Ledger', 'Income', 'Expense'], ...entries.map((row) => [
      formatDateIn(row.date, currentCompany), row.documentNo, row.transactionType,
      row.branchName || '', names.get(row.centreKey) || 'Unallocated',
      row.ledgerName, row.accountType === 'INCOME' ? row.amount : '', row.accountType === 'EXPENSE' ? row.amount : '',
    ])];
    const url = URL.createObjectURL(new Blob(['\ufeff', rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'cost-centre-analysis.csv'; link.click(); URL.revokeObjectURL(url);
  };

  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2"><PageHeader entity="branch" title="Cost Centre Analysis" />{canExport && <button type="button" className="ui-btn ui-btn-soft" disabled={!entries.length || loading} onClick={exportCsv}><Download size={14}/> Export CSV</button>}</div>
    <p className="ui-muted text-sm">Includes posted income and expense lines in your accessible branches. Amounts without a centre allocation appear under Unallocated.</p>
    {orgId && !loading && !error && !data.centres.length && <p className="ui-card p-3 text-sm" role="status">No cost or profit centres are set up for this company. Review Unallocated for eligible postings, or ask an administrator to set up centres in Master Data.</p>}

    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <button type="button" className="ui-btn ui-btn-secondary h-9 gap-2" aria-label="Period" aria-expanded={periodOpen} onClick={() => { setDraftRange(filters); setPeriodOpen((open) => !open); }}><CalendarDays size={14}/><span>{filters.from && filters.to ? `${formatDateIn(filters.from, currentCompany)} – ${formatDateIn(filters.to, currentCompany)}` : 'All time'}</span><ChevronDown size={14}/></button>
        {periodOpen && <div className="absolute left-0 top-[calc(100%+4px)] z-40 w-72 max-w-[calc(100vw-2rem)] rounded-lg border ui-border-c bg-[rgb(var(--surface))] p-3 shadow-xl">
          <div className="mb-3 flex flex-wrap gap-1">{[['This month', thisMonth], ['Last month', () => { const now = new Date(); return { from: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: isoDate(new Date(now.getFullYear(), now.getMonth(), 0)) }; }], ['This year', () => { const now = new Date(); return { from: isoDate(new Date(now.getFullYear(), 0, 1)), to: isoDate(now) }; }], ['All time', () => ({ from: '', to: '' })]].map(([label, getRange]) => <button key={label} type="button" className="ui-btn ui-btn-soft ui-btn-sm" onClick={() => { setFilters(getRange()); setPeriodOpen(false); }}>{label}</button>)}</div>
          <div className="grid grid-cols-2 gap-2"><label className="ui-label">From<input aria-label="From date" className="ui-input mt-1 w-full text-xs" type="date" value={draftRange.from} max={draftRange.to || undefined} onChange={(event) => setDraftRange((previous) => ({ ...previous, from: event.target.value }))}/></label><label className="ui-label">To<input aria-label="To date" className="ui-input mt-1 w-full text-xs" type="date" value={draftRange.to} min={draftRange.from || undefined} onChange={(event) => setDraftRange((previous) => ({ ...previous, to: event.target.value }))}/></label></div>
          <div className="mt-3 flex justify-end gap-2"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setPeriodOpen(false)}>Cancel</button><button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!draftRange.from || !draftRange.to || draftRange.from > draftRange.to} onClick={() => { setFilters(draftRange); setPeriodOpen(false); }}>Apply</button></div>
        </div>}
      </div>
      <select aria-label="Centre" className="ui-select h-9 min-w-40" value={centreKey} onChange={(event) => setCentreKey(event.target.value)}><option value="">All centres</option>{data.centres.map((centre) => <option key={centre.id} value={centre.id}>{centre.name}</option>)}<option value="UNALLOCATED">Unallocated</option></select>
    </div>
    {error && <p className="ui-card p-3 text-sm text-[rgb(var(--neg))]" role="alert">{error}</p>}
    <div className="flex gap-1"><button type="button" className={'ui-btn ' + (view === 'summary' ? 'ui-btn-primary' : 'ui-btn-soft')} onClick={() => setView('summary')}>Summary</button><button type="button" className={'ui-btn ' + (view === 'entries' ? 'ui-btn-primary' : 'ui-btn-soft')} onClick={() => setView('entries')}>Transactions ({entries.length})</button></div>
    {view === 'summary' ? <div className="ui-card min-w-0 overflow-hidden"><table className="ui-table w-full table-fixed"><colgroup><col style={{ width: '42%' }}/><col style={{ width: '19%' }}/><col style={{ width: '19%' }}/><col style={{ width: '20%' }}/></colgroup><thead><tr><th className="ui-th text-left">Centre / Ledger</th><th className="ui-th text-right">Income</th><th className="ui-th text-right">Expense</th><th className="ui-th text-right">Net</th></tr></thead><tbody>{summary.map((row) => <React.Fragment key={row.centreKey}><tr className="font-medium"><td className="px-3 py-1.5 truncate" title={row.name}>{row.name}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(row.income, currentCompany)}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(row.expense, currentCompany)}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(row.net, currentCompany)}</td></tr>{row.centreKey === 'UNALLOCATED' && unallocatedLedgers.map((ledger) => <tr key={ledger.key}><td className="px-3 py-1.5 pl-8 truncate" title={ledger.name}>{ledger.name}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(ledger.income, currentCompany)}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(ledger.expense, currentCompany)}</td><td className="px-3 py-1.5 text-right ui-money tabular-nums">{formatMoney(ledger.net, currentCompany)}</td></tr>)}</React.Fragment>)}<tr className="font-semibold border-t"><td className="px-3 py-2">Total</td><td className="px-3 py-2 text-right ui-money tabular-nums">{formatMoney(totals.income, currentCompany)}</td><td className="px-3 py-2 text-right ui-money tabular-nums">{formatMoney(totals.expense, currentCompany)}</td><td className="px-3 py-2 text-right ui-money tabular-nums">{formatMoney(totals.net, currentCompany)}</td></tr></tbody></table>{!summary.length && <p className="p-4 text-sm ui-muted">{loading ? 'Loading centre report…' : 'No posted centre activity for this period.'}</p>}</div> : <div className="ui-card overflow-x-auto"><table className="ui-table w-full"><thead><tr>{['Date', 'Document no.', 'Type', 'Centre', 'Ledger', 'Income', 'Expense'].map((label) => <th key={label} className={'ui-th ' + (['Income', 'Expense'].includes(label) ? 'text-right' : 'text-left')}>{label}</th>)}</tr></thead><tbody>{entries.map((row, index) => <tr key={row.journalLineId + '-' + row.centreKey + '-' + index}><td className="px-3 py-2 whitespace-nowrap">{formatDateIn(row.date, currentCompany)}</td><td className="px-3 py-2">{row.documentNo}</td><td className="px-3 py-2">{row.transactionType?.replaceAll('_', ' ')}</td><td className="px-3 py-2">{names.get(row.centreKey) || 'Unallocated'}</td><td className="px-3 py-2">{row.ledgerName}</td><td className="px-3 py-2 text-right ui-money">{row.accountType === 'INCOME' ? formatMoney(row.amount, currentCompany) : '—'}</td><td className="px-3 py-2 text-right ui-money">{row.accountType === 'EXPENSE' ? formatMoney(row.amount, currentCompany) : '—'}</td></tr>)}</tbody></table>{!entries.length && <p className="p-4 text-sm ui-muted">{loading ? 'Loading centre report…' : 'No posted transactions for this period.'}</p>}</div>}
  </div>;
}

export default function DimensionReport(props) { return <DimensionReportBody key={String(props.currentCompany?.id) + ':' + selectedOrganization()} {...props}/>; }
