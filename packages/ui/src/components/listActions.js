import { useCallback, useEffect, useMemo, useState } from 'react';
import { downloadCsv } from '../utils/csv';
import { consumeSearchSeed } from '../utils/searchSeed';
import { notify } from './ui/notify';

/**
 * Free-text search over chosen fields of each row.
 * `fields` is a list of accessors (function or key name).
 */
export function useListSearch(rows, fields = [], seedKey = '') {
  // A list opened from the command palette arrives filtered to the record that
  // was chosen. Consumed once, so navigating back later shows the whole list.
  const [query, updateQuery] = useState(() => (seedKey ? consumeSearchSeed(seedKey) : ''));

  const [appliedQuery, setAppliedQuery] = useState(query);
  const setQuery = useCallback((value) => {
    updateQuery(value);
    if (!value) setAppliedQuery('');
  }, []);
  useEffect(() => {
    if (!query) return;
    const timer = setTimeout(() => setAppliedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filtered = useMemo(() => {
    const q = String(appliedQuery || '').trim().toLowerCase();
    if (!q) return Array.isArray(rows) ? rows : [];
    return (Array.isArray(rows) ? rows : []).filter((row) =>
      fields.some((f) => {
        const v = typeof f === 'function' ? f(row) : row?.[f];
        return String(v ?? '').toLowerCase().includes(q);
      })
    );
  }, [rows, appliedQuery, fields]);

  return { query, setQuery, filtered };
}

/** Export helper that reports an empty view instead of writing a header-only file. */
export function exportRows({ fileName, columns, rows, label = 'rows', prefixRows = [], footerRows = [] }) {
  if (!Array.isArray(rows) || !rows.length) {
    notify.error('Nothing to export in the current view.');
    return;
  }
  downloadCsv({ fileName, columns, rows, prefixRows, footerRows });
  notify.success(`${rows.length} ${label} exported.`);
}
