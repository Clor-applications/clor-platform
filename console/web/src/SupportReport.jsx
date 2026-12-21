import React, { useState } from 'react';
import { api } from './api';
import { Notice, exact } from './kit';

const apps = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', workspace: 'Admin Centre' };
const symptoms = { SIGN_IN: 'Cannot sign in', LOAD: 'Page will not open', SAVE: 'Cannot save', RESULT: 'Wrong result', SYNC: 'Updates missing', OTHER: 'Another problem' };

function ReportDetails({ report }) {
  return <div>
    <strong>{report.code} · {apps[report.app] || 'App unspecified'}</strong>
    <p>{symptoms[report.symptom]} · Reported {exact(report.reportedAt)}</p>
    {report.requestId && <p>Error code <code>{report.requestId}</code></p>}
  </div>;
}

export function LinkedReports({ reports, verified, checked = [], onCheck, busy }) {
  return <section className="con-incident-evidence con-support-reports">
    <h4>Linked support tickets ({reports.length})</h4>
    {verified ? <p>The service check passed. Give Support each ticket number separately. Ask them to send safe steps for each client to check. Only the client can confirm the result.</p>
      : !onCheck && <p>Ask the person who opened the incident who is investigating now. If they are unavailable, ask the engineer on duty. Keep tickets open and each client’s details private.</p>}
    {onCheck && <p>Try each affected task with test data. If any task still fails, leave the incident open and tell Support which ticket needs more work.</p>}
    <ul>{reports.map(report => <li key={report.code}>
      <ReportDetails report={report} />
      {onCheck && <label className="con-ticket-check">
        <input type="checkbox" disabled={busy} checked={checked.includes(report.code)}
          onChange={event => onCheck(report.code, event.target.checked)} />
        <span>{report.code} passed my test</span>
      </label>}
      {verified && checked.includes(report.code) && <small>Checked successfully with sample data.</small>}
    </li>)}</ul>
    {onCheck && <p role="status">{reports.filter(report => checked.includes(report.code)).length} of {reports.length} tickets checked</p>}
  </section>;
}

export default function SupportReport({ incidents, alarms, reload, canEdit, available }) {
  const [handover, setHandover] = useState('');
  const [report, setReport] = useState(null);
  const [incidentId, setIncidentId] = useState('');
  const [status, setStatus] = useState({});
  const active = incidents.find(i => i.id === incidentId);
  const already = active?.events.some(e => e.kind === 'SUPPORT' && e.code === report?.code);
  async function submit(e) {
    e.preventDefault();
    if (status.busy || !available || !handover.trim() || (report && (!active || already))) return;
    setStatus({ busy: true });
    try {
      const result = await api.supportReport(handover.trim(), report ? incidentId : undefined);
      if (!report) {
        setReport(result.report);
        setStatus({});
        return;
      }
      setStatus({ done: result.code });
      setHandover('');
      setReport(null);
      setIncidentId('');
      reload();
    } catch (err) {
      setStatus({ error: err.message });
    }
  }
  return <details className="con-support-reports">
    <summary>{canEdit ? 'Link a support ticket' : 'How to handle a support ticket'}</summary>
    <p>When several clients report the same problem, link each ticket to the same incident. Support keeps each conversation private. Linking gives no access to an account and sends no message.</p>
    {!canEdit ? <p>Give the ticket number to the engineer on duty. Only an engineer or owner can link it. Open the incident below and ask the person who opened it to confirm who is handling it.</p>
      : !available ? <p>Refresh the alerts first. If the check still fails, ask the engineer on duty to check the service.</p>
      : !incidents.length ? <p>No open incidents. Check the alerts below. If no alert matches, keep the ticket with Support and ask an engineer to investigate.</p>
      : <form className="con-request-form" onSubmit={submit}>
        {!report && <label>Handover code from Ops
          <input type="password" value={handover} disabled={status.busy} autoComplete="off" spellCheck={false} maxLength={2000}
            onChange={e => { setHandover(e.target.value); setReport(null); setIncidentId(''); setStatus({}); }} />
          <span className="con-quiet">Support prepares this in the ticket. The code lasts 10 minutes.</span>
        </label>}
        {report && <>
          <div className="con-request-results"><ReportDetails report={report} />
            <p>Check that the time and problem match the alert. Leave it unlinked if unsure.</p>
            <button type="button" className="con-link con-request-example" disabled={status.busy}
              onClick={() => { setReport(null); setIncidentId(''); setHandover(''); setStatus({}); }}>Use a different code</button>
          </div>
          <label>Which incident explains the problem?
            <select value={active ? incidentId : ''} disabled={status.busy} required onChange={e => { setIncidentId(e.target.value); setStatus({}); }}>
              <option value="">Choose an open incident</option>
              {incidents.map(i => <option key={i.id} value={i.id}>{alarms.get(i.alarmId)?.title || i.alarmId}</option>)}
            </select>
          </label>
          {active && <p className="con-quiet">Started {exact(active.detectedAt)} · Opened by {active.owner}</p>}
        </>}
        {already && <p role="status">This ticket is already linked here.</p>}
        <button type="submit" className="ui-btn ui-btn-secondary con-btn-primary"
          disabled={status.busy || !handover.trim() || Boolean(report && (!active || already))}>
          {status.busy ? 'Working…' : report ? 'Link ticket to incident' : 'Review ticket'}
        </button>
      </form>}
    {status.error && <Notice tone="bad">{status.error}</Notice>}
    {status.done && <Notice tone="ok">{status.done} linked. Open the incident below to follow the investigation.</Notice>}
  </details>;
}
