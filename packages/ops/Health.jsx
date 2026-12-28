import React, { useCallback, useEffect, useState } from 'react';

import { PageHead, Panel, ago } from '../../apps/admin/src/screens/wsKit';
import { Err, Loading, may, day, when, errorWords } from './kit';
import { opsBooksCheck, opsHealth, opsParkedEvents, opsRequestLookup, opsRetryEvent } from './api';

/**
 * Jobs & workers (operator console, Platform; Ops P0): whether the background workers
 * are running, what failed in the last day, and the request-ID lookup — the
 * code a customer reads off an error page, turned into a link to the logs.
 * Read only. Fixing a stopped worker or a deploy stays with engineering.
 */
const OVERALL = {
  ok: ['No current warnings', 'ws-pill--ok', 'The jobs and delivery checks shown here have no current warnings.'],
  unknown: ['No runs recorded', 'ws-pill--warn', 'Job status is unconfirmed. Check again in a few minutes.'],
  attention: ['Needs a look', 'ws-pill--warn', 'Something is late or failing below. Customers may not notice yet.'],
  down: ['Something has stopped', 'ws-pill--danger', 'A background job is failing. Tell engineering with the job name and its error.'],
};
const WORKER_STATE = { ok: ['On time', 'ws-pill--ok'], late: ['Late', 'ws-pill--warn'], failing: ['Failing', 'ws-pill--danger'] };

/* Job names are code ("people.document-reminders"); staff read words. */
export const workerName = (w) =>
  w === 'workspace.activity' ? 'Company activity reports' : String(w)
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\b(hr|sso|scim|upi|gst)\b/gi, (w) => w.toUpperCase());

const gapWords = (m) => (m == null ? 'not enough runs yet' : m < 1 ? 'several times a minute' : m >= 1440 ? `about every ${Math.round(m / 1440)} ${Math.round(m / 1440) === 1 ? 'day' : 'days'}` : m >= 60 ? `about every ${Math.round(m / 60)} ${Math.round(m / 60) === 1 ? 'hour' : 'hours'}` : `about every ${m} min`);

function ReportChecks({ signal, worker }) {
  const count = signal?.count;
  const reported = Number.isInteger(count) && count >= 0;
  const issue = (reported && count > 0) || (worker && worker.state !== 'ok');
  return <section className="ops-section ops-report-checks" aria-labelledby="ops-report-title">
    <h2 className="ops-h2" id="ops-report-title">Scheduled activity reports</h2>
    <p><strong>{!reported ? 'Delay count unavailable.' : count === 0 ? 'No checks are 30 minutes late.'
      : count === 1 ? '1 check is at least 30 minutes late.' : count + ' checks are at least 30 minutes late.'}</strong>
      {' '}{worker ? 'Report job · ' + (WORKER_STATE[worker.state]?.[0] || 'Unknown') + ' · last started ' + when(worker.lastStartedAt) + '.' : 'No recent run is shown for the report job.'}</p>
    {issue ? <p>Clients may be waiting for a link. Tell the engineer on duty the count and check time. Ask the client to open the period in Admin Centre while delivery is checked.</p>
      : !reported || !worker ? <p>We cannot confirm the report job. Choose Check again. If a client is still waiting and the result stays unavailable, ask the engineer on duty to check delivery.</p>
      : <p>This check covers all companies. Ask the client to confirm their own link in Notifications.</p>}
    <details>
      <summary>Help someone find a missing report</summary>
      <ol>
        <li>In Admin Centre, open Security → Audit log → This company. Choose the branch, open Scheduled activity links and select Refresh schedules.</li>
        <li>Check for a pause, muted notifications or changed access. Only the recipient can turn on their notifications. A branch administrator can check access.</li>
        <li>If the recipient chose “Remind me tomorrow”, they can check the return time and open the report now. If two links arrive together, compare the report dates. Their reminder choice is private.</li>
        <li>Check the dates before relying on “Link posted”. Earlier links keep their original filters. If the schedule changed, confirm the next check with the recipient.</li>
        <li>Use Open report for the dates shown. Check that the branch and dates match. Avoid creating another schedule.</li>
        <li>After a delay, check again here and ask the client to confirm the next link arrives in the bell. No email is sent.</li>
      </ol>
    </details>
  </section>;
}

export function Health({ go, role, request = '', fromChecks = false }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const latest = React.useRef(null);
  const load = useCallback(() => {
    const check = Symbol();
    latest.current = check;
    opsHealth().then(r => {
      if (check !== latest.current) return;
      if (!Array.isArray(r?.signals) || !Array.isArray(r.workers) || !r.at) throw new Error();
      setD(r);
    }).catch(e => {
      if (check === latest.current) setError(errorWords(e, 'load the background jobs'));
    });
  }, []);
  useEffect(() => {
    load();
    return () => { latest.current = null; };
  }, [load]);

  const refresh = () => {
    setD(null);
    setError('');
    load();
  };
  const status = d?.overall === 'ok' && !d.workers.length ? 'unknown' : d?.overall;
  const [word, cls, says] = OVERALL[status] || OVERALL.unknown;
  const [search, setSearch] = useState(fromChecks ? 'ops.alerts' : '');
  const scheduler = fromChecks && d?.workers.find(w => w.worker === 'ops.alerts');
  const [failuresOnly, setFailuresOnly] = useState(false);
  const needle = search.trim().toLowerCase();
  const matching = (d?.workers || []).filter(w =>
    (!failuresOnly || w.failedToday > 0) && (workerName(w.worker) + ' ' + w.worker).toLowerCase().includes(needle));
  const troubled = matching.filter(w => w.state !== 'ok');
  const fine = matching.filter(w => w.state === 'ok');
  return (
    <>
      <PageHead
        title="Background jobs"
        description="Work CLOR does in the background: postings, e-invoices, reader punches, messages and renewals. If a job has stopped, tell engineering."
        counts={d ? <>Checked {when(d.at)}</> : null}
        actions={
          <button type="button" className="ws-btn ws-btn--quiet" onClick={refresh}>
            Check again
          </button>
        }
      />
      {fromChecks && <section className="ws-notice grid gap-2" aria-label="Staff alert schedule">
        <strong>Staff alert schedule</strong>
        {d && <p>{scheduler?.state === 'ok'
          ? 'The alert job is on time. A rule can still fail. Check for a new successful scheduled result on the rule itself.'
          : scheduler ? 'The alert job is late or failing. Give the engineer on duty the job name and the last check time.'
            : 'No recent Ops alerts job was found. Ask the engineer on duty to check the schedule.'}</p>}
        <p>Check the original work with the responsible team. A manual retry only checks once.</p>
        <button type="button" className="ws-btn ws-btn--quiet justify-self-start" onClick={() => go('alerts', { section: 'automations' })}>Return to staff checks</button>
      </section>}
      <Err onRetry={refresh}>{error}</Err>
      {!d ? (
        error ? null : <Loading />
      ) : (
        <>
          <p className="ws-notice" role="status">
            <span className={`ws-pill ${cls}`}>{word}</span> {says}
          </p>
          <ReportChecks signal={d.signals.find(s => s.key === 'activity-delayed')} worker={d.workers.find(w => w.worker === 'workspace.activity')} />
          <section className="ops-section" aria-labelledby="ops-queues">
            <h2 id="ops-queues" className="ops-h2">Background jobs</h2>
            {d.workers.length ? (
              <>
                <div className="ops-job-filter" role="search">
                  <input className="ui-input" type="search" value={search} onChange={e => setSearch(e.target.value)} aria-label="Find a background job" placeholder="Find a background job" />
                  <label><input type="checkbox" checked={failuresOnly} onChange={e => setFailuresOnly(e.target.checked)} /> Failed in the last 24 hours</label>
                  <span role="status">{matching.length} of {d.workers.length} jobs</span>
                </div>
                {!matching.length ? <p className="ws-card-blurb">No matching jobs.</p> :
                  needle || failuresOnly ? <WorkerList workers={[...troubled, ...fine]} /> :
                  troubled.length ? <WorkerList workers={troubled} /> : <p className="ws-card-blurb">No current warnings for the jobs listed here.</p>}
                {fine.length && !needle && !failuresOnly ? (
                  <details className="ops-more">
                    <summary>{troubled.length ? `Show the ${fine.length} on time` : `Show all ${fine.length}`}</summary>
                    <WorkerList workers={fine} />
                  </details>
                ) : null}
              </>
            ) : (
              <p className="ws-card-blurb">No job history is available for the past week. If it stays empty, tell the engineer on duty.</p>
            )}
          </section>
          <section className="ops-section" aria-labelledby="ops-signals">
            <h2 id="ops-signals" className="ops-h2">Delivery and connection issues</h2>
            <div className="ws-table-wrap">
              <table className="ws-table ops-stack ops-queue-table">
                <caption className="sr-only">Current issues and failures in the last day</caption>
                <thead>
                  <tr>
                    <th>What</th>
                    <th className="num">Count</th>
                    <th><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {d.signals.filter(s => s.key !== 'activity-delayed').map((s) => (
                    <tr key={s.key}>
                      <td data-label="Issue" style={{ whiteSpace: 'normal' }}>{s.label}</td>
                      <td data-label="Count" className={`num ops-count${s.count ? ' ops-count--bad' : ''}`}>{s.count}</td>
                      <td data-label="Open" className="num">
                        {s.screen === 'connections' && s.count ? (
                          <button type="button" className="ops-link" onClick={() => ['readers-offline', 'webhooks-failed'].includes(s.key) ? go('connections', { view: s.key }) : go('connections')}>
                            See which customers
                          </button>
                        ) : s.screen && s.count ? (
                          <button type="button" className="ops-link" onClick={() => go('emailLog', { status: s.key === 'emails-stuck' ? 'queued-stuck' : 'failed-day' })}>
                            {s.key === 'emails-stuck' ? 'See waiting emails' : 'See failed emails'}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {d.signals.some((s) => s.key === 'events-parked' && s.count) ? <ParkedEvents role={role} onChange={refresh} /> : null}
        </>
      )}
      <BooksCheck openAccount={(id) => go('customers', {}, id)} />
      <RequestLookup initial={request} />
    </>
  );
}

/** Platform events whose handlers failed every retry (server: services/events/bus.ts). Retry puts one back in the queue. */
export function ParkedEvents({ role, onChange }) {
  const canRetry = may(role, 'SUPPORT');
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(() => {
    opsParkedEvents().then((r) => (setEvents(r.events), setError(''))).catch((e) => setError(errorWords(e, 'load the parked events')));
  }, []);
  useEffect(load, [load]);
  const retry = (id) => {
    if (!canRetry || busy) return;
    setError('');
    setBusy(id);
    opsRetryEvent(id)
      .then(() => (setEvents((list) => (list || []).filter((e) => e.id !== id)), onChange?.()))
      .catch((e) => setError(errorWords(e, 'retry the event')))
      .finally(() => setBusy(''));
  };
  return (
    <section className="ops-section" aria-labelledby="ops-parked">
      <h2 id="ops-parked" className="ops-h2">Parked events</h2>
      <p className="ws-card-blurb">Events an app sent that a plugin could not handle after every retry. Fix the cause with engineering, then retry.</p>
      <Err onRetry={load}>{error}</Err>
      {!events ? (
        error ? null : <Loading />
      ) : events.length ? (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-queue-table">
            <caption className="sr-only">Parked events</caption>
            <thead>
              <tr>
                <th>Event</th>
                <th>Error</th>
                <th>Parked</th>
                {canRetry && <th><span className="sr-only">Retry</span></th>}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td data-label="Event"><code>{e.name}</code></td>
                  <td data-label="Error" style={{ whiteSpace: 'normal' }}>{e.lastError || 'No error recorded'}</td>
                  <td data-label="Parked">{when(e.parkedAt)}</td>
                  {canRetry && <td className="ops-stack-actions num">
                    <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)} onClick={() => retry(e.id)}>
                      {busy === e.id ? 'Retrying' : 'Retry'}
                    </button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ws-card-blurb">No event is parked.</p>
      )}
    </section>
  );
}

function WorkerList({ workers }) {
  return (
    <div className="ws-table-wrap">
      <table className="ws-table ops-stack ops-queue-table">
        <caption className="sr-only">Background jobs</caption>
        <thead>
          <tr>
            <th>Job</th>
            <th>State</th>
            <th className="num">Failed, last 24 hours</th>
          </tr>
        </thead>
        <tbody>
          {workers.map((w) => {
            const [ww, wc] = WORKER_STATE[w.state];
            return (
              <tr key={w.worker}>
                <td data-label="Job" style={{ whiteSpace: 'normal' }}>
                  <span className="ops-strong">{workerName(w.worker)}</span>
                  <div className="ws-item-sub">
                    Last ran {ago(w.lastStartedAt)}, {gapWords(w.usualGapMinutes)}
                    {w.failedToday ? ` · failed ${w.failedToday} ${w.failedToday === 1 ? 'time' : 'times'} today` : ''}
                    {w.state === 'failing' && w.lastError ? ` · ${w.lastError}` : ''}
                  </div>
                </td>
                <td data-label="State">
                  <span className={`ws-pill ${wc}`}>{ww}</span>
                </td>
                <td data-label="Failed in 24h" className={`num${w.failedToday ? ' ops-count--bad' : ''}`}>{w.failedToday}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const DOC_KIND = { BILL: ['bill', 'bills'], EXPENSE: ['expense', 'expenses'], CREDIT_NOTE: ['credit note', 'credit notes'], DEBIT_NOTE: ['debit note', 'debit notes'], INVOICE: ['invoice', 'invoices'] };
export const kindsText = (kinds = {}) =>
  Object.entries(kinds)
    .filter(([, n]) => n)
    .map(([k, n]) => `${n} ${(DOC_KIND[k] || [k.toLowerCase(), k.toLowerCase()])[n === 1 ? 0 : 1]}`)
    .join(', ');

/**
 * Books to check: companies where a bill, expense, note or invoice stands in
 * the ledger more than once. A fault fixed on 17 Nov 2026 put a document's
 * first amount back when it was changed a second time. The list says which
 * company and how many documents, never which document or how much: what to
 * post to put the books right is for the customer's accountant and engineering.
 */
export function BooksCheck({ openAccount }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    opsBooksCheck().then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'run the Books check')));
  }, []);
  useEffect(load, [load]);
  return (
    <section className="ops-section" aria-labelledby="ops-books-check">
      <h2 id="ops-books-check" className="ops-h2">Books to check</h2>
      <p className="ws-card-blurb">
        Until 17 Nov 2026, changing a bill, expense, credit note, debit note or invoice a second time could put its first amount back in the ledger. New changes are safe. These companies still carry such amounts; tell engineering before the customer closes a period or files a return.
      </p>
      <Err onRetry={load}>{error}</Err>
      {!d ? (
        error ? null : <Loading />
      ) : d.companies.length ? (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <caption className="sr-only">Companies with documents posted more than once</caption>
            <thead>
              <tr>
                <th>Company</th>
                <th>Documents</th>
                <th>Posted between</th>
                <th><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {d.companies.map((c) => (
                <tr key={c.orgId}>
                  <td style={{ whiteSpace: 'normal' }}>
                    <span className="ops-strong">{c.company}</span>
                    {c.customer && c.customer !== c.company ? <div className="ws-item-sub">{c.customer}</div> : null}
                  </td>
                  <td style={{ whiteSpace: 'normal' }}>{kindsText(c.kinds)}</td>
                  <td>{c.from === c.to ? day(c.from) : `${day(c.from)} to ${day(c.to)}`}</td>
                  <td className="num">
                    <button type="button" className="ops-link" onClick={() => openAccount(c.accountId)}>
                      Open customer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ws-notice" role="status">
          <span className="ws-pill ws-pill--ok">None found</span> No company has a document posted more than once. Checked {when(d.at)}.
        </p>
      )}
    </section>
  );
}

/** A customer reads out the code under an error; this opens what the server logged for it. */
export function RequestLookup({ initial = '' }) {
  const [id, setId] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await opsRequestLookup(id.trim());
      window.open(r.logsUrl, '_blank', 'noopener');
    } catch (err) {
      setError(errorWords(err, 'open the logs'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Look up a request ID">
      <form className="grid gap-3" onSubmit={open}>
        <p className="ws-card-blurb">Every error a customer sees shows a request ID. Paste it here to open what the server recorded for it. The logs open in the AWS console; sign in there with the CLOR AWS account.</p>
        <div className="flex flex-wrap gap-2">
          <input className="ui-input ui-mono" style={{ flex: '1 1 18rem' }} aria-label="Request ID" placeholder="e.g. 6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b" value={id} onChange={(e) => { setId(e.target.value); setError(''); }} />
          <button type="submit" className="ws-btn ws-btn--quiet" disabled={busy || id.trim().length < 8}>Open the logs</button>
        </div>
        <Err>{error}</Err>
      </form>
    </Panel>
  );
}
