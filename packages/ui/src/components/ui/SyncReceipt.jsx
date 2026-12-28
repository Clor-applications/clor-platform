import React from 'react';
import './sync-receipt.css';

const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' });
const exactClock = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
});
export function SyncTime({ value, precise = false }) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown';
  return <time dateTime={value}>{(precise ? exactClock : clock).format(new Date(value))} IST</time>;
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

function QueueReceipt({ queue }) {
  const { pending, reportedAt, oldestAt, previous, staleCount } = queue;
  const known = Number.isInteger(pending) && pending >= 0 && Number.isFinite(Date.parse(reportedAt));
  const pair = known && Number.isInteger(previous?.pending) && previous.pending >= 0 &&
    Date.parse(previous.reportedAt) < Date.parse(reportedAt);
  const change = pair ? pending - previous.pending : null;
  const precise = pair && Date.parse(reportedAt) - Date.parse(previous.reportedAt) < 1000;
  return <span className="ui-sync-receipt">
    <strong>Punches waiting at the office · {known ? pending : 'Unknown'}</strong>
    {known && pending > 0 && <span>Oldest waiting since · <SyncTime value={oldestAt} /></span>}
    <span>Queue last reported · <SyncTime precise={precise} value={reportedAt} /></span>
    {!known && <><span className="ui-sync-issue">{staleCount != null
      ? 'The last report showed ' + staleCount + ' waiting. It is at least 30 minutes old.'
      : 'No current count is available.'}</span><span>Refresh for a new report. Last contact alone cannot confirm delivery.</span></>}
    {pair && <>
      <span>Previous report · {previous.pending} waiting · <SyncTime precise={precise} value={previous.reportedAt} /></span>
      <strong>{change === 0 ? 'Count unchanged' : Math.abs(change) + (change < 0 ? ' fewer waiting' : ' more waiting')}</strong>
    </>}
    {known && <span>{pending === 0
      ? 'Check one new punch and the full affected period in the register. Review any rejected lines before closing.'
      : !pair ? 'Refresh after the next report to compare counts.'
      : change < 0 ? 'Refresh after the next report. Keep the case open until the office checks the register.'
      : 'Share both report times and counts with Support for an engineering check. Missing punches can affect payroll.'}</span>}
  </span>;
}

// Customer and staff views use the same wording and count definitions. Never render vendor payloads here.
export function SyncReceipt({ reader, queue, delivery }) {
  if (queue) return <QueueReceipt queue={queue} />;
  if (delivery) {
    const { pending, oldestAt } = delivery;
    return <span className="ui-sync-receipt">
      <strong>Awaiting confirmation · {pending ?? 'Unknown'}</strong>
      {pending !== 0 && <span>Oldest waiting since · <SyncTime value={oldestAt} /></span>}
      <span>Last confirmed delivery · <SyncTime value={delivery.succeededAt} /></span>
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

// Display the same limited snapshot in the consent preview and on both sides of a ticket.
export function ReaderReport({ report }) {
  const { name, company, branch, note, contact, fetched, added, batch, previous } = report;
  return <div className="ui-sync-receipt">
    <strong>{company} · {name}</strong>
    <span>Reporting branch · {branch}</span>
    {note && <span>{note}</span>}
    <span>Last contact · <SyncTime value={contact} /></span>
    <span>Last successful read · <SyncTime value={fetched} /></span>
    <span>Last new punch saved · <SyncTime value={added} /></span>
    {batch ? <>
      <strong>{batch.replayed ? 'Resent batch' : 'Latest batch'} · <SyncTime value={batch.at} /></strong>
      <span>{batch.replayed ? 'Queued' : 'Source total'} · {batch.sourceCount ?? 'Unknown'} · {batch.setAside ?? 'Unknown'} set aside</span>
      <span>{batch.received} punch lines · {batch.accepted} new · {batch.duplicates} repeats · {batch.rejected} rejected</span>
    </> : <span>No batch results available</span>}
    {previous && <span>Earlier batch · <SyncTime value={previous.at} /> · {previous.rejected} rejected</span>}
  </div>;
}
