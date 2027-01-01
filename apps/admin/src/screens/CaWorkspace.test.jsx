import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { getFirmDirectory } from '@platform/admin/setups';
import CaWorkspace from './CaWorkspace';

vi.mock('@platform/admin/setups', () => ({ getFirmDirectory: vi.fn() }));

it('opens only named, reachable clients, searches staff and removes withdrawn grants on focus', async () => {
  const switchCompany = vi.fn();
  const openScreen = vi.fn();
  getFirmDirectory.mockResolvedValueOnce({ clients: [
    { orgId: 'a', team: ['Meera'], expiresAt: null },
    { orgId: 'b', team: [], expiresAt: null },
    { orgId: 'c', team: ['Unlisted staff'] },
  ] }).mockResolvedValueOnce({ clients: [] });
  render(<CaWorkspace allCompanies={[{ id: 'a', name: 'Client A' }, { id: 'b', name: 'Client B' }, { id: 'c', name: 'Support', supportGrant: {} }]}
    switchCompany={switchCompany} openScreen={openScreen} />);
  await screen.findByText('Client B');
  expect(screen.queryByText(/Unlisted staff/)).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'meera' } });
  expect(screen.queryByText('Client B')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Open Client A'}));
  expect(switchCompany).toHaveBeenCalledWith('a');
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(screen.queryByText('Client A')).toBeNull();
  fireEvent.click(screen.getByText('Set up a client'));
  expect(openScreen).toHaveBeenCalledWith('companySetups');
  fireEvent.click(screen.getByText('Manage firm members'));
  expect(openScreen).toHaveBeenCalledWith('members');
});
