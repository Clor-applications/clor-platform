import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import StaffChecks from './StaffChecks';

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const run = (minutes, extra = {}) => ({
  version: 2, at: ago(minutes), failed: false, skipped: {}, opened: 0, closed: 0, kept: 0, retry: false, ...extra,
});
const row = (runs, overrides = {}) => ({
  key: 'lead', current: { enabled: true, version: 2, at: ago(22), team: 'SALES', scope: 'all', minutes: 240, ...overrides },
  versions: [], runs,
});
const panel = (record, go = vi.fn()) => <StaffChecks rows={[record]} expanded fresh canEdit={false} reload={vi.fn()} go={go} />;
afterEach(() => vi.useRealTimers());

it('warns after two expected cycles without a result, even while open, and clears on a new result', () => {
  vi.useFakeTimers();
  const go = vi.fn();
  const ui = render(panel(row([run(19)]), go));
  expect(screen.queryByText(/scheduled result is overdue/i)).toBeNull();
  act(() => vi.advanceTimersByTime(60000));
  expect(screen.getByText(/scheduled result is overdue/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Check new enquiries' }));
  expect(go).toHaveBeenCalledWith('demos', { status: 'NEW' });
  expect(screen.queryByRole('button', { name: /retry|edit check/i })).toBeNull();
  ui.rerender(panel(row([run(0)])));
  expect(screen.queryByText(/scheduled result is overdue/i)).toBeNull();
});

it('uses the current version and does not treat a manual retry as proof of a scheduled check', () => {
  const ui = render(panel(row([run(1, { version: 1, failed: true })])));
  expect(screen.getByText(/scheduled result is overdue/i)).toBeVisible();
  ui.rerender(panel(row([run(1, { retry: true }), run(21, { failed: true })])));
  expect(screen.getByText(/scheduled result is overdue/i)).toBeVisible();
  ui.rerender(panel(row([], { at: ago(1) })));
  expect(screen.getByText(/Waiting for the first check/)).toBeVisible();
  ui.rerender(panel(row([], { enabled: false })));
  expect(screen.queryByText(/scheduled result is overdue/i)).toBeNull();
});

it('rechecks on wake, explains unverified timestamps, and never retries a late schedule', () => {
  vi.useFakeTimers();
  const ui = render(panel(row([run(4)])));
  vi.setSystemTime(Date.now() + 17 * 60000);
  fireEvent(window, new Event('pageshow'));
  expect(screen.getByText(/scheduled result is overdue/i)).toBeVisible();
  for (const at of ['bad', ago(-40)]) {
    ui.rerender(panel(row([run(0, { at })])));
    expect(screen.getByText(/Could not verify the check time/)).toBeVisible();
  }
  expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
});
