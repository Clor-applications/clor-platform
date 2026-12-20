import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { addDaysIso, todayIst } from '@ui/utils/dates';
import { getRoster } from '../../../attendance/src/api/attendance';
import PeopleSchedule from './PeopleSchedule';

vi.mock('../../../attendance/src/screens/ScheduleCalendar', () => ({ default: () => <div>Monthly planner</div> }));
vi.mock('../../../attendance/src/api/attendance', () => ({ getRoster: vi.fn(), dayLabel: (day) => day }));

it('shows shift hours and drafts, clears old rows on date change, and retries only the chosen day', async () => {
  const roster = {
    rows: [
      { employeeId: 'a', name: 'Anu', cells: [{ kind: 'WORK', shiftId: 'm', name: 'Morning', draft: 'SHIFT' }] },
      { employeeId: 'b', name: 'Ram', cells: [{ kind: 'LEAVE', name: 'Morning', shiftId: 'm' }] },
    ],
    shifts: [{ id: 'm', startTime: '08:00', endTime: '16:00' }], total: 2, page: 1,
  };
  getRoster.mockResolvedValueOnce(roster).mockRejectedValueOnce({ status: 500 }).mockResolvedValueOnce({ ...roster, rows: [roster.rows[1]], total: 1 });
  render(<PeopleSchedule openScreen={vi.fn()} navItems={[{ key: 'shiftSwaps' }]} />);
  expect(screen.queryByText('Shift assignments')).toBeNull();
  expect(screen.getByText('Shift swaps')).toBeTruthy();
  fireEvent.click(screen.getByText('Day list'));
  await screen.findAllByText('Anu');
  const first = document.querySelector('tbody tr');
  expect(first.textContent).toContain('08:00–16:00');
  expect(first.textContent).toContain('Unpublished draft');
  expect(first.nextElementSibling.textContent).toContain('On leave');
  expect(first.nextElementSibling.textContent).not.toContain('08:00');
  fireEvent.click(screen.getByLabelText('Next day'));
  expect(screen.queryByText('Anu')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
  await waitFor(() => expect(getRoster).toHaveBeenCalledTimes(3));
  const next = addDaysIso(todayIst(), 1);
  expect(getRoster).toHaveBeenLastCalledWith(expect.objectContaining({ from: next, to: next }));
  await screen.findAllByText('Ram');
  expect(screen.queryByText('Anu')).toBeNull();
});
