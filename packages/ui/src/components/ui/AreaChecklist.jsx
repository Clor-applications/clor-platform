import React from 'react';

/**
 * The setup areas as checkboxes (start-from-setup plan): one line each, a plain
 * label and its note. Used on company setup (copy from the sample) and in
 * Admin center → Company setups (save a setup, start a client).
 *
 * `areas`: [{ key, label, description?, sampleDefaultOff? }]; `ticked`: keys;
 * `onToggle(key)`. `sampleNote` adds the made-up-examples line to sample areas.
 */
export default function AreaChecklist({ areas, ticked, onToggle, legend = 'Setup areas', idPrefix = 'area', sampleNote = false, disabled = false }) {
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">{legend}</legend>
      {areas.map((a) => (
        <label key={a.key} className="flex items-start gap-3" htmlFor={`${idPrefix}-${a.key}`}>
          <input
            id={`${idPrefix}-${a.key}`}
            type="checkbox"
            className="ui-checkbox mt-0.5"
            checked={ticked.includes(a.key)}
            onChange={() => onToggle(a.key)}
            disabled={disabled}
            aria-label={a.label}
            aria-describedby={a.description || (sampleNote && a.sampleDefaultOff) ? `${idPrefix}-${a.key}-note` : undefined}
          />
          <span>
            <span className="block text-sm" style={{ fontWeight: 500, color: 'rgb(var(--fg))' }}>{a.label}</span>
            {a.description || (sampleNote && a.sampleDefaultOff) ? (
              <span id={`${idPrefix}-${a.key}-note`} className="ui-caption block">
                {a.description}
                {sampleNote && a.sampleDefaultOff ? ' Made-up examples from the sample company.' : ''}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
