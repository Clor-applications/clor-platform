import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

import MoveToClor, { guessPeopleFields } from './MoveToClor';
import { getPayrollSwitch, importSwitchPeople, listSwitchMappings, saveSwitchMapping, undoPayrollSwitchBatch } from '../api/payrollSwitch';
import { confirmDialog, notify } from '@ui/components/ui/notify';

vi.mock('../api/payrollSwitch', () => ({ getPayrollSwitch: vi.fn(), undoPayrollSwitchBatch: vi.fn(), importSwitchPeople: vi.fn(), listSwitchMappings: vi.fn(), saveSwitchMapping: vi.fn() }));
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSwitchMappings).mockResolvedValue({ mappings: [] });
});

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

const csv = 'Employee Name,Employee ID,PAN,Account Number,IFSC Code\nAsha Rao,E-1,ABCDE1234F,123456789012,HDFC0001234\nBad Row,E-2,ABC,1,XX\n';
const file = () => new File([csv], 'people.csv', { type: 'text/csv' });

it('guesses the people columns from common headings', () => {
  expect(guessPeopleFields(['Employee Name', 'Employee ID', 'PAN', 'Account Number', 'IFSC Code', 'ESIC', 'Notes'])).toEqual(['name', 'code', 'pan', 'bankAccountNumber', 'bankIfsc', 'esiNumber', '']);
});

it('people step: picks a file, checks every row, shows the reasons, then imports', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(importSwitchPeople)
    .mockResolvedValueOnce({
      dryRun: true, imported: 1, failed: 1, incomplete: [], batchId: null,
      results: [
        { row: 1, ok: true, action: 'UPDATE', name: 'Asha Rao', code: 'E-1', pan: '******234F', bank: 'pending', note: 'The bank details differ from those on file, so the change waits for approval.' },
        { row: 2, ok: false, name: 'Bad Row', code: 'E-2', error: 'PAN looks like ABCDE1234F.', bank: null },
      ],
    })
    .mockResolvedValueOnce({ dryRun: false, imported: 1, failed: 1, incomplete: [], batchId: 'p1', results: [] });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Import people' }));
  await user.upload(screen.getByLabelText('File of people (Excel or CSV)'), file());
  await user.click(await screen.findByRole('button', { name: 'Check the file' }));
  await waitFor(() => expect(importSwitchPeople).toHaveBeenCalledTimes(1));
  const [rows, dry] = vi.mocked(importSwitchPeople).mock.calls[0];
  expect(dry).toBe(true);
  expect(rows[0]).toEqual({ name: 'Asha Rao', code: 'E-1', pan: 'ABCDE1234F', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' });
  expect(await screen.findByText('PAN looks like ABCDE1234F.')).toBeTruthy();
  expect(screen.getByText(/waits for approval/)).toBeTruthy();
  expect(screen.getByText('Left out')).toBeTruthy();
  expect(screen.getByText('1 of 2 rows are ready to import.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Import 1 person' }));
  await waitFor(() => expect(importSwitchPeople).toHaveBeenCalledTimes(2));
  expect(vi.mocked(importSwitchPeople).mock.calls[1][1]).toBe(false);
  await waitFor(() => expect(notify.success).toHaveBeenCalled());
  expect(getPayrollSwitch).toHaveBeenCalledTimes(2);
});

it('people step: an unfinished import names the people still missing payroll details', async () => {
  const st = state();
  st.steps[0] = { key: 'people', status: 'incomplete', missing: [{ name: 'Asha Rao', code: 'E-1' }], lastBatch: null };
  vi.mocked(getPayrollSwitch).mockResolvedValue(st);
  render(<MoveToClor />);
  expect(await screen.findByText(/Payroll details are still missing for Asha Rao \(E-1\)/)).toBeTruthy();
});

it('people step: saves the mapping by name for the next file', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(saveSwitchMapping).mockResolvedValue({ mapping: { id: 'm1', name: 'Old payroll', kind: 'people', mapping: {} } });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Import people' }));
  await user.upload(screen.getByLabelText('File of people (Excel or CSV)'), file());
  await user.type(await screen.findByLabelText('Save this mapping as'), 'Old payroll');
  await user.click(screen.getByRole('button', { name: 'Save mapping' }));
  await waitFor(() => expect(saveSwitchMapping).toHaveBeenCalled());
  expect(vi.mocked(saveSwitchMapping).mock.calls[0][0]).toMatchObject({ name: 'Old payroll', kind: 'people', mapping: { 'Employee Name': 'name', PAN: 'pan', 'IFSC Code': 'bankIfsc' } });
});
