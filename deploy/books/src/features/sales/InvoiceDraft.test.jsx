import { setAccessToken } from '../../api/accessToken';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  createInvoiceApi: vi.fn(async (payload) => ({ ...payload, id: 'invoice-server' })),
  updateInvoiceApi: vi.fn(async (id, payload) => ({ ...payload, id })),
  updateInvoiceStatusApi: vi.fn(async (id, payload) => ({ ...payload, id })),
}));

vi.mock('../../api/invoices', () => api);
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('../../api/purchaseDocs', async (importOriginal) => ({ ...await importOriginal(), hasApiSession: () => false }));
vi.mock('../../api/dimensions', async (importOriginal) => ({ ...await importOriginal(), listDimensionOptions: vi.fn(async () => ({})) }));

import { InvoiceForm } from './index';

const company = { id: 1, name: 'Trading Co', state: 'Karnataka' };
const branch = { id: 'branch-1', companyId: 1, name: 'Main' };
const warehouse = { id: 'warehouse-1', companyId: 1, branchId: branch.id, name: 'Main Store' };
const source = {
  companyId: 1,
  status: 'Draft',
  number: 'QA-DRAFT-INVOICE',
  date: '2026-06-01',
  dueDate: '2026-07-01',
  warehouseId: warehouse.id,
  customerId: '7',
  refNo: 'SO-1',
  sourceSalesOrderId: 4,
  sourceSalesOrderBackendId: 'sales-order-server',
  items: [{ itemId: '11', rate: 111, quantity: 1, gstRate: 0 }],
};
const db = {
  companies: [company],
  customers: [{ id: 7, companyId: 1, name: 'QA Example Buyer' }],
  items: [{ id: 11, companyId: 1, name: 'QA consulting', type: 'service', sellingPrice: 111 }],
  estimates: [], deliveryChallans: [], invoices: [], warehouses: [warehouse], branches: [branch],
};

const renderInvoice = (draft) => {
  const setDb = vi.fn();
  render(<InvoiceForm db={{ ...db, invoices: draft.id ? [draft] : [] }} setDb={setDb}
    currentCompany={company} initialData={draft} defaultWarehouseId={warehouse.id}
    warehouses={[warehouse]} branches={[branch]} />);
  return setDb;
};

describe('sales invoice draft lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setAccessToken('test-session');
    localStorage.setItem('activeOrgId', 'org-1');
  });

  it.each(['click', 'Enter'])('saves a sales order conversion as Draft with %s', async (activation) => {
    const user = userEvent.setup();
    const setDb = renderInvoice(source);
    const draft = screen.getByRole('button', { name: 'Save Draft' });
    if (activation === 'Enter') {
      draft.focus();
      await user.keyboard('{Enter}');
    } else {
      await user.click(draft);
    }
    expect(api.createInvoiceApi).toHaveBeenCalledWith(expect.objectContaining({
      status: 'Draft', sourceSalesOrderId: 'sales-order-server', total: 111,
    }));
    expect(api.updateInvoiceStatusApi).not.toHaveBeenCalled();
    expect(setDb.mock.lastCall[0].invoices).toEqual([expect.objectContaining({
      status: 'Draft', backendInvoiceId: 'invoice-server', sourceSalesOrderId: 4,
    })]);
  });

  it('saves edits with Ctrl+S and posts only with the explicit Finalize Invoice action', async () => {
    const user = userEvent.setup();
    const setDb = renderInvoice({ ...source, id: 9, backendInvoiceId: 'invoice-server' });
    fireEvent.focus(screen.getByLabelText('Rate for line 1'));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Rate for line 1' }), { target: { value: '225' } });
    fireEvent.change(screen.getByDisplayValue('SO-1'), { target: { value: 'QA-EDIT-225' } });
    screen.getByRole('button', { name: 'Save Draft' }).focus();
    await user.keyboard('{Control>}s{/Control}');
    expect(api.updateInvoiceApi).toHaveBeenLastCalledWith('invoice-server', expect.objectContaining({
      status: 'Draft', refNo: 'QA-EDIT-225', total: 225,
    }));
    expect(setDb.mock.lastCall[0].invoices[0]).toMatchObject({ status: 'Draft', refNo: 'QA-EDIT-225', total: 225 });
    expect(api.updateInvoiceStatusApi).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Finalize Invoice' }));
    expect(api.updateInvoiceStatusApi).toHaveBeenCalledTimes(1);
    expect(api.updateInvoiceStatusApi).toHaveBeenCalledWith('invoice-server', { status: 'Unpaid' });
    expect(api.createInvoiceApi).not.toHaveBeenCalled();
    expect(setDb.mock.lastCall[0].invoices).toEqual([expect.objectContaining({ id: 9, status: 'Unpaid' })]);
  });
});
