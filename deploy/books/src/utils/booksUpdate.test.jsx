import { render, screen } from '@testing-library/react';
import { useCallback, useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';

import { initEmptyDB, normalizeDB } from '../data/db';
import { reconcileExpenseTdsTransactions } from '../features/tds/expenseReconciliation';
import { booksAfterUpdate } from './booksUpdate';

const company = { id: 1, name: 'Test Traders' };

describe('updating the books', () => {
  it('keeps the same books when an update changes nothing', () => {
    const books = normalizeDB(initEmptyDB());
    expect(booksAfterUpdate(books, (prev) => prev, {})).toBe(books);
    expect(booksAfterUpdate(books, books, {})).toBe(books);
  });

  it('applies and records a real change', () => {
    const books = normalizeDB(initEmptyDB());
    const next = booksAfterUpdate(books, (prev) => ({ ...prev, invoices: [{ id: 7, companyId: 1, number: 'INV-7' }] }), { name: 'Asha' });
    expect(next).not.toBe(books);
    expect(next.invoices).toHaveLength(1);
    expect(next.documentActivityHistory.at(-1)).toMatchObject({ documentId: '7', action: 'CREATE', by: { name: 'Asha' } });
  });

  it('lets the expense TDS check settle instead of redrawing forever', async () => {
    let draws = 0;
    const Books = () => {
      const [db, set] = useState(() => normalizeDB(initEmptyDB()));
      const setDb = useCallback((update) => set((prev) => booksAfterUpdate(prev, update, {})), []);
      draws += 1;
      // The same effect App.jsx runs. The cap keeps a broken build from hanging the test.
      useEffect(() => {
        if (draws < 40) setDb((prev) => reconcileExpenseTdsTransactions(prev, company));
      }, [db.expenses, db.vendors, db.chartOfAccounts, db.tdsTransactions, setDb]);
      return <p>Books ready</p>;
    };
    render(<Books />);
    await screen.findByText('Books ready');
    expect(draws).toBeLessThan(5);
  });
});
