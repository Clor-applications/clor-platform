import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import TransactionDetailPage from './TransactionDetailPage';
vi.mock('../features/purchase/BillPreview', () => ({ default: () => <p>Bill paper</p> }));
vi.mock('../features/expenses/ExpenseVoucher', () => ({ default: () => <p>Expense paper</p> }));
vi.mock('../features/payments/ReceiptVoucher', () => ({ default: () => <p>Receipt paper</p> }));
vi.mock('./DocumentPrintView', () => ({ default: ({ docTitle }) => <p>{docTitle}</p> }));
vi.mock('./EntryAttachments', () => ({ default: ({ entityType, entityId }) => <p>Attachments {entityType} {entityId}</p> }));
vi.mock('./DocumentActivityDrawer', () => ({ default: ({ documentType, documentId }) => <aside aria-label="Activity records">{documentType}:{documentId}</aside> }));
vi.mock('../permissions/ActionGuard', () => ({ PermissionButton: ({ permission: _permission, ...props }) => <button {...props}/> }));
const company = { id: 1, name: 'Company' };
const db = { companies: [company], customers: [{ id: 5, name: 'Customer' }], vendors: [{ id: 5, name: 'Vendor' }], chartOfAccounts: [], payments: [] };
describe.each([
 ['bill', 'Purchase bill', 'Payments'], ['expense', 'Expense', 'Payments'],
 ['creditNote', 'Sales return', 'Settlements'], ['debitNote', 'Purchase return', 'Settlements'],
 ['receipt', 'Receipt', 'Allocations'], ['payment', 'Payment', 'Allocations'],
])('%s detail page', (type, label, settlement) => {
 it('has a clean header, correct tabs and document-specific attachments and activity', () => {
  const back = vi.fn();
  render(<TransactionDetailPage document={{ id: 2, number: 'DOC-2', backendDocId: 'server-2', customerId: 5, vendorId: 5, total: 100, subtotal: 100, amount: 100, date: '2026-12-05' }} documentType={type} db={db} currentCompany={company} onBack={back}/>);
  expect(screen.queryByRole('dialog')).toBeNull();
  const header = screen.getByRole('heading', { name: 'DOC-2' }).closest('header');
  expect(within(header).queryByText('Customer')).toBeNull();
  expect(within(header).queryByText('Vendor')).toBeNull();
  const nav = screen.getByRole('navigation', { name: 'Document sections' });
  expect(within(nav).getAllByRole('button').map(button => button.textContent)).toEqual([label, 'Journal entry', settlement, 'Attachments', 'Activity log']);
  fireEvent.click(within(nav).getByRole('button', { name: 'Journal entry' }));
  expect(screen.getByRole('table')).toBeTruthy();
  fireEvent.click(within(nav).getByRole('button', { name: settlement, exact: true }));
  expect(screen.getByText(`No linked ${settlement.toLowerCase()} recorded.`)).toBeTruthy();
  fireEvent.click(within(nav).getByRole('button', { name: 'Attachments' }));
  expect(screen.getByText(`Attachments ${type} 2`)).toBeTruthy();
  fireEvent.click(within(nav).getByRole('button', { name: 'Activity log' }));
  expect(screen.getByRole('complementary', { name: 'Activity records' }).textContent).toBe(`${type}:server-2`);
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  expect(back).toHaveBeenCalledOnce();
 });
});
