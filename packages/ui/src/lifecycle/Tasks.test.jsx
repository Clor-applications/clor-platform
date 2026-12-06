import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Tasks from './Tasks';
import { pageTasks } from './api';

vi.mock('./api', async (original) => ({ ...(await original()), pageTasks: vi.fn() }));

it('removes stale rows and actions as the selected queue changes in either direction', async () => {
  let resolveOpen;
  let resolveDone;
  const completed = { id: 'd', title: 'Finished shift setup', done: true, employee: { id: 'e', name: 'Asha' } };
  const pending = { id: 'o', title: 'Set the new shift', done: false, employee: { id: 'e', name: 'Asha' } };
  pageTasks.mockResolvedValueOnce({ rows: [completed], total: 1 })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOpen = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveDone = resolve; }));
  const updateParams = vi.fn();
  const { rerender } = render(<Tasks params={{ view: 'done' }} updateParams={updateParams} />);
  expect((await screen.findAllByText(completed.title)).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('tab', { name: /All open/ }));
  expect(updateParams).toHaveBeenCalledWith({ view: 'open', page: null }, { push: true });
  rerender(<Tasks params={{ view: 'open' }} updateParams={updateParams} />);
  expect(screen.queryByText(completed.title)).toBeNull();
  await waitFor(() => expect(resolveOpen).toBeTypeOf('function'));
  await act(async () => resolveOpen({ rows: [pending], total: 1 }));
  expect(screen.getAllByText(pending.title).length).toBeGreaterThan(0);
  rerender(<Tasks params={{ view: 'done' }} updateParams={updateParams} />);
  expect(screen.queryByText(pending.title)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open task' })).toBeNull();
  await waitFor(() => expect(resolveDone).toBeTypeOf('function'));
  await act(async () => resolveDone({ rows: [completed], total: 1 }));
  expect(screen.getAllByText(completed.title).length).toBeGreaterThan(0);
});
