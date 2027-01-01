import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import Shell from './Shell';
const account = vi.hoisted(() => ({ id: 'account-1', home: true, role: 'OWNER', isCaFirm: false }));

vi.mock('@ui/api/permissions', () => ({
  getMyPermissions: async () => ({ permissions: ['SALES::Invoices::VIEW'], roles: [{ name: 'Viewer' }] }),
}));
vi.mock('./session', () => {
  const tenant = { id: 'company-1', accountId: 'account-1', branchId: 'branch-1', code: 'PRIMARY', name: 'QA Primary', subscriptions: ['accounting'] };
  return {
    useSession: () => ({ user: { fullName: 'QA Viewer', email: 'viewer@example.com' }, tenant, tenants: [tenant], accounts: [account] }),
  };
});
vi.mock('./NotificationBell', () => ({ default: () => null }));
vi.mock('./Announcements', () => ({ AnnouncementBar: () => null }));
vi.mock('../../apps/admin/src/screens.jsx', () => ({
  CaWorkspace: () => <h1>Firm directory</h1>,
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


it.each([
  ['OWNER', true, true, true],
  ['ADMIN', true, true, true],
  ['MEMBER', true, true, false],
  ['BILLING_ADMIN', true, true, false],
  ['OWNER', false, true, false],
  ['ADMIN', true, false, false],
])('checks direct links for %s with firm=%s and home=%s', async (role, isCaFirm, home, allowed) => {
  Object.assign(account, { role, isCaFirm, home });
  window.history.replaceState(null, '', '/o/PRIMARY/?app=admin&open=caWorkspace');
  render(<Shell />);
  if (allowed) {
    expect(await screen.findByRole('heading', { name: 'Firm directory' })).toBeVisible();
  } else {
    expect(await screen.findByText('This page isn’t here')).toBeVisible();
    expect(screen.queryByText('Firm directory')).toBeNull();
    expect(screen.queryByText('CA Firm Workspace')).toBeNull();
  }
});

it('keeps password recovery accessible when an existing session is still valid', async () => {
  window.history.replaceState(null, '', '/forgot-password?app=accounting');
  render(<Shell />);
  expect(await screen.findByRole('button', { name: /email me a reset link/i })).toBeVisible();
  expect(window.location.pathname).toBe('/forgot-password');
});
