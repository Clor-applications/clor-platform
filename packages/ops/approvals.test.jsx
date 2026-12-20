import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsApprovals: vi.fn(), opsApprovalStep: vi.fn(), opsApprovalLimit: vi.fn() }));
vi.mock('./api', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, confirmDialog: vi.fn(() => Promise.resolve(true)) }));

import { Approvals } from './Approvals';
import { confirmDialog } from '@ui/components/ui/notify';

const base = { kind: 'DEAL', accountId: 'acc', customer: 'Meridian Facilities', summary: 'Growth, 25 users, monthly, ₹6,000 instead of ₹10,000 (HALF: 40% off)', discountPercent: 40, reason: 'Matching a rival quote', status: 'PENDING', statusWord: 'Waiting', createdAt: '2026-11-11T05:00:00Z', expiresAt: '2026-11-14T05:00:00Z', decidedBy: null, result: null };
const page = (approvals, extra = {}) => ({ limit: 20, expiresHours: 72, waiting: approvals.length, canChangeLimit: false, approvals, ...extra });

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('operator console: approvals', () => {
  it('approves a colleague’s request with a note, and cannot approve one’s own', async () => {
    api.opsApprovals.mockResolvedValue(
      page([
        { ...base, id: 'a1', askedBy: 'Priya Raman', mine: false, canDecide: true, canWithdraw: false },
        { ...base, id: 'a2', customer: 'Kaveri Traders', askedBy: 'Me', mine: true, canDecide: false, canWithdraw: true },
      ]),
    );
    api.opsApprovalStep.mockResolvedValue({ status: 'APPROVED' });
    render(<Approvals openCustomer={() => {}} />);
    expect(await screen.findByText(/Deals over 20% off, and apps given free or cheaper by hand, wait here/)).toBeTruthy();
    expect(screen.getByText(/You cannot approve your own request/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve the request for Kaveri Traders' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Approve the request for Meridian Facilities' }));
    fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: 'Fine for a year' } });
    const btns = screen.getAllByRole('button', { name: 'Approve' });
    fireEvent.click(btns[btns.length - 1]);
    await waitFor(() => expect(api.opsApprovalStep).toHaveBeenCalledWith('a1', 'approve', 'Fine for a year'));
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw the request for Kaveri Traders' }));
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Withdraw the request for Kaveri Traders?', confirmLabel: 'Withdraw request' })));
    await waitFor(() => expect(api.opsApprovalStep).toHaveBeenCalledWith('a2', 'withdraw'));
  });

  it('shows apps given free by hand as their own kind, in plain words', async () => {
    api.opsApprovals.mockResolvedValue(
      page([{ ...base, id: 'g1', kind: 'GRANT', kindWord: 'Apps by hand', summary: 'Plan set by hand: People, Payroll, active, no end date; People, Payroll free', discountPercent: 100, askedBy: 'Priya Raman', mine: false, canDecide: true, canWithdraw: false }]),
    );
    render(<Approvals openCustomer={() => {}} />);
    expect(await screen.findByText(/People, Payroll free/)).toBeTruthy();
    expect(screen.getByText(/Apps by hand/)).toBeTruthy();
    expect(screen.getByText('· free')).toBeTruthy();
    expect(screen.queryByText(/100% off/)).toBeNull();
  });

  it('says why an approved request could not be set', async () => {
    api.opsApprovals.mockResolvedValue(
      page([{ ...base, id: 'f1', status: 'FAILED', statusWord: 'Approved, could not be applied', decidedBy: 'Arjun', decidedAt: '2026-11-12T05:00:00Z', result: { error: 'The customer’s plan was changed after this was asked, so nothing was set. Ask again with the plan as it is now.' }, askedBy: 'Priya Raman', mine: false, canDecide: false, canWithdraw: false }]),
    );
    render(<Approvals openCustomer={() => {}} />);
    expect(await screen.findByText(/plan was changed after this was asked/)).toBeTruthy();
    expect(screen.getByText('Approved, could not be applied')).toBeTruthy();
  });

  it('ignores a late waiting list once the operator moves to decided requests', async () => {
    let resolve;
    api.opsApprovals.mockReturnValueOnce(new Promise(r => { resolve = r; })).mockResolvedValueOnce(page([]));
    render(<Approvals />);
    await waitFor(() => expect(api.opsApprovals).toHaveBeenCalledWith('PENDING', 0));
    fireEvent.click(screen.getByRole('tab', { name: 'Decided' }));
    expect(await screen.findByText('Nothing has been decided yet.')).toBeInTheDocument();
    await act(async () => resolve(page([{ ...base, id: 'late', canDecide: true }])));
    expect(screen.queryByText(base.customer)).toBeNull();
  });

  it('lets the owner change the limit, with a reason', async () => {
    api.opsApprovals.mockResolvedValue(page([], { canChangeLimit: true }));
    api.opsApprovalLimit.mockResolvedValue({ discountPercent: 30 });
    render(<Approvals openCustomer={() => {}} />);
    expect(await screen.findByText(/Nothing is waiting/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change the limit' }));
    for (const value of ['100', '-2', '2.5']) {
      const field = screen.getByLabelText(/Require approval above this discount/);
      fireEvent.change(field, { target: { value } });
      expect(field).toHaveValue(value);
      expect(field).toHaveAttribute('aria-invalid', 'true');
      fireEvent.submit(field.form);
      expect(api.opsApprovalLimit).not.toHaveBeenCalled();
    }
    fireEvent.change(screen.getByLabelText(/Require approval above this discount/), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: 'Festival season' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await waitFor(() => expect(api.opsApprovalLimit).toHaveBeenCalledWith(30, 'Festival season'));
  });
});
