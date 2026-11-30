import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CostCentreReports from './CostCentreReports';

vi.mock('../../api/dimensions', () => ({
  getDimensionReport: vi.fn(async (kind) => kind === 'COST_CENTRE'
    ? { centres: [{ id: 'centre-1', name: 'Operations' }], entries: [] }
    : { centres: [], entries: [] }),
}));

describe('cost centre summary layout', () => {
  beforeEach(() => localStorage.setItem('activeOrgId', 'org-1'));

  it('uses the Ledger Summary header, controls, resizable columns and drilldown', async () => {
    const { container } = render(<CostCentreReports mode="summary" currentCompany={{ id: 7, name: 'CLOR' }} db={{}} canExport />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Operations' })).toBeInTheDocument());
    const header = screen.getByRole('heading', { name: 'Cost Centre Summary' }).closest('header');
    expect(header).toHaveClass('ui-page-heading');
    expect(header).toContainElement(screen.getByRole('textbox', { name: 'Search this report' }));
    expect(header).toContainElement(screen.getByRole('button', { name: 'Layout' }));
    expect(screen.getByRole('button', { name: 'Sort and filter Cost Centre' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize Cost Centre column' })).toBeInTheDocument();
    expect(container.querySelector('.ledger-summary-table')).toBeInTheDocument();
    const table = container.querySelector('.ledger-summary-table');
    expect(table).toHaveStyle({ width: '100%', tableLayout: 'fixed' });
    expect(table.parentElement).toHaveClass('overflow-x-hidden');
    expect([...table.querySelectorAll('col')].reduce((sum, column) => sum + parseFloat(column.style.width), 0)).toBeCloseTo(100);
    fireEvent.click(screen.getByRole('button', { name: 'Operations' }));
    expect(screen.getByRole('heading', { name: 'Operations' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'This month' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort and filter Document No.' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Cost Centre Summary' }));
    expect(screen.getByRole('heading', { name: 'Cost Centre Summary' })).toBeInTheDocument();
  });

  it('opens centre P&L as a complete statement before a centre is selected', async () => {
    render(<CostCentreReports mode="pnl" currentCompany={{ id: 7, name: 'CLOR' }} db={{}} />);
    expect(screen.getByRole('heading', { name: 'Cost Centre-wise P&L' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Current Period' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Cost centre' })).toHaveValue('');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Operations' })).toBeInTheDocument());
    expect(screen.queryByText('Select a cost centre to view its P&L.')).toBeNull();
  });
  it('dismisses period and export menus when clicking outside', async () => {
    render(<CostCentreReports mode="summary" currentCompany={{ id: 7, name: 'CLOR' }} db={{}} canExport />);
    await screen.findByRole('button', { name: 'Operations' });
    fireEvent.click(screen.getByRole('button', { name: 'This month' }));
    expect(screen.getByRole('button', { name: 'Custom' })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('button', { name: 'Excel' })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
  });
});
