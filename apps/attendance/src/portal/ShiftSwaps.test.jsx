import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ShiftSwaps from './ShiftSwaps';
import { getSwaps, swapColleagues } from './portalApi';

vi.mock('./portalApi', () => ({
  SignedOut: class SignedOut extends Error {},
  todayIst: () => '2026-12-04',
  getSwaps: vi.fn(), swapColleagues: vi.fn(), answerSwap: vi.fn(), askSwap: vi.fn(), withdrawSwap: vi.fn(),
}));
const guard = (promise) => promise;

it('explains the maximum range and skips lookup until the last day is valid', async () => {
  getSwaps.mockResolvedValue({ mine: [], askedOfMe: [], rules: { maxDays: 7 } });
  swapColleagues.mockResolvedValue({ colleagues: [] });
  render(<ShiftSwaps guard={guard} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ask a colleague' }));
  fireEvent.change(screen.getByLabelText('Day *'), { target: { value: '2026-12-05' } });
  await waitFor(() => expect(swapColleagues).toHaveBeenLastCalledWith('2026-12-05', '2026-12-05'));
  swapColleagues.mockClear();
  const last = screen.getByLabelText('Last day');
  fireEvent.change(last, { target: { value: '2026-12-13' } });
  expect(screen.getByRole('alert')).toHaveTextContent('A shift swap can cover up to 7 days in a row.');
  expect(last).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText(/Nobody works another shift/)).toBeNull();
  expect(swapColleagues).not.toHaveBeenCalled();
  fireEvent.change(last, { target: { value: '2026-12-11' } });
  await waitFor(() => expect(swapColleagues).toHaveBeenLastCalledWith('2026-12-05', '2026-12-11'));
  expect(screen.queryByRole('alert')).toBeNull();
});
