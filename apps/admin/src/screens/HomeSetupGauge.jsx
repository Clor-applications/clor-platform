import React from 'react';
import { ChevronRight } from '@ui/components/ui/lineIcons';

export default function HomeSetupGauge({ done, total, nextStep, onContinue, assignments, mine, showMine }) {
  const percent = Math.round(done * 100 / total);
  return <section className="wsh-panel wsh-setup-gauge" aria-label="Workspace setup">
    <h2 className="wsg-band-title">Workspace setup</h2>
    <div className="wsh-gauge-face" aria-hidden="true">
      <svg viewBox="0 0 180 100">
        <path d="M10 90a80 80 0 0 1 160 0" pathLength="100" />
        {done > 0 && <path d="M10 90a80 80 0 0 1 160 0" pathLength="100" strokeDasharray={percent + ' 100'} />}
      </svg>
      <strong>{percent}%</strong>
    </div>
    <p>{done} of {total} steps complete</p>
    {assignments?.loading && <p role="status">Checking setup assignments…</p>}
    {assignments?.error && <div role="alert">
      <p>{assignments.error}</p>
      <button type="button" className="ws-link" onClick={assignments.reload}>Reload assignments</button>
    </div>}
    {mine > 0 && <button type="button" className="ws-link" aria-haspopup="dialog" onClick={showMine}>
      My open steps ({mine}) <ChevronRight size={16} aria-hidden="true" />
    </button>}
    {onContinue && <button type="button" className="ws-link" onClick={onContinue}>{nextStep || 'Continue setup'} <ChevronRight size={16} /></button>}
  </section>;
}
