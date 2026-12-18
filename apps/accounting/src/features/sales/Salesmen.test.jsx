import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Salesmen from './Salesmen';

const company = { id: 1, name: 'Sample', currency: 'INR' };
const db = {
  salesmen: [
    { id: 1, companyId: 1, name: 'Zara', commissionPct: 5 },
    { id: 2, companyId: 1, name: 'Anu', commissionPct: 3 },
    { id: 3, companyId: 2, name: 'Other team' },
  ],
  invoices: [
    { companyId: 1, salesmanId: 1, status: 'Sent', subtotal: 1000, total: 1180 },
    { companyId: 1, salesmanId: 1, status: 'Draft', subtotal: 500 },
    { companyId: 1, salesmanId: 2, status: 'Cancelled', subtotal: 2000 },
    { companyId: 2, salesmanId: 1, status: 'Paid', subtotal: 9000 },
  ],
};
const show = () => render(<Salesmen db={db} currentCompany={company} setDb={vi.fn()} />);
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const key = 'clor.list-views.v1.books.salesperson';
afterEach(() => sessionStorage.removeItem(key));

it('reviews selected rows in sort order with commission on eligible pre-tax sales only', () => {
  show();
  expect(screen.queryByText('Other team')).toBeNull();
  click('Salesman');
  fireEvent.click(screen.getByLabelText('Select Zara'));
  fireEvent.click(screen.getByLabelText('Select Anu'));
  click('Review selected');
  const dialog = screen.getByRole('dialog', { name: 'Salesman details' });
  const details = within(dialog);
  expect(details.getByRole('heading', { name: 'Anu' })).toBeTruthy();
  expect(details.getByText('Invoices').nextElementSibling.textContent).toBe('0');
  fireEvent.keyDown(dialog, { key: 'ArrowRight' });
  expect(details.getByRole('heading', { name: 'Zara' })).toBeTruthy();
  expect(details.getByText('Invoices').nextElementSibling.textContent).toBe('1');
  expect(details.getByText('Commission due').nextElementSibling.textContent).toMatch(/\b50(?:\.00)?$/);
});

it('restores a saved status and sort after reopening the sales team', () => {
  const first = show();
  click('Salesman');
  fireEvent.change(screen.getByLabelText('Salesman filter'), { target: { value: 'Selling' } });
  click('Views');
  click(/Save current view/);
  expect(JSON.parse(sessionStorage.getItem(key))).toEqual([{ status: 'Selling', order: 'name:asc' }]);
  first.unmount();
  show();
  click('Views');
  click('Selling · Name ↑');
  expect(screen.getByLabelText('Salesman filter').value).toBe('Selling');
  expect(screen.getByLabelText('Sort salesmen').value).toBe('name:asc');
  expect(screen.queryByLabelText('Select Anu')).toBeNull();
});
