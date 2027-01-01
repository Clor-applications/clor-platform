import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getInbox, markRead, markAllRead, snoozeNotice } from '@ui/api/notifications';
import { notify } from '@ui/components/ui/notify';
import NotificationBell from './NotificationBell';

vi.mock('@ui/api/notifications', () => ({
  getInbox: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), snoozeNotice: vi.fn(),
  getMutes: async () => [], setMute: vi.fn(),
}));
vi.mock('@ui/components/ui/notify', () => ({ notify: { error: vi.fn() } }));

const inbox = (id) => ({
  unread: 1, notifications: [{ id, kind: 'people.approval', title: id, createdAt: new Date().toISOString(), readAt: null }],
});

beforeEach(() => {
  vi.resetAllMocks();
  getInbox.mockResolvedValue(inbox('First'));
});

async function open() {
  const view = render(<NotificationBell tenantKey="one" />);
  fireEvent.click(await screen.findByRole('button', { name: /Notifications, 1 unread/ }));
  await screen.findByText('First');
  return view;
}

it.each([
  ['First', markRead],
  ['Mark all read', markAllRead],
  ['Remind me tomorrow: First', snoozeNotice],
])('updates the badge immediately for %s and rolls back even if the next refresh fails', async (label, save) => {
  const pending = Promise.withResolvers();
  save.mockReturnValue(pending.promise);
  await open();
  getInbox.mockRejectedValue(new Error('offline'));
  fireEvent.click(label === 'First' ? screen.getByText(label) : screen.getByRole('button', { name: label }));
  expect(save).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /Notifications, 1 unread/ })).toBeNull();
  await act(async () => pending.reject(new Error('offline')));
  expect(await screen.findByRole('button', { name: /Notifications, 1 unread/ })).toBeInTheDocument();
  expect(notify.error).toHaveBeenCalledOnce();
});

it('does not roll back a confirmed read when an older inbox response arrives late', async () => {
  const stale = Promise.withResolvers();
  getInbox.mockResolvedValueOnce(inbox('First')).mockReturnValueOnce(stale.promise);
  markAllRead.mockResolvedValue({});
  await open();
  getInbox.mockResolvedValue({ unread: 0, notifications: [] });
  fireEvent.click(screen.getByText('Mark all read'));
  await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(3));
  await act(async () => stale.resolve(inbox('First')));
  expect(screen.queryByText('First')).toBeNull();
  expect(screen.queryByText('Mark all read')).toBeNull();
});

it('ignores a delayed failure after a company switch', async () => {
  const pending = Promise.withResolvers();
  markAllRead.mockReturnValue(pending.promise);
  const { rerender } = await open();
  fireEvent.click(screen.getByText('Mark all read'));
  getInbox.mockResolvedValue(inbox('Second'));
  rerender(<NotificationBell tenantKey="two" />);
  fireEvent.click(await screen.findByRole('button', { name: /Notifications, 1 unread/ }));
  await screen.findByText('Second');
  await act(async () => pending.reject(new Error('old company')));
  expect(screen.queryByText('First')).toBeNull();
  expect(notify.error).not.toHaveBeenCalled();
});
