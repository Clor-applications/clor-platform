import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

import PayRuns, { BooksStage, RunPrimaryAction } from './PayRuns';
import { confirmDialog } from "@ui/components/ui/notify";
import { previewPayrollPosting, reversePayrollPosting, tallyConnectors, calculatePayrollRun, getPayrollRun, listPayrollRuns, saveRunInputs, submitRunForReview, validatePayrollRun } from '../api/payrollRuns';
import { listPayGroups, listPayrollPeriods } from '../api/payrollCalendar';

vi.mock('../api/payrollRuns', () => ({ listPayrollRuns: vi.fn(), getPayrollRun: vi.fn(), createPayrollRun: vi.fn(), setRunEmployeeIncluded: vi.fn(), saveRunInputs: vi.fn(), takeDaysFromAttendance: vi.fn(), takeDaysFromLeave: vi.fn(), validatePayrollRun: vi.fn(), calculatePayrollRun: vi.fn(), submitRunForReview: vi.fn(), approvePayrollRun: vi.fn(), rejectPayrollRun: vi.fn(), lockPayrollRun: vi.fn(), payrollTallyXml: vi.fn(), sendPayrollToTally: vi.fn(), tallyConnectors: vi.fn(), previewPayrollPosting: vi.fn(), postPayrollRun: vi.fn(), reversePayrollPosting: vi.fn(), getRunLopCheck: vi.fn() }));
vi.mock('../api/payrollCalendar', () => ({ listPayrollPeriods: vi.fn(), listPayGroups: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn() }));
vi.mock('@platform/context', () => ({ hasApp: () => false }));

/* The run screen's actions, with the workflow's own `act`: run it, and nothing else. */
const act = (_what, fn, done) => Promise.resolve(fn()).then((out) => done?.(out));
const calculated = { id: 'r1', status: 'CALCULATED', errorCount: 0, overLimit: null, stale: null };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listPayrollRuns).mockResolvedValue([]);
  vi.mocked(listPayrollPeriods).mockResolvedValue([]);
  vi.mocked(listPayGroups).mockResolvedValue([]);
});

/* QA of #82 (owner and HR), F4. */
it('a calculated run can be calculated again from the screen', async () => {
  vi.mocked(validatePayrollRun).mockResolvedValue({ canCalculate: true, errors: 0 });
  vi.mocked(calculatePayrollRun).mockResolvedValue({});
  const user = userEvent.setup();
  render(<RunPrimaryAction run={calculated} busy="" act={act} runId="r1" setIssues={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Calculate again' }));
  await waitFor(() => expect(calculatePayrollRun).toHaveBeenCalledWith('r1'));
});

it('figures changed since the calculation are not sent for review', async () => {
  const user = userEvent.setup();
  render(<RunPrimaryAction run={{ ...calculated, stale: 'Changed since it was calculated: adjustments. Calculate again before sending it on.' }} busy="" act={act} runId="r1" setIssues={() => {}} />);
  const send = screen.getByRole('button', { name: 'Send for review' });
  expect(send).toBeDisabled();
  expect(send).toHaveAttribute('title', expect.stringContaining('Calculate again'));
  await user.click(send);
  expect(submitRunForReview).not.toHaveBeenCalled();
});

const runWithDays = (input = null, runFlags = {}) => ({
  run: { ...calculated, number: 'PR-TEST', kind: 'REGULAR', employeeCount: 3, period: { name: 'October pay window' }, ...runFlags },
  employees: [
    { employeeId: 'joiner', employee: { name: 'New joiner' }, inclusion: 'INCLUDED', automaticDays: { workingDays: 31, payableDays: 16 }, input },
    { employeeId: 'full', employee: { name: 'Full period' }, inclusion: 'INCLUDED', automaticDays: { workingDays: 31, payableDays: 31 }, input: null },
    { employeeId: 'imported', employee: { name: 'Imported days' }, inclusion: 'INCLUDED', automaticDays: { workingDays: 31, payableDays: 31 }, input: { workingDays: 31, payableDays: 26.5, lwpDays: 4.5, overtimeHours: 2, source: 'ATTENDANCE' } },
  ],
  slips: [],
});

it('shows effective days and submits only an intentional change before refreshing', async () => {
  vi.mocked(getPayrollRun).mockResolvedValueOnce(runWithDays());
  vi.mocked(getPayrollRun).mockResolvedValueOnce(runWithDays({ workingDays: 30, payableDays: 16, source: 'MANUAL' }, { stale: 'Calculate again.' }));
  vi.mocked(saveRunInputs).mockResolvedValue({});
  const user = userEvent.setup();
  render(<PayRuns params={{ runId: 'r1' }} />);
  await user.click(await screen.findByRole('tab', { name: 'Days' }));
  expect(screen.getByLabelText('Working days for New joiner')).toHaveValue('31');
  expect(screen.getByLabelText('Payable days for New joiner')).toHaveValue('16');
  expect(screen.getByLabelText('Payable days for Full period')).toHaveValue('31');
  expect(screen.getByLabelText('Payable days for Imported days')).toHaveValue('26.5');
  await user.click(screen.getByRole('button', { name: 'Save days' }));
  expect(saveRunInputs).not.toHaveBeenCalled();

  const working = screen.getByLabelText('Working days for New joiner');
  await user.clear(working);
  await user.type(working, '30');
  await user.click(screen.getByRole('button', { name: 'Save days' }));
  await waitFor(() => expect(screen.getByText('Typed')).toBeVisible());
  expect(saveRunInputs).toHaveBeenCalledTimes(1);
  expect(saveRunInputs).toHaveBeenCalledWith('r1', [{ employeeId: 'joiner', workingDays: 30, payableDays: 16, lwpDays: 0, variablePay: 0, overtimeAmount: 0 }]);
  expect(screen.getByLabelText('Working days for New joiner')).toHaveValue('30');
  expect(screen.getByLabelText('Payable days for Imported days')).toHaveValue('26.5');
  expect(screen.getByText('From Attendance')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled();
});

it('flags payable days above working days and resumes after a valid correction', async () => {
  vi.mocked(getPayrollRun).mockResolvedValueOnce(runWithDays());
  vi.mocked(getPayrollRun).mockResolvedValueOnce(runWithDays({ workingDays: 31, payableDays: 0, source: 'MANUAL' }, { stale: 'Calculate again.' }));
  vi.mocked(getPayrollRun).mockResolvedValue(runWithDays({ workingDays: 31, payableDays: 0, source: 'MANUAL' }));
  vi.mocked(saveRunInputs).mockResolvedValue({});
  vi.mocked(validatePayrollRun).mockResolvedValue({ canCalculate: true, warnings: 1, errors: 0 });
  vi.mocked(calculatePayrollRun).mockResolvedValue({});
  const user = userEvent.setup();
  render(<PayRuns params={{ runId: 'r1' }} />);
  await user.click(await screen.findByRole('tab', { name: 'Days' }));
  const payable = screen.getByLabelText('Payable days for New joiner');
  await user.clear(payable);
  await user.type(payable, '32');
  expect(payable).toHaveAttribute('aria-invalid', 'true');
  expect(payable).toHaveAccessibleDescription('Payable days cannot be more than working days.');
  expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Save days' }));
  expect(saveRunInputs).not.toHaveBeenCalled();

  await user.clear(payable);
  await user.type(payable, '0');
  expect(payable).not.toHaveAttribute('aria-invalid');
  await user.click(screen.getByRole('button', { name: 'Save days' }));
  await waitFor(() => expect(screen.getByText('Typed')).toBeVisible());
  expect(saveRunInputs).toHaveBeenCalledTimes(1);
  expect(saveRunInputs).toHaveBeenCalledWith('r1', [expect.objectContaining({ employeeId: 'joiner', workingDays: 31, payableDays: 0 })]);
  expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Calculate again' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send for review' })).toBeEnabled());
});

it('blocks review of old runs with invalid saved days before another calculation', async () => {
  vi.mocked(getPayrollRun).mockResolvedValue(runWithDays({ workingDays: 31, payableDays: 32, source: 'MANUAL' }, { invalidDays: true }));
  const user = userEvent.setup();
  render(<PayRuns params={{ runId: 'r1' }} />);
  const send = await screen.findByRole('button', { name: 'Send for review' });
  expect(send).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Correct the figures in Days and calculate again.');
  await user.click(await screen.findByRole('tab', { name: 'Days' }));
  expect(screen.getByLabelText('Payable days for New joiner')).toHaveAttribute('aria-invalid', 'true');
});

it.each([
  { status: 'CALCULATED', payment: null, words: /Scheduled for 31 Oct 2026/ },
  { status: 'POSTED', payment: { paidCount: 0, unpaidCount: 3, lastPaymentDate: null }, words: /Scheduled for 31 Oct 2026/ },
  { status: 'POSTED', payment: { paidCount: 3, unpaidCount: 0, lastPaymentDate: '2026-11-02' }, words: /Paid on 2 Nov 2026/ },
])('describes the actual or scheduled date of a $status run', async ({ status, payment, words }) => {
  vi.mocked(getPayrollRun).mockResolvedValue(runWithDays(null, { status, payrollDate: '2026-10-31', payment }));
  render(<PayRuns params={{ runId: 'r1' }} />);
  expect(await screen.findByText(words)).toBeVisible();
});

it('dates the late-pay warning from the confirmed payment when there is one', async () => {
  vi.mocked(getPayrollRun).mockResolvedValue(runWithDays(null, {
    status: 'POSTED', period: { name: 'October pay window', endDate: '2026-10-31' }, payrollDate: '2026-10-31',
    payment: { paidCount: 3, unpaidCount: 0, lastPaymentDate: '2026-11-10' },
  }));
  render(<PayRuns params={{ runId: 'r1' }} />);
  expect(await screen.findByText(/The last recorded payment was after 7 Nov 2026/)).toBeVisible();
});

/* QA: periods or pay groups refused (a role without the pay calendar) used to fail the whole screen. Each loads on its own. */
it('lists the runs when the periods or pay groups are refused, and says why a run cannot start', async () => {
  vi.mocked(listPayrollRuns).mockResolvedValue([{ id: 'r9', number: 'PR-0009', status: 'PAID', period: { name: 'October 2026' }, payrollDate: '2026-10-31', employeeCount: 3, grossTotal: 90000, netTotal: 80000 }]);
  vi.mocked(listPayrollPeriods).mockRejectedValue(new Error('Permission denied'));
  vi.mocked(listPayGroups).mockRejectedValue(new Error('Permission denied'));
  render(<PayRuns />);
  expect(await screen.findByText('PR-0009')).toBeTruthy();
  expect(screen.getByText(/Could not load the payroll periods/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /Run payroll/ })).toBeDisabled();
});

it('still lists the runs and offers a run when only the pay groups are refused', async () => {
  vi.mocked(listPayrollRuns).mockResolvedValue([]);
  vi.mocked(listPayrollPeriods).mockResolvedValue([{ id: 'p1', name: 'November 2026' }]);
  vi.mocked(listPayGroups).mockRejectedValue(new Error('Permission denied'));
  render(<PayRuns />);
  expect(await screen.findByText('No pay runs yet')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /Run payroll/ })[0]).not.toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('blocks stale totals during review before showing an approval confirmation', async () => {
  const { approvePayrollRun } = await import('../api/payrollRuns');
  const { confirmDialog } = await import('@ui/components/ui/notify');
  const user = userEvent.setup();
  const run = { ...calculated, status: 'REVIEW', netTotal: 5000, stale: 'The payable days have changed.' };
  render(<RunPrimaryAction run={run} busy="" act={act} runId="r1" setIssues={() => {}} />);
  expect(screen.getByRole('alert')).toHaveTextContent(/send this run back to recalculate/i);
  const approve = screen.getByRole('button', { name: 'Approve pay run' });
  expect(approve).toBeDisabled();
  await user.click(approve);
  expect(confirmDialog).not.toHaveBeenCalled();
  expect(approvePayrollRun).not.toHaveBeenCalled();
});

/* Review of #138, S4: tax withheld without a PAN is approved only by name. */
it('approving with tax withheld without a PAN names the people and sends who was acknowledged', async () => {
  const { approvePayrollRun } = await import('../api/payrollRuns');
  const { confirmDialog } = await import('@ui/components/ui/notify');
  const refused = Object.assign(new Error('withheld without a PAN'), { code: 'NO_PAN_UNACKNOWLEDGED', data: { people: [{ employeeId: 'e7', name: 'Ravi Kumar' }] } });
  vi.mocked(approvePayrollRun).mockRejectedValueOnce(refused).mockResolvedValueOnce({ run: {} });
  vi.mocked(confirmDialog).mockResolvedValue(true);
  const user = userEvent.setup();
  render(<RunPrimaryAction run={{ ...calculated, status: 'REVIEW', number: 'PR-0001', netTotal: 100, employeeCount: 1 }} busy="" act={act} runId="r1" setIssues={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Approve pay run' }));
  await waitFor(() => expect(approvePayrollRun).toHaveBeenLastCalledWith('r1', { noPanAcknowledged: ['e7'] }));
  expect(vi.mocked(confirmDialog).mock.calls[1][0].message).toMatch(/Ravi Kumar has no valid PAN/);
});

/* Design audit, Batch 1: a second click while the first request is on its way must not start a second run. */
it('starting a pay run cannot be sent twice', async () => {
  const { createPayrollRun } = await import('../api/payrollRuns');
  vi.mocked(listPayrollRuns).mockResolvedValue([]);
  vi.mocked(listPayrollPeriods).mockResolvedValue([{ id: 'p1', name: 'November 2026' }]);
  vi.mocked(listPayGroups).mockResolvedValue([]);
  let finish;
  vi.mocked(createPayrollRun).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const user = userEvent.setup();
  render(<PayRuns />);
  await screen.findByText('No pay runs yet');
  await user.click(screen.getAllByRole('button', { name: /Run payroll/ })[0]);
  await user.click(await screen.findByRole('button', { name: 'Start pay run' }));
  const busy = await screen.findByRole('button', { name: /Starting/ });
  await user.click(busy);
  await user.click(busy);
  expect(createPayrollRun).toHaveBeenCalledTimes(1);
  expect(busy).toHaveAttribute('aria-busy', 'true');
  finish({ run: { id: 'r1', number: 'PR-0001', kind: 'REGULAR' }, eligible: 3 });
});

/* Design audit, Batch 1: posting writes to the books, so it asks first and names the debit total. */
it('post to accounts asks first with the debit total, and posts nothing when declined', async () => {
  const { confirmDialog } = await import('@ui/components/ui/notify');
  const { previewPayrollPosting, postPayrollRun } = await import('../api/payrollRuns');
  vi.mocked(previewPayrollPosting).mockResolvedValue({ balanced: true, problems: [], lines: [], totalDebit: 125000.5, totalCredit: 125000.5 });
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  vi.mocked(postPayrollRun).mockResolvedValue({});
  const user = userEvent.setup();
  render(<RunPrimaryAction run={{ ...calculated, status: 'LOCKED', number: 'PR-0002', period: { name: 'November 2026' } }} busy="" act={act} runId="r1" setIssues={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Post to accounts' }));
  await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
  const asked = vi.mocked(confirmDialog).mock.calls[0][0];
  expect(asked.title).toBe('Post PR-0002 to accounts?');
  expect(asked.message).toMatch(/₹1,25,000\.50 debit/);
  expect(postPayrollRun).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Post to accounts' }));
  await waitFor(() => expect(postPayrollRun).toHaveBeenCalledWith('r1'));
});

it('locking names the net pay and the head count', async () => {
  const { lockWords } = await import('../components/round59');
  const words = lockWords({ period: { name: 'November 2026', endDate: '2026-11-30' }, netTotal: 80000, employeeCount: 3 });
  expect(words.message).toMatch(/^₹80,000.00 net pay to 3 people\. After locking/);
});

it('opens a run with the keyboard and records the selected run in the address state', async () => {
  vi.mocked(listPayrollRuns).mockResolvedValue([{ id: 'r9', number: 'PR-0009', status: 'PAID', period: { name: 'October 2026' } }]);
  vi.mocked(listPayrollPeriods).mockResolvedValue([]);
  vi.mocked(listPayGroups).mockResolvedValue([]);
  const updateParams = vi.fn();
  const user = userEvent.setup();
  render(<PayRuns updateParams={updateParams} />);
  const run = await screen.findByRole('button', { name: 'PR-0009' });
  run.focus();
  await user.keyboard('{Enter}');
  expect(updateParams).toHaveBeenCalledTimes(1);
  expect(updateParams).toHaveBeenCalledWith({ runId: 'r9' }, { push: true });
});

it('loads a pay run directly from its address state', async () => {
  const { getPayrollRun } = await import('../api/payrollRuns');
  vi.mocked(getPayrollRun).mockRejectedValue(new Error('Access refused'));
  render(<PayRuns params={{ runId: 'direct-run' }} updateParams={vi.fn()} />);
  await waitFor(() => expect(getPayrollRun).toHaveBeenCalledWith('direct-run'));
});

it('starts on the selected open period when opened from payroll overview', async () => {
  vi.mocked(listPayrollRuns).mockResolvedValue([]);
  vi.mocked(listPayrollPeriods).mockResolvedValue([
    { id: 'p1', name: 'October 2026' },
    { id: 'p2', name: 'November 2026' },
  ]);
  vi.mocked(listPayGroups).mockResolvedValue([]);
  render(<PayRuns params={{ startPeriod: 'p2' }} updateParams={vi.fn()} />);
  expect(await screen.findByLabelText('Period')).toHaveValue('p2');
});

it('reviews selected runs in saved sort order without entering the approval workflow', async () => {
  const user = userEvent.setup();
  const updateParams = vi.fn();
  const key = 'clor.list-views.v1.payroll.PayRuns';
  vi.mocked(listPayrollRuns).mockResolvedValue([9000, 7000, 1000].map((netTotal, i) => ({
    id: 'r' + i, number: 'PR-' + i, netTotal, status: 'REVIEW', period: { name: 'Month ' + i },
  })));
  vi.mocked(listPayrollPeriods).mockResolvedValue([]);
  vi.mocked(listPayGroups).mockResolvedValue([]);
  try {
    const list = render(<PayRuns updateParams={updateParams} />);
    await screen.findByLabelText('Choose PR-0');
    await user.click(screen.getByRole('button', { name: 'Views' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'net:asc');
    await user.click(screen.getByRole('button', { name: /Save current view/ }));
    expect(JSON.parse(sessionStorage.getItem(key))).toEqual([{ status: '', order: 'net:asc' }]);
    list.unmount();
    render(<PayRuns updateParams={updateParams} />);
    await screen.findByLabelText('Choose PR-0');
    await user.click(screen.getByRole('button', { name: 'Views' }));
    await user.click(screen.getByRole('button', { name: 'Net pay ↑' }));
    await user.click(screen.getByLabelText('Choose PR-0'));
    await user.click(screen.getByLabelText('Choose PR-2'));
    await user.click(screen.getByRole('button', { name: 'Review selected' }));
    expect(screen.getByRole('heading', { name: 'PR-2' })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('heading', { name: 'PR-0' })).toBeInTheDocument();
    expect(updateParams).not.toHaveBeenCalled();
    expect(submitRunForReview).not.toHaveBeenCalled();
  } finally {
    sessionStorage.removeItem(key);
  }
});

it('offers monthly and custom pay calendars and hides weekly wage groups', async () => {
  vi.mocked(listPayrollPeriods).mockResolvedValue([
    { id: 'weekly', name: 'January weekly', frequency: 'WEEKLY' },
    { id: 'monthly', name: 'January monthly', frequency: 'MONTHLY' },
    { id: 'custom', name: 'Custom period', frequency: 'CUSTOM' },
  ]);
  vi.mocked(listPayGroups).mockResolvedValue([
    { id: 'fortnightly-group', name: 'Fortnightly wages', frequency: 'FORTNIGHTLY' },
    { id: 'monthly-group', name: 'Monthly staff', frequency: 'MONTHLY' },
  ]);
  const user = userEvent.setup();
  render(<PayRuns />);
  await screen.findByText('No pay runs yet');
  await user.click(screen.getAllByRole('button', { name: /Run payroll/ })[0]);
  expect(screen.getByLabelText('Period')).toHaveValue('monthly');
  expect(screen.getByRole('option', { name: 'Custom period' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Monthly staff' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'January weekly' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Fortnightly wages' })).toBeNull();
});

it('keeps failed reversal input, requests confirmation and retires the original-only Tally action', async () => {
  const user = userEvent.setup();
  vi.mocked(tallyConnectors).mockResolvedValue([]);
  vi.mocked(previewPayrollPosting).mockResolvedValue({ canReverse: true, alreadyPosted: {
    status: 'POSTED', postingDate: '2026-09-30', postedAt: '2026-09-30', journalEntryId: 'j1',
  }, lines: [], problems: [], balanced: true, totalDebit: 100, totalCredit: 100 });
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(reversePayrollPosting).mockRejectedValueOnce(new Error('Books locked')).mockResolvedValueOnce({ reversedByEntryId: 'j2' });
  render(<BooksStage runId="r1" run={{ status: 'POSTED' }} />);
  await user.click(await screen.findByRole('button', { name: 'Reverse journal' }));
  const submit = screen.getByRole('button', { name: 'Review reversal' });
  expect(submit).toBeDisabled();
  await user.type(screen.getByLabelText('Reversal date'), '2026-10-01');
  await user.type(screen.getByLabelText('Reason for reversal'), 'Allocation correction');
  await user.click(submit);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByLabelText('Reason for reversal')).toHaveValue('Allocation correction');
  await user.click(submit);
  expect(confirmDialog).toHaveBeenCalled();
  expect(reversePayrollPosting).toHaveBeenCalledWith('r1', { date: '2026-10-01', reason: 'Allocation correction' });
  expect(await screen.findByText(/Reversed · originally/)).toBeVisible();
  expect(screen.queryByText('Download Tally XML')).toBeNull();
});
