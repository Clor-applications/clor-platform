import React, { useState } from 'react';
import { Activity, Check, RefreshCw } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, Pill, When, exact, useAction } from './kit';
import SupportReport, { LinkedReports } from './SupportReport';
import useTargetFocus from './useTargetFocus';
import './cloud-incidents.css';

const STEPS = [
  { id: 'OPEN', label: 'Open' },
  { id: 'INVESTIGATING', label: 'Investigating', action: 'Start investigation' },
  { id: 'FIX_IN_PROGRESS', label: 'Fix in progress', action: 'Record fix in progress' },
  { id: 'VERIFIED', label: 'Verified', action: 'Check recovery and close' },
];

function AlarmStatus({ state }) {
  if (state === 'ALARM') return <Pill tone="bad">Firing</Pill>;
  if (state === 'OK') return <Pill tone="ok">Normal</Pill>;
  return <Pill>{state === 'INSUFFICIENT_DATA' ? 'Waiting for data' : 'Unavailable'}</Pill>;
}

function Timeline({ incident, canEdit, action, busy }) {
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
      <p>Opened by <strong>{incident.owner}</strong> · Alert started <When at={incident.detectedAt} /></p>
      <ol>
        {STEPS.map(({ id, label }, index) => {
          const event = incident.events.find(({ step }) => step === id);
          return (
            <li key={id} aria-current={incident.step === id ? 'step' : undefined}>
              <span aria-hidden="true">{event ? <Check size={14} /> : index + 1}</span>
              <div>
                <strong>{label}</strong>
                {event ? <small>{event.actor} · <When at={event.at} /></small> : null}
                {event?.note ? <p>{event.note}</p> : null}
                {event?.recoveredAt ? <small>CloudWatch returned to normal <When at={event.recoveredAt} /></small> : null}
              </div>
            </li>
          );
        })}
      </ol>
      {reports.length > 0 && <LinkedReports reports={reports} verified={incident.step === 'VERIFIED'}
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
  const { data, error, loading, reload } = result;
  const action = useAction(reload);
  const [selected, setSelectedId] = useState(null);
  const linkedIncident = incidentId || data?.incidents?.find((item) => item.alarmId === alarmId && item.step !== 'VERIFIED')?.id;
  const selectedId = selected === null ? linkedIncident : selected;
  useTargetFocus(linkedIncident ? `incident-trigger-${linkedIncident}` : alarmId ? `alarm-${alarmId}` : null, Boolean(data?.connected));
  if (data?.connected === false) return null;
  const alarms = data?.alarms || [];
  const incidents = data?.incidents || [];
  const byId = new Map(alarms.map((alarm) => [alarm.id, alarm]));
  const open = incidents.filter(({ step }) => step !== 'VERIFIED');
  const resolved = incidents.filter(({ step }) => step === 'VERIFIED');
  const active = alarms.filter(({ state }) => state === 'ALARM');
  const untracked = active.filter(({ id }) => !open.some(({ alarmId }) => alarmId === id));
  const other = alarms.filter(({ state }) => state !== 'ALARM');

  function incidentRow(incident) {
    const alarm = byId.get(incident.alarmId);
    const expanded = selectedId === incident.id;
    const step = STEPS.find(({ id }) => id === incident.step);
    return (
      <li className="con-incident-item" key={incident.id}>
        <button type="button" className="con-incident-expand" aria-expanded={expanded} id={`incident-trigger-${incident.id}`}
          aria-controls={`incident-${incident.id}`} onClick={() => setSelectedId(expanded ? '' : incident.id)}>
          <span><strong>{alarm?.title || incident.alarmId}</strong><small>{alarm?.area} · {incident.owner}</small>
            {incident.events.some(e => e.kind === 'SUPPORT') && <small>{incident.events.filter(e => e.kind === 'SUPPORT').map(e => e.code).join(' · ')}</small>}</span>
          <Pill tone={incident.step === 'VERIFIED' ? 'ok' : 'warn'}>{step.label}</Pill>
        </button>
        <div id={`incident-${incident.id}`} hidden={!expanded}>
          {expanded && incident.step !== 'VERIFIED' ? <p className="con-incident-current">
            <AlarmStatus state={alarm?.state} /> {alarm?.firstCheck}
          </p> : null}
          {expanded ? <Timeline key={`${incident.id}:${incident.step}`} incident={incident} canEdit={canEdit && data.reachable && !loading && !error && Boolean(alarm)} busy={Boolean(action.busy)}
            action={(next, note, reviewed) => action.run(incident.id, () => api.advanceIncident(incident.id, next, note, reviewed), next === 'VERIFIED' ? 'Recovery verified. Incident closed.' : 'Incident updated.')} /> : null}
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
            <span className="con-quiet">{data?.preview ? 'Simulated alarm' : 'AWS CloudWatch'}{data?.checkedAt ? <> · Checked <When at={data.checkedAt} /></> : null}</span>
          </div>
        </div>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm con-monitor-refresh" onClick={reload} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" />Refresh alerts
        </button>
      </header>
      {error || (data && !data.reachable) ? <Notice tone="bad">Cloud alerts could not be refreshed. {data?.checkedAt ? 'Showing the last available alarm states.' : 'Try again shortly.'}</Notice> : null}
      {action.error ? <Notice tone="bad">{action.error}</Notice> : null}
      {action.done ? <Notice tone="ok">{action.done}</Notice> : null}
      {data && <SupportReport incidents={open} alarms={byId} canEdit={canEdit} reload={reload} available={Boolean(data.reachable && !error && !loading)} />}
      {!data && loading ? <Loading /> : null}
      {data ? <>
        <p className="con-incident-totals">{data.checkedAt ? `${active.length} firing · ` : ''}{open.length} open {open.length === 1 ? 'incident' : 'incidents'}</p>
        {untracked.length ? <ul className="con-incident-list" aria-label="Alerts that need attention">
          {untracked.map((alarm) => <li className="con-incident-item con-incident-alert" key={alarm.id} id={`alarm-${alarm.id}`} tabIndex={-1}>
            <div className="con-incident-heading"><h3>{alarm.title}</h3><AlarmStatus state={alarm.state} /></div>
            <small>{alarm.area}{alarm.changedAt ? <> · Started <When at={alarm.changedAt} /></> : null}</small>
            <p>{alarm.firstCheck}</p>
            {canEdit && !error && data.reachable && alarm.changedAt ? <button type="button" className="ui-btn ui-btn-secondary con-btn-primary" disabled={Boolean(action.busy)}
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
          <ul className="con-monitor-status">{other.map((alarm) => <li key={alarm.id}><strong>{alarm.title}</strong><AlarmStatus state={alarm.state} /></li>)}</ul>
        </details> : null}
      </> : null}
    </section>
  );
}
