import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import SalesOverview from './SalesOverview';

it('includes outstanding invoices across permitted locations despite an old dashboard filter', () => {
  localStorage.setItem('dashboardBranchIds', '["old-location"]');
  render(<SalesOverview currentCompany={{ id: 1 }} branches={[{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }]}
    db={{ invoices: [{ id: 10, companyId: '1', branchId: 'b', date: '2020-04-01', dueDate: '2020-05-01',
      customerId: 2, total: 300, paidAmount: 50 }], customers: [{ id: 2, name: 'Test buyer' }] }} />);
  expect(screen.queryByText('No invoices yet')).toBeNull();
  expect(screen.getByRole('row', { name: /Test buyer/ }).textContent).toContain('250');
});
