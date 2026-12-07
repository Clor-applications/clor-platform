import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { runReport } from '../api/attendance';
import { runListExport } from '@ui/components/list/exportMenu';
import AttendanceRegister from './AttendanceRegister';

vi.mock('../api/attendance', () => ({
  listReports: vi.fn().mockResolvedValue({ departments: [] }),
  runReport: vi.fn().mockResolvedValue({ columns: [], rows: [] }),
  todayIst: () => '2026-12-06',
}));
vi.mock('@ui/components/list/exportMenu', async (original) => ({ ...(await original()), runListExport: vi.fn() }));

it('uses the period from the readiness drill-down and keeps changes in the address', async () => {
  const updateParams = vi.fn();
  const { rerender } = render(<AttendanceRegister params={{ month: '2026-10' }} updateParams={updateParams} />);
  expect(screen.getByLabelText('Month')).toHaveValue('2026-10');
  await waitFor(() => expect(runReport).toHaveBeenLastCalledWith('muster', { month: '2026-10' }));
  fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-11' } });
  expect(updateParams).toHaveBeenCalledWith({ month: '2026-11' });
  rerender(<AttendanceRegister params={{ month: '2026-11' }} updateParams={updateParams} />);
  await waitFor(() => expect(runReport).toHaveBeenLastCalledWith('muster', { month: '2026-11' }));
});

it('counts and exports matching attendance rows and clears the totals when none match', async () => {
  runListExport.mockClear();
  const asha = { name: 'Asha', code: 'EMP-0001', present: 12, absent: 1, leave: 0, off: 3 };
  const ravi = { name: 'Ravi', code: 'EMP-0002', present: 10, absent: 2, leave: 1, off: 3 };
  runReport.mockResolvedValueOnce({ columns: [{ key: 'name', label: 'Employee' }, { key: 'absent', label: 'Absent' }], rows: [asha, ravi] });
  render(<AttendanceRegister />);
  await screen.findByText('Ravi');
  const search = screen.getByRole('textbox', { name: 'Find a person' });
  fireEvent.change(search, { target: { value: 'EMP-0001' } });
  await waitFor(() => expect(screen.queryByText('Ravi')).toBeNull());
  expect(screen.getAllByText(/person shown/i).some((node) => node.textContent.match(/1 person shown/i))).toBe(true);
  expect(screen.getAllByText(/absent day/i).some((node) => node.textContent.match(/1 absent day/i))).toBe(true);
  const exportCsv = () => {
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export register' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV' }));
  };
  exportCsv();
  expect(runListExport).toHaveBeenCalledWith(expect.objectContaining({ format: 'csv', rows: [asha] }));
  fireEvent.change(search, { target: { value: 'QA-NO-MATCH-2027' } });
  expect(await screen.findByText('Nobody matches')).toBeInTheDocument();
  expect(screen.queryByText(/absent day/i)).toBeNull();
  exportCsv();
  expect(runListExport).toHaveBeenCalledTimes(1);
});
