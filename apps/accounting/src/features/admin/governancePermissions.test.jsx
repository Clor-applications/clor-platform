import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import GovernanceSettings from './GovernanceSettings';

const createRule = vi.hoisted(() => vi.fn());
vi.mock('../../api/admin', () => ({
  listRoles: async () => ({ roles: [{ id: 'accountant', name: 'Accountant' }] }),
  listUsers: async () => ({ users: [] }),
  listBranches: async () => ({ branches: [] }),
}));
vi.mock('../../api/governance', async (original) => ({
  ...await original(),
  getRoleProfiles: async () => ({ profiles: [] }),
  getApprovalRules: async () => ({ rules: [] }),
  createApprovalRule: createRule,
}));

it('allows a completed approval draft only while the person can edit rules', async () => {
  const { rerender } = render(<GovernanceSettings initialTab="rules" canEditRules />);
  await screen.findByRole('option', { name: 'Accountant' });
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'QA Rule' } });
  fireEvent.change(screen.getByLabelText('Approved by'), { target: { value: 'accountant' } });
  const create = screen.getByRole('button', { name: 'Create rule' });
  await waitFor(() => expect(create).toBeEnabled());
  rerender(<GovernanceSettings initialTab="rules" canEditRules={false} />);
  expect(create).toBeDisabled();
  expect(screen.getByLabelText('Name')).toBeDisabled();
  fireEvent.click(create);
  expect(createRule).not.toHaveBeenCalled();
});
