import React, { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { api } from './api';
import { exact, Notice, Pill, ReasonDialog, When } from './kit';
import { mixedAdvice, platformSummary, publicationAlerts } from './publicationStatus';
import './release-evidence.css';

const AREAS = {
  api: ['Shared service (API)', 'Sign in to the approved test company. Open the changed task and confirm it loads the expected data.', 'An engineer can request an API rollback below. It affects all customers and leaves database changes in place.'],
  platform: ['Platform apps', 'Check Ops and Admin Centre with the intended roles. Repeat the changed task in every affected app. Stop before sending, charging or saving live records.', 'Ask the web team to restore the previous approved platform build only if a task fails and the owner agrees. Admin Centre uses a separate publication step at app.clor.in. Recheck every app address.'],
  books: ['Standalone Books', 'Sign in to the test company on Books. Open the changed document or report and check its totals without posting anything.', 'Ask the Books team to restore the previous approved Books build. Leave the other apps alone.'],
  console: ['Console page', 'Sign in as a Viewer and open the changed page. Confirm restricted actions stay hidden. Check the separate Console service row too.', 'Ask the web team to check the staff page. Keep a working owner session open.'],
  consoleService: ['Console service', 'Open Monitoring & fixes as a Viewer. Check the duty schedule against the agreed contacts. Ask an engineer to confirm the private service check and the Audit log before recording a pass.', 'Keep a working owner session open. Use the shift lead if coverage is unknown. Ask Engineering to verify which service is running and whether recovery succeeded.'],
  website: ['Public website', 'Open the changed public page in a private window. Check its links and pricing without submitting a form.', 'Ask the website team to restore its previous published build. This does not change customer accounts.'],
  connector: ['On-site connectors', 'Ask the office administrator for the installed version and the last successful sync. A download alone cannot confirm an installation.', 'Ask Engineering to verify the signed installer and preserve queued records before changing an office installation. Never replay a payment or voucher.'],
};

const STATUS = {
  UNKNOWN: ['Unknown', 'none'], UNCONFIRMED: ['Awaiting evidence', 'warn'], PARTIAL: ['Partial', 'warn'],
  MIXED: ['Versions differ', 'warn'], DIFFERENT: ['Different version', 'warn'], UNCHANGED: ['Unchanged by design', 'none'],
  CHECK: ['Task check needed', 'warn'], CHECKED: ['Checks recorded', 'ok'], FAILED: ['Check failed', 'bad'], FAULT: ['Service problem', 'bad'],
};
const HOST = { UNAVAILABLE: 'Could not reach this page', WRONG_APP: 'Unexpected app', ASSET: 'App script did not load', NO_VERSION: 'No version reported' };
const OUTCOME = { PASSED: 'Task passed', FAILED: 'Task failed', UNCHANGED: 'Left unchanged', INCLUDE: 'Included again' };

function Badge({ status }) {
  const [label, tone] = STATUS[status] || STATUS.UNKNOWN;
  return <Pill tone={tone}>{label}</Pill>;
}

function Version({ sha }) {
  return sha ? <code className="con-key" title={sha}>{sha.slice(0, 8)}</code> : 'Unknown';
}

function Review({ row }) {
  const run = row.review;
  if (!run) return null;
  const web = row.id === 'platform' || row.id === 'books';
  const waiting = run.status === 'waiting';
  const failed = run.status === 'completed' && run.conclusion !== 'success';
  return <div className="con-proof-review">
    {waiting && row.status !== 'MIXED' && 'An authorised owner must review the destinations on GitHub. '}
    {failed && 'This run did not finish successfully. '}
    {web && !failed ? 'Web approval covers the files listed in the run. Publishing is a separate step. ' : null}
    <a className="con-link" href={run.url} target="_blank" rel="noreferrer">
      {failed ? 'Inspect unsuccessful run' : web ? 'Open web review' : 'Open release run'} <ExternalLink size={14} aria-hidden="true" />
    </a>
  </div>;
}

function affectedSites(row, target) {
  if (row.status === 'UNCHANGED' || (!target && row.status !== 'FAULT')) return null;
  const sites = row.hosts.filter(host => row.status === 'FAULT'
    ? ['ASSET', 'WRONG_APP'].includes(host.status) : host.status !== 'OK' || host.sha !== target);
  if (!sites.length) return null;
  return <strong>Check {sites.map(site => site.name).join(', ')}. </strong>;
}

function nextStep(row, target) {
  if (row.status === 'UNCHANGED') return 'An owner left this out of the plan. Its installed version may still be unknown.';
  if (row.status === 'FAILED' || row.status === 'FAULT') return 'Keep the issue open. Give the time and affected task to the engineer on duty. Retest after the fix.';
  if (row.status === 'CHECKED') return 'A team member recorded the task result. Check the time and notes below before relying on it.';
  if (row.id === 'consoleService' && row.status === 'UNKNOWN') return 'The Console page can load while the service version is unknown. Ask Engineering to confirm the running version before announcing the update.';
  if (row.id === 'consoleService' && row.status === 'DIFFERENT') return 'The staff service is on a different version. Ask the release owner whether only the page should change. Verify sign-in and the duty schedule before announcing the update.';
  if (row.id === 'connector') return AREAS.connector[1];
  if (row.status === 'CHECK') return AREAS[row.id][1];
  if (row.status === 'MIXED') return mixedAdvice(row, target);
  if (row.status === 'DIFFERENT') return 'Ask the release owner whether this part should change. Verify the planned version before publishing.';
  return 'Ask Engineering to confirm the version directly. A missing check does not prove an outage.';
}

export default function ReleaseEvidence({ evidence, me, act, loading }) {
  const [ask, setAsk] = useState(null);
  if (!evidence) return <div id="publication-heading" tabIndex={-1}>
    <Notice>Publication details are unavailable. Ask Engineering to verify each site before announcing a release.</Notice>
  </div>;
  const { target, rows, status, preview } = evidence;
  const engineer = ['OWNER', 'ENGINEER'].includes(me.role);
  const owner = me.role === 'OWNER';
  const waiting = rows.find(r => r.review?.status === 'waiting' && !r.matched && r.status !== 'UNCHANGED');
  const priority = publicationAlerts(evidence)[0]?.row || waiting || rows.find(r => !r.matched && r.status !== 'UNCHANGED');
  const summary = platformSummary(evidence);
  const recordingPlan = ask && ['INCLUDE', 'UNCHANGED'].includes(ask.result);
  const check = recordingPlan ? 'PLAN' : ask?.row.id === 'website' ? 'PUBLIC_SITE' : 'SIGNED_IN';
  return <section className="con-proof" aria-labelledby="publication-heading">
    <div className="con-proof-top">
      <h2 id="publication-heading" tabIndex={-1}>What customers can use</h2>
      <Badge status={status} />
      {preview && <Pill>Practice data</Pill>}
    </div>
    <p>Target version <Version sha={target} />. {summary && <strong>{summary}</strong>}{' '}
      {status === 'PARTIAL' ? 'Only part of this release is confirmed. Keep the release open.' :
        status === 'FAILED' ? 'A check failed. Alert the engineer on duty before proceeding.' :
        status === 'CHECKED' ? 'The team has recorded checks for the planned changes.' :
        status === 'CHECK' ? 'The planned versions match. The team still needs to try the changed tasks.' :
        'Wait for evidence before telling customers the release is complete.'}
    </p>
    {priority && <div className="con-proof-next">
      {affectedSites(priority, target) || <strong>{AREAS[priority.id][0]} · </strong>}{nextStep(priority, target)}
      <Review row={priority} />
      {waiting && waiting.review.url !== priority.review?.url && <Review row={waiting} />}
    </div>}
    <p className="con-proof-help">Open a row to check the live version and next step. A sign-in screen alone cannot confirm that a task works. <a href="/log" className="con-link">View recent decisions</a></p>
    {rows.map(row => {
      const [name, task, recovery] = AREAS[row.id];
      const pick = result => setAsk({ result, row, target, name, task });
      return <details key={row.id} className="con-proof-row">
        <summary><span className="con-proof-columns">
          <span className="con-proof-name"><ChevronDown size={16} aria-hidden="true" />{name}</span>
          <span className="con-proof-live">{row.id === 'consoleService' && !row.live
            ? 'Sign-in and schedules' : <>Live · {row.status === 'MIXED' ? 'Multiple' : <Version sha={row.live} />}</>}</span>
          <Badge status={row.status} />
          <span className="con-proof-time">{row.checkedAt ? <>Checked <When at={row.checkedAt} /></> : row.status === 'UNCHANGED' ? 'Outside this release' : row.id === 'connector' ? 'Office check needed' : row.id === 'consoleService' ? 'Ask Engineering to verify' : 'Check time unknown'}</span>
        </span></summary>
        <div className="con-proof-body">
          <p>{nextStep(row, target)}</p>
          {row !== priority && row !== waiting && <Review row={row} />}
          {row.hosts.length > 0 && <ul aria-label={name + ' addresses'}>{row.hosts.map(host => <li key={host.id}>
            <a className="con-link" target="_blank" rel="noreferrer" href={host.url}>{host.name} <ExternalLink size={14} aria-hidden="true" /></a>
            <span><Version sha={host.sha} /> · {HOST[host.status] || (target ? host.sha === target ? 'Matches target' : 'Different version' : 'Target unknown')}</span>
          </li>)}</ul>}
          <p><strong>If something goes wrong</strong> · {recovery}</p>
          {row.history.length > 0 && <ol aria-label={name + ' decisions'}>{row.history.map((event, i) =>
            <li key={i}><strong>{OUTCOME[event.result]}</strong> · {event.actor} · {exact(event.at)}<br />{event.note}</li>)}</ol>}
          {!engineer && <p>View only. An engineer records task results. Only the owner can change the release plan.</p>}
          <div className="con-proof-actions">
            {engineer && row.matched && <>
              <button className="ui-btn ui-btn-secondary" disabled={loading} onClick={() => pick('PASSED')}>Record a pass</button>
              <button className="ui-btn ui-btn-secondary" disabled={loading} onClick={() => pick('FAILED')}>Record a failure</button>
            </>}
            {owner && row.canLeave && <button className="ui-btn ui-btn-secondary" disabled={loading} onClick={() => pick(row.status === 'UNCHANGED' ? 'INCLUDE' : 'UNCHANGED')}>{row.status === 'UNCHANGED' ? 'Include in plan' : 'Leave unchanged'}</button>}
          </div>
        </div>
      </details>;
    })}
    {ask && <ReasonDialog title={OUTCOME[ask.result] + ' · ' + ask.name}
      lede={(recordingPlan ? 'This changes which checks are expected for this version. It does not approve or publish anything.' :
        (check === 'SIGNED_IN' ? 'Confirm you signed in and tried the task. ' : '') + ask.task) + ' This adds a permanent entry visible to the Console team. Leave out names, passwords and customer data.'}
      label={recordingPlan ? 'Why is the plan changing?' : 'Which task did you try and what happened?'}
      confirm={recordingPlan ? 'Save plan decision' : check === 'SIGNED_IN' ? 'Save signed-in result' : 'Save website result'}
      onClose={() => setAsk(null)} onConfirm={note => act.through(() => api.recordReleaseCheck({
        target: ask.target, destination: ask.row.id, observation: ask.row.observation, result: ask.result, note, check,
      }), 'Saved to the release history.')} />}
  </section>;
}
