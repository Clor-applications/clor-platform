import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import TdsModule from './TdsModule';

it('opens Taxes TDS and changes reports when legacy deductions have no section code', () => {
  const company = { id: 1, name: 'Test Company', profile: { taxCompliances: { tds: { enabled: true } } } };
  const deduction = { companyId: 1, side: 'PAYABLE', status: 'Posted', partyId: 9, partyName: 'Vendor Alpha', transactionDate: '2026-09-12', returnQuarter: 'FY 2026-27 Q2', tdsAmount: 2000, baseAmount: 100000 };
  render(<TdsModule currentCompany={company} db={{ companies: [company], tdsTransactions: [
    { ...deduction, id: 1, rate: 1 },
    { ...deduction, id: 2, rate: 2, sectionCode: '194C' },
  ] }} />);
  expect(screen.getByLabelText('Search TDS report')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Select Report'), { target: { value: 'payable' } });
  expect(screen.getByRole('heading', { name: 'TDS Payable Register' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Select Report'), { target: { value: 'return' } });
  expect(screen.getByRole('heading', { name: 'Return Preparation' })).toBeInTheDocument();
});
