import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import { SupportDraftSettings } from './SupportDraftSettings';

const panel = (id = 'o1') => <SupportDraftSettings accountId="a1" company={{ id, name: 'Demo', code: 'Demo-1' }} />;

vi.mock('@platform/http', async original => ({ ...await original(), apiFetch: vi.fn() }));

const asOf = '2026-12-27T18:50:00Z';
const settings = { enabled: false, dailyLimit: 20, ticketDailyLimit: null, revision: null, asOf,
  used: 0, available: false, recent: [], changes: [] };
const button = name => screen.getByRole('button', { name });
const change = (element, value) => fireEvent.change(element, { target: { value } });
const draft = { startedAt: '2026-12-27T18:29:00Z', date: '2026-12-27', status: 'USED', decidedAt: asOf };

beforeEach(() => {
  apiFetch.mockReset();
});

it('saves consent and limits only on explicit submission, with the version reviewed', async () => {
  apiFetch.mockResolvedValueOnce(settings).mockResolvedValueOnce({ ...settings, enabled: true, dailyLimit: 7, ticketDailyLimit: 2 });
  render(panel());
  const box = await screen.findByRole('checkbox');
  expect(box).not.toBeChecked();
  fireEvent.click(box);
  change(screen.getByLabelText('Daily draft limit'), '7');
  change(screen.getByLabelText(/Daily limit per ticket/), '8');
  expect(screen.getByRole('alert')).toHaveTextContent(/cannot exceed/);
  expect(button('Save settings')).toBeDisabled();
  change(screen.getByLabelText(/Daily limit per ticket/), '2');
  expect(button('Save settings')).toBeDisabled();
  change(screen.getByLabelText('Consent reference'), 'T-1234');
  expect(button('Save settings')).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I verified/));
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Save settings'));
  expect(await screen.findByText('Settings saved.')).toBeVisible();
  expect(apiFetch).toHaveBeenLastCalledWith('/ops/accounts/a1/companies/o1/support-drafts', expect.objectContaining({
    skipTenantHeaders: true, method: 'PUT', body: { enabled: true, consentReference: 'T-1234', consentVerified: true, dailyLimit: 7, ticketDailyLimit: 2, revision: null },
  }));
  expect(screen.getByText('Paused by CLOR')).toBeVisible();
});

it('shows outcomes and a lowered limit for the Ops owner', async () => {
  apiFetch.mockResolvedValueOnce({ ...settings, dailyLimit: 2, used: 3, recent: [draft],
    changes: [{ at: asOf, byMe: false, enabled: false, dailyLimit: 2, ticketDailyLimit: 1 }] });
  render(panel());
  expect(await screen.findByText(/Daily limit reached/)).toBeVisible();
  expect(screen.getByText(/0 remaining/)).toBeVisible();
  expect(screen.getByText('Another editor')).toBeVisible();
  expect(screen.getByText(/Reviewed /)).toBeVisible();
  expect(button('Save settings')).toBeDisabled();
});

it('filters by creation day across IST midnight and resets pagination when filtering', async () => {
  const recent = [{ startedAt: asOf, date: '2026-12-28', status: 'PENDING' }, ...Array(10).fill(draft)];
  apiFetch.mockResolvedValueOnce({ ...settings, recent });
  render(panel());
  const list = await screen.findByRole('list');
  expect(within(list).getAllByRole('listitem')).toHaveLength(10);
  fireEvent.click(button('Next'));
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  change(screen.getByLabelText('History period'), '1');
  expect(within(list).getByText('Awaiting review')).toBeVisible();
  change(screen.getByLabelText('Draft outcome'), 'USED');
  expect(screen.getByText(/No drafts match/)).toBeVisible();
  change(screen.getByLabelText('History period'), '7');
  expect(screen.getByText('1–10 of 10 drafts')).toBeVisible();
});

it('requires a fresh review after a conflicting save and allows clearing the optional cap', async () => {
  apiFetch.mockResolvedValueOnce({ ...settings, revision: asOf, ticketDailyLimit: 2 })
    .mockRejectedValueOnce({ status: 409 }).mockResolvedValueOnce({ ...settings, dailyLimit: 4 });
  render(panel());
  change(await screen.findByLabelText(/Daily limit per ticket/), '');
  fireEvent.click(button('Save settings'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your edits were not saved');
  expect(apiFetch.mock.calls[1][1].body).toEqual({ revision: asOf, enabled: false, ticketDailyLimit: null, dailyLimit: 20 });
  fireEvent.click(button('Discard edits and reload'));
  expect(await screen.findByLabelText('Daily draft limit')).toHaveValue(4);
  expect(button('Save settings')).toBeDisabled();
});

it('ignores a late company response and clears history after access is revoked', async () => {
  let resolveOld;
  apiFetch.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ ...settings, dailyLimit: 3 }).mockRejectedValueOnce({ status: 403 });
  const view = render(panel());
  view.rerender(panel('o2'));
  expect(await screen.findByLabelText('Daily draft limit')).toHaveValue(3);
  await act(async () => resolveOld({ ...settings, recent: [draft] }));
  expect(screen.getByLabelText('Daily draft limit')).toHaveValue(3);
  expect(screen.queryByText(/Reviewed /)).toBeNull();
  change(screen.getByLabelText('Daily draft limit'), '4');
  fireEvent.click(button('Save settings'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Draft history')).toBeNull();
});
