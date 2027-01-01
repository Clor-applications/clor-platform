import React, { useState } from 'react';
import { MapPin } from '@ui/components/ui/lineIcons';
import Modal from '@ui/components/ui/Modal';

// Keep employee positions inside the authorised screen, including on explicit inspection.
export default function PunchLocation({ row, label }) {
  const [open, setOpen] = useState(false);
  if (row.latitude == null || row.longitude == null) return null;
  const accuracy = row.accuracyM ?? row.accuracy;
  return (
    <>
      <button type="button" className={label ? 'ui-link inline-flex items-center gap-1' : 'ui-icon-btn'}
        aria-label={`View punch location for ${row.name || row.employeeName || row.pin || 'employee'}`}
        title="View punch location" onClick={() => setOpen(true)}>
        <MapPin size={14} aria-hidden="true" />{label}
      </button>
      {open ? (
        <Modal title="Punch location" onClose={() => setOpen(false)} maxWidthClass="max-w-md">
          <p>{row.name || row.employeeName || row.pin} · {row.time || row.localTime}</p>
          <p>{row.address || row.site || row.siteName || row.nearest?.name && `Nearest site · ${row.nearest.name}`}</p>
          <dl className="grid grid-cols-2 gap-2 tabular-nums mt-3">
            <dt>Latitude</dt><dd>{row.latitude}</dd>
            <dt>Longitude</dt><dd>{row.longitude}</dd>
            {accuracy != null ? <><dt>Accuracy</dt><dd>±{Math.round(accuracy)} m</dd></> : null}
          </dl>
        </Modal>
      ) : null}
    </>
  );
}
