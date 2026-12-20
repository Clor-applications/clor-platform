import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import LeaveBalances from './LeaveBalances';
import { PermissionContext } from '@ui/permissions/context';
import { addLeaveAdjustment, getLeaveBalances, getLeaveSettings, setAllocation } from './api';
import { notify } from '@ui/components/ui/notify';

/*
 * Time depth: one person's days for the period set in place of the policy's
 * (gap 22), put back on the policy, and days paid out going to Payroll with
 * their amount (gap 19).
 */
const ledger = {
  period: { from: '2026-01-01', to: '2026-12-31' },
  types: [{ type: { id: 't1', name: 'Earned', isPaid: true, encashable: true }, balance: { available: 15, allocated: 20 }, projected: null, entries: [{ id: 'x', kind: 'ALLOCATED', date: '2026-01-01', days: 20, note: 'Set for this person this period' }], explain: [] }],
};
vi.mock('./api', async (orig) => ({
  ...(await orig()),
  getLeaveSettings: vi.fn().mockResolvedValue(null),
  getLeaveBalances: vi.fn().mockResolvedValue({ year: 2026, types: [{ id: 't1', name: 'Earned', isPaid: true }], rows: [{ employeeId: 'e1', name: 'Asha', code: 'A1', balances: { t1: { available: 15, allocated: 20 } } }] }),
  getLeaveLedger: vi.fn(() => Promise.resolve(ledger)),
  addLeaveAdjustment: vi.fn(), setAllocation: vi.fn(), deleteLeaveAdjustment: vi.fn(), grantCompOff: vi.fn(),
}));
vi.mock('./suggestions', () => ({ useSuggestions: () => [] }));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn().mockResolvedValue(true) }));

const mount = () => render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><LeaveBalances /></PermissionContext.Provider>);
const openLedger = async () => {
  fireEvent.click((await screen.findAllByText('Asha'))[0]);
  return screen.findByRole('dialog');
};
const pick = async (drawer, current, option) => {
  fireEvent.click(within(drawer).getAllByText(current)[0]);
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
beforeEach(() => vi.clearAllMocks());

it('uses singular units for a single day and one employee in the balance summary', async () => {
  getLeaveBalances.mockResolvedValueOnce({
    types: [{ id: 't1', name: 'Earned', isPaid: true }],
    rows: [{ employeeId: 'e1', name: 'Asha', balances: { t1: { used: 1, allocated: 2, available: 1 } } }],
  });
  mount();
  const summary = await screen.findByLabelText('Leave balance figures');
  expect(summary).toHaveTextContent('1 day taken');
  expect(summary).toHaveTextContent('1 day still unused');
  expect(summary).toHaveTextContent(/1 person\b/);
});

it("sets one person's days for the period, and puts them back on the policy", async () => {
  setAllocation.mockResolvedValue({});
  mount();
  const drawer = await openLedger();
  await within(drawer).findByText('Set for this person');
  await pick(drawer, 'Choose…', 'Earned');
  await pick(drawer, 'Add days', 'Set their days for the period');
  fireEvent.change(within(drawer).getByLabelText(/^Days/), { target: { value: '24' } });
  fireEvent.change(within(drawer).getByLabelText(/^Reason/), { target: { value: 'Agreed at joining' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  /* With no leave period set, the screen works in this calendar year: saved for that year, whichever it is. */
  await waitFor(() => expect(setAllocation).toHaveBeenCalledWith({ employeeId: 'e1', leaveTypeId: 't1', year: new Date().getFullYear(), days: 24, note: 'Agreed at joining' }));
  fireEvent.click(within(drawer).getByRole('button', { name: /back on the policy/i }));
  await waitFor(() => expect(setAllocation).toHaveBeenLastCalledWith({ employeeId: 'e1', leaveTypeId: 't1', year: new Date().getFullYear(), days: null }));
});

it('says what a pay-out is worth and that it went to Payroll', async () => {
  addLeaveAdjustment.mockResolvedValue({ adjustment: {}, payout: { sent: true, amount: 3000, periodName: 'November 2026' } });
  mount();
  const drawer = await openLedger();
  await pick(drawer, 'Choose…', 'Earned');
  await pick(drawer, 'Add days', 'Pay out days');
  fireEvent.change(within(drawer).getByLabelText(/^Days/), { target: { value: '3' } });
  fireEvent.change(within(drawer).getByLabelText(/^Reason/), { target: { value: 'Paid out on request' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Paid out: ₹3,000 sent to Payroll for November 2026, to be approved there.'));
});

/* People plan 8 Nov 2026, step 3: with no leave types the one action is to set them up, in the header and under the empty state. */
it('with no paid leave types, Set up leave types is the primary and opens Leave policy', async () => {
  const { getLeaveBalances } = await import('./api');
  getLeaveBalances.mockResolvedValueOnce({ year: 2026, types: [], rows: [] });
  const openScreen = vi.fn();
  render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><LeaveBalances openScreen={openScreen} /></PermissionContext.Provider>);
  expect(await screen.findByText('No paid leave types yet')).toBeTruthy();
  /* Once: the header's primary. The empty state is a sentence with the way there as a link, not a second button. */
  const buttons = screen.getAllByRole('button', { name: 'Set up leave types' });
  expect(buttons).toHaveLength(1);
  expect(buttons[0].className).toContain('ui-btn-primary');
  expect(screen.getByText(/need at least one paid leave type/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Grant leave to many' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Settings › Leave policy' }));
  expect(openScreen).toHaveBeenCalledWith('leaveTypes');
});

it('opens the linked leave period and hides its balances when the next period is unavailable', async () => {
  getLeaveSettings.mockResolvedValueOnce({
    previous: { year: 2025, label: 'Apr 2025 – Mar 2026' },
    current: { year: 2026, label: 'Apr 2026 – Mar 2027' },
    next: { year: 2027, label: 'Apr 2027 – Mar 2028' },
  });
  const sheet = (year) => (
    <PermissionContext.Provider value={{ loading: false, isAdmin: true, permissions: new Set() }}>
      <LeaveBalances params={{ year }} />
    </PermissionContext.Provider>
  );
  const view = render(sheet('2025'));
  await screen.findAllByText('Asha');
  expect(getLeaveBalances).toHaveBeenLastCalledWith(2025);
  getLeaveBalances.mockRejectedValueOnce(new Error('Unavailable'));
  view.rerender(sheet('2027'));
  await waitFor(() => expect(getLeaveBalances).toHaveBeenLastCalledWith(2027));
  expect(screen.queryAllByText('Asha')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Grant leave to many' })).toBeNull();
});
