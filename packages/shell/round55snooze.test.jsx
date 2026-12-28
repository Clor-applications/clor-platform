import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

/* Round 55 (snooze A): "Remind me tomorrow" takes a notice off the bell at once; the server brings it back at 9 AM. */
const bellApi = vi.hoisted(() => ({
  getInbox: vi.fn(async () => ({ unread: 1, notifications: [{ id: 'n1', kind: 'people.approval', title: 'Waiting for you: Selvi leave', body: null, createdAt: new Date().toISOString(), readAt: null }] })),
  markRead: vi.fn(async () => ({})),
  markAllRead: vi.fn(async () => ({})),
  getMutes: vi.fn(async () => []),
  setMute: vi.fn(async () => []),
  snoozeNotice: vi.fn(async () => ({ unread: 0 })),
}));
vi.mock('@ui/api/notifications', () => bellApi);

import NotificationBell from './NotificationBell';

it('Remind me tomorrow takes the notice off the list and asks the server to bring it back', async () => {
  render(<NotificationBell tenantKey="t1" onOpen={() => {}} />);
  await waitFor(() => expect(bellApi.getInbox).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: /Notifications/ }));
  const snooze = await screen.findByRole('button', { name: 'Remind me tomorrow: Waiting for you: Selvi leave' });
  bellApi.getInbox.mockResolvedValue({ unread: 0, notifications: [] });
  fireEvent.click(snooze);
  expect(bellApi.snoozeNotice).toHaveBeenCalledWith('n1');
  await waitFor(() => expect(screen.queryByText('Waiting for you: Selvi leave')).toBeNull());
});

const report = { id: 'r1', title: 'Review company activity · 29 Feb 2024', kind: 'workspace.activity_report',
  body: 'Open in Admin Centre', createdAt: '2024-03-01T03:30:00Z', readAt: null };
const present = { unread: 1, notifications: [report] };
const empty = { unread: 0, notifications: [] };

it('keeps the confirmed reminder out of the bell when a previous read finishes late', async () => {
  let finish;
  bellApi.getInbox.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(present).mockResolvedValue(empty);
  bellApi.snoozeNotice.mockResolvedValueOnce({ snoozedUntil: '2024-03-02T03:30:00Z', unread: 0 });
  render(<NotificationBell tenantKey="west" />);
  fireEvent.click(screen.getByRole('button', { name: /^Notifications/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Remind me tomorrow: Review/ }));
  await screen.findByText(/Reminder set for 2 Mar.*9:00 am IST/i);
  await act(async () => { finish(present); });
  expect(screen.queryByText(report.title)).toBeNull();
  expect(screen.queryByRole('button', { name: /1 unread/ })).toBeNull();
});

it('recovers an unconfirmed reminder with a read only and keeps feedback in the right company', async () => {
  bellApi.getInbox.mockResolvedValue(present);
  bellApi.snoozeNotice.mockClear().mockRejectedValueOnce(new Error('Connection lost'));
  const view = render(<NotificationBell tenantKey="west" />);
  fireEvent.click(screen.getByRole('button', { name: /^Notifications/ }));
  const remind = await screen.findByRole('button', { name: /Remind me tomorrow: Review/ });
  bellApi.getInbox.mockRejectedValue(new Error('Unavailable'));
  remind.focus();
  fireEvent.click(remind);
  expect(await screen.findByText(/could not confirm the reminder/i)).toBeVisible();
  expect(screen.getByText(/Refresh Scheduled activity links/)).toHaveFocus();
  expect(screen.queryByText(/No notifications yet/)).toBeNull();
  bellApi.getInbox.mockResolvedValue(present);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(report.title)).toBeVisible();
  expect(bellApi.snoozeNotice).toHaveBeenCalledTimes(1);
  bellApi.getInbox.mockResolvedValue(empty);
  view.rerender(<NotificationBell tenantKey="east" />);
  expect(screen.queryByText(/could not confirm the reminder/i)).toBeNull();
  expect(screen.queryByText(report.title)).toBeNull();
});
