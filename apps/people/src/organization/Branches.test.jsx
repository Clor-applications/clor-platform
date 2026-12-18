import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Branches from './Branches';

vi.mock('@ui/permissions/usePermissions', () => ({ usePermissions: () => ({}) }));
vi.mock('./api', () => ({
  listBranches: async () => [
    { id: 'active-office', branchName: 'Office', branchCode: 'QA-BR1', isActive: true },
    { id: 'retired-office', branchName: 'Office', branchCode: 'QA-BR2', isActive: false },
    { id: 'another-office', branchName: 'Office', branchCode: 'QA-BR20', isActive: false },
  ],
  organization: async () => ({}),
}));

it('opens the linked branch by code and updates the filters for the next link', async () => {
  const { rerender } = render(<Branches params={{ branch: 'retired-office' }} />);
  const search = screen.getByRole('searchbox', { name: 'Search branches' });

  await waitFor(() => expect(search).toHaveValue('QA-BR2'));
  expect(screen.getByRole('tab', { name: /Retired/, selected: true })).toBeInTheDocument();
  expect(screen.getByText('QA-BR2')).toBeInTheDocument();
  expect(screen.queryByText('QA-BR1')).toBeNull();
  expect(screen.queryByText('QA-BR20')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(search).toHaveValue('');
  expect(screen.getByText('QA-BR20')).toBeInTheDocument();
  rerender(<Branches params={{ branch: 'active-office' }} />);

  expect(screen.getByRole('searchbox', { name: 'Search branches' })).toHaveValue('QA-BR1');
  expect(screen.getByRole('tab', { name: /In use/, selected: true })).toBeInTheDocument();
  expect(screen.getByText('QA-BR1')).toBeInTheDocument();
  expect(screen.queryByText('QA-BR2')).toBeNull();
});
