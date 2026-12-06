import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PermissionContext } from '../../permissions/context';
import { SettingsRoles } from './SettingsRoles';
import { SettingsUsers } from './SettingsUsers';

vi.mock('../../api/admin', () => ({
  listRoles: vi.fn(async () => ({ roles: [{ id: 'role-1', name: 'Bookkeeper', permissions: [] }] })),
  listUsers: vi.fn(async () => ({ users: [{ id: 'user-1', fullName: 'Synthetic Viewer', email: 'viewer@example.test', isActive: true }] })),
  listBranches: vi.fn(async () => ({ branches: [] })),
  listWarehouses: vi.fn(async () => ({ warehouses: [] })),
  createRole: vi.fn(), updateRole: vi.fn(), deleteRole: vi.fn(),
  createUser: vi.fn(), deleteUser: vi.fn(), assignUserRole: vi.fn(), updateUser: vi.fn(),
  setUserPrimaryRole: vi.fn(), changeUserPassword: vi.fn(), getUserAccess: vi.fn(), setUserAccess: vi.fn(),
  assignUserBranches: vi.fn(), getUserBranches: vi.fn(), getUserCompanies: vi.fn(), setUserCompanies: vi.fn(),
}));
vi.mock('../../api/permissions', () => ({ getPermissionCatalog: vi.fn(async () => ({ modules: [] })) }));

const permissions = new Set(['SETTINGS::Roles::VIEW', 'SETTINGS::Users::VIEW']);
const access = { loading: false, permissions, can: (key) => permissions.has(key) };

it('keeps standalone role details available while a Viewer cannot edit or create a role', async () => {
  render(<PermissionContext.Provider value={access}><SettingsRoles orgId="qa-org" /></PermissionContext.Provider>);
  const role = await screen.findByRole('button', { name: 'Bookkeeper' });
  expect(screen.getByRole('button', { name: 'Create Role' })).toBeDisabled();
  fireEvent.click(role);
  const detail = await screen.findByRole('dialog', { name: 'Role Details' });
  expect(within(detail).getByDisplayValue('Bookkeeper')).toHaveAttribute('readonly');
  expect(within(detail).getByRole('button', { name: 'Edit' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save', exact: true })).toBeNull();
});

it('keeps standalone user details available while all Viewer row writes are disabled', async () => {
  render(<PermissionContext.Provider value={access}><SettingsUsers orgId="qa-org" /></PermissionContext.Provider>);
  const user = await screen.findByRole('button', { name: 'Synthetic Viewer' });
  expect(screen.getByRole('button', { name: 'Create User' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'User actions' }));
  for (const name of ['Edit', 'Deactivate', 'Delete']) {
    expect(screen.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  fireEvent.click(user);
  expect(screen.getByText('User Details')).toBeInTheDocument();
  expect(screen.getAllByText('viewer@example.test').length).toBeGreaterThan(0);
});
