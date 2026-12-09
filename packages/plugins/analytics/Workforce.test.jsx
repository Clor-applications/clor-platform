import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getWorkforce: vi.fn(), workforceCsv: vi.fn() }));
vi.mock('./api', () => api);

import { Workforce, countLine } from './Workforce';
import { analyticsPlugin } from './manifest';
import { appById, setActivePlugins } from '../../shell/registry';

const data = (over = {}) => ({
  window: 12,
  months: [
    { month: '2026-11', headcount: 3, joiners: 1, leavers: 0, byDepartment: [] },
    { month: '2026-12', headcount: 4, joiners: 1, leavers: 0, byDepartment: [] },
  ],
  totals: { headcount: 4, joiners: 3, leavers: 2, averageHeadcount: 3.1, attritionPct: 64.9 },
  departments: [{ department: 'Sales', headcount: 2, joiners: 1, leavers: 0 }, { department: 'Ops', headcount: 1, joiners: 1, leavers: 2 }],
  ...over,
});

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('Workforce', () => {
  it('shows the figures, the charts and the department table', async () => {
    api.getWorkforce.mockResolvedValue(data());
    render(<Workforce />);
    expect(await screen.findByText('64.9%')).toBeInTheDocument();
    expect(screen.getByText('4 people · 12 months · 2 departments')).toBeInTheDocument();
    expect(screen.getByText('Headcount, end of month')).toBeInTheDocument();
    expect(screen.getByText('Joiners and leavers')).toBeInTheDocument();
    const table = screen.getAllByRole('table').at(-1);
    expect(within(table).getByText('Sales')).toBeInTheDocument();
    expect(api.getWorkforce).toHaveBeenCalledWith(12);
  });

  it('changes the window with the chips', async () => {
    api.getWorkforce.mockResolvedValue(data());
    render(<Workforce />);
    await screen.findByText('64.9%');
    fireEvent.click(screen.getByRole('button', { name: '24 months' }));
    await waitFor(() => expect(api.getWorkforce).toHaveBeenLastCalledWith(24));
    expect(screen.getByRole('button', { name: '24 months' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('exports CSV', async () => {
    api.getWorkforce.mockResolvedValue(data());
    api.workforceCsv.mockResolvedValue('month,headcount,joiners,leavers\n');
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    render(<Workforce />);
    await screen.findByText('64.9%');
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(api.workforceCsv).toHaveBeenCalledWith(12));
  });

  it('says so when there is nobody to count', async () => {
    api.getWorkforce.mockResolvedValue(data({ totals: { headcount: 0, joiners: 0, leavers: 0, averageHeadcount: 0, attritionPct: null }, departments: [] }));
    render(<Workforce />);
    expect(await screen.findByText('Nobody to count yet')).toBeInTheDocument();
  });

  it('writes the count line in the singular for one', () => {
    expect(countLine(data({ totals: { headcount: 1 }, departments: [{}] }), 6)).toBe('1 person · 6 months · 1 department');
  });
});

describe('Analytics plugin', () => {
  it('adds Workforce to the People rail only when the company has Analytics', () => {
    setActivePlugins(['people', 'analytics']);
    expect(appById('people').screens['analytics:workforce']).toBe(analyticsPlugin.contributes.screens.workforce);
    setActivePlugins(['people']);
    expect(appById('people').screens['analytics:workforce']).toBeUndefined();
    setActivePlugins([]);
  });
});
