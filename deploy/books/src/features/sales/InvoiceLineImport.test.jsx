import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { InvoiceForm } from './index';
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
const company = { id: 1, name: 'Books Test', state: 'Karnataka' };
const db = { companies: [company], customers: [], vendors: [], items: [{ id: 1, companyId: 1, code: 'SV-01', name: 'Consulting', unit: 'Nos', salePrice: 100, type: 'Service', gstRate: 0 }], bills: [], invoices: [], debitNotes: [], creditNotes: [], payments: [], expenses: [], batches: [], uoms: [], gstRates: [], purchaseOrders: [], journalEntries: [], accountGroups: [], chartOfAccounts: [] };
beforeEach(() => localStorage.clear());
it('imports into invoice lines, recalculates totals and updates the journal without saving', async () => {
  const setDb = vi.fn();
  render(<InvoiceForm db={db} setDb={setDb} currentCompany={company} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  const dialog = screen.getByRole('dialog', { name: 'Import line items' });
  fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [new File(['Item Code,Quantity,Rate\nSV-01,2,125'], 'lines.csv', { type: 'text/csv' })] } });
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Import lines' })).toBeEnabled());
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import lines' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  const rate = screen.getByLabelText('Rate for line 1');
  expect(rate).toHaveValue('125.00');
  fireEvent.focus(rate);
  expect(rate).toHaveValue(125);
  fireEvent.blur(rate);
  expect(rate).toHaveValue('125.00');
  expect(screen.getByDisplayValue('2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Journal' }));
  const journal = screen.getByRole('tabpanel', { name: 'Journal' });
  expect(within(journal).getAllByText(/250/).length).toBeGreaterThan(0);
  expect(setDb).not.toHaveBeenCalled();
});
it('blocks the entire import when one row is invalid and leaves the invoice untouched', async () => {
  render(<InvoiceForm db={db} setDb={vi.fn()} currentCompany={company} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  const dialog = screen.getByRole('dialog', { name: 'Import line items' });
  fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [new File(['Item Code,Quantity\nSV-01,2\nUNKNOWN,1'], 'lines.csv')] } });
  await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('item not found'));
  expect(within(dialog).getByRole('button', { name: 'Import lines' })).toBeDisabled();
});

it('shows fractional master and manual rates with a whole-number profile', async () => {
  const currentCompany = { ...company, profile: { companySettings: { decimalPlaces: 0 } } };
  const items = [{ ...db.items[0], salePrice: 1234.25 }];
  render(<InvoiceForm db={{ ...db, items }} setDb={vi.fn()} currentCompany={currentCompany} onClose={vi.fn()} />);
  await userEvent.click(screen.getByPlaceholderText('Type an item name or code'));
  fireEvent.click(screen.getByRole('option', { name: /Consulting/ }));
  const rate = screen.getByLabelText('Rate for line 1');
  expect(rate).toHaveValue('1,234.25');
  const row = within(rate.closest('tr'));
  expect(row.getByText('₹1,234.25')).toBeVisible();
  fireEvent.focus(rate);
  fireEvent.change(rate, { target: { value: '12.75' } });
  fireEvent.blur(rate);
  expect(rate).toHaveValue('12.75');
  expect(row.getByText('₹12.75')).toBeVisible();
});

it('only appends on Tab after completing the last invoice line', async () => {
  const { container } = render(<InvoiceForm db={db} setDb={vi.fn()} currentCompany={company} onClose={vi.fn()} />);
  const rows = () => container.querySelectorAll('[data-line-row]');
  const tabFromLastField = () => {
    const fields = rows()[rows().length - 1].querySelectorAll('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])');
    fireEvent.keyDown(fields[fields.length - 1], { key: 'Tab' });
  };
  tabFromLastField();
  expect(rows()).toHaveLength(1);
  await userEvent.click(screen.getByPlaceholderText('Type an item name or code'));
  fireEvent.click(screen.getByRole('option', { name: /Consulting/ }));
  tabFromLastField();
  expect(rows()).toHaveLength(2);
  tabFromLastField();
  expect(rows()).toHaveLength(2);
});
