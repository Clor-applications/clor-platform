import React, { useState } from 'react';
import { MobilePageCheckbox, SelectionBar } from '../ui/ReviewTable';
import { RecordPreview } from './RecordPreview';
import './registerReview.css';

// Keep the original row action (edit or open) separate from read-only review.
export default function RegisterReview({ selection, rows, title, describe }) {
  const [preview, setPreview] = useState(null);
  const selected = selection.selectedRows;
  return <>
    <SelectionBar selection={selection} onReview={() => setPreview(selected[0].id)} />
    <MobilePageCheckbox rows={rows} selection={selection} />
    {selected.length > 0 && <RecordPreview title={title} rows={selected} selected={preview}
      onSelect={setPreview} describe={describe} />}
  </>;
}
