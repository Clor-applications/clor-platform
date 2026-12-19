import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import AllocationTable from './AllocationTable';

it('describes the correct ledger and documents for each direction', () => {
  const props = { rows: [], ledgerOptions: [], amount: 0, money: String };
  const { rerender } = render(<AllocationTable {...props} noun="payment" />);
  expect(screen.getByText(/vendor ledger.*outstanding bills/i)).toBeVisible();
  rerender(<AllocationTable {...props} noun="receipt" />);
  expect(screen.getByText(/customer ledger.*outstanding invoices/i)).toBeVisible();
  expect(screen.queryByText(/outstanding bills/i)).toBeNull();
});
