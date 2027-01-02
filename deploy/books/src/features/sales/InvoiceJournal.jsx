import React, { useId, useState } from 'react';
import { formatMoney } from '../../utils/money';
import { DateCell } from '../../components/table/cells';

const LEDGERS = {
  AP: 'Accounts Payable',
  PURCHASES: 'Purchase Accounts',
  EXPENSES: 'Indirect Expenses',
  CGST_IN: 'Input CGST',
  SGST_IN: 'Input SGST',
  IGST_IN: 'Input IGST',
  TDS_PAYABLE: 'TDS Payable',
  TDS_RECEIVABLE: 'TDS Receivable',
  BANK_CHARGES: 'Bank Charges',
  AR: 'Accounts Receivable',
  SALES: 'Sales Accounts',
  CGST_OUT: 'Output CGST',
  SGST_OUT: 'Output SGST',
  IGST_OUT: 'Output IGST',
  ROUNDING: 'Rounding Difference',
};

const cents = (amount) => Math.round(Number(amount || 0) * 100);

export function invoiceJournalRows(invoice, customer, dimensions) {
  const subtotal = cents(invoice.subtotal);
  const taxes = [
    ['CGST_OUT', cents(invoice.cgstTotal)],
    ['SGST_OUT', cents(invoice.sgstTotal)],
    ['IGST_OUT', cents(invoice.igstTotal)],
  ];
  const computed = subtotal + taxes.reduce((sum, [, amount]) => sum + amount, 0);
  const total = cents(invoice.total) || computed;
  if (!total) return [];

  // Follow the sales journal posting contract, including the subtotal fallback.
  const lines = invoice.lines || [];
  const amounts = lines.map((line) => cents(line.taxableAmount ?? line.amount));
  const itemTotal = amounts.reduce((sum, amount) => sum + amount, 0);
  const rows = [{ kind: 'AR', description: `Invoice to ${customer || 'customer'}`, debit: total }];
  if (subtotal && lines.length && amounts.every((amount) => amount >= 0) && itemTotal <= subtotal) {
    lines.forEach((line, index) => {
      if (!amounts[index]) return;
      rows.push({
        kind: 'SALES',
        ...(line.ledgerName ? { ledger: line.ledgerName } : {}),
        description: line.description || 'Sales',
        credit: amounts[index],
        dimensions: line.dimensions?.length ? line.dimensions : dimensions,
      });
    });
    if (subtotal !== itemTotal) rows.push({
      kind: 'SALES', description: 'Other charges / invoice adjustment', credit: subtotal - itemTotal, dimensions,
    });
  } else if (subtotal) {
    rows.push({ kind: 'SALES', description: 'Sales', credit: subtotal, dimensions });
  }

  for (const [kind, credit] of taxes) {
    if (credit) rows.push({ kind, description: LEDGERS[kind], credit });
  }
  const difference = total - computed;
  if (difference) rows.push({
    kind: 'ROUNDING',
    description: 'Rounding difference',
    debit: difference < 0 ? -difference : 0,
    credit: difference > 0 ? difference : 0,
  });
  return rows;
}

export function documentJournalRows(type, document, party, dimensions, tdsAmount = 0) {
  const [partyLine, ...lines] = invoiceJournalRows(document, party, dimensions);
  if (!partyLine) return [];
  const salesReturn = type === 'creditNote';
  const purchaseReturn = type === 'debitNote';
  const label = { bill: 'Purchases', expense: 'Expense', creditNote: 'Sales return', debitNote: 'Purchase return' }[type];
  const rows = lines.map(({ debit, credit, ...line }) => {
    const subtotal = line.kind === 'SALES';
    const kind = subtotal
      ? (salesReturn ? 'SALES' : type === 'expense' ? 'EXPENSES' : 'PURCHASES')
      : salesReturn ? line.kind : line.kind.replace('_OUT', '_IN');
    const description = subtotal
      ? line.description === 'Sales' ? label : line.description === 'Other charges / invoice adjustment' ? label + ' adjustment' : line.description
      : LEDGERS[kind] || line.description;
    return { ...line, kind, description, debit: purchaseReturn ? debit : credit, credit: purchaseReturn ? credit : debit };
  });
  const tds = Math.min(partyLine.debit, Math.max(0, cents(tdsAmount)));
  const counterparty = {
    kind: salesReturn ? 'AR' : 'AP',
    ledger: party || undefined,
    description: type === 'bill'
      ? document.notes?.trim() || document.narration?.trim() || document.description?.trim() || LEDGERS.PURCHASES
      : label + ' · ' + (party || (salesReturn ? 'customer' : 'vendor')),
    [purchaseReturn ? 'debit' : 'credit']: partyLine.debit - tds,
  };
  if (purchaseReturn) return [counterparty, ...rows];
  if (tds) rows.push({ kind: 'TDS_PAYABLE', ledger: document.tdsLedgerName || undefined, credit: tds, description: 'TDS deducted at source' });
  return [...rows, counterparty];
}

export function ledgerJournalRows(lines) {
  return lines.map((line) => ({
    ledger: line.accountName, description: line.description,
    debit: cents(line.debit), credit: cents(line.credit), dimensions: line.dimensions,
  }));
}

export function cashJournalRows({ direction, directLines, payment, bank, party, bankLedgerId, tdsLedgerName }) {
  const receipt = direction === 'IN';
  const bankSide = receipt ? 'debit' : 'credit';
  const partySide = receipt ? 'credit' : 'debit';
  const rows = [];
  if (payment && cents(payment.totalAmount)) {
    const counters = (directLines || []).filter(line => !bankLedgerId || String(line.accountId) !== String(bankLedgerId));
    rows.push(...ledgerJournalRows(counters));
    const allocated = counters.reduce((sum, line) => sum + cents(line[partySide]), 0);
    const remainder = cents(payment.totalAmount) - allocated;
    if (remainder > 0) rows.push({ kind: receipt ? 'AR' : 'AP', [partySide]: remainder, ledger: party, description: payment.notes || '' });
    rows.push({ ledger: bank, [bankSide]: cents(payment.netCash), description: receipt ? 'Receipt' : 'Payment' });
    for (const [kind, amount] of [
      [receipt ? 'TDS_RECEIVABLE' : 'TDS_PAYABLE', payment.tds],
      ['BANK_CHARGES', payment.bankCharges],
      ['EXPENSES', payment.otherCharges],
    ]) {
      if (cents(amount)) rows.push({ kind, ...(kind.startsWith('TDS_') && tdsLedgerName ? { ledger: tdsLedgerName } : {}), [bankSide]: cents(amount), description: LEDGERS[kind] });
    }
  }
  return rows.length ? rows : ledgerJournalRows(directLines);
}

export function JournalTabs({ children, journal, actions = null, journalLabel = 'Journal Items' }) {
  const id = useId();
  const [active, setActive] = useState(0);
  return <>
    <div className="ui-segmented mb-2 flex flex-wrap items-center justify-between gap-2">
    <div className="flex items-center gap-1" role="tablist" aria-label="Transaction details">
      {['Line Items', journalLabel].map((label, index) => <button
        key={label} type="button" role="tab" id={id + '-tab-' + index}
        aria-controls={id + '-panel-' + index} aria-selected={active === index}
        tabIndex={active === index ? 0 : -1} className="ui-segment" onClick={() => setActive(index)}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
          setActive(next);
          document.getElementById(id + '-tab-' + next)?.focus();
        }}
      >{label}</button>)}
    </div>
    {typeof actions === 'function' ? actions(() => setActive(0)) : actions}
    </div>
    <div role="tabpanel" id={id + '-panel-0'} aria-labelledby={id + '-tab-0'} hidden={active !== 0}>{children}</div>
    <div role="tabpanel" id={id + '-panel-1'} aria-labelledby={id + '-tab-1'} hidden={active !== 1}>{active === 1 && journal}</div>
  </>;
}

export default function InvoiceJournal({ invoice, number, date, branch, customer, dimensions, centres = [], company, accounts = [], rows: previewRows, moneyFormatter = formatMoney, title = 'Sales Journal', centreLabel = 'Profit Centre', emptyMessage = 'Enter an amount to preview its journal.' }) {
  const partyName = (typeof customer === 'string' ? customer : customer?.displayName || customer?.name) || invoice?.customerName || '';
  const rows = previewRows ?? invoiceJournalRows(invoice, partyName, dimensions);
  if (!rows.length) return <p className="ui-muted px-3 py-4">{emptyMessage}</p>;

  const centreNames = new Map(centres.map((centre) => [String(centre.id), centre.name]));
  const hasCentres = centres.length > 0;
  const total = (side) => moneyFormatter(rows.reduce((sum, row) => sum + (row[side] || 0), 0) / 100, company);
  const amount = (value) => value ? moneyFormatter(value / 100, company) : '—';
  const ledger = (kind) => accounts.find((account) =>
    String(account.companyId) === String(company?.id) && account.controlKind === kind && account.active !== false
  )?.name || LEDGERS[kind];

  return <section aria-label={title + " preview"} className="ui-card mt-2">
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b ui-border-c px-3 py-2 text-sm">
      <h3 className="font-semibold">{title}</h3>
      <span>{number || 'New document'}</span>
      <DateCell value={date} company={company} />
      {branch ? <span>{branch}</span> : null}
    </div>
      <table className="ui-table journal-preview-table">
        <thead><tr>
          <th scope="col">Ledger</th>
          <th scope="col">Description</th>
          {hasCentres ? <th scope="col">{centreLabel}</th> : null}
          <th scope="col" className="ui-num">Debit</th>
          <th scope="col" className="ui-num">Credit</th>
        </tr></thead>
        <tbody>{rows.map((row, index) => {
          const names = (row.dimensions || []).filter((group) => ['PROFIT_CENTRE', 'COST_CENTRE'].includes(group.kind))
            .flatMap((group) => (group.allocations || []).map(({ dimensionId }) => centreNames.get(String(dimensionId))))
            .filter(Boolean);
          return <tr key={index}>
            <td>{row.kind === 'AR' && partyName ? partyName : row.ledger || ledger(row.kind)}</td>
            <td>{row.description}</td>
            {hasCentres ? <td>{[...new Set(names)].join(', ') || '—'}</td> : null}
            <td className="ui-col-amount">{amount(row.debit)}</td>
            <td className="ui-col-amount">{amount(row.credit)}</td>
          </tr>;
        })}</tbody>
        <tfoot><tr>
          <th scope="row" colSpan={hasCentres ? 3 : 2}>Total</th>
          <td className="ui-col-amount font-semibold">{total('debit')}</td>
          <td className="ui-col-amount font-semibold">{total('credit')}</td>
        </tr></tfoot>
      </table>
  </section>;
}
