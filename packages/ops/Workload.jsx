import React, { useLayoutEffect, useRef } from 'react';

const teams = { sales: 'Sales', billing: 'Billing', support: 'Support', other: 'Other staff', unowned: 'No owner' };
const samples = { measured: 'Measured', awaiting: 'Awaiting an owner', missing: 'Incomplete history' };
const stamp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

function duration(seconds) {
  if (seconds == null) return 'No measured requests';
  if (seconds === 0) return 'At creation';
  if (seconds < 60) return 'Under a minute';
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return [hours >= 24 && Math.floor(hours / 24) + ' d', hours % 24 && (hours % 24) + ' h',
    minutes % 60 && (minutes % 60) + ' min'].filter(Boolean).join(' ');
}

export function ReportLabel({ group }) {
  return samples[group] || (teams[group] && teams[group] + ' · Overdue');
}

export function Ownership({ row }) {
  if (!row.team) return null;
  return <span className="ws-item-sub">{row.measurement === 'measured'
    ? 'First owner · ' + duration(row.assignmentSeconds) : samples[row.measurement] || teams[row.team]}</span>;
}

export function Workload({ data, group, choose }) {
  const report = data?.workload;
  const pendingFocus = useRef(false);
  const section = useRef(null);
  const scope = useRef(null);
  function select(next) {
    pendingFocus.current = true;
    choose(next);
  }
  // Restore keyboard focus as the result appears. A later effect can leave
  // focus on the document for a frame or interrupt the operator's next action.
  useLayoutEffect(() => {
    if (!data || !pendingFocus.current) return;
    pendingFocus.current = false;
    if (document.activeElement === document.body) (scope.current || section.current)?.focus();
  }, [data]);
  const overdue = Object.entries(report?.overdue || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const button = (key, count, name) => <button key={key} type="button" aria-pressed={group === key}
    onClick={() => select(group === key ? 'summary' : key)}>{name} <span>{count}</span></button>;
  return <section ref={section} tabIndex={-1} className="ops-workload" aria-label="Workload report">
    {data && !report && <p role="status">This report is unavailable. Close it to see your usual work list.</p>}
    {report && <>
      <p>All visible work matching the search and type · {stamp.format(new Date(report.asOf))} IST</p>
      <div className="ops-workload-grid">
        <div>
          <h2>Overdue by team</h2>
          <p>Open a team to see each overdue action.</p>
          {overdue.length ? <div className="ops-work-filters" role="group" aria-label="Overdue by team">
            {overdue.map(([key, n]) => button(key, n, teams[key]))}
          </div> : <strong>No overdue actions</strong>}
        </div>
        <div>
          <h2>Median time to first owner</h2>
          <strong>{duration(report.medianSeconds)}</strong>
          <div className="ops-work-filters" role="group" aria-label="First owner history">
            {Object.entries(samples).map(([key, name]) => report[key] > 0 && button(key, report[key], name))}
          </div>
        </div>
      </div>
      <details><summary>How to read these figures</summary>
        <p>Overdue work follows the current owner’s staff role. Billing handles invoices and approvals. Other staff includes Ops owners. No owner includes work that needs a handover because the previous owner lost access. Agree who will take it first. Work without a due time cannot be overdue.</p>
        <p>Half the measured open tickets and demo leads received an owner within the time shown. We count from creation to the first recorded assignment or public staff reply. Private notes do not count. A demo and its callback are separate actions for the team and one request for this calculation.</p>
        <p>Requests still awaiting an owner and records with incomplete history are left out of the median. Open a group to review those records before comparing times.</p>
      </details>
    </>}
    {group !== 'summary' && <div className="ops-workload-scope">
      <strong role="status" ref={scope} tabIndex={-1}><ReportLabel group={group} />{data && ' (' + data.total + ')'}</strong>
      <button type="button" className="ws-btn ws-btn--small ws-btn--quiet" onClick={() => select('summary')}>Clear group</button>
    </div>}
  </section>;
}
