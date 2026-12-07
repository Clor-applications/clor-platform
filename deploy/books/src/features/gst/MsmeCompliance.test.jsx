import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MsmeComplianceWorkspace } from '../../App';

const masters = vi.hoisted(() => ({
  listOrgMasters: vi.fn(),
  createOrgMaster: vi.fn(),
  updateOrgMaster: vi.fn(),
}));
vi.mock('../../api/masters', async (original) => ({ ...await original(), ...masters }));
vi.mock('../../api/purchaseDocs', async (original) => ({ ...await original(), hasApiSession: () => true }));

const company = { id: 1, name: 'QA Company' };
const props = { currentCompany: company, db: {}, setDb: vi.fn() };
let rates;

beforeEach(() => {
  rates = [];
  masters.listOrgMasters.mockImplementation(async () => ({ masters: rates }));
  masters.createOrgMaster.mockImplementation(async (kind, name, data) => {
    const master = { id: 'bank-rate-1', kind, name, data };
    rates = [master];
    return { master };
  });
  masters.updateOrgMaster.mockImplementation(async (id, payload) => {
    const master = { ...rates.find((rate) => rate.id === id), ...payload };
    rates = [master];
    return { master };
  });
});

it('rejects a blank rate, reloads a saved rate, and corrects the same effective date', async () => {
  const first = render(<MsmeComplianceWorkspace {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Bank rates' }));
  const add = await screen.findByRole('button', { name: 'Add' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(masters.createOrgMaster).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Applicable from'), { target: { value: '2026-12-04' } });
  fireEvent.change(screen.getByLabelText('RBI Bank Rate (%)'), { target: { value: '5.5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(masters.createOrgMaster).toHaveBeenCalledWith('MSME_BANK_RATE', '2026-12-04', { bankRate: 5.5 }));
  expect(await screen.findByRole('cell', { name: '5.50%' })).toBeVisible();
  first.unmount();

  render(<MsmeComplianceWorkspace {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Bank rates' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Correct rate' }));
  expect(screen.getByLabelText('Applicable from')).toHaveValue('2026-12-04');
  expect(screen.getByLabelText('Applicable from')).toHaveAttribute('readonly');
  fireEvent.change(screen.getByLabelText('RBI Bank Rate (%)'), { target: { value: '5.75' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(masters.updateOrgMaster).toHaveBeenCalledWith('bank-rate-1', { data: { bankRate: 5.75 } }));
  expect(await screen.findByRole('cell', { name: '5.75%' })).toBeVisible();
  expect(screen.queryByRole('cell', { name: '5.50%' })).toBeNull();
});

it('shows the vendor bill when a refreshed party is linked by its server ID', () => {
  const db = {
    vendors: [{ id: 84, companyId: 1, backendPartyId: 'qa-vendor', name: 'QA Vendor', msmeNumber: 'UDYAM-QA-01', msmeRegistered: true }],
    bills: [{ companyId: 1, partyId: 'qa-vendor', date: '2026-10-01', status: 'Unpaid', number: 'BILL-QA-1', total: 13 }],
  };
  render(<MsmeComplianceWorkspace {...props} db={db} />);
  const row = screen.getByRole('cell', { name: 'BILL-QA-1' }).closest('tr');
  expect(within(row).getByText('QA Vendor')).toBeVisible();
  expect(within(row).getByText('UDYAM-QA-01')).toBeVisible();
});
