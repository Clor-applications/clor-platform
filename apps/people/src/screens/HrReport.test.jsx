import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

import HrReport from './HrReport';
import ReportChart from '../components/ReportChart';
import { todayIst } from '@ui/utils/dates';

/*
 * One People report, full page: the filters the server offers, one chart in three colours at most, the table with
 * figures to the right, "fewer than 5" where the server hid a small number, and Export as the one action, sending
 * the filters on screen.
 */
const api = vi.hoisted(() => ({ listHrReports: vi.fn(), runHrReport: vi.fn(), hrReportCsv: vi.fn() }));
vi.mock('../api/hrReports', () => api);

const CATALOGUE = {
  reports: [
    { id: 'headcount', group: 'Workforce', name: 'Headcount over time', description: 'How many people worked here at the end of each month.', dates: 'months', by: true },
    { id: 'gender', group: 'Workforce', name: 'Gender mix', description: 'Women, men and other answers.', dates: 'day', by: true },
  ],
  filters: { departments: [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'Ops' }], branches: [{ id: 'b1', name: 'Head office' }], employeeTypes: [], grades: [] },
};
const HEADCOUNT = {
  id: 'headcount', title: 'Headcount over time', from: '2025-01-01', to: '2025-03-31', by: 'department',
  columns: [{ key: 'month', label: 'Month' }, { key: 'g:d1', label: 'Sales', align: 'right' }, { key: 'g:d2', label: 'Ops', align: 'right' }, { key: 'total', label: 'Total', align: 'right' }],
  rows: [{ month: 'Jan 2025', 'g:d1': 4, 'g:d2': 4, total: 8 }, { month: 'Feb 2025', 'g:d1': 5, 'g:d2': 3, total: 8 }],
  totals: null,
  chart: { kind: 'stacked', categories: ['Jan 2025', 'Feb 2025'], series: [{ label: 'Sales', values: [4, 5] }, { label: 'Ops', values: [4, 3] }] },
  notes: ['Headcount is everyone working here on the last day of the month (today, for this month).'], masked: false,
};
const GENDER = {
  id: 'gender', title: 'Gender mix', from: null, to: '2025-03-31', by: 'department',
  columns: [{ key: 'group', label: 'Department' }, { key: 'FEMALE', label: 'Women', align: 'right' }, { key: 'MALE', label: 'Men', align: 'right' }, { key: 'total', label: 'Total', align: 'right' }],
  rows: [{ group: 'Sales', FEMALE: 'Fewer than 5', MALE: '5 or more', total: 9 }],
  totals: { group: 'Everyone', FEMALE: 'Fewer than 5', MALE: '5 or more', total: 9 },
  chart: null, notes: ['Where a group has fewer than 5 people in a band, the figures read “fewer than 5” or “5 or more”.'], masked: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.listHrReports.mockResolvedValue(CATALOGUE);
  api.runHrReport.mockImplementation((id) => Promise.resolve(id === 'gender' ? GENDER : HEADCOUNT));
  api.hrReportCsv.mockResolvedValue('Month,Sales\r\nJan 2025,4');
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

it('draws the report full page: filters, one chart, the table, and Export as the one action', async () => {
  const { container } = render(<HrReport params={{ report: 'headcount' }} updateParams={vi.fn()} openScreen={vi.fn()} />);
  const table = await screen.findByRole('table', { name: 'Headcount over time' });
  expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Month', 'Sales', 'Ops', 'Total']);
  expect(within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent))).toEqual([['Jan 2025', '4', '4', '8'], ['Feb 2025', '5', '3', '8']]);
  /* Figures are tabular and to the right. */
  for (const td of table.querySelectorAll('tbody td')) expect(td.className).toMatch(/text-right/);
  for (const td of table.querySelectorAll('tbody td')) expect(td.className).toMatch(/tabular-nums/);
  /* The chart, and its figures in a table a screen reader reads. */
  expect(screen.getByRole('img', { name: /Headcount over time/ })).toBeTruthy();
  const figures = screen.getByRole('table', { name: 'Chart figures: Headcount over time', hidden: true });
  expect(figures.textContent).toContain('Jan 2025');
  expect(figures.textContent).toMatch(/Sales.*Ops/);
  /* One primary action; a list on the page ground. */
  expect(container.querySelectorAll('.ui-btn-primary').length).toBe(1);
  expect(screen.getByRole('button', { name: /Export/ }).className).toMatch(/ui-btn-primary/);
  expect(container.querySelector('.ui-card')).toBeNull();
  /* Only the filters the company has anything in: no employment type or grade picker here. */
  expect(screen.getByRole('textbox', { name: 'From' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'To' })).toBeTruthy();
  expect(api.runHrReport).toHaveBeenCalledWith('headcount', { from: '', to: '', by: '', departmentId: '', branchId: '', employeeTypeId: '', gradeId: '' });
});

it('asks the server again with the filters in the address, and exports the same ones', async () => {
  render(<HrReport params={{ report: 'headcount', departmentId: 'd1', from: '2025-01-01', to: '2025-03-31', by: 'branch' }} updateParams={vi.fn()} />);
  await screen.findByRole('table', { name: 'Headcount over time' });
  const filters = { from: '2025-01-01', to: '2025-03-31', by: 'branch', departmentId: 'd1', branchId: '', employeeTypeId: '', gradeId: '' };
  expect(api.runHrReport).toHaveBeenCalledWith('headcount', filters);
  fireEvent.click(screen.getByRole('button', { name: /Export/ }));
  await vi.waitFor(() => expect(api.hrReportCsv).toHaveBeenCalledWith('headcount', filters));
});

it('uses today for the This month actuals preset', async () => {
  const updateParams = vi.fn();
  render(<HrReport params={{ report: 'headcount' }} updateParams={updateParams} />);
  await screen.findByRole('table', { name: 'Headcount over time' });
  fireEvent.click(screen.getByRole('button', { name: 'This month' }));
  const today = todayIst();
  expect(updateParams).toHaveBeenCalledWith({ from: `${today.slice(0, 7)}-01`, to: today }, { push: false });
});

it('downloads the shown dates using the keyboard, or explains a role refusal', async () => {
  const downloads = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    expect(this).toBeInTheDocument();
    expect(this.download).toBe('headcount-2025-01-01-to-2025-03-31.csv');
  });
  try {
    const user = userEvent.setup();
    render(<HrReport params={{ report: 'headcount' }} />);
    await screen.findByRole('table', { name: 'Headcount over time' });
    const exportButton = screen.getByRole('button', { name: 'Export' });
    exportButton.focus();
    await user.keyboard('{Enter}');
    await vi.waitFor(() => expect(downloads).toHaveBeenCalledTimes(1));
    expect(api.hrReportCsv).toHaveBeenCalledWith('headcount', expect.objectContaining({ from: '2025-01-01', to: '2025-03-31' }));

    api.hrReportCsv.mockRejectedValueOnce(Object.assign(new Error('Access refused'), { status: 403 }));
    await user.click(exportButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Your role cannot export this report.');
    expect(exportButton).toBeDisabled();
    expect(downloads).toHaveBeenCalledTimes(1);
  } finally {
    downloads.mockRestore();
  }
});

it('shows “fewer than 5” as the server sent it, a single day to choose, and no chart where there is none', async () => {
  render(<HrReport params={{ report: 'gender' }} updateParams={vi.fn()} />);
  const table = await screen.findByRole('table', { name: 'Gender mix' });
  expect(within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent))).toEqual([
    ['Sales', 'Fewer than 5', '5 or more', '9'],
    ['Everyone', 'Fewer than 5', '5 or more', '9'],
  ]);
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'As of' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'From' })).toBeNull();
  expect(screen.getByText(/fewer than 5” or “5 or more”/)).toBeTruthy();
});

it('says so when nothing matches, offers to clear the filters, and has nothing to export', async () => {
  api.runHrReport.mockResolvedValue({ ...HEADCOUNT, rows: [], chart: null });
  const updateParams = vi.fn();
  render(<HrReport params={{ report: 'headcount', departmentId: 'd2' }} updateParams={updateParams} />);
  expect(await screen.findByText('Nothing in this period')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Export/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
  expect(updateParams).toHaveBeenCalledWith({ departmentId: null, branchId: null, employeeTypeId: null, gradeId: null }, { push: false });
});

it('a chart carries three tones at most: a fourth series is the faint grey “Other”', () => {
  const chart = { kind: 'stacked', categories: ['Jan'], series: [{ label: 'A', values: [4] }, { label: 'B', values: [3] }, { label: 'C', values: [2] }, { label: 'Other', values: [1], other: true }, { label: 'Stray', values: [1] }] };
  const { container } = render(<ReportChart chart={chart} label="Test" />);
  const fills = [...container.querySelectorAll('svg.ck-plot rect')].map((r) => r.getAttribute('fill')).filter((f) => f !== 'transparent');
  expect(fills).toEqual(['rgb(var(--fg))', 'rgb(var(--fg-muted))', 'rgb(var(--border-input))', 'rgb(var(--border-strong))', 'rgb(var(--border-strong))']);
  /* Three tones for named series, plus the one grey every "Other" shares. */
  expect(new Set(fills).size).toBeLessThanOrEqual(4);
  /* No colour of its own in the component: tokens only. */
  expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(\d/i);
});

it('a line chart (absence rate by month): one line a series, the months under it, every figure with its unit', () => {
  const chart = { kind: 'line', unit: '%', categories: ['Jan 2025', 'Feb 2025', 'Mar 2025'], series: [{ label: 'Absence rate', values: [2.5, 4, 1.2] }] };
  const { container } = render(<ReportChart chart={chart} label="Absence rate" />);
  const lines = container.querySelectorAll('svg.ck-plot path[fill="none"]');
  expect(lines).toHaveLength(1);
  expect(lines[0].getAttribute('d').match(/[ML]/g)).toHaveLength(3);
  expect(screen.getByRole('img', { name: /Absence rate/ })).toBeTruthy();
  /* The figures, with the unit, in the table a screen reader reads. */
  expect(screen.getByRole('cell', { name: '4%', hidden: true })).toBeTruthy();
  expect([...container.querySelectorAll('svg.ck-plot text.ck-axis')].map((t) => t.textContent)).toEqual(expect.arrayContaining(['Jan 2025', 'Mar 2025']));
  expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(\d/i);
});

it('pay cost reads in rupees, in tabular figures', async () => {
  const BRANCHES = {
    id: 'branches', title: 'Branches side by side', from: '2025-01-01', to: '2025-03-31', by: 'branch',
    columns: [{ key: 'branch', label: 'Branch' }, { key: 'headcount', label: 'Headcount', align: 'right' }, { key: 'pay', label: 'Pay cost', align: 'right', kind: 'money' }],
    rows: [{ branch: 'Head office', headcount: 12, pay: 1234567 }], totals: null, chart: null, notes: [], masked: false,
  };
  api.listHrReports.mockResolvedValue({ ...CATALOGUE, reports: [...CATALOGUE.reports, { id: 'branches', group: 'Workforce', name: 'Branches side by side', description: 'x', dates: 'months', by: false }] });
  api.runHrReport.mockResolvedValue(BRANCHES);
  render(<HrReport params={{ report: 'branches' }} updateParams={() => {}} />);
  const cell = await screen.findByText('₹12,34,567.00');
  expect(cell.className).toContain('tabular-nums');
});

it('round 63: a person report shows 20 rows with the count, hides people with none, links names, and the file says whose it is', async () => {
  /* 22 people with overtime, 2 with none, and one whose date has passed (days left −3); a "0 days left" row is due today and stays. */
  const people = Array.from({ length: 24 }, (_, i) => ({ name: `Person ${i + 1}`, code: `E${i + 1}`, department: 'Sales', ot: i < 22 ? i + 1 : 0, days: 0 }));
  people.push({ name: 'Late Payer', code: 'E99', department: 'Sales', ot: 2, days: -3 });
  api.runHrReport.mockResolvedValue({ id: 'probation', title: 'Probation due', from: '2026-10-01', to: '2026-10-31', columns: [{ key: 'name', label: 'Employee' }, { key: 'code', label: 'Employee ID' }, { key: 'department', label: 'Department' }, { key: 'ot', label: 'Overtime hours', align: 'right' }, { key: 'days', label: 'Days left', align: 'right' }], rows: people, totals: null, chart: null, notes: [] });
  api.hrReportCsv.mockResolvedValue('\uFEFFEmployee,Days left\r\nPerson 1,1');
  const openScreen = vi.fn();
  let blob = null;
  URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:x'; });
  render(<HrReport params={{ report: 'probation', departmentId: 'd1' }} updateParams={vi.fn()} openScreen={openScreen} tenant={{ name: 'Kave Foods' }} user={{ fullName: 'Priya' }} />);
  const table = await screen.findByRole('table', { name: 'Probation due' });
  expect(within(table).getAllByRole('row').length - 1).toBe(20);
  expect(screen.getByText(/20 of 23 shown/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Show 2 people with none' })).toBeTruthy();
  expect(screen.getByText('Days left').getAttribute('data-help')).toMatch(/minus means/);
  fireEvent.click(screen.getByRole('button', { name: 'Show all 23' }));
  const minus = within(table).getByText('−3');
  expect(minus.className).toMatch(/ui-neg-figure/);
  fireEvent.click(within(table).getByRole('button', { name: 'Person 1' }));
  expect(openScreen).toHaveBeenCalledWith('employees', { q: 'E1' });
  fireEvent.click(screen.getByRole('button', { name: /Export/ }));
  await vi.waitFor(() => expect(blob).not.toBeNull());
  const text = await blob.text();
  expect(text).toMatch(/^\uFEFF?Kave Foods\r\nProbation due\r\nPeriod: 1 Oct 2026 to 31 Oct 2026\r\nFilters: Department: Sales\r\nMade on .+ by Priya\r\n\r\nEmployee,Days left/);
  expect(screen.getByRole('button', { name: /Print/ }).className).toMatch(/ui-btn-secondary/);
});
