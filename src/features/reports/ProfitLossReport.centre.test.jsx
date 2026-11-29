import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProfitLossReport from './ProfitLossReport';

describe('cost centre P&L view', () => {
  it('uses the P&L layout and limits ledger amounts to the selected centre', () => {
    const date = new Date().toISOString().slice(0, 10);
    const db = { accountGroups: [{ id: 1, companyId: 7, name: 'Sales Accounts' }], chartOfAccounts: [{ id: 'sales', companyId: 7, code: 'SALES', name: 'Product sales', groupId: 1 }] };
    render(<ProfitLossReport db={db} currentCompany={{ id: 7, name: 'CLOR' }} centre={{ id: 'c1', name: 'Operations' }} centreEntries={[
      { centreKey: 'c1', date, ledgerCode: 'SALES', ledgerName: 'Product sales', accountType: 'INCOME', amount: 200 },
      { centreKey: 'c2', date, ledgerCode: 'SALES', ledgerName: 'Product sales', accountType: 'INCOME', amount: 900 },
    ]} canExport={false} />);
    expect(screen.getByRole('heading', { name: 'Cost Centre-wise P&L' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Current Period' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compare with' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Product sales' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sales' }).closest('tr')).toHaveTextContent('200');
  });

  it('shows centre selection above the statement and keeps period controls in the header', () => {
    const date = new Date().toISOString().slice(0, 10);
    const db = { accountGroups: [{ id: 1, companyId: 7, name: 'Sales Accounts' }], chartOfAccounts: [{ id: 'sales', companyId: 7, code: 'SALES', name: 'Product sales', groupId: 1 }] };
    render(<ProfitLossReport db={db} currentCompany={{ id: 7, name: 'CLOR' }} centre={{ id: 'ALL', name: 'All centres' }} centreEntries={[{ centreKey: 'c1', date, ledgerCode: 'SALES', ledgerName: 'Product sales', accountType: 'INCOME', amount: 200 }]} centreOptions={[{ id: 'c1', name: 'Operations' }]} selectedCentreId="" onCentreChange={() => {}} />);
    const header = screen.getByRole('heading', { name: 'Cost Centre-wise P&L' }).parentElement;
    const centreSelection = screen.getByRole('combobox', { name: 'Cost centre' });
    expect(header).not.toContainElement(centreSelection);
    expect(centreSelection.compareDocumentPosition(screen.getByRole('columnheader', { name: 'Particulars' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header).toContainElement(screen.getByRole('button', { name: 'Current Period' }));
    for (const action of ['View', 'Export', 'Print']) {
      const button = screen.getByRole('button', { name: action });
      expect(header).toContainElement(button);
      expect(button).toHaveTextContent('');
      expect(button.querySelector('svg')).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Sales' }).closest('tr')).toHaveTextContent('200');
  });
});
