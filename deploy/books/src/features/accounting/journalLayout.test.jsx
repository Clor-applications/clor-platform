import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../utils/journalSync', () => ({ reverseJournalOnLedger: vi.fn(async () => ({ reversed: true })) }));

import JournalEntriesList from './JournalEntriesList';

const COMPANY = { id: 1, name: 'Neev Steels', state: 'Karnataka' };

const db = {
  companies: [COMPANY],
  chartOfAccounts: [
    { id: 501, companyId: 1, name: 'Rent', type: 'Expense' },
    { id: 502, companyId: 1, name: 'HDFC Current A/c', type: 'Asset' },
  ],
  journalEntries: [
    { id: 1, companyId: 1, number: 'JV/2026/001', date: '2026-09-02', narration: 'September rent', totalDebit: 25000, totalCredit: 25000, backendEntryId: 'srv-1', lines: [{}, {}] },
    { id: 2, companyId: 1, number: 'JV/2026/002', date: '2026-09-04', narration: 'Depreciation', totalDebit: 18000, totalCredit: 18000, lines: [{}, {}] },
    { id: 3, companyId: 1, number: 'JV/2026/003', date: '2026-09-05', narration: 'Taken back', totalDebit: 4000, totalCredit: 4000, status: 'REVERSED', backendEntryId: 'srv-3', lines: [{}] },
    { id: 9, companyId: 2, number: 'OTHER/1', date: '2026-09-05', narration: 'Another company', totalDebit: 999, totalCredit: 999, lines: [{}] },
  ],
  invoices: [], bills: [], payments: [], customers: [], vendors: [], items: [], uoms: [], gstRates: [],
};

const noop = () => {};
const view = () => render(<JournalEntriesList db={db} setDb={noop} currentCompany={COMPANY} onNewJournal={noop} onEditJournal={noop} />);

/*
 * The journal list, on the layout every other list follows.
 *
 * It was a bare heading, one button and a filter band — no figures, and the
 * status was a column you could filter but not see the shape of. On a screen
 * whose whole subject is whether the books balance, that is the wrong thing to
 * leave out.
 */
describe('Journal Entries, laid out like every other list', () => {
  it('names itself and puts search in the header', () => {
    view();
    expect(screen.getByRole('heading', { name: 'Manual Journals' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Search journal entries/i)).toBeTruthy();
  });

  it('summarizes entries, posted value and posted lines', () => {
    view();
    const summary = screen.getByRole('region', { name: /Summary/i });
    expect(summary.children).toHaveLength(3);
    for (const label of ['Entries', 'Posted value', 'Lines posted']) {
      expect(within(summary).getByText(label)).toBeInTheDocument();
    }
  });

  it('does not render the journal status selection strip', () => {
    view();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText('JV/2026/001')).toBeTruthy();
    expect(screen.getByText('JV/2026/002')).toBeTruthy();
    expect(screen.getByText('JV/2026/003')).toBeTruthy();
  });

  it('keeps export behind More, with one primary', () => {
    view();
    expect(screen.getByRole('button', { name: /^More$/i })).toBeTruthy();
    const primaries = screen.getAllByRole('button', { name: /New Entry/i });
    expect(primaries).toHaveLength(1);
    expect(primaries[0].className).toMatch(/ui-btn-primary/);
  });

  it('puts the rows in one card, not a card inside a card', () => {
    const { container } = view();
    const card = container.querySelector('table.ui-table').closest('.ui-card');
    expect(card).toBeTruthy();
    expect(card.parentElement.closest('.ui-card')).toBeNull();
  });
});

describe('what the journal list says about the book', () => {
  it('leaves a reversed entry out of the posted value', () => {
    // A reversal is undone, not posted: counting it would say the books moved
    // by 47,000 when they moved by 43,000.
    view();
    const summary = screen.getByRole('region', { name: /Summary/i });
    const posted = [...summary.children].find((c) => c.textContent.includes('Posted value'));
    expect(posted.textContent).toMatch(/43,000/);
  });

  it('offers reverse, not delete, for an entry that reached the ledger', async () => {
    view();
    const posted = screen.getByText('JV/2026/001').closest('tr');
    fireEvent.contextMenu(posted);
    const postedMenu = within(screen.getByRole('menu', { name: 'Actions for JV/2026/001' }));
    expect(postedMenu.getByRole('menuitem', { name: 'Reverse' })).toBeInTheDocument();
    expect(postedMenu.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    await userEvent.keyboard('{Escape}');

    // One that never posted is only in this browser, so it can simply go.
    const local = screen.getByText('JV/2026/002').closest('tr');
    fireEvent.keyDown(local, { key: 'F10', shiftKey: true });
    const localMenu = within(screen.getByRole('menu', { name: 'Actions for JV/2026/002' }));
    expect(localMenu.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    expect(localMenu.queryByRole('menuitem', { name: 'Reverse' })).toBeNull();
  });

  it('gives a reversed entry nothing left to press', () => {
    view();
    const row = screen.getByText('JV/2026/003').closest('tr');
    fireEvent.contextMenu(row);
    expect(screen.queryByRole('menu', { name: 'Actions for JV/2026/003' })).toBeNull();
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    expect(screen.queryByRole('menu', { name: 'Actions for JV/2026/003' })).toBeNull();
  });

  it('never shows another company’s entries', () => {
    view();
    expect(screen.queryByText('OTHER/1')).toBeNull();
  });
});
