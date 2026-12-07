import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProfitLossReport from './ProfitLossReport';

describe('ProfitLossReport comparisons', () => {
  it('keeps branch and actions on the title row and periods above the statement', () => {
    const { container } = render(<ProfitLossReport db={{}} currentCompany={{ id: 1, name: 'Neev' }} branches={[{ id: 'a', name: 'Head Office' }]} />);
    const headerRow = screen.getByRole('heading', { name: 'Profit & Loss Account' }).parentElement;
    expect(headerRow).toContainElement(screen.getByRole('button', { name: 'Location' }));
    fireEvent.click(screen.getByRole('button', { name: 'Location' }));
    expect(screen.getByRole('checkbox', { name: /Head Office/ })).toBeInTheDocument();
    expect(headerRow).not.toContainElement(screen.getByRole('button', { name: 'Current Period' }));
    expect(headerRow).not.toContainElement(screen.getByRole('button', { name: 'Compare with' }));
    expect(headerRow).toContainElement(screen.getByRole('button', { name: 'View' }));
    for (const action of ['View', 'Export', 'Print']) {
      const button = screen.getByRole('button', { name: action });
      expect(button).toHaveTextContent('');
      expect(button.querySelector('svg')).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Current Period' }).parentElement).toHaveClass('w-[280px]');
    expect(screen.getByRole('button', { name: 'Compare with' }).parentElement).toHaveClass('w-[280px]');
    expect(screen.getByRole('button', { name: 'Current Period' }).compareDocumentPosition(screen.getByRole('columnheader', { name: 'Particulars' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Current Period' })).toHaveTextContent(/\d{2} .*\d{4}/);
    expect(screen.getByRole('button', { name: 'Compare with' })).toHaveTextContent(/\d{2} .*\d{4}/);
    expect(container.querySelector('.profit-loss-statement tbody')).not.toHaveTextContent('₹');
  });

  it('adds a dated amount column for each prior period and hides percentages and variance', () => {
    render(<ProfitLossReport db={{}} currentCompany={{ id: 1, name: 'Neev' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Number of comparison periods' }), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(screen.getAllByRole('columnheader', { name: 'Amount (₹)' })).toHaveLength(4);
    expect(screen.queryByRole('columnheader', { name: '% of Sales' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Variance' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Compare with' })).toHaveTextContent('3 periods');
    expect(document.querySelectorAll('.pnl-report-table thead tr:first-child .pnl-period-heading')).toHaveLength(4);
  });

  it('allows selecting multiple fetched branches', () => {
    render(<ProfitLossReport db={{}} currentCompany={{ id: 1, name: 'Neev' }} branches={[{ id: 'a', branchName: 'Head Office', branchCode: 'HO' }, { id: 'b', branchName: 'Head Office', branchCode: 'CB' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Location' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'HO - Head Office' }));
    expect(screen.getByRole('button', { name: 'Location' })).toHaveTextContent('HO - Head Office');
    fireEvent.click(screen.getByRole('checkbox', { name: 'CB - Head Office' }));
    expect(screen.getByRole('checkbox', { name: 'HO - Head Office' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'CB - Head Office' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Location' })).toHaveTextContent('2 branches');
  });

  it('compares the selected period with previous years', () => {
    render(<ProfitLossReport db={{}} currentCompany={{ id: 1, name: 'Neev' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Comparison type' }), { target: { value: 'previousYear' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Number of comparison periods' }), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(screen.getByRole('button', { name: 'Compare with' })).toHaveTextContent('2 years');
    expect(screen.getAllByRole('columnheader', { name: 'Amount (₹)' })).toHaveLength(3);
  });

  it('uses the same bordered header structure for thirty comparison periods', () => {
    const { container } = render(<ProfitLossReport db={{}} currentCompany={{ id: 1, name: 'Neev' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Number of comparison periods' }), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(container.querySelector('.pnl-report-table')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader', { name: 'Amount (₹)' })).toHaveLength(31);
    expect(container.querySelectorAll('.pnl-report-table thead tr:first-child .pnl-period-heading')).toHaveLength(31);
  });
});
