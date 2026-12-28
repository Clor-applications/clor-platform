import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, api } from './api';
import { GuardProvider } from './kit';
import Audit from './Audit';
import Pulls from './Pulls';
import Releases from './Releases';
import YourSignIn from './YourSignIn';
import App from './App';

vi.mock('./api', async (orig) => {
  const real = await orig();
  return { ...real, api: Object.fromEntries(Object.keys(real.api).map((k) => [k, vi.fn()])) };
});

/* jsdom has no <dialog> behaviour of its own. */
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  Object.values(api).forEach((f) => f.mockReset());
  api.notifications.mockResolvedValue({ events: [], incomplete: false });
});

const releases = (over = {}) => ({
  reachable: true,
  next: 'STAGE',
  head: { sha: 'c5fbc8eb', short: 'c5fbc8e', message: 'Merge pull request #269', date: new Date().toISOString() },
  tests: { status: 'completed', conclusion: 'success', url: 'https://github.example/run', at: new Date().toISOString() },
  staged: null,
  serving: 'clor-api-00131-abc',
  waiting: { pulls: [{ number: 269, title: 'Web guidelines fixes' }], commits: 2, marks: ['MIGRATION'], since: 'rel-8a8ed97', complete: true },
  revisions: [{ name: 'clor-api-00131-abc', createdAt: new Date().toISOString(), tag: 'rel-8a8ed97', serving: true }, { name: 'clor-api-00127-622', createdAt: new Date().toISOString(), tag: 'rel-70e780f', serving: false }],
  runs: [],
  pending: [],
  history: [],
  ...over,
});
const show = (ui) => render(<GuardProvider>{ui}</GuardProvider>);

it('retries a failed audit load, pages through it and reverses the full timeline', async () => {
  const user = userEvent.setup();
  const events = Array.from({ length: 21 }, (_, id) => ({
    id, who: 'Engineer', action: 'RELEASE_STAGED', target: 'build-' + id, at: new Date(Date.now() - id * 60000).toISOString(),
  }));
  api.audit.mockRejectedValueOnce(new Error('Service unavailable')).mockResolvedValueOnce({ events });
  render(<Audit />);
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  expect(screen.getByText('build-20')).toBeTruthy();
  expect(screen.getByRole('table', { name: 'Audit entries' })).toHaveFocus();
  expect(screen.queryByText('build-0')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'When' }));
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('build-20');
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
});

it('previews the visible audit entries in their sorted order and closes back to the selected row', async () => {
  const user = userEvent.setup();
  const at = new Date().toISOString();
  api.audit.mockResolvedValue({ events: [
    { id: 0, who: 'Operator', action: 'PR_MERGED', target: '#21', at },
    { id: 1, who: 'Reviewer', action: 'PR_MERGED_FAILED', target: '#20', at, detail: { error: 'Open checks' } },
  ] });
  render(<Audit />);
  await user.click(await screen.findByRole('button', { name: 'When' }));
  const opener = screen.getByRole('button', { name: /#20/ });
  await user.click(opener);
  const panel = within(await screen.findByRole('dialog', { name: 'Audit entry' }));
  expect(panel.getByText('Open checks')).toBeTruthy();
  expect(panel.getByRole('button', { name: 'Previous record' })).toBeDisabled();
  await user.click(panel.getByRole('button', { name: 'Next record' }));
  expect(panel.getByText('#21')).toBeTruthy();
  expect(panel.getByRole('button', { name: 'Next record' })).toBeDisabled();
  expect(panel.getByRole('button', { name: 'Previous record' })).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(panel.getByText('#20')).toBeTruthy();
  expect(panel.getByRole('button', { name: 'Next record' })).toHaveFocus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(opener).toHaveFocus());
  expect(api.audit).toHaveBeenCalledTimes(1);
});

it('searches the audit log and filters to failed actions', async () => {
  const user = userEvent.setup();
  const at = new Date().toISOString();
  api.audit.mockResolvedValue({ events: [
    { id: '1', who: 'Operator', at, action: 'RELEASE_STAGED', target: 'rel-012abcd', reason: 'Scheduled release' },
    { id: '2', who: 'Operator', at, action: 'PR_MERGED_FAILED', target: '#182', reason: 'Required checks' },
    { id: '3', who: 'Operator', at, action: 'RELEASE_CHECK', target: 'a'.repeat(40), detail: { destination: 'platform', result: 'FAILED' } },
    { id: '4', who: 'Operator', at, action: 'RELEASE_CHECK', target: 'a'.repeat(40), detail: { destination: 'api', result: 'PASSED' } },
  ] });
  render(<Audit />);
  await screen.findByText('Scheduled release');
  await user.click(screen.getByRole('checkbox', { name: 'Failed actions only' }));
  expect(screen.queryByText('Scheduled release')).toBeNull();
  expect(screen.getByText('Platform apps · Task failed')).toBeVisible();
  expect(screen.queryByText('Shared service · Task passed')).toBeNull();
  expect(screen.getByText('#182')).toBeTruthy();
  await user.type(screen.getByRole('searchbox', { name: /Search loaded audit entries/ }), 'no matches');
  expect(screen.getByText('No matching audit entries.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(screen.getByText('Scheduled release')).toBeTruthy();
});

describe('Releases', () => {
  it.each([
    [null, /could not compare with the last release/i],
    [{ since: 'rel-123', complete: false, pulls: [], marks: [] }, /partial list/i],
    [{ since: 'rel-123', complete: true, pulls: [], marks: [] }, /changes found without a proposal number/i],
    [{ since: 'rel-123', complete: true, empty: true, pulls: [], marks: [] }, /no additional changes/i],
  ])('explains the comparison to a Viewer %j', async (waiting, message) => {
    api.releases.mockResolvedValue(releases({ waiting }));
    show(<Releases me={{ role: 'VIEWER' }} />);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Stage' })).toBeNull();
  });

  const evidence = {
    target: 'a'.repeat(40), status: 'PARTIAL',
    rows: [
      { id: 'api', status: 'CHECK', live: 'a'.repeat(40), matched: true, history: [], hosts: [], observation: '1'.repeat(64) },
      { id: 'platform', status: 'MIXED', live: null, history: [], review: { url: 'https://github.com/review/33', status: 'waiting' },
        hosts: [{ name: 'Ops Portal', id: 'ops', sha: 'b'.repeat(40), status: 'OK', url: 'https://ops.clor.in/' }] },
      { id: 'connector', status: 'UNKNOWN', live: null, canLeave: true, history: [], hosts: [], observation: '2'.repeat(64) },
    ],
  };
  it('shows the web review and scoped recovery steps to a viewer without offering changes', async () => {
    api.releases.mockResolvedValue(releases({ next: 'NOTHING', evidence }));
    const user = userEvent.setup();
    show(<Releases me={{ role: 'VIEWER' }} />);
    expect(await screen.findByText('Partial')).toBeVisible();
    expect(screen.getByText('Check Ops Portal.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open web review' })).toHaveAttribute('href', 'https://github.com/review/33');
    await user.click(screen.getByText('Platform apps', { selector: 'span' }));
    expect(screen.getByRole('link', { name: 'Ops Portal' })).toHaveAttribute('href', 'https://ops.clor.in/');
    expect(screen.getByText(/restore the previous approved platform build/)).toBeVisible();
    expect(screen.queryByText('Record a pass')).toBeNull();
    expect(screen.queryByText('Leave unchanged')).toBeNull();
  });
  it('keeps the Console service separate when the page matches but the older service cannot identify itself', async () => {
    const user = userEvent.setup();
    const page = { id: 'console', status: 'CHECKED', live: evidence.target, matched: true, history: [], hosts: [] };
    const oldResponse = releases({ next: 'NOTHING', evidence: { ...evidence, rows: [page], status: 'CHECKED' } });
    const real = await vi.importActual('./api');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => oldResponse })));
    try {
      const updated = await real.api.releases();
      expect(updated.evidence.status).toBe('PARTIAL');
      api.releases.mockResolvedValue(updated);
      show(<Releases me={{ role: 'VIEWER' }} />);
      expect(await screen.findByText('Console page', { selector: 'span' })).toBeVisible();
      await user.click(screen.getByText('Console service', { selector: 'span.con-proof-name' }));
      expect(screen.getAllByText(/service version is unknown/).length).toBeGreaterThan(0);
      expect(screen.getByText(/whether recovery succeeded/)).toBeVisible();
      expect(screen.queryByText('Record a pass')).toBeNull();
      const service = { id: 'consoleService', status: 'DIFFERENT', live: 'b'.repeat(40), matched: false, history: [], hosts: [] };
      const current = { ...oldResponse, evidence: { ...oldResponse.evidence, status: 'PARTIAL', consoleService: service } };
      fetch.mockResolvedValueOnce({ ok: true, json: async () => current });
      expect((await real.api.releases({ handover: true })).evidence.rows).toEqual([page, service]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('focuses customer checks and shows a mismatched app before a separate waiting review', async () => {
    window.history.replaceState({}, '', '/releases?focus=publication');
    try {
      const apiRow = { ...evidence.rows[0], matched: false, status: 'DIFFERENT', review: { status: 'waiting', url: 'https://github.com/review/44' } };
      api.releases.mockResolvedValue(releases({ evidence: { ...evidence, rows: [apiRow, evidence.rows[1]] } }));
      show(<Releases me={{ role: 'VIEWER' }} />);
      const heading = await screen.findByRole('heading', { name: 'What customers can use' });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByText('Check Ops Portal.')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Open release run' })).toHaveAttribute('href', 'https://github.com/review/44');
      expect(screen.getByRole('link', { name: 'Open web review' })).toBeVisible();
      expect(screen.queryByText('Office check needed')).toBeNull();
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('requires an explicit signed-in result and sends the observed version without a release operation', async () => {
    const user = userEvent.setup();
    api.releases.mockResolvedValue(releases({ next: 'NOTHING', evidence }));
    api.recordReleaseCheck.mockResolvedValue({ recorded: true });
    show(<Releases me={{ role: 'ENGINEER' }} />);
    await user.click(await screen.findByText('Shared service (API)'));
    await user.click(screen.getByRole('button', { name: 'Record a pass' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Confirm you signed in');
    await user.type(within(dialog).getByRole('textbox'), 'Opened the reader report');
    await user.click(within(dialog).getByRole('button', { name: 'Save signed-in result' }));
    expect(api.recordReleaseCheck).toHaveBeenCalledWith({ check: 'SIGNED_IN', target: evidence.target, destination: 'api', observation: '1'.repeat(64), note: 'Opened the reader report', result: 'PASSED' });
    expect(api.approve).not.toHaveBeenCalled();
    expect(api.release).not.toHaveBeenCalled();
    expect(screen.queryByText('Leave unchanged')).toBeNull();
  });


  it.each([['waiting', 80], ['in_progress', 81]])('hides approvals for %s with pending run %s', async (status, runId) => {
    api.runSteps.mockResolvedValue({ steps: [] });
    api.releases.mockResolvedValue(releases({ next: 'BUSY', runs: [{ id: 81, status }], pending: [{ runId, canApprove: true, environment: 'production' }] }));
    show(<Releases me={{ role: 'OWNER' }} />);
    await screen.findByText('Running now');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('requires a fresh review if a pending destination changes and then changes back', async () => {
    const user = userEvent.setup();
    api.runSteps.mockResolvedValue({ steps: [] });
    const waiting = environment => releases({ next: 'BUSY', runs: [{ id: 81, status: 'waiting' }],
      pending: [{ runId: 81, canApprove: true, environment }] });
    api.releases.mockResolvedValueOnce(waiting('production')).mockResolvedValueOnce(waiting('staging')).mockResolvedValue(waiting('production'));
    show(<Releases me={{ role: 'OWNER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('production');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/approval details changed/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.approve).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('production');
  });

  it('confirms only the destinations shown to the owner', async () => {
    const user = userEvent.setup();
    api.runSteps.mockResolvedValue({ steps: [] });
    api.approve.mockResolvedValue({ ok: true });
    api.releases.mockResolvedValue(releases({ next: 'BUSY', runs: [{ id: 81, status: 'waiting' }], pending: [
      { runId: 81, canApprove: true, environment: 'production' },
      { runId: 81, canApprove: false, environment: 'restricted' },
    ] }));
    show(<Releases me={{ role: 'OWNER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('production');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('restricted');
    expect(api.approve).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Approve run' }));
    expect(api.approve).toHaveBeenCalledWith(81, ['production']);
  });

  it('removes stale actions after an unsuccessful check and restores them after retry', async () => {
    const user = userEvent.setup();
    api.releases.mockResolvedValueOnce(releases()).mockRejectedValueOnce(Error('offline')).mockResolvedValue(releases());
    show(<Releases me={{ role: 'OWNER' }} />);
    await screen.findByRole('button', { name: 'Stage' });
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('button', { name: 'Stage' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Roll back to this' })).toBeNull();
    await user.click(retry);
    expect(await screen.findByRole('button', { name: 'Stage' })).toBeEnabled();
  });

  // protects=the one primary action is the next step for this person's role; fails_when=a Viewer is offered a step, an Engineer is offered Release, or the step does not match the state; no_claim=the API enforces roles itself; this is what the page offers
  it.each([
    ['TESTS', 'ENGINEER', 'Run full tests'],
    ['STAGE', 'ENGINEER', 'Stage'],
    ['RELEASE', 'OWNER', 'Release'],
    ['RELEASE', 'ENGINEER', null],
    ['STAGE', 'VIEWER', null],
    ['UNKNOWN', 'OWNER', null],
    ['NOTHING', 'OWNER', null],
  ])('when the next step is %s, a %s is offered %s', async (next, role, label) => {
    api.releases.mockResolvedValue(releases({ next, staged: next === 'RELEASE' ? { revision: 'clor-api-00132-new', tag: 'rel-c5fbc8e', createdAt: new Date().toISOString() } : null }));
    show(<Releases me={{ role }} />);
    await screen.findByRole('heading', { name: 'Proposed release' });
    const offered = ['Run full tests', 'Stage', 'Release'].filter((l) => screen.queryByRole('button', { name: l }));
    expect(offered).toEqual(label ? [label] : []);
    if (next === 'STAGE') expect(screen.getByText(/can update the live database/)).toBeVisible();
  });

  // protects=a change that needs a code asks for it, then goes through once the code is accepted; fails_when=the change is dropped, or runs without the code step; no_claim=the code check itself is the API's
  it('asks for an authenticator code, then stages', async () => {
    const user = userEvent.setup();
    api.releases.mockResolvedValue(releases());
    api.stage.mockRejectedValueOnce(new ApiError('Enter a code from your authenticator.', 401, 'STEP_UP')).mockResolvedValueOnce({ ok: true });
    api.stepUp.mockResolvedValue({});
    show(<Releases me={{ role: 'ENGINEER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Stage' }));
    await user.type(await screen.findByLabelText('Six-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(api.stage).toHaveBeenCalledTimes(2));
    expect(api.stepUp).toHaveBeenCalledWith('123456');
    expect(api.stage.mock.calls).toEqual([[releases().head.sha], [releases().head.sha]]);
    expect(await screen.findByText(/Staging has started/)).toBeTruthy();
  });

  it.each(['REVIEW_CHANGED', 'RELEASE_UNCONFIRMED'])('closes the old decision and checks the result after %s without resending', async code => {
    const user = userEvent.setup();
    const current = releases({ next: 'RELEASE', staged: { revision: 'prepared' } });
    api.releases.mockResolvedValueOnce(current).mockResolvedValue({ ...current, serving: 'other' });
    api.release.mockRejectedValue(new ApiError('Please check with the owner.', 409, code));
    show(<Releases me={{ role: 'OWNER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Release' }));
    await user.type(screen.getByLabelText('What is in this release'), 'Customer reports');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Release' }));
    expect(await screen.findByText('Please check with the owner.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('other')).toBeVisible();
    expect(api.release).toHaveBeenCalledWith('Customer reports', { sha: current.head.sha, serving: current.serving, staged: 'prepared' });
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    if (code === 'RELEASE_UNCONFIRMED') {
      expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Roll back to this' })).toBeNull();
    } else {
      await user.click(await screen.findByRole('button', { name: 'Release' }));
      expect(screen.getByLabelText('What is in this release')).toHaveValue('');
    }
    expect(api.release).toHaveBeenCalledOnce();
  });

  it('explains why an owner cannot release when the live version is unclear', async () => {
    api.releases.mockResolvedValue(releases({ next: 'RELEASE', serving: null, staged: { revision: 'prepared' } }));
    show(<Releases me={{ role: 'OWNER' }} />);
    expect(await screen.findByText(/cannot confirm one live version/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Roll back to this' })).toBeNull();
  });

  // protects=a rollback names both revisions, says it does not undo a database change, and sends the reason typed; fails_when=it goes out without a reason or for another revision; no_claim=none beyond protects
  it('rolls back only with a reason, to the revision picked', async () => {
    const user = userEvent.setup();
    api.releases.mockResolvedValue(releases());
    api.rollback.mockResolvedValue({ ok: true });
    show(<Releases me={{ role: 'ENGINEER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Roll back to this' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/from clor-api-00131-abc to clor-api-00127-622/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Roll back' }).disabled).toBe(true);
    await user.type(within(dialog).getByLabelText('Why'), 'Errors after release');
    await user.click(within(dialog).getByRole('button', { name: 'Roll back' }));
    await waitFor(() => expect(api.rollback).toHaveBeenCalledWith('clor-api-00127-622', 'Errors after release', 'clor-api-00131-abc'));
  });

  it.each([
    [false, 'completed', 'success', 'Could not check'],
    [true, 'queued', null, 'Queued'],
    [true, 'in_progress', null, 'Running'],
    [true, 'completed', 'cancelled', 'Stopped'],
    [true, 'completed', 'timed_out', 'Failed'],
    [true, 'completed', 'success', 'Passed'],
  ])('shows only confirmed full results (%s, %s, %s)', async (testsAvailable, status, conclusion, label) => {
    api.releases.mockResolvedValue(releases({ next: 'UNKNOWN', reachable: false, testsAvailable, tests: { status, conclusion, url: 'https://github.example/run' } }));
    show(<Releases me={{ role: 'VIEWER' }} />);
    const row = (await screen.findByText('Full tests')).closest('div');
    expect(row).toHaveTextContent(label);
    expect(Boolean(within(row).queryByRole('link'))).toBe(testsAvailable);
  });

  // protects=when the sources cannot be reached the page says so and offers no step; fails_when=a step is offered on unknown state; no_claim=none beyond protects
  it('says so when nothing could be checked', async () => {
    api.releases.mockResolvedValue(releases({ reachable: false, next: 'UNKNOWN' }));
    show(<Releases me={{ role: 'OWNER' }} />);
    expect(await screen.findByText(/could not be reached, so no step is offered/)).toBeTruthy();
  });
});

describe('Pull requests', () => {
  const pull = (over = {}) => ({ number: 301, title: 'Leave balance', url: 'https://github.example/301', body: '', draft: false, branch: 'claude/leave', headSha: 'a'.repeat(40), base: 'main', baseSha: 'b'.repeat(40), author: 'suresh-3333', writtenBy: 'AGENT', checks: 'GREEN', fullTests: false, additions: 10, deletions: 2, changedFiles: 1, files: ['apps/people/src/Profile.jsx'], filesTruncated: false, marks: [], createdAt: new Date().toISOString(), pushedAt: new Date().toISOString(), cannotMerge: null, ...over });

  it('warns about files missing from a large draft before opening the file details', async () => {
    const user = userEvent.setup();
    api.pulls.mockResolvedValue({ reachable: true, checkedAt: Date.now(), pulls: [
      pull({ draft: true, filesTruncated: true, files: ['a', 'b'], changedFiles: 409, marks: [], cannotMerge: 'It is still a draft.' }),
    ] });
    show(<Pulls me={{ role: 'OWNER', github: { connected: true } }} />);
    expect(await screen.findByText('Partial list')).toBeVisible();
    expect(screen.queryByText('Nothing marked')).toBeNull();
    await user.click(screen.getByRole('button', { name: /#301/ }));
    expect(screen.getByText(/2 of 409 files/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  // protects=Merge is offered to an owner only, and only where the API says it can be merged; the reason it cannot is shown; fails_when=Merge appears for an Engineer or on a release-path pull request; no_claim=the API refuses these itself
  it('offers Merge only to an owner on a pull request that can be merged', async () => {
    const user = userEvent.setup();
    api.pulls.mockResolvedValue({ reachable: true, checkedAt: Date.now(), pulls: [pull(), pull({ number: 302, title: 'Release retry', marks: ['RELEASE'], cannotMerge: 'It changes how releases or sign-in work. Review this one on GitHub.' })] });
    const view = show(<Pulls me={{ role: 'OWNER', github: { connected: true } }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    expect(screen.getByRole('button', { name: 'Merge' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /#302/ }));
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    expect(screen.getByText(/Review this one on GitHub/)).toBeTruthy();
    expect(screen.getByText('Release scripts')).toBeTruthy();
    view.unmount();

    show(<Pulls me={{ role: 'ENGINEER', github: { connected: true } }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Run full tests' })).toBeTruthy();
  });

  it('finds the exact draft and links only to the matching source version', async () => {
    const user = userEvent.setup();
    const parent = pull({ number: 30 });
    const child = pull({ base: parent.branch, baseSha: parent.headSha, headSha: 'c'.repeat(40), draft: true, fullTests: true });
    api.pulls.mockResolvedValue({ reachable: true, checkedAt: Date.now(), pulls: [parent, child] });
    show(<Pulls me={{ role: 'OWNER', github: { connected: true } }} />);
    const search = await screen.findByLabelText('Find a proposal');
    await user.type(search, '#301');
    expect(screen.getByText(/1 of 2/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /#301/ }));
    expect(screen.getByRole('link', { name: 'Review #30 first' })).toHaveAttribute('href', '/pulls?pull=30');
    expect(screen.getByText(/Passing tests do not remove draft status/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Show'), 'failed');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(search.value).toBe('');
    expect(screen.getByText(/2 of 2/)).toBeVisible();
  });

  it('closes a changed proposal decision and requires a fresh review', async () => {
    const user = userEvent.setup();
    const proposal = pull();
    api.pulls.mockResolvedValueOnce({ reachable: true, pulls: [proposal] })
      .mockResolvedValueOnce({ reachable: true, pulls: [pull({ headSha: 'c'.repeat(40) })] });
    api.pullMerge.mockRejectedValueOnce(new ApiError('The proposal changed.', 409));
    show(<Pulls me={{ role: 'OWNER', github: { connected: true } }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await user.click(screen.getByRole('button', { name: 'Merge pull request' }));
    expect(api.pullMerge).toHaveBeenCalledWith(proposal);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Check again/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('button', { name: 'Merge' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.pullMerge).toHaveBeenCalledTimes(1);
  });

  it('withholds actions for earlier results, a disconnected user and an unverified destination', async () => {
    const user = userEvent.setup();
    const result = { reachable: true, checkedAt: Date.now(), pulls: [pull()] };
    api.pulls.mockResolvedValueOnce({ ...result, reachable: false })
      .mockResolvedValueOnce({ ...result, pulls: [pull({ base: null })] }).mockResolvedValue(result);
    const view = show(<Pulls me={{ role: 'OWNER', github: { connected: true } }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    expect(screen.getByText(/current status is unconfirmed/)).toBeVisible();
    expect(screen.queryByText('Passing')).toBeNull();
    expect(screen.getByText('Unconfirmed')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(screen.getByText(/versions could not be verified/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    view.unmount();
    show(<Pulls me={{ role: 'ENGINEER', github: { connected: false } }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    expect(screen.getByRole('link', { name: 'Your sign-in' })).toHaveAttribute('href', '/sign-in');
    expect(screen.queryByRole('button', { name: 'Run full tests' })).toBeNull();
  });

  // protects=a Viewer sees the list and no action; fails_when=any change button is drawn for a Viewer; no_claim=none beyond protects
  it('shows a Viewer no actions', async () => {
    const user = userEvent.setup();
    api.pulls.mockResolvedValue({ reachable: true, checkedAt: Date.now(), pulls: [pull()] });
    show(<Pulls me={{ role: 'VIEWER' }} />);
    await user.click(await screen.findByRole('button', { name: /#301/ }));
    for (const name of ['Merge', 'Run full tests', 'Close']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('signing in', () => {
  const me = (over = {}) => ({ id: 'owner', name: 'owner', role: 'OWNER', via: 'github', authenticator: true, needsCode: false, github: { available: true, connected: true, linked: true, login: 'owner' }, password: { available: false, set: false, email: null }, clor: { available: true, linked: false, email: null }, steppedUpUntil: null, ...over });

  // protects=the sign-in page offers CLOR only when the Console has it switched on, and always offers GitHub; fails_when=a CLOR button appears while it is off, or GitHub is missing; no_claim=none beyond protects
  it.each([[true, ['Sign in with CLOR', 'Sign in with GitHub']], [false, ['Sign in with GitHub']]])('with CLOR sign-in %s, offers %j', async (clor, links) => {
    api.me.mockRejectedValue(new ApiError('Sign in.', 401, 'SIGN_IN'));
    api.signInOptions.mockResolvedValue({ github: true, clor, password: false });
    render(<App />);
    await screen.findByRole('heading', { name: 'Sign in to the Console' });
    await waitFor(() => expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(links));
  });

  // protects=a CLOR sign-in sees only the code screen until the Console's own code is entered; fails_when=any screen or menu is drawn first; no_claim=the API refuses the reads itself
  it('shows a CLOR sign-in nothing but the code screen first', async () => {
    const user = userEvent.setup();
    api.me.mockResolvedValueOnce(me({ via: 'clor', needsCode: true, github: { available: true, connected: false, linked: true, login: 'owner' } })).mockResolvedValue(me({ via: 'clor' }));
    api.stepUp.mockResolvedValue({});
    api.overview.mockResolvedValue({ rows: [] });
    api.incidents.mockResolvedValue({ connected: false });
    api.releases.mockResolvedValue(releases());
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(api.overview).not.toHaveBeenCalled();
    expect(api.incidents).not.toHaveBeenCalled();
    expect(api.releases).not.toHaveBeenCalled();
    expect(api.notifications).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Six-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const navigation = await screen.findByRole('navigation');
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(navigation).toHaveAttribute('data-mobile-open', 'true');
    await user.keyboard('{Escape}');
    expect(menu).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await user.click(menu);
    await user.click(within(navigation).getByRole('link', { name: 'Daily overview' }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('heading', { name: 'Daily overview' })).toBeTruthy();
    expect(api.stepUp).toHaveBeenCalledWith('123456');
  });

  // protects=a change refused for want of a GitHub connection tells the person where to connect; fails_when=it shows a bare error or asks for a code instead; no_claim=none beyond protects
  it('says to connect GitHub when a CLOR sign-in tries a change', async () => {
    const user = userEvent.setup();
    api.releases.mockResolvedValue(releases());
    api.stage.mockRejectedValue(new ApiError('Connect your GitHub account to make changes.', 401, 'CONNECT_GITHUB'));
    show(<Releases me={{ role: 'ENGINEER' }} />);
    await user.click(await screen.findByRole('button', { name: 'Stage' }));
    expect(await screen.findByText(/Connect your GitHub account first \(Your sign-in/)).toBeTruthy();
    expect(screen.queryByLabelText('Six-digit code')).toBeNull();
  });

  // protects=Your sign-in offers exactly what is missing: Connect GitHub when not connected, Link CLOR login when not linked and switched on; fails_when=it offers what is already done, or CLOR while it is off; no_claim=none beyond protects
  it.each([
    [me(), ['Link CLOR login']],
    [me({ via: 'clor', github: { available: true, connected: false, linked: true, login: 'owner' }, clor: { available: true, linked: true, email: 'owner@clor.in' } }), ['Connect GitHub']],
    [me({ clor: { available: false, linked: false, email: null } }), []],
    [me({ clor: { available: true, linked: true, email: 'owner@clor.in' } }), []],
  ])('offers the missing sign-in steps (%#)', (who, buttons) => {
    show(<YourSignIn me={who} />);
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual(buttons);
  });

  // protects=the sign-in page draws only the ways that are switched on, and says so when there is none; nothing is built in; fails_when=GitHub shows while off, or the password form shows while off; no_claim=none beyond protects
  it.each([
    [{ github: false, clor: false, password: true }, true, []],
    [{ github: true, clor: false, password: true }, true, ['Sign in with GitHub']],
    [{ github: false, clor: true, password: false }, false, ['Sign in with CLOR']],
    [{ github: false, clor: false, password: false }, false, []],
  ])('with %j shows the password form: %s, and links %j', async (options, form, links) => {
    api.me.mockRejectedValue(new ApiError('Sign in.', 401, 'SIGN_IN'));
    api.signInOptions.mockResolvedValue(options);
    render(<App />);
    await screen.findByRole('heading', { name: 'Sign in to the Console' });
    // An empty link list also matches while the sign-in options are loading.
    await waitFor(() => {
      expect(screen.queryAllByRole('link').map(a => a.textContent)).toEqual(links);
      expect(Boolean(screen.queryByLabelText('Password'))).toBe(form);
      expect(Boolean(screen.queryByText(/No sign-in option is available/))).toBe(!form && links.length === 0);
    });
  });

  // protects=a password sign-in sends the address and password typed, and a setup sends the code too; fails_when=the wrong call is made or a field is dropped; no_claim=the API checks them
  it('signs in with a password, or sets one with a setup code', async () => {
    const user = userEvent.setup();
    api.me.mockRejectedValue(new ApiError('Sign in.', 401, 'SIGN_IN'));
    api.signInOptions.mockResolvedValue({ github: false, clor: false, password: true });
    api.passwordSignIn.mockRejectedValue(new ApiError('That email address or password is not right.', 401));
    api.passwordSetup.mockResolvedValue({ ok: true });
    render(<App />);
    await user.type(await screen.findByLabelText('Email address'), 'owner@clor.in');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That email address or password is not right.')).toBeTruthy();
    expect(api.passwordSignIn).toHaveBeenCalledWith('owner@clor.in', 'wrong password');

    await user.click(screen.getByRole('button', { name: 'I have a setup code' }));
    await user.type(screen.getByLabelText('Setup code'), 'ABCDE-FGHIJ-KLMNO-PQRST');
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'a long enough password');
    await user.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    await waitFor(() => expect(api.passwordSetup).toHaveBeenCalledWith('owner@clor.in', 'ABCDE-FGHIJ-KLMNO-PQRST', 'a long enough password'));
  });

  // protects=with the CLOR login on it is the one primary action, and the password form waits behind a link; fails_when=the password form is drawn beside it, or cannot be reached; no_claim=none beyond protects
  it('leads with the CLOR login and keeps the password form behind a link', async () => {
    const user = userEvent.setup();
    api.me.mockRejectedValue(new ApiError('Sign in.', 401, 'SIGN_IN'));
    api.signInOptions.mockResolvedValue({ github: false, clor: true, password: true });
    render(<App />);
    expect((await screen.findByRole('link', { name: 'Sign in with CLOR' })).getAttribute('href')).toBe('/api/auth/clor');
    expect(screen.queryByLabelText('Password')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Use a Console password instead' }));
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });
});

describe('Review Console history', () => {
  const checkedAt = '2026-01-31T18:30:00Z';
  const event = { id: '11', who: 'Operator', at: checkedAt, action: 'RELEASE_STARTED', target: 'test-change' };
  it('keeps a failed earlier search incomplete and drops results when access is lost', async () => {
    const user = userEvent.setup();
    api.audit.mockResolvedValueOnce({ events: [event], checkedAt, next: '11' })
      .mockRejectedValueOnce(new Error('Offline')).mockRejectedValueOnce(new ApiError('Sign in again.', 401));
    render(<Audit />);
    await user.click(await screen.findByRole('button', { name: 'Load earlier entries' }));
    expect(screen.getByText(/The search is incomplete/)).toBeVisible();
    expect(screen.getByText('test-change')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(api.audit).toHaveBeenLastCalledWith({ before: '11' });
    expect(screen.queryByText('test-change')).toBeNull();
    expect(screen.getByText('Sign in again.')).toBeVisible();
  });

  it('searches newly loaded rows and explains why a recorded request needs verification', async () => {
    const user = userEvent.setup();
    api.audit.mockResolvedValueOnce({ events: [event], checkedAt, next: '11' }).mockResolvedValueOnce({
      events: [{ ...event, id: '10', target: 'earlier' }], checkedAt, next: null,
    });
    render(<Audit />);
    await user.type(await screen.findByRole('searchbox'), 'earlier');
    expect(screen.getByText(/No matches in the entries loaded/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Load earlier entries' }));
    await user.click(screen.getByRole('button', { name: /earlier/ }));
    expect(screen.getByText(/recorded before work began/)).toBeVisible();
    expect(screen.getByText(/Entry 10 · 1 Feb 2026/)).toBeVisible();
  });

  it('shows practice failures separately from live impact and avoids giving a viewer owner controls', async () => {
    const user = userEvent.setup();
    api.audit.mockResolvedValue({ checkedAt, events: [
      { ...event, action: 'RELEASE_CHECK', detail: { result: 'FAILED', preview: true, destination: 'website' } },
      { ...event, id: '10', action: 'MEMBER_CHANGED', target: 'Member' },
    ] });
    render(<Audit me={{ role: 'VIEWER' }} />);
    await user.click(await screen.findByRole('button', { name: /Practice · Website/ }));
    expect(screen.getByText(/This was a practice check/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Next record' }));
    expect(screen.getByText(/Ask a Console owner/)).toBeVisible();
  });
});

it.each(['81', '79', 'garbage', '80&run=81'])('never offers a different approval from a link to %s', async id => {
  window.history.replaceState({}, '', '/releases?run=' + id);
  try {
    api.runSteps.mockResolvedValue({ steps: [] });
    api.releases.mockResolvedValue(releases({ next: 'BUSY', runs: [
      { id: 80, status: 'waiting', kind: 'Release' },
      { id: 81, status: 'waiting', kind: 'Roll back' },
    ], pending: [{ runId: 80, canApprove: true, environment: 'production' }] }));
    show(<Releases me={{ role: 'OWNER' }} />);
    expect(await screen.findByRole('link', { name: 'Release #80' })).toHaveAttribute('href', '/releases?run=80');
    if (id === '81') {
      // The other run's link can render before focus and step loading effects run.
      await waitFor(() => {
        expect(document.getElementById('release-run-81')).toHaveFocus();
        expect(api.runSteps).toHaveBeenCalledWith(81);
      });
    } else {
      expect(screen.getByText(/linked run could not be confirmed/)).toBeVisible();
      expect(api.runSteps).not.toHaveBeenCalled();
    }
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(api.approve).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState({}, '', '/');
  }
});
