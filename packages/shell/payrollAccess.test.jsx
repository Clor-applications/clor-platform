import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Shell from './Shell';

const { getMyPermissions } = vi.hoisted(() => ({ getMyPermissions: vi.fn() }));
vi.mock('@ui/api/permissions', () => ({ getMyPermissions }));
vi.mock('./session', () => {
  const tenant = { id: 'company-1', accountId: 'account-1', branchId: 'branch-1', code: 'PRIMARY', name: 'QA Primary', subscriptions: ['payroll'] };
  return {
    useSession: () => ({ user: { fullName: 'QA Viewer', email: 'viewer@example.com' }, tenant, tenants: [tenant], accounts: [{ id: 'account-1', role: 'MEMBER' }] }),
  };
});
vi.mock('./NotificationBell', () => ({ default: () => null }));
vi.mock('./Announcements', () => ({ AnnouncementBar: () => null }));
vi.mock('../../apps/payroll/src/screens.js', () => ({
  PayrollOverview: () => <h1>Payroll overview content</h1>,
  FinalSettlements: () => <h1>Full and final content</h1>,
}));

beforeEach(() => {
  getMyPermissions.mockReset().mockResolvedValue({ permissions: ['SETTINGS::Roles::VIEW'], roles: [{ name: 'Viewer' }] });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('explains the specific Payroll permission and Back returns to that warning from the access page', async () => {
  window.history.replaceState(null, '', '/o/PRIMARY/?app=payroll&open=settlements');
  render(<Shell />);
  expect(await screen.findByRole('heading', { name: 'You can’t open Full & final' })).toBeInTheDocument();
  expect(screen.getByText(/view Payroll Runs/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'About Payroll access' }));
  expect(await screen.findByRole('heading', { name: 'Payroll access required' })).toBeInTheDocument();
  expect(screen.getByText(/Your company roles are Viewer/)).toBeInTheDocument();
  // Shell writes history in an effect after rendering the permission explanation.
  // Wait for that entry before moving back, as for the legacy URL below.
  await waitFor(() => expect(window.location.search).toBe('?app=payroll&open=payrollAccess'));
  await act(async () => window.history.back());
  expect(await screen.findByRole('heading', { name: 'You can’t open Full & final' })).toBeInTheDocument();
  expect(window.location.search).toBe('?app=payroll&open=settlements');
  await act(async () => window.history.forward());
  expect(await screen.findByRole('heading', { name: 'Payroll access required' })).toBeInTheDocument();
  expect(window.location.search).toBe('?app=payroll&open=payrollAccess');
  expect(screen.queryByRole('heading', { name: 'Full and final content' })).toBeNull();
});

it('resolves a legacy Payroll permissions address locally and normally launches for an authorized role', async () => {
  window.history.replaceState(null, '', '/o/PRIMARY/?app=payroll&open=permissions&for=payroll');
  const { unmount } = render(<Shell />);
  expect(await screen.findByRole('heading', { name: 'Payroll access required' })).toBeInTheDocument();
  await waitFor(() => expect(window.location.search).toContain('open=payrollAccess'));
  unmount();

  getMyPermissions.mockResolvedValue({ permissions: ['PAYROLL::Payroll Runs::VIEW'], roles: [{ name: 'Payroll Manager' }] });
  window.history.replaceState(null, '', '/o/PRIMARY/?app=payroll&open=settlements');
  render(<Shell />);
  expect(await screen.findByRole('heading', { name: 'Full and final content' })).toBeInTheDocument();
});
