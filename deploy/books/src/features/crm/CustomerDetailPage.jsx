import { isPostedPartyDocument, matchesPartyDocument, openPartyDocument } from '../../utils/partyStanding';
import { useRef } from 'react';
import Popover from '../../components/ui/Popover';
import { rowActionProps } from '../../components/table/rowActionProps';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight, ArrowLeft, ArrowUpRight, CalendarDays, CreditCard,
  FileText, Search, Wallet,
} from 'lucide-react';

import { formatMoney, getCurrencyCode } from '../../utils/money';
import { getCustomerDisplayName, partyEmail, partyMobile } from '../../utils/contacts';
import { DocDate, MoneyValue } from '../../components/docs';
import { EmptyState } from '../../components/ui/Primitives';
import { FormRow, ContactsTab, CustomerAddressTableView } from '../../components/pickers/customerFormParts';
import { isValidCustomerCode, nextCustomerCode } from '../../utils/masterCodes';
import { formatDateIn, localDateIso } from '../../utils/dates';
import TransactionDetailPage from '../../components/TransactionDetailPage';
import { ExportButton } from '../../components/list/ListPageParts';
import InvoiceDetailPage from '../sales/InvoiceDetailPage';
import EntryAttachments from '../../components/EntryAttachments';

const num = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const text = (value) => String(value ?? '').trim();

const addressOf = (customer, kind) => {
  const nested = customer?.[`${kind}Address`];
  if (nested && (typeof nested === 'string' || Object.values(nested).some((value) => text(value)))) return nested;
  const fromList = (Array.isArray(customer?.addresses) ? customer.addresses : [])
    .find((address) => String(address?.key || address?.label || '').toUpperCase() === kind.toUpperCase());
  if (fromList) return fromList;
  const prefix = kind.toLowerCase();
  return {
    line1: customer?.[`${prefix}Line1`], line2: customer?.[`${prefix}Line2`],
    city: customer?.[`${prefix}City`], district: customer?.[`${prefix}District`],
    state: customer?.[`${prefix}State`], pincode: customer?.[`${prefix}Pincode`],
    country: customer?.[`${prefix}Country`],
  };
};

// The customer master owns this value. Never invent a display code from the
// local id: that can disagree with the six-digit code allotted by the form.
const savedCustomerCode = (customer) => text(customer?.code || customer?.customerCode);

const monthKey = (value) => String(value || '').slice(0, 7);
const deltaPercent = (current, previous) => previous > 0 ? ((current - previous) / previous) * 100 : current > 0 ? 100 : 0;

function Trend({ value, label = 'vs last month' }) {
  const positive = value >= 0;
  const Icon = positive ? ArrowUpRight : ArrowDownRight;
  return <span className={`inline-flex items-center gap-1 text-xs font-semibold ${positive ? 'text-emerald-700' : 'text-[rgb(var(--neg))]'}`}><Icon size={13} />{Math.abs(value).toFixed(1)}% <span className="font-normal ui-subtle">{label}</span></span>;
}

function SummaryMetric({ label, value, hint, trend, icon: Icon, tone }) {
  return (
    <div className="ui-card relative overflow-hidden p-3">
      <div className={`absolute inset-x-0 top-0 h-1 ${tone}`} />
      <div className="flex items-start justify-between gap-3">
        <div><div className="text-xs font-semibold ui-subtle">{label}</div><div className="ui-money mt-1 text-lg font-semibold">{value}</div></div>
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-[rgb(var(--surface-2))]"><Icon size={16} /></span>
      </div>
      <div className="mt-1.5 min-h-5">{trend == null ? <span className="text-xs ui-subtle">{hint}</span> : <Trend value={trend} />}</div>
      {trend == null ? null : <div className="mt-1 text-xs ui-subtle">{hint}</div>}
    </div>
  );
}

function DisplayField({ label, value, wide = false, compact = false }) {
  return (
    <FormRow label={label} className={`customer-detail-form-row ${wide ? 'lg:col-span-2' : ''}`}>
      <div className={compact ? "ui-input party-compact-value" : "ui-input flex min-h-9 w-full cursor-default items-center whitespace-normal py-1.5"} role="textbox" aria-readonly="true">{value || '—'}</div>
    </FormRow>
  );
}

function ReadOnlyField({ label, value, mono = false, money = false }) {
  return (
    <FormRow label={label} className="customer-detail-form-row">
      <div className={`ui-input flex min-h-8 w-full cursor-default items-center whitespace-normal py-1 ${mono ? 'ui-mono' : ''} ${money ? 'ui-money' : ''}`} role="textbox" aria-label={label} aria-readonly="true">{value || '—'}</div>
    </FormRow>
  );
}


const entryLinesFor = (row, db, customerName, customerCodeValue = '') => {
  const journals = Array.isArray(db?.journalEntries) ? db.journalEntries : [];
  const journal = journals.find((entry) => (
    (String(entry?.sourceId ?? '') === String(row?.raw?.id ?? '') && String(entry?.sourceType || '').toLowerCase().includes(String(row?.type || '').toLowerCase().split(' ')[0]))
    || String(entry?.number || entry?.voucherNo || '') === String(row?.number || '')
  ));
  const accounts = Array.isArray(db?.chartOfAccounts) ? db.chartOfAccounts : [];
  if (journal?.lines?.length) {
    return journal.lines.map((line) => ({
      account: line.accountName || accounts.find((account) => String(account.id) === String(line.accountId))?.name || line.accountId || 'Ledger',
      debit: num(line.debit), credit: num(line.credit),
    }));
  }
  const raw = row?.raw || {};
  const items = Array.isArray(raw.items) ? raw.items : [];
  const code = customerCodeValue || raw.customerCode || '';
  const partyLedger = `${customerName}${code ? ` (${code})` : ''}`;
  const lines = [];
  const add = (account, debit = 0, credit = 0) => {
    if (Math.abs(num(debit)) > 0.0001 || Math.abs(num(credit)) > 0.0001) lines.push({ account, debit: num(debit), credit: num(credit) });
  };
  const accountName = (id, fallback) => accounts.find((account) => String(account.id) === String(id || ''))?.name || fallback;

  if (row?.type === 'Bill') {
    add('Purchase Account', num(raw.subtotal || row.taxable), 0);
    add('Input CGST', num(raw.cgstTotal), 0);
    add('Input SGST', num(raw.sgstTotal), 0);
    add('Input IGST', num(raw.igstTotal), 0);
    add(partyLedger, 0, num(raw.total || row.credit));
  } else if (row?.type === 'Payment') {
    add(partyLedger, num(raw.amount || raw.total || row.debit), 0);
    add(accountName(raw.ledgerAccountId || raw.cashBankAccountId, raw.mode || 'Bank / Cash'), 0, num(raw.amount || raw.total || row.debit));
  } else if (row?.type === 'Vendor Debit Note') {
    add(partyLedger, num(raw.total || raw.amount || row.debit), 0);
    add('Purchase Return Account', 0, num(raw.subtotal || row.taxable || raw.total || raw.amount));
    add('Input CGST reversal', 0, num(raw.cgstTotal));
    add('Input SGST reversal', 0, num(raw.sgstTotal));
    add('Input IGST reversal', 0, num(raw.igstTotal));
  } else if (row?.type === 'Sales') {
    add(partyLedger, num(raw.total || row.debit), 0);
    const taxableSales = items.length
      ? items.reduce((sum, item) => sum + num(item.taxableAmount ?? item.taxable ?? item.amount ?? item.subtotal), 0)
      : num(raw.subtotal || row.taxable);
    add('Sales Account', 0, taxableSales);
    add('Output CGST', 0, num(raw.cgstTotal));
    add('Output SGST', 0, num(raw.sgstTotal));
    add('Output IGST', 0, num(raw.igstTotal));
    add('Output Cess', 0, num(raw.cessTotal));
    add('Other charges', 0, num(raw.otherChargesTotal ?? raw.otherCharges));
  } else if (row?.type === 'Receipt') {
    const bankId = raw.ledgerAccountId || raw.cashBankAccountId;
    add(accountName(bankId, raw.mode || 'Bank / Cash'), num(raw.netCashAmount ?? raw.amount), 0);
    add(accountName(raw.tdsLedgerId, 'TDS Receivable'), num(raw.tdsAmount), 0);
    add('Bank charges', num(raw.bankCharges), 0);
    add('Other charges', num(raw.otherCharges), 0);
    add(partyLedger, 0, num(raw.amount || row.credit));
  } else if (row?.type === 'CN' || row?.type === 'Sales Return') {
    add('Sales Return / Credit Note', num(raw.subtotal || row.taxable), 0);
    add('Output CGST reversal', num(raw.cgstTotal), 0);
    add('Output SGST reversal', num(raw.sgstTotal), 0);
    add('Output IGST reversal', num(raw.igstTotal), 0);
    add(partyLedger, 0, num(raw.total || raw.amount || row.credit));
  } else if (row?.type === 'Debit Note') {
    add(partyLedger, num(raw.total || raw.amount || row.debit), 0);
    add('Debit note adjustment', 0, num(raw.subtotal || row.taxable || raw.total || raw.amount));
    add('Output CGST', 0, num(raw.cgstTotal));
    add('Output SGST', 0, num(raw.sgstTotal));
    add('Output IGST', 0, num(raw.igstTotal));
  } else if (row?.type === 'Opening Balance') {
    if (row.debit) { add(partyLedger, row.debit, 0); add('Opening Balance Equity', 0, row.debit); }
    if (row.credit) { add('Opening Balance Equity', row.credit, 0); add(partyLedger, 0, row.credit); }
  }

  const debit = lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0);
  const difference = Math.round((debit - credit) * 100) / 100;
  if (difference > 0.0001) add('Round off / adjustment', 0, difference);
  if (difference < -0.0001) add('Round off / adjustment', Math.abs(difference), 0);
  return lines;
};

function DisplayChoices({ label, value, options }) {
  return (
    <FormRow label={label} className="customer-detail-form-row">
      <div className="flex min-h-9 items-center gap-5">
        {options.map((option) => (
          <label key={option.value} className="inline-flex items-center gap-2 text-sm">
            <input type="radio" className="ui-radio" checked={value === option.value} readOnly tabIndex={-1} />
            {option.label}
          </label>
        ))}
      </div>
    </FormRow>
  );
}

export default function CustomerDetailPage({ db, setDb, currentCompany, customer, onBack, onEdit, onEditTransaction, onDeleteTransaction, partyKind = 'customer' }) {
  const isVendor = partyKind === 'vendor';
  const [tab, setTab] = useState('Details');
  const [detailsTab, setDetailsTab] = useState('Address');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [periodFilter, setPeriodFilter] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [customPeriodOpen, setCustomPeriodOpen] = useState(false);
  const rowMenuAnchor = useRef(null);
  const [rowMenu, setRowMenu] = useState('');
  const [openedRowId, setOpenedRowId] = useState(null);
  const name = getCustomerDisplayName(customer) || 'Customer';
  const customerId = String(customer?.id ?? '');
  const storedCode = savedCustomerCode(customer);
  const displayCustomerCode = isVendor
    ? text(customer?.code || customer?.vendorCode)
    : isValidCustomerCode(storedCode)
      ? storedCode
      : nextCustomerCode((db?.customers || []).filter((row) => String(row.id) !== customerId));

  const partyKey = isVendor ? 'vendorId' : 'customerId';
  const invoices = useMemo(() => (isVendor ? db?.bills || [] : db?.invoices || []).filter((row) =>
    isPostedPartyDocument(row) && matchesPartyDocument(row, customer, partyKey)
  ), [db?.bills, db?.invoices, customer, partyKey, isVendor]);
  const receipts = useMemo(() => (db?.payments || []).filter((row) =>
    isPostedPartyDocument(row) && matchesPartyDocument(row, customer, partyKey) &&
    (isVendor || ['receipt', 'receipts'].includes(String(row.type || row.voucherType || 'receipt').toLowerCase()))
  ), [db?.payments, customer, partyKey, isVendor]);
  const creditNotes = useMemo(() => (isVendor ? db?.debitNotes || [] : db?.creditNotes || []).filter((row) =>
    isPostedPartyDocument(row) && matchesPartyDocument(row, customer, partyKey)
  ), [db?.creditNotes, db?.debitNotes, customer, partyKey, isVendor]);
  const debitNotes = useMemo(() => (db?.debitNotes || []).filter((row) =>
    isPostedPartyDocument(row) && matchesPartyDocument(row, customer)
  ), [db?.debitNotes, customer]);
  const salesReturns = useMemo(() => (db?.salesReturns || []).filter((row) =>
    isPostedPartyDocument(row) && matchesPartyDocument(row, customer)
  ), [db?.salesReturns, customer]);

  const transactions = useMemo(() => {
    const invoiceRows = invoices.map((row) => ({
      id: `invoice-${row.id}`, date: row.date, type: isVendor ? 'Bill' : 'Sales', number: row.number,
      reference: row.reference || row.poNumber || '—', taxable: num(row.subtotal || row.taxableAmount), tax: num(row.gstTotal || row.taxAmount || row.tax), debit: isVendor ? 0 : num(row.total), credit: isVendor ? num(row.total) : 0,
      status: row.status || (num(row.paidAmount) >= num(row.total) ? 'Paid' : 'Unpaid'), raw: row,
    }));
    const receiptRows = receipts.map((row) => ({
      id: `receipt-${row.id}`, date: row.date, type: isVendor ? 'Payment' : 'Receipt', number: row.number,
      reference: row.reference || row.referenceNo || row.utr || '—', debit: isVendor ? num(row.amount || row.total) : 0,
      taxable: 0, tax: num(row.tdsAmount), credit: isVendor ? 0 : num(row.amount || row.total), status: row.status || 'Cleared', raw: row,
    }));
    const creditRows = creditNotes.map((row) => ({
      id: `credit-${row.id}`, date: row.date, type: isVendor ? 'Vendor Debit Note' : 'CN', number: row.number,
      reference: row.reference || row.originalInvoiceNumber || 'Return', taxable: num(row.subtotal || row.taxableAmount), tax: num(row.gstTotal || row.taxAmount || row.tax), debit: 0, credit: num(row.total || row.amount),
      status: row.status || 'Adjusted', raw: row, ...(isVendor ? { debit: num(row.total || row.amount), credit: 0 } : {}),
    }));
    const debitRows = debitNotes.map((row) => ({
      id: `debit-${row.id}`, date: row.date, type: 'Debit Note', number: row.number,
      reference: row.reference || 'Adjustment', taxable: num(row.subtotal || row.taxableAmount), tax: num(row.gstTotal || row.taxAmount || row.tax),
      debit: num(row.total || row.amount), credit: 0, status: row.status || 'Posted', raw: row,
    }));
    const returnRows = salesReturns.map((row) => ({
      id: `return-${row.id}`, date: row.date, type: 'Sales Return', number: row.number,
      reference: row.reference || row.originalInvoiceNumber || 'Return', taxable: num(row.subtotal || row.taxableAmount), tax: num(row.gstTotal || row.taxAmount || row.tax),
      debit: 0, credit: num(row.total || row.amount), status: row.status || 'Posted', raw: row,
    }));
    const openingRows = num(customer?.openingBalance) ? [{
      id: 'opening-balance', date: customer?.createdAt, type: 'Opening Balance', number: 'OPENING', reference: `${isVendor ? 'Vendor' : 'Customer'} master`, taxable: 0, tax: 0,
      debit: String(customer?.openingBalanceType || (isVendor ? 'CR' : 'DR')).toUpperCase() === 'CR' ? 0 : num(customer.openingBalance),
      credit: String(customer?.openingBalanceType || (isVendor ? 'CR' : 'DR')).toUpperCase() === 'CR' ? num(customer.openingBalance) : 0,
      status: 'Posted', raw: customer,
    }] : [];
    const sorted = [...openingRows, ...invoiceRows, ...receiptRows, ...creditRows, ...debitRows, ...returnRows]
      .sort((a, b) => {
        if (a.type === 'Opening Balance') return -1;
        if (b.type === 'Opening Balance') return 1;
        return String(a.date || '').localeCompare(String(b.date || ''));
      });
    return sorted.reduce(
      (result, row) => {
        const balance = result.balance + row.debit - row.credit;
        return { balance, rows: [...result.rows, { ...row, balance }] };
      },
      { balance: 0, rows: [] }
    ).rows;
  }, [invoices, receipts, creditNotes, debitNotes, salesReturns, customer, isVendor]);

  useEffect(() => {
    if (!rowMenu) return undefined;
    const close = () => setRowMenu('');
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [rowMenu]);

  const totalSales = invoices.filter((r) => !['draft', 'cancelled'].includes(String(r.status || '').toLowerCase()))
    .reduce((sum, row) => sum + num(row.total), 0);
  const totalReceipts = receipts.reduce((sum, row) => sum + num(row.amount || row.total), 0);
  const totalCreditNotes = creditNotes.reduce((sum, row) => sum + num(row.total || row.amount), 0);
  const dueOn = (row) => openPartyDocument(row, creditNotes, partyKey);
  const outstanding = invoices.reduce((sum, row) => sum + dueOn(row), 0);
  const openInvoices = invoices.filter((row) => dueOn(row) > 0.0001);
  const settledInvoices = invoices.filter((row) => num(row.total) > 0 && num(row.paidAmount) >= num(row.total));
  const averagePaymentDays = settledInvoices.length
    ? Math.round(settledInvoices.reduce((sum, row) => {
        const issued = new Date(`${row.date || ''}T00:00:00`).getTime();
        const paid = new Date(`${row.paidDate || row.paymentDate || row.updatedAt || row.dueDate || row.date || ''}T00:00:00`).getTime();
        return sum + (Number.isFinite(issued) && Number.isFinite(paid) ? Math.max(0, (paid - issued) / 86_400_000) : 0);
      }, 0) / settledInvoices.length)
    : 0;
  const returnPercent = totalSales > 0 ? (totalCreditNotes / totalSales) * 100 : 0;
  const outstandingPercent = totalSales > 0 ? (outstanding / totalSales) * 100 : 0;
  const monthlyActivity = useMemo(() => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      return {
        key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
        label: date.toLocaleDateString('en-IN', { month: 'short' }),
        sales: 0,
        receipts: 0,
      };
    });
    const byMonth = new Map(months.map((month) => [month.key, month]));
    invoices.forEach((row) => { const month = byMonth.get(monthKey(row.date)); if (month) month.sales += num(row.total); });
    receipts.forEach((row) => { const month = byMonth.get(monthKey(row.date)); if (month) month.receipts += num(row.amount || row.total); });
    return months;
  }, [invoices, receipts]);
  const currentMonth = monthlyActivity.at(-1) || { sales: 0, receipts: 0 };
  const previousMonth = monthlyActivity.at(-2) || { sales: 0, receipts: 0 };
  const salesMom = deltaPercent(currentMonth.sales, previousMonth.sales);
  const receiptsMom = deltaPercent(currentMonth.receipts, previousMonth.receipts);
  const chartMax = Math.max(1, ...monthlyActivity.flatMap((month) => [month.sales, month.receipts]));
  const collectionRate = totalSales > 0 ? Math.min(100, (totalReceipts / totalSales) * 100) : 0;
  const periodStart = useMemo(() => {
    if (!periodFilter || periodFilter === 'custom') return '';
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    if (periodFilter === 'month') return `${year}-${String(month + 1).padStart(2, '0')}-01`;
    if (periodFilter === 'quarter') return `${year}-${String(Math.floor(month / 3) * 3 + 1).padStart(2, '0')}-01`;
    return `${year}-01-01`;
  }, [periodFilter]);
  const filtered = transactions.filter((row) => {
    const matchesSearch = `${row.type} ${row.number} ${row.reference} ${row.status}`.toLowerCase().includes(query.toLowerCase());
    const matchesType = !typeFilter || row.type === typeFilter;
    const rowDate = String(row.date || '');
    const isOpening = row.type === 'Opening Balance';
    const matchesPreset = isOpening || !periodStart || rowDate >= periodStart;
    const matchesFrom = isOpening || periodFilter !== 'custom' || !customFrom || rowDate >= customFrom;
    const matchesTo = isOpening || periodFilter !== 'custom' || !customTo || rowDate <= customTo;
    return matchesSearch && matchesType && matchesPreset && matchesFrom && matchesTo;
  });
  const displayed = filtered;
  const datedStatementRows = displayed.filter((row) => row.type !== 'Opening Balance' && row.date);
  const statementPeriodFrom = periodFilter === 'custom'
    ? customFrom
    : periodStart || datedStatementRows[0]?.date || '';
  const statementPeriodTo = periodFilter === 'custom'
    ? customTo
    : (periodStart ? localDateIso() : datedStatementRows.at(-1)?.date || '');
  const statementClosingBalance = displayed.at(-1)?.balance ?? 0;
  const companySettings = currentCompany?.profile?.companySettings || {};
  const companyAddressValue = currentCompany?.registeredAddress || currentCompany?.address || '';
  const companyAddressParts = typeof companyAddressValue === 'string'
    ? [companyAddressValue]
    : [companyAddressValue?.line1, companyAddressValue?.line2, companyAddressValue?.city, companyAddressValue?.state, companyAddressValue?.pincode, companyAddressValue?.country];
  const companyAddress = [
    ...companyAddressParts,
    companySettings.regAddress1, companySettings.regAddress2,
    currentCompany?.city || companySettings.regCity,
    currentCompany?.state || companySettings.regStateName,
    currentCompany?.pincode || companySettings.regPincode,
    currentCompany?.country || companySettings.regCountry,
  ].map(text).filter((part, index, parts) => part && parts.findIndex((candidate) => candidate.toLowerCase() === part.toLowerCase()) === index).join(', ');
  const statementMetaLines = [
    currentCompany?.legalName || companySettings.legalName || currentCompany?.name || 'Company',
    companyAddress,
    currentCompany?.gstin ? `GSTIN: ${currentCompany.gstin}` : '',
    `Ledger Statement of ${name}${displayCustomerCode ? ` (${displayCustomerCode})` : ''}`,
    `Period: ${statementPeriodFrom ? formatDateIn(statementPeriodFrom, currentCompany) : 'Beginning'} to ${statementPeriodTo ? formatDateIn(statementPeriodTo, currentCompany) : 'Today'}`,
  ].filter(Boolean);
  const statementExportRows = displayed.flatMap((row) => {
    const lines = entryLinesFor(row, db, name, displayCustomerCode);
    return lines.map((line) => ({
      date: row.date || '',
      type: row.type,
      voucher: row.number || '',
      reference: row.reference || '',
      ledger: line.account,
      debit: line.debit || '',
      credit: line.credit || '',
      balance: row.balance,
    }));
  });

  const billingSource = addressOf(customer, 'billing');
  const shippingSource = addressOf(customer, 'shipping');
  const phone = partyMobile(customer);
  const email = partyEmail(customer);
  const contacts = Array.isArray(customer?.contacts) ? customer.contacts : [];
  const displayedContacts = contacts.length ? contacts : [{ name: customer?.contactPerson || '', position: '', email, mobile: phone, isPrimary: true }];
  const extraAddresses = (Array.isArray(customer?.shipToAddresses) ? customer.shipToAddresses : (Array.isArray(customer?.addresses) ? customer.addresses : []))
    .filter((address) => !['BILLING', 'SHIPPING'].includes(String(address?.key || '').toUpperCase()));
  const priceListName = (db?.priceLists || []).find((item) => String(item.id) === String(customer?.priceListId || ''))?.name || customer?.priceListName || '';
  const tdsLedgerName = (db?.chartOfAccounts || []).find((item) => String(item.id) === String(customer?.tdsLedgerId || ''))?.name || '';
  const groupName = customer?.groupName || customer?.partyGroup || (db?.accountGroups || []).find((item) => String(item.id) === String(customer?.groupId || ''))?.name || '';
  const registered = String(customer?.gstRegistration || customer?.gstRegistrationType || 'Unregistered').toLowerCase() !== 'unregistered';
  const locations = (db?.branches || []).filter(branch => String(branch.companyId ?? currentCompany?.id) === String(currentCompany?.id));
  const openingLocation = locations.find(branch => String(branch.id) === String(customer?.openingBalanceBranchId));
  const showOpeningLocation = num(customer?.openingBalance) !== 0 && (openingLocation || locations.filter(branch => branch.isActive !== false).length > 1);
  const tabs = ['Details', 'Summary', 'Statement'];
  const openedRow = displayed.find(row => row.id === openedRowId);
  if (openedRow) {
    const common = { db, currentCompany, backLabel: 'Back to statement', onBack: () => setOpenedRowId(null),
      onEdit: onEditTransaction ? () => onEditTransaction(openedRow) : undefined };
    if (openedRow.type === 'Sales') return <InvoiceDetailPage invoice={openedRow.raw} status={openedRow.status} {...common} />;
    const types = { Bill: 'bill', Payment: 'payment', Receipt: 'receipt', CN: 'creditNote', 'Sales Return': 'creditNote', 'Vendor Debit Note': 'debitNote', 'Debit Note': 'debitNote' };
    return <TransactionDetailPage document={openedRow.raw} documentType={types[openedRow.type]} setDb={setDb} {...common} />;
  }

  return (
    <div className="party-detail-page space-y-2 pb-4">
      <header className="ui-card party-detail-header flex items-center gap-3 px-3 py-1">
        <button type="button" onClick={onBack} aria-label={isVendor ? 'Vendors' : 'Customers'} className="ui-btn ui-btn-secondary"><ArrowLeft size={15} /></button>
        <h1 className="party-name-heading min-w-0 flex-1">{name}</h1>
        <button type="button" onClick={onEdit} className="ui-btn ui-btn-primary">Edit</button>
      </header>

      <section className="ui-card min-w-0 overflow-hidden">
          <div className="party-section-tabs" role="tablist" aria-label={`${isVendor ? 'Vendor' : 'Customer'} information`}>
            {tabs.map((item) => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`ui-btn ${tab === item ? 'ui-btn-primary' : 'ui-btn-ghost'}`}>{item}</button>)}
          </div>

          {tab === 'Details' ? (
            <div className="space-y-2">
              <section className="ui-card p-3">
                <h2 className="ui-t-section">Basic Details</h2>
                <FormRow label={`${isVendor ? 'Vendor' : 'Customer'} Status`} className="customer-detail-form-row"><div className="ui-input party-compact-value" role="textbox" aria-readonly="true">{customer?.isActive === false ? 'Inactive' : 'Active'}</div></FormRow>
                <dl className="mt-2.5 grid gap-x-6 gap-y-2 lg:grid-cols-2">
                  <DisplayChoices label="GST Registration Type" value={registered ? 'Registered' : 'Unregistered'} options={[{ value: 'Registered', label: 'Registered' }, { value: 'Unregistered', label: 'Unregistered' }]} />
                  {registered ? <DisplayField label="GSTIN" value={customer?.gstin} /> : <div className="hidden lg:block" aria-hidden="true" />}
                  <DisplayField label={`${isVendor ? 'Vendor' : 'Customer'} Name`} value={name} />
                  <DisplayField label={`${isVendor ? 'Vendor' : 'Customer'} Group`} value={groupName} />
                    <FormRow label="Opening Balance" className="customer-detail-form-row">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="ui-input ui-money party-compact-value justify-end" role="textbox" aria-readonly="true">{formatMoney(num(customer?.openingBalance), currentCompany)}</div>
                        {['Dr', 'Cr'].map(side => <label key={side} className="inline-flex items-center gap-1 text-sm"><input type="radio" className="ui-radio" checked={String(customer?.openingBalanceType || (isVendor ? 'Cr' : 'Dr')).toLowerCase() === side.toLowerCase()} readOnly tabIndex={-1} />{side}</label>)}
                      </div>
                    </FormRow>
                  <DisplayField compact label="Currency" value={String(customer?.currency || getCurrencyCode(currentCompany)).toUpperCase()} />
                  <DisplayField compact label={isVendor ? "Vendor Code" : "Customer Code"} value={displayCustomerCode} />
                  {showOpeningLocation ? <DisplayField label="Opening Balance Location" value={openingLocation?.name || openingLocation?.branchName || openingLocation?.code || openingLocation?.branchCode} /> : null}
                </dl>
              </section>

              <section className="ui-card overflow-hidden p-2">
                <div className="party-section-tabs" role="tablist" aria-label={`${isVendor ? 'Vendor' : 'Customer'} detail sections`}>
                  {['Address', 'Contacts', 'Credit Details', 'Statutory Details', 'Attachment', 'Others'].map((item) => (
                    <button key={item} type="button" role="tab" aria-selected={detailsTab === item} onClick={() => setDetailsTab(item)} className={`ui-btn ${detailsTab === item ? 'ui-btn-primary' : 'ui-btn-ghost'}`}>{item}</button>
                  ))}
                </div>
                <div className="min-h-0 flex-1 pt-1.5">
                  {detailsTab === 'Address' ? (
                    <CustomerAddressTableView label={isVendor ? 'Vendor addresses' : 'Customer addresses'} rows={[
                      { ...billingSource, key: 'BILLING', label: 'Billing' },
                      { ...(customer?.shippingSameAsBilling === true ? billingSource : shippingSource), key: 'SHIPPING', label: 'Shipping' },
                      ...extraAddresses.map((address, index) => ({ ...address, label: address.label || `Address ${index + 1}` })),
                    ]} />
                  ) : detailsTab === 'Attachment' ? (
                    <EntryAttachments namedFiles entityType={partyKind} entityId={customer?.id} branchId="*" />
                  ) : detailsTab === 'Contacts' ? (
                    <div className="customer-create-form"><ContactsTab rows={displayedContacts} readOnly /></div>
                  ) : detailsTab === 'Credit Details' ? (
                    <section className="space-y-2">

                      <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
                        <div className="space-y-2">{customer?.paymentTermName && <ReadOnlyField label="Payment Terms" value={customer.paymentTermName} />}<ReadOnlyField label="Credit Period (days)" value={String(customer?.paymentTermDays ?? customer?.creditDays ?? 0)} /><ReadOnlyField label={isVendor ? 'Purchase Price List' : 'Price List'} value={priceListName || '— none —'} /></div>
                        <div className="space-y-2"><ReadOnlyField label="Credit Limit" value={formatMoney(num(customer?.creditLimit), currentCompany)} money />{isVendor ? null : <div><span className="ui-label block">Credit Notes</span><span className="mt-1.5 inline-flex items-center gap-2.5 text-sm"><input type="checkbox" className="ui-checkbox" checked={customer?.allowCreditNotes !== false} readOnly tabIndex={-1} />Allow credit notes for this customer</span><p className="ui-caption mt-1">If disabled, credit notes cannot be raised for this customer.</p></div>}</div>
                      </div>
                    </section>
                  ) : detailsTab === 'Statutory Details' ? (
                    <section className="space-y-2">

                      <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
                        <ReadOnlyField label="GSTIN" value={customer?.gstin} mono /><ReadOnlyField label="PAN" value={customer?.pan} mono />
                        {isVendor ? <><ReadOnlyField label="MSME registered" value={customer?.msmeRegistered || customer?.msmeNumber ? 'Yes' : 'No'} />{customer?.msmeRegistered || customer?.msmeNumber ? <ReadOnlyField label="MSME / Udyam number" value={customer?.msmeNumber} /> : null}</> : <><ReadOnlyField label="GST Registration / Treatment" value={customer?.gstRegistration || customer?.gstRegistrationType || 'Unregistered'} />
                        <ReadOnlyField label="TDS applicable" value={customer?.tdsApplicable == null ? 'Use the company default' : customer.tdsApplicable ? 'Yes — deduct' : 'No — never deduct'} />
                        <ReadOnlyField label="TDS nature" value={customer?.tdsNatureCode || '— none —'} /><ReadOnlyField label="Deductee type" value={customer?.tdsDeducteeType || 'COMPANY'} />
                        <ReadOnlyField label="Residential status" value={customer?.tdsResidentialStatus || 'RESIDENT'} /><ReadOnlyField label="Default TDS Receivable Ledger" value={tdsLedgerName || "Follow the nature's mapping"} />
                        <details className="lg:col-span-2 ui-sunken rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">Lower / nil deduction certificate</summary><div className="mt-3 grid gap-x-6 gap-y-2 lg:grid-cols-2"><ReadOnlyField label="Certificate number" value={customer?.tdsCertificate?.number} mono /><ReadOnlyField label="Certificate limit" value={customer?.tdsCertificate?.limit != null && customer.tdsCertificate.limit !== '' ? formatMoney(customer.tdsCertificate.limit, currentCompany) : undefined} money /><ReadOnlyField label="Certificate rate (%)" value={customer?.tdsCertificate?.rate} mono /><ReadOnlyField label="Valid from" value={customer?.tdsCertificate?.validFrom} /><ReadOnlyField label="Valid to" value={customer?.tdsCertificate?.validTo} /><ReadOnlyField label="15G / 15H declaration" value={customer?.tdsCertificate?.form15GH} /><ReadOnlyField label="15G / 15H period" value={customer?.tdsCertificate?.form15GHPeriod} /></div></details>
                        <ReadOnlyField label="MSME / Udyam" value={customer?.msmeNumber} /><ReadOnlyField label="Others" value={customer?.statutoryOther} />
                        </>}
                      </div>
                    </section>
                  ) : (
                    <section className="space-y-2"><div className="grid gap-x-6 gap-y-2 sm:grid-cols-2"><div className="sm:col-span-2 lg:col-span-1"><label className="ui-label">Remarks</label><div className="ui-input min-h-[5.25rem] w-full whitespace-pre-wrap py-2" role="textbox" aria-readonly="true">{customer?.notes || customer?.description || '—'}</div><p className="ui-caption mt-1">Internal notes about this {isVendor ? 'vendor' : 'customer'}.</p></div></div></section>
                  )}
                </div>
              </section>
            </div>
          ) : tab === 'Summary' ? (
            <div className="space-y-2 p-2">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <SummaryMetric label={isVendor ? 'Total purchases' : 'Total sales'} value={formatMoney(totalSales, currentCompany)} hint={`${invoices.length} ${isVendor ? 'purchase bill' : 'sales invoice'}${invoices.length === 1 ? '' : 's'}`} trend={salesMom} icon={FileText} tone="bg-[rgb(var(--brand))]" />
                <SummaryMetric label={isVendor ? 'Amount paid' : 'Amount received'} value={formatMoney(totalReceipts, currentCompany)} hint={`${collectionRate.toFixed(1)}% of ${isVendor ? 'purchases paid' : 'sales collected'}`} trend={receiptsMom} icon={CreditCard} tone="bg-emerald-500" />
                <SummaryMetric label="Average payment time" value={`${averagePaymentDays} days`} hint={`${settledInvoices.length} fully settled ${isVendor ? 'bill' : 'invoice'}${settledInvoices.length === 1 ? '' : 's'}`} icon={CalendarDays} tone="bg-violet-500" />
                <SummaryMetric label={isVendor ? 'Debit notes' : 'Credit notes'} value={formatMoney(totalCreditNotes, currentCompany)} hint={`${returnPercent.toFixed(1)}% return against ${isVendor ? 'purchases' : 'sales'}`} icon={FileText} tone="bg-[rgb(var(--warn))]" />
                <SummaryMetric label="Outstanding ratio" value={`${outstandingPercent.toFixed(1)}%`} hint={`${formatMoney(outstanding, currentCompany)} currently due`} icon={Wallet} tone="bg-rose-500" />
              </div>

              <div className="grid gap-3 lg:grid-cols-[minmax(0,13fr)_minmax(0,7fr)]">
                <section className="ui-card p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="party-detail-section-title text-sm font-semibold">{isVendor ? 'Purchases and payments' : 'Sales and collections'}</h3><p className="mt-1 text-sm ui-subtle">Six-month movement</p></div><div className="flex gap-4 text-xs font-medium"><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[var(--brand)]" />{isVendor ? 'Purchases' : 'Sales'}</span><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-emerald-500" />{isVendor ? 'Payments' : 'Receipts'}</span></div></div>
                  <div className="mt-3 grid h-32 grid-cols-6 items-end gap-1 border-b ui-border-c">
                    {monthlyActivity.map((month) => (
                      <div key={month.key} className="flex h-full min-w-0 flex-col justify-end">
                        <div className="flex h-24 items-end justify-center gap-1">
                          <div title={`${isVendor ? 'Purchases' : 'Sales'}: ${formatMoney(month.sales, currentCompany)}`} className="w-3 rounded-t bg-[var(--brand)]/85 transition-all" style={{ height: `${Math.max(month.sales ? 6 : 1, (month.sales / chartMax) * 100)}%` }} />
                          <div title={`${isVendor ? 'Payments' : 'Receipts'}: ${formatMoney(month.receipts, currentCompany)}`} className="w-3 rounded-t bg-emerald-500/85 transition-all" style={{ height: `${Math.max(month.receipts ? 6 : 1, (month.receipts / chartMax) * 100)}%` }} />
                        </div>
                        <div className="mt-3 text-center text-xs font-medium ui-subtle">{month.label}</div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="ui-card p-3">
                  <div className="flex items-center justify-between gap-3"><div><h3 className="party-detail-section-title text-sm font-semibold">Top 5 outstanding {isVendor ? 'bills' : 'invoices'}</h3><p className="mt-1 text-sm ui-subtle">Oldest open balances</p></div><span className="rounded-full border px-3 py-1 text-xs font-semibold text-[var(--brand)] ui-border-c">{openInvoices.length} open</span></div>
                  <div className="mt-2 min-w-0">
                    <table className="party-outstanding-table w-full table-fixed border-collapse text-sm"><thead><tr className="border-b text-left text-xs ui-subtle ui-border-c"><th className="py-2">{isVendor ? 'Bill' : 'Invoice'}</th><th className="py-2">Date</th><th className="py-2 text-right">Outstanding</th></tr></thead><tbody>
                      {[...openInvoices].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).slice(0, 5).map((invoice) => <tr key={invoice.id} className="border-b last:border-0 ui-border-c"><td className="py-3 font-semibold text-[var(--brand)]">{invoice.number || '—'}</td><td className="py-3"><DocDate company={currentCompany} value={invoice.date} /></td><td className="py-3 text-right font-semibold">{formatMoney(Math.max(0, num(invoice.total) - num(invoice.paidAmount)), currentCompany)}</td></tr>)}
                      {!openInvoices.length ? <tr><td colSpan={3} className="py-8 text-center ui-subtle">No outstanding {isVendor ? 'bills' : 'invoices'}</td></tr> : null}
                    </tbody></table>
                  </div>
                </section>
              </div>
            </div>
          ) : tab === 'Statement' ? (
            <>
              <div className="grid grid-cols-1 items-center gap-2 border-b p-2 ui-border-c md:grid-cols-[minmax(15rem,2fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_auto]">
                <label className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ui-subtle" /><input value={query} onChange={(e) => setQuery(e.target.value)} className="ui-input w-full pl-9 text-sm" placeholder="Search transactions…" aria-label={`Search ${isVendor ? 'vendor' : 'customer'} transactions`} /></label>
                <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="ui-input w-full text-sm" aria-label="Transaction type"><option value="">All transactions</option>{isVendor ? <><option value="Bill">Purchase bills</option><option value="Payment">Payments</option><option value="Vendor Debit Note">Debit notes</option></> : <><option value="Sales">Sales invoices</option><option value="Receipt">Receipts</option><option value="CN">Credit notes</option><option value="Debit Note">Debit notes</option><option value="Sales Return">Sales returns</option></>}<option value="Opening Balance">Opening balance</option></select>
                <div className="relative">
                  <select
                    value={periodFilter}
                    onChange={(e) => {
                      const value = e.target.value;
                      setPeriodFilter(value);
                      setCustomPeriodOpen(value === 'custom');
                    }}
                    onClick={() => { if (periodFilter === 'custom') setCustomPeriodOpen(true); }}
                    className="ui-input w-full text-sm"
                    aria-label="Transaction period"
                  >
                    <option value="">All periods</option><option value="month">This month</option><option value="quarter">This quarter</option><option value="year">This year</option><option value="custom">{customFrom || customTo ? `${customFrom || 'Start'} – ${customTo || 'Today'}` : 'Custom period'}</option>
                  </select>
                  {customPeriodOpen ? (
                    <div className="absolute right-0 top-[calc(100%+0.4rem)] z-30 w-72 rounded-xl border bg-[rgb(var(--surface))] p-3 shadow-xl ui-border-c" role="dialog" aria-label="Select custom period">
                      <div className="mb-3 text-sm font-bold">Custom period</div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs font-semibold ui-subtle">From<input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="ui-input mt-1 w-full text-sm" aria-label="Custom period from" /></label>
                        <label className="text-xs font-semibold ui-subtle">To<input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} min={customFrom || undefined} className="ui-input mt-1 w-full text-sm" aria-label="Custom period to" /></label>
                      </div>
                      <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => setCustomPeriodOpen(false)} className="ui-btn ui-btn-secondary px-3">Cancel</button><button type="button" onClick={() => setCustomPeriodOpen(false)} className="ui-btn ui-btn-primary px-3">Apply</button></div>
                    </div>
                  ) : null}
                </div>
                <ExportButton
                  label="Export"
                  title={`${name} Statement`}
                  fileName={`${displayCustomerCode || name}-statement`}
                  sheetName="Customer Statement"
                  columns={[
                    { key: 'date', label: 'Date' },
                    { key: 'type', label: 'Type' },
                    { key: 'voucher', label: 'Voucher No.' },
                    { key: 'reference', label: 'Reference' },
                    { key: 'ledger', label: 'Ledger Name' },
                    { key: 'debit', label: 'Debit', align: 'right', type: 'number' },
                    { key: 'credit', label: 'Credit', align: 'right', type: 'number' },
                    { key: 'balance', label: 'Balance', align: 'right', type: 'number' },
                  ]}
                  rows={statementExportRows}
                  metaLines={statementMetaLines}
                  footerRows={[{
                    ledger: 'Closing Balance',
                    balance: statementClosingBalance,
                  }]}
                  reportStyle="statement"
                  subtitleParts={{
                    period: periodFilter === 'custom'
                      ? [customFrom, customTo].filter(Boolean).join(' to ') || 'Custom period'
                      : ({ month: 'This month', quarter: 'This quarter', year: 'This year' }[periodFilter] || 'All periods'),
                  }}
                />
              </div>
              {displayed.length ? (
                <div className="min-w-0">
                  <table className="ui-table w-full table-fixed text-sm [overflow-wrap:anywhere]">
                    <thead><tr><th>Date</th><th>Type</th><th>Voucher No.</th><th className="ui-num">Debit</th><th className="ui-num">Credit</th><th className="ui-num">Balance</th></tr></thead>
                    <tbody className="ui-rows">{displayed.map((row) => (
                      <tr key={row.id} className={row.type === 'Opening Balance' ? undefined : 'cursor-pointer'} onClick={() => { if (row.type !== 'Opening Balance') setOpenedRowId(row.id); }} {...rowActionProps((anchor) => { rowMenuAnchor.current = anchor; setRowMenu(row.id); })}>
                        <td className="ui-col-date"><DocDate company={currentCompany} value={row.date || '—'} /></td>
                        <td className="font-semibold">{row.type}</td>
                        <td className="ui-col-id">{row.type === 'Opening Balance' ? row.number : <button type="button" className="ui-cell-ref font-semibold hover:underline" onClick={(event) => { event.stopPropagation(); setOpenedRowId(row.id); }}>{row.number || '—'}</button>}</td>
                        <td className="ui-col-amount">{row.debit ? <MoneyValue value={row.debit} company={currentCompany} /> : '—'}</td>
                        <td className="ui-col-amount">{row.credit ? <MoneyValue value={row.credit} company={currentCompany} /> : '—'}</td>
                        <td className="ui-col-amount"><MoneyValue value={row.balance} company={currentCompany} /></td>
                        {rowMenu === row.id ? <Popover anchorRef={rowMenuAnchor} onClose={() => setRowMenu('')} minWidth={145}><div onClick={(event) => event.stopPropagation()}><button type="button" className="report-menu-item" onClick={() => { setRowMenu(''); onEditTransaction?.(row); }}>Edit</button><button type="button" className="report-menu-item text-[rgb(var(--neg))]" onClick={() => { setRowMenu(''); onDeleteTransaction?.(row); }}>Delete</button></div></Popover> : null}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <EmptyState icon={FileText} title="No transactions found" description={query ? 'Try a different search.' : `${isVendor ? 'Vendor' : 'Customer'} activity will appear here.`} />}
            </>
          ) : null}
      </section>

    </div>
  );
}
