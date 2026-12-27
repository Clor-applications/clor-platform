import React, { useState } from 'react';
import { Search } from 'lucide-react';

import { api } from './api';
import IncidentLinkCheck, { IncidentLinkSuccess } from './IncidentLinkCheck';
import { needsLinkCheck } from './incidentLink';
import { checkTitle } from './operatorStatus';
import { Notice, Pill, exact } from './kit';
import './request-lookup.css';

function RequestResults({ result, incidents, onAttached, setLocked, clear, validUntil }) {
  const [selected, setSelected] = useState('0');
  const [incidentId, setIncidentId] = useState('');
  const [status, setStatus] = useState({});
  const chosen = result.matches[Number(selected)];
  const alarms = new Map(incidents?.alarms?.map(alarm => [alarm.id, alarm]));
  const open = incidents?.incidents?.filter(({ step }) => step !== 'VERIFIED') || [];
  const activeIncident = open.find(({ id }) => id === incidentId);
  const attached = activeIncident?.events?.some(event => event.kind === 'REQUEST'
    && event.requestId === result.requestId && event.request?.at === chosen?.at);
  const canAttach = activeIncident && chosen?.evidence && !attached && !status.busy && !status.done && !status.check;

  function finish() {
    setLocked(false);
    setStatus({ done: true });
    onAttached();
  }

  async function attach(event) {
    event.preventDefault();
    if (!canAttach) return;
    if (validUntil && Date.now() >= validUntil) {
      setStatus({ error: 'Refresh alerts and check the incident before attaching this request.' });
      return;
    }
    setLocked(true);
    setStatus({ busy: true });
    try {
      const receipt = await api.attachRequest(incidentId, chosen.evidence);
      if (receipt?.ok !== true) return setStatus({ check: true });
    } catch (error) {
      if (needsLinkCheck(error)) return setStatus({ check: true });
      setLocked(false);
      setStatus({ error: error.message });
      return;
    }
    finish();
  }

  if (status.check) return <IncidentLinkCheck incidentId={incidentId} requestId={result.requestId} at={chosen.at}
    onFound={finish} onLeave={() => { setLocked(false); clear(); }} />;
  if (!chosen) return <Notice>{result.partial ? 'Part of this range was checked. Try a shorter range around the time of the error.' : 'No completed API request matched this ID in the selected range.'}</Notice>;
  return (
    <div className="con-request-results">
      {result.partial ? <Notice>Only part of the selected range was checked.</Notice> : null}
      <header><strong>Request details</strong><code>{result.requestId}</code>{result.preview ? <Pill>Preview data</Pill> : null}</header>
      {result.matches.length > 1 ? <label>Matching operation
        <select value={selected} onChange={(event) => { setSelected(event.target.value); setIncidentId(''); setStatus({}); }} disabled={status.busy}>
          {result.matches.map((row, index) => <option value={index} key={row.evidence}>{row.operation} · {row.status} · {exact(row.at)}</option>)}
        </select>
      </label> : null}
      <dl>
        <div><dt>Operation</dt><dd>{chosen.operation}</dd></div>
        <div><dt>Result</dt><dd><Pill tone={chosen.status >= 500 ? 'bad' : chosen.status >= 400 ? 'warn' : 'ok'}>{chosen.method} {chosen.status}</Pill></dd></div>
        <div><dt>Time</dt><dd><time dateTime={new Date(chosen.at).toISOString()}>{exact(chosen.at)}</time></dd></div>
        <div><dt>Duration</dt><dd>{chosen.durationMs == null ? 'Unavailable' : `${chosen.durationMs} ms`}</dd></div>
        <div><dt>API release in logs</dt><dd>{chosen.release || 'Unavailable'}</dd></div>
      </dl>
      {status.done ? <IncidentLinkSuccess incidentId={incidentId}>Request evidence attached.</IncidentLinkSuccess>
        : !Array.isArray(incidents?.incidents) ? <Notice>Refresh alerts before choosing an incident. The open incident list is unavailable.</Notice>
        : open.length ? <form className="con-request-form" onSubmit={attach}>
        <label>Open incident
          <select value={activeIncident ? incidentId : ''} required onChange={(event) => { setIncidentId(event.target.value); setStatus({}); }} disabled={status.busy}>
            <option value="">Choose an incident</option>
            {open.map((incident) => <option value={incident.id} key={incident.id}>{checkTitle(alarms.get(incident.alarmId), incident.alarmId)} · {exact(incident.detectedAt)} · {incident.owner}</option>)}
          </select>
        </label>
        {attached && <p role="status">This request is already attached here.</p>}
        <button type="submit" className="ui-btn ui-btn-secondary" disabled={!canAttach}>Attach to incident</button>
      </form> : <p className="con-quiet">Track an active alert below to attach this request to an incident.</p>}
      {status.error ? <Notice tone="bad">{status.error}</Notice> : null}
    </div>
  );
}

export default function RequestLookup({ incidents, onAttached, preview, validUntil }) {
  const [id, setId] = useState('');
  const [window, setWindow] = useState('24h');
  const [state, setState] = useState({});
  const [locked, setLocked] = useState(false);
  const busy = state.busy || locked;
  function changeRequest(value) {
    setId(value);
    setState({});
  }

  async function search(event) {
    event.preventDefault();
    if (busy || !id.trim()) return;
    setState({ busy: true });
    try {
      const result = await api.findRequest(id.trim(), window);
      if (result?.requestId !== id.trim() || !Array.isArray(result.matches)) {
        throw new Error('The result could not be matched to this request ID. Check the ID and search again.');
      }
      setState({ result });
    } catch (error) {
      setState({ error: error.message });
    }
  }

  return (
    <section className="con-monitor-panel con-request-lookup" aria-labelledby="request-lookup-title">
      <header className="con-monitor-section-head">
        <div className="con-incident-heading">
          <span className="con-explore-icon"><Search size={18} aria-hidden="true" /></span>
          <div><h2 id="request-lookup-title">Find request</h2><span className="con-quiet">Paste the request ID shown with a CLOR error.</span></div>
        </div>
      </header>
      <form className="con-request-form" onSubmit={search}>
        <label>Request ID
          <input id="monitor-request-id" required autoComplete="off" spellCheck={false} value={id} onChange={(event) => changeRequest(event.target.value)} maxLength={80} disabled={busy} />
        </label>
        <label>Search range
          <select value={window} onChange={(event) => { setWindow(event.target.value); setState({}); }} disabled={busy}>
            <option value="1h">Last hour</option><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option>
          </select>
        </label>
        <button type="submit" className="ui-btn ui-btn-secondary con-btn-primary" disabled={busy || !id.trim()}>{state.busy ? 'Searching…' : 'Search requests'}</button>
      </form>
      {preview ? <button className="con-link con-request-example" type="button" onClick={() => changeRequest('demo-request-500')} disabled={busy}>Use a sample request ID</button> : null}
      {state.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state.result ? <RequestResults validUntil={validUntil} result={state.result} incidents={incidents} onAttached={onAttached} setLocked={setLocked} clear={() => setState({})} /> : null}
    </section>
  );
}
