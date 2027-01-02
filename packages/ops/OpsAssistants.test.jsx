import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpsAssistants } from './OpsAssistants';
import { opsAssistants, opsPreviewDraft, opsReviewDraft, opsTestModel, opsSetSwitch } from './api';

vi.mock('./api', () => ({
  opsAssistants: vi.fn(), opsPreviewDraft: vi.fn(), opsReviewDraft: vi.fn(), opsTestModel: vi.fn(), opsSetSwitch: vi.fn(),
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
  fireEvent.click(screen.getByText('AI diagnostics'));
  expect(await screen.findByText(/Draft · .*IST/)).toBeVisible();
  expect(screen.getByText('On-device AI')).toBeVisible();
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
  opsAssistants.mockResolvedValueOnce({ ...data, sales: [changed, { ...lead, nextStep: 'Check the Tally migration' }], team })
    .mockResolvedValue({ ...data, sales: [], team: { ...team, reviewed: 3 } });
  opsReviewDraft.mockResolvedValue({ decision: 'DISCARD' });
  show('SUPER_ADMIN');
  expect(await screen.findByText('Today’s work')).toBeVisible();
  expect(screen.getByText('Next draft · Pilot company')).toBeVisible();
  expect(screen.getByText('Check the Tally migration')).toBeVisible();
  expect(screen.queryByText(/Arrange a demo/)).toBeNull();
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

it('runs a browser-only sample without a lead, approval or preview allowance', async () => {
  const prompt = vi.fn().mockResolvedValueOnce('Would you prefer monthly or yearly billing?')
    .mockResolvedValueOnce('Should we promise a refund?');
  const create = vi.fn().mockResolvedValue({ prompt, destroy: vi.fn() });
  const availability = vi.fn().mockResolvedValue('available');
  vi.stubGlobal('LanguageModel', { availability, create });
  opsAssistants.mockResolvedValue({ ...data, sales: [], finance: null, used: 30, wordingSource: 'reviewed-model' });
  show('SALES');
  fireEvent.click(await screen.findByText('AI diagnostics'));
  expect(await screen.findByText('Ready')).toBeVisible();
  expect(create).not.toHaveBeenCalled();
  click('Test AI');
  expect(await screen.findByText('Sample passed · On-device AI')).toBeVisible();
  expect(screen.getByText(/Sample · .*IST/)).toBeVisible();
  expect(screen.getByText('30 of 30 previews today · Saved AI wording')).toBeVisible();
  expect(screen.getByText('Default draft source')).toBeVisible();
  click('Test AI');
  expect(await screen.findByText('Sample unsuccessful.')).toBeVisible();
  expect(screen.queryByText(/promise a refund/)).toBeNull();
  expect(screen.getByText(/Sample · .*IST/)).toBeVisible();
  expect(opsAssistants).toHaveBeenCalledOnce();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  expect(opsReviewDraft).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
});

it('shows why a real preview fell back and keeps it separate from a browser check', async () => {
  vi.stubGlobal('LanguageModel', undefined);
  opsPreviewDraft.mockResolvedValue({ source: 'template', text: 'Question?', device: { reason: 'override' } });
  show('SALES');
  fireEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
  await screen.findByText('Pilot company · Template');
  fireEvent.click(screen.getByText('AI diagnostics'));
  expect(await screen.findByText('Unsupported')).toBeVisible();
  expect(screen.getByText('Last preview source')).toBeVisible();
  expect(screen.getByText(/server selected a different wording provider/)).toBeVisible();
  click('Test AI');
  expect(await screen.findByText(/does not expose the built-in language model/)).toBeVisible();
  expect(screen.getByText('None in this view')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Approve and copy' })).toBeEnabled();
  expect(opsPreviewDraft).toHaveBeenCalledOnce();
  expect(opsReviewDraft).not.toHaveBeenCalled();
});

it('tests server AI with no browser model and labels the actual fallback before approval', async () => {
  vi.stubGlobal('LanguageModel', undefined);
  opsAssistants.mockResolvedValue({ ...data, centralEnabled: true, wordingSource: 'server-model', finance: null, brief: null });
  opsTestModel.mockResolvedValueOnce({ status: 'accepted', question: 'Do you prefer monthly or annual billing?' })
    .mockRejectedValueOnce(new Error('offline'));
  opsPreviewDraft.mockResolvedValueOnce({ id: 'fallback', text: 'What time works for a demo?', source: 'reviewed-model' });
  show('SALES');
  fireEvent.click(await screen.findByText('AI diagnostics'));
  expect(await screen.findByText('Configured')).toBeVisible();
  click('Test server AI');
  expect(await screen.findByText(/Sample passed · Server AI/)).toBeVisible();
  expect(opsTestModel).toHaveBeenCalledWith();
  click('Test server AI');
  expect(await screen.findByText(/Server AI unavailable/)).toBeVisible();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  click('Draft follow-up');
  expect(await screen.findByText('Pilot company · Saved AI wording')).toBeVisible();
  expect(screen.getByText(/Server AI could not provide verified wording/)).toBeVisible();
  expect(opsPreviewDraft).toHaveBeenCalledWith({ kind: 'sales', id: 'lead', updatedAt: now }, true);
  expect(opsReviewDraft).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
});
