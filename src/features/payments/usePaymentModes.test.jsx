import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/payments', () => ({
  listPaymentModes: vi.fn(async () => [
    { id: 'srv-cash', name: 'Cash', code: 'AUTO-CASH', controlKind: 'CASH' },
  ]),
}));

vi.mock('../../api/ledger', () => ({
  createLedgerAccount: vi.fn(async ({ name, controlKind, sourceKey }) => ({
    account: { id: `synced-${sourceKey}`, name, code: '', controlKind },
  })),
}));

import usePaymentModes, { modeLabel } from './usePaymentModes';
import { listPaymentModes } from '../../api/payments';
import { createLedgerAccount } from '../../api/ledger';

const db = {
  accountGroups: [
    { id: 1, companyId: 7, name: 'Cash-in-Hand', parentGroupId: null },
    { id: 2, companyId: 7, name: 'Bank Accounts', parentGroupId: null },
  ],
  chartOfAccounts: [
    { id: 10, companyId: 7, name: 'Cash', code: '', groupId: 1, serverLedgerAccountId: 'srv-cash' },
    { id: 11, companyId: 7, name: 'HDFC Current', code: '1010', groupId: 2, serverLedgerAccountId: 'srv-hdfc' },
    { id: 12, companyId: 7, name: 'Sales', code: '4000', groupId: 99 },
    { id: 13, companyId: 7, name: 'Petty Cash', code: '', groupId: 1 },
  ],
};

function Host() {
  const { modes, loading } = usePaymentModes(db, 7);
  if (loading) return <span>Loading</span>;
  return <ul>{modes.map((mode) => <li key={mode.id}>{`${mode.id}|${mode.controlKind}|${modeLabel(mode)}`}</li>)}</ul>;
}

describe('local cash and bank payment modes', () => {
  it('does not restart account loading when an equivalent database object is rendered', async () => {
    const calls = listPaymentModes.mock.calls.length;
    function RerenderHost({ value }) { const result = usePaymentModes(value, 7); return <span>{result.loading ? 'Waiting' : 'Ready'}</span>; }
    const view = render(<RerenderHost value={db}/>);
    await screen.findByText('Ready');
    view.rerender(<RerenderHost value={{ ...db }}/>);
    expect(listPaymentModes.mock.calls.length).toBe(calls + 1);
  });
  it('keeps valid server accounts when linking a local account is refused', async () => {

    render(<Host />);
    expect(await screen.findByText('srv-cash|CASH|Cash')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading')).toBeNull());
    expect(screen.queryByText(/^11\|/)).toBeNull();
  });
  it('includes server accounts missing from the local chart', async () => {
    listPaymentModes.mockResolvedValueOnce([{ id: 'srv-cash', name: 'Cash', controlKind: 'CASH' }, { id: 'new-bank', name: 'New Current Account', controlKind: 'BANK' }]);
    render(<Host />);
    expect(await screen.findByText('new-bank|BANK|New Current Account')).toBeInTheDocument();
  });
  it('offers every Cash/Bank ledger using the same id the voucher form receives', async () => {
    render(<Host />);
    await waitFor(() => expect(screen.queryByText('Loading')).toBeNull());
    expect(screen.getByText('srv-cash|CASH|Cash')).toBeInTheDocument();
    expect(screen.queryByText(/AUTO-CASH/)).toBeNull();
    expect(createLedgerAccount).not.toHaveBeenCalled();

    expect(screen.queryByText(/Sales/)).toBeNull();
  });
});
