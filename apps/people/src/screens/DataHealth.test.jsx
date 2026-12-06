import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { getDataHealth } from '@ui/personnel/api';
import { DataHealth } from './DataHealth';

vi.mock('@ui/personnel/api', () => ({
  getDataHealth: vi.fn(), getHeadcount: vi.fn().mockResolvedValue(null),
  markFullDaysPaid: vi.fn(), snoozeHealthCheck: vi.fn(), unmarkFullDaysPaid: vi.fn(), unsnoozeHealthCheck: vi.fn(),
}));

it('opens employee transfer, Payroll setup and reader remediation in the current company', async () => {
  getDataHealth.mockResolvedValue({ blocking: 1, employees: 2, checks: [
    { id: 'no-department', area: 'People', title: 'No department', severity: 'TIDY_UP', screen: 'transfer', count: 1, people: [{ id: 'e1', name: 'Asha' }] },
    { id: 'shared-bank', area: 'Payroll', title: 'Duplicate bank accounts', severity: 'BLOCKS_PAYROLL', screen: 'assignments', count: 2, people: [{ id: 'e1', name: 'Asha' }, { id: 'e2', name: 'Ravi' }] },
    { id: 'no-reader-id', area: 'Attendance', title: 'No reader ID', severity: 'FIX_SOON', screen: 'idMapping', count: 1, people: [{ id: 'e2', name: 'Ravi' }] },
  ] });
  const openScreen = vi.fn();
  const openApp = vi.fn();
  render(<DataHealth openScreen={openScreen} openApp={openApp} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fix in People' }));
  expect(openScreen).toHaveBeenCalledWith('employee', { id: 'e1', action: 'transfer' });
  const bank = within(screen.getByRole('region', { name: 'Duplicate bank accounts' }));
  fireEvent.click(bank.getByRole('button', { name: 'Fix in Payroll' }));
  expect(openApp).toHaveBeenCalledWith('payroll', 'assignments', {});
  expect(bank.getByRole('link', { name: 'Open Payroll for Ravi' }).getAttribute('href')).toContain('open=assignments&employeeId=e2&tab=details');
  fireEvent.click(screen.getByRole('button', { name: 'Fix in Attendance' }));
  expect(openApp).toHaveBeenCalledWith('attendance', 'idMapping', {});
});
