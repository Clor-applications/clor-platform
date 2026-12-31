import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpsAssistants } from './OpsAssistants';
import { opsAssistants, opsPreviewDraft, opsReviewDraft, opsSetSwitch } from './api';

vi.mock('./api', () => ({
  opsAssistants: vi.fn(), opsPreviewDraft: vi.fn(), opsReviewDraft: vi.fn(), opsSetSwitch: vi.fn(),
}));

const now = '2026-12-27T03:00:00.000Z';
const lead = { id: 'lead', updatedAt: now, createdAt: now, company: 'Pilot company' };
const finance = [{ id: 'invoice', number: 'CLOR/001', updatedAt: now, dueDate: now, total: 123456 }];
const current = { incidents: 3, support: 0, leads: 1, reviews: 1, invoices: 1, at: now };
const brief = { current, morning: { ...current, incidents: 2 }, advice: { text: 'Check the alerts.', source: 'local-model' } };
const data = { brief, sales: [lead], finance, used: 2, limit: 30, prices: null };
const go = vi.fn();
const onSaved = vi.fn();
const show = (role, open = true) => render(<OpsAssistants me={{ role }} go={go} onSaved={onSaved} setting={{ open }} />);
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const copy = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
  opsAssistants.mockResolvedValue(data);
  opsPreviewDraft.mockResolvedValue({ id: 'one', text: 'What time works for a demo?', source: 'template' });
});
afterEach(() => vi.unstubAllGlobals());

it('loads nothing when paused and enables the internal assistants independently of support', async () => {
  opsSetSwitch.mockResolvedValue({ switches: [] });
  show('SUPER_ADMIN', false);
  expect(opsAssistants).not.toHaveBeenCalled();
  click('Enable internal assistants');
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(opsSetSwitch).toHaveBeenCalledWith('opsCopilots', { open: true });
});

it('shows owner priorities, morning comparison and links to source records', async () => {
  show('SUPER_ADMIN');
  expect(await screen.findByText('Check the alerts.')).toBeVisible();
  expect(screen.getByText('Morning')).toBeVisible();
  expect(screen.getByText(/No published price/)).toBeVisible();
  click('Payment reviews');
  expect(go).toHaveBeenCalledWith('payments', { status: 'REVIEW' });
  click('CLOR/001');
  expect(go).toHaveBeenCalledWith('invoices', {}, 'invoice');
});

it('distinguishes saved wording from a live model and still waits for approval', async () => {
  const wordingSource = 'reviewed-model';
  opsAssistants.mockResolvedValue({ ...data, wordingSource, modelConfigured: false,
    brief: { ...brief, advice: { text: 'Check the oldest urgent support ticket.', source: wordingSource } } });
  opsPreviewDraft.mockResolvedValue({ id: 'saved', text: 'Would a short demo still be helpful?', source: wordingSource });
  show('SUPER_ADMIN');
  expect(await screen.findByText('· Saved AI wording')).toBeVisible();
  expect(screen.getByText(/2 of 30 previews today · Saved AI wording/)).toBeVisible();
  click('Draft follow-up');
  expect(await screen.findByText('Pilot company · Saved AI wording')).toBeVisible();
  expect(screen.queryByText(/Local model/)).toBeNull();
  expect(opsReviewDraft).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
});

it('labels device wording only on the preview that the server accepted', async () => {
  opsAssistants.mockResolvedValue({ ...data, finance: null, brief: null, wordingSource: 'reviewed-model' });
  opsPreviewDraft.mockResolvedValue({ id: 'device', text: 'How many users need access?', source: 'on-device' });
  show('SALES');
  fireEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
  expect(await screen.findByText('Pilot company · On-device AI')).toBeVisible();
  expect(screen.queryByText(/Saved AI wording/)).toBeNull();
  expect(copy).not.toHaveBeenCalled();
  expect(opsReviewDraft).not.toHaveBeenCalled();
});

it('requires approval before copying a Sales suggestion', async () => {
  opsAssistants.mockResolvedValue({ ...data, finance: null, brief: null });
  opsReviewDraft.mockResolvedValue({ decision: 'COPY' });
  show('SALES');
  fireEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
  expect(await screen.findByText('What time works for a demo?')).toBeVisible();
  expect(screen.getByRole('group', { name: 'Preview and approval' })).toHaveFocus();
  expect(screen.queryByText('Finance reminders')).toBeNull();
  expect(screen.queryByText('Pause internal assistants')).toBeNull();
  expect(opsPreviewDraft).toHaveBeenCalledWith({ kind: 'sales', id: 'lead', updatedAt: now });
  expect(copy).not.toHaveBeenCalled();
  click('Approve and copy');
  expect(await screen.findByText(/Copied for editing/)).toBeVisible();
  expect(copy).toHaveBeenCalledWith('What time works for a demo?');
});

it('never copies a stale or discarded reminder', async () => {
  opsAssistants.mockResolvedValue({ ...data, sales: null, brief: null });
  opsReviewDraft.mockRejectedValueOnce({ status: 409 }).mockResolvedValueOnce({ decision: 'DISCARD' });
  show('BILLING');
  fireEvent.click(await screen.findByRole('button', { name: 'Draft reminder' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Approve and copy' }));
  await screen.findByRole('alert');
  await waitFor(() => expect(screen.getByText('Draft reminder')).toBeEnabled());
  click('Draft reminder');
  fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  await screen.findByText('Draft discarded.');
  expect(copy).not.toHaveBeenCalled();
});

it('shows owner decisions first and skips held or changed records when choosing the next prepared draft', async () => {
  const urgent = {
    incidents: [{ id: 'alert', title: 'Mail queue stalled', firstSeenAt: now }],
    support: [{ id: 'ticket', number: 1002, updatedAt: now }],
    payments: [{ id: 'review', number: 'CLOR/002', updatedAt: now }],
  };
  const work = [
    { kind: 'finance', id: 'invoice', updatedAt: now, held: true },
    { kind: 'sales', id: 'lead', updatedAt: now, held: false },
    { kind: 'sales', id: 'changed', updatedAt: '2026-12-25T03:00:00.000Z', held: false },
  ];
  const team = { lastRun: now, urgent, work, reviewed: 2 };
  const changed = { ...lead, createdAt: '2026-12-20T03:00:00.000Z', id: 'changed', company: 'Updated enquiry' };
  opsAssistants.mockResolvedValueOnce({ ...data, sales: [changed, lead], team })
    .mockResolvedValue({ ...data, sales: [], team: { ...team, reviewed: 3 } });
  opsReviewDraft.mockResolvedValue({ decision: 'DISCARD' });
  show('SUPER_ADMIN');
  expect(await screen.findByText('Today’s work')).toBeVisible();
  expect(screen.getByText('Next draft · Pilot company')).toBeVisible();
  click('Check alerts');
  expect(go).toHaveBeenCalledWith('alerts', {});
  click('Review ticket');
  expect(go).toHaveBeenCalledWith('tickets', {}, 'ticket');
  click('Review payment');
  expect(go).toHaveBeenCalledWith('invoices', {}, 'review');
  fireEvent.click(screen.getByText('All follow-ups (3)'));
  expect(screen.getByText(/On hold at the last check/)).toBeVisible();
  expect(screen.getByText('Prepare draft')).toBeVisible();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  click('Review next draft');
  await screen.findByText('What time works for a demo?');
  expect(opsPreviewDraft).toHaveBeenCalledWith({ kind: 'sales', id: 'lead', updatedAt: now });
  click('Discard');
  await screen.findByText('Draft discarded.');
  await waitFor(() => expect(screen.queryByText('Review next draft')).toBeNull());
  expect(copy).not.toHaveBeenCalled();
});

it('honours the Sales order inside the existing Finance slots without opening a draft', async () => {
  const older = { ...lead, id: 'earlier', company: 'Earlier demo', createdAt: '2026-12-20T03:00:00.000Z' };
  const invoice = { ...finance[0], dueDate: '2026-12-25T03:00:00.000Z' };
  const work = [lead, older, invoice].map(row => ({
    kind: row === invoice ? 'finance' : 'sales', id: row.id, updatedAt: now, held: false,
  }));
  const team = { salesRanked: true, lastRun: now, reviewed: 0, work, urgent: { incidents: [], support: [], payments: [] } };
  opsAssistants.mockResolvedValue({ ...data, sales: [lead, older], finance: [invoice], team });
  show('SUPER_ADMIN');
  expect(await screen.findByText('Next draft · Pilot company')).toBeVisible();
  fireEvent.click(screen.getByText('All follow-ups (3)'));
  const labels = screen.getAllByRole('button', { name: /^(Pilot company|Earlier demo|CLOR\/001)$/ }).map(node => node.textContent);
  expect(labels).toEqual(['Pilot company', 'CLOR/001', 'Earlier demo']);
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  expect(opsReviewDraft).not.toHaveBeenCalled();
});

it('keeps private triage reasons beside review links without sending or preparing a draft', async () => {
  const urgent = {
    incidents: [{ id: 'a', title: 'Mail queue', firstSeenAt: now, signal: 'unacknowledged' }],
    support: [{ id: 't1', number: 10, updatedAt: now, signal: 'follow_up' },
      { id: 't2', number: 11, updatedAt: now, signal: 'unassigned' }],
    payments: [{ id: 'i', number: 'CLOR/002', updatedAt: now, signal: 'past_due' }],
  };
  opsAssistants.mockResolvedValue({ ...data, team: { lastRun: now, urgent, work: [], reviewed: 0 } });
  show('SUPER_ADMIN');
  expect(await screen.findByText(/Unacknowledged · Critical/)).toBeVisible();
  expect(screen.getByText(/Follow-up due · Last updated/)).toBeVisible();
  expect(screen.getByText(/Unassigned · Last updated/)).toBeVisible();
  expect(screen.getByText(/Past due · Verify payment/)).toBeVisible();
  fireEvent.click(screen.getAllByRole('button', { name: 'Review ticket' })[0]);
  expect(go).toHaveBeenCalledWith('tickets', {}, 't1');
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  expect(opsReviewDraft).not.toHaveBeenCalled();
});
