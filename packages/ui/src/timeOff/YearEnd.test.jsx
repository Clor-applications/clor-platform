import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import YearEnd from './YearEnd';
import { getYearEnd } from './api';

vi.mock('./api', () => ({
  getLeaveSettings: vi.fn().mockResolvedValue(null), getYearEnd: vi.fn(), periodChoices: vi.fn(), thisYear: () => 2026,
  daysText: (n) => String(n), runYearEnd: vi.fn(), undoYearEnd: vi.fn(),
}));

it('hides Paid out on employee cards when the column preference is turned off', async () => {
  getYearEnd.mockResolvedValue({
    ended: true, period: { label: '2025', to: '2025-12-31' }, totals: { carry: 3, payOut: 2, lapse: 4 }, runs: [],
    rows: [{ employeeId: 'e1', leaveTypeId: 'lt1', name: 'Asha', leaveType: 'Annual', closing: 7, carry: 3, payOut: 2, lapse: 4 }],
  });
  render(<YearEnd />);
  const cards = await screen.findByRole('list', { name: 'Year end by person' });
  expect(cards).toHaveTextContent('Paid out 2');
  fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Columns' })).getByRole('checkbox', { name: 'Paid out' }));
  expect(cards).not.toHaveTextContent('Paid out');
  expect(cards).toHaveTextContent('Carries forward 3');
  expect(screen.queryByRole('columnheader', { name: 'Paid out' })).toBeNull();
});
