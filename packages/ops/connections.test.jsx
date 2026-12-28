import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsBrokenConnections: vi.fn() }));
vi.mock('./api', () => api);

import { FailedUpdates } from './FailedUpdates';
import { BrokenConnections } from './Connections';

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

const items = [
  { kind: 'Attendance reader', id: 'r1', name: 'Gate reader', accountId: 'a1', customer: 'Kaveri Foods', state: 'offline', since: '2026-11-10T06:00:00Z', error: null },
  { kind: 'HR connection', id: 'h1', name: 'Keka (keka)', accountId: 'a2', customer: 'Nila Traders', state: 'error', since: '2026-11-18T06:00:00Z', error: 'Token expired' },
  { kind: 'Attendance reader', id: 'r2', name: 'Dock reader', accountId: 'a2', customer: 'Nila Traders', state: 'error', since: null, error: 'Wrong password' },
];

/* 20 Nov 2026: Background jobs counted failing connections; nothing listed whose they were. */
describe('Broken connections', () => {
  it('lists each one with its customer, what it said and when it last reported, and opens the customer’s Connections', async () => {
    api.opsBrokenConnections.mockResolvedValue({ items, kinds: { 'Attendance reader': 2, 'HR connection': 1 }, customers: 2 });
    const openCustomer = vi.fn();
    render(<BrokenConnections openCustomer={openCustomer} />);
    const rows = within(await screen.findByRole('table', { name: /to review/ })).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('Kaveri Foods');
    expect(rows[1]).toHaveTextContent('Silent');
    expect(rows[1]).toHaveTextContent('Has not called in for a day or more');
    expect(rows[2]).toHaveTextContent('Failing');
    expect(rows[2]).toHaveTextContent('Token expired');
    expect(rows[3]).toHaveTextContent('Unknown');
    const figures = screen.getByLabelText('Broken connection figures');
    expect(figures).toHaveTextContent('3 connections to review');
    expect(figures).toHaveTextContent('2 customers');
    fireEvent.click(within(rows[2]).getByRole('button', { name: 'Nila Traders' }));
    expect(openCustomer).toHaveBeenCalledWith('a2');
  });

  it('shows one kind when its figure is picked, and all again on a second click', async () => {
    api.opsBrokenConnections.mockResolvedValue({ items, kinds: { 'Attendance reader': 2, 'HR connection': 1 }, customers: 2 });
    render(<BrokenConnections openCustomer={() => {}} />);
    await screen.findByRole('table', { name: /to review/ });
    const pick = within(screen.getByLabelText('Broken connection figures')).getByRole('button', { name: /HR connection/ });
    fireEvent.click(pick);
    expect(within(screen.getByRole('table', { name: /to review/ })).getAllByRole('row')).toHaveLength(2);
    fireEvent.click(pick);
    expect(within(screen.getByRole('table', { name: /to review/ })).getAllByRole('row')).toHaveLength(4);
  });

  it('requests only offline readers and keeps the general outage view accessible', async () => {
    api.opsBrokenConnections.mockResolvedValue({ items: [], kinds: {}, customers: 0 });
    const go = vi.fn();
    render(<BrokenConnections readers go={go} />);
    expect(await screen.findByText(/No active readers/)).toBeInTheDocument();
    expect(api.opsBrokenConnections).toHaveBeenCalledWith('readers-offline');
    fireEvent.click(screen.getByText('All broken connections'));
    expect(go).toHaveBeenCalledWith('connections', {});
  });

  it('describes the time window of an empty outage list', async () => {
    api.opsBrokenConnections.mockResolvedValue({ items: [], kinds: {}, customers: 0 });
    render(<BrokenConnections openCustomer={() => {}} />);
    expect(await screen.findByText('No errors, overdue queue reports, waiting punches, recent rejections or day-long outages reported.')).toBeInTheDocument();
  });
});

it('keeps a selected kind on refresh and separates last contact from a replay', async () => {
  const reader = { batch: { replayed: true, sourceCount: 3, received: 3, accepted: 0, duplicates: 2, rejected: 1, invalidTimes: 0, conflictingIds: 1, setAside: 0 } };
  api.opsBrokenConnections.mockResolvedValue({ items: [{ ...items[0], reader, state: 'review' }, items[1]], kinds: { 'Attendance reader': 1, 'HR connection': 1 }, customers: 2 });
  render(<BrokenConnections />);
  fireEvent.click(await screen.findByRole('button', { name: /attendance reader/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  fireEvent.click(await screen.findByText('Check Gate reader'));
  expect(screen.queryByText('Token expired')).toBeNull();
  expect(screen.getByText('Last contact')).toBeVisible();
  expect(screen.getByText(/Resent batch/)).toBeVisible();
  expect(screen.getByText(/reused reader reference/)).toBeVisible();
  expect(screen.getByText(/before payroll/)).toBeVisible();
});

it('marks an old zero unknown and keeps it out of current waiting totals', async () => {
  const queue = { pending: null, staleCount: 0, reportedAt: '2026-12-20T06:00:00Z' };
  api.opsBrokenConnections.mockResolvedValue({ items: [{ ...items[0], kind: 'Site agent', state: 'unknown', queue }], kinds: { 'Site agent': 1 }, customers: 1 });
  render(<BrokenConnections />);
  expect(await screen.findByText('Count unknown')).toBeVisible();
  fireEvent.click(screen.getByText('Check Gate reader'));
  expect(screen.getByText(/Punches waiting at the office · Unknown/)).toBeVisible();
  expect(screen.getByText(/last report showed 0 waiting/)).toBeVisible();
  expect(screen.queryByText(/Punches waiting at the office · 0/)).toBeNull();
  expect(screen.queryByText(/Count unchanged/)).toBeNull();
});

it('keeps a company warning visible with an online reader and removes it after a successful recheck', async () => {
  const base = { items: [], kinds: {}, customers: 0 };
  const alert = { id: 'w', kind: 'no-punches', openedAt: '2026-12-24T19:00:00Z', company: 'Mysuru', customer: 'Kaveri Foods', accountId: 'a1' };
  api.opsBrokenConnections.mockResolvedValueOnce({ ...base, attendanceAlerts: { total: 1, items: [alert] } })
    .mockResolvedValue({ ...base, attendanceAlerts: { total: 0, items: [] } });
  const openCustomer = vi.fn();
  render(<BrokenConnections openCustomer={openCustomer} />);
  const warnings = within(await screen.findByRole('region', { name: /Open attendance alerts/ }));
  expect(warnings.getByText('Mysuru')).toBeVisible();
  expect(warnings.getByText(/25 Dec 2026.*IST/)).toBeVisible();
  expect(screen.queryByText(/day-long outages reported/)).toBeNull();
  fireEvent.click(warnings.getByText('No punches received when the alert opened'));
  expect(warnings.getByText(/Compare the reader log.*before payroll/)).toBeVisible();
  fireEvent.click(warnings.getByRole('button', { name: 'Kaveri Foods' }));
  expect(openCustomer).toHaveBeenCalledWith('a1');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText(/day-long outages reported/)).toBeVisible();
  expect(screen.queryByRole('region', { name: /Open attendance alerts/ })).toBeNull();
});

describe('Failed app updates', () => {
  it('separates failures from waiting updates and opens the affected account without resending', async () => {
    api.opsBrokenConnections.mockResolvedValue({ view: 'webhooks-failed', total: 5, unavailable: 1, truncated: true,
      items: [{ customer: 'Kaveri Foods', accountId: 'a1', failed: 2, oldestAt: '2026-12-27T19:00:00Z' }] });
    const open = vi.fn();
    render(<FailedUpdates openCustomer={open} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Kaveri Foods' }));
    expect(open).toHaveBeenCalledWith('a1');
    expect(api.opsBrokenConnections).toHaveBeenCalledWith('webhooks-failed');
    expect(screen.getByText(/Showing the first/)).toHaveTextContent('1 customer');
    expect(screen.getByText(/unavailable accounts/)).toHaveTextContent('1');
    expect(screen.getByText(/Support checks daily/)).toBeVisible();
    expect(screen.getByText(/28 Dec 2026/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /resend/i })).toBeNull();
  });

  it('rejects an old server response and lets Support check again', async () => {
    api.opsBrokenConnections.mockResolvedValueOnce({ items: [], total: 0 })
      .mockResolvedValue({ view: 'webhooks-failed', items: [], total: 0, unavailable: 0, truncated: false });
    render(<FailedUpdates go={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(/No failed updates/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/No failed updates/)).toBeVisible();
  });
});
