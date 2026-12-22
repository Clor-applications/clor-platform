import React, { useEffect, useState } from 'react';

import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { useQueueView } from './useQueue';
import { PageHead, ago } from '../../apps/admin/src/screens/wsKit';
import { Err, Loading, Pager, Tabs, when, errorWords, may, countLine, countsChanged } from './kit';
import StaffChecks from './StaffChecks';
import { opsAcknowledgeAlert, opsAlerts, opsSaveAlertRules } from './api';

/**
 * Alerts (operator console, Ops plan P1). The alerts job looks every ten
 * minutes and raises one alert per problem; it closes the alert itself when
 * the problem clears. Acknowledging says "I am on it" and stops it counting
 * as new. Each alert is for one team; owners see and act on all of them.
 */
const TEAM = { SUPPORT: 'Support', BILLING: 'Finance', SALES: 'Sales' };
const KIND = { lead: 'First contact', sync: 'Attendance sync', worker: 'Background job', email: 'Email', webhook: 'Webhooks', readers: 'Readers', closure: 'Company deletion', invoice: 'Invoice', ticket: 'Ticket', trial: 'Trial', errors: 'Errors' };

const RULE_FIELDS = [
  ['emailsFailingPerHour', 'Failed emails in one hour', 1, 100],
  ['webhooksFailingPerDay', 'Failed webhooks in one day', 1, 1000],
  ['urgentTicketMinutes', 'Minutes before an urgent ticket alert', 5, 240],
  ['ticketWaitHours', 'Hours before a waiting ticket alert', 1, 168],
  ['trialEndingDays', 'Days before a trial ends', 1, 30],
  ['lateJobsMeansStopped', 'Late jobs that indicate a stopped runner', 2, 20],
  ['apiErrorsPerQuarterHour', 'Failed API requests in 15 minutes', 1, 100],
];

function AlertRules({ rules, onSaved }) {
  const [edits, setEdits] = useState({});
  const draft = { ...rules, ...edits };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const dirty = RULE_FIELDS.some(([key]) => String(draft[key]) !== String(rules[key]));
  useUnsavedChanges(dirty);
  const valid = ([key, , min, max]) => /^\d+$/.test(draft[key]) && Number(draft[key]) >= min && Number(draft[key]) <= max;
  const ready = !busy && dirty && RULE_FIELDS.every(valid);
  async function save(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const changes = Object.fromEntries(RULE_FIELDS.map(([key]) => [key, Number(draft[key])]));
      await opsSaveAlertRules(changes);
      setFeedback('Saved. The new thresholds apply on the next alert check.');
      setEdits({});
      onSaved(changes);
    } catch (failure) {
      setError(errorWords(failure, 'save the alert rules'));
    } finally {
      setBusy(false);
    }
  }
  return <details className="ops-more">
    <summary>Configure alert thresholds</summary>
    <form className="ops-rule-form" onSubmit={save}>
      <div className="ops-rule-grid">
        {RULE_FIELDS.map(field => {
          const [key, label, min, max] = field;
          const invalid = !valid(field);
          return <div key={key}>
            <label htmlFor={key}>{label}</label>
            <input id={key} className="ui-input" type="text" inputMode="numeric" disabled={busy}
              aria-invalid={invalid} aria-describedby={key + '-range'} value={draft[key] ?? ''}
              onChange={event => { setFeedback(''); setError(''); setEdits({ ...edits, [key]: event.target.value }); }} />
            <span id={key + '-range'} role={invalid ? 'alert' : undefined} className="ws-card-blurb">
              {invalid ? 'Enter a whole number from ' : ''}{min} to {max}
            </span>
          </div>;
        })}
      </div>
      <Err>{error}</Err>
      {feedback ? <p role="status">{feedback}</p> : null}
      <div><button type="submit" className="ws-btn ws-btn--primary" disabled={!ready}>Save alert thresholds</button>
        {dirty && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => { setEdits({}); setError(''); }}>Discard changes</button>}
      </div>
    </form>
  </details>;
}

export function Alerts({ go, me, views, showChecks }) {
  const [view, setView] = useQueueView(views, 'alerts', 'all', { tab: 'open', page: 0, q: '' });
  const { tab, q, page } = view;
  const [answer, setAnswer] = useState(null);
  const [automations, setAutomations] = useState([]);
  const [rules, setRules] = useState(null);
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const load = () => setView(v => ({ ...v }));
  const d = answer?.view === view ? answer.data : null;
  const error = answer?.view === view ? answer.error : '';
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      opsAlerts({ view: tab, q: q.trim(), page })
        .then(data => {
          if (!live) return;
          setAnswer({ view, data });
          setRules(data.rules);
          setAutomations(data.automations || []);
        })
        .catch(e => { if (live) setAnswer({ view, error: errorWords(e, 'load the alerts') }); });
    }, q.trim() ? 200 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [view, q, page, tab]);

  const ack = async (a) => {
    if (busy) return;
    setBusy(a.id);
    setActionError('');
    try {
      await opsAcknowledgeAlert(a.id);
      countsChanged();
      load();
    } catch (e) {
      setActionError(errorWords(e, 'mark the alert'));
      if (e?.status === 409) load();
    } finally {
      setBusy('');
    }
  };
  const open = (link) => link && go(link.page, link.params || {}, link.id || '', link.tab || '');
  const rows = d ? (tab === 'closed' ? d.closed : tab === 'mine' ? d.open.filter(a => a.forMe) : d.open) : [];

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Platform']}
          title="Alerts"
          description="Checked every ten minutes. Choose “I am on it” to claim an alert for your team."
          counts={d ? countLine([[d.counts.open, 'open'], [d.counts.critical, 'urgent'], [d.counts.unacknowledged, 'not acknowledged']], 'No open alerts') : null}
        />
        {showChecks && d && !automations.length && <p className="ws-notice" role="status">Staff automation details are unavailable. Refresh Alerts or ask an Ops owner to check the rules.</p>}
        <StaffChecks rows={automations} expanded={showChecks} fresh={Boolean(d)} canEdit={me?.role === 'SUPER_ADMIN'} reload={load} />
        <Tabs
          label="Which alerts"
          value={tab}
          onChange={tab => { setActionError(''); setView({ tab, q, page: 0 }); }}
          tabs={[
            ['open', `Open${d ? ` (${d.counts.open})` : ''}`],
            ['new', 'Unclaimed'],
            ['urgent', 'Urgent'],
            ['mine', 'For my team'],
            ['closed', 'Closed'],
          ]}
        />
        <div className="ops-report-controls">
          <input type="search" className="ui-input" aria-label="Search alerts" placeholder="Search title or details" maxLength={120} value={q} onChange={e => setView({ tab, q: e.target.value, page: 0 })} />
          <button type="button" className="ws-btn ws-btn--quiet" onClick={() => { setActionError(''); load(); }}>Refresh</button>
          {d && <span role="status">{d.total ?? rows.length} matching</span>}
        </div>
        <Err onRetry={load}>{error}</Err>
        <Err>{actionError}</Err>
        {!d && !error ? (
          <Loading />
        ) : d && rows.length === 0 ? (
          <div className="ws-empty">
            <p>{q || page || !['open', 'closed'].includes(tab) ? 'No matching alerts.' : tab === 'closed' ? 'Nothing closed in the last 7 days.' : automations.length ? 'No open alerts. Check the latest automation results above.' : 'Nothing needs CLOR staff right now.'}</p>
          </div>
        ) : d ? (
          <ul className="ws-list ws-list--ground ops-alerts-list" aria-label="Alerts">
            {rows.map((a) => (
              <li key={a.id}>
                <div className="ws-item ws-item--wrap" style={{ alignItems: 'flex-start' }}>
                  <span className={`ws-pill ${a.resolvedAt ? 'ws-pill--off' : a.severity === 'critical' ? 'ws-pill--danger' : 'ws-pill--warn'}`} style={{ flex: 'none', marginTop: 2 }}>
                    {a.resolvedAt ? 'Closed' : a.severity === 'critical' ? 'Urgent' : 'Warning'}
                  </span>
                  <span className="ws-item-text">
                    <span className="ws-item-title">{a.title}</span>
                    {a.detail ? <span className="ws-item-sub">{a.detail}</span> : null}
                    <span className="ws-item-sub">
                      {[
                        KIND[a.kind] || a.kind,
                        `for ${TEAM[a.audience] || a.audience}`,
                        a.resolvedAt ? `closed ${when(a.resolvedAt)}` : `since ${ago(a.firstSeenAt)}`,
                        a.acknowledgedBy ? `${a.acknowledgedBy.id === me?.user?.id ? 'you are' : `${a.acknowledgedBy.name} is`} on it` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="ws-item-actions inline-flex flex-wrap gap-2">
                    {a.kind === 'sync' && <a className="ws-btn ws-btn--quiet ws-btn--small" target="_blank" rel="noreferrer"
                      href="https://console.clor.in/integrations?check=backlog">Recovery guide</a>}
                    {a.link ? (
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => open(a.link)}>Open page</button>
                    ) : null}
                    {!a.resolvedAt && a.accountId && a.kind !== 'ticket' && may(me?.role, 'SUPPORT') ? (
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => go('tickets', { account: a.accountId }, 'new')}>New customer ticket</button>
                    ) : null}
                    {!a.resolvedAt && !a.acknowledgedAt && a.forMe && me?.role !== 'READ_ONLY' ? (
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={Boolean(busy)} onClick={() => ack(a)}>
                        I am on it
                      </button>
                    ) : null}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {d && <Pager page={page} pages={Math.ceil(d.total / d.pageSize)} onPage={page => setView({ tab, page, q })} />}
        {rules && me?.role === 'SUPER_ADMIN' ? <AlertRules rules={rules} onSaved={saved => { setRules(saved); load(); }} /> : null}
        {d ? (
          <details className="ops-more"><summary>When alerts are raised</summary><p className="ws-card-blurb">
            Staff get alerts when a job fails or runs late, a reader goes offline for over 30 minutes, a company deletion stops or an invoice is overdue.
            We also flag {d.rules.emailsFailingPerHour} failed emails in an hour, mail waiting over an hour or {d.rules.webhooksFailingPerDay} failed webhooks in a day.
            We alert Support if an urgent ticket has no answer after {d.rules.urgentTicketMinutes} minutes or any ticket waits over {d.rules.ticketWaitHours} hours.
            Support also gets an alert when a ticket task becomes overdue, even if the client still owes a reply.
            Trial alerts start {d.rules.trialEndingDays} days before expiry. We skip declined follow-ups, scheduled cancellations and suspended accounts.
          </p></details>
        ) : null}
      </div>
    </div>
  );
}
