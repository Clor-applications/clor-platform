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
