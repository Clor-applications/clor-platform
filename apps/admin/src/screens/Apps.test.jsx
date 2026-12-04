import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getAccountMe: vi.fn(),
  getAccountOverview: vi.fn(),
  memberDirectory: vi.fn(),
}));
vi.mock('@platform/admin/account', () => ({ getAccountMe: api.getAccountMe, memberDirectory: api.memberDirectory }));
vi.mock('@platform/admin/admin', () => ({ getAccountOverview: api.getAccountOverview }));
import Apps from './Apps';

const catalog = [
  { id: 'accounting', name: 'Books', available: true },
  { id: 'people', name: 'People', available: true },
  { id: 'payroll', name: 'Payroll', available: true },
  { id: 'attendance', name: 'Attendance', available: true },
  { id: 'projects', name: 'Projects', available: false },
];
const tenant = { id: 'a', subscriptions: ['accounting', 'people'], billing: { restricted: true, ownedApps: ['accounting', 'people', 'payroll'] } };

beforeEach(() => {
  Object.values(api).forEach((mock) => mock.mockReset());
  api.getAccountOverview.mockResolvedValue({ plan: { name: 'Growth' }, seats: [{ app: 'accounting', bought: 5 }] });
  api.memberDirectory.mockResolvedValue({ members: [{ status: 'ACTIVE', companies: [{ apps: ['accounting'] }] }] });
});

it('waits for access and offers Retry instead of guessing which apps are open', async () => {
  api.getAccountMe.mockResolvedValueOnce({ role: 'OWNER' }).mockResolvedValueOnce({ role: 'OWNER', apps: ['accounting'] });
  const openApp = vi.fn();
  render(<Apps catalog={catalog} tenant={tenant} openApp={openApp} />);
  expect(screen.queryByRole('list', { name: 'Available CLOR apps' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  const table = await screen.findByRole('list', { name: 'Available CLOR apps' });
  expect(within(table).getByText('Access not assigned')).toBeVisible();
  expect(within(table).getByText('Not switched on')).toBeVisible();
  expect(within(table).getByText('Not in plan')).toBeVisible();
  expect(within(table).queryByRole('button', { name: /Open People/ })).toBeNull();
  fireEvent.click(within(table).getByRole('button', { name: 'Open Books at books.clor.in' }));
  expect(openApp).toHaveBeenCalledWith('accounting');
  expect((await screen.findAllByText('Account seats')).length).toBeGreaterThan(0);
  expect(within(screen.getByRole('region', { name: 'Coming soon' })).getByText('Projects')).toBeVisible();
});

it('clears the previous company’s app actions and seat figures while reading the next', async () => {
  let finish;
  api.getAccountMe.mockResolvedValueOnce({ role: 'OWNER', apps: ['accounting'] })
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const openApp = vi.fn();
  const { rerender } = render(<Apps catalog={catalog} tenant={tenant} openApp={openApp} />);
  expect(await screen.findByRole('button', { name: /Open Books/ })).toBeVisible();
  expect((await screen.findAllByText('Account seats')).length).toBeGreaterThan(0);
  rerender(<Apps catalog={catalog} tenant={{ ...tenant, id: 'b' }} openApp={openApp} />);
  expect(screen.queryByRole('list', { name: 'Available CLOR apps' })).toBeNull();
  finish({ role: 'MEMBER', apps: ['people'] });
  expect(await screen.findByRole('button', { name: /Open People/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Open Books/ })).toBeNull();
  expect(screen.queryByText('Account seats')).toBeNull();
});
