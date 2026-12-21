import React from 'react';
import './sync-receipt.css';

const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
export function SyncTime({ value }) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown';
  return <time dateTime={value}>{clock.format(new Date(value))} IST</time>;
}

function Rejection({ batch }) {
  if (!batch?.rejected) return null;
  const invalid = batch.invalidTimes;
  const conflicts = batch.conflictingIds || 0;
  const unreadable = batch.rejected - invalid - conflicts;
  return <span className="ui-sync-issue">
    {invalid == null ? 'Check the original records' : [
      invalid > 0 && `${invalid} with an invalid date or time`,
      conflicts > 0 && `${conflicts} with a reused reader reference`,
      unreadable > 0 && `${unreadable} unreadable`,
    ].filter(Boolean).join(', ')}
  </span>;
}

// Customer and staff views use the same wording and count definitions. Never render vendor payloads here.
export function SyncReceipt({ reader, queue, delivery }) {
  if (queue || delivery) {
    const { pending, oldestAt } = queue || delivery;
    return <span className="ui-sync-receipt">
      <strong>{queue ? 'Punches waiting at the office' : 'Awaiting confirmation'} · {pending ?? 'Unknown'}</strong>
      {pending !== 0 && <span>Oldest waiting since · <SyncTime value={oldestAt} /></span>}
      {queue && <span>Queue last reported · <SyncTime value={queue.reportedAt} /></span>}
      {delivery && <span>Last confirmed delivery · <SyncTime value={delivery.succeededAt} /></span>}
    </span>;
  }
  if (!reader) return null;
  const { batch, previousRejection } = reader;
  const mismatch = batch && batch.sourceCount != null && batch.setAside != null && batch.sourceCount !== batch.received + batch.setAside;
  return <span className="ui-sync-receipt">
    <strong>Reader to CLOR</strong>
    {(reader.attemptedAt || reader.fetchedAt) && <>
      <span>Last read attempt · <SyncTime value={reader.attemptedAt} /></span>
      <span>Last successful read · <SyncTime value={reader.fetchedAt} /></span>
    </>}
    <span>Last new punch saved · <SyncTime value={reader.lastAddedAt} /></span>
    {batch ? <>
      <strong>{batch.replayed ? 'Resent batch' : 'Latest batch'} · <SyncTime value={batch.at} /></strong>
      <span>{batch.replayed ? 'Queued' : 'Source total'} · {batch.sourceCount ?? 'Unknown'} · {batch.setAside ?? 'Unknown'} set aside</span>
      <span>{batch.received} punch {batch.received === 1 ? 'line' : 'lines'} · {batch.accepted} new · {batch.duplicates} {batch.duplicates === 1 ? 'repeat' : 'repeats'} · {batch.rejected} rejected</span>
      <Rejection batch={batch} />
      {mismatch && <span className="ui-sync-issue">Totals differ. Compare the original list before closing this issue.</span>}
    </> : <span>No batch results available</span>}
    {previousRejection && <>
      <span>Earlier batch · <SyncTime value={previousRejection.at} /> · {previousRejection.rejected} rejected</span>
      <Rejection batch={previousRejection} />
    </>}
  </span>;
}
