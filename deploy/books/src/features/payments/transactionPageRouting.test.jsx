import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('../../components/TransactionDetailPage', () => ({ default: ({ document: doc, documentType, onBack }) => <section><h1>{documentType} full page {doc.number}</h1><button onClick={onBack}>Return to list</button></section> }));
import { BillsList, DebitNotesList } from '../purchase/index';
import { CreditNotesList } from '../sales/index';
import { ReceiptsTransactionsList, PaymentsTransactionsList } from '../payments/TransactionsList';
const company = { id: 1, name: 'Test company' };
const base = { id: 1, companyId: 1, number: 'DOC-1', customerName: 'Customer', vendorName: 'Vendor', customerId: 2, vendorId: 2, date: '2026-12-05', total: 100, amount: 100, subtotal: 100, status: 'Open', items: [] };
const db = { companies: [company], bills: [base], debitNotes: [base], creditNotes: [base], invoices: [], expenses: [], payments: [{ ...base, number: 'R-1', receiptNo: 'R-1', direction: 'IN', voucherType: 'receipt' }, { ...base, id: 2, number: 'P-1', paymentNo: 'P-1', direction: 'OUT', voucherType: 'payment' }], chartOfAccounts: [], customers: [], vendors: [], uoms: [], items: [], gstRates: [] };
describe.each([
 ['bill', BillsList, 'DOC-1'], ['debitNote', DebitNotesList, 'DOC-1'], ['creditNote', CreditNotesList, 'DOC-1'], ['receipt', ReceiptsTransactionsList, 'R-1'], ['payment', PaymentsTransactionsList, 'P-1'],
])('%s list navigation', (type, Component, number) => {
 it('opens a full page and returns to the list without a view modal', () => {
  const openModal = vi.fn();
  render(<Component db={db} currentCompany={company} setDb={() => {}} openModal={openModal}/>);
  const cell = screen.getByText(number);
  fireEvent.click(cell.closest('tr'));
  expect(screen.getByRole('heading', { name: `${type} full page ${number}` })).toBeTruthy();
  expect(openModal).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Return to list' }));
  expect(screen.getByText(number)).toBeTruthy();
 });
});
