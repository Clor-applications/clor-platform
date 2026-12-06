import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

/* Round 67 "whatsnew": a dot on Help while a release note is unread; opening What's new lists the notes and marks them read. */
const fetches = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => fetches.call(...a) }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock('@ui/components/ui/notify', async (original) => ({ ...(await original()), confirmDialog: confirm }));

import HelpMenu from './HelpMenu';

it('preserves a support draft when editing continues and returns focus after discard', async () => {
  fetches.call.mockResolvedValue({ notes: [], unseen: 0 });
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<HelpMenu />);
  const trigger = screen.getByRole('button', { name: 'Help and support' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Ask CLOR support' }));
  const dialog = await screen.findByRole('dialog', { name: 'Ask CLOR support' });
  const subject = within(dialog).getByLabelText('Subject');
  fireEvent.change(subject, { target: { value: 'An unsent request' } });
  const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
  fireEvent.click(cancel);
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(subject).toHaveValue('An unsent request');
  fireEvent.click(cancel);
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('dialog')).toBeNull();
});

describe('What’s new under Help', () => {
  it('shows a dot until the notes are opened, then marks them read', async () => {
    fetches.call.mockImplementation(async (path) => {
      if (path === '/announcements/whats-new') return { notes: [{ id: 'n1', title: 'Proformas in Billing', body: 'Get a proforma with GST from Billing.', on: '2026-11-18T06:00:00Z', seen: false }], unseen: 1 };
      return {};
    });
    render(<HelpMenu />);
    const trigger = await screen.findByRole('button', { name: 'Help and support, something new to read' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /What’s new/ }));
    expect(await screen.findByText('Proformas in Billing')).toBeTruthy();
    expect(screen.getByText('New')).toBeTruthy();
    await waitFor(() => expect(fetches.call).toHaveBeenCalledWith('/announcements/whats-new/seen', expect.objectContaining({ method: 'POST' })));
    expect(screen.getByRole('button', { name: 'Help and support' })).toBeTruthy();
  });

  it('shows service status in Books without loading release notes', async () => {
    document.documentElement.dataset.palette = 'indigo';
    fetches.call.mockClear();
    render(<HelpMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Help and support' }));
    expect(screen.queryByRole('menuitem', { name: /What’s new/ })).toBeNull();
    const status = screen.getByText('CLOR service status').closest('a');
    expect(status).toHaveAttribute('href', 'https://clor.in/status');
    expect(status).toHaveAttribute('target', '_blank');
    expect(fetches.call).not.toHaveBeenCalledWith('/announcements/whats-new');
    delete document.documentElement.dataset.palette;
  });
});
