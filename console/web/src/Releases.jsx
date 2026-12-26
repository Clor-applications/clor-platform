import ReleaseEvidence from './ReleaseEvidence';
import { MARK } from './releaseMarks';
import React, { useEffect, useState } from 'react';
import { Activity, ExternalLink, History } from 'lucide-react';

import { api } from './api';
import { useStatusCheck } from './useStatusCheck';
import { ConfirmDialog, Loading, Notice, PageHead, Pill, ReasonDialog, When, useAction } from './kit';
import useTargetFocus from './useTargetFocus';

const can = (me, need) => ['VIEWER', 'ENGINEER', 'OWNER'].indexOf(me.role) >= ['VIEWER', 'ENGINEER', 'OWNER'].indexOf(need);
const RUN_TONE = { success: 'ok', failure: 'bad', cancelled: 'none' };
const RUN_WORD = { queued: 'Queued', in_progress: 'Running', waiting: 'Waiting for approval', success: 'Finished', failure: 'Failed', cancelled: 'Cancelled' };
const runWord = (r) => RUN_WORD[r.status === 'completed' ? r.conclusion : r.status] || r.status;

function Steps({ runId }) {
  const [steps, setSteps] = useState(null);
  useEffect(() => {
    let live = true;
    const load = () => api.runSteps(runId).then(
      (d) => live && setSteps(d.reachable === false ? null : d.steps),
      () => live && setSteps(null),
    );
    load();
    const t = setInterval(load, 8000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [runId]);
  if (!steps?.length) return null;
  return (
    <ol className="con-run-steps">
      {steps.map((s, i) => (
        <li key={`${s.name}-${i}`} data-state={s.status === 'completed' ? s.conclusion : s.status}>
          <span>{s.name}</span>
          <span className="con-quiet">{s.status === 'completed' ? (s.conclusion === 'success' ? 'Done' : s.conclusion === 'skipped' ? 'Skipped' : 'Failed') : s.status === 'in_progress' ? 'Running' : 'Waiting'}</span>
        </li>
      ))}
    </ol>
  );
}

export default function Releases({ me, go }) {
  const { data, error, expired, loading, reload, validUntil } = useStatusCheck(api.releases);
  const act = useAction(reload, validUntil);
  const [ask, setAsk] = useState(null);
  const [reviewNotice, setReviewNotice] = useState(null);
  async function confirm(change, done) {
    setReviewNotice(null);
    try {
      await act.through(change, done);
    } catch (failure) {
      if (!['REVIEW_CHANGED', 'RELEASE_UNCONFIRMED'].includes(failure.code)) throw failure;
      setAsk(null);
      setReviewNotice(failure);
      await reload();
    }
  }
  const uncertain = [act.errorCode, reviewNotice?.code].includes('RELEASE_UNCONFIRMED');
  const params = new URLSearchParams(window.location.search);
  const hasRunLink = params.has('run');
  const rawRun = params.get('run');
  const requestedRun = params.getAll('run').length === 1 && /^[1-9]\d*$/.test(rawRun) && Number.isSafeInteger(Number(rawRun)) ? Number(rawRun) : null;
  const requestedTag = params.get('release');
  const showLive = params.get('live') === '1';
  const publication = !hasRunLink && !requestedTag && !showLive && params.get('focus') === 'publication';
  const target = Number.isSafeInteger(requestedRun) && requestedRun > 0 ? `release-run-${requestedRun}`
    : showLive ? 'release-live' : requestedTag ? `release-tag-${requestedTag}` : publication ? 'publication-heading' : null;
  const active = data?.runs.filter(r => r.status !== 'completed') || [];
  const linkedRun = data?.runs.find(r => r.id === requestedRun);
  // A link to an older, finished or missing run must never select another approval.
  const running = hasRunLink ? active.find(r => r.id === requestedRun) : active[0];
  const others = active.filter(r => r !== running);
  useTargetFocus(target, Boolean(linkedRun || ((showLive || publication) && data) || data?.history?.some(({ tag }) => tag === requestedTag)));

  /* While something is running, look again every ten seconds. */
  const moving = !error && !loading && data && ['BUSY', 'TESTS_RUNNING'].includes(data.next);
  useEffect(() => {
    if (!moving) return undefined;
    const t = setInterval(reload, 10000);
    return () => clearInterval(t);
  }, [moving, reload]);

  if (!data && loading) return <><PageHead title="Releases" /><Loading /></>;
  if (!data || error) return <><PageHead title="Releases" />
    {uncertain && <Notice tone="bad">{reviewNotice?.message || act.error}</Notice>}
    {expired ? <Notice>These release details are old. Refresh and review the latest version before making a decision.</Notice>
      : <Notice tone="bad">Could not check the current release. Check its status before starting another run.</Notice>}
    <button type="button" className="ui-btn ui-btn-secondary" disabled={loading} onClick={() => { setAsk(null); reload(); }}>Try again</button></>;

  const engineer = can(me, 'ENGINEER');
  const owner = can(me, 'OWNER');
  const primary =
    data.next === 'TESTS' && engineer ? { label: 'Run full tests', on: () => act.run('tests', () => api.runTests(data.head.sha), 'The full tests have started. Wait for the result on this version.') }
    : data.next === 'STAGE' && engineer ? { label: 'Stage', on: () => act.run('stage', () => api.stage(data.head.sha), 'Staging has started. An owner approves it before anything is built.') }
    : data.next === 'RELEASE' && owner && data.serving && data.staged?.revision
      ? { label: 'Release', on: () => setAsk({ kind: 'release', review: { sha: data.head.sha, serving: data.serving, staged: data.staged.revision } }) }
    : null;
  const destinations = data.pending.filter(p => p.runId === running?.id && p.canApprove).map(p => p.environment);
  const approvable = running?.status === 'waiting' && destinations.length > 0;
  const approvalValid = owner && data.reachable && approvable && running.id === ask?.id
    && JSON.stringify(ask.destinations) === JSON.stringify(destinations);
  // Retire the old prompt even if a later poll restores the original destination.
  if (ask?.kind === 'approve' && !approvalValid) setAsk({ kind: 'changed' });
  const NEXT_NOTE = {
    UNKNOWN: data.conflictingTag ? 'The release record and serving version disagree. Ask Engineering to check traffic and rollback history before starting another run.' : data.github === false ? 'GitHub is not connected. Ask the owner to check the connection before starting a release.' : 'GitHub or the hosting service could not be reached, so no step is offered. Ask the engineer on duty to check the connection.',
    NOTHING: 'No new run is suggested. Check the live versions below before confirming the release.',
    TESTS_RUNNING: 'The team is testing this version. Wait for the result before preparing a release.',
    TESTS: 'This version still needs a passing test result. Ask an engineer to check the tests before preparing a release.',
    STAGE: 'Tests passed. Stage checks the new service while customers stay on the current version. It can update the live database. An engineer or owner can request this step after reviewing the changes and recovery plan.',
    RELEASE: !data.serving ? 'We cannot confirm one live version for all customers. Ask Engineering to check who is using each version before releasing.' : owner ? 'A build is available. Check the staging run before requesting a release. An owner must approve the move.' : 'A build is available. Ask the owner to check the staging run before release.',
    BUSY: running?.status === 'waiting' ? 'A decision is pending. Check Release health to see which version customers are using.' : 'A release is running.',
  };

  return (
    <div className="con-releases">
      <PageHead title="Releases">
        <a className="ui-btn ui-btn-secondary ui-btn-sm" href="/release-health" onClick={(event) => {
          if (!go || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go('/release-health');
        }}><Activity size={15} aria-hidden="true" /> Release health</a>
        {go ? <a className="ui-btn ui-btn-secondary ui-btn-sm" href="/timeline?type=release" onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go('/timeline?type=release');
        }}><History size={15} aria-hidden="true" /> Change timeline</a> : null}
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}>Check again</button>
        {!uncertain && !hasRunLink && data.reachable && data.head?.sha && primary ? <button type="button" className="ui-btn con-btn-primary" onClick={primary.on} disabled={loading || Boolean(act.busy)}>{primary.label}</button> : null}
      </PageHead>
      {hasRunLink && !running && <Notice>{linkedRun
        ? 'This run has finished. Check Release health before reporting that clients are on the new version.'
        : 'The linked run could not be confirmed. Ask the release owner to check the number on GitHub.'} <a className="con-link" href="/releases">See current runs</a></Notice>}
      {ask?.kind === 'changed' && <Notice>The approval details changed. Check the current run and destinations again.</Notice>}
      {reviewNotice && <Notice tone="bad">{reviewNotice.message}</Notice>}
      {uncertain && <p className="con-quiet">Check the current run and past releases below. To start another request, first confirm the outcome with the owner, then reopen this page.</p>}
      {act.error ? <Notice tone="bad">{act.error}</Notice> : null}
      {!reviewNotice && act.done ? <Notice tone="ok">{act.done}</Notice> : null}

      <section className="con-section" aria-labelledby="rel-main">
        <h2 id="rel-main" className="con-h2">Proposed release</h2>
        <dl className="con-facts">
          <div><dt>Proposed version</dt><dd>{data.head ? <><code className="con-key">{data.head.short}</code> {data.head.message}</> : 'Unknown'}</dd></div>
          <div><dt>Full tests</dt><dd>{data.tests ? <><Pill tone={data.tests.status !== 'completed' ? 'warn' : data.tests.conclusion === 'success' ? 'ok' : 'bad'}>{data.tests.status !== 'completed' ? 'Running' : data.tests.conclusion === 'success' ? 'Passed' : 'Failed'}</Pill> <a className="con-link" href={data.tests.url} target="_blank" rel="noreferrer">Open the run</a></> : <Pill tone="warn">Not run</Pill>}</dd></div>
          <div><dt>Available build</dt><dd>{data.staged ? <><code className="con-key">{data.staged.revision}</code>, <When at={data.staged.createdAt} /></> : 'No'}</dd></div>
          <div id="release-live" tabIndex={-1}><dt>Live service</dt><dd>{data.serving ? <code className="con-key">{data.serving}</code> : 'Unknown'}</dd></div>
        </dl>
        <p className="con-quiet">{NEXT_NOTE[data.next]}</p>
      </section>

      {running ? (
        <section className="con-section" aria-labelledby="rel-running">
          <h2 id="rel-running" className="con-h2">Running now</h2>
          <div className="con-row con-row--split">
            <span id={`release-run-${running.id}`} tabIndex={-1}><strong>{running.kind} #{running.id}</strong> started by {running.actor}, <When at={running.at} /> <Pill tone="warn">{runWord(running)}</Pill></span>
            <span className="con-row-actions">
              {running.url ? <a className="con-link" href={running.url} target="_blank" rel="noreferrer">Open on GitHub</a> : null}
              {!uncertain && data.reachable && approvable && owner ? <button type="button" className="ui-btn con-btn-primary ui-btn-sm" disabled={loading || Boolean(act.busy)} onClick={() => setAsk({ kind: 'approve', id: running.id, destinations })}>Approve</button> : null}
            </span>
          </div>
          {running.status === 'waiting' && <p className="con-quiet">
            {data.reachable && approvable && owner ? 'Check the run number, steps and destination on GitHub before approving.'
              : 'Ask the designated owner to check this exact run on GitHub. Do not start another run while waiting.'}
          </p>}
          <Steps key={running.id} runId={running.id} />
        </section>
      ) : null}

      {others.length > 0 && <section className="con-section" aria-labelledby="rel-active">
        <h2 className="con-h2" id="rel-active">Other active runs</h2>
        <ul className="con-list">{others.map(run => <li className="con-row" key={run.id}>
          <a className="con-link" href={`/releases?run=${run.id}`}>{run.kind} #{run.id}</a>
          <Pill tone="warn">{runWord(run)}</Pill>
        </li>)}</ul>
      </section>}
      <ReleaseEvidence evidence={data.evidence} me={me} act={act} loading={loading || uncertain} />

      <section className="con-section" aria-labelledby="rel-waiting">
        <h2 id="rel-waiting" className="con-h2">Waiting to release{data.waiting?.since ? <span className="con-quiet con-h2-note"> since {data.waiting.since}</span> : null}</h2>
        {!data.waiting?.since ? <p>Could not compare with the last release. Refresh and ask the owner to check GitHub before proceeding.</p>
          : data.waiting.complete && data.waiting.empty ? <p className="con-quiet">No additional changes since the release record.</p> : (
          <>
            {!data.waiting.complete ? <p><strong>Partial list.</strong> Some changes may be missing. Ask the owner to check the full comparison on GitHub before release.</p>
              : !data.waiting.pulls.length && <p>Changes found without a proposal number. Ask the owner to compare the two versions on GitHub before release.</p>}
            {data.waiting.marks.length ? <p className="con-marks">Areas found  {data.waiting.marks.map((m) => <Pill key={m} tone="warn">{MARK[m]}</Pill>)}</p> : null}
            {data.waiting.pulls.length > 0 && <ul className="con-list">
              {data.waiting.pulls.map((p) => <li key={p.number} className="con-row"><span className="con-num">#{p.number}</span><span>{p.title}</span></li>)}
            </ul>}
          </>
        )}
      </section>

      <section className="con-section" aria-labelledby="rel-back">
        <h2 id="rel-back" className="con-h2">Roll back</h2>
        <p className="con-quiet">Moves every customer to an earlier version of the API. It does not undo a database change.</p>
        <ul className="con-list">
          {data.revisions.map((r) => (
            <li key={r.name} className="con-row con-row--split">
              <span><code className="con-key">{r.name}</code>{r.tag ? <span className="con-quiet"> {r.tag}</span> : null} <span className="con-quiet"><When at={r.createdAt} /></span> {r.serving ? <Pill tone="ok">Live now</Pill> : null}</span>
              {!uncertain && !hasRunLink && !r.serving && engineer && data.reachable && data.serving && data.github !== false ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading || Boolean(act.busy) || active.length > 0} onClick={() => setAsk({ kind: 'rollback', revision: r.name, serving: data.serving })}>Roll back to this</button> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="con-section" aria-labelledby="rel-history">
        <h2 id="rel-history" className="con-h2">Past releases</h2>
        {data.history.length === 0 ? <p className="con-quiet">None recorded yet.</p> : (
          <div className="con-table-wrap">
            <table className="con-table">
              <thead><tr><th scope="col">Release</th><th scope="col">By</th><th scope="col">When</th><th scope="col">Note</th></tr></thead>
              <tbody>{data.history.map((h) => <tr key={h.tag} id={`release-tag-${h.tag}`} tabIndex={-1}><td data-caption="Release"><code className="con-key">{h.tag}</code></td><td data-caption="By">{h.by}</td><td data-caption="When"><When at={h.at} /></td><td data-caption="Note">{h.message}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        {data.runs.filter((r) => r.status === 'completed').length ? (
          <>
            <h3 className="con-h3">Runs from the Console</h3>
            <ul className="con-list">
              {data.runs.filter((r) => r.status === 'completed').map((r) => (
                <li key={r.id} className="con-row con-row--split" id={`release-run-${r.id}`} tabIndex={-1}>
                  <span>{r.kind}: {r.title} <Pill tone={RUN_TONE[r.conclusion] || 'none'}>{runWord(r)}</Pill></span>
                  <span className="con-quiet">{r.actor}, <When at={r.at} /> <a className="con-link con-link--icon" href={r.url} target="_blank" rel="noreferrer" aria-label="Open this run on GitHub"><ExternalLink size={14} aria-hidden="true" /></a></span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      {ask?.kind === 'release' ? (
        <ReasonDialog title={`Release ${data.head.short}`} lede={`Customers move from ${data.serving} to ${data.staged.revision}. An owner must approve the run. Check the web app and website separately afterwards. They can remain on an older version.`} label="What is in this release" confirm="Release" onClose={() => setAsk(null)} onConfirm={(reason) => confirm(() => api.release(reason, ask.review), 'GitHub accepted the release request. Ask the designated owner to review the exact run and destinations before approval.')} />
      ) : null}
      {ask?.kind === 'approve' && approvalValid ? (
        <ConfirmDialog title="Approve this run?" lede={`Run #${ask.id} will continue for ${ask.destinations.join(', ')}. Check the steps and recovery plan on GitHub first. Staging can change the live database. A release or rollback can move customers to another version. This approval cannot be undone here.`} confirm="Approve run" cancel="Not yet" onClose={() => setAsk(null)} onConfirm={() => confirm(() => api.approve(ask.id, ask.destinations), 'Approval recorded. Check the run for progress and any remaining decisions.')} />
      ) : null}
      {ask?.kind === 'rollback' ? (
        <ReasonDialog title="Roll back the API" lede={`Every customer moves from ${data.serving} to ${ask.revision}. A database change made since then stays as it is. The web app and website stay as they are. Ask the owner to confirm the earlier service still works with them.`} label="Why" confirm="Roll back" danger onClose={() => setAsk(null)} onConfirm={(reason) => confirm(() => api.rollback(ask.revision, reason, ask.serving), 'GitHub accepted the rollback request. Check the run for approval and verify the live version afterwards.')} />
      ) : null}
    </div>
  );
}
