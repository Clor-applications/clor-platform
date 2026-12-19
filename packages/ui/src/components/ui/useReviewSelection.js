import { useState } from 'react';

export const idOf = (row) => row.id;

/** Selection belongs to the current result page. A refresh may remove a selected record. */
export function useReviewSelection(rows, rowKey = idOf, scope = null) {
  const [chosen, setChosen] = useState(() => new Set());
  const [focused, setFocused] = useState(false);
  const selectedRows = rows.filter((row) => chosen.has(rowKey(row)));
  const selected = new Set(selectedRows.map(rowKey));
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setChosen(new Set());
    setFocused(false);
  } else if (selected.size < chosen.size) {
    setChosen(selected);
    if (!selected.size) setFocused(false);
  }
  const setSelected = (next) => {
    setChosen(next);
    if (!next.size) setFocused(false);
  };
  return { selected, setSelected, selectedRows, focused: focused && selected.size > 0, setFocused };
}
