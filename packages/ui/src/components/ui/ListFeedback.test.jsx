import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DataTable from './DataTable';
import { ListMessage, ListSkeleton } from './ListFeedback';
import ErrorState from './ErrorState';

it('announces a single wait and uses distinct decorative scenes for empty, filtered and failed reads', () => {
  const retry = vi.fn();
  const { container, rerender } = render(<ListSkeleton avatar rows={3} label="Loading users…" />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading users…');
  expect(container.querySelectorAll('[aria-hidden="true"] > div')).toHaveLength(3);
  rerender(<ListMessage empty title="No users yet" />);
  expect(screen.getByRole('status').querySelector('img')).toHaveAttribute('src', expect.stringContaining('empty-scene'));
  rerender(<ListMessage title="No matches" />);
  expect(screen.getByRole('status').querySelector('img')).toHaveAttribute('src', expect.stringContaining('search-scene'));
  rerender(<ListMessage error title="Couldn’t load users" onAction={retry} />);
  expect(screen.getByRole('alert').querySelector('img')).toHaveAttribute('src', expect.stringContaining('error-scene'));
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledOnce();
  rerender(<ErrorState compact kind="unavailable" onRetry={retry} />);
  expect(screen.getByRole('alert').querySelector('img')).toBeNull();
});

it('reserves the visible columns and mobile rows while loading and keeps content during a refresh', () => {
  const props = {
    label: 'Invoices', columns: [{ key: 'number', label: 'Number' }, { key: 'total', label: 'Total' }],
    pageSize: 3, rowActions: () => [], card: row => row.number, empty: 'Nothing here',
  };
  const { container, rerender } = render(<DataTable {...props} loading rows={[]} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading Invoices');
  expect(screen.queryByText('Nothing here')).toBeNull();
  expect(container.querySelectorAll('.ui-table-placeholder')).toHaveLength(3);
  expect(container.querySelectorAll('.ui-table-placeholder:first-child td')).toHaveLength(3);
  expect(container.querySelectorAll('.ui-card-placeholder')).toHaveLength(3);
  rerender(<DataTable {...props} refreshing rows={[{ id: 1, number: 'INV-012', total: 200 }]} />);
  expect(container.querySelector('.ui-table-placeholder')).toBeNull();
  expect(screen.getByRole('table')).toHaveTextContent('INV-012');
});
