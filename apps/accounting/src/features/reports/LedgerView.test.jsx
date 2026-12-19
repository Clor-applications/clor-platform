import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LedgerView } from './FinancialStatements';

const company = { id: 1, name: 'Local company' };
const bank = { companyId: 1, id: 1, name: 'Bank', type: 'Asset', openingBalance: 0, balance: 8.87 };
const line = { companyId: 1, cashBankAccountId: 1, date: '2026-09-01', source: 'STATEMENT' };
const transactions = [
  { ...line, id: 1, direction: 'OUT', amount: 13.47 },
  { ...line, id: 2, direction: 'IN', amount: 22.34, date: '2026-09-03' },
];
function showLedger(allocated) {
  const db = {
    chartOfAccounts: [bank, { ...bank, id: 2, name: 'Counter' }],
    bankTransactions: transactions.map((t) => ({ ...t, ledgerId: allocated ? 2 : null })),
  };
  render(<LedgerView db={db} currentCompany={company} ledgerId={1} />);
}
const closing = () => within(screen.getByText('TOTAL').closest('tr')).getAllByRole('cell').at(-1);
afterEach(() => vi.restoreAllMocks());

it('excludes unallocated imports from the displayed ledger closing balance', () => {
  showLedger(false);
  expect(closing()).toHaveTextContent('₹0.00');
});

it('carries posted movements into a quiet period and closes on the last visible posting', () => {
  showLedger(true);
  expect(closing()).toHaveTextContent('₹8.87');
  const prompt = vi.spyOn(window, 'prompt');
  const filter = (from, to) => {
    prompt.mockReturnValueOnce(from).mockReturnValueOnce(to);
    fireEvent.click(screen.getByTitle('Select period'));
  };
  filter('2026-09-02', '2026-09-02');
  expect(closing()).toHaveTextContent(/[-−].*13\.47/);
  filter('2026-09-03', '2026-09-03');
  expect(screen.getByText('Opening Balance').closest('tr')).toHaveTextContent(/[-−].*13\.47/);
  filter('2026-09-04', '2026-09-30');
  expect(closing()).toHaveTextContent('₹8.87');
});
