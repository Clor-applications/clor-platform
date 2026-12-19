import React, { StrictMode, useRef } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useWindowedList } from './useWindowedList';

function Cards({ rows }) {
  const viewport = useRef(null);
  const window = useWindowedList(rows, viewport, rows.length >= 200, 96, (row) => row.id);
  return (
    <ul ref={viewport}>
      {window.items.map((row) => <li key={row.id}>{row.name}</li>)}
    </ul>
  );
}

it('mounts a bounded first group of cards before the list has a measurable height', () => {
  const rows = Array.from({ length: 1000 }, (_, id) => ({ id, name: 'Person ' + id }));
  const cards = (items) => <StrictMode><Cards rows={items} /></StrictMode>;
  const { rerender } = render(cards(rows));
  expect(screen.getByText('Person 0')).toBeVisible();
  expect(screen.getAllByRole('listitem').length).toBeLessThan(100);
  rerender(cards(rows.slice(0, 5)));
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  rerender(cards([...rows].reverse()));
  expect(screen.getByText('Person 999')).toBeVisible();
  expect(screen.queryByText('Person 0')).toBeNull();
});
