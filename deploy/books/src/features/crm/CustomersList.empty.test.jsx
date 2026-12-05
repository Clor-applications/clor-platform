import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import CustomersList from './CustomersList';

const company = { id: 1, name: 'Test company' };

function showCustomers(customers) {
  render(<CustomersList currentCompany={company} db={{ customers }} />);
}

it('offers to add the first customer for an empty company', () => {
  showCustomers([]);
  expect(screen.getByText('No customers yet')).toBeVisible();
  expect(screen.getByText('Add one now')).toBeVisible();
});

it('lets the user clear a filter that matches no customers', () => {
  showCustomers([{ id: 7, companyId: 1, name: 'Test customer' }]);
  const filter = screen.getByRole('combobox', { name: 'Customer filter' });
  fireEvent.change(filter, { target: { value: 'Overdue' } });
  expect(screen.getByText('No customers match')).toBeVisible();
  fireEvent.change(filter, { target: { value: '' } });
  expect(screen.getByText('Test customer')).toBeVisible();
});
