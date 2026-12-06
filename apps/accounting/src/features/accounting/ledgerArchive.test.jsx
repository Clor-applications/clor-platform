import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { JournalEntryForm } from '../../App';
import { ChartOfAccounts } from '../masters/AccountingMasters';

/**
 * A ledger that has been posted to cannot be deleted — the entries would point
 * at nothing. The spec's answer is to retire it instead: it keeps its history
 * and its balance, and stops being offered for new entries.
 */

const company = { id: 1, name: 'Test Co', state: 'Karnataka' };

const db = {
  journalEntries: [],
  chartOfAccounts: [
    { id: 1, companyId: 1, name: 'Bank Charges' },
    { id: 2, companyId: 1, name: 'Old Suspense', active: false },
  ],
  companies: [company],
};

const openAccountPicker = async (user) => {
  const trigger = screen.getByLabelText('Ledger, line 1');
  await user.click(trigger);
  return screen.findAllByRole('option');
};

describe('a retired ledger', () => {
  it('is not offered on a new journal entry', async () => {
    const user = userEvent.setup();
    render(<JournalEntryForm db={db} setDb={vi.fn()} currentCompany={company} onClose={() => {}} />);

    const labels = (await openAccountPicker(user)).map((o) => o.textContent);
    expect(labels.join(' ')).toContain('Bank Charges');
    expect(labels.join(' ')).not.toContain('Old Suspense');
  });

  /*
   * Dropping it from an entry that already names it would silently lose the
   * line the moment somebody opened the old voucher.
   */
  it('still appears on an entry that already uses it', async () => {
    const user = userEvent.setup();
    const entry = { id: 9, companyId: 1, number: 'JV-1', date: '2026-04-01', lines: [{ accountId: '2', debit: 100, credit: 0 }, { accountId: '1', debit: 0, credit: 100 }] };
    render(<JournalEntryForm db={{ ...db, journalEntries: [entry] }} setDb={vi.fn()} currentCompany={company} onClose={() => {}} initialData={entry} />);

    const labels = (await openAccountPicker(user)).map((o) => o.textContent);
    expect(labels.join(' ')).toContain('Old Suspense');
  });
});


it('keeps ledger statements available to a viewer while reserving mutations for an editor', async () => {
  const user = userEvent.setup();
  const onOpenLedger = vi.fn();
  const props = { db, currentCompany: company, onOpenLedger, openModal: vi.fn(), setDb: vi.fn() };
  const { rerender } = render(<ChartOfAccounts {...props} canCreate={false} canEdit={false} canDelete={false} />);

  await user.click(screen.getByRole('button', { name: 'Actions for Bank Charges' }));
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Make inactive' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'View transactions' }));
  await user.click(screen.getByRole('button', { name: 'Bank Charges' }));
  expect(onOpenLedger.mock.calls).toEqual([['1'], ['1']]);

  rerender(<ChartOfAccounts {...props} />);
  await user.click(screen.getByRole('button', { name: 'Actions for Bank Charges' }));
  expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Make inactive' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Make inactive' }));
  expect(props.setDb).toHaveBeenCalledWith(expect.objectContaining({
    chartOfAccounts: expect.arrayContaining([expect.objectContaining({ id: 1, active: false })]),
  }));
});
