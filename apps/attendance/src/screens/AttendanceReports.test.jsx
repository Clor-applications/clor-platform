import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AttendanceReports from './AttendanceReports';
import { createReportSchedule, listReports } from '../api/attendance';

vi.mock('../api/attendance', () => ({
  todayIst: () => '2026-12-06',
  listReports: vi.fn(),
  runReport: vi.fn().mockResolvedValue({ title: 'Punches', period: 'December', columns: [], rows: [] }),
  listReportSchedules: vi.fn().mockResolvedValue([]),
  createReportSchedule: vi.fn(), deleteReportSchedule: vi.fn(), listScheduleRuns: vi.fn(), sendReportSchedule: vi.fn(), updateReportSchedule: vi.fn(),
}));

it.each([['first-last', 'First & Last Punch'], ['missed', 'Missed Punches']])('names the chosen employee in the %s schedule draft', async (id, name) => {
  listReports.mockResolvedValue({ reports: [{ id, name, group: 'Attendance', params: ['from', 'to', 'department'] }], employees: [{ id: 'internal-id', name: 'Asha Shah', code: 'EMP-0001' }], departments: [], areas: [], contractors: [] });
  render(<AttendanceReports initialReport={id} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Person/ }));
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Asha Shah · EMP-0001' }));
  fireEvent.click(screen.getByRole('button', { name: `Email “${name}” on a schedule` }));
  expect(screen.getByText(/Person: Asha Shah · EMP-0001/)).toBeInTheDocument();
  expect(screen.queryByText(/person: internal-id/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(createReportSchedule).not.toHaveBeenCalled();
});
