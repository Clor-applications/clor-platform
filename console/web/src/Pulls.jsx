import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';

import { api } from './api';
import { ConfirmDialog, Notice, PageHead, Pill, ReasonDialog, When, useAction } from './kit';
import { useStatusCheck } from './useStatusCheck';
import './pulls.css';
import { MARK } from './releaseMarks';
import useTargetFocus from './useTargetFocus';

const WRITER = { AGENT: 'Agent', DEPENDABOT: 'Dependabot', PERSON: 'Person' };
const CHECKS = { GREEN: ['ok', 'Passing'], RED: ['bad', 'Failing'], RUNNING: ['warn', 'Running'], NONE: ['none', 'No result'] };
const rank = (role) => ['VIEWER', 'ENGINEER', 'OWNER'].indexOf(role);

function nextStep(p, owner) {
  if (!p.base || !p.headSha || !p.baseSha) return 'The versions could not be verified. Refresh and ask engineering to check GitHub if this continues.';
  if (p.draft) return 'The author is still preparing this change. Ask what remains before review. Passing tests do not remove draft status.';
  if (p.cannotMerge) return p.cannotMerge;
  if (p.base !== 'main') return 'Ask the author to confirm the destination before proceeding.';
  return owner ? 'Read the changes and review decisions on GitHub before merging. Merging does not publish to clients.'
    : 'Ask the owner to review this version on GitHub. Check Releases separately to find out what clients can use.';
}

function matches(p, query, group) {
  if (group === 'draft' && !p.draft) return false;
  if (group === 'dependent' && (!p.base || p.base === 'main')) return false;
  if (group === 'failed' && p.checks !== 'RED') return false;
  if (group === 'running' && p.checks !== 'RUNNING') return false;
  if (/^#?\d+$/.test(query)) return String(p.number) === query.replace('#', '');
  return [p.title, p.author, p.base, p.branch].some(value => value?.toLowerCase().includes(query));
}

/*
 * The review desk: every open pull request, who wrote it, whether its checks
 * pass and what it touches. Nothing is edited here; a change to code is a
 * pull request on GitHub.
 */
export default function Pulls({ me }) {
  const { data, error, loading, reload, validUntil } = useStatusCheck(api.pulls);
  const act = useAction(reload, validUntil);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [reviewError, setReviewError] = useState('');
  useTargetFocus('proposal-recheck', Boolean(reviewError));
  const current = !reviewError && Boolean(data?.reachable && data.github !== false && !error && !loading);
  const pulls = data?.pulls || [];
  const filtered = pulls.filter(p => matches(p, query.trim().toLowerCase(), group));
  const connected = me.github?.connected === true;
  const requested = Number(new URLSearchParams(window.location.search).get('pull'));
  const target = Number.isSafeInteger(requested) && requested > 0 ? requested : null;
  const [selection, setSelection] = useState({ target: null, open: null });
  const open = selection.target === target ? selection.open : target;
  const [closing, setClosing] = useState(null);
  const [merging, setMerging] = useState(null);
  async function confirm(change, done) {
    try {
      await act.through(change, done);
    } catch (err) {
      if (![0, 404, 409, 502, 503].includes(err.status)) throw err;
      setReviewError(err.message + (closing && (!err.status || err.status >= 500)
        ? ' Check GitHub for your comment before posting it again.' : ''));
    }
  }
  const engineer = rank(me.role) >= 1;
  const owner = rank(me.role) >= 2;
  useTargetFocus(target ? `pull-trigger-${target}` : null, filtered.some(p => p.number === target));

  return (
    <>
      <PageHead title="Pull requests">
        <button type="button" id="proposal-recheck" className="ui-btn ui-btn-secondary"
          onClick={() => { setReviewError(''); setMerging(null); setClosing(null); reload(); }} disabled={loading || Boolean(act.busy)}>
          <RefreshCw size={16} aria-hidden="true" />
          <span>{loading && data ? 'Checking…' : 'Check again'}</span>
        </button>
      </PageHead>
      {error && data ? <Notice tone="bad">Previous results only. {error.message}</Notice> : null}
      {error && !data && !loading ? <ListMessage error title="Couldn’t load pull requests" onAction={reload}>{error.message}</ListMessage> : null}
      {reviewError && <Notice tone="bad">{reviewError} Select <strong>Check again</strong> to review the latest information.</Notice>}
      {!reviewError && act.error ? <Notice tone="bad">{act.error}</Notice> : null}
      {!reviewError && act.done ? <Notice tone="ok">{act.done}</Notice> : null}
      {data && data.github === false ? <Notice>GitHub is not connected to the Console yet, so there are no pull requests to show.</Notice> : null}
      {data && data.github !== false && !data.reachable ? <Notice>GitHub could not be reached. {data.checkedAt ? 'This is the list as it was when last checked.' : 'There is no list to show yet.'}</Notice> : null}
      {!data && loading ? <ListSkeleton label="Loading pull requests…" /> : null}
      {data && data.pulls.length === 0 && data.reachable && data.github !== false ? <ListMessage empty title="No pull requests are open." /> : null}
      {current && target && !pulls.some(p => p.number === target) && <Notice>#{target} is no longer on the open list. Check its history on GitHub before reporting a result.</Notice>}
      {pulls.length > 0 && <>
        <div className="con-proposal-filters">
          <label>Find a proposal<input type="search" className="con-input" placeholder="Number, title or author"
            value={query} onChange={e => setQuery(e.target.value)} /></label>
          <label>Show<select className="con-input" value={group} onChange={e => setGroup(e.target.value)}>
            <option value="all">All proposals</option>
            <option value="draft">Drafts</option>
            <option value="dependent">Other destinations</option>
            <option value="failed">Failing checks</option>
            <option value="running">Running checks</option>
          </select></label>
          <span role="status">{filtered.length} of {pulls.length} · {current ? 'Checked' : 'Last result'} <When at={data.checkedAt} /></span>
        </div>
        {!filtered.length && <p>No matching proposals. <button type="button" className="ui-btn ui-btn-secondary" onClick={() => { setQuery(''); setGroup('all'); }}>Clear filters</button></p>}
      </>}
      {filtered.length ? (
        <div className="con-table-wrap">
          <table className="con-table con-pulls">
            <thead>
              <tr><th scope="col">Pull request</th><th scope="col">Written by</th><th scope="col">Checks</th><th scope="col" className="con-num-col">Size</th><th scope="col">Touches</th><th scope="col">Last push</th></tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const isOpen = open === p.number;
                const [tone, word] = current ? CHECKS[p.checks] || CHECKS.NONE : ['none', 'Unconfirmed'];
                const outside = Boolean(p.base && p.base !== 'main');
                const parent = isOpen && outside && pulls.find(other => !other.crossRepository &&
                  other.number !== p.number && other.branch === p.base && other.headSha === p.baseSha);
                const actionable = current && connected && engineer && p.headSha && p.base && p.baseSha;
                return (
                  <React.Fragment key={p.number}>
                    <tr>
                      <td>
                        <button type="button" className="con-expand" aria-expanded={isOpen} aria-controls={`pull-${p.number}`} id={`pull-trigger-${p.number}`} onClick={() => setSelection({ target, open: isOpen ? null : p.number })}>
                          {isOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                          <span className="con-num">#{p.number}</span>
                          <span className="con-pull-title">{p.title}{outside && <small>Separate review</small>}</span>
                          {p.draft ? <Pill>Draft</Pill> : null}
                        </button>
                      </td>
                      <td data-caption="Written by"><span>{WRITER[p.writtenBy]}<span className="con-quiet"> {p.author}</span></span></td>
                      <td data-caption="Checks"><span><Pill tone={tone}>{word}</Pill>{current && p.fullTests && <span className="con-quiet"> Full tests requested</span>}</span></td>
                      <td data-caption="Size" className="con-num-col"><span>{p.changedFiles} {p.changedFiles === 1 ? 'file' : 'files'}<span className="con-quiet"> +{p.additions} −{p.deletions}</span></span></td>
                      <td data-caption="Touches"><span>{p.filesTruncated && <Pill tone="warn">Partial list</Pill>}{p.marks.length ? <span className="con-marks">{p.marks.map((m) => <Pill key={m} tone="warn">{MARK[m]}</Pill>)}</span> : !p.filesTruncated && <span className="con-quiet">Nothing marked</span>}</span>{p.marks.includes('AI_WORKSPACE') && <p className="con-quiet">Check company opt-in, the Ops switch and draft review before release. Verify recording consent and WhatsApp settings for support channels.</p>}</td>
                      <td data-caption="Last push"><span><When at={p.pushedAt} /></span></td>
                    </tr>
                    {isOpen ? (
                      <tr id={`pull-${p.number}`} className="con-detail-row">
                        <td colSpan={6}>
                          <div className="con-detail">
                            <h3 className="con-h3">What happens next</h3>
                            <p>{current ? nextStep(p, owner) : 'Check again before acting. The current status is unconfirmed.'}</p>
                            {p.filesTruncated && <p>Console shows {p.files.length} of {p.changedFiles} files. Other parts of CLOR may be affected. Ask the owner to review all files on GitHub before merging.</p>}
                            {outside && <p>{parent
                              ? <>This change builds on another proposal. <a className="con-link" href={`/pulls?pull=${parent.number}`}>Review #{parent.number} first</a>.</>
                              : <>The destination is <code>{p.base}</code>. Ask the author which change needs review first.</>}
                              {' '}An owner can merge here only when the destination is main, the team’s shared code.</p>}
                            {current && p.checks === 'RED' && <p>Send #{p.number} and the failed check name to {p.author}.</p>}
                            {current && !engineer && <p>Viewer access lets you read and share the proposal number. An owner handles merging.</p>}
                            {current && engineer && !connected && <p>For changes, connect your own GitHub account in <a className="con-link" href="/sign-in">Your sign-in</a>.</p>}
                            <p><a className="con-link" href={p.url} target="_blank" rel="noreferrer">Open on GitHub</a> to check reviews and individual test results.</p>
                            {actionable ? (
                              <div className="con-row-actions">
                                {owner && p.base === 'main' && p.cannotMerge === null ? <button type="button" className="ui-btn con-btn-primary ui-btn-sm" disabled={Boolean(act.busy)} onClick={() => setMerging(p)}>Merge</button> : null}
                                {!p.fullTests ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={Boolean(act.busy)} onClick={() => act.run(`tests-${p.number}`, () => api.pullFullTests(p), `Full tests requested for #${p.number}. Check GitHub for progress.`)}>Run full tests</button> : null}
                                <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" disabled={Boolean(act.busy)} onClick={() => setClosing(p)}>Close</button>
                              </div>
                            ) : null}
                            <details className="con-proposal-files">
                              <summary>Version, description and files</summary>
                              <p>From <code>{p.branch}</code> · {p.headSha?.slice(0, 8) || 'Unknown version'} to <code>{p.base || 'Unknown destination'}</code> · {p.baseSha?.slice(0, 8) || 'Unknown version'}</p>
                              <p>Opened <When at={p.createdAt} /></p>
                              {p.body ? <p className="con-body">{p.body}</p> : null}
                              <h3 className="con-h3">Files{p.filesTruncated ? ` (${p.files.length} of ${p.changedFiles})` : ''}</h3>
                              <ul className="con-files">{p.files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
                            </details>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {merging && current ? (
        <ConfirmDialog title={`Merge #${merging.number} into main?`} lede={<span className="con-proposal-confirm">{`Version ${merging.headSha.slice(0, 8)} of “${merging.title}” will join the shared code. Publishing to clients is a separate decision. You cannot undo this here.`}</span>} confirm="Merge pull request" cancel="Keep it open" onClose={() => setMerging(null)} onConfirm={() => confirm(() => api.pullMerge(merging), `#${merging.number} is merged.`)} />
      ) : null}
      {closing && current ? (
        <ReasonDialog title={`Close #${closing.number}`} lede={<span className="con-proposal-confirm">{`"${closing.title}" is closed without merging. The reason is posted on the pull request.`}</span>} label="Why" confirm="Close pull request" danger onClose={() => setClosing(null)} onConfirm={(reason) => confirm(() => api.pullClose(closing, reason), `#${closing.number} is closed.`)} />
      ) : null}
    </>
  );
}
