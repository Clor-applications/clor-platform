import React, { useMemo, useState } from 'react';
import { Activity, Search } from 'lucide-react';
import Drawer from '../ui/Drawer';
import { formatMoney } from '../../utils/money';
import { formatDateIn } from '../../utils/dates';
import { getCustomerDisplayName, getVendorDisplayName } from '../../utils/contacts';
import { buildPartyLedger } from './partyLedger';
import './PartyBalanceButton.css';

export default function PartyBalanceButton({ db, currentCompany, partyId, kind }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const isVendor = kind === 'vendor';
  const party = (isVendor ? db?.vendors : db?.customers)?.find(row => String(row.id) === String(partyId) && String(row.companyId) === String(currentCompany?.id));
  const name = party ? (isVendor ? getVendorDisplayName(party) : getCustomerDisplayName(party)) : '';
  const statement = useMemo(() => party ? buildPartyLedger(db, currentCompany?.id, party, kind) : null, [db, currentCompany?.id, party, kind]);
  if (!party) return null;
  const balance = value => `${formatMoney(Math.abs(value), currentCompany)} ${value < 0 ? 'Cr' : 'Dr'}`;
  const query = search.trim().toLowerCase();
  const rows = statement.rows.filter(row => !query || `${row.number} ${row.type} ${row.particulars} ${row.description}`.toLowerCase().includes(query));
  return <>
    <button type="button" className="ui-btn ui-btn-secondary shrink-0 !px-2" title={`View ${name} balance and transactions`} aria-label={`View ${name} balance and transactions`} onClick={() => { setSearch(''); setOpen(true); }}><Activity size={16} aria-hidden="true" /></button>
    <Drawer open={open} onClose={() => setOpen(false)} title={name} description={<span className="party-ledger-identity"><span>{isVendor ? 'Vendor' : 'Customer'} code <b>{party.code || party.customerCode || party.vendorCode || '—'}</b></span><span>GSTIN <b>{party.gstin || party.gstNumber || '—'}</b></span></span>} widthClass="party-ledger-drawer">
      <div className="party-ledger">
        <div className="party-ledger-kpis">
          {[
            ['Opening balance', balance(statement.opening)],
            ['Total debit', formatMoney(statement.debit, currentCompany)],
            ['Total credit', formatMoney(statement.credit, currentCompany)],
            ['Closing balance', balance(statement.closing)],
          ].map(([label, value]) => <div className="party-ledger-kpi" key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <div className="party-ledger-toolbar">
          <span className="ui-caption">All entries · {statement.rows.length} {statement.rows.length === 1 ? 'entry' : 'entries'}</span>
          <label className="ui-input ui-ctl-compact party-ledger-search"><Search size={15} aria-hidden="true"/><input className="ui-input-content" aria-label="Search ledger entries" placeholder="Search entries…" value={search} onChange={event => setSearch(event.target.value)}/></label>
        </div>
        <div className="party-ledger-table-wrap">
          <table className="party-ledger-table" aria-label={`${name} ledger statement`}>
            <colgroup><col className="party-ledger-date"/><col className="party-ledger-document-col"/><col className="party-ledger-particulars"/><col className="party-ledger-money"/><col className="party-ledger-money"/><col className="party-ledger-balance"/></colgroup>
            <thead><tr><th>Date</th><th>Doc no.</th><th>Particulars</th><th className="amount">Debit</th><th className="amount">Credit</th><th className="amount">Balance</th></tr></thead>
            <tbody>
              {!query && <tr className="party-ledger-opening"><td>—</td><td colSpan={4}>Opening balance</td><td className="amount">{balance(statement.opening)}</td></tr>}
              {rows.map(row => <tr key={row.id}><td>{row.date ? formatDateIn(row.date, currentCompany) : '—'}</td><td className="party-ledger-document" title={row.number}>{row.number}</td><td className="party-ledger-particular" title={row.particulars}>{row.particulars || row.type}</td><td className="amount">{row.debit ? formatMoney(row.debit, currentCompany) : '—'}</td><td className="amount">{row.credit ? formatMoney(row.credit, currentCompany) : '—'}</td><td className="amount">{balance(row.balance)}</td></tr>)}
              {!rows.length && <tr><td colSpan={6} className="party-ledger-empty">{query ? 'No matching entries.' : 'No posted entries yet.'}</td></tr>}
            </tbody>
            <tfoot><tr><td colSpan={3}>Closing balance</td><td className="amount">{formatMoney(statement.debit, currentCompany)}</td><td className="amount">{formatMoney(statement.credit, currentCompany)}</td><td className="amount">{balance(statement.closing)}</td></tr></tfoot>
          </table>
        </div>
      </div>
    </Drawer>
  </>;
}
