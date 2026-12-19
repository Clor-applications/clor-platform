import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SalaryRevisions from './SalaryRevisions';
import { listEmployees } from '../api/payrollPeople';
import { listSalaryStructures } from '../api/payrollStructures';
import { listSalaryRevisions, previewRevisionImpact } from '../api/payrollRevisions';

vi.mock('@ui/utils/dates', async (original) => ({ ...(await original()), todayIst: () => '2026-12-04' }));
vi.mock('../api/payrollPeople', () => ({ listEmployees: vi.fn() }));
vi.mock('../api/payrollStructures', () => ({ listSalaryStructures: vi.fn() }));
vi.mock('../api/payrollRevisions', () => ({ listSalaryRevisions: vi.fn(), getSalaryRevision: vi.fn(), createSalaryRevision: vi.fn(), previewRevisionImpact: vi.fn(), submitRevisionForReview: vi.fn(), approveSalaryRevision: vi.fn(), rejectSalaryRevision: vi.fn(), applySalaryRevision: vi.fn() }));

it('opens the People handoff on the employee’s joining day and marks an earlier entry invalid', async () => {
  vi.mocked(listEmployees).mockResolvedValue({ employees: [{ id: 'e1', name: 'Future hire', dateOfJoining: '2026-12-10' }] });
  vi.mocked(listSalaryStructures).mockResolvedValue([{ id: 'monthly', name: 'Monthly structure' }]);
  vi.mocked(listSalaryRevisions).mockResolvedValue([]);
  render(<SalaryRevisions params={{ new: 'e1' }} />);
  const date = await screen.findByLabelText('In effect from');
  expect(date).toHaveValue('2026-12-10');
  expect(date).toHaveAttribute('min', '2026-12-10');
  fireEvent.change(date, { target: { value: '2026-12-09' } });
  expect(date).toHaveAttribute('aria-invalid', 'true');
  expect(date).toHaveAccessibleDescription('Choose 10 Dec 2026 or a later date.');
  expect(screen.getByRole('button', { name: 'Create as draft' })).toBeDisabled();
  expect(previewRevisionImpact).not.toHaveBeenCalled();
});
