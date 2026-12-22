import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RolePermissionManager } from './RolePermissionManager';

const api = vi.hoisted(() => ({
  getPermissionCatalog: vi.fn(), listRoles: vi.fn(), getRolePermissions: vi.fn(), setRolePermissions: vi.fn(),
  updateRole: vi.fn(), expandPreset: vi.fn(), confirmDialog: vi.fn(), notify: { success: vi.fn() },
}));
vi.mock('@platform/admin/admin', () => api);
vi.mock('@ui/api/permissions', () => api);
vi.mock('@ui/components/ui/notify', () => api);
vi.mock('@platform/context', () => ({ hasApp: () => true, orgId: () => 'sample', requestOpenScreen: vi.fn() }));
vi.mock('@ui/permissions/usePermissions', () => ({ usePermissions: () => ({ isAdmin: true }) }));

const view = 'PEOPLE::Employees::VIEW';
const edit = 'PEOPLE::Employees::EDIT';
const grants = (id, permissions = []) => ({ role: { id }, permissions, levels: permissions.includes(view) ? { [view]: 2 } : {} });
const save = () => screen.getByRole('button', { name: 'Save changes' });
const pick = id => fireEvent.change(screen.getByLabelText('Editing role'), { target: { value: id } });

beforeEach(() => {
  vi.resetAllMocks();
  api.getPermissionCatalog.mockResolvedValue({
    modules: [{ key: 'PEOPLE', label: 'People', resources: [{ key: 'Employees', label: 'Employees', actions: ['VIEW', 'EDIT'] }] }],
    presets: [{ key: 'standard', label: 'Standard' }],
  });
  api.listRoles.mockResolvedValue({ roles: [{ id: 'a', name: 'Office' }, { id: 'b', name: 'Store' }] });
  api.getRolePermissions.mockImplementation(async id => grants(id, id === 'a' ? [view] : []));
});

it('waits for the selected role, rejects an unrelated response and retries without old grants', async () => {
  render(<RolePermissionManager />);
  expect(await screen.findByLabelText('View Employees')).toBeChecked();
  let resolve;
  api.getRolePermissions.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  pick('b');
  expect(screen.queryByLabelText('View Employees')).toBeNull();
  expect(screen.queryByLabelText('Template')).toBeNull();
  expect(save()).toBeDisabled();
  await act(async () => resolve(grants('a', [view])));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry loading permissions' }));
  expect(await screen.findByLabelText('View Employees')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('Edit Employees'));
  fireEvent.click(save());
  await waitFor(() => expect(api.setRolePermissions).toHaveBeenCalledWith('b', [edit], {}));
});

it('discards late replies after a second switch and keeps failed reads out of the editor', async () => {
  render(<RolePermissionManager />);
  await screen.findByLabelText('View Employees');
  let resolve;
  api.getRolePermissions.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockRejectedValueOnce(new Error('Offline'));
  pick('b');
  pick('a');
  await screen.findByRole('alert');
  await act(async () => resolve(grants('b', [edit])));
  expect(screen.queryByLabelText('Edit Employees')).toBeNull();
  expect(save()).toBeDisabled();
  fireEvent.click(screen.getByText('Retry loading permissions'));
  expect(await screen.findByLabelText('View Employees')).toBeChecked();
});

it('asks for a role if the original link is stale, even after a failed list request', async () => {
  api.listRoles.mockRejectedValueOnce(new Error('Offline'));
  render(<RolePermissionManager params={{ role: 'removed' }} />);
  fireEvent.click(await screen.findByText('Retry loading roles'));
  expect(await screen.findByLabelText('Editing role')).toHaveValue('');
  expect(api.getRolePermissions).not.toHaveBeenCalled();
  expect(save()).toBeDisabled();
  pick('b');
  expect(await screen.findByLabelText('View Employees')).not.toBeChecked();
});

it('blocks template races and preserves field levels on a partial save without repeating successful writes', async () => {
  render(<RolePermissionManager />);
  await screen.findByLabelText('View Employees');
  let resolve;
  api.expandPreset.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  fireEvent.change(screen.getByLabelText('Template'), { target: { value: 'standard' } });
  expect(screen.getByLabelText('Editing role')).toBeDisabled();
  expect(screen.getByLabelText('View Employees')).toBeDisabled();
  await act(async () => resolve({ permissions: [view, edit] }));
  fireEvent.click(screen.getByLabelText(/Own documents only/));
  api.updateRole.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent('Permissions saved');
  expect(api.setRolePermissions).toHaveBeenCalledWith('a', [view, edit], { [view]: 2 });
  fireEvent.click(save());
  await waitFor(() => expect(api.notify.success).toHaveBeenCalled());
  expect(api.setRolePermissions).toHaveBeenCalledTimes(1);
  expect(api.updateRole).toHaveBeenCalledTimes(2);
  expect(save()).toBeDisabled();
});
