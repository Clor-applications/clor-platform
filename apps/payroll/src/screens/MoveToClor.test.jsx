import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

import MoveToClor, { guessPeopleFields, guessYtdFields, registerRowsOf } from './MoveToClor';
import { acceptSwitchDifference, getSwitchCheck, runSwitchCheck, getPayrollSwitch, importSwitchPeople, listSwitchComponents, listSwitchMappings, previewSwitchSalaries, saveSwitchMapping, saveSwitchSalaries, importSwitchYtd, undoPayrollSwitchBatch } from '../api/payrollSwitch';
import { confirmDialog, notify } from '@ui/components/ui/notify';

vi.mock('../api/payrollSwitch', () => ({ getPayrollSwitch: vi.fn(), undoPayrollSwitchBatch: vi.fn(), importSwitchPeople: vi.fn(), listSwitchMappings: vi.fn(), saveSwitchMapping: vi.fn(), listSwitchComponents: vi.fn(), previewSwitchSalaries: vi.fn(), saveSwitchSalaries: vi.fn(), importSwitchYtd: vi.fn(), getSwitchCheck: vi.fn(), runSwitchCheck: vi.fn(), acceptSwitchDifference: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn() }));

const batch = { id: 'b1', kind: 'ytd', created: 3, updated: 2, createdAt: '2026-12-07T09:00:00Z', undoUntil: '2026-12-08T09:00:00Z', undoneAt: null, canUndo: true };
const state = (over = {}) => ({
  registerStored: false,
  batches: [batch],
  steps: [
    { key: 'people', status: 'not_started', lastBatch: null },
    { key: 'salaries', status: 'not_started', lastBatch: null },
    { key: 'ytd', status: 'done', at: batch.createdAt, lastBatch: batch },
    { key: 'check', status: 'not_started', lastBatch: null },
  ],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSwitchMappings).mockResolvedValue({ mappings: [] });
  vi.mocked(getSwitchCheck).mockResolvedValue({ run: null, differences: [], total: 0, open: 0, current: false, stale: false });
  vi.mocked(listSwitchComponents).mockResolvedValue({ components: [{ code: 'BASIC', name: 'Basic', type: 'EARNING' }, { code: 'HRA', name: 'House rent allowance', type: 'EARNING' }] });
});

it('shows the title and the four steps with their state', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  render(<MoveToClor />);
  expect(await screen.findByRole('heading', { name: 'Move your payroll to CLOR' })).toBeTruthy();
  const steps = screen.getAllByRole('listitem');
  expect(steps.map((li) => within(li).getByRole('heading').textContent)).toEqual(['People', 'Salaries', 'Year-to-date', 'Check']);
  expect(screen.getByText('1 of 4 done')).toBeTruthy();
  expect(within(steps[2]).getByText(/3 added, 2 changed/)).toBeTruthy();
  /* Only a step with an import that can still be undone offers it. */
  expect(within(steps[2]).getByRole('button', { name: 'Undo year-to-date import' })).toBeTruthy();
  expect(within(steps[0]).queryByRole('button', { name: /undo/i })).toBeNull();
});

it('asks before undoing and does nothing when cancelled', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(false);
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
  expect(vi.mocked(confirmDialog).mock.calls[0][0]).toMatchObject({ title: 'Undo the year-to-date import?', confirmLabel: 'Undo import' });
  expect(undoPayrollSwitchBatch).not.toHaveBeenCalled();
});

it('undoes once confirmed, names rows left alone, and reloads', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(undoPayrollSwitchBatch).mockResolvedValue({ restored: 1, removed: 3, skipped: [{ table: 'PayrollOpeningYtd', id: 'x', reason: 'Changed' }] });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(undoPayrollSwitchBatch).toHaveBeenCalledWith('b1'));
  await waitFor(() => expect(notify.success).toHaveBeenCalled());
  expect(vi.mocked(notify.success).mock.calls[0][0]).toMatch(/1 row was changed by someone since and was left as it is/);
  expect(getPayrollSwitch).toHaveBeenCalledTimes(2);
});

it('shows the refusal reason when undo is refused', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(undoPayrollSwitchBatch).mockRejectedValue(Object.assign(new Error('A payroll has been approved since, so this step can no longer be undone.'), { status: 409 }));
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Undo year-to-date import' }));
  await waitFor(() => expect(notify.error).toHaveBeenCalled());
  expect(vi.mocked(notify.error).mock.calls[0][0]).toMatch(/approved/);
});

it('says why when the path cannot be opened, rather than a blank page', async () => {
  vi.mocked(getPayrollSwitch).mockRejectedValue(Object.assign(new Error('You do not have permission to view payroll settings.'), { status: 403 }));
  render(<MoveToClor />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Move your payroll to CLOR' })).toBeTruthy();
});

const csv = 'Employee Name,Employee ID,PAN,Account Number,IFSC Code\nAsha Rao,E-1,ABCDE1234F,123456789012,HDFC0001234\nBad Row,E-2,ABC,1,XX\n';
const file = () => new File([csv], 'people.csv', { type: 'text/csv' });

it('guesses the people columns from common headings', () => {
  expect(guessPeopleFields(['Employee Name', 'Employee ID', 'PAN', 'Account Number', 'IFSC Code', 'ESIC', 'Notes'])).toEqual(['name', 'code', 'pan', 'bankAccountNumber', 'bankIfsc', 'esiNumber', '']);
});

it('people step: picks a file, checks every row, shows the reasons, then imports', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(importSwitchPeople)
    .mockResolvedValueOnce({
      dryRun: true, imported: 1, failed: 1, incomplete: [], batchId: null,
      results: [
        { row: 1, ok: true, action: 'UPDATE', name: 'Asha Rao', code: 'E-1', pan: '******234F', bank: 'pending', note: 'The bank details differ from those on file, so the change waits for approval.' },
        { row: 2, ok: false, name: 'Bad Row', code: 'E-2', error: 'PAN looks like ABCDE1234F.', bank: null },
      ],
    })
    .mockResolvedValueOnce({ dryRun: false, imported: 1, failed: 1, incomplete: [], batchId: 'p1', results: [] });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Import people' }));
  await user.upload(screen.getByLabelText('File of people (Excel or CSV)'), file());
  await user.click(await screen.findByRole('button', { name: 'Check the file' }));
  await waitFor(() => expect(importSwitchPeople).toHaveBeenCalledTimes(1));
  const [rows, dry] = vi.mocked(importSwitchPeople).mock.calls[0];
  expect(dry).toBe(true);
  expect(rows[0]).toEqual({ name: 'Asha Rao', code: 'E-1', pan: 'ABCDE1234F', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' });
  expect(await screen.findByText('PAN looks like ABCDE1234F.')).toBeTruthy();
  expect(screen.getByText(/waits for approval/)).toBeTruthy();
  expect(screen.getByText('Left out')).toBeTruthy();
  expect(screen.getByText('1 of 2 rows are ready to import.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Import 1 person' }));
  await waitFor(() => expect(importSwitchPeople).toHaveBeenCalledTimes(2));
  expect(vi.mocked(importSwitchPeople).mock.calls[1][1]).toBe(false);
  await waitFor(() => expect(notify.success).toHaveBeenCalled());
  expect(getPayrollSwitch).toHaveBeenCalledTimes(2);
});

it('people step: an unfinished import names the people still missing payroll details', async () => {
  const st = state();
  st.steps[0] = { key: 'people', status: 'incomplete', missing: [{ name: 'Asha Rao', code: 'E-1' }], lastBatch: null };
  vi.mocked(getPayrollSwitch).mockResolvedValue(st);
  render(<MoveToClor />);
  expect(await screen.findByText(/Payroll details are still missing for Asha Rao \(E-1\)/)).toBeTruthy();
});

it('people step: saves the mapping by name for the next file', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(saveSwitchMapping).mockResolvedValue({ mapping: { id: 'm1', name: 'Old payroll', kind: 'people', mapping: {} } });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Import people' }));
  await user.upload(screen.getByLabelText('File of people (Excel or CSV)'), file());
  await user.type(await screen.findByLabelText('Save this mapping as'), 'Old payroll');
  await user.click(screen.getByRole('button', { name: 'Save mapping' }));
  await waitFor(() => expect(saveSwitchMapping).toHaveBeenCalled());
  expect(vi.mocked(saveSwitchMapping).mock.calls[0][0]).toMatchObject({ name: 'Old payroll', kind: 'people', mapping: { 'Employee Name': 'name', PAN: 'pan', 'IFSC Code': 'bankIfsc' } });
});

/* ---- Salaries step ---------------------------------------------------- */

const register = ['Emp Code,Basic,HRA,Gross,Net Pay,PAN,Bank Account', 'E1,12000,6000,30000,29800,ABCDE1234F,123456789012', 'E2,10500,5250,30000,29800,ABCDE1234G,223456789012'].join('\n');
const regFile = () => new File([register], 'register.csv', { type: 'text/csv' });
const differ = Array.from({ length: 20 }, (_, i) => ({ employeeId: `d${i}`, name: `Person ${i}`, code: `D${i}`, register: 1, byRule: 2 }));
const salaryPreview = (accepted = true) => ({
  month: '2026-11',
  ok: 2,
  failed: 0,
  belowMinimumWage: 1,
  suggestions: [
    { componentCode: 'BASIC', name: 'Basic', rule: { method: 'PERCENTAGE', percentage: 40, base: 'MONTHLY_CTC' }, fits: 180, of: 200, differ },
    { componentCode: 'HRA', name: 'House rent allowance', rule: null, fits: 0, of: 200, differ: [] },
  ],
  results: [
    { row: 1, ok: true, employeeCode: 'E1', name: 'Asha', registerGross: 30000, clorGross: 30000, matches: true, lines: [], minimumWage: null },
    { row: 2, ok: true, employeeCode: 'E2', name: 'Ravi', registerGross: 30000, clorGross: accepted ? 30000 : 30000, matches: true, lines: [], minimumWage: { message: 'Below minimum wage for Karnataka, Unskilled: ₹25,000.00 a month, pays ₹10,500.00', minimum: 25000, pays: 10500 } },
  ],
});

it('register rows carry only mapped pay columns: PAN, bank and unmapped columns are not sent', () => {
  const rows = [['E1', '12,000', '6000', '30000', '29800', 'ABCDE1234F', '123456789012']];
  const out = registerRowsOf(rows, ['employeeCode', 'c:BASIC', 'c:HRA', 'gross', 'net', '', '']);
  expect(out).toEqual([{ employeeCode: 'E1', lines: { BASIC: 12000, HRA: 6000 }, gross: 30000, net: 29800 }]);
  expect(JSON.stringify(out)).not.toMatch(/ABCDE1234F|123456789012/);
});

it('salaries: maps the register, shows suggested rules with who differs, the per-person preview, then saves the confirmed rules', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state());
  vi.mocked(previewSwitchSalaries).mockResolvedValueOnce(salaryPreview()).mockResolvedValueOnce(salaryPreview(false));
  vi.mocked(saveSwitchSalaries).mockResolvedValue({ ok: 2, failed: 0, batchId: 's1' });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Bring in salaries' }));
  await user.upload(screen.getByLabelText('Payslip register (Excel or CSV)'), regFile());
  await user.click(await screen.findByRole('button', { name: 'Check the register' }));

  await waitFor(() => expect(previewSwitchSalaries).toHaveBeenCalledTimes(1));
  const body = vi.mocked(previewSwitchSalaries).mock.calls[0][0];
  expect(body.registerRows[0]).toEqual({ employeeCode: 'E1', lines: { BASIC: 12000, HRA: 6000 }, gross: 30000, net: 29800 });
  expect(JSON.stringify(body)).not.toMatch(/ABCDE1234F|123456789012/);

  const rules = screen.getByRole('region', { name: 'Suggested rules' });
  expect(within(rules).getByText('40% of gross')).toBeTruthy();
  expect(within(rules).getByText('Fits 180 of 200')).toBeTruthy();
  expect(within(rules).getByText(/Person 0 \(D0\).*and 15 more/)).toBeTruthy();
  expect(within(rules).getByText('No common share')).toBeTruthy();
  const people = screen.getByRole('region', { name: 'Register against CLOR' });
  expect(within(people).getByText('Below minimum wage')).toBeTruthy();
  expect(within(people).getAllByText('₹30,000.00').length).toBeGreaterThan(0);

  /* Turning a rule off previews again with it rejected. */
  await user.click(within(rules).getByRole('checkbox', { name: 'Use 40% of gross for Basic' }));
  await waitFor(() => expect(previewSwitchSalaries).toHaveBeenCalledTimes(2));
  expect(vi.mocked(previewSwitchSalaries).mock.calls[1][0].rules).toEqual([{ componentCode: 'BASIC', accepted: false }]);

  await user.click(screen.getByRole('button', { name: 'Save salaries' }));
  await waitFor(() => expect(saveSwitchSalaries).toHaveBeenCalledTimes(1));
  expect(vi.mocked(saveSwitchSalaries).mock.calls[0][0]).toMatchObject({ month: expect.stringMatching(/^\d{4}-\d{2}$/), rules: [{ componentCode: 'BASIC', accepted: false }] });
  await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Salaries saved for 2 people.'));
});

const ytdCsv = 'Employee Code,Gross Pay,TDS,Through Month,Notes\nE-1,300000,30000,Sep 2026,x\nE-2,1000,9000,Sep 2026,\n';
const ytdFile = () => new File([ytdCsv], 'ytd.csv', { type: 'text/csv' });

it('guesses the year-to-date columns from common headings', () => {
  expect(guessYtdFields(['Employee Code', 'Gross Pay', 'TDS', 'Through Month', 'Notes'])).toEqual(['code', 'grossPay', 'tds', 'throughMonth', 'note']);
});

it('year-to-date step: maps the file, previews every row with its reason, imports only when every row is right', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state({ steps: state().steps.map((x) => (x.key === 'ytd' ? { key: 'ytd', status: 'not_started', lastBatch: null } : x)) }));
  vi.mocked(importSwitchYtd)
    .mockResolvedValueOnce({
      ok: 1, failed: 1, saved: 0,
      results: [
        { row: 1, ok: true, name: 'Asha Rao', code: 'E-1', action: 'change', figures: { grossPay: 300000, tds: 30000 } },
        { row: 2, ok: false, name: 'Ravi K', code: 'E-2', error: 'Income tax deducted cannot be more than the gross pay it came out of.' },
      ],
    })
    .mockResolvedValueOnce({ ok: 1, failed: 0, saved: 0, results: [{ row: 1, ok: true, name: 'Asha Rao', code: 'E-1', action: 'add', figures: { grossPay: 300000, tds: 30000 } }] })
    .mockResolvedValueOnce({ ok: 1, failed: 0, saved: 1, batchId: 'y1', results: [] });
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Bring in year-to-date' }));
  await user.upload(screen.getByLabelText('Year-to-date totals (Excel or CSV)'), ytdFile());
  await user.click(await screen.findByRole('button', { name: 'Check the file' }));
  await waitFor(() => expect(importSwitchYtd).toHaveBeenCalledTimes(1));
  const [rows, dry] = vi.mocked(importSwitchYtd).mock.calls[0];
  expect(dry).toBe(true);
  expect(rows[0]).toEqual({ code: 'E-1', grossPay: '300000', tds: '30000', throughMonth: 'Sep 2026', note: 'x' });
  expect(await screen.findByText(/cannot be more than the gross pay/)).toBeTruthy();
  expect(screen.getByText('Replaces')).toBeTruthy();
  expect(screen.getByText('₹3,00,000.00')).toBeTruthy();
  /* All or nothing: one wrong row keeps the import shut. */
  expect(screen.getByRole('button', { name: 'Import 1 person' }).disabled).toBe(true);

  /* A corrected file, checked again, opens it. */
  await user.upload(screen.getByLabelText('Year-to-date totals (Excel or CSV)'), ytdFile());
  await user.click(await screen.findByRole('button', { name: 'Check the file' }));
  await waitFor(() => expect(importSwitchYtd).toHaveBeenCalledTimes(2));
  const go = await screen.findByRole('button', { name: 'Import 1 person' });
  await waitFor(() => expect(go.disabled).toBe(false));
  await user.click(go);
  await waitFor(() => expect(importSwitchYtd).toHaveBeenCalledTimes(3));
  expect(vi.mocked(importSwitchYtd).mock.calls[2][1]).toBe(false);
  await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Year-to-date totals saved for 1 person.'));
  expect(getPayrollSwitch).toHaveBeenCalledTimes(2);
});

const gap = { key: 'e1:NET', name: 'Asha Rao', employeeCode: 'E1', component: 'NET', componentName: 'Net pay', register: 30012, clor: 30000, difference: -12, reason: null, accepted: null };
const round = { key: 'e1:BASIC', name: 'Asha Rao', employeeCode: 'E1', component: 'BASIC', componentName: 'Basic', register: 15000.4, clor: 15000, difference: -0.4, reason: 'rounding', accepted: null };
const checked = (differences) => ({ run: { id: 'r1', number: 'SWITCH-202611-001', month: '2026-11' }, differences, total: differences.length, open: differences.filter((d) => !d.accepted).length, current: true, stale: false });

it('check: runs the test run, lists each difference with reason and money, and says it is never paid', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state({ registerStored: true }));
  vi.mocked(runSwitchCheck).mockResolvedValue(checked([gap, round]));
  const user = userEvent.setup();
  render(<MoveToClor />);
  expect(await screen.findByText(/never paid/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Run the check' }));
  expect(await screen.findByText('2 differences, 2 open')).toBeInTheDocument();
  const row = screen.getByText('Net pay').closest('tr');
  expect(within(row).getByText('₹30,012.00')).toBeInTheDocument();
  expect(within(row).getByText('\u2212₹12.00')).toBeInTheDocument();
  expect(within(screen.getByText('Basic').closest('tr')).getByText('Rounding')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run the check again' })).toBeInTheDocument();
});

it('check: accepting needs a note, then shows it on record', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state({ registerStored: true }));
  vi.mocked(getSwitchCheck).mockResolvedValue(checked([gap]));
  vi.mocked(acceptSwitchDifference).mockResolvedValue(checked([{ ...gap, accepted: { note: 'Canteen refund by hand', at: '2026-12-07T10:00:00Z' } }]));
  const user = userEvent.setup();
  render(<MoveToClor />);
  await user.click(await screen.findByRole('button', { name: 'Accept Net pay difference for Asha Rao' }));
  await user.click(screen.getByRole('button', { name: 'Accept' }));
  expect(acceptSwitchDifference).not.toHaveBeenCalled();
  expect(vi.mocked(notify.error).mock.calls[0][0]).toMatch(/Say why/);
  await user.type(screen.getByLabelText('Why this difference stands'), 'Canteen refund by hand');
  await user.click(screen.getByRole('button', { name: 'Accept' }));
  expect(acceptSwitchDifference).toHaveBeenCalledWith('e1:NET', 'Canteen refund by hand');
  expect(await screen.findByText('Accepted: Canteen refund by hand')).toBeInTheDocument();
  expect(screen.getByText('1 difference, 0 open')).toBeInTheDocument();
});

it('check: a clean check says no differences; a stale one asks to run again', async () => {
  vi.mocked(getPayrollSwitch).mockResolvedValue(state({ registerStored: true }));
  vi.mocked(getSwitchCheck).mockResolvedValueOnce(checked([]));
  const { unmount } = render(<MoveToClor />);
  expect(await screen.findByText('No differences')).toBeInTheDocument();
  unmount();
  vi.mocked(getSwitchCheck).mockResolvedValueOnce({ ...checked([gap]), current: false, stale: true });
  render(<MoveToClor />);
  expect(await screen.findByText(/calculated again since the last check/)).toBeInTheDocument();
  expect(screen.queryByText('Net pay')).not.toBeInTheDocument();
});
