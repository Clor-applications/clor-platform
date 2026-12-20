import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InvoiceDetailPage from './InvoiceDetailPage';
vi.mock('./InvoicePreview', () => ({ default: () => <div>Invoice document</div> }));
vi.mock('./InvoiceJournal', () => ({ default: () => <div>Invoice journal</div> }));
vi.mock('../../components/DocumentActivityDrawer', () => ({ default: ({ documentId, embedded }) => <aside aria-label="Activity log">{embedded ? documentId : 'drawer'}</aside> }));
vi.mock('../../components/EntryAttachments', () => ({ default: ({ entityId }) => <div>Attachments for {entityId}</div> }));
vi.mock('../../permissions/ActionGuard', () => ({ PermissionButton: ({ perm: _perm, ...props }) => <button {...props}/> }));
describe('Invoice detail page', () => {
 it('opens as a page with linked payments, document tabs and the correct activity target', () => {
  const back = vi.fn();
  render(<InvoiceDetailPage invoice={{ id: 10, backendInvoiceId: 'server-invoice-10', number: 'INV-10', customerId: 3, date: '2026-12-05' }}
    db={{ customers: [{ id: 3, name: 'Customer A' }], payments: [{ id: 1, companyId: 2, voucherType: 'receipt', number: 'R-1', date: '2026-12-05', allocations: [{ voucherType: 'invoice', voucherId: 10, amount: 100 }] }, { id: 2, companyId: 2, number: 'R-other', allocations: [{ voucherId: 99, amount: 50 }] }] }} currentCompany={{ id: 2 }} status="Unpaid" onBack={back}/>);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('heading', { name: 'INV-10' })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Activity log' }).textContent).toBe('server-invoice-10');
  fireEvent.click(screen.getByRole('button', { name: 'Receipts', exact: true }));
  expect(screen.getByText('R-1')).toBeTruthy();
  expect(screen.queryByText('R-other')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Attachments', exact: true }));
  expect(screen.getByText('Attachments for 10')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Journal entry', exact: true }));
  expect(screen.getByText('Invoice journal')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to invoices' }));
  expect(back).toHaveBeenCalledOnce();
 });
});
