import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@ui/components/ui/Primitives';
import Modal from '@ui/components/ui/Modal';
import { downloadCsv } from '@ui/utils/csv';

// These columns contain text and counts, never signed amounts. Preserve +91
// numbers as text and catch formulas after leading spaces or control characters.
function asText(value) {
  return typeof value === 'string' && /^[\s\p{Cc}]*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
}

const cell = (row, read) => typeof read === 'function' ? read(row) : row[read];

export function FilteredExport({ data, visible, subject, description, fileName, columns, load, refresh, allowPage = false, scopeNote, selectedOnly = false }) {
  // Keep confirmation, progress and errors attached to the reviewed result.
  const [request, setRequest] = useState(null);
  const current = useRef(null);
  useLayoutEffect(() => {
    current.current = { data };
    return () => { current.current = null; };
  }, [data]);

  if (!data?.total || !visible.length) return null;
  const overLimit = data.total > 5000;
  if (overLimit && !allowPage) return <span role="status">Narrow the filters to export up to 5,000 rows.</span>;
  const choose = allowPage && !selectedOnly && data.total > visible.length;
  const { review, busy, error, scope, stale } = request?.data === data ? request : {};
  const pageOnly = scope === 'page';
  const partial = pageOnly || selectedOnly;

  async function download() {
    const source = current.current;
    if (!review || source?.data !== data || source.busy || (overLimit && !partial)) return;
    source.busy = true;
    setRequest({ data, busy: true });
    try {
      const { rows } = await (allowPage ? load(scope) : load());
      if (current.current !== source) return;
      const offset = partial ? 0 : data.page * data.pageSize;
      const expected = partial ? visible.length : data.total;
      if (!Array.isArray(rows) || rows.length !== expected || rows.some(row => !row.id)
        || new Set(rows.map(row => row.id)).size !== expected
        || visible.some((shown, index) => {
          const row = rows[offset + index];
          return !row || shown.id !== row.id || shown.updatedAt !== row.updatedAt ||
            (allowPage && columns.some(([, read]) => cell(row, read) !== cell(shown, read)));
        })) {
        setRequest({ data, error: 'The download no longer matches this list. Refresh and check it again.' });
        return;
      }
      downloadCsv({ fileName: selectedOnly ? fileName + '-selected' : pageOnly ? fileName + '-page-' + (data.page + 1) : fileName, rows,
        columns: columns.map(([label, read]) => ({ label, value: row => asText(cell(row, read)) })) });
      setRequest(null);
    } catch (e) {
      if (current.current === source) setRequest({ data, stale: e?.status === 409, error: e?.status === 409 ? 'The list changed. Refresh and check it again.'
        : e?.status === 403 ? 'Access declined. Check your sign-in and permissions with your team lead.'
        : 'Couldn’t prepare the file. Check your connection and try again.' });
    } finally {
      source.busy = false;
    }
  }
  return (
    <div className="ops-filtered-export">
      <Button plain className="ws-btn ws-btn--quiet" loading={busy} disabled={stale} onClick={() => setRequest({ data, review: true, scope: selectedOnly ? 'selected' : choose ? 'page' : 'all' })}>Export CSV</Button>
      {review && <Modal title={'Export ' + (choose ? '' : (selectedOnly ? visible.length : data.total).toLocaleString('en-IN') + ' ') + subject + '?'}
        maxWidthClass="max-w-md" onClose={() => setRequest(null)} showCloseIcon={false}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <button data-autofocus type="button" className="ui-btn ui-btn-secondary" onClick={() => setRequest(null)}>Cancel</button>
          <button type="button" className="ui-btn ui-btn-primary" onClick={download}>Download CSV</button>
        </div>}>
        <p className="break-words">{!choose && !selectedOnly && 'The file covers every page that matches your filters. '}{description}</p>
        {choose && <fieldset className="mt-3">
          <legend>Which rows should the file include?</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="exportScope" checked={pageOnly} onChange={() => setRequest({ ...request, scope: 'page' })} />
            This page only ({visible.length})
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="exportScope" checked={!pageOnly} disabled={overLimit} onChange={() => setRequest({ ...request, scope: 'all' })} />
            All matching rows ({data.total.toLocaleString('en-IN')})
          </label>
          {overLimit && <p>Narrow the filters to export up to 5,000 rows at once.</p>}
        </fieldset>}
        {scopeNote && <div role="status" className="mt-3">{scopeNote(scope)}</div>}
        <p className="mt-3"><strong>Columns in the file</strong></p>
        <p className="ui-muted">{columns.map(([label]) => label).join(', ')}</p>
        <p className="mt-3">Keep this file private. CLOR records who requested it.</p>
      </Modal>}
      {error && <div role="alert">{error} <button type="button" className="ws-link" onClick={refresh}>Refresh results</button></div>}
    </div>
  );
}
