import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import DataExport from './DataExport';
import { PermissionContext } from '@ui/permissions/context';
import { exportEmployeeRoster } from '../api/attendance';

/* Export data lists only what this person may read (People audit gap 5); with nothing, it says so. */
vi.mock('../api/attendance', () => ({
  exportEmployeeRoster: vi.fn(), listHolidays: vi.fn(), listLeaveRequests: vi.fn(), listRecords: vi.fn(), listShifts: vi.fn(), listTransactions: vi.fn(),
  todayIst: () => '2026-10-30',
}));

const mount = (keys, extra = {}) => render(
  <PermissionContext.Provider value={{ loading: false, error: '', isAdmin: false, permissions: new Set(keys), ...extra }}><DataExport /></PermissionContext.Provider>,
);

it('offers HR only the datasets its reads allow, starting on the first of them', () => {
  mount(['ATTENDANCE::Leave Requests::VIEW', 'ATTENDANCE::Holidays::VIEW']);
  expect(screen.queryByText('Attendance days')).toBeNull();
  expect(screen.queryByText('Punches')).toBeNull();
  expect(screen.getByText('Leave requests')).toBeTruthy();
  expect(screen.getByText('Holidays')).toBeTruthy();
  expect(screen.getByLabelText(/Employees/)).toHaveProperty('checked', true);
});

it('says there is nothing to export, rather than offer a list the server refuses', () => {
  mount(['PEOPLE::Employees::VIEW']);
  expect(screen.getByText('Nothing here you can export')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /export/i })).toBeNull();
});

it('shows every dataset while permissions are unknown', () => {
  mount([], { loading: true });
  expect(screen.getByText('Attendance days')).toBeTruthy();
});

it('downloads the same employee fields and statuses in CSV and JSON', async () => {
  const roster = [
    { code: 'A1', name: 'Asha', department: 'Stores', jobPosition: 'Lead', status: 'Active', dateOfJoining: '2026-06-01' },
    { code: 'B1', name: 'Ravi', department: 'Stores', jobPosition: 'Assistant', status: 'Joining', dateOfJoining: '2026-12-11' },
  ];
  exportEmployeeRoster.mockResolvedValue(roster);
  const files = [];
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn((file) => { files.push(file); return 'blob:roster'; }),
    revokeObjectURL: vi.fn(),
  }));
  const downloads = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    mount(['ATTENDANCE::Leave Requests::VIEW']);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(files).toHaveLength(1));
    expect(await files[0].text()).toContain('Position,Status,Joined\r\nA1,Asha,Stores,Lead,Active,2026-06-01\r\nB1,Ravi,Stores,Assistant,Joining,2026-12-11');
    fireEvent.click(screen.getByRole('radio', { name: /JSON/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(files).toHaveLength(2));
    expect(JSON.parse(await files[1].text()).rows).toEqual(roster);
  } finally {
    downloads.mockRestore();
    vi.unstubAllGlobals();
  }
});
