import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StockTransfersList } from './StockTransferModule';
import { confirmStockTransferReceipt } from './useStockSync';
import { notify } from '../../components/ui/notify';

vi.mock('./useStockSync', () => ({ confirmStockTransferReceipt: vi.fn(), deleteStockDocOnServer: vi.fn() }));
vi.mock('../../components/ui/notify', () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() }, confirmDialog: vi.fn() }));
vi.mock('../../permissions/usePermissions', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('../../permissions/ActionGuard', () => ({
  PermissionButton: ({ children, onClick }) => <button onClick={onClick}>{children}</button>,
}));

const transfer = {
  id: 1, uid: 'local-transfer', number: 'WT-1', companyId: 1, date: '2026-12-12', status: 'Transferred Out',
  sourceWarehouseId: 'A', targetWarehouseId: 'B', lines: [{ itemId: 1, qty: 7 }],
};
function Host() {
  const [db, setDb] = useState({ items: [{ id: 1, companyId: 1, name: 'Notebook' }], stockTransfers: [transfer] });
  const [modal, openModal] = useState(null);
  return <>
    <StockTransfersList db={db} setDb={setDb} currentCompany={{ id: 1 }} openModal={openModal}
      warehouses={[{ id: 'A', name: 'Source' }, { id: 'B', name: 'Target' }]} unrestricted />
    {modal}
    <output data-testid="saved-status">{db.stockTransfers[0].status}</output>
  </>;
}

it('waits for durable receipt, keeps a failed transfer pending and accepts one retry', async () => {
  let finish;
  confirmStockTransferReceipt.mockRejectedValueOnce(new Error('Save failed'))
    .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
  const submit = screen.getByRole('button', { name: 'Confirm Receipt' });
  fireEvent.click(submit);
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Save failed'));
  expect(screen.getByTestId('saved-status')).toHaveTextContent('Transferred Out');
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(confirmStockTransferReceipt).toHaveBeenCalledTimes(2);
  expect(notify.success).not.toHaveBeenCalled();
  expect(screen.getByTestId('saved-status')).toHaveTextContent('Transferred Out');
  finish({ stored: { ...transfer, status: 'Transfer In' }, replayed: false });
  await waitFor(() => expect(screen.getByTestId('saved-status')).toHaveTextContent('Transfer In'));
  expect(notify.success).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Receive' })).toBeNull();
});
