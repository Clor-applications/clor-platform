import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { organization } from './api';
import Overview from './Overview';

vi.mock('./api', () => ({ organization: vi.fn() }));

it('labels the two missing-branch headcounts and links them to matching roster filters', async () => {
  organization.mockResolvedValue({
    branches: [{ id: 'b1', name: 'Head Office', isActive: true }, { id: 'b2', name: 'Stores', isActive: true }],
    departments: [], lists: {},
    unplaced: { noBranch: 5 },
    checks: [{ id: 'no-branch', title: 'No branch', count: 2, screen: 'branches' }],
  });
  const openScreen = vi.fn();
  render(<Overview openScreen={openScreen} />);
  fireEvent.click(await screen.findByRole('button', { name: /5 Without a branch \(includes future joiners\)/ }));
  expect(openScreen).toHaveBeenCalledWith('employees', { branch: 'none' });
  const work = within(screen.getByRole('list', { name: 'To fix in the structure' }));
  expect(work.getByText(/No branch \(already joined\)/)).toBeInTheDocument();
  fireEvent.click(work.getByRole('button', { name: 'Fix' }));
  expect(openScreen).toHaveBeenCalledWith('employees', { branch: 'none', working: 'now' });
});
