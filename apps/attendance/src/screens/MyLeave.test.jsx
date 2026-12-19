import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import MyLeave from './MyLeave';
import { getMyLeave } from '../api/attendance';
import { PermissionContext } from '@ui/permissions/context';

/*
 * People audit, 30 Oct 2026, gap 3: asking for leave, changing or cancelling a
 * request, and picking a restricted holiday all need My attendance CREATE on
 * the server. Someone with view only sees their leave and none of those buttons.
 */
vi.mock('../api/attendance', () => ({
  LEAVE_STATUS: { PENDING: 'ui-pill-warn' },
  applyLeave: vi.fn(), cancelMyLeave: vi.fn(), editMyLeave: vi.fn(), explainMyLeave: vi.fn(), shortenMyLeave: vi.fn(), pickMyRestrictedHoliday: vi.fn(),
  getMyLeave: vi.fn().mockResolvedValue({
    year: 2026, today: '2026-10-30',
    types: [{ id: 't1', name: 'Casual leave', isPaid: true, available: 11, allocated: 12, pending: 1 }],
    requests: [{ id: 'r1', leaveTypeName: 'Casual leave', fromDate: '2026-11-18', toDate: '2026-11-18', days: 1, status: 'PENDING', reason: 'Family function' }],
  }),
  listHolidays: vi.fn().mockResolvedValue([]),
  getMyRestrictedHolidays: vi.fn().mockResolvedValue({ year: 2026, quota: 2, picked: 0, left: 2, holidays: [{ id: 'h1', date: '2026-12-24', name: 'Christmas Eve', picked: false, past: false }] }),
}));

const perms = (keys, extra = {}) => ({ loading: false, error: '', isAdmin: false, permissions: new Set(keys), ...extra });
const mount = (value) => render(<PermissionContext.Provider value={value}><MyLeave /></PermissionContext.Provider>);

it('view only: the leave and the holidays show, with no Ask for leave, holiday ticks or row actions', async () => {
  mount(perms(['ATTENDANCE::My Attendance::VIEW']));
  await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeTruthy());
  expect(screen.getAllByText(/Casual leave/).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: /ask for leave/i })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /^take .* off$/i })).toBeNull();
  expect(screen.queryByRole('button', { name: /actions/i })).toBeNull();
});

it('with My attendance CREATE: Ask for leave and the holiday ticks are there', async () => {
  mount(perms(['ATTENDANCE::My Attendance::VIEW', 'ATTENDANCE::My Attendance::CREATE']));
  await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeTruthy());
  expect(screen.getByRole('button', { name: /ask for leave/i })).toBeTruthy();
  expect(screen.getAllByRole('checkbox', { name: /^take .* off$/i }).length).toBeGreaterThan(0);
});

/* People → Home's "Ask for leave" (24 Nov 2026) opens this screen with the form already open; never for view only. */
it('opened with ask=1: the form is open for someone who may ask, and stays shut for view only', async () => {
  const may = render(<PermissionContext.Provider value={perms(['ATTENDANCE::My Attendance::VIEW', 'ATTENDANCE::My Attendance::CREATE'])}><MyLeave params={{ ask: '1' }} /></PermissionContext.Provider>);
  expect(await screen.findByRole('dialog')).toBeTruthy();
  may.unmount();
  render(<PermissionContext.Provider value={perms(['ATTENDANCE::My Attendance::VIEW'])}><MyLeave params={{ ask: '1' }} /></PermissionContext.Provider>);
  await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeTruthy());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the selected company period when an earlier request completes late', async () => {
  const response = (year) => ({
    employee: { name: 'Priya' }, year, period: { label: `Apr ${year} – Mar ${year + 1}` },
    today: '2026-10-30', types: [], requests: [],
  });
  let finish;
  getMyLeave.mockResolvedValueOnce(response(2026))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(response(2028));
  mount(perms(['ATTENDANCE::My Attendance::VIEW']));
  expect(await screen.findByText(/Apr 2026 – Mar 2027/)).toBeTruthy();
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next leave period' }));
  next();
  expect(screen.queryByText(/Apr 2026 – Mar 2027/)).toBeNull();
  next();
  expect(await screen.findByText(/Apr 2028 – Mar 2029/)).toBeTruthy();
  await act(async () => finish(response(2027)));
  expect(screen.getByText(/Apr 2028 – Mar 2029/)).toBeTruthy();
});
