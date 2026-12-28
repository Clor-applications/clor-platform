import React, { useCallback, useRef, useState } from 'react';
import { handoverTime, useHandoverExpiry } from '@ui/hooks/useHandoverExpiry';
import { CopyHandover } from './IncidentBrief';
import { api } from './api';
import IncidentLinkCheck, { IncidentLinkSuccess } from './IncidentLinkCheck';
import { needsLinkCheck } from './incidentLink';
import { checkTitle } from './operatorStatus';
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

function FollowUp({ code }) {
  const brief = `Internal request for Support · ${code}
Please check this ticket in Ops. Has the client confirmed the original task works? If the client has a question, reply first. Otherwise wait for their answer to the pending check. If it failed, tell the engineer on duty which step failed. Please send me the status only.`;
  return <details className="con-handover">
    <summary>Ask Support about {code}</summary>
    <p>Share privately with Support. Copying sends nothing.</p>
    <CopyHandover brief={brief} />
  </details>;
}

export function LinkedReports({ reports, verified, checked = [], onCheck, busy, preview, available }) {
  return <section className="con-incident-evidence con-support-reports">
    <h4>Linked support tickets ({reports.length})</h4>
    {verified ? <>
      <p><strong>The service check passed.</strong> Console does not show client replies. Check each ticket separately with Support before telling a client their issue is fixed.</p>
      {preview ? <p>Practice only. Keep these examples here.</p>
        : !available ? <p>Refresh alerts before preparing a message for Support.</p>
        : <details className="con-handover">
          <summary>What do the client results mean?</summary>
          <p><strong>No check yet.</strong> Ask Support to send safe steps using “Ask client to check” in Ops. Avoid repeating payments or creating duplicate records.</p>
          <p><strong>Check requested.</strong> Ask Support to reply to their question first if the client needs help. Otherwise wait for the client’s reply in Admin Centre. Silence does not confirm a fix.</p>
          <p><strong>Client check failed.</strong> Keep that ticket open. Tell the engineer on duty which step failed and arrange a new check after the next fix.</p>
          <p><strong>It works now.</strong> This confirms only that client’s result. Check the other tickets separately.</p>
        </details>}
    </>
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
      {verified && available && !preview && <FollowUp code={report.code} />}
    </li>)}</ul>
    {onCheck && <p role="status">{reports.filter(report => checked.includes(report.code)).length} of {reports.length} tickets checked</p>}
  </section>;
}

export default function SupportReport({ incidents, alarms, reload, canEdit, available, validUntil }) {
  const [handover, setHandover] = useState('');
  const [report, setReport] = useState(null);
  const [incidentId, setIncidentId] = useState('');
  const [status, setStatus] = useState({});
  const active = incidents.find(i => i.id === incidentId);
  const already = active?.events.some(e => e.kind === 'SUPPORT' && e.code === report?.code);
  const clear = useCallback((status = {}) => {
    setStatus(status);
    setHandover('');
    setReport(null);
    setIncidentId('');
  }, []);
  const form = useRef(null);
  const expire = useCallback(() => {
    clear({ error: 'The handover code expired. Ask Support for a fresh code for the same ticket.',
      returnFocus: form.current?.contains(document.activeElement) });
  }, [clear]);
  // Never replace a pending or uncertain link with another submission.
  useHandoverExpiry(!status.busy && !status.check && report?.deadline, expire);
  function finish() {
    clear({ done: report.code, incidentId });
    reload();
  }
  function check() {
    setHandover('');
    setStatus({ check: true });
  }
  async function submit(e) {
    e.preventDefault();
    if (!canEdit || status.busy || status.check || !available || !handover.trim() || (report && (!active || already))) return;
    if (report && Date.now() >= report.deadline) return expire();
    if (validUntil && Date.now() >= validUntil) {
      setStatus({ error: 'Refresh alerts, then confirm the ticket and incident before linking.' });
      return;
    }
    setStatus({ busy: true });
    try {
      const result = await api.supportReport(handover.trim(), report ? incidentId : undefined);
      if (!report) {
        if (!result?.report?.code) throw new Error('The ticket could not be read. Ask Support for a fresh handover code.');
        const deadline = Date.parse(result.expiresAt);
        if (!Number.isFinite(deadline)) return clear({ error: 'Could not confirm when the code expires. Ask the Console owner to check the service before linking.' });
        if (deadline <= Date.now()) return expire();
        setReport({ ...result.report, deadline });
        setStatus({});
        return;
      }
      if (result?.code !== report.code) return check();
    } catch (err) {
      if (report && needsLinkCheck(err)) return check();
      if (err.status === 400) return clear({ error: err.message });
      setStatus({ error: err.message });
      return;
    }
    finish();
  }
  return <details className="con-support-reports">
    <summary>{canEdit ? 'Link a support ticket' : 'How to handle a support ticket'}</summary>
    {!canEdit ? <>
      <p>Give the ticket number to the engineer on duty privately. Only an engineer or owner can link it. Keep the client’s messages in Support.</p>
      <p>If several clients report the same problem, tell the engineer. Ask who is investigating and when to check back. If nobody replies, contact your shift lead.</p>
    </>
      : status.check ? <IncidentLinkCheck incidentId={incidentId} ticket={report.code} onFound={finish} onLeave={() => clear()} />
      : !available ? <p>Refresh the alerts first. If the check still fails, ask the engineer on duty to check the service.</p>
      : !incidents.length ? <p>No open incidents. Check the alerts below. If no alert matches, keep the ticket with Support and ask an engineer to investigate.</p>
      : <form ref={form} className="con-request-form" onSubmit={submit}>
        <p>Link tickets for the same problem to one incident. Each conversation stays private. Linking gives no account access and sends no message.</p>
        {!report && <label>Handover code from Ops
          <input type="password" autoFocus={status.returnFocus} value={handover} disabled={status.busy} autoComplete="off" spellCheck={false} maxLength={2000}
            onChange={e => { setHandover(e.target.value); setReport(null); setIncidentId(''); setStatus({}); }} />
          <span className="con-quiet">Support prepares this in the ticket. The code lasts 10 minutes.</span>
        </label>}
        {report && <>
          <div className="con-request-results"><ReportDetails report={report} />
            <p>Link before {handoverTime(report.deadline)}. Check that the time and problem match the alert. Leave it unlinked if unsure.</p>
            <button type="button" className="con-link con-request-example" disabled={status.busy}
              onClick={() => clear()}>Use a different code</button>
          </div>
          <label>Which incident explains the problem?
            <select value={active ? incidentId : ''} disabled={status.busy} required onChange={e => { setIncidentId(e.target.value); setStatus({}); }}>
              <option value="">Choose an open incident</option>
              {incidents.map(i => <option key={i.id} value={i.id}>{checkTitle(alarms.get(i.alarmId), i.alarmId)} · {exact(i.detectedAt)}</option>)}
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
    {canEdit && status.done && <IncidentLinkSuccess incidentId={status.incidentId}>{status.done} linked.</IncidentLinkSuccess>}
  </details>;
}
