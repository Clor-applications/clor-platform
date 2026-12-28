import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AiWorkspace } from './AiWorkspace';
import { Monitoring } from './Monitoring';
import { opsAiCosts, opsAiHealth, opsAiUsage } from './api';

vi.mock('./api', () => ({
  opsAiCosts: vi.fn(), opsAiHealth: vi.fn(), opsAiUsage: vi.fn(),
  opsSwitches: vi.fn().mockResolvedValue({ switches: [{ name: 'aiWorkspace', open: false }] }),
  opsDraftActivity: vi.fn().mockResolvedValue({ created: 0, used: 0, discarded: 0 }),
}));
const at = '2026-12-01T13:15:00Z';
const health = { at, issues: ['budget', 'incomplete'], stale: false };
const empty = { ratePaise: null, budgetPaise: null, revision: null };
const report = {
  asOf: at, settings: empty, health, modelConfigured: true,
  daily: [
    { date: '2026-11-30', drafts: [], model: [] },
    { date: '2026-12-01',
      drafts: [{ agent: 'sales', created: 8, chosen: 3, discarded: 1 }],
      model: [{ agent: 'sales', attempts: 3, accepted: 1, rejected: 1, failed: 1, durationMs: 450,
        tokens: 1500, missingTokens: 1, missingCost: 1, milliPaise: 123500 }] },
  ],
};
const click = name => fireEvent.click(screen.getByRole('button', { name, exact: true }));
beforeEach(() => {
  vi.clearAllMocks();
  opsAiHealth.mockResolvedValue(health);
  opsAiUsage.mockResolvedValue(report);
});

it('keeps monitoring and automated warnings private to Ops owners', async () => {
  const view = render(<AiWorkspace me={{ role: 'SUPPORT' }} />);
  expect(await screen.findByText('Off for all companies')).toBeVisible();
  expect(screen.queryByText('Monitoring')).toBeNull();
  expect(opsAiHealth).not.toHaveBeenCalled();
  view.rerender(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} />);
  expect(await screen.findByText('AI monitoring needs attention.')).toBeVisible();
  click('Review checks');
  expect(await screen.findByText(/reached the daily budget/)).toBeVisible();
  view.rerender(<AiWorkspace me={{ role: 'SALES' }} />);
  expect(screen.queryByText('Cost settings')).toBeNull();
});

it('shows review rates and partial estimates, and fetches each selected window', async () => {
  render(<Monitoring />);
  const drafts = await screen.findByRole('table', { name: 'Draft reviews by assistant' });
  expect(within(drafts).getByText('75%')).toBeVisible();
  const model = screen.getByRole('table', { name: 'Model results by assistant' });
  expect(within(model).getByText('₹1.24 (partial)')).toBeVisible();
  expect(within(model).getByText('150 ms')).toBeVisible();
  expect(screen.getByText(/Cost unavailable for 1 of 3/)).toBeVisible();
  expect(opsAiUsage).toHaveBeenCalledWith(7);
  click('Last 30 days');
  await waitFor(() => expect(opsAiUsage).toHaveBeenCalledWith(30));
  click('Today');
  await waitFor(() => expect(opsAiUsage).toHaveBeenCalledWith(1));
});

it('distinguishes an unknown rate from zero and does not treat stale checks as current', async () => {
  opsAiUsage.mockResolvedValueOnce({ ...report, health: { ...health, stale: true },
    daily: [{ ...report.daily[1], model: [{ ...report.daily[1].model[0], missingCost: 3, milliPaise: 0 }] }] });
  render(<Monitoring />);
  expect(await screen.findByText(/check is out of date/)).toBeVisible();
  expect(screen.queryByText(/reached the daily budget/)).toBeNull();
  expect(screen.getAllByText('Unknown')).toHaveLength(2);
  expect(screen.queryByText('₹0')).toBeNull();
});

it('validates rupees, preserves an explicitly zero rate and saves versioned settings in paise', async () => {
  opsAiUsage.mockResolvedValueOnce({ ...report, settings: { ...empty, revision: at } });
  opsAiCosts.mockResolvedValue({ saved: true });
  render(<Monitoring />);
  const budget = await screen.findByLabelText(/Daily warning budget/);
  const rate = screen.getByLabelText(/Rate per 1,000 tokens/);
  expect(rate).toHaveValue('');
  fireEvent.change(rate, { target: { value: '0' } });
  fireEvent.change(budget, { target: { value: '-1' } });
  click('Save cost settings');
  expect(await screen.findByText(/Enter a positive budget/)).toBeVisible();
  expect(opsAiCosts).not.toHaveBeenCalled();
  fireEvent.change(budget, { target: { value: '123.45' } });
  click('Save cost settings');
  expect(await screen.findByText(/Cost settings saved/)).toBeVisible();
  expect(opsAiCosts).toHaveBeenCalledWith({ ratePaise: 0, budgetPaise: 12345, revision: at });
  expect(opsAiUsage).toHaveBeenCalledTimes(2);
});
