import { expect, it } from 'vitest';
import { buildLedgerStatement } from '../data/db';
const companyId = 1;
const account = (id, name, type = 'Asset', controlKind, serverLedgerAccountId) => ({ id, companyId, name, type, controlKind, serverLedgerAccountId });
const accounts = [account('bank', 'Current Bank', 'Asset', 'BANK', 'srv-bank'), account('cash', 'Cash', 'Asset', 'CASH'), account('ar', 'Accounts Receivable', 'Asset', 'AR'), account('ap', 'Accounts Payable', 'Liability', 'AP'), account('sales', 'Sales Accounts', 'Income', 'SALES'), account('buy', 'Purchases', 'Expense', 'PURCHASES'), account('rent', 'Rent', 'Expense', '', 'srv-rent'), account('travel', 'Travel', 'Expense'), account('gst-in', 'Input IGST', 'Asset', 'IGST_IN'), account('gst-out', 'Output IGST', 'Liability', 'IGST_OUT'), account('tds', 'TDS Payable', 'Liability', 'TDS_PAYABLE'), account('tds-in', 'TDS Receivable', 'Asset', 'TDS_RECEIVABLE'), account('customer', 'XYZ', 'Asset'), account('vendor', 'ABC', 'Liability')];
const base = { chartOfAccounts: accounts, customers: [{ id: 1, companyId, backendPartyId: 'srv-customer', name: 'XYZ', accountId: 'customer' }], vendors: [{ id: 2, companyId, backendPartyId: 'srv-vendor', name: 'ABC', accountId: 'vendor' }], invoices: [], bills: [], expenses: [], creditNotes: [], debitNotes: [], payments: [], bankTransactions: [], journalEntries: [] };
const rows = (db, id) => buildLedgerStatement(db, 1, id).rows;
const total = (db, id) => rows(db, id).reduce((sum, row) => sum + row.debit - row.credit, 0);
it('wires sales, purchases and both returns to party, business and GST ledgers', () => {
  const doc = { id: 1, companyId, date: '2026-12-10', subtotal: 100, igstTotal: 18, status: 'Open' };
  const db = { ...base, invoices: [{ ...doc, customerId: 'srv-customer' }], creditNotes: [{ ...doc, id: 2, customerId: 1, subtotal: 20, igstTotal: 3.6 }], bills: [{ ...doc, partyId: 'srv-vendor' }], debitNotes: [{ ...doc, id: 2, vendorId: 2, subtotal: 30, igstTotal: 5.4 }] };
  expect(total(db, 'sales')).toBe(-80);
  expect(total(db, 'buy')).toBe(70);
  expect(total(db, 'customer')).toBeCloseTo(94.4);
  expect(total(db, 'vendor')).toBeCloseTo(-82.6);
  expect(total(db, 'gst-out')).toBeCloseTo(-14.4);
  expect(total(db, 'gst-in')).toBeCloseTo(12.6);
});
it('posts expense rows to the selected ledgers instead of one generic expense account', () => {
  const db = { ...base, expenses: [{ id: 1, companyId, vendorId: 2, taxableTotal: 150, igstTotal: 27, lines: [{ ledgerId: 'srv-rent', amount: 100 }, { ledgerId: 'travel', amount: 50 }] }] };
  expect(total(db, 'rent')).toBe(100);
  expect(total(db, 'travel')).toBe(50);
  expect(total(db, 'vendor')).toBe(-177);
});
it('resolves hydrated journal server IDs and excludes pending documents', () => {
  const db = { ...base, journalEntries: [{ id: 1, companyId, lines: [{ serverLedgerAccountId: 'srv-rent', debit: 100 }, { serverLedgerAccountId: 'srv-bank', credit: 100 }] }, { id: 2, companyId, status: 'Pending', lines: [{ accountId: 'rent', debit: 999 }] }] };
  expect(total(db, 'rent')).toBe(100);
  expect(total(db, 'bank')).toBe(-100);
});
it('wires direct payments and receipts to allocations, bank and deductions exactly once', () => {
  const db = { ...base, payments: [{ id: 1, companyId, direction: 'OUT', ledgerAccountId: 'srv-bank', amount: 100, netCash: 90, tdsAmount: 10, tdsLedgerId: 'tds', ledgerAllocations: [{ ledgerId: 'rent', amount: 60 }, { ledgerId: 'travel', amount: 40 }] }, { id: 2, companyId, direction: 'IN', ledgerAccountId: 'srv-bank', amount: 50, ledgerAllocations: [{ ledgerId: 'sales', amount: 50 }] }] };
  expect(total(db, 'rent')).toBe(60);
  expect(total(db, 'travel')).toBe(40);
  expect(total(db, 'sales')).toBe(-50);
  expect(total(db, 'tds')).toBe(-10);
  expect(total(db, 'bank')).toBe(-40);
});
it('uses authoritative posted journal lines in place of the document fallback', () => {
  const db = { ...base, expenses: [{ id: 1, backendDocId: 'srv-exp', companyId, vendorId: 2, taxableTotal: 100 }], postedLedgerEntries: [{ id: 'entry', companyId, date: '2026-12-10', sourceDocType: 'EXPENSE', sourceDocId: 'srv-exp', status: 'POSTED', lines: [{ ledgerAccountId: 'srv-rent', debit: 100 }, { ledgerAccountId: 'ap', credit: 90, partyId: 'srv-vendor' }, { ledgerAccountId: 'tds', credit: 10 }] }] };
  expect(total(db, 'rent')).toBe(100);
  expect(total(db, 'vendor')).toBe(-90);
  expect(total(db, 'tds')).toBe(-10);
});
it('keeps original and reversal entries so the audited bank movement nets to zero', () => {
  const doc = { id: 1, backendPaymentId: 'srv-pay', companyId, vendorId: 2, amount: 100, direction: 'OUT', status: 'Reversed', ledgerAccountId: 'srv-bank' };
  const entry = { companyId, sourceDocType: 'PAYMENT', sourceDocId: 'srv-pay', status: 'REVERSED', lines: [{ ledgerAccountId: 'ap', debit: 100 }, { ledgerAccountId: 'srv-bank', credit: 100 }] };
  const reversal = { ...entry, status: 'POSTED', lines: [{ ledgerAccountId: 'ap', credit: 100 }, { ledgerAccountId: 'srv-bank', debit: 100 }] };
  const db = { ...base, payments: [doc], postedLedgerEntries: [entry, reversal] };
  expect(total(db, 'bank')).toBe(0);
  expect(total(db, 'vendor')).toBe(0);
});
it('resolves hydrated bank-book and contra entries through both account IDs', () => {
  const db = { ...base, bankTransactions: [{ id: 1, companyId, serverLedgerAccountId: 'srv-bank', serverContraLedgerAccountId: 'cash', direction: 'OUT', amount: 75 }] };
  expect(total(db, 'bank')).toBe(-75);
  expect(total(db, 'cash')).toBe(75);
});

it('splits local purchase and expense withholding into TDS and excludes pending cash entries', () => {
  const db = { ...base, bills: [{ id: 1, companyId, vendorId: 2, subtotal: 100, tdsAmount: 10 }], expenses: [{ id: 2, companyId, vendorId: 2, taxableTotal: 50, tdsAmount: 5, lines: [{ ledgerId: 'rent', amount: 50 }] }], payments: [{ id: 3, companyId, direction: 'OUT', status: 'Pending', ledgerAccountId: 'srv-bank', amount: 999, ledgerAllocations: [{ ledgerId: 'rent', amount: 999 }] }] };
  expect(total(db, 'buy')).toBe(100);
  expect(total(db, 'rent')).toBe(50);
  expect(total(db, 'vendor')).toBe(-135);
  expect(total(db, 'tds')).toBe(-15);
  expect(total(db, 'bank')).toBe(0);
});

it('links a legacy invoice to its exact customer name rather than a recycled numeric party ID', () => {
 const doc={id:1,companyId,backendInvoiceId:'legacy',hydratedFromServer:true,customerId:'1',customerName:'XYZ'};
 const db={...base,customers:[{id:1,companyId,name:'Different customer',accountId:'ar'},{id:3,companyId,name:'XYZ',accountId:'customer'}],invoices:[doc],postedLedgerEntries:[{id:'legacy-entry',companyId,sourceDocType:'INVOICE',sourceDocId:'legacy',lines:[{ledgerAccountId:'ar',partyId:'1',debit:100},{ledgerAccountId:'sales',credit:100}]}]};
 expect(total(db,'customer')).toBe(100);
 expect(total(db,'ar')).toBe(0);
});
it('includes imported journals and missing-document source postings once across all read models',()=>{
 const entry={id:'import-1',companyId,sourceDocType:'IMPORT_JOURNAL',entryNo:'IMP-1',lines:[{ledgerAccountId:'srv-rent',debit:100},{ledgerAccountId:'srv-bank',credit:100}]};
 const db={...base,postedLedgerEntries:[entry,entry,{...entry,id:'missing-sale',sourceDocType:'INVOICE',sourceDocId:'outside-active-location',sourcePartyName:'XYZ',lines:[{ledgerAccountId:'ar',debit:200},{ledgerAccountId:'sales',credit:200}]}],journalEntries:[{id:5,companyId,backendEntryId:'import-1',lines:[{accountId:'rent',debit:100},{accountId:'bank',credit:100}]}]};
 expect(total(db,'rent')).toBe(100);
 expect(total(db,'bank')).toBe(-100);
 expect(total(db,'customer')).toBe(200);
 expect(total(db,'sales')).toBe(-200);
});
