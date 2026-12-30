import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { journalExportColumns, journalExportRows } from './journalExport';

const { exported } = vi.hoisted(() => ({ exported: vi.fn() }));
vi.mock('../../components/list/exportMenu', () => ({ runListExport: exported }));
vi.mock('../../components/PrintDownloadFrame', () => ({ default: ({ children, extraActions }) => <div>{extraActions}<div data-testid="print-content">{children}</div></div> }));
import JournalEntryDetail from './JournalEntryDetail';

const company = { id: 1, name: 'Books Company', profile: { companySettings: { dateFormat: 'DD-MM-YYYY' } } };
const entry = { id: 7, number: 'JV-7', date: '2026-09-12', refNo: 'REF-2026-41', refDate: '2026-09-01', lines: [{ accountId: 1, accountName: 'Rent', debit: 50 }, { accountId: 2, accountName: 'Cash', credit: 50 }] };

describe('journal references in document output', () => {
  it('shows the references in the same content used for print and PDF', () => {
    render(<JournalEntryDetail entry={entry} db={{}} company={company} />);
    const paper = screen.getByTestId('print-content');
    expect(paper).toHaveTextContent('Ref No.');
    expect(paper).toHaveTextContent('REF-2026-41');
    expect(paper).toHaveTextContent('Ref Date');
    expect(paper).toHaveTextContent('01-09-2026');
    fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
    expect(exported.mock.calls.at(-1)[0].rows[0]).toMatchObject({ refNo: 'REF-2026-41', refDate: '01-09-2026' });
  });
  it('exports references on every journal line from the list', () => {
    expect(journalExportColumns.map(column => column.key)).toEqual(expect.arrayContaining(['refNo', 'refDate']));
    const rows = journalExportRows([entry], { company });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ refNo: 'REF-2026-41', refDate: '01-09-2026' });
  });
  it('keeps old entries without references readable and exportable', () => {
    const old = { ...entry, refNo: undefined, refDate: undefined };
    render(<JournalEntryDetail entry={old} db={{}} company={company} />);
    expect(journalExportRows([old], { company })[0]).toMatchObject({ refNo: '', refDate: '' });
    expect(screen.getByTestId('print-content')).not.toHaveTextContent('Invalid');
  });
});
