import React, { useState } from 'react';
import { useStaffAttention } from './useStaffAttention';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { opsPreviewStaffCheck, opsPublishStaffCheck, opsRetryStaffCheck } from './api';
import { Err, countsChanged, errorWords, when } from './kit';

const checks = {
  lead: {
    title: 'First contact due',
    help: 'Check new enquiries without a future follow-up, booked demo, saved quote or account. Sales can confirm who will call before anyone contacts the client.',
    choices: { all: 'All waiting enquiries', unassigned: 'Unassigned enquiries' },
  },
  sync: {
    title: 'Delayed attendance',
    help: 'Check how long the oldest record has waited. You can also include offices that stopped reporting with records waiting. Missing updates can affect pay.',
    choices: { waiting: 'Records waiting too long', reports: 'Also include outdated counts' },
  },
};
const teams = { SUPPORT: 'Support', SALES: 'Sales' };
const ruleOf = ({ team, scope, minutes }) => ({ team, scope, minutes });
const failed = row => row.current.enabled && row.runs[0]?.version === row.current.version && row.runs[0].failed;

function Outcome({ run }) {
  return run.failed ? 'Check failed. The alerts stayed as they were.' : <>
    {run.opened} new · {run.kept} continuing · {run.closed} {run.sample ? 'would close' : 'closed'}
    {Object.entries(run.skipped).map(([reason, count]) => <div className="ws-card-blurb" key={reason}>{reason} ({count})</div>)}
  </>;
}

function StaffRule({ row, canEdit, reload, problem, go }) {
  const { key, current, versions, runs } = row;
  const { title, help, choices } = checks[key];
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pausing, setPausing] = useState(null);
  const changed = (draft?.version ?? pausing ?? current.version) !== current.version;
  const last = runs[0]?.version === current.version ? runs[0] : null;
  const valid = draft && /^\d+$/.test(draft.minutes) && Number(draft.minutes) >= 10 && Number(draft.minutes) <= 10080;
  useUnsavedChanges(Boolean(draft));
  function edit(next) {
    setDraft(next);
    setPreview(null);
    setPausing(null);
    setError('');
    setMessage('');
  }
  async function act(action) {
    if (!canEdit || busy || changed) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action === 'preview') {
        setPreview(null);
        const input = { key, version: current.version, rule: { ...ruleOf(draft), minutes: Number(draft.minutes) } };
        setPreview({ input, result: await opsPreviewStaffCheck(input) });
        return;
      }
      let notice;
      if (action === 'retry') {
        const run = await opsRetryStaffCheck({ key, id: last.id });
        notice = run.failed ? 'Still failing. Ask Engineering to check the service.' : 'Check completed. Review the updated alerts.';
      } else {
        const enabled = action === 'publish';
        const input = enabled ? preview.input : { key, version: current.version, rule: ruleOf(current) };
        const response = await opsPublishStaffCheck({ draft: input, enabled });
        notice = enabled ? 'Published. The next check will use the latest records.' : 'Paused. Alerts closed here only (' + response.closed + ').';
      }
      edit(null);
      setMessage(notice);
      countsChanged();
      reload();
    } catch (e) {
      if (e?.status === 409) {
        edit(null);
        reload();
        setError('Another check or edit came first. Review the latest result before trying again.');
      } else if (action !== 'preview' && (!e?.status || e.status === 408 || e.status >= 500)) {
        edit(null);
        setError('We could not confirm the result. Check the latest version and check history before repeating this action.');
        reload();
      } else setError(errorWords(e, 'complete this check'));
    } finally {
      setBusy(false);
    }
  }

  return <section className="ops-rule-form ops-staff-check" aria-label={title}>
    <h3>{title} · {current.enabled ? 'On' : current.version ? 'Paused' : 'Off'}</h3>
    <p>{help}</p>
    <p><strong>{teams[current.team]}</strong> · {current.minutes} minutes · {choices[current.scope]}</p>
    {last ? <div>Last {last.retry ? 'manual retry' : 'scheduled check'} {Number.isFinite(Date.parse(last.at)) ? when(last.at) + ' IST' : '· time unavailable'} · <Outcome run={last} /></div> :
      current.enabled && !problem && <p>Waiting for the first check of this version.</p>}
    {problem && <div className="ws-notice grid gap-2" role="status">
      {problem.reason === 'failed'
        ? <p>Check the work manually. An owner can retry this rule. If it fails again, ask Engineering for help.</p>
        : <p>{problem.reason === 'late'
          ? 'The scheduled result is overdue. This list shows no scheduled check in the past 20 minutes.'
          : 'Could not verify the check time.'} Refresh Alerts. If still unclear, ask the engineer on duty to check the schedule. A manual retry does not confirm the schedule is working.</p>}
      <p>{teams[current.team]} · {key === 'lead' ? 'Check who owns each new enquiry before calling.' : 'Compare the office queue with the attendance register before payroll. Do not repeat an import.'}</p>
      {go && <div className="ops-check-actions">
        {key === 'lead' && <button type="button" className="ws-btn" onClick={() => go('demos', { status: 'NEW' })}>Check new enquiries</button>}
        <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('health', { from: 'staff-checks' })}>Check alert schedule</button>
      </div>}
    </div>}
    {canEdit && !draft && pausing === null && <div className="ops-check-actions">
      <button className="ws-btn" disabled={busy} onClick={() => edit({ ...current })}>{current.enabled ? 'Edit check' : current.version ? 'Review and resume' : 'Set up check'}</button>
      {current.enabled && <button className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => { edit(null); setPausing(current.version); }}>Pause</button>}
      {failed(row) && <button className="ws-btn" disabled={busy} onClick={() => act('retry')}>Retry this check</button>}
    </div>}
    {changed && <p role="alert">Another owner changed this rule. Cancel and review the current settings.</p>}
    {canEdit && draft && !changed && <>
      <div className="ops-rule-grid">
        <div>
          <label htmlFor={key + '-minutes'}>Wait in minutes</label>
          <input id={key + '-minutes'} className="ui-input" inputMode="numeric" value={draft.minutes} disabled={busy}
            aria-invalid={!valid} aria-describedby={key + '-range'} onChange={e => edit({ ...draft, minutes: e.target.value })} />
          <span id={key + '-range'} role={valid ? undefined : 'alert'}>Use whole minutes from 10 to 10,080.</span>
        </div>
        <div>
          <label htmlFor={key + '-scope'}>What to include</label>
          <select id={key + '-scope'} className="ui-select" disabled={busy} value={draft.scope} onChange={e => edit({ ...draft, scope: e.target.value })}>
            {Object.entries(choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {key === 'lead' && <div>
          <label htmlFor="lead-team">Responsible team</label>
          <select className="ui-select" id="lead-team" value={draft.team} disabled={busy} onChange={e => edit({ ...draft, team: e.target.value })}>
            {Object.entries(teams).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>}
      </div>
      <button className="ws-btn" disabled={!valid || busy} onClick={() => act('preview')}>Preview matches</button>
      {preview && <div role="status" className="ops-check-preview">
        <strong>Preview for {teams[draft.team]} · {when(preview.result.at)}</strong>
        <div><Outcome run={preview.result} /></div>
        {preview.result.sample.length > 0 && <ul>{preview.result.sample.map(m => <li key={m.key}>{m.title}</li>)}</ul>}
        <p>Up to five examples. Publishing checks all matching records on the next cycle. Changing teams asks the new team to acknowledge continuing alerts.</p>
        <button className="ws-btn ws-btn--primary" disabled={busy} onClick={() => act('publish')}>Publish check</button>
      </div>}
    </>}
    {canEdit && pausing !== null && !changed && <>
      <p>Pausing stops this check and closes its open alerts immediately. The underlying work may still need attention. Review and resume to check it again.</p>
      <button className="ws-btn" disabled={busy} onClick={() => act('pause')}>Confirm pause</button>
    </>}
    {(draft || pausing !== null) && <button className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => edit(null)}>Cancel</button>}
    <Err>{error}</Err>
    {(busy || message) && <p role="status">{busy ? 'Working…' : message}</p>}
    {versions.length > 0 && <details>
      <summary>Check history and versions</summary>
      {runs.length > 0 && <ul>{runs.map(run => <li key={run.id}>{when(run.at)} · Version {run.version} · {run.retry ? 'Retry' : 'Scheduled'} · <Outcome run={run} /></li>)}</ul>}
      <ul>{versions.map(v => <li key={v.version}>Version {v.version} · {when(v.at)} · {v.enabled ? 'On' : 'Paused'} · {teams[v.team]} · {v.minutes} minutes · {choices[v.scope]}</li>)}</ul>
    </details>}
  </section>;
}

export default function StaffChecks({ rows, canEdit, reload, expanded, fresh, go }) {
  const attention = useStaffAttention(rows);
  if (!rows.length) return null;
  return <details className="ops-more" open={Boolean(expanded)}>
    <summary>Staff automations · {rows.filter(r => r.current.enabled).length} on{rows.some(failed) && ' · Check failed'}{attention.some(a => a.reason !== 'failed') && ' · Check schedule'}</summary>
    <p>Every ten minutes, these rules update alerts in Ops only. They never contact a client or resend records. Only owners can change or retry them.</p>
    {!fresh && <p role="status">These are the last known settings. Wait for the latest check or refresh Alerts before making changes.</p>}
    <fieldset className="min-w-0" disabled={!fresh}>
      <legend className="sr-only">Staff automation rules</legend>
      {rows.map(row => <StaffRule key={row.key} row={row} go={go} problem={attention.find(a => a.key === row.key)} canEdit={canEdit} reload={reload} />)}
    </fieldset>
  </details>;
}
