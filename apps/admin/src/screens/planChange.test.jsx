import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

/* Platform audit, 11 Nov 2026: Workspace, Billing lets the customer ask to move to People, ask for other changes, and stop renewing. */
const fetches = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => fetches.call(...a) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: toast }));

import PlanChange from './PlanChange';

const attendance = (extra = {}) => ({
  ownedApps: ['attendance'], mayChangePlan: true, mayStopPlan: true,
  subscription: { status: 'active', currentPeriodEnd: '2026-12-10T00:00:00Z', cancelAtPeriodEnd: false }, ...extra,
});

describe('changing the plan', () => {
  it('an Attendance customer asks to move to People; it goes to sales as a ticket', async () => {
    fetches.call.mockImplementation(async (path) => (path === '/billing/subscription' ? attendance() : { ticket: { code: 'T-42' } }));
    render(<PlanChange />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move to People' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '60 employees' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to CLOR' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('T-42')));
    const sent = fetches.call.mock.calls.find(([p]) => p === '/billing/plan-change');
    expect(sent[1].body).toEqual({ kind: 'UPGRADE_PEOPLE', app: null, note: '60 employees' });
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
