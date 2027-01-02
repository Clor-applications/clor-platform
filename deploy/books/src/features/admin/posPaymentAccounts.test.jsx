import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const getPosTenderAccounts = vi.fn();
const setPosTenderAccount = vi.fn();
const clearPosTenderAccount = vi.fn();
const setPaymentEnabled = vi.fn();
const savePaymentOption = vi.fn();
const removePaymentOption = vi.fn();
vi.mock('../../components/ui/notify', () => ({ confirmDialog: vi.fn(async () => true) }));

vi.mock('../../api/posTenderAccounts', () => ({
  getPosTenderAccounts: (...a) => getPosTenderAccounts(...a),
  setPosTenderAccount: (...a) => setPosTenderAccount(...a),
  setPaymentEnabled: (...a) => setPaymentEnabled(...a),
  savePaymentOption: (...a) => savePaymentOption(...a),
  removePaymentOption: (...a) => removePaymentOption(...a),
  clearPosTenderAccount: (...a) => clearPosTenderAccount(...a),
}));

import PosPaymentAccounts from './PosPaymentAccounts';

/**
 * The counter's accounts, as a screen.
 *
 * What matters here is that the screen never invents an answer: it offers only
 * what the server called eligible, it selects nothing by default, and an
 * unconfigured tender says so rather than looking merely empty.
 */

const unconfigured = (controlKind) => ({ status: 'UNCONFIGURED', ledgerAccountId: null, ledgerName: null, controlKind });

const payload = (over = {}) => ({
  branchId: 'br-1',
  tenders: {
    CASH: unconfigured('CASH'),
    UPI: unconfigured('BANK'),
    CARD: unconfigured('BANK'),
    ...(over.tenders || {}),
  },
  eligibleAccounts: over.eligibleAccounts || [
    { id: 'till-1', code: '1210', name: 'Counter Till', controlKind: 'CASH', shared: false },
    { id: 'bank-1', code: '1310', name: 'HDFC Current', controlKind: 'BANK', shared: true },
  ],
});

beforeEach(() => {
  getPosTenderAccounts.mockReset().mockResolvedValue(payload());
  setPosTenderAccount.mockReset();
  clearPosTenderAccount.mockReset();
});

describe('POS payment accounts', () => {
  it('says plainly when a tender cannot be taken', async () => {
    render(<PosPaymentAccounts />);
    await screen.findByText('Cash');
    expect(screen.getAllByRole('option', { name: 'Not configured' })).toHaveLength(3);
    expect(screen.queryByText(/counter cannot take/i)).toBeNull();
  });

  it('selects nothing by default — a business chooses where its money lands', async () => {
    render(<PosPaymentAccounts branchId="store" />);
    const cash = await screen.findByLabelText('Cash account');
    expect(cash.value).toBe('');
    expect(setPosTenderAccount).not.toHaveBeenCalled();
  });

  it('offers only the accounts that suit each tender', async () => {
    render(<PosPaymentAccounts branchId="store" />);
    const cash = await screen.findByLabelText('Cash account');
    const upi = screen.getByLabelText('UPI account');

    const names = (el) => [...el.querySelectorAll('option')].map((o) => o.textContent);
    expect(names(cash)).toContain('Counter Till');
    expect(names(cash)).not.toContain('HDFC Current');
    expect(names(upi)).toContain('HDFC Current');
    expect(names(upi)).not.toContain('Counter Till');
  });

  it('saves the chosen account and shows what came back', async () => {
    setPosTenderAccount.mockResolvedValue({
      ...payload().tenders,
      CASH: { status: 'DIRECT', ledgerAccountId: 'till-1', ledgerName: 'Counter Till', controlKind: 'CASH' },
    });
    render(<PosPaymentAccounts branchId="store" />);
    const cash = await screen.findByLabelText('Cash account');
    fireEvent.change(cash, { target: { value: 'till-1' } });

    await waitFor(() => expect(setPosTenderAccount).toHaveBeenCalledWith({ tender: 'CASH', ledgerAccountId: 'till-1', branchId: 'store' }));
    await waitFor(() => expect(screen.getByLabelText('Cash account').value).toBe('till-1'));
    expect(screen.queryByText(/counter cannot take cash/i)).toBeNull();
  });

  it('clears the mapping back to unconfigured rather than to some other account', async () => {
    getPosTenderAccounts.mockResolvedValue(
      payload({ tenders: { CASH: { status: 'DIRECT', ledgerAccountId: 'till-1', ledgerName: 'Counter Till', controlKind: 'CASH' } } })
    );
    clearPosTenderAccount.mockResolvedValue(payload().tenders);

    render(<PosPaymentAccounts branchId="store" />);
    const cash = await screen.findByLabelText('Cash account');
    expect(cash.value).toBe('till-1');

    fireEvent.change(cash, { target: { value: '' } });
    await waitFor(() => expect(clearPosTenderAccount).toHaveBeenCalledWith('CASH', 'store'));
    await waitFor(() => expect(screen.getByLabelText('Cash account').value).toBe(''));
  });

  it('says where to start when the business has opened no accounts', async () => {
    getPosTenderAccounts.mockResolvedValue(payload({ eligibleAccounts: [] }));
    render(<PosPaymentAccounts />);
    expect(await screen.findByText(/Add a cash or bank ledger/i)).toBeInTheDocument();
  });

  it('keeps the ledger when disabled and refreshes billing for both types of mapping', async () => {
    const onOptionsChanged = vi.fn();
    const data = payload({ tenders: { CASH: { status: 'DIRECT', ledgerAccountId: 'till-1', controlKind: 'CASH', enabled: true } } });
    const option = { enabled: true, id: 'p1', name: 'QR', tender: 'UPI', ledgerAccountId: 'bank-1' };
    getPosTenderAccounts.mockResolvedValueOnce({ ...data, paymentOptions: [option] });
    const tenders = { ...data.tenders, CASH: { ...data.tenders.CASH, enabled: false } };
    setPaymentEnabled.mockResolvedValueOnce({ tenders, paymentOptions: [option] })
      .mockResolvedValueOnce({ tenders, paymentOptions: [{ ...option, enabled: false }] });
    render(<PosPaymentAccounts branchId="store" onOptionsChanged={onOptionsChanged} />);
    const cash = await screen.findByRole('switch', { name: 'Cash' });
    expect(screen.getByRole('switch', { name: 'UPI' })).toBeDisabled();
    fireEvent.click(cash);
    await waitFor(() => expect(cash).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByLabelText('Cash account').value).toBe('till-1');
    expect(onOptionsChanged).toHaveBeenLastCalledWith({ configuredTenders: [], paymentOptions: [option] });
    fireEvent.click(screen.getByRole('switch', { name: 'QR' }));
    await waitFor(() => expect(onOptionsChanged).toHaveBeenLastCalledWith({ configuredTenders: [], paymentOptions: [] }));
    expect(setPaymentEnabled).toHaveBeenLastCalledWith({ tender: 'UPI', id: 'p1', enabled: false, branchId: 'store' });
  });

  it('adds, edits and removes a named account for this location', async () => {
    const onOptionsChanged = vi.fn();
    const option = { enabled: true, id: 'p1', name: 'PhonePe', tender: 'UPI', ledgerAccountId: 'bank-1' };
    savePaymentOption.mockResolvedValueOnce([option]).mockResolvedValueOnce([{ ...option, id: 'p2', name: 'GPay' }]);
    removePaymentOption.mockResolvedValueOnce([]);
    render(<PosPaymentAccounts branchId="store" onOptionsChanged={onOptionsChanged} />);
    fireEvent.click(await screen.findByText('Add payment account'));
    const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    change('Payment name', ' PhonePe ');
    change('Type', 'CASH');
    expect(screen.getByLabelText('Ledger').textContent).not.toContain('HDFC');
    change('Ledger', 'till-1');
    change('Type', 'UPI');
    expect(screen.getByText('Save')).toBeDisabled();
    change('Ledger', 'bank-1');
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('PhonePe');
    expect(savePaymentOption).toHaveBeenCalledWith({ name: 'PhonePe', tender: 'UPI', ledgerAccountId: 'bank-1' }, 'store');
    await waitFor(() => expect(onOptionsChanged).toHaveBeenCalledWith({ configuredTenders: [], paymentOptions: [option] }));
    fireEvent.click(screen.getByText('Edit'));
    change('Payment name', 'GPay');
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('GPay');
    expect(savePaymentOption).toHaveBeenLastCalledWith({ ...option, name: 'GPay' }, 'store');
    fireEvent.click(screen.getByText('Remove'));
    await waitFor(() => expect(onOptionsChanged).toHaveBeenLastCalledWith({ configuredTenders: [], paymentOptions: [] }));
    expect(removePaymentOption).toHaveBeenCalledWith('p2', 'store');
    expect(screen.queryByText('GPay')).toBeNull();
  });

  it('surfaces a server refusal instead of pretending it saved', async () => {
    setPosTenderAccount.mockRejectedValue(new Error('Cash has to be received into a cash account'));
    render(<PosPaymentAccounts branchId="store" />);
    const cash = await screen.findByLabelText('Cash account');
    fireEvent.change(cash, { target: { value: 'till-1' } });
    await waitFor(() => expect(setPosTenderAccount).toHaveBeenCalled());
    // The selection does not stick, because the server did not accept it.
    await waitFor(() => expect(screen.getByLabelText('Cash account').value).toBe(''));
  });
});
