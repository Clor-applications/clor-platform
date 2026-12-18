import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ApprovalConfig from './ApprovalConfig';

const createRule = vi.hoisted(() => vi.fn());
vi.mock('../../api/admin', () => ({
  listRoles: async () => ({ roles: [] }),
  listUsers: async () => ({ users: [] }),
  listBranches: async () => ({ branches: [] }),
}));
vi.mock('../../api/governance', async (original) => ({
  ...await original(),
  getApprovalRules: async () => ({ rules: [] }),
  getApprovalSettings: async () => ({ policy: {} }),
  createApprovalRule: createRule,
}));

it('keeps approval creation and policy controls read-only for a Viewer', async () => {
  const { rerender } = render(<ApprovalConfig canEdit={false} />);
  await screen.findByText('No approval rules');
  for (const button of screen.getAllByRole('button', { name: 'Create Rule' })) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(screen.getByRole('button', { name: 'Save policy' })).toBeDisabled();
  expect(createRule).not.toHaveBeenCalled();
  rerender(<ApprovalConfig canEdit />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Create Rule' })[0]);
  expect(screen.getByRole('dialog')).toBeVisible();
});
