import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listLocks: vi.fn(), askReopen: vi.fn(), approveReopen: vi.fn(), refuseReopen: vi.fn(), withdrawReopen: vi.fn() }));
vi.mock('./api', () => api);

import { PeriodLocks } from './PeriodLocks';
import { compliancePlugin } from './manifest';
import { appById, setActivePlugins } from '../../shell/registry';

const can = { view: true, ask: true, decide: true };
const register = (requests = []) => ({
  me: 'u-me',
  payroll: [{ id: 'p1', label: 'April 2026', from: '2026-04-01', to: '2026-04-30', locked: true }, { id: 'p2', label: 'May 2026', from: '2026-05-01', to: '2026-05-31', locked: false }],
  attendance: [{ id: '2026-03', label: 'March 2026', lockedAt: '2026-04-02T06:00:00Z', lockedBy: { id: 'u1', name: 'Asha' } }],
  requests,
  can: { PAYROLL_PERIOD: can, ATTENDANCE_MONTH: can },
});
const pending = (over) => ({ id: 'r1', kind: 'PAYROLL_PERIOD', subjectId: 'p1', subjectLabel: 'April 2026', reason: 'Arrears were missed', status: 'PENDING', requestedAt: '2026-05-02T06:00:00Z', requestedBy: { id: 'u-ravi', name: 'Ravi' }, ...over });

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('Period locks', () => {
  it('lists closed periods and asks to reopen one with a reason', async () => {
    api.listLocks.mockResolvedValue(register());
    api.askReopen.mockResolvedValue({ request: { id: 'r9' } });
    render(<PeriodLocks />);
    expect(await screen.findByText('April 2026')).toBeInTheDocument();
    expect(screen.getByText('March 2026')).toBeInTheDocument();
    expect(screen.queryByText('May 2026')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Ask to reopen' })[0]);
    const send = screen.getAllByRole('button', { name: 'Ask to reopen' }).at(-1);
    fireEvent.change(screen.getByLabelText('Why must it reopen?'), { target: { value: 'short' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why must it reopen?'), { target: { value: 'Two arrears lines were missed' } });
    fireEvent.click(send);
    await waitFor(() => expect(api.askReopen).toHaveBeenCalledWith({ kind: 'PAYROLL_PERIOD', subjectId: 'p1', reason: 'Two arrears lines were missed' }));
  });

  it('lets another approver approve, and the asker only withdraw', async () => {
    api.listLocks.mockResolvedValue(register([pending()]));
    api.approveReopen.mockResolvedValue({ status: 'APPROVED' });
    const { unmount } = render(<PeriodLocks />);
    const row = (await screen.findByText('Arrears were missed')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve and reopen' }));
    await waitFor(() => expect(api.approveReopen).toHaveBeenCalledWith('r1'));
    unmount();

    api.listLocks.mockResolvedValue(register([pending({ requestedBy: { id: 'u-me', name: 'Me' } })]));
    render(<PeriodLocks />);
    const mine = (await screen.findByText('Arrears were missed')).closest('tr');
    expect(within(mine).queryByRole('button', { name: 'Approve and reopen' })).toBeNull();
    expect(within(mine).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });

  it('shows in the Admin center rail only for a company with the plugin', () => {
    setActivePlugins(['people', 'compliance']);
    expect(appById('admin').screens['compliance:periodLocks']).toBe(compliancePlugin.contributes.screens.periodLocks);
    setActivePlugins(['people']);
    expect(appById('admin').screens['compliance:periodLocks']).toBeUndefined();
    setActivePlugins([]);
  });
});
