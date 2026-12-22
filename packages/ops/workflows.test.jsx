import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import * as api from './api';
import { CreditWallet } from './CreditWallet';
import { PlatformChecks } from './PlatformChecks';
import { Workflows } from './Workflows';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens the workflow behind each card and follows portal visibility', () => {
  const go = vi.fn();
  render(<Workflows me={{ role: 'BILLING' }} go={go} has={(route) => route !== 'pricing'} />);
  expect(screen.queryByRole('button', { name: /Create prices/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Create offers/ }));
  fireEvent.click(screen.getByRole('button', { name: /Manage subscription credits/ }));
  expect(go.mock.calls).toEqual([['offers'], ['wallet']]);
});

it('shows saved Ops evidence and links to the matching Console run', async () => {
  const run = { id: 'run-1', at: new Date().toISOString(), stores: { platform: true, people: true, payroll: true, accounting: false }, workers: null, signals: null };
  vi.spyOn(api, 'opsPlatformChecks').mockResolvedValue({ configured: true, runs: [] });
  const start = vi.spyOn(api, 'opsRunPlatformChecks').mockResolvedValue({ configured: true, runs: [run] });
  render(<PlatformChecks me={{ role: 'SUPPORT' }} />);
  await screen.findByText('Run platform checks to save the first result.');
  fireEvent.click(screen.getByRole('button', { name: 'Run platform checks' }));
  await screen.findByText('Platform check saved.');
  expect(start).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Open this run in Console' }).getAttribute('href')).toBe('https://console.clor.in/control?task=checks&run=run-1');
  const list = screen.getByRole('list');
  expect(within(list).getByText('Books')).toBeTruthy();
  expect(within(list).getByText('Needs attention')).toBeTruthy();
});

it('shows billing credit activity and reserves balance changes for the billing roles', async () => {
  vi.spyOn(api, 'opsCredits').mockResolvedValue({ account: { name: 'Test company' }, balance: 25000, entries: [
    { id: 'credit', kind: 'GRANT', amount: 25000, reason: 'Subscription courtesy credit', createdAt: new Date().toISOString() },
  ] });
  render(<CreditWallet me={{ role: 'SUPPORT' }} go={vi.fn()} accountId="test-company" />);
  await screen.findByText('Subscription courtesy credit');
  expect(screen.getAllByText('₹250')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Add credits' })).toBeNull();
});

it.each([
  ['automation rules', 'Staff automations', ['alerts', { section: 'automations' }]],
  ['attendance alerts', 'Staff automations', ['alerts', { section: 'automations' }]],
  ['daily calls', 'My work', ['my-work']],
  ['export reports', 'Review reports', ['insights']],
  ['broken sync', 'Check broken connections', ['connections']],
  ['email failed', 'Track an email', ['emailLog']],
  ['saved quote', 'Demo requests', ['demos']],
])('routes a task search for %s to the matching workspace', (search, label, target) => {
  const go = vi.fn();
  render(<Workflows me={{ role: 'READ_ONLY' }} go={go} has={() => true} />);
  fireEvent.change(screen.getByLabelText('Search workflows'), { target: { value: search } });
  fireEvent.click(screen.getByText(label));
  expect(go.mock.calls).toEqual([target]);
});

it('keeps restricted tasks and action labels out of search results', () => {
  render(<Workflows me={{ role: 'READ_ONLY' }} has={path => ['offers', 'demos'].includes(path)} />);
  for (const search of ['create offers', 'automation rules', 'exports']) {
    fireEvent.change(screen.getByLabelText('Search workflows'), { target: { value: search } });
    expect(screen.getByRole('status')).toHaveTextContent('No matching workflows');
  }
});
