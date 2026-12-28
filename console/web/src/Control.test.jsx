import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './api';
import Control from './Control';
import { GuardProvider } from './kit';

const readiness = {
  api: { healthy: true },
  databases: [{ id: 'people', name: 'People and Attendance', healthy: false }],
  surfaces: [
    { id: 'people', name: 'People', url: 'https://people.clor.in/', status: 200 },
    { id: 'books', name: 'Books', url: 'https://books.clor.in/', status: 503 },
  ],
};

const release = { next: 'TESTS', head: { short: 'abcdef1', sha: 'abcdef1' + '2'.repeat(33) }, serving: 'rel-1234567' };

beforeEach(() => {
  vi.spyOn(api, 'control').mockResolvedValue(readiness);
  vi.spyOn(api, 'releases').mockResolvedValue(release);
  vi.spyOn(api, 'runTests').mockResolvedValue({ ok: true });
  vi.spyOn(api, 'stage').mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

function show(role, task = 'health', app) {
  const url = new URLSearchParams({ task });
  if (app) url.set('app', app);
  window.history.replaceState({}, '', `/control?${url}`);
  const go = vi.fn();
  render(<GuardProvider><Control me={{ role, github: { connected: true } }} go={go} /></GuardProvider>);
  return go;
}

describe('platform control page', () => {
  it('filters health checks and opens an issue with the selected app', async () => {
    const go = show('VIEWER');
    expect(await screen.findByText('HTTP 503')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Show' }), { target: { value: 'review' } });
    const pages = within(screen.getByRole('list', { name: 'Public pages' }));
    expect(pages.queryByRole('link', { name: 'People' })).toBeNull();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    fireEvent.click(pages.getByRole('link', { name: 'Investigate Books' }));
    expect(go).toHaveBeenCalledWith('/control?task=issue&app=books');
  });

  it('prepares an app-specific brief when clipboard access is unavailable', async () => {
    show('VIEWER', 'issue', 'books');
    expect((await screen.findByRole('combobox', { name: 'Choose the affected app' })).value).toBe('books');
    fireEvent.change(screen.getByRole('combobox', { name: 'Choose what went wrong' }), { target: { value: 'result' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy issue brief' }));
    const brief = await screen.findByRole('textbox', { name: 'Issue brief' });
    expect(brief.value).toContain('App: https://books.clor.in/');
    expect(brief.value).toContain('Symptom: Wrong result');
    expect(brief.value).toContain('Public page check: HTTP 503');
  });

  it('shows the managed destination and preserves owner-only Console access', async () => {
    await act(async () => { show('VIEWER', 'operations'); });
    expect(screen.getByRole('link', { name: /Background jobs/ }).getAttribute('href')).toBe('https://ops.clor.in/#/health');
    expect(screen.queryByRole('link', { name: /Console access/ })).toBeNull();
  });

  it('guides a Viewer through price and access checks without sending or changing anything', async () => {
    await act(async () => { show('VIEWER', 'operations'); });
    const choose = screen.getByLabelText('What does the client need?');
    const advice = () => screen.getByRole('status', { name: 'Suggested next step' });
    fireEvent.change(choose, { target: { value: 'Missing or sample prices' } });
    expect(screen.getByRole('link', { name: /Open Demo pricing/ })).toHaveAttribute('href', 'https://ops.clor.in/#/demoPricing');
    const prices = screen.getByLabelText('What does Demo pricing show?');
    fireEvent.change(prices, { target: { value: 'Sample prices' } });
    expect(advice()).toHaveTextContent(/never send/i);
    fireEvent.change(prices, { target: { value: 'Could not check prices' } });
    expect(advice()).toHaveTextContent(/Refresh prices/);
    expect(advice()).not.toHaveTextContent(/publish a price book/);
    fireEvent.click(screen.getByText('Prepare a note for Finance'));
    expect(screen.getByText(/Please check published plans/)).toBeVisible();
    fireEvent.change(choose, { target: { value: 'Review member access' } });
    expect(screen.queryByText(/Please check published plans/)).toBeNull();
    const usage = screen.getByLabelText('What does Usage show?');
    expect(usage).toHaveValue('');
    fireEvent.change(usage, { target: { value: 'Never signed in' } });
    expect(advice()).toHaveTextContent(/invitation/i);
    fireEvent.change(usage, { target: { value: 'Away for 30 days or more' } });
    expect(advice()).toHaveTextContent(/check with the member/i);
    fireEvent.change(usage, { target: { value: 'Seat counts unavailable' } });
    expect(advice()).toHaveTextContent(/Try again/);
    expect(screen.getByRole('link', { name: /Open Support tickets/ })).toHaveAttribute('href', 'https://ops.clor.in/#/tickets');
    expect(api.runTests).not.toHaveBeenCalled();
    expect(api.stage).not.toHaveBeenCalled();
  });

  it('offers a staff handover without changing a customer or requesting a release', async () => {
    await act(async () => { show('VIEWER', 'operations'); });
    const choose = screen.getByLabelText('What does the client need?');
    fireEvent.change(choose, { target: { value: 'Price or approval' } });
    expect(screen.getByRole('link', { name: /Open Demo requests/ })).toHaveAttribute('href', 'https://ops.clor.in/#/demos');
    fireEvent.click(screen.getByText('Prepare a note for Billing'));
    expect(screen.getByText(/Please compare the saved quote/)).toBeVisible();
    fireEvent.change(choose, { target: { value: 'Free trial' } });
    expect(screen.queryByText(/Please compare the saved quote/)).toBeNull();
    expect(screen.getByRole('link', { name: /Open Trials/ })).toHaveAttribute('href', 'https://ops.clor.in/#/trials');
    fireEvent.change(choose, { target: { value: 'Company setup' } });
    expect(screen.getByText(/ask Billing to check the plan/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Open Demo requests/ })).toHaveAttribute('href', 'https://ops.clor.in/#/demos');
    fireEvent.click(screen.getByText('Prepare a note for Sales'));
    expect(screen.getByText(/No change to access or billing/)).toBeVisible();
    expect(screen.getByText(/off for this company/)).toBeVisible();
    fireEvent.change(choose, { target: { value: 'Blocked setup step' } });
    expect(screen.getByText(/missing notice does not mean/)).toBeVisible();
    expect(screen.getByText(/reload assignments/)).toBeVisible();
    expect(screen.queryByText(/No change to access or billing/)).toBeNull();
    expect(screen.getByRole('link', { name: /Open Support tickets/ })).toHaveAttribute('href', 'https://ops.clor.in/#/tickets');
    expect(api.stage).not.toHaveBeenCalled();
  });

  it('accepts only a known question and drops the old handover on navigation', async () => {
    window.history.replaceState({}, '', '/control?task=operations&question=client-payment');
    const view = () => <GuardProvider><Control me={{ role: 'VIEWER' }} go={vi.fn()} /></GuardProvider>;
    const page = render(view());
    expect(await screen.findByLabelText('What does the client need?')).toHaveValue('Payment problem');
    expect(screen.getByText(/Please hold off on paying again/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Open Payments in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/payments');
    window.history.replaceState({}, '', '/control?task=operations&question=private999');
    page.rerender(view());
    expect(screen.getByLabelText('What does the client need?')).toHaveValue('');
    expect(screen.queryByText(/Please hold off on paying again/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Open Payments in Ops/ })).toBeNull();
    expect(screen.queryByText(/private999/)).toBeNull();
    expect(api.stage).not.toHaveBeenCalled();
  });

  it('hides an old test success when the check is unavailable', async () => {
    vi.mocked(api.releases).mockResolvedValue({ ...release, reachable: false, next: 'UNKNOWN', testsAvailable: false, tests: { status: 'completed', conclusion: 'success' } });
    show('VIEWER', 'release');
    expect(await screen.findByText('Could not check')).toBeVisible();
    expect(screen.queryByText('Passed')).toBeNull();
  });

  it('keeps release actions read-only for viewers', async () => {
    show('VIEWER', 'release');
    expect(await screen.findByText(/Full tests must pass/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run full tests' })).toBeNull();
  });

  it('lets a connected engineer advance from tests to preparing staging', async () => {
    vi.mocked(api.releases).mockResolvedValueOnce(release).mockResolvedValue({
      ...release, next: 'STAGE', tests: { status: 'completed', conclusion: 'success' },
    });
    show('ENGINEER', 'release');
    fireEvent.click(await screen.findByRole('button', { name: 'Run full tests' }));
    expect(await screen.findByText(/accepted the full test run/)).toBeTruthy();
    const prepare = await screen.findByRole('button', { name: 'Prepare staging' });
    expect(prepare.disabled).toBe(false);
    fireEvent.click(prepare);
    expect(await screen.findByText(/staging workflow has started/)).toBeTruthy();
    expect(api.runTests).toHaveBeenCalledWith(release.head.sha);
    expect(api.stage).toHaveBeenCalledWith(release.head.sha);
    expect(api.runTests).toHaveBeenCalledTimes(1);
    expect(api.stage).toHaveBeenCalledTimes(1);
  });
});
