import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import SalaryAssignments from './SalaryAssignments';
import { listAssignments, listEmployees } from '../api/payrollPeople';
import { listSalaryStructures } from '../api/payrollStructures';

vi.mock('@ui/utils/dates', async (original) => ({ ...(await original()), todayIst: () => '2026-12-04' }));
vi.mock('../api/payrollPeople', () => ({ listAssignments: vi.fn(), listEmployees: vi.fn(), createEmployee: vi.fn(), updateEmployee: vi.fn(), createAssignment: vi.fn(), checkMinimumWage: vi.fn() }));
vi.mock('../api/payrollStructures', () => ({ listSalaryStructures: vi.fn() }));

it('excludes future salaries from current roster totals and labels both future history rows scheduled', async () => {
  const applicable = { id: 'applicable', employeeId: 'current', structureId: 'monthly', effectiveFrom: '2026-11-01', effectiveTo: '2026-12-31', annualCtc: 240000, monthlyCtc: 20000, status: 'SUPERSEDED' };
  const first = { id: 'first', employeeId: 'joiner', structureId: 'monthly', effectiveFrom: '2027-01-01', effectiveTo: '2027-01-31', annualCtc: 300000, monthlyCtc: 25000, status: 'SUPERSEDED' };
  const next = { id: 'next', employeeId: 'joiner', structureId: 'monthly', effectiveFrom: '2027-02-01', annualCtc: 360000, monthlyCtc: 30000, status: 'ACTIVE' };
  vi.mocked(listEmployees).mockResolvedValue({ employees: [
    { id: 'joiner', name: 'Future hire', status: 'ACTIVE', dateOfJoining: '2027-01-01' },
    { id: 'current', name: 'Existing employee', status: 'ACTIVE', dateOfJoining: '2026-11-01' },
  ] });
  vi.mocked(listSalaryStructures).mockResolvedValue([{ id: 'monthly', name: 'Monthly structure' }]);
  vi.mocked(listAssignments).mockImplementation(async ({ employeeId }) => employeeId === 'joiner' ? [next, first] : [applicable, first]);
  const user = userEvent.setup();
  render(<SalaryAssignments />);
  const row = (await screen.findByText('Future hire')).closest('tr');
  expect(within(row).getByText('Joining soon')).toBeVisible();
  expect(within(row).getByText('Scheduled 1 Jan 2027')).toBeVisible();
  expect(within(row).queryByText('₹25,000.00')).toBeNull();
  expect(screen.getByLabelText('Figures')).toHaveTextContent('₹20,000.00');
  await user.click(within(row).getByText('Future hire'));
  const history = await screen.findByText('Salary history');
  expect(within(history.closest('.space-y-4')).getAllByText('Scheduled')).toHaveLength(2);
});
