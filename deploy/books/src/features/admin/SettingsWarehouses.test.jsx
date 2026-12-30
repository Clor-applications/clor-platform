import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { SettingsWarehouses } from './SettingsWarehouses';
import { updateWarehouse } from '../../api/admin';

vi.mock('../../api/admin', () => ({
  listBranches: async () => ({ branches: [{ id: 'b', branchName: 'North', branchType: 'TRADING' }] }),
  listWarehouses: async () => ({ warehouses: [{ id: 'wh', branchId: 'b', code: 'NS', name: 'North Store', city: 'Bengaluru' }] }),
  updateWarehouse: vi.fn(async (_, id, data) => ({ warehouse: { ...data, id } })),
}));

it('uses the same warehouse fields for view and edit, discards cancelled changes and saves once', async () => {
  const { container } = render(<SettingsWarehouses orgId="org" company={{ id: 1 }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'North Store' }));
  const fields = container.querySelector('.location-body');
  expect(fields.disabled).toBe(true);
  expect(within(fields).getByDisplayValue('Bengaluru')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(fields.disabled).toBe(false);
  const name = within(fields).getByLabelText(/Warehouse Name/);
  fireEvent.change(name, { target: { value: 'Discarded' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(name.value).toBe('North Store');
  expect(updateWarehouse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.change(name, { target: { value: 'North Depot' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByRole('button', { name: 'North Depot' })).toBeTruthy();
  expect(fields.disabled).toBe(true);
  expect(updateWarehouse).toHaveBeenCalledTimes(1);
});
