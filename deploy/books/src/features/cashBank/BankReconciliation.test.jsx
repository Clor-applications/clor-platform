import { useEffect, useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const isEnabled = vi.fn(() => true);
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled }) }));
const reconcilePayment = vi.fn(async (id, body) => ({ id, ...body }));
const reconcileEntry = vi.fn(async (id, body) => ({ entry: { id, ...body, bankDate: body.bankDate + 'T00:00:00Z' } }));
vi.mock('../../api/bankBook', () => ({ reconcileBankBookEntry: (...a) => reconcileEntry(...a) }));
vi.mock('../../api/ledger', () => ({ reconcileJournalEntry: (...a) => reconcileEntry(...a) }));
vi.mock('../../api/payments', () => ({ reconcilePayment: (...a) => reconcilePayment(...a) }));

import BankReconciliation from './BankReconciliation';
import { buildLedgerStatement } from '../../data/db';
import { buildTrialBalance } from '../reports/trialBalanceModel';

/**
 * Reconciliation records the bank's date and a person's confirmation.
 *
 * The two dates are different facts: Transaction Date is the book's and is
 * never overwritten; Bank Date starts equal to it and is edited where the
 * statement disagrees. Nothing is final until Submit — Auto Reconcile and
 * the bulk bar only stage drafts.
 */

const COMPANY = { id: 1, name: 'Neev Steels' };

const db0 = {
  companies: [COMPANY],
  accountGroups: [{ id: 21, companyId: 1, name: 'Bank Accounts', parentGroupId: null }],
  accountTypes: [],
  chartOfAccounts: [
    { id: 502, companyId: 1, name: 'HDFC Bank - Current A/c', groupId: 21, serverLedgerAccountId: 'srv-hdfc', openingBalance: 100000, openingBalanceType: 'Dr' },
  ],
  payments: [
    { id: 1, companyId: 1, date: '2026-09-01', voucherType: 'payment', ledgerAccountId: 'srv-hdfc', amount: 100000, partyName: 'ABC Traders', number: 'PAY-0012', backendPaymentId: 'srv-pay-1' },
    { id: 2, companyId: 1, date: '2026-09-02', voucherType: 'receipt', ledgerAccountId: 'srv-hdfc', amount: 50000, partyName: 'XYZ Ltd', number: 'RCPT-0045' },
    { id: 3, companyId: 1, date: '2026-09-05', voucherType: 'receipt', ledgerAccountId: 'srv-hdfc', amount: 35000, partyName: 'UPI Collection', number: 'RCPT-0046', reconciled: true, bankDate: '2026-09-05' },
  ],
  journalEntries: [],
  bankTransactions: [],
  invoices: [], bills: [], expenses: [],
};

const latest = { db: db0 };
const Host = ({ initial = db0, onImportStatement = () => {} } = {}) => {
  const [db, setDb] = useState(initial);
  useEffect(() => {
    latest.db = db;
  }, [db]);
  return (
    <BankReconciliation
      db={db}
      setDb={(next) => setDb((prev) => (typeof next === 'function' ? next(prev) : next))}
      currentCompany={COMPANY}
      onImportStatement={onImportStatement}
    />
  );
};

const pickAccount = async (user) => {
  await user.click(screen.getByRole('combobox', { name: 'Account' }));
  await user.click(await screen.findByRole('option', { name: /HDFC Bank/ }));
};

describe('the shape of the screen', () => {
  beforeEach(() => {
    reconcilePayment.mockClear();
    localStorage.clear();
  });

  it('labels mobile amounts, dates and statuses without duplicating editable controls', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);
    const input = screen.getByLabelText('Bank date for PAY-0012');
    expect(input.closest('td')).toHaveAttribute('data-caption', 'Bank date');
    const row = input.closest('tr');
    expect(row.closest('table')).toHaveClass('ui-fact-rows');
    expect(row.querySelector('[data-caption="Transaction date"]')).toHaveTextContent('2026');
    expect(row.querySelector('[data-caption="Amount"]')).toHaveTextContent('₹');
    expect(row.querySelector('[data-caption="Status"]')).toHaveTextContent('Unreconciled');
    expect(screen.queryByTitle(/Unregistered status/)).toBeNull();
    await user.click(screen.getByText('Select all unreconciled'));
    expect(screen.getByLabelText('Select PAY-0012')).toBeChecked();
    expect(screen.getByLabelText('Select RCPT-0045')).toBeChecked();
    expect(reconcilePayment).not.toHaveBeenCalled();
  });

  it('asks for the account first and shows the four figures', async () => {
    const user = userEvent.setup();
    render(<Host />);
    expect(screen.getByText('Pick an account')).toBeInTheDocument();

    await pickAccount(user);
    expect(screen.getByText('Book balance')).toBeInTheDocument();
    expect(screen.getByText('Bank statement balance')).toBeInTheDocument();
    expect(screen.getByText('Difference')).toBeInTheDocument();
    expect(screen.getByText('Unreconciled transactions')).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
  });

  /* The difference IS the net of the unreconciled rows: −100000 + 50000. */
  it('derives the difference from the unreconciled rows alone', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    const card = screen.getByText('Difference').parentElement;
    expect(within(card).getByText(/-\s?₹\s?50,000\.00/)).toBeInTheDocument();
  });

  it('keeps the spec\'s columns, Date first, and Import Statement in the controls row', async () => {
    const user = userEvent.setup();
    render(<Host />);
    /* Present before an account is picked — it sits with Account and Period,
       not behind them. */
    expect(screen.getByRole('button', { name: /Import Statement/ })).toBeInTheDocument();

    await pickAccount(user);
    const heads = screen.getAllByRole('columnheader').map((th) => th.textContent.trim());
    expect(heads).toEqual(['Select all unreconciled', 'Date', 'Description', 'Voucher No.', 'Type', 'Amount (₹)', 'Transaction Date', 'Bank Date', 'Status']);
  });

  it('imports for the selected account and requires a selection before opening the importer', async () => {
    const user = userEvent.setup();
    const onImportStatement = vi.fn();
    render(<Host onImportStatement={onImportStatement} />);
    const button = screen.getByRole('button', { name: 'Import Statement' });
    expect(button).toBeDisabled();
    await pickAccount(user);
    await user.click(button);
    expect(onImportStatement).toHaveBeenCalledWith('502');
  });

  it('applies only a valid custom range and leaves the period alone when cancelled', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);
    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(await screen.findByRole('option', { name: 'Custom range' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    const apply = screen.getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    fireEvent.change(from, { target: { value: '2026-09-05' } });
    fireEvent.change(to, { target: { value: '2026-09-02' } });
    expect(apply).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('PAY-0012')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(await screen.findByRole('option', { name: 'Custom range' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-02' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-02' } });
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    expect(screen.getByText('RCPT-0045')).toBeInTheDocument();
    expect(screen.queryByText('PAY-0012')).toBeNull();
    expect(screen.queryByText('RCPT-0046')).toBeNull();
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    expect(within(screen.getByText('Difference').parentElement).getByText(/₹\s?50,000\.00/)).toBeInTheDocument();
  });

  it('shows both dates, and only the bank date is editable', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    /* Unreconciled row: bank date is an input seeded with the txn date. */
    expect(screen.getByLabelText('Bank date for PAY-0012')).toHaveValue('2026-09-01');
    /* Reconciled row: plain text, no input. */
    expect(screen.queryByLabelText('Bank date for RCPT-0046')).toBeNull();
    /* No control edits the transaction date anywhere. */
    expect(screen.queryByLabelText(/Transaction date for/)).toBeNull();
  });

  it('keeps pending statement evidence out of the cash ledger and trial balance until allocated', () => {
    const pending = [
      { id: 91, imported: true, companyId: 1, date: '2026-09-04', cashBankAccountId: 502, direction: 'OUT', amount: 13.47 },
      { id: 92, source: 'STATEMENT', companyId: 1, date: '2026-09-04', cashBankAccountId: 502, direction: 'IN', amount: 22.34 },
    ];
    const base = { ...db0, payments: [], chartOfAccounts: [...db0.chartOfAccounts,
      { id: 611, companyId: 1, name: 'Office costs', groupId: 21 }] };
    const data = { ...base, bankTransactions: pending };
    const range = { from: '2026-09-01', to: '2026-09-30' };
    expect(buildLedgerStatement(data, 1, 502).rows).toEqual([]);
    expect(buildTrialBalance(data, 1, range)).toEqual(buildTrialBalance(base, 1, range));
    const allocated = { ...data, bankTransactions: [{ ...pending[0], ledgerId: 611 }, pending[1]] };
    expect(buildLedgerStatement(allocated, 1, 502).rows).toHaveLength(1);
    expect(buildTrialBalance(allocated, 1, range).totals).toMatchObject({ debit: 13.47, credit: 13.47 });
  });

  it('does not offer an uncategorised statement row for reconciliation', async () => {
    const user = userEvent.setup();
    const withUncategorised = {
      ...db0,
      bankTransactions: [{
        id: 90,
        companyId: 1,
        cashBankAccountId: 502,
        date: '2026-09-03',
        direction: 'OUT',
        amount: 1250,
        narration: 'Unknown bank debit',
        imported: true,
      }],
    };
    render(
      <BankReconciliation
        db={withUncategorised}
        setDb={() => {}}
        currentCompany={COMPANY}
        onImportStatement={() => {}}
      />
    );
    await pickAccount(user);
    expect(screen.queryByText('Unknown bank debit')).toBeNull();
    expect(screen.getByText(/1 statement row needs allocation/)).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
  });
});

describe('staging and submitting', () => {
  beforeEach(() => {
    reconcilePayment.mockClear();
    localStorage.clear();
  });

  it('keeps a refused row selected with its edited date, then records just one successful retry', async () => {
    const user = userEvent.setup();
    reconcilePayment.mockRejectedValueOnce(new Error('Period is locked'));
    render(<Host />);
    await pickAccount(user);
    await user.click(screen.getByLabelText('Select PAY-0012'));
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-03' } });
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/PAY-0012.*Period is locked/);
    expect(latest.db.bankDateAudit).toBeUndefined();
    expect(latest.db.payments[0].reconciled).toBeUndefined();
    expect(screen.getByLabelText('Select PAY-0012')).toBeChecked();
    expect(screen.getByLabelText('Bank date for PAY-0012')).toHaveValue('2026-09-03');
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));
    await waitFor(() => expect(latest.db.bankDateAudit).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    null,
    { id: 'srv-pay-1', reconciled: false, bankDate: '2026-09-01' },
    { id: 'srv-pay-1', reconciled: true, bankDate: '2026-09-02' },
    { id: 'different', reconciled: true, bankDate: '2026-09-01' },
  ])('does not mark a missing or mismatched confirmation (%j)', async (response) => {
    const user = userEvent.setup();
    reconcilePayment.mockResolvedValueOnce(response);
    render(<Host />);
    await pickAccount(user);
    await user.click(screen.getByLabelText('Select PAY-0012'));
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/did not confirm/);
    expect(latest.db.bankDateAudit).toBeUndefined();
    expect(latest.db.payments[0].reconciled).toBeUndefined();
  });

  it('only confirms synced rows in the selected company and keeps the rest for retry', async () => {
    localStorage.setItem('activeOrgId', 'test');
    const user = userEvent.setup();
    const other = { ...db0.payments[0], companyId: 2, backendPaymentId: 'other' };
    render(<Host initial={{ ...db0, payments: [other, ...db0.payments] }} />);
    await pickAccount(user);
    await user.click(screen.getByText('Select all unreconciled'));
    await user.click(screen.getByRole('button', { name: /Submit 2 as reconciled/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 of 2.*RCPT-0045/);
    expect(screen.getByLabelText('Select RCPT-0045')).toBeChecked();
    expect(reconcilePayment).toHaveBeenCalledWith('srv-pay-1', expect.anything());
    expect(latest.db.payments[0].reconciled).toBeUndefined();
    expect(latest.db.payments[1].reconciled).toBe(true);
    expect(latest.db.payments[2].reconciled).toBeUndefined();
    expect(latest.db.bankDateAudit.map((a) => a.sourceId)).toEqual([1]);
  });

  it('stops a bulk submission when the active company changes between saves', async () => {
    const user = userEvent.setup();
    localStorage.setItem('activeOrgId', 'first');
    reconcilePayment.mockImplementationOnce(async (id, body) => {
      localStorage.setItem('activeOrgId', 'second');
      return { id, ...body };
    });
    const payments = db0.payments.map((p) => ({ ...p, backendPaymentId: 'srv-pay-' + p.id }));
    render(<Host initial={{ ...db0, payments }} />);
    await pickAccount(user);
    await user.click(screen.getByText('Select all unreconciled'));
    await user.click(screen.getByRole('button', { name: /Submit 2 as reconciled/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/active book changed/);
    expect(reconcilePayment).toHaveBeenCalledTimes(1);
    expect(latest.db.bankDateAudit).toHaveLength(1);
  });

  it('checks confirmations for allocated bank rows and contra entries separately', async () => {
    const user = userEvent.setup();
    render(<Host initial={{ ...db0, payments: [],
      chartOfAccounts: [...db0.chartOfAccounts, { id: 503, companyId: 1, name: 'Cash desk', groupId: 21 }],
      journalEntries: [{ id: 7, companyId: 1, backendEntryId: 'je7', date: '2026-09-01', number: 'J7',
        lines: [{ accountId: 502, credit: 30 }, { accountId: 503, debit: 30 }] }],
      bankTransactions: [{ id: 8, companyId: 1, cashBankAccountId: 502, backendBankEntryId: 'bk8',
        ledgerId: 501, date: '2026-09-03', refNo: 'B8', direction: 'IN', amount: 30 }],
    }} />);
    await pickAccount(user);
    await user.click(screen.getByText('Select all unreconciled'));
    await user.click(screen.getByRole('button', { name: /Submit 2 as reconciled/ }));
    await waitFor(() => expect(latest.db.bankDateAudit).toHaveLength(2));
    expect(reconcileEntry).toHaveBeenCalledWith('je7', { reconciled: true, bankDate: '2026-09-01' });
    expect(reconcileEntry).toHaveBeenCalledWith('bk8', { reconciled: true, bankDate: '2026-09-03' });
    expect(latest.db.journalEntries[0].reconciled).toBe(true);
    expect(latest.db.bankTransactions[0].reconciled).toBe(true);
  });

  it('explains how to enable reconciliation without submitting to a disabled company', async () => {
    const user = userEvent.setup();
    isEnabled.mockImplementation((key) => key !== 'bankReconciliation');
    try {
      render(<Host />);
      await pickAccount(user);
      expect(screen.getByText(/Settings → Features/)).toBeInTheDocument();
      await user.click(screen.getByLabelText('Select PAY-0012'));
      expect(screen.getByRole('button', { name: /Submit 1 as reconciled/ })).toBeDisabled();
      expect(reconcilePayment).not.toHaveBeenCalled();
    } finally {
      isEnabled.mockImplementation(() => true);
    }
  });

  it('marks nothing until Submit', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByLabelText('Select PAY-0012'));
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-03' } });

    expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBeUndefined();
  });

  it('submit records the bank date and the confirmation, transaction date untouched', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByLabelText('Select PAY-0012'));
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-03' } });
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));

    await waitFor(() => expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBe(true));
    const row = latest.db.payments.find((p) => p.id === 1);
    expect(row.bankDate).toBe('2026-09-03');
    expect(row.date).toBe('2026-09-01');
  });

  it('tells the server about payments it knows, and survives the ones it does not', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByLabelText('Select PAY-0012'));
    await user.click(screen.getByLabelText('Select RCPT-0045'));
    await user.click(screen.getByRole('button', { name: /Submit 2 as reconciled/ }));

    await waitFor(() => expect(latest.db.payments.find((p) => p.id === 2).reconciled).toBe(true));
    /* Only PAY-0012 carries a backendPaymentId. */
    expect(reconcilePayment).toHaveBeenCalledTimes(1);
    expect(reconcilePayment).toHaveBeenCalledWith('srv-pay-1', { reconciled: true, bankDate: '2026-09-01' });
  });

  /* The spec's flow: Select → Auto Reconcile → Review → Submit. Staging
     touches only the selection, and a staged date is still the user's to
     change before anything is final. */
  it('Auto Reconcile stages only the selected rows, and the date stays editable', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    /* Drift PAY-0012's draft away, select only RCPT-0045, auto reconcile. */
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-20' } });
    await user.click(screen.getByLabelText('Select RCPT-0045'));
    await user.click(screen.getByRole('button', { name: /Auto Reconcile \(Same Date\)/ }));

    /* Only the selected row was staged to its transaction date; the other
       row's draft was not touched. */
    expect(screen.getByLabelText('Bank date for RCPT-0045')).toHaveValue('2026-09-02');
    expect(screen.getByLabelText('Bank date for PAY-0012')).toHaveValue('2026-09-20');
    expect(screen.getByText('1 transaction selected')).toBeInTheDocument();
    expect(latest.db.payments.find((p) => p.id === 2).reconciled).toBeUndefined();

    /* Review: the staged date can still be changed before Submit... */
    fireEvent.change(screen.getByLabelText('Bank date for RCPT-0045'), { target: { value: '2026-09-04' } });
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));

    /* ...and Submit is what makes it Reconciled, at the reviewed date. */
    await waitFor(() => expect(latest.db.payments.find((p) => p.id === 2).reconciled).toBe(true));
    expect(latest.db.payments.find((p) => p.id === 2).bankDate).toBe('2026-09-04');
    /* The unselected row was never touched. */
    expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBeUndefined();
  });

  /* Step 7 of the bulk flow: Submit validates before it confirms. */
  it('refuses to submit a row whose bank date was cleared', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByLabelText('Select PAY-0012'));
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));

    /* Nothing was written — the boundary held. */
    expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBeUndefined();
    expect(reconcilePayment).not.toHaveBeenCalled();
  });

  it('Auto Reconcile stages every unreconciled row without finalizing', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByRole('button', { name: /Auto Reconcile \(Same Date\)/ }));

    /* Staged: both rows selected, nothing written. */
    expect(screen.getByText('2 transactions selected')).toBeInTheDocument();
    expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBeUndefined();

    await user.click(screen.getByRole('button', { name: /Submit 2 as reconciled/ }));
    await waitFor(() => expect(latest.db.payments.find((p) => p.id === 2).reconciled).toBe(true));
  });

  /*
   * The spec's own example: the user moves the bank date; the accounting
   * date must not move, the status must flip only at Submit, and the change
   * must leave an audit entry saying from what, to what, by whom.
   */
  it('a changed bank date is audited, and the transaction date survives it', async () => {
    const user = userEvent.setup();
    localStorage.setItem('userEmail', 'suresh@neev.one');
    render(<Host />);
    await pickAccount(user);

    await user.click(screen.getByLabelText('Select PAY-0012'));
    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-15' } });

    /* Still a draft: unreconciled, nothing audited. */
    expect(latest.db.bankDateAudit).toBeUndefined();
    await user.click(screen.getByRole('button', { name: /Submit 1 as reconciled/ }));

    await waitFor(() => expect(latest.db.payments.find((p) => p.id === 1).reconciled).toBe(true));
    const row = latest.db.payments.find((p) => p.id === 1);
    expect(row.bankDate).toBe('2026-09-15');
    expect(row.date).toBe('2026-09-01');

    const audit = latest.db.bankDateAudit;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      kind: 'payment',
      voucherNo: 'PAY-0012',
      transactionDate: '2026-09-01',
      previousBankDate: '2026-09-01',
      bankDate: '2026-09-15',
      action: 'RECONCILED',
      by: 'suresh@neev.one',
    });

    /* The reconciled row says both dates out loud. */
    expect(screen.getByText(/\(txn 01\/09\/2026\)/)).toBeInTheDocument();
  });

  it('the bulk bar resets bank dates to transaction dates for the selection', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await pickAccount(user);

    fireEvent.change(screen.getByLabelText('Bank date for PAY-0012'), { target: { value: '2026-09-09' } });
    await user.click(screen.getByLabelText('Select PAY-0012'));
    await user.click(screen.getByRole('button', { name: /Use transaction dates for selected rows/ }));

    expect(screen.getByLabelText('Bank date for PAY-0012')).toHaveValue('2026-09-01');
  });
});
