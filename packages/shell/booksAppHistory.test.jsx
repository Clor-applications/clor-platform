import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Shell from './Shell';
import { requestOpenHelp } from '@platform/context';

vi.mock('@ui/api/permissions', () => ({
  getMyPermissions: async () => ({ permissions: ['SALES::Invoices::VIEW'], roles: [{ name: 'Viewer' }] }),
}));
vi.mock('./session', () => {
  const tenant = { id: 'company-1', accountId: 'account-1', branchId: 'branch-1', code: 'PRIMARY', name: 'QA Primary', subscriptions: ['accounting'] };
  return {
    useSession: () => ({ user: { fullName: 'QA Viewer', email: 'viewer@example.com' }, tenant, tenants: [tenant], accounts: [{ id: 'account-1', role: 'MEMBER' }] }),
  };
});
vi.mock('./NotificationBell', () => ({ default: () => null }));
vi.mock('./Announcements', () => ({ AnnouncementBar: () => null }));
vi.mock('../../apps/admin/src/screens.jsx', () => ({
  Apps: ({ openApp }) => <><h1>Admin Apps for QA Primary</h1><button onClick={() => openApp('accounting')}>Open Books</button></>,
}));
vi.mock('../../apps/accounting/src/App', () => ({ default: () => <h1>Books dashboard</h1> }));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('returns from shared Books to the same company’s Admin Apps and restores Books on Forward', async () => {
  window.history.replaceState(null, '', '/o/PRIMARY/?app=admin&open=apps');
  render(<Shell />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open Books' }));
  expect(await screen.findByRole('heading', { name: 'Books dashboard' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Admin Centre home' })).toBeVisible();
  expect(window.location.search).toContain('app=accounting');

  await act(async () => window.history.back());
  expect(await screen.findByRole('heading', { name: 'Admin Apps for QA Primary' })).toBeVisible();
  expect(window.location.pathname).toBe('/o/PRIMARY/');
  expect(window.location.search).toContain('open=apps');

  await act(async () => window.history.forward());
  expect(await screen.findByRole('heading', { name: 'Books dashboard' })).toBeVisible();
  expect(window.location.pathname).toBe('/o/PRIMARY/');
  expect(window.location.search).toContain('app=accounting');
});

it.each([['Open Data & closing', 'export'], ['Open Close company', 'close']])('returns to the exact Help article after %s', async (button, target) => {
  window.history.replaceState(null, '', '/o/PRIMARY/?app=admin&open=apps');
  render(<Shell />);
  await screen.findByRole('heading', { name: 'Admin Apps for QA Primary' });
  act(() => requestOpenHelp('export-close'));
  expect(await screen.findByRole('heading', { name: 'Export your data or close a company' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: button }));
  await vi.waitFor(() => expect(window.location.search).toContain(`open=${target}`));
  await act(async () => window.history.back());
  expect(await screen.findByRole('heading', { name: 'Export your data or close a company' })).toBeVisible();
  await act(async () => window.history.forward());
  await vi.waitFor(() => expect(window.location.search).toContain(`open=${target}`));
  expect(screen.queryByRole('heading', { name: 'Export your data or close a company' })).toBeNull();
});
