import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@ui/components/ui/Primitives';
import Modal from '@ui/components/ui/Modal';
import { downloadCsv } from '@ui/utils/csv';

// These columns contain text and counts, never signed amounts. Preserve +91
// numbers as text and catch formulas after leading spaces or control characters.
function asText(value) {
  return typeof value === 'string' && /^[\s\p{Cc}]*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
}

export function FilteredExport({ data, visible, subject, description, fileName, columns, load, refresh }) {
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(null);
  useLayoutEffect(() => {
    current.current = data;
    return () => { current.current = null; };
  }, [data]);

  if (!data?.total || !visible.length) return null;
  if (data.total > 5000) return <span role="status">Narrow the filters to export up to 5,000 rows.</span>;

  async function download() {
    if (busy) return;
    setReview(false);
    setBusy(true);
    setError('');
    try {
      const { rows } = await load();
      if (current.current !== data) return;
      const offset = data.page * data.pageSize;
      if (!Array.isArray(rows) || rows.length !== data.total || rows.some(row => !row.id)
        || new Set(rows.map(row => row.id)).size !== data.total
        || visible.some(({ id, updatedAt }, index) => {
          const row = rows[offset + index];
          return !row || id !== row.id || updatedAt !== row.updatedAt;
        })) {
        setError('The download no longer matches this list. Refresh and check it again.');
        return;
      }
      downloadCsv({ fileName, rows, columns: columns.map(([label, read]) => ({
        label, value: row => asText(typeof read === 'function' ? read(row) : row[read]),
      })) });
    } catch (e) {
      if (current.current === data) setError(e.status === 409 ? 'The list changed. Refresh and check it again.'
        : e.status === 403 ? 'Access declined. Check your sign-in and permissions with your team lead.'
        : 'Couldn’t prepare the file. Check your connection and try again.');
    } finally {
      if (current.current === data) setBusy(false);
    }
  }
  return (
    <div className="ops-filtered-export">
      <Button plain className="ws-btn ws-btn--quiet" loading={busy} onClick={() => setReview(true)}>Export CSV</Button>
      {review && <Modal title={'Export ' + data.total.toLocaleString('en-IN') + ' ' + subject + '?'}
        maxWidthClass="max-w-md" onClose={() => setReview(false)} showCloseIcon={false}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <button data-autofocus type="button" className="ui-btn ui-btn-secondary" onClick={() => setReview(false)}>Cancel</button>
          <button type="button" className="ui-btn ui-btn-primary" onClick={download}>Download CSV</button>
        </div>}>
        <p>The file covers every page that matches your filters. {description}</p>
        <p className="mt-3"><strong>Columns in the file</strong></p>
        <p className="ui-muted">{columns.map(([label]) => label).join(', ')}</p>
        <p className="mt-3">Keep this file private. CLOR records who requested it.</p>
      </Modal>}
      {error && <div role="alert">{error} <button type="button" className="ws-link" onClick={refresh}>Refresh results</button></div>}
    </div>
  );
}
