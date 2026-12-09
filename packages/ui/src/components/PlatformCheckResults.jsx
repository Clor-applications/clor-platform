import React from 'react';
import { CircleCheck, CircleHelp, TriangleAlert } from 'lucide-react';
import './platform-checks.css';

const caption = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const STORES = [
  ['platform', 'Sign-in and Admin Centre'],
  ['people', 'People and Attendance'],
  ['payroll', 'Payroll'],
  ['accounting', 'Books'],
];
const STATE = {
  pass: ['Passed', CircleCheck],
  review: ['Needs attention', TriangleAlert],
  missing: ['Couldn’t check', CircleHelp],
};

function runDate(at) {
  return caption.format(new Date(at));
}

export default function PlatformCheckResults({ run, availabilityHref, jobsHref }) {
  const rows = STORES.map(([id, name]) => {
    const ready = run.stores?.[id];
    return {
      id, name,
      state: ready === true ? 'pass' : ready === false ? 'review' : 'missing',
      detail: ready === true ? 'Database responded.' : ready === false ? 'Database did not pass the readiness check.' : 'Readiness results were unavailable.',
      href: availabilityHref, action: 'Open availability',
    };
  });
  const workers = run.workers;
  const flagged = run.signals?.flagged;
  rows.push({
    id: 'workers', name: 'Background jobs',
    state: !workers?.total ? 'missing' : workers.failing || workers.late ? 'review' : 'pass',
    detail: !workers?.total ? 'No recent job runs were available to assess.' : workers.failing || workers.late
      ? workers.failing + ' failing · ' + workers.late + ' late'
      : workers.total + ' monitored jobs are on time.',
    href: jobsHref, action: 'Open background jobs',
  }, {
    id: 'signals', name: 'Operational signals',
    state: flagged == null ? 'missing' : flagged ? 'review' : 'pass',
    detail: flagged == null ? 'Recent failure counts were unavailable.' : flagged
      ? flagged + (flagged === 1 ? ' signal needs review.' : ' signals need review.')
      : 'No issues reported by the monitored signals.',
    href: jobsHref, action: 'Open failure counts',
  });
  const passed = rows.filter(({ state }) => state === 'pass').length;
  const needsAttention = rows.filter(({ state }) => state === 'review').length;
  const missing = rows.length - passed - needsAttention;
  return <div className="platform-check-results">
    <div className="platform-check-summary">
      <span><time dateTime={run.at}>{runDate(run.at)}</time></span>
      <span>{passed} passed · {needsAttention} need attention · {missing} couldn’t be checked</span>
    </div>
    <ul className="platform-check-list">
      {rows.map(({ id, name, state, detail, href, action }) => {
        const [label, Icon] = STATE[state];
        return <li key={id} data-state={state}>
          <Icon className="platform-check-icon" size={20} aria-hidden="true" />
          <div><strong>{name}</strong><p>{detail}</p>
            {state !== 'pass' ? <a href={href}>{action}</a> : null}
          </div>
          <span className="platform-check-state">{label}</span>
        </li>;
      })}
    </ul>
  </div>;
}
