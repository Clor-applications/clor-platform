import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from './api';
import { GuardProvider } from './kit';
import DeveloperHome from './DeveloperHome';
import Integrations from './Integrations';
import Overview from './Overview';
import Explore from './Explore';
import Monitoring from './Monitoring';
import Releases from './Releases';
import ReleaseHealth from './ReleaseHealth';
import Control from './Control';
import ChangeTimeline from './ChangeTimeline';
import { guides } from './operatorGuides';
import { operatorQuestions } from './operatorQuestions';

const nativeDialog = HTMLDialogElement.prototype.showModal;
const me = { role: 'VIEWER' };
const go = vi.fn();
const now = Date.now();
const status = {
  rows: ['api', 'tests', 'backup', 'security'].map(key => ({ key, name: key, tone: 'ok', state: 'Working', checkedAt: now })),
  liveApi: { revision: 'rel-example', percent: 100, checkedAt: now }, failedPulls: [],
};
const feed = { connected: true, reachable: true, checkedAt: now, incidents: [],
  alarms: [{ id: 'clor-api-errors', title: 'More errors', area: 'Shared service', state: 'OK', changedAt: now }] };
const warning = { ...feed, alarms: [{ ...feed.alarms[0], state: 'ALARM' }] };
const release = { evidence: { target: 'a'.repeat(40), status: 'CHECKED', rows: [{ id: 'api', status: 'CHECKED', hosts: [], history: [] }] },
  waiting: { since: 'rel-123', complete: true, empty: true, pulls: [] }, next: 'NOTHING', reachable: true, runs: [], historyReachable: true, history: [], pending: [], revisions: [] };
const availability = { api: { healthy: true }, databases: [{ name: 'People', id: 'people', healthy: true }],
  surfaces: [{ id: 'books', name: 'Books', url: 'https://books.clor.in/', status: 200 }] };

beforeEach(() => {
  vi.useFakeTimers();
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
  vi.spyOn(api, 'overview').mockResolvedValue(status);
  vi.spyOn(api, 'control').mockResolvedValue(availability);
  vi.spyOn(api, 'incidents').mockResolvedValue(feed);
  vi.spyOn(api, 'releases').mockResolvedValue(release);
  vi.spyOn(api, 'explore').mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  if (!nativeDialog) delete HTMLDialogElement.prototype.showModal;
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

const show = ui => act(async () => { render(<GuardProvider>{ui}</GuardProvider>); });
const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = name => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

const appCheck = (status, ops) => ({
  target: 'a'.repeat(40),
  rows: [{ id: 'platform', status, hosts: ['admin', 'attendance', 'payroll', 'people', 'ops'].map(id =>
    ({ id, sha: 'a'.repeat(40), status: 'OK', ...(id === 'ops' && ops) })) }],
});

it('routes an isolated Admin Centre mismatch to the web owner and keeps publication separate from approval', async () => {
  const evidence = appCheck('MIXED');
  const platform = evidence.rows[0];
  platform.hosts[0].sha = 'b'.repeat(40);
  platform.review = { status: 'waiting', url: 'https://github.com/review/88' };
  api.releases.mockResolvedValue({ ...release, evidence });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('4 of 5 platform apps match the target version.')).toBeVisible();
  expect(screen.getByText(/Check Admin Centre.*release owner/)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Web files need owner review' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'See web review' })).toHaveAttribute('href', '/releases?focus=publication');
  expect(screen.queryByText('No shared service update waiting')).toBeNull();
  cleanup();
  platform.review = { ...platform.review, status: 'completed', conclusion: 'success' };
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText(/Check Admin Centre.*published separately/)).toBeVisible();
  expect(screen.queryByText('Web files need owner review')).toBeNull();
  expect(screen.getByRole('link', { name: 'View affected sites' })).toHaveAttribute('href', '/releases?focus=publication');
  expect(screen.queryByText('No shared service update waiting')).toBeNull();
});

it('flags a broken app even when the HTML has the target version and removes stale counts', async () => {
  api.releases.mockResolvedValue({ ...release, evidence: appCheck('FAULT', { status: 'ASSET' }) });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('A release check failed')).toBeVisible();
  expect(screen.getByText(/failed for Ops Portal/)).toBeVisible();
  expect(screen.getByText('4 of 5 platform apps match the target version. Could not verify Ops Portal.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'See release checks' })).toHaveAttribute('href', '/releases?focus=publication');
  expect(screen.queryByText('No urgent issue reported')).toBeNull();
  await advance(300000);
  expect(screen.queryByText(/platform apps match/)).toBeNull();
  expect(screen.queryByText('A release check failed')).toBeNull();
});

it('separates a missing app reading from a confirmed outage and never counts an unchecked app', async () => {
  const evidence = appCheck('UNKNOWN');
  evidence.rows[0].hosts.pop();
  api.releases.mockResolvedValue({ ...release, evidence });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('Some app versions are unknown')).toBeVisible();
  expect(screen.getByText(/4 of 5 .*Could not verify Ops Portal/)).toBeVisible();
  expect(screen.queryByText('A release check failed')).toBeNull();
});

it('keeps an active service alarm ahead of a failed release task', async () => {
  api.incidents.mockResolvedValueOnce(warning);
  api.releases.mockResolvedValue({ ...release, evidence: appCheck('FAILED') });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByRole('link', { name: 'View warning' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'See release checks' })).toBeNull();
});

it('expires a quiet dashboard without making any automatic requests and restores it after a fresh read', async () => {
  await show(<DeveloperHome me={me} go={go} />);
  await advance(299999);
  expect(screen.getByText('No urgent issue reported')).toBeVisible();
  await advance(1);
  expect(screen.getByText('Refresh before sharing an update')).toBeVisible();
  expect(screen.queryByText('rel-example')).toBeNull();
  expect(screen.queryByText(/No active alerts/)).toBeNull();
  expect(screen.queryByText('Working')).toBeNull();
  expect(api.incidents).toHaveBeenCalledTimes(1);
  await click('Refresh');
  expect(screen.getByText('No urgent issue reported')).toBeVisible();
  expect(api.incidents).toHaveBeenCalledTimes(2);
});

it('shows a new urgent warning even when the release check hangs, then ignores its late answer', async () => {
  let finish;
  api.releases.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  api.incidents.mockResolvedValueOnce(warning);
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByRole('link', { name: 'View warning' })).toHaveAttribute('href', '/monitoring?alarm=clor-api-errors');
  await advance(30000);
  expect(screen.getByText('Release status unavailable')).toBeVisible();
  await click('Refresh');
  await act(async () => finish({ ...release, next: 'RELEASE' }));
  expect(screen.getByText('No urgent issue reported')).toBeVisible();
  expect(screen.queryByText('Ready for owner review')).toBeNull();
});

it('does not present missing incident records or unknown alarm states as clear', async () => {
  api.incidents.mockResolvedValueOnce({ ...feed, incidents: undefined })
    .mockResolvedValueOnce({ ...feed, alarms: [{ state: 'UNKNOWN' }] });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('Some warnings could be missing')).toBeVisible();
  await click('Refresh');
  expect(screen.queryByText(/No active alerts/)).toBeNull();
  expect(screen.getByText('Some warnings could be missing')).toBeVisible();
});

it('rechecks elapsed time after sleep and keeps a failed availability refresh from repeating the earlier all-clear', async () => {
  await show(<Control me={me} go={go} />);
  expect(screen.getByText('All checks passed')).toBeVisible();
  vi.setSystemTime(Date.now() + 3600000);
  act(() => window.dispatchEvent(new Event('pageshow')));
  expect(screen.queryByText('All checks passed')).toBeNull();
  api.control.mockRejectedValueOnce(new Error('Connection unavailable'));
  await click('Check status');
  expect(screen.getByText('Connection unavailable')).toBeVisible();
  expect(screen.queryByText('Responding')).toBeNull();
  await click('Check status');
  expect(screen.getByText('All checks passed')).toBeVisible();
});

it('explains a failed address and keeps a missing group of checks from looking healthy', async () => {
  api.control.mockResolvedValue({ ...availability, databases: [], surfaces: [{ ...availability.surfaces[0], status: 403 }] });
  await show(<Control me={me} go={go} />);
  expect(screen.getByText('Checks missing')).toBeVisible();
  expect(screen.getByText(/Ask Support to check access/)).toBeVisible();
  expect(screen.getByText('HTTP 403')).toBeVisible();
  expect(screen.queryByText('All checks passed')).toBeNull();
});

it('keeps the symptom choice while an old issue brief is unavailable for copying', async () => {
  window.history.replaceState({}, '', '/control?task=issue');
  await show(<Control me={me} go={go} />);
  const choice = () => screen.getByRole('combobox', { name: 'Choose what went wrong' });
  fireEvent.change(choice(), { target: { value: 'result' } });
  await advance(300000);
  expect(screen.getByRole('button', { name: 'Copy issue brief' })).toBeDisabled();
  await click('Check status');
  expect(choice()).toHaveValue('result');
  expect(screen.getByRole('button', { name: 'Copy issue brief' })).toBeEnabled();
});

it('expires the Explore status and warning link together and rechecks both in place', async () => {
  api.incidents.mockResolvedValueOnce(warning);
  await show(<Explore go={go} />);
  const panel = within(screen.getByRole('region', { name: 'Platform status' }));
  expect(panel.getByText('Warning active')).toBeVisible();
  await advance(300000);
  expect(panel.queryByText('Warning active')).toBeNull();
  expect(panel.getByRole('link', { name: 'Monitoring' })).toHaveAttribute('href', '/monitoring');
  await click('Refresh old results');
  expect(panel.getByText('Responding')).toBeVisible();
  expect(api.incidents).toHaveBeenCalledTimes(2);
  expect(api.overview).toHaveBeenCalledTimes(2);
});

it('rechecks warnings together with the service response in Monitoring', async () => {
  api.incidents.mockResolvedValueOnce(warning).mockResolvedValueOnce(feed);
  await show(<Monitoring me={me} go={go} />);
  const panel = within(screen.getByRole('region', { name: 'Platform status' }));
  expect(panel.getByText('Warning active')).toBeVisible();
  await click('Check status');
  expect(panel.queryByText('Warning active')).toBeNull();
  expect(panel.getByText('Responding')).toBeVisible();
  expect(api.incidents).toHaveBeenCalledTimes(2);
});

it('keeps incident history but removes live claims and write actions until alerts are refreshed', async () => {
  api.incidents.mockResolvedValue(warning);
  await show(<Monitoring me={{ role: 'ENGINEER' }} go={go} />);
  expect(screen.getByRole('button', { name: 'Track incident' })).toBeEnabled();
  await advance(300000);
  expect(screen.getByText(/These alerts are at least five minutes old/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Track incident' })).toBeNull();
  expect(screen.queryByText('Warning active')).toBeNull();
  await click('Refresh alerts');
  expect(screen.getByRole('button', { name: 'Track incident' })).toBeEnabled();
  expect(screen.queryByText('Working')).toBeNull();
});

it('removes active warning claims from the timeline while preserving recorded history', async () => {
  api.incidents.mockResolvedValue(warning);
  api.releases.mockResolvedValue({ ...release, history: [{ tag: 'rel-sample', at: now }] });
  await show(<ChangeTimeline go={go} />);
  expect(screen.getByText('Warning active')).toBeVisible();
  await advance(300000);
  expect(screen.queryByText('Warning active')).toBeNull();
  expect(screen.getByText('rel-sample')).toBeVisible();
  expect(screen.getByText(/Showing earlier records/)).toBeVisible();
});

it('requires a new review after a release confirmation expires and never submits it automatically', async () => {
  const publish = vi.spyOn(api, 'release').mockResolvedValue({});
  api.releases.mockResolvedValue({ ...release, next: 'RELEASE', head: { short: 'example', sha: 'a'.repeat(40) }, staged: { revision: 'new' }, serving: 'old' });
  await show(<Releases me={{ role: 'OWNER' }} go={go} />);
  await click('Release');
  expect(screen.getByRole('dialog')).toBeVisible();
  await advance(300000);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/review the latest version/)).toBeVisible();
  await click('Try again');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Release' })).toBeVisible();
  expect(publish).not.toHaveBeenCalled();
});

it('preserves the overview filter after checking again and explains old results in the guide', async () => {
  await show(<Overview />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'backup' } });
  await advance(300000);
  expect(screen.queryByText('Working')).toBeNull();
  await click('Try again');
  expect(screen.getByRole('searchbox')).toHaveValue('backup');
  expect(screen.getByText('Working')).toBeVisible();
  const answers = operatorQuestions('not refreshing', Object.keys(guides).map(path => ({ path })));
  expect(answers).toHaveLength(1);
  expect(answers[0].contact).toMatch(/engineer on duty/);
});

it('stops a delayed code from restarting a release step after the review expires', async () => {
  api.releases.mockResolvedValue({ ...release, next: 'STAGE', head: { short: 'sample', sha: 'b'.repeat(40) } });
  const stage = vi.spyOn(api, 'stage').mockRejectedValueOnce(Object.assign(new Error(), { code: 'STEP_UP' })).mockResolvedValue({});
  let answer;
  vi.spyOn(api, 'stepUp').mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await show(<Releases me={{ role: 'ENGINEER' }} go={go} />);
  await click('Stage');
  fireEvent.change(screen.getByLabelText('Six-digit code'), { target: { value: '123456' } });
  await click('Continue');
  expect(api.stepUp).toHaveBeenCalledOnce();
  await advance(300000);
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => answer({ ok: true }));
  expect(stage).toHaveBeenCalledOnce();
  expect(screen.getByText(/review the latest version/)).toBeVisible();
});

const health = {
  at: now, status: 'ATTENTION', windowMinutes: 15, readiness: true,
  live: { revision: 'rel-example', at: now - 3600000 },
  concerns: ['An API alarm is firing now.'],
  alarms: [{ id: 'clor-api-errors', title: 'Failed actions', state: 'ALARM', changedAt: now }],
};

it.each([
  ['VIEWER', /Tell the engineer on duty and the release owner/],
  ['ENGINEER', /Check the failed task with Support/],
  ['OWNER', /Pause further releases/],
])('gives a %s the safe next step before the release charts', async (role, action) => {
  vi.spyOn(api, 'releaseHealth').mockResolvedValue(health);
  await show(<ReleaseHealth me={{ role }} go={go} />);
  const verdict = within(screen.getByRole('region', { name: 'Needs attention' }));
  expect(verdict.getByText(/clients may be unable to load or save/i)).toBeVisible();
  expect(verdict.getByText(action)).toBeVisible();
  expect(verdict.getByRole('link', { name: 'Check the warning' })).toHaveAttribute('href', '/monitoring?alarm=clor-api-errors');
  expect(screen.getByText('An API alarm is firing now.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  await advance(300000);
  expect(screen.queryByText(action)).toBeNull();
});

it('keeps practice instructions separate from real escalation and removes them on failure', async () => {
  vi.spyOn(api, 'releaseHealth').mockResolvedValueOnce({ ...health, preview: true })
    .mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ ...health, alarms: [], concerns: ['Slow requests took longer after the release.'] });
  await show(<ReleaseHealth me={me} go={go} />);
  expect(screen.getByText(/Do not contact anyone/)).toBeVisible();
  expect(screen.queryByText(/Tell the engineer on duty/)).toBeNull();
  await click('Refresh');
  expect(screen.queryByText('Check the warning')).toBeNull();
  expect(screen.getByText(/Release health could not be refreshed/)).toBeVisible();
  await click('Refresh');
  expect(screen.getByRole('link', { name: 'Review incidents' })).toHaveAttribute('href', '/monitoring');
  expect(screen.queryByText('Check the warning')).toBeNull();
});

it('distinguishes waiting for measurements, missing evidence and the signed-in check', async () => {
  const result = { ...health, alarms: [], concerns: [] };
  vi.spyOn(api, 'releaseHealth')
    .mockResolvedValueOnce({ ...result, status: 'MONITORING', trafficState: 'COLLECTING', compareAt: now + 30000 })
    .mockResolvedValueOnce({ ...result, status: 'UNAVAILABLE', trafficState: 'LOW_TRAFFIC', minRequests: 30 })
    .mockResolvedValue({ ...result, status: 'VERIFIED' });
  await show(<ReleaseHealth me={me} go={go} />);
  expect(screen.getByText(/every 30 seconds/)).toBeVisible();
  await advance(30000);
  expect(screen.getByText(/too few requests/i)).toBeVisible();
  expect(screen.queryByText('Verified')).toBeNull();
  await click('Refresh');
  expect(screen.getByRole('link', { name: 'Check published pages' })).toHaveAttribute('href', '/releases?focus=publication');
  expect(screen.getByText(/ask Support to test the changed task after signing in/i)).toBeVisible();
  await advance(300000);
  expect(screen.queryByText('Check published pages')).toBeNull();
});

it('does not leave a verified release verdict on a screen that needs a new check', async () => {
  vi.spyOn(api, 'releaseHealth').mockResolvedValue({ status: 'VERIFIED', alarms: [], readiness: true, at: now, windowMinutes: 15 });
  await show(<ReleaseHealth me={me} go={go} />);
  expect(screen.getByText('Verified')).toBeVisible();
  await advance(300000);
  expect(screen.queryByText('Verified')).toBeNull();
  await click('Refresh');
  expect(screen.getByText('Verified')).toBeVisible();
});

it('expires tool access without losing the operator’s chosen problem and never restores a stale connection after failure', async () => {
  const read = vi.spyOn(api, 'integrations').mockResolvedValueOnce({ cloudWatch: 'CONNECTED', github: 'CONNECTED' })
    .mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValue({ cloudWatch: 'UNREACHABLE' });
  await show(<Integrations go={go} />);
  fireEvent.change(screen.getByLabelText('What did the customer report?'), { target: { value: 'money' } });
  expect(screen.getByText(/Console can read alarms/)).toBeVisible();
  await advance(300000);
  expect(screen.queryByText(/Console can read alarms/)).toBeNull();
  expect(screen.getByText(/connection results are out of date/)).toBeVisible();
  expect(screen.getByText(/Stop before sending again/)).toBeVisible();
  expect(read).toHaveBeenCalledOnce();
  await click('Refresh');
  expect(screen.getByText(/could not be refreshed/)).toBeVisible();
  expect(screen.queryAllByText('Connected')).toEqual([]);
  await click('Refresh');
  expect(screen.getByText(/Alarm checks are unavailable/)).toBeVisible();
  expect(screen.getByLabelText('What did the customer report?')).toHaveValue('money');
  expect(read).toHaveBeenCalledTimes(3);
});

it.each([
  [undefined, 'Release version unknown'],
  [{ ...release.evidence, target: null, status: 'UNKNOWN' }, 'Release version unknown'],
  [{ ...release.evidence, status: undefined }, 'Release version unknown'],
  [{ ...release.evidence, status: 'CHECK' }, 'The update still needs testing'],
  [{ ...release.evidence, status: 'UNCONFIRMED' }, 'Publication is unconfirmed'],
  [{ ...release.evidence, status: 'PARTIAL', rows: [...release.evidence.rows, { id: 'platform', status: 'DIFFERENT' }] },
    'Only part of the update is confirmed'],
])('gives a safe next step for outstanding version checks (%j)', async (evidence, title) => {
  api.releases.mockResolvedValue({ ...release, evidence });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText(title)).toBeVisible();
  expect(screen.getByRole('link', { name: 'See release checks' })).toHaveAttribute('href', '/releases?focus=publication');
  expect(screen.queryByText('No urgent issue reported')).toBeNull();
});

it('keeps a waiting decision ahead of an incomplete rollout', async () => {
  api.releases.mockResolvedValue({ ...release, evidence: { ...release.evidence, status: 'PARTIAL' }, next: 'BUSY', runs: [{ id: 47, status: 'waiting' }] });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('An update is waiting for review')).toBeVisible();
  expect(screen.queryByText('Only part of the update is confirmed')).toBeNull();
});

it('clears the follow-up on refresh when the owner excluded all destinations', async () => {
  api.releases.mockResolvedValueOnce({ ...release, evidence: undefined }).mockResolvedValue({
    ...release, evidence: { ...release.evidence, status: 'UNCONFIRMED', rows: [{ id: 'platform', status: 'UNCHANGED' }] },
  });
  await show(<DeveloperHome me={me} go={go} />);
  expect(screen.getByText('Release version unknown')).toBeVisible();
  await click('Refresh');
  expect(screen.getByText('No urgent issue reported')).toBeVisible();
  expect(screen.queryByText('Publication is unconfirmed')).toBeNull();
  expect(screen.queryByText('Release version unknown')).toBeNull();
});
