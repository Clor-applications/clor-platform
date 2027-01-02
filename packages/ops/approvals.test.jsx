import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsApprovals: vi.fn(), opsApprovalStep: vi.fn(), opsApprovalLimit: vi.fn() }));
vi.mock('./api', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, confirmDialog: vi.fn(() => Promise.resolve(true)) }));

import { Approvals } from './Approvals';
import { confirmDialog } from '@ui/components/ui/notify';

const base = { kind: 'DEAL', accountId: 'acc', customer: 'Meridian Facilities', summary: 'Growth, 25 users, monthly, ₹6,000 instead of ₹10,000 (HALF: 40% off)', discountPercent: 40, reason: 'Matching a rival quote', status: 'PENDING', statusWord: 'Waiting', createdAt: '2026-11-11T05:00:00Z', expiresAt: '2026-11-14T05:00:00Z', decidedBy: null, result: null };
const page = (approvals, extra = {}) => ({ checkedAt: base.createdAt, limit: 20, expiresHours: 72, waiting: approvals.length, canChangeLimit: false, approvals, ...extra });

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
      page([{ ...base, id: 'f1', status: 'FAILED', statusWord: 'Change not applied', decidedBy: 'Arjun', decidedAt: '2026-11-12T05:00:00Z', result: { error: 'The customer’s plan was changed after this was asked, so nothing was set. Ask again with the plan as it is now.' }, askedBy: 'Priya Raman', mine: false, canDecide: false, canWithdraw: false }]),
    );
    render(<Approvals openCustomer={() => {}} />);
    expect(await screen.findByText(/plan was changed after this was asked/)).toBeTruthy();
    expect(screen.getByText('Change not applied')).toBeTruthy();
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

  it('opens one decision and shows the amounts, apps and invoice consequence inside confirmation', async () => {
    api.opsApprovals.mockResolvedValue(page([{ ...base, id: 'a1', askedBy: 'Priya', canDecide: true, terms: {
      units: '25 users', renewal: 1180000, endsTrial: true, deadlineSource: 'quote', draftInvoice: true, reviewedPrice: { period: 'MONTHLY', plan: { name: 'Growth', apps: ['people'] }, listAmount: 1000000, discount: 400000, tax: { amount: 108000 }, total: 708000 },
    } }]));
    render(<Approvals id="a1" back={() => {}} />);
    expect(await screen.findByText('₹7,080 per month')).toBeVisible();
    expect(api.opsApprovals).toHaveBeenCalledWith('all', 0, 'a1');
    expect(screen.getByText('People (with Attendance)')).toBeVisible();
    expect(screen.getByText(/First invoice draft requested/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Approve the request/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('₹7,080 per month');
    expect(screen.getByRole('dialog')).toHaveTextContent('₹1,080');
    expect(screen.getByRole('dialog')).toHaveTextContent('₹11,800 per month');
    expect(screen.getByRole('dialog')).toHaveTextContent('Approval ends the trial');
    expect(screen.getByRole('dialog')).toHaveTextContent(/Quote expires.*14 Nov 2026.*10:30.*IST/);
  });

  it('stops an open approval at the earlier offer deadline and rechecks without saving', async () => {
    const row = { ...base, id: 'a1', askedBy: 'Priya', canDecide: true, terms: {
      deadlineSource: 'offer', units: '3 users', endsTrial: true,
      reviewedPrice: { period: 'MONTHLY', plan: { name: 'Growth', apps: ['people'] }, listAmount: 90000, discount: 36000, tax: { amount: 0 }, total: 54000 },
    } };
    api.opsApprovals.mockResolvedValueOnce(page([row], { checkedAt: '2026-11-14T04:59:58Z' }))
      .mockResolvedValueOnce(page([{ ...row, status: 'EXPIRED', statusWord: 'Expired', canDecide: false }]));
    vi.useFakeTimers();
    try {
      render(<Approvals id="a1" back={() => {}} />);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByText(/up to 72 hours/i)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: /Approve the request/ }));
      expect(screen.getByRole('dialog')).toHaveTextContent(/Offer ends.*14 Nov 2026.*10:30.*IST/);
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(screen.getByRole('dialog')).toHaveTextContent(/deadline has passed/i);
      expect(screen.getByRole('dialog')).not.toHaveTextContent(/authenticator|approval ends the trial/i);
      expect(screen.getByRole('textbox', { name: 'Why' })).toHaveAttribute('readonly');
      expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(screen.getByRole('button', { name: /Check current status/ }));
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByText('Expired')).toBeVisible();
      expect(screen.getByText(/Offer deadline.*IST/)).toBeVisible();
      expect(screen.queryByText(/1 waiting/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Approve the request/ })).toBeNull();
      expect(api.opsApprovalStep).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('reads the exact decision after a lost reply, keeps actions off and recovers from a failed check', async () => {
    const row = { ...base, id: 'a1', askedBy: 'Priya', canDecide: true };
    api.opsApprovals.mockResolvedValueOnce(page([row])).mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(page([{ ...row, status: 'APPROVED', statusWord: 'Approved', result: { invoiceCheck: true } }]));
    api.opsApprovalStep.mockRejectedValueOnce({ status: 503 });
    render(<Approvals />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve the request/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Check the decision before/)).toBeVisible();
    await screen.findByRole('button', { name: 'Try again' });
    expect(api.opsApprovals).toHaveBeenLastCalledWith('all', 0, 'a1');
    expect(screen.queryByRole('button', { name: /Approve the request/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check status again' }));
    expect(await screen.findByText(/The first invoice is unconfirmed/)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Approved · Meridian Facilities');
    expect(screen.getByRole('link', { name: 'Check Invoices' })).toHaveAttribute('href', '#/invoices');
    expect(screen.queryByRole('button', { name: /Approve the request/ })).toBeNull();
    expect(api.opsApprovalStep).toHaveBeenCalledTimes(1);
  });

  it('checks the exact request after a timeout and never offers a second decision on a completed request', async () => {
    const row = { ...base, id: 'chosen', canDecide: true, askedBy: 'Akash' };
    api.opsApprovals.mockResolvedValueOnce(page([row])).mockResolvedValue(page([
      { ...row, id: 'other', customer: 'Other customer' },
      { ...row, status: 'EXPIRED', statusWord: 'Expired', canDecide: false },
    ]));
    api.opsApprovalStep.mockRejectedValueOnce({ status: 408 });
    const back = vi.fn();
    render(<Approvals id="chosen" back={back} backLabel="Overview" />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve the request/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/No action was repeated/)).toBeVisible();
    expect(await screen.findByText(/Check today’s prices/)).toBeVisible();
    expect(screen.queryByText('Other customer')).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve the request/ })).toBeNull();
    expect(api.opsApprovals).toHaveBeenLastCalledWith('all', 0, 'chosen');
    expect(api.opsApprovalStep).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(back).toHaveBeenCalledOnce();
  });

  it('keeps a draft invoice reachable after the initial notice and explains an expired request', async () => {
    api.opsApprovals.mockResolvedValue(page([
      { ...base, id: 'complete', status: 'APPROVED', statusWord: 'Approved', result: { invoiceId: 'inv-1' } },
      { ...base, id: 'expired', status: 'EXPIRED', statusWord: 'Expired' },
    ]));
    render(<Approvals />);
    expect(await screen.findByRole('link', { name: 'Check the first invoice' })).toHaveAttribute('href', '#/invoices/inv-1');
    expect(await screen.findByText(/Check today’s prices/)).toBeVisible();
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
