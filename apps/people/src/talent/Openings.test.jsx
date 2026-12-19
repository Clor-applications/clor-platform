import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Openings from './Openings';
import { listOpenings } from '../api/talent';

vi.mock('../api/talent', async (importOriginal) => ({
  ...await importOriginal(),
  listOpenings: vi.fn(),
  listCandidates: vi.fn(async () => ({ counts: {} })),
}));

it('clears draft rows when the Open tab loads and shows their status under Draft', async () => {
  const draft = { id: 'd1', title: 'Synthetic draft opening', status: 'DRAFT', places: 1, applyOpen: false };
  let resolveOpen;
  listOpenings.mockImplementation(({ status }) => status === 'OPEN'
    ? new Promise((resolve) => { resolveOpen = resolve; })
    : Promise.resolve([draft]));
  render(<Openings />);
  expect(await screen.findByRole('cell', { name: 'Synthetic draft opening' })).toBeTruthy();

  fireEvent.click(screen.getByRole('tab', { name: /^Open(?:\s|$)/ }));
  expect(screen.queryByRole('cell', { name: 'Synthetic draft opening' })).toBeNull();
  await waitFor(() => expect(listOpenings).toHaveBeenCalledWith(expect.objectContaining({ status: 'OPEN' })));
  resolveOpen([{ id: 'o1', title: 'Published position', status: 'OPEN', places: 1 }]);
  expect(await screen.findByRole('cell', { name: 'Published position' })).toBeTruthy();

  fireEvent.click(screen.getByRole('tab', { name: /^Draft(?:\s|$)/ }));
  const row = (await screen.findByRole('cell', { name: 'Synthetic draft opening' })).closest('tr');
  expect(within(row).getByText('Draft')).toBeTruthy();
  expect(screen.queryByRole('cell', { name: 'Published position' })).toBeNull();
});
