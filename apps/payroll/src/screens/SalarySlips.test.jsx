import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import SalarySlips, { DeductionNote } from './SalarySlips';
import { listSalarySlips } from '../api/payrollSlips';

vi.mock('../api/payrollSlips', () => ({ listSalarySlips: vi.fn(), getSalarySlip: vi.fn(), getSlipYearToDate: vi.fn() }));

it('keeps calculated pay, payable balances and confirmed payments in their own totals and tabs', async () => {
  vi.mocked(listSalarySlips).mockResolvedValue([
    { id: 'draft', number: 'DRAFT-001', employee: { name: 'New joiner' }, netPay: 15322, payment: { state: 'CALCULATED' } },
    { id: 'owed', number: 'OWED-001', employee: { name: 'Full month' }, netPay: 25000, payment: { state: 'OWED' } },
    { id: 'paid', number: 'PAID-001', employee: { name: 'Paid employee' }, netPay: 1200, payment: { state: 'PAID' } },
    { id: 'pending', number: 'BANK-001', employee: { name: 'Awaiting bank' }, netPay: 3000, payment: { state: 'IN_PAYMENT' } },
  ]);
  const user = userEvent.setup();
  render(<SalarySlips />);
  const table = await screen.findByRole('table');
  expect(within(table).getByText('In payment')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '₹25,000.00 net ready to pay' }));
  expect(within(table).getByText('OWED-001')).toBeVisible();
  expect(within(table).queryByText('DRAFT-001')).toBeNull();
  expect(within(table).queryByText('BANK-001')).toBeNull();
  await user.click(screen.getByRole('button', { name: '₹15,322.00 calculated net pay' }));
  expect(within(table).getByText('DRAFT-001')).toBeVisible();
  expect(within(table).queryByText('OWED-001')).toBeNull();
});

it('says what moved to next month and why', () => {
  render(<DeductionNote note={{ percent: 50, wages: 20000, limit: 10000, reason: 'LIMIT', total: 4000, carried: [{ label: 'Loan Recovery', amount: 4000 }] }} />);
  expect(screen.getByText('Moved to next month')).toBeInTheDocument();
  expect(screen.getByText('Loan Recovery')).toBeInTheDocument();
  expect(screen.getByText(/up to 50% of wages/)).toBeInTheDocument();
});

it('words it differently when net pay ran out before the limit', () => {
  render(<DeductionNote note={{ percent: 50, wages: 1000, limit: 500, reason: 'NET_PAY', total: 100, carried: [{ label: 'Advance', amount: 100 }] }} />);
  expect(screen.getByText(/nothing left to take it from/)).toBeInTheDocument();
});

it('shows nothing when nothing moved', () => {
  const { container } = render(<DeductionNote note={null} />);
  expect(container).toBeEmptyDOMElement();
});

it('F6: when other deductions alone pass the share, it says so rather than naming a smaller figure as what was held', () => {
  render(<DeductionNote note={{ percent: 50, wages: 15000, limit: 7500, counted: 7800, reason: 'LIMIT', total: 8000, carried: [{ label: 'Advance recovery', amount: 3000 }, { label: 'Salary advance', amount: 5000 }] }} />);
  expect(screen.getByText(/other deductions already came to ₹7,800(\.00)?, so none was taken this month/)).toBeInTheDocument();
  expect(screen.queryByText(/held to/)).toBeNull();
});

it('QA retest: a leaver has no next payslip, so the rest goes to the full and final', () => {
  render(<DeductionNote leaving note={{ percent: 50, wages: 20000, limit: 10000, counted: 2000, reason: 'LIMIT', total: 4000, carried: [{ label: 'Loan Recovery', amount: 4000 }] }} />);
  expect(screen.getByText(/The rest goes to their full and final settlement\./)).toBeInTheDocument();
  expect(screen.queryByText(/next month/)).toBeNull();
});
