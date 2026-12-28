import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import Duty from './Duty';
import { GuardProvider } from './kit';
import { nextCheck, words } from './auditReview';

const now = Date.parse('2026-12-28T09:00:00+05:30');
const shift = { start: now, end: now + 3600000, lead: 'Mira', backup: 'Shyam', hasBackup: true };
const today = { current: shift, checkedAt: now, preview: false, nextAt: null };
const empty = { ...today, current: null, shifts: [], people: [{ name: 'Mira', id: 'first', revision: 5 }, { name: 'Shyam', id: 'second', revision: 6 }] };
const dialog = HTMLDialogElement.prototype.showModal;
const show = async (owner = false) => {
  await act(async () => { render(<GuardProvider><Duty owner={owner} focus /></GuardProvider>); });
};
const click = async name => { await act(async () => fireEvent.click(screen.getByRole('button', { name }))); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
  vi.spyOn(api, 'duty').mockResolvedValue(today);
  vi.spyOn(api, 'changeDuty').mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  if (!dialog) delete HTMLDialogElement.prototype.showModal;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('routes an alert to today’s engineer, then the backup, then the shift lead without any Viewer writes', async () => {
  await show();
  expect(screen.getByRole('heading', { name: 'Engineer on duty' })).toHaveFocus();
  expect(screen.getByText('Mira')).toBeVisible();
  expect(screen.getByText(/Try Shyam next/)).toBeVisible();
  expect(screen.queryByText(/Manage shifts/)).toBeNull();
  api.duty.mockResolvedValue({ ...today, current: { ...shift, lead: null } });
  await click('Check schedule');
  expect(screen.getByText('Shyam')).toBeVisible();
  expect(screen.queryByText(/Mira/)).toBeNull();
  api.duty.mockResolvedValue({ ...today, current: null });
  await click('Check schedule');
  expect(screen.getByText(/No shift covers/)).toBeVisible();
  expect(api.changeDuty).not.toHaveBeenCalled();
});

it('removes the previous contact at the shift boundary even while the new check is in progress', async () => {
  api.duty.mockResolvedValueOnce({ ...today, current: { ...shift, end: now + 5000 } });
  let fail;
  api.duty.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  await show();
  expect(screen.getByText('Mira')).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.queryByText('Mira')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Checking coverage');
  await act(async () => { fail(new Error('offline')); });
  expect(screen.getByRole('alert')).toHaveTextContent('Ask your shift lead');
  expect(screen.queryByText(/No shift covers/)).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(/Check schedule.*Console owner.*time/);
  api.duty.mockResolvedValue({ ...today, preview: true });
  await click('Check schedule');
  expect(screen.getByText(/Practice only/)).toBeVisible();
  expect(screen.queryByText('Mira')).toBeNull();
});

it('gives the owner a recovery path without offering a second booking while coverage is unknown', async () => {
  api.duty.mockRejectedValueOnce(new Error('database connection failed')).mockResolvedValue(empty);
  await show(true);
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/Ask your shift lead.*Check schedule.*service.*Audit log/);
  expect(alert).not.toHaveTextContent(/database connection failed/);
  expect(screen.queryByText(/Manage shifts/)).toBeNull();
  await click('Check schedule');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/No shift covers/)).toBeVisible();
  expect(screen.getByText(/Manage shifts/)).toBeVisible();
  expect(api.changeDuty).not.toHaveBeenCalled();
});

it('names the shift lead as fallback when the owner saves without a backup', async () => {
  api.duty.mockResolvedValue(empty);
  await show(true);
  fireEvent.click(screen.getByText(/Manage shifts/));
  fireEvent.change(screen.getByRole('combobox', { name: 'Engineer on duty' }), { target: { value: 'first' } });
  await click('Review shift');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Morning cover' } });
  const saved = { ...shift, backup: null, hasBackup: false, end: now + 8 * 3600000 };
  api.changeDuty.mockResolvedValue({ ...saved, action: 'add', id: '123', ok: true });
  api.duty.mockResolvedValue({ ...empty, current: saved, shifts: [{ ...saved, id: '123' }] });
  await click('Save shift');
  expect(screen.getByRole('status')).toHaveTextContent(/Shift saved.*engineer and your shift lead/);
});

it('reviews the exact staff and India times, then checks the result without repeating a lost save', async () => {
  api.duty.mockResolvedValue(empty);
  await show(true);
  fireEvent.click(screen.getByText(/Manage shifts/));
  const select = (name, value) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
  select('Engineer on duty', 'first');
  select('Backup', 'first');
  expect(screen.getByRole('button', { name: 'Review shift' })).toBeDisabled();
  select('Backup', 'second');
  fireEvent.change(screen.getByLabelText('End in India'), { target: { value: '2026-12-28T10:00' } });
  await click('Review shift');
  expect(screen.getByRole('dialog')).toHaveTextContent(/Mira.*Shyam.*IST/);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Morning cover' } });
  api.duty.mockResolvedValue({ ...empty, current: shift, shifts: [{ ...shift, id: '123' }] });
  await click('Save shift');
  expect(api.changeDuty).toHaveBeenCalledExactlyOnceWith({ action: 'add', reason: 'Morning cover', lead: { id: 'first', revision: 5 },
    backup: { id: 'second', revision: 6 }, start: now, end: shift.end });
  expect(screen.getByRole('alert')).toHaveTextContent('Change unconfirmed');
  expect(screen.getByRole('button', { name: 'Review shift' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Remove shift for Mira/ })).toBeVisible();
  expect(words({ action: 'DUTY_ADDED' })).toContain('Scheduled');
  expect(nextCheck({ action: 'DUTY_ADDED', detail: shift })[0]).toMatch(/IST.*IST.*Shyam/);
  expect(nextCheck({ action: 'DUTY_REMOVED' })[1]).toContain('shift lead');
});

it('withholds a delayed answer spanning a handover and an incomplete answer from an older service', async () => {
  let finish;
  api.duty.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show();
  await act(async () => { await vi.advanceTimersByTimeAsync(9000); finish({ ...today, current: { ...shift, end: now + 5000 } }); });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not check coverage');
  expect(screen.queryByText('Mira')).toBeNull();
  api.duty.mockResolvedValueOnce({ ...today, current: { ...shift, lead: 'Mira@example.org' } });
  await click('Check schedule');
  expect(screen.queryByText(/@/)).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not check coverage');
  await click('Check schedule');
  expect(screen.getByText('Mira')).toBeVisible();
});
