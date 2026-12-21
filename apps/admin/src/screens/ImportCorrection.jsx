import React, { useEffect, useRef, useState } from 'react';

export default function ImportCorrection({ fields, row, busy, onReview, onCancel }) {
  const [values, setValues] = useState(row.values);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <form className="ws-import" aria-labelledby="ws-correct-title" onSubmit={event => {
    event.preventDefault();
    onReview(Object.fromEntries(fields.map(({ key }) => [key, values[key].trim()])));
  }}>
    <h3 id="ws-correct-title" ref={heading} tabIndex={-1}>Correct row {row.number}</h3>
    <p>{row.reason}</p>
    <div className="ws-import-fields">
      {fields.map(({ key, label, optional }) => <label key={key}>{label}{optional ? ' (optional)' : ''}
        <input className="ui-input" disabled={busy} autoComplete="off" type="text"
          value={values[key]} onChange={event => setValues({ ...values, [key]: event.target.value })} />
      </label>)}
    </div>
    <p>Check the changes before saving. Your original file stays unchanged.</p>
    <div className="ws-import-actions">
      <button className="ws-btn ws-btn--primary" disabled={busy} type="submit">Check correction</button>
      <button className="ws-btn ws-btn--quiet" disabled={busy} type="button" onClick={onCancel}>Discard edit</button>
    </div>
  </form>;
}
