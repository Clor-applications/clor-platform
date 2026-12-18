import { compareValues } from '@ui/components/list/compareColumnValues';
import { useRef, useState } from 'react';

const asText = (v) => String(v ?? '').trim();

/**
 * A date column filters by window, not by operator.
 *
 * The text conditions can express one bound — "greater than 2026-09-01" — but
 * never both at once, and a person looking at a list of dates wants the month,
 * not an inequality. Dates reach here as ISO (yyyy-mm-dd), which compares
 * correctly as text, so the window is a string comparison and needs no parsing.
 */
const rangeMatches = (cellText, { from, to }) => {
  const cell = asText(cellText).slice(0, 10);
  if (!from && !to) return true;
  /* A row with no date is not inside any window. */
  if (!cell) return false;
  if (from && cell < asText(from)) return false;
  if (to && cell > asText(to)) return false;
  return true;
};

const conditionMatches = (cellText, { op, value }) => {
  if (!op) return true;
  const cell = asText(cellText);
  const needle = asText(value);
  if (op === 'empty') return cell === '';
  if (op === 'notEmpty') return cell !== '';
  if (needle === '') return true;

  const c = cell.toLowerCase();
  const n = needle.toLowerCase();
  if (op === 'contains') return c.includes(n);
  if (op === 'notContains') return !c.includes(n);
  if (op === 'equals') return c === n;
  if (op === 'notEquals') return c !== n;
  if (op === 'startsWith') return c.startsWith(n);
  if (op === 'endsWith') return c.endsWith(n);
  if (op === 'gt') return compareValues(cell, needle) > 0;
  if (op === 'lt') return compareValues(cell, needle) < 0;
  return true;
};

export function useColumnFilters() {
  // key -> { values: string[] | null, op: string, value: string }
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState(null); // { key, dir: 'asc' | 'desc' }
  // Which column's panel is open — shared, so opening one closes the others.
  const [openKey, setOpenKey] = useState(null);

  // What the table was last given, so a filter panel can list the values that
  // exist in its column without every page having to hand them over.
  const source = useRef({ rows: [], extractors: {} });

  const setColumn = (key, patch) =>
    setFilters((prev) => {
      const next = { ...prev };
      const merged = { ...(prev[key] || { values: null, op: '', value: '', from: '', to: '' }), ...patch };
      const inert =
        merged.values === null &&
        !merged.op &&
        asText(merged.value) === '' &&
        asText(merged.from) === '' &&
        asText(merged.to) === '';
      if (inert) delete next[key];
      else next[key] = merged;
      return next;
    });

  const clearColumn = (key) =>
    setFilters((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const clearAll = () => {
    setFilters({});
    setSort(null);
    setOpenKey(null);
  };

  const textOf = (row, key) => {
    const extract = source.current.extractors?.[key];
    if (!extract) return '';
    return asText(typeof extract === 'function' ? extract(row) : row?.[extract]);
  };

  /** Distinct values present in a column, before that column's own filter. */
  const valuesFor = (key) => {
    const { rows, extractors } = source.current;
    const others = Object.entries(filters).filter(([k]) => k !== key);
    const pool = (Array.isArray(rows) ? rows : []).filter((row) =>
      others.every(([k, f]) => {
        const cell = asText(extractors?.[k] ? extractors[k](row) : '');
        if (Array.isArray(f.values) && !f.values.includes(cell)) return false;
        return rangeMatches(cell, f) && conditionMatches(cell, f);
      })
    );
    const seen = new Set();
    for (const row of pool) seen.add(textOf(row, key));
    return [...seen].sort(compareValues);
  };

  const apply = (rows, extractors) => {
    source.current = { rows: Array.isArray(rows) ? rows : [], extractors: extractors || {} };

    const active = Object.entries(filters);
    let out = Array.isArray(rows) ? rows : [];

    if (active.length) {
      out = out.filter((row) =>
        active.every(([key, f]) => {
          const cell = asText(extractors?.[key] ? extractors[key](row) : '');
          if (Array.isArray(f.values) && !f.values.includes(cell)) return false;
          return rangeMatches(cell, f) && conditionMatches(cell, f);
        })
      );
    }

    if (sort?.key && extractors?.[sort.key]) {
      out = [...out].sort((a, b) => {
        const d = compareValues(textOf(a, sort.key), textOf(b, sort.key));
        return sort.dir === 'desc' ? -d : d;
      });
    }

    return out;
  };

  return {
    filters,
    sort,
    sortKeys: () => Object.keys(source.current.extractors),
    setSort,
    openKey,
    setOpenKey,
    setColumn,
    clearColumn,
    clearAll,
    valuesFor,
    apply,
    // Kept so existing callers keep working while pages migrate.
    applyFilters: apply,
    setFilter: (key, value) => setColumn(key, { op: asText(value) ? 'contains' : '', value }),
    hasActiveFilters: Object.keys(filters).length > 0 || Boolean(sort),
  };
}
