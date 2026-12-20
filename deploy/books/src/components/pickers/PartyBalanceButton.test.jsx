import React from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import PartyBalanceButton from './PartyBalanceButton';

describe('shared vendor ledger drawer', () => {
  it('shows vendor identifiers and the same statement for bills, expenses and payments', () => {
    const company = { id: 1 };
    const db = {
      vendors: [{ id: 2, companyId: 1, name: 'Acme Supplies', code: 'VEN-002', gstin: '29ABCDE1234F1Z5', accountId: 'vendor', openingBalance: 100, openingBalanceType: 'CR' }],
      chartOfAccounts: [{ id: 'cash', companyId: 1, name: 'Cash' }, { id: 'purchases', companyId: 1, name: 'Purchase Accounts' }, { id: 'fees', companyId: 1, name: 'Professional Fees' }],
      bills: [{ id: 1, companyId: 1, vendorId: 2, number: 'BILL-1', date: '2026-01-01', total: 200 }],
      expenses: [{ id: 2, companyId: 1, vendorId: 2, number: 'EXP-1', date: '2026-01-02', total: 50, lines: [{ ledgerId: 'fees' }] }],
      payments: [{ id: 3, companyId: 1, vendorId: 2, number: 'PAY-1', date: '2026-01-03', amount: 75, direction: 'OUT', cashBankAccountId: 'cash' }],
      debitNotes: [{ id: 4, companyId: 1, vendorId: 2, number: 'DN-1', date: '2026-01-04', total: 25 }],
    };
    render(<PartyBalanceButton db={db} currentCompany={company} partyId={2} kind="vendor" />);
    fireEvent.click(screen.getByRole('button', { name: 'View Acme Supplies balance and transactions' }));
    const drawer = screen.getByRole('dialog', { name: 'Acme Supplies' });
    expect(drawer.className).toContain('party-ledger-drawer');
    expect(within(drawer).getByText('VEN-002')).toBeTruthy();
    expect(within(drawer).getByText('29ABCDE1234F1Z5')).toBeTruthy();
    const table = within(drawer).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Date', 'Doc no.', 'Particulars', 'Debit', 'Credit', 'Balance']);
    for (const number of ['BILL-1', 'EXP-1', 'PAY-1', 'DN-1']) expect(within(table).getByText(number)).toBeTruthy();
    expect(within(table).getByText('Professional Fees')).toBeTruthy();
    expect(within(table).getByText('Cash')).toBeTruthy();
    fireEvent.change(within(drawer).getByLabelText('Search ledger entries'), { target: { value: 'Cash' } });
    expect(within(table).getByText('PAY-1')).toBeTruthy();
    expect(within(table).queryByText('BILL-1')).toBeNull();
  });
});


it('opens a complete manual journal from a party statement with its tax line retained', () => {
  const company = { id: 1, name: 'Books' };
  const db = { customers: [{ id: 2, companyId: 1, name: 'XYZ', accountId: 'party' }], chartOfAccounts: [{ id: 'party', companyId: 1, name: 'XYZ' }, { id: 'bank', companyId: 1, name: 'Main Bank' }, { id: 'tds', companyId: 1, name: 'TDS Receivable' }], journalEntries: [{ id: 3, companyId: 1, number: 'JV-3', date: '2026-12-09', lines: [{ accountId: 'party', credit: 100 }, { accountId: 'bank', debit: 90 }, { accountId: 'tds', debit: 10 }] }] };
  render(<PartyBalanceButton db={db} currentCompany={company} partyId={2} kind="customer" />);
  fireEvent.click(screen.getByRole('button', { name: 'View XYZ balance and transactions' }));
  const drawer = screen.getByRole('dialog', { name: 'XYZ' });
  expect(within(drawer).getByText('Main Bank')).toBeInTheDocument();
  expect(within(drawer).queryByText('TDS Receivable')).toBeNull();
  fireEvent.click(within(drawer).getByText('JV-3'));
  const detail = screen.getByRole('dialog', { name: 'JV-3' });
  expect(within(detail).getByText('Main Bank')).toBeInTheDocument();
  expect(within(detail).getByText('TDS Receivable')).toBeInTheDocument();
});
