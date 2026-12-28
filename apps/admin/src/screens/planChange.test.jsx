import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

/* Platform audit, 11 Nov 2026: Workspace, Billing lets the customer ask to move to People, ask for other changes, and stop renewing. */
const fetches = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => fetches.call(...a) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: toast }));

import PlanChange from './PlanChange';

const attendance = (extra = {}) => ({
  ownedApps: ['attendance'], mayChangePlan: true, planChangeReceipts: true, mayStopPlan: true,
  subscription: { status: 'active', currentPeriodEnd: '2026-12-10T00:00:00Z', cancelAtPeriodEnd: false }, ...extra,
});

describe('changing the plan', () => {
  it('an Attendance customer asks to move to People; it goes to sales as a ticket', async () => {
    fetches.call.mockImplementation(async (path) => (path === '/billing/subscription' ? attendance() : { ticket: { id: 'case-42', code: 'T-42' } }));
    render(<PlanChange />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '60 employees' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to CLOR' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('T-42')));
    const sent = fetches.call.mock.calls.find(([p]) => p === '/billing/plan-change');
    expect(sent[1].body).toEqual({ kind: 'UPGRADE_PEOPLE', app: null, note: '60 employees', submissionId: expect.any(String) });
  });

  it('the owner stops renewing, with a reason, and can keep the plan after', async () => {
    let stopped = false;
    fetches.call.mockImplementation(async (path) => {
      if (path === '/billing/cancel') { stopped = true; return { cancelAtPeriodEnd: true }; }
      if (path === '/billing/resume') { stopped = false; return { cancelAtPeriodEnd: false }; }
      return attendance({ subscription: { status: 'active', currentPeriodEnd: '2026-12-10T00:00:00Z', cancelAtPeriodEnd: stopped } });
    });
    render(<PlanChange />);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop renewing' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Too costly' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop renewing' }));
    expect(await screen.findByText(/Renewal is off.*10 Dec 2026/)).toBeTruthy();
    expect(fetches.call.mock.calls.find(([p]) => p === '/billing/cancel')[1].body).toEqual({ reason: 'Too costly' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep the plan' }));
    expect(stopped).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn renewal back on' }));
    expect(await screen.findByRole('button', { name: 'Stop renewing' })).toBeTruthy();
  });

  it.each([true, false])('reads the latest status without repeating an interrupted renewal change (off = %s)', async off => {
    const changed = vi.fn();
    let saved = false;
    const reviewedAt = '2026-10-09T00:00:00.000Z';
    fetches.call.mockClear().mockImplementation(async (path, options) => {
      if (options?.method === 'POST') { saved = true; throw new Error('lost response'); }
      if (path !== '/billing/subscription') return null;
      return attendance({ subscription: { status: 'active', updatedAt: reviewedAt, currentPeriodEnd: '2030-12-10T19:30:00Z', cancelAtPeriodEnd: saved ? off : !off } });
    });
    render(<PlanChange asButton onPlanChanged={changed} />);
    fireEvent.click(await screen.findByText('Change plan'));
    fireEvent.click(await screen.findByText(off ? 'Stop renewing' : 'Keep the plan'));
    const dialog = await screen.findByRole('dialog');
    const confirm = off ? 'Stop renewing' : 'Turn renewal back on';
    fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
    const read = await within(dialog).findByRole('button', { name: 'Check renewal status' });
    expect(within(dialog).queryByRole('button', { name: confirm })).toBeNull();
    fireEvent.click(read);
    expect(await screen.findByText(off ? /Renewal is off.*11 Dec 2030/ : /Renewal is on/)).toBeVisible();
    expect(changed).toHaveBeenCalledTimes(1);
    const writes = fetches.call.mock.calls.filter(([, o]) => o?.method === 'POST');
    expect(writes).toEqual([[off ? '/billing/cancel' : '/billing/resume', { method: 'POST', body: { ...(off ? { reason: '' } : {}), reviewedAt } }]]);
  });

  it('shows nothing to someone who may neither ask nor stop, and no move to People when People is on', async () => {
    fetches.call.mockResolvedValue(attendance({ mayChangePlan: false, mayStopPlan: false }));
    const { container } = render(<PlanChange />);
    await waitFor(() => expect(fetches.call).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    fetches.call.mockResolvedValue(attendance({ ownedApps: ['people', 'attendance'] }));
    render(<PlanChange />);
    expect(await screen.findByRole('button', { name: 'Ask for another change' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move to People' })).toBeNull();
  });

  /* Audit 21 Nov 2026: a failed read made the choices vanish, as if the plan could not be changed. */
  it('says the plan choices did not load, with a retry', async () => {
    fetches.call.mockReset();
    fetches.call.mockRejectedValueOnce(new Error('down')).mockResolvedValue(attendance());
    render(<PlanChange />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Move to People' })).toBeTruthy();
  });
});

it('keeps the same plan request after a lost reply and opens its Support conversation', async () => {
  const attempts = [];
  const ticket = { id: 'case-1', code: 'T-51' };
  fetches.call.mockReset().mockImplementation(async (path, options) => {
    if (path === '/billing/subscription') return attendance();
    if (path !== '/billing/plan-change') return null;
    attempts.push(options.body);
    if (attempts.length === 1) throw new Error('lost response');
    return { ticket, replayed: true };
  });
  const opened = vi.fn();
  window.addEventListener('clor:open-screen', opened);
  try {
    render(<PlanChange asButton />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for another change' }));
    fireEvent.change(screen.getByLabelText('What to change'), { target: { value: 'SEATS' } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' 20 employees ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
    const retry = await screen.findByRole('button', { name: 'Retry same request' });
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByLabelText('What to change')).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm/i);
    expect(attempts).toHaveLength(1);
    fireEvent.click(retry);
    const link = await screen.findByRole('button', { name: 'Open ticket T-51' });
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toEqual({ kind: 'SEATS', app: null, note: '20 employees', submissionId: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(attempts[1]).toEqual(attempts[0]);
    expect(screen.getByText(/already saved/i)).toBeVisible();
    fireEvent.click(link);
    expect(opened.mock.calls[0][0].detail).toEqual({ screen: 'support', params: { ticket: 'case-1' } });
  } finally {
    window.removeEventListener('clor:open-screen', opened);
  }
});

it('locks the request while sending and never treats a missing reference as success', async () => {
  let finish;
  fetches.call.mockReset().mockImplementation(async path => {
    if (path === '/billing/subscription') return attendance();
    if (path === '/billing/plan-change') return new Promise(resolve => { finish = resolve; });
  });
  toast.success.mockClear();
  render(<PlanChange />);
  fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByRole('textbox')).toBeDisabled();
  finish({ ticket: { id: 'incomplete' } });
  expect(await screen.findByRole('button', { name: 'Retry same request' })).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
});

it('directs clients to Support instead of resending to a server without retry protection', async () => {
  fetches.call.mockReset().mockImplementation(async path => {
    if (path === '/billing/subscription') return attendance({ planChangeReceipts: undefined });
    if (path === '/billing/plan-change') throw new Error('interrupted');
  });
  render(<PlanChange />);
  fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
  expect(await screen.findByRole('button', { name: 'Check Support' })).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Retry same request' })).toBeNull();
  fireEvent.submit(screen.getByRole('textbox').closest('form'));
  expect(fetches.call.mock.calls.filter(([path]) => path === '/billing/plan-change')).toHaveLength(1);
});

it('does not reopen a send after the plan changed during recovery', async () => {
  let attempts = 0;
  fetches.call.mockReset().mockImplementation(async path => {
    if (path === '/billing/subscription') return attendance();
    if (path === '/billing/plan-change') throw Object.assign(new Error('Request failed'), { status: ++attempts === 1 ? 503 : 409 });
  });
  render(<PlanChange />);
  fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry same request' }));
  expect(await screen.findByRole('button', { name: 'Check Support' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send to CLOR' })).toBeNull();
  expect(attempts).toBe(2);
});

it('waits for the client to retry after a timeout and ignores the late reply', async () => {
  let finish;
  fetches.call.mockReset().mockImplementation(async path => {
    if (path === '/billing/subscription') return attendance();
    if (path === '/billing/plan-change') return new Promise(resolve => { finish = resolve; });
  });
  render(<PlanChange />);
  fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
  const button = await screen.findByRole('button', { name: 'Send to CLOR' });
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    await act(async () => { finish({ ticket: { id: 'case-1', code: 'T-1' } }); });
    expect(screen.getByRole('button', { name: 'Retry same request' })).toHaveFocus();
    expect(screen.queryByText(/Open ticket/)).toBeNull();
    expect(fetches.call.mock.calls.filter(([path]) => path === '/billing/plan-change')).toHaveLength(1);
  } finally { vi.useRealTimers(); }
});
