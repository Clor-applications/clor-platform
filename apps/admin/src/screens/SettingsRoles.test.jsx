import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SettingsRoles } from './SettingsRoles';

const api = vi.hoisted(() => ({ usePermissions: vi.fn(), getPermissionCatalog: vi.fn(), listRoles: vi.fn(), listUsers: vi.fn() }));
vi.mock('@platform/admin/admin', () => api);
vi.mock('@ui/api/permissions', () => api);
vi.mock('@platform/context', () => ({ hasApp: () => true, orgId: () => 'sample', requestOpenScreen: vi.fn() }));
vi.mock('@ui/permissions/usePermissions', () => api);

beforeEach(() => {
  vi.resetAllMocks();
  api.usePermissions.mockReturnValue({ isAdmin: true, can: () => true });
  api.getPermissionCatalog.mockResolvedValue({
    modules: ['Sales', 'Purchases', 'People'].map(label => ({
      key: label.toUpperCase(), label, resources: [{ key: 'Records', label: label + ' records', actions: ['VIEW'] }],
    })),
  });
  api.listRoles.mockResolvedValue({ roles: [
    { id: 'a', name: 'Office', permissions: [{ module: 'PEOPLE', subModule: 'Records', action: 'VIEW' }] },
    { id: 'b', name: 'Store', permissions: [] },
  ] });
  api.listUsers.mockResolvedValue({ users: [] });
});

it('opens the whole permission preview without letting anyone change grants', async () => {
  render(<SettingsRoles orgId="one" />);
  fireEvent.click(await screen.findByText('Every permission, as a grid'));
  const grid = within(screen.getByRole('group', { name: 'Permissions (read only)' }));
  const people = grid.getByRole('button', { name: /People/ });
  expect(people).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(people);
  expect(grid.getByLabelText('View People records')).toBeChecked();
  grid.getAllByRole('checkbox').forEach(box => expect(box).toBeDisabled());
});

it('only shows actions for a matching role and restores the selection after clearing search', async () => {
  render(<SettingsRoles orgId="one" />);
  fireEvent.click(await screen.findByRole('button', { name: /Store/ }));
  const search = screen.getByLabelText('Search roles');
  fireEvent.change(search, { target: { value: 'office' } });
  expect(screen.getByLabelText('Actions for Office')).toBeEnabled();
  expect(screen.queryByLabelText('Actions for Store')).toBeNull();
  fireEvent.change(search, { target: { value: 'unknown' } });
  expect(screen.queryByText('Edit permissions')).toBeNull();
  fireEvent.click(screen.getByText('Clear search'));
  expect(screen.getByLabelText('Actions for Store')).toBeEnabled();
});

it('recovers from unreadable roles and a missing permission list without reporting an empty company', async () => {
  api.listRoles.mockResolvedValueOnce({});
  api.getPermissionCatalog.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
  render(<SettingsRoles orgId="one" />);
  fireEvent.click(await screen.findByText('Retry loading roles'));
  fireEvent.click(await screen.findByText('Retry loading permissions'));
  expect(await screen.findByText('Every permission, as a grid')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps late responses from the previous company out of the preview', async () => {
  let resolve;
  api.listRoles.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const { rerender } = render(<SettingsRoles orgId="one" />);
  rerender(<SettingsRoles orgId="two" />);
  await screen.findByLabelText('Actions for Office');
  await act(async () => resolve({ roles: [{ id: 'other', name: 'Other company' }] }));
  expect(screen.queryByText('Other company')).toBeNull();
});

it('keeps the preview available to a reader and explains unavailable actions', async () => {
  api.usePermissions.mockReturnValue({ can: () => false, permissions: new Set(['SETTINGS::Roles::VIEW']) });
  render(<SettingsRoles orgId="one" />);
  expect(await screen.findByText('View permissions')).toBeEnabled();
  expect(screen.getByText('Rename')).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByLabelText('Actions for Office'));
  for (const label of ['Copy', 'Delete']) {
    expect(await screen.findByRole('button', { name: label })).toHaveAttribute('aria-disabled', 'true');
  }
});
