import React, { useState } from 'react';
import { Activity, Check, RefreshCw } from 'lucide-react';

import { checkTitle, contactSummary, incidentReading, openedBy } from './operatorStatus';
import { useContactDeadline } from './useContactDeadline';
import IncidentContact from './IncidentContact';
import IncidentBrief from './IncidentBrief';
import { api } from './api';
import { Loading, Notice, Pill, When, exact, useAction } from './kit';
import SupportReport, { LinkedReports } from './SupportReport';
import useTargetFocus from './useTargetFocus';
import './cloud-incidents.css';

const STEPS = [
  { id: 'OPEN', label: 'Open' },
  { id: 'INVESTIGATING', label: 'Investigating', upcoming: 'Investigation pending', action: 'Start investigation' },
  { id: 'FIX_IN_PROGRESS', label: 'Fix in progress', upcoming: 'Fix pending', action: 'Record fix in progress' },
  { id: 'VERIFIED', label: 'Service verified', upcoming: 'Service check pending', action: 'Check recovery and close' },
];

function AlarmStatus({ state }) {
  if (state === 'ALARM') return <Pill tone="bad">Warning active</Pill>;
  if (state === 'OK') return <Pill tone="ok">Normal</Pill>;
  return <Pill>{state === 'INSUFFICIENT_DATA' ? 'Waiting for data' : 'Unavailable'}</Pill>;
}

function EngineeringCheck({ alarm }) {
  return alarm?.firstCheck ? <details className="con-handover">
    <summary>Engineering checks</summary>
    <p>{alarm.area} · {alarm.title}</p>
    <p>{alarm.firstCheck}</p>
  </details> : null;
}

function Timeline({ incident, canEdit, action, busy, preview, available }) {
  const [note, setNote] = useState('');
  const next = STEPS[STEPS.findIndex(({ id }) => id === incident.step) + 1];
  const reports = incident.events.filter(({ kind }) => kind === 'SUPPORT');
  const verifyTask = reports.length > 0 && next?.id === 'VERIFIED';
  const [checked, setChecked] = useState([]);
  const reviewedTickets = reports.filter(report => checked.includes(report.code)).map(report => report.code);
  const pending = verifyTask && reviewedTickets.length !== reports.length;
  const canSubmit = !busy && !pending && (!(next?.id === 'FIX_IN_PROGRESS' || verifyTask) || Boolean(note.trim()));
  const verified = incident.events.find(event => event.step === 'VERIFIED');
  const toggle = (code, value) => setChecked(current => value ? [...current, code] : current.filter(item => item !== code));
  const evidence = incident.events.filter(({ kind }) => kind === 'REQUEST');
  return (
    <div className="con-incident-timeline">
      <p>Alert started <When at={incident.detectedAt} /></p>
      <ol>
        {STEPS.map(({ id, label, upcoming }, index) => {
          const event = incident.events.find(({ step }) => step === id);
          return (
            <li key={id} aria-current={incident.step === id ? 'step' : undefined}>
              <span aria-hidden="true">{event ? <Check size={14} /> : index + 1}</span>
              <div>
                <strong>{event ? label : upcoming || label}</strong>
                {event ? <small>{event.actor} · <When at={event.at} /></small> : null}
                {event?.note ? <p>{event.note}</p> : null}
                {event?.recoveredAt ? <small>CloudWatch returned to normal <When at={event.recoveredAt} /></small> : null}
              </div>
            </li>
          );
        })}
      </ol>
      {reports.length > 0 && <LinkedReports reports={reports} available={available} preview={preview} verified={incident.step === 'VERIFIED'}
        checked={verified?.reviewedTickets || checked} onCheck={canEdit && verifyTask ? toggle : null} busy={busy} />}
      {evidence.length ? <div className="con-incident-evidence">
        <h4>Request evidence</h4>
        <ul>{evidence.map(({ requestId, request, actor }) => <li key={`${requestId}-${request.at}`}>
          <strong>{request.operation}</strong> · {request.method} {request.status}
          <small>{exact(request.at)}{request.release ? ` · ${request.release}` : ''} · Added by {actor}</small>
          <code>{requestId}</code>
        </li>)}</ul>
      </div> : null}
      {canEdit && next ? (
        <form onSubmit={event => {
          event.preventDefault();
          if (!canSubmit) return;
          action(next.id, note.trim(), verifyTask ? reviewedTickets : undefined);
        }}>
          {next.id === 'FIX_IN_PROGRESS' ? (
            <label>What fix is being tried?
              <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} required rows={2} />
            </label>
          ) : null}
          {verifyTask && <label>Which task did you test and what worked?
            <textarea value={note} onChange={event => setNote(event.target.value)} rows={2} maxLength={500} required />
            <small>Use test data. Leave out names and private records. If the task still fails, keep investigating.</small>
          </label>}
          {next.id === 'VERIFIED' ? <small>Console checks the service again. Closing the incident leaves client tickets with Support.</small> : null}
          {pending && <p role="status">Check {reports.find(report => !checked.includes(report.code)).code} above before closing.</p>}
          <button type="submit" className="ui-btn ui-btn-secondary con-btn-primary" disabled={!canSubmit}>{next.action}</button>
        </form>
      ) : null}
    </div>
  );
}

export default function CloudIncidents({ canEdit, result, incidentId, alarmId }) {
  const { data, error, expired, loading, reload } = result;
  useContactDeadline(data?.incidents);
  const action = useAction(reload, result.validUntil);
  const [selected, setSelectedId] = useState(null);
  const requestedAlarm = data?.alarms?.find(item => item.id === alarmId);
  const linkedIncident = incidentId || data?.incidents?.find(item =>
    item.step !== 'VERIFIED' && incidentReading(item, requestedAlarm) === 'ALARM')?.id;
  const selectedId = selected === null ? linkedIncident : selected;
  useTargetFocus(linkedIncident ? `incident-trigger-${linkedIncident}` : alarmId ? `alarm-${alarmId}` : null, Boolean(data));
  const listed = Array.isArray(data?.incidents);
  const available = !error && !loading && data?.reachable;
  const alarms = available ? data.alarms || [] : [];
  const incidents = data?.incidents || [];
  const byId = new Map(alarms.map((alarm) => [alarm.id, alarm]));
  const open = incidents.filter(({ step }) => step !== 'VERIFIED');
  const resolved = incidents.filter(({ step }) => step === 'VERIFIED');
  const active = alarms.filter(({ state }) => state === 'ALARM');
  const otherIncident = new Map(open.map(item => [item.alarmId, item]));
  const untracked = active.filter(alarm => incidentReading(otherIncident.get(alarm.id), alarm) !== 'ALARM');
  const unknown = alarms.some(a => !['OK', 'ALARM'].includes(a.state));
  const other = alarms.filter(({ state }) => state !== 'ALARM');

  function incidentRow(incident) {
    const alarm = byId.get(incident.alarmId);
    const expanded = selectedId === incident.id;
    const reading = incidentReading(incident, alarm);
    const step = STEPS.find(({ id }) => id === incident.step);
    return (
      <li className="con-incident-item" key={incident.id}>
        <button type="button" className="con-incident-expand" aria-expanded={expanded} id={`incident-trigger-${incident.id}`}
          aria-controls={`incident-${incident.id}`} onClick={() => setSelectedId(expanded ? '' : incident.id)}>
          <span><strong>{checkTitle(alarm, incident.alarmId)}</strong><small>{openedBy(incident)}</small>
            {incident.events.some(e => e.kind === 'SUPPORT') && <small>{incident.events.filter(e => e.kind === 'SUPPORT').map(e => e.code).join(' · ')}</small>}
            {available && incident.step !== 'VERIFIED' && (incident.contact || data.contactEnabled) &&
              <small className="con-contact-summary">{data.preview && 'Practice · '}{contactSummary(incident.contact) || 'No one has confirmed responsibility yet.'}</small>}
          </span>
          <Pill tone={incident.step === 'VERIFIED' ? 'ok' : 'warn'}>{step.label}</Pill>
        </button>
        <div id={`incident-${incident.id}`} hidden={!expanded}>
          {expanded && incident.step !== 'VERIFIED' ? <p className="con-incident-current">
            {alarm?.state === 'ALARM' && reading !== 'ALARM'
              ? <a className="con-link con-related-alert" href={`#alarm-${alarm.id}`}>Check the separate active warning</a>
              : <AlarmStatus state={reading} />}
          </p> : null}
          {expanded && incident.step !== 'VERIFIED' && <IncidentBrief incident={incident} alarm={alarm} preview={data.preview} available={listed && available} validUntil={result.validUntil} refresh={reload} loading={loading} />}
          {expanded && <IncidentContact key={incident.id + ':' + incident.events.length} incident={incident}
            editable={canEdit && available && data.contactEnabled && incident.step !== 'VERIFIED'} busy={Boolean(action.busy)}
            preview={data.preview} confirm={minutes => action.run(incident.id + '-contact',
              () => api.confirmContact(incident.id, incident.events.length, minutes), 'Team update time saved. No message was sent.')} />}
          {expanded && incident.step !== 'VERIFIED' && <EngineeringCheck alarm={alarm} />}
          {expanded ? <Timeline key={`${incident.id}:${incident.step}`} incident={incident} preview={data.preview} available={available}
            canEdit={canEdit && available && Boolean(alarm)} busy={Boolean(action.busy)}
            action={(next, note, reviewed) => {
              const message = next === 'VERIFIED' ? 'Recovery verified. Incident closed.' : 'Incident updated.';
              return action.run(incident.id, () => api.advanceIncident(incident.id, next, note, reviewed),
                reviewed?.length ? message + ' Check client tickets separately with Support.' : message);
            }} /> : null}
        </div>
      </li>
    );
  }

  return (
    <section className="con-monitor-panel con-cloud-incidents" aria-labelledby="cloud-incidents-title">
      <header className="con-monitor-section-head">
        <div className="con-incident-heading">
          <span className="con-explore-icon"><Activity size={18} aria-hidden="true" /></span>
          <div><h2 id="cloud-incidents-title">Cloud alerts & incidents</h2>
            <span className="con-quiet">{data?.connected === false ? 'Alerts disconnected' : data?.preview ? 'Simulated alarm' : 'AWS CloudWatch'}{data?.checkedAt ? <> · Checked <When at={data.checkedAt} /></> : null}</span>
          </div>
        </div>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm con-monitor-refresh" onClick={reload} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" />Refresh alerts
        </button>
      </header>
      {expired ? <Notice>These alerts are at least five minutes old. Select Refresh alerts before updating an incident or sharing its status.</Notice>
        : data?.connected === false ? <Notice>Cloud alerts are not connected. Check app availability under Platform control and ask engineering to connect alerts. Follow up on any open records below.</Notice>
        : error || (data && !data.reachable) ? <Notice tone="bad">Cloud alerts could not be refreshed. {data?.checkedAt ? 'Showing previous incident records only. Refresh before making changes.' : 'Try again shortly.'}</Notice> : null}
      {data && !listed && <Notice tone="bad">The incident list is unavailable. Ask the engineer on duty to check for an existing record before opening a new one. Refresh alerts to try again.</Notice>}
      {action.error ? <Notice tone="bad">{action.error}</Notice> : null}
      {action.done ? <Notice tone="ok">{action.done}</Notice> : null}
      {data && <SupportReport incidents={open} alarms={byId} canEdit={canEdit} reload={reload}
        available={listed && available} validUntil={result.validUntil} />}
      {!data && loading ? <Loading /> : null}
      {data ? <>
        <p className="con-incident-totals">{!available ? 'Last known · ' : data.checkedAt ? `${active.length} active ${active.length === 1 ? 'warning' : 'warnings'} · ` : ''}{listed ? `${open.length} open ${open.length === 1 ? 'incident' : 'incidents'}` : 'Open incident count unknown'}</p>
        {available && !alarms.length && <Notice>No alert readings were returned. Refresh alerts and ask engineering to confirm service health.</Notice>}
        {available && unknown && <Notice>Some alerts have no current result. Check with the engineer on duty before reporting recovery.</Notice>}
        {listed && available && alarms.length > 0 && !unknown && !active.length && !open.length
          ? <p>No active warnings or open incidents. If someone still needs help, check their original task with support.</p> : null}
        {listed && available && incidentId && !incidents.some(item => item.id === incidentId) && <Notice>This incident is outside the current list. Ask the engineer on duty to check the reference.</Notice>}
        {available && alarmId && !linkedIncident && byId.get(alarmId)?.state === 'OK' && <Notice>This warning has cleared. Check the original task with support before reporting recovery.</Notice>}
        {untracked.length ? <ul className="con-incident-list" aria-label="Alerts that need attention">
          {untracked.map((alarm) => <li className="con-incident-item con-incident-alert" key={alarm.id} id={`alarm-${alarm.id}`} tabIndex={-1}>
            <div className="con-incident-heading"><h3>{checkTitle(alarm)}</h3><AlarmStatus state={alarm.state} /></div>
            {alarm.changedAt && <small>Started <When at={alarm.changedAt} /></small>}
            <IncidentBrief alarm={alarm} preview={data.preview} available={listed && available} validUntil={result.validUntil} refresh={reload} loading={loading} />
            <EngineeringCheck alarm={alarm} />
            {otherIncident.has(alarm.id) ? <>
              <p>An incident for this service is already open. Check both before reporting recovery.</p>
              <p>Warning started {exact(alarm.changedAt) || 'at an unknown time'}.<br />
                Incident started {exact(otherIncident.get(alarm.id).detectedAt) || 'at an unknown time'}.</p>
              <button type="button" className="ui-btn ui-btn-secondary" onClick={() => {
                const id = otherIncident.get(alarm.id).id;
                setSelectedId(id);
                document.getElementById(`incident-trigger-${id}`)?.focus();
              }}>Open existing incident</button>
            </> : listed && canEdit && !error && data.reachable && alarm.changedAt ? <button type="button" className="ui-btn ui-btn-secondary con-btn-primary" disabled={Boolean(action.busy)}
              onClick={() => action.run(alarm.id, async () => {
                const incident = await api.trackIncident(alarm.id, alarm.changedAt);
                setSelectedId(incident.id);
              }, 'Incident opened in your name. Confirm who will investigate.')}>Track incident</button> : null}
          </li>)}
        </ul> : null}
        {open.length ? <ul className="con-incident-list" aria-label="Open incidents">{open.map(incidentRow)}</ul> : null}
        {resolved.length ? <details className="con-incident-history" open={resolved.some(({ id }) => id === selectedId) || undefined}>
          <summary>Recently verified ({resolved.length})</summary>
          <ul className="con-incident-list">{resolved.map(incidentRow)}</ul>
        </details> : null}
        {other.length ? <details className="con-incident-history">
          <summary>Other alarms ({other.length})</summary>
          <ul className="con-monitor-status">{other.map((alarm) => <li key={alarm.id}><strong>{checkTitle(alarm)}</strong><AlarmStatus state={alarm.state} /></li>)}</ul>
        </details> : null}
      </> : null}
    </section>
  );
}
