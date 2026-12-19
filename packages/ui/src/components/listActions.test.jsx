import React from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '../utils/csv';
import { ListToolbar, useListSearch } from './ListToolbar';

vi.mock('../utils/csv', () => ({ downloadCsv: vi.fn() }));
vi.mock('./ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const rows = [{ id: '1', name: 'Rekha' }, { id: '2', name: 'Kavya' }];

describe('List actions', () => {
  it('exports the visible rows when no custom CSV action is supplied', async () => {
    const user = userEvent.setup();
    const columns = [{ key: 'name', label: 'Name' }];
    render(<ListToolbar exportColumns={columns} exportRows={rows} exportFileName="People" />);
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(await screen.findByRole('menuitem', { name: 'CSV' }));
    expect(downloadCsv).toHaveBeenCalledWith(expect.objectContaining({ columns, rows, fileName: 'People' }));
  });

  it('rechecks changed fields and clears a pending query immediately', () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook((key) => useListSearch(rows, [key]), { initialProps: 'name' });
      act(() => result.current.setQuery('Rekha'));
      act(() => vi.advanceTimersByTime(250));
      expect(result.current.filtered).toEqual([rows[0]]);
      rerender('id');
      expect(result.current.filtered).toEqual([]);
      act(() => result.current.setQuery('2'));
      act(() => result.current.setQuery(''));
      expect(result.current.filtered).toEqual(rows);
      act(() => vi.advanceTimersByTime(250));
      expect(result.current.filtered).toEqual(rows);
    } finally {
      vi.useRealTimers();
    }
  });
});
