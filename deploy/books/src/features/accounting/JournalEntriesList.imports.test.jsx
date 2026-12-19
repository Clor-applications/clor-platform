import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/ledger', () => ({
  getDocumentPostings: vi.fn(),
  getJournalEntries: vi.fn(async () => ({ entries: [{
    id: 'server-import-1', entryNo: 'JE-0042', date: '2026-10-31',
    narration: 'Imported cash receipt', sourceDocType: 'IMPORT_JOURNAL', status: 'POSTED',
    lines: [
      { ledgerAccount: { name: 'Cash', code: '1101' }, debit: 5000, credit: 0, description: 'Received' },
      { ledgerAccount: { name: 'Raj Mart', code: '200003' }, debit: 0, credit: 5000, description: 'Received' },
    ],
  }] })),
}));
vi.mock('../../utils/journalSync', () => ({ reverseJournalOnLedger: vi.fn(async () => ({ reversed: true })) }));

import { getDocumentPostings, getJournalEntries } from '../../api/ledger';
import JournalEntriesList from './JournalEntriesList';

const company = { id: 1, name: 'Test Company', profile: { companySettings: { dateFormat: 'DD-MM-YYYY' } } };
const db = {
  journalEntries: [{ id: 1, companyId: 1, number: 'JE-0001', date: '2026-10-01', narration: 'Local entry', totalDebit: 100, totalCredit: 100, lines: [{ debit: 100 }, { credit: 100 }] }],
  chartOfAccounts: [],
};

describe('Manual Journals', () => {
  it('shows the same read-only behavior on both new-journal entry points', async () => {
    const onNewJournal = vi.fn();
    vi.mocked(getJournalEntries).mockResolvedValueOnce({ entries: [] });
    const { rerender } = render(<JournalEntriesList db={{ journalEntries: [], chartOfAccounts: [] }} setDb={vi.fn()} currentCompany={company} onNewJournal={onNewJournal} canCreate={false} canEdit={false} canDelete={false} />);
    await screen.findByText('No journal entries yet');
    expect(screen.getByRole('button', { name: 'New Entry' })).toBeDisabled();
    expect(screen.queryByText('Post one now')).toBeNull();
    expect(onNewJournal).not.toHaveBeenCalled();

    rerender(<JournalEntriesList db={{ journalEntries: [], chartOfAccounts: [] }} setDb={vi.fn()} currentCompany={company} onNewJournal={onNewJournal} />);
    await userEvent.click(screen.getByText('Post one now'));
    expect(onNewJournal).toHaveBeenCalledOnce();
  });

  it('opens the exact posted voucher linked from a payroll run', async () => {
    const previous = window.location.href;
    try {
      window.history.replaceState(null, '', '?open=journalEntries&drawer=pay-post&payrollRun=run-11');
      vi.mocked(getDocumentPostings).mockResolvedValueOnce([
        { id: 'another-post', entryNo: 'JV-900', lines: [] },
        { id: 'pay-post', entryNo: 'JV-901', date: '2026-11-26', narration: 'November salaries', lines: [] },
      ]);
      render(<JournalEntriesList db={db} setDb={vi.fn()} currentCompany={company} />);
      expect(await screen.findByText('November salaries')).toBeInTheDocument();
      expect(getDocumentPostings).toHaveBeenCalledWith('PAYROLL_RUN', 'run-11', { includeReversals: true });
      expect(screen.queryByText('JV-900')).not.toBeInTheDocument();
    } finally {
      window.history.replaceState(null, '', previous);
    }
  });

  it('shows only effective imported vouchers after a duplicate is reversed', async () => {
    vi.mocked(getJournalEntries).mockResolvedValueOnce({ entries: [
      { id: 'original', entryNo: 'JE-0001', date: '2026-10-31', status: 'POSTED', lines: [] },
      { id: 'duplicate', entryNo: 'JE-0002', date: '2026-10-31', status: 'REVERSED', reversedById: 'contra', lines: [] },
      { id: 'contra', entryNo: 'JE-0003', date: '2026-10-31', status: 'POSTED', lines: [] },
    ] });
    render(<JournalEntriesList db={{ journalEntries: [], chartOfAccounts: [] }} setDb={vi.fn()} currentCompany={company} />);
    expect(await screen.findByText('JE-0001')).toBeInTheDocument();
    expect(screen.queryByText('JE-0002')).not.toBeInTheDocument();
    expect(screen.queryByText('JE-0003')).not.toBeInTheDocument();
  });

  it('shows server-posted imports alongside local entries and opens their full voucher', async () => {
    render(<JournalEntriesList db={db} setDb={vi.fn()} currentCompany={company} />);
    expect(await screen.findByText('JE-0042')).toBeInTheDocument();
    expect(screen.getByText('JE-0001')).toBeInTheDocument();
    expect(getJournalEntries).toHaveBeenCalledWith(200, 'IMPORT_JOURNAL');
    await userEvent.click(screen.getByText('JE-0042'));
    expect(screen.getByText('Imported cash receipt')).toBeInTheDocument();
    expect(screen.getByText('Raj Mart')).toBeInTheDocument();
  });

  it('filters journal numbers from the table header', async () => {
    render(<JournalEntriesList db={db} setDb={vi.fn()} currentCompany={company} />);
    await screen.findByText('JE-0042');
    await userEvent.click(screen.getByRole('button', { name: 'Sort and filter JV #' }));
    const panel = screen.getByRole('dialog', { name: 'Filter JV #' });
    await userEvent.click(within(panel).getByText('JE-0001'));
    await userEvent.click(within(panel).getByRole('button', { name: /OK/ }));
    await waitFor(() => expect(screen.queryByText('JE-0001')).not.toBeInTheDocument());
    expect(screen.getByText('JE-0042')).toBeInTheDocument();
  });

  it('uses the company date format and one journal value without a ledgers column', async () => {
    render(<JournalEntriesList db={db} setDb={vi.fn()} currentCompany={company} />);
    const entry = await screen.findByText('JE-0042');
    const row = entry.closest('tr');
    expect(within(row).getByText('31-10-2026')).toBeInTheDocument();
    expect(row.querySelectorAll('td')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Sort and filter Ledgers' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort and filter Journal Value' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sort and filter Debit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sort and filter Credit' })).not.toBeInTheDocument();
  });
});
