import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Shell from './Shell';
const account = vi.hoisted(() => ({ id: 'account-1', home: true, role: 'OWNER', isCaFirm: false }));

vi.mock('@ui/api/permissions', () => ({
  getMyPermissions: async () => ({ permissions: ['SALES::Invoices::VIEW'], roles: [{ name: 'Viewer' }] }),
}));
vi.mock('./session', () => {
  const tenant = { id: 'company-1', accountId: 'account-1', branchId: 'branch-1', code: 'PRIMARY', name: 'QA Primary', subscriptions: ['accounting'] };
  const client = { ...tenant, id: 'company-2', accountId: 'client', code: 'CLIENT', name: 'Client' };
  return {
    useSession: () => {
      const [id, setTenantId] = React.useState(tenant.id);
      return { user: { fullName: 'QA Viewer', email: 'viewer@example.com' }, tenant: id === client.id ? client : tenant, setTenantId, tenants: [tenant, client], accounts: [account] };
    },
  };
});
vi.mock('./NotificationBell', () => ({ default: () => null }));
vi.mock('./Announcements', () => ({ AnnouncementBar: () => null }));
vi.mock('../../apps/admin/src/screens.jsx', () => ({
  CaWorkspace: ({ switchCompany }) => <><h1>Firm directory</h1><button onClick={() => switchCompany('company-2')}>Open client</button></>,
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
    expect(await screen.findByText('Page not found')).toBeVisible();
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

it('leaves the firm-only screen when opening a client', async () => {
  Object.assign(account, { role: 'OWNER', isCaFirm: true, home: true });
  window.history.replaceState(null, '', '/o/PRIMARY/?app=admin&open=caWorkspace');
  render(<Shell />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open client' }));
  await waitFor(() => {
    expect(screen.queryByText('Firm directory')).toBeNull();
    expect(window.location.search).not.toContain('caWorkspace');
  });
  expect(screen.queryByText('Page not found')).toBeNull();
});
