import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InvoiceDetailPage from './InvoiceDetailPage';
vi.mock('./InvoicePreview', () => ({ default: () => <div>Invoice document</div> }));
vi.mock('./InvoiceJournal', () => ({ default: () => <div>Invoice journal</div> }));
vi.mock('../../components/DocumentActivityDrawer', () => ({ default: ({ documentId, embedded }) => <aside aria-label="Activity log">{embedded ? documentId : 'drawer'}</aside> }));
vi.mock('../../components/EntryAttachments', () => ({ default: ({ entityId }) => <div>Attachments for {entityId}</div> }));
import { PermissionContext } from '../../permissions/context';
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

it('honors Viewer permissions for edit and receipt actions while keeping preview actions available', () => {
  const onEdit = vi.fn();
  const onReceipt = vi.fn();
  render(<PermissionContext.Provider value={{
    loading: false,
    permissions: new Set(['SALES::Invoices::VIEW']),
    can: (permission) => permission === 'SALES::Invoices::VIEW',
  }}>
    <InvoiceDetailPage invoice={{ id: 10, number: 'INV-10' }} db={{}} currentCompany={{ id: 2 }}
      status="Unpaid" onEdit={onEdit} onReceipt={onReceipt} actions={<button type="button">Print</button>} />
  </PermissionContext.Provider>);
  for (const name of ['Edit', 'Record receipt']) {
    const button = screen.getByRole('button', { name });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
  }
  expect(onEdit).not.toHaveBeenCalled();
  expect(onReceipt).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
});

it('opens an in-scope source order and explains a reference whose order is unavailable', () => {
  const invoice = { id: 10, companyId: 2, number: 'INV-10', refNo: 'SO-1', sourceSalesOrderBackendId: 'server-so-1' };
  const order = { id: 1, companyId: 2, backendDocId: 'server-so-1', number: 'SO-1', items: [] };
  const permissions = { loading: false, permissions: new Set(['SALES::Sales Orders::VIEW']),
    can: (key) => key === 'SALES::Sales Orders::VIEW' };
  const view = (salesOrders) => <PermissionContext.Provider value={permissions}>
    <InvoiceDetailPage invoice={invoice} db={{ salesOrders }} currentCompany={{ id: 2 }} status="Unpaid" />
  </PermissionContext.Provider>;
  const { rerender } = render(view([order]));
  fireEvent.click(screen.getByRole('button', { name: 'Open sales order SO-1' }));
  expect(screen.getByRole('dialog', { name: 'Sales order SO-1' })).toBeInTheDocument();
  rerender(view([{ ...order, companyId: 3 }]));
  expect(screen.getByText('Sales order SO-1 is unavailable in this scope.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Open sales order SO-1' })).toBeNull();
});
