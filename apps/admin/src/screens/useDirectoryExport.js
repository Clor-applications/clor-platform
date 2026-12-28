import { useLayoutEffect, useRef, useState } from 'react';
import { errorWords } from '@ui/utils/errorWords';

// Match every filtered row, including additions and changes with the same ID.
// Keep the order the reviewer saw, using only the newly authorised records.
export function reviewedRows(shown, fresh, id, fields) {
  if (fresh.length !== shown.length) return null;
  const remaining = new Map(fresh.map(row => [row[id], row]));
  const result = [];
  for (const row of shown) {
    const current = remaining.get(row[id]);
    if (!row[id] || !current || JSON.stringify(fields(row)) !== JSON.stringify(fields(current))) return null;
    remaining.delete(row[id]);
    result.push(current);
  }
  return result;
}

export function changedList(label, before, after) {
  const summary = before === after
    ? 'Some entries are different.'
    : 'The number of matches went from ' + before.toLocaleString('en-IN') + ' to ' + after.toLocaleString('en-IN') + '.';
  return 'The ' + label + ' changed. ' + summary + ' Check the updated list and export again.';
}

// A different filter, a directory refresh or leaving the company cancels the
// pending file, even if the operator changes back before the check finishes.
export function useDirectoryExport({ orgId, rows, label, read, save, setError }) {
  const request = useRef(null);
  const [exporting, setExporting] = useState(false);
  useLayoutEffect(() => {
    setExporting(false);
    return () => { request.current = null; };
  }, [orgId, rows]);

  const download = async () => {
    if (!orgId || request.current || !rows.length) return;
    const token = {};
    request.current = token;
    setExporting(true);
    setError('');
    try {
      const fresh = await read();
      if (request.current !== token) return;
      const receipt = fresh?.download;
      if (receipt?.orgId !== orgId || !(Date.parse(receipt.expiresAt) > Date.now())) {
        setError('Access changed. Refresh ' + label + ' before exporting.');
        return;
      }
      save(fresh);
    } catch (error) {
      if (request.current === token) setError(errorWords(error, 'export ' + label.toLowerCase()));
    } finally {
      if (request.current === token) {
        request.current = null;
        setExporting(false);
      }
    }
  };
  return [exporting, download];
}
