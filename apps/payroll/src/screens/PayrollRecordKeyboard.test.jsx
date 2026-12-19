import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import PayrollLoans from './PayrollLoans';
import FinalSettlements from './FinalSettlements';
import { getPayrollLoan, listPayrollLoans } from '../api/payrollLoans';
import { listSettlements } from '../api/payrollSettlements';

vi.mock('../api/payrollLoans', () => ({ listPayrollLoans: vi.fn(), getPayrollLoan: vi.fn(), createPayrollLoan: vi.fn(), previewLoanSchedule: vi.fn(), approvePayrollLoan: vi.fn(), setInstallmentAction: vi.fn(), cancelPayrollLoan: vi.fn() }));
vi.mock('../api/payrollSettlements', () => ({ listSettlements: vi.fn(), approveSettlement: vi.fn(), cancelSettlement: vi.fn(), closeSettlementSources: vi.fn(), markSettlementPaid: vi.fn(), recalculateSettlement: vi.fn(), releaseSettlementHold: vi.fn(), startSettlement: vi.fn(), updateSettlement: vi.fn() }));
vi.mock('../api/payrollPeople', () => ({ listEmployees: vi.fn().mockResolvedValue({ employees: [] }) }));
vi.mock('../api/payrollComponents', () => ({ listSalaryComponents: vi.fn().mockResolvedValue([]) }));
vi.mock('../api/payrollCalendar', () => ({ listPayrollPeriods: vi.fn().mockResolvedValue([]) }));

it('opens a loan by keyboard and returns focus to its register action', async () => {
  const loan = {
    id: 'l1', number: 'LN-2026-0001', employeeName: 'Employee', status: 'DRAFT', installments: [],
    repaymentPreview: { recoveryStartPeriodName: 'June payroll', total: 1000, installments: [
      { sequence: 1, periodName: 'June payroll', dueDate: '2026-06-30', dueAmount: 333.33 },
      { sequence: 2, periodName: 'July payroll', dueDate: '2026-07-31', dueAmount: 333.33 },
      { sequence: 3, periodName: 'August payroll', dueDate: '2026-08-31', dueAmount: 333.34 },
    ] },
  };
  vi.mocked(listPayrollLoans).mockResolvedValue([loan]);
  vi.mocked(getPayrollLoan).mockResolvedValue(loan);
  const user = userEvent.setup();
  render(<PayrollLoans />);
  const action = await screen.findByRole('button', { name: 'Open loan LN-2026-0001' });
  action.focus();
  await user.keyboard('{Enter}');
  const back = await screen.findByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();
  expect(screen.getByRole('heading', { name: 'Repayment schedule preview' })).toBeVisible();
  expect(screen.getByText('Recovery starts in June payroll.')).toBeVisible();
  const final = screen.getByRole('row', { name: /August payroll/ });
  expect(final).toHaveTextContent('31 Aug 2026');
  expect(final).toHaveTextContent('₹333.34');
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('button', { name: 'Open loan LN-2026-0001' })).toHaveFocus();
});

it('opens a draft settlement by keyboard and returns focus on Escape', async () => {
  vi.mocked(listSettlements).mockResolvedValue({ waiting: [], settlements: [{ id: 's1', employeeName: 'Employee', status: 'DRAFT', leavingDate: '2026-12-04', dueDate: '2026-12-06', netPayable: 100, lines: [] }] });
  const user = userEvent.setup();
  render(<FinalSettlements />);
  const action = await screen.findByRole('button', { name: 'Open settlement for Employee' });
  action.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('dialog', { name: 'Full & final · Employee' })).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(action).toHaveFocus());
});
