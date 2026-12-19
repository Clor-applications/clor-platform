import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import YearEndClose from './YearEndClose';

const getProfitLoss = vi.hoisted(() => vi.fn());
vi.mock('@ui/api/ledger', () => ({ getProfitLoss, lockFiscalYear }));
vi.mock('@ui/api/purchaseDocs', () => ({ hasApiSession: () => true }));

vi.mock('@platform/context', () => ({ selectedBranchId: () => 'head-office' }));

const lockFiscalYear = vi.hoisted(() => vi.fn(async () => ({})));
const confirmDialog = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog, notify: { success: vi.fn(), error: vi.fn() } }));

it('uses posted ledger balances for the chosen year and drafts the same loss', async () => {
  getProfitLoss.mockImplementation(async (range) => ({
    totals: range.from === '2026-04-01'
      ? { income: 0, expenses: 17.35, netProfit: -17.35 }
      : { income: 0, expenses: 0, netProfit: 0 },
  }));
  const initial = { journalEntries: [] };
  const draft = vi.fn();
  render(<YearEndClose
    db={initial}
    setDb={(update) => draft(update(initial))}
    currentCompany={{ id: 1, name: 'QA Company' }}
  />);

  fireEvent.change(screen.getByLabelText('Close the FY containing'), { target: { value: '2026-12-04' } });
  const action = await screen.findByRole('button', { name: /Draft closing journal.*17\.35/ });
  expect(getProfitLoss).toHaveBeenLastCalledWith({ from: '2026-04-01', to: '2027-03-31', allBranches: true });
  fireEvent.click(action);

  await waitFor(() => expect(draft).toHaveBeenCalledTimes(1));
  expect(draft.mock.calls[0][0].journalEntries[0]).toMatchObject({
    branchId: 'head-office', date: '2027-03-31', status: 'Draft', totalDebit: 17.35, totalCredit: 17.35,
  });
});

it('keeps the fiscal-year preview available and disables closing operations for a viewer', async () => {
  getProfitLoss.mockResolvedValue({ totals: { income: 0, expenses: 17.35, netProfit: -17.35 } });
  lockFiscalYear.mockClear();
  const setDb = vi.fn();
  render(<YearEndClose db={{ journalEntries: [] }} currentCompany={{ id: 1, name: 'QA Company' }} setDb={setDb} canLock={false} canDraft={false} />);
  fireEvent.change(screen.getByLabelText('Close the FY containing'), { target: { value: '2026-12-04' } });

  const draft = await screen.findByRole('button', { name: /Draft closing journal.*17\.35/ });
  expect(draft).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close the books' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Lock the year/ })).toBeDisabled();
  expect(screen.getByLabelText('Close the FY containing')).toBeEnabled();
  expect(setDb).not.toHaveBeenCalled();
  expect(lockFiscalYear).not.toHaveBeenCalled();
});

it('lets an authorized ledger user close a period and lock the selected year', async () => {
  getProfitLoss.mockResolvedValue({ totals: { income: 0, expenses: 17.35, netProfit: -17.35 } });
  lockFiscalYear.mockClear();
  const setDb = vi.fn();
  render(<YearEndClose db={{ journalEntries: [] }} currentCompany={{ id: 1, name: 'QA Company' }} setDb={setDb} canLock canDraft={false} />);
  fireEvent.change(screen.getByLabelText('Close everything up to'), { target: { value: '2026-12-04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close the books' }));
  await waitFor(() => expect(lockFiscalYear.mock.lastCall?.slice(0, 2)).toEqual(['2026-27', '2026-12-04']));

  fireEvent.change(screen.getByLabelText('Close the FY containing'), { target: { value: '2026-12-04' } });
  await waitFor(() => expect(screen.getByRole('button', { name: /Lock the year.*2027-03-31/ })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: /Lock the year.*2027-03-31/ }));
  await waitFor(() => expect(lockFiscalYear.mock.lastCall?.slice(0, 2)).toEqual(['2026-27', '2027-03-31']));
});


it('opens the selected year depreciation schedule from the closing steps', async () => {
  getProfitLoss.mockResolvedValue({ totals: { income: 0, expenses: 0, netProfit: 0 } });
  render(<YearEndClose db={{ journalEntries: [] }} currentCompany={{ id: 1, name: 'QA Company' }} setDb={vi.fn()} canViewAssets />);
  fireEvent.change(screen.getByLabelText('Close the FY containing'), { target: { value: '2026-12-04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open Fixed Assets' }));
  expect(await screen.findByRole('button', { name: /Draft depreciation journal/ })).toBeEnabled();
  expect(screen.getByText(/depreciation schedule for FY 2026/)).toBeInTheDocument();
});
