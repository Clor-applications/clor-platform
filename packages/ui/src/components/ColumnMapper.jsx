import { useEffect, useState } from 'react';

import PopupSelect from './pickers/PopupSelect';

/** A saved mapping is kept by column name, so it applies to a later file whose columns sit in another order. */
export const toSavedMapping = (headers = [], value = []) => Object.fromEntries(headers.map((h, i) => [h, value[i] || '']).filter(([h, k]) => h && k));

export const applySavedMapping = (headers = [], saved = {}) => {
  const seen = new Set();
  return headers.map((h) => { const k = saved[h] || ''; if (!k || seen.has(k)) return ''; seen.add(k); return k; });
};

/**
 * One screen to match a file's columns to CLOR fields: column, first rows, field.
 * `value` holds one field key per column ('' ignores it). `guess(headers)` seeds an
 * empty mapping. Saved mappings show only when `savedMappings` or `onSaveMapping` is given.
 */
export default function ColumnMapper({ headers = [], rows = [], fields = [], value = [], onChange, guess, savedMappings, onSaveMapping }) {
  const [name, setName] = useState('');
  useEffect(() => {
    if (guess && value.length !== headers.length) onChange(guess(headers));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headers]);
  const options = [{ value: '', label: 'Ignore this column' }, ...fields];
  const save = () => { const n = name.trim(); if (!n) return; onSaveMapping(n, toSavedMapping(headers, value)); setName(''); };
  return (
    <div className="space-y-3">
      {savedMappings || onSaveMapping ? (
        <div className="flex flex-wrap items-end gap-3">
          {savedMappings ? (
            <div className="min-w-[16rem]">
              <PopupSelect showValueSubtext={false} label="Use a saved mapping" value=""
                onChange={(id) => { const m = savedMappings.find((s) => s.id === id); if (m) onChange(applySavedMapping(headers, m.mapping)); }}
                options={savedMappings.map((s) => ({ value: s.id, label: s.name }))} />
            </div>
          ) : null}
          {onSaveMapping ? (
            <>
              <label className="ui-field min-w-[16rem]">
                <span className="ui-label">Save this mapping as</span>
                <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <button type="button" className="ui-btn ui-btn-secondary" disabled={!name.trim()} onClick={save}>Save mapping</button>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="ui-table-scroll">
        <table className="ui-table w-full">
          <thead><tr><th scope="col">Column in the file</th><th scope="col">First rows</th><th scope="col">Goes to</th></tr></thead>
          <tbody className="ui-rows">
            {headers.map((h, i) => (
              <tr key={`${h}-${i}`}>
                <td>{h || `Column ${i + 1}`}</td>
                <td className="ui-caption">{rows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(' · ') || '—'}</td>
                <td>
                  <PopupSelect showValueSubtext={false} ariaLabel={`Field for ${h || `column ${i + 1}`}`} value={value[i] || ''} alwaysSearch
                    onChange={(v) => { const m = headers.map((_, j) => value[j] || ''); m[i] = v || ''; onChange(m); }}
                    options={options} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
