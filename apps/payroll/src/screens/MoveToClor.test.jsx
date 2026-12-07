import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

import MoveToClor from './MoveToClor';
import { getPayrollSwitch, undoPayrollSwitchBatch } from '../api/payrollSwitch';
import { confirmDialog, notify } from '@ui/components/ui/notify';

vi.mock('../api/payrollSwitch', () => ({ getPayrollSwitch: vi.fn(), undoPayrollSwitchBatch: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn() }));

const batch = { id: 'b1', kind: 'ytd', created: 3, updated: 2, createdAt: '2026-12-07T09:00:00Z', undoUntil: '2026-12-08T09:00:00Z', undoneAt: null, canUndo: true };
const state = (over = {}) => ({
  registerStored: false,
  batches: [batch],
  steps: [
    { key: 'people', status: 'not_started', lastBatch: null },
    { key: 'salaries', status: 'not_started', lastBatch: null },
    { key: 'ytd', status: 'done', at: batch.createdAt, lastBatch: batch },
    { key: 'check', status: 'not_started', lastBatch: null },
  ],
  ...over,
});

beforeEach(() => vi.clearAllMocks());

it('shows the title and the four steps with their state', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  render(<MoveToClor />);
  expect(await screen.findByRole('heading', { name: 'Move your payroll to CLOR' })).toBeTruthy();
  const steps = screen.getAllByRole('listitem');
  expect(steps.map((li) => within(li).getByRole('heading').textContent)).toEqual(['People', 'Salaries', 'Year-to-date', 'Check']);
  expect(screen.getByText('1 of 4 done')).toBeTruthy();
  expect(within(steps[2]).getByText(/3 added, 2 changed/)).toBeTruthy();
  /* Only a step with an import that can still be undone offers it. */
  expect(within(steps[2]).getByRole('button', { name: 'Undo year-to-date import' })).toBeTruthy();
  expect(within(steps[0]).queryByRole('button', { name: /undo/i })).toBeNull();
});

it('asks before undoing and does nothing when cancelled', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(false);
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
  expect(vi.mocked(confirmDialog).mock.calls[0][0]).toMatchObject({ title: 'Undo the year-to-date import?', confirmLabel: 'Undo import' });
  expect(undoPayrollSwitchBatch).not.toHaveBeenCalled();
});

it('undoes once confirmed, names rows left alone, and reloads', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(undoPayrollSwitchBatch).mockResolvedValue({ restored: 1, removed: 3, skipped: [{ table: 'PayrollOpeningYtd', id: 'x', reason: 'Changed' }] });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(undoPayrollSwitchBatch).toHaveBeenCalledWith('b1'));
  await waitFor(() => expect(notify.success).toHaveBeenCalled());
  expect(vi.mocked(notify.success).mock.calls[0][0]).toMatch(/1 row was changed by someone since and was left as it is/);
  expect(getPayrollSwitch).toHaveBeenCalledTimes(2);
});

it('shows the refusal reason when undo is refused', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(undoPayrollSwitchBatch).mockRejectedValue(Object.assign(new Error('A payroll has been approved since, so this step can no longer be undone.'), { status: 409 }));
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(notify.error).toHaveBeenCalled());
  expect(vi.mocked(notify.error).mock.calls[0][0]).toMatch(/approved/);
});

it('says why when the path cannot be opened, rather than a blank page', async () => {
  vi.mocked(getPayrollSwitch).mockRejectedValue(Object.assign(new Error('You do not have permission to view payroll settings.'), { status: 403 }));
  render(<MoveToClor />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Move your payroll to CLOR' })).toBeTruthy();
});
