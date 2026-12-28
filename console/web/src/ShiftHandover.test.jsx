import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DeveloperHome from './DeveloperHome';
import CloudIncidents from './CloudIncidents';
import { GuardProvider } from './kit';
import { api } from './api';
import { shiftNote } from './shiftNote';

const now = Date.UTC(2026, 11, 21, 5);
const incident = {
  id: '48fc9a76-f2c2-4c3b-a589-b978591cf394', alarmId: 'clor-api-errors', detectedAt: now - 30000,
  owner: 'private-opener', step: 'INVESTIGATING', events: [{ kind: 'REQUEST', request: { operation: 'private-op' } },
    { kind: 'SUPPORT', code: 'private-code', symptom: 'private-symptom' }],
  contact: { name: 'private-contact', available: true, nextAt: now + 60000 },
};
const feed = { preview: false, connected: true, reachable: true, incidents: [incident],
  alarms: [{ id: incident.alarmId, title: 'private-title', state: 'ALARM', changedAt: incident.detectedAt }] };
const overview = { preview: false, rows: ['api', 'backup', 'security', 'tests'].map(key => ({ key, checkedAt: now, tone: 'ok' })),
  failedPulls: [{ number: 43, title: 'private-title', author: 'private-author' }] };
const release = { preview: false, reachable: true, next: 'BUSY', waiting: { since: 'rel-123', complete: true, empty: true },
  runs: [{ status: 'waiting', id: 55, title: 'private-release', actor: 'private-staff' }] };
const copy = vi.fn();
const click = name => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const open = async () => {
  await act(async () => { render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} />); });
  await click('Prepare shift handover');
};
const panel = () => within(screen.getByRole('region', { name: 'Shift handover' }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.spyOn(api, 'incidents').mockResolvedValue(feed);
  vi.spyOn(api, 'overview').mockResolvedValue(overview);
  vi.spyOn(api, 'releases').mockResolvedValue(release);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copy.mockReset() } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('keeps failed tasks, mixed apps and pending approvals in the same private note without free text', () => {
  const evidence = { target: 'a'.repeat(40), rows: [
    { id: 'platform', status: 'MIXED', hosts: [
      { id: 'ops', status: 'OK', sha: 'b'.repeat(40), name: 'private-name' },
      { id: 'people', status: 'OK', sha: 'a'.repeat(40) },
      { id: 'private-id', status: 'UNAVAILABLE' },
    ] },
    { id: 'books', status: 'FAILED', history: [{ note: 'private-task' }] },
  ] };
  const note = shiftNote(feed, overview, { ...release, evidence }, now);
  expect(note).toContain('failed for Standalone Books');
  expect(note).toContain('Check Ops Portal.');
  expect(note).toContain('/releases?focus=publication');
  expect(note).toContain('#55');
  expect(note).not.toMatch(/People|private-/);
});

it('rechecks the exact web decision when a different review is waiting for the same version', async () => {
  const snapshot = url => ({ ...release, evidence: { target: 'a'.repeat(40), status: 'PARTIAL', rows: [
    { id: 'platform', status: 'MIXED', review: { url, status: 'waiting' }, hosts: [
      { id: 'admin', status: 'OK', sha: 'b'.repeat(40) },
      ...['people', 'payroll', 'ops', 'attendance'].map(id => ({ id, status: 'OK', sha: 'a'.repeat(40) })),
    ] },
    { id: 'books', status: 'UNCHANGED', review: { url, status: 'waiting' } },
  ] } });
  api.releases.mockResolvedValue(snapshot('private-first'));
  await open();
  expect(panel().getByText(/Check Admin Centre.*release owner/)).toBeVisible();
  expect(panel().queryByText(/private-first/)).toBeNull();
  api.releases.mockResolvedValue(snapshot('private-other'));
  await click('Copy handover');
  expect(panel().getByText(/The release changed/)).toBeVisible();
  expect(copy).not.toHaveBeenCalled();
});

it('keeps a separate Books review out of the instructions for an Admin Centre mismatch', () => {
  const evidence = { target: 'a'.repeat(40), status: 'PARTIAL', rows: [
    { id: 'platform', status: 'MIXED', hosts: [{ id: 'admin', status: 'OK', sha: 'b'.repeat(40) }] },
    { id: 'books', status: 'DIFFERENT', review: { url: 'private-books', status: 'waiting' } },
  ] };
  const note = shiftNote(feed, overview, { ...release, evidence }, now);
  expect(note).toContain('Check Admin Centre. Ask the web team');
  expect(note).toContain('Standalone Books files');
  expect(note).not.toContain('private-books');
});

it('hands off pending checks without copying version details or requesting a duplicate run', () => {
  const rows = overview.rows.map(row => row.key === 'tests' ? { ...row, tone: 'warn', state: 'Full tests running', fact: 'private-version' } : row);
  const note = shiftNote(feed, { ...overview, rows }, release, now);
  expect(note).toContain('Wait for the full tests');
  expect(note).not.toContain('private-version');
});

it('hands off a backup warning or a missing result without authorising recovery', () => {
  const note = tone => shiftNote(feed, { ...overview, rows: [{ key: 'backup', checkedAt: now, tone }] }, release, now);
  expect(note('bad')).toContain('pause the release');
  expect(note('bad')).toContain('Do not restore data yourself');
  expect(note('none')).toContain('Backup status unknown');
  expect(note('ok')).not.toContain('Backup status unknown');
});

it('refreshes on opening and copies open work once even with a filter applied', async () => {
  await open();
  expect(api.incidents).toHaveBeenCalledTimes(2);
  await click(/^Checks /);
  await click('Copy handover');
  const note = copy.mock.calls[0][0];
  expect(note).toContain(window.location.origin + '/monitoring?incident=' + incident.id);
  expect(note.match(/Urgent/g)).toHaveLength(1);
  expect(note).toContain('Team update by');
  expect(note).toContain('IST');
  expect(note).toContain('#43');
  expect(note).toContain('#55');
  expect(note).not.toContain('private-');
  expect(api.incidents).toHaveBeenCalledTimes(3);
  expect(panel().getByText(/Copied. Nothing was sent/)).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(60001));
  expect(panel().getByText(/Update overdue/)).toBeVisible();
  expect(panel().queryByText(/Copied. Nothing was sent/)).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(240000));
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
  await click('Refresh handover');
  expect(panel().getByRole('button', { name: 'Copy handover' })).toBeVisible();
  expect(copy).toHaveBeenCalledTimes(1);
});

it.each([
  ['decision completed', () => api.releases.mockResolvedValue({ ...release, next: 'NOTHING', runs: [] })],
  ['target changed', () => api.releases.mockResolvedValue({ ...release, head: { sha: 'b'.repeat(40) } })],
  ['backup failed', () => api.overview.mockResolvedValue({ ...overview, rows: [{ key: 'backup', checkedAt: now, tone: 'bad' }] })],
  ['more tickets', () => api.incidents.mockResolvedValue({ ...feed, incidents: [{ ...incident, events: [...incident.events, { kind: 'SUPPORT', code: 'T-92' }] }] })],
  ['another contact', () => api.incidents.mockResolvedValue({ ...feed, incidents: [{ ...incident, contact: { ...incident.contact, name: 'private-new' } }] })],
  ['practice', () => api.incidents.mockResolvedValue({ ...feed, preview: true })],
  ['offline', () => api.releases.mockRejectedValue(Error('private-outage'))],
])('withdraws a shift note before copying when the next read shows %s', async (scenario, change) => {
  await open();
  change();
  panel().getByRole('button', { name: 'Copy handover' }).focus();
  await click('Copy handover');
  expect(copy).not.toHaveBeenCalled();
  expect(panel().queryByText(/#55|private-|Select and copy/)).toBeNull();
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
  const reason = {
    'decision completed': /release changed/, 'target changed': /release changed/, 'backup failed': /checks and deadlines/,
    'more tickets': /linked tickets/, 'another contact': /who is handling it/, practice: /shift lead/, offline: /shift lead/,
  };
  expect(panel().getByRole('status')).toHaveTextContent(reason[scenario]);
  expect(panel().getByRole('status')).toHaveTextContent(/Refresh handover.*Nothing was copied/);
  expect(panel().getByRole('button', { name: 'Refresh handover' })).toHaveFocus();
});

it('rechecks the inbox before the next scheduled poll and never marks it read', async () => {
  const markSeen = vi.fn();
  const data = { events: [], preview: false, incomplete: true };
  vi.spyOn(api, 'notifications').mockResolvedValue({ ...data, events: [{ kind: 'PLATFORM_CHECK', id: 'warning' }] });
  render(<DeveloperHome me={{ role: 'VIEWER' }} go={vi.fn()} notifications={{ data, events: [], reload: vi.fn(), markSeen }} />);
  await click('Prepare shift handover');
  await click('Copy handover');
  expect(copy).not.toHaveBeenCalled();
  expect(api.notifications).toHaveBeenCalledTimes(1);
  expect(markSeen).not.toHaveBeenCalled();
});

it.each(['close', 'hide', 'refresh', 'deadline', 'timeout'])('prevents duplicate checks and cancels a pending shift copy after %s', async action => {
  await open();
  let finish;
  api.incidents.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const button = panel().getByRole('button', { name: 'Copy handover' });
  await click('Copy handover');
  await click('Copy handover');
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(api.incidents).toHaveBeenCalledTimes(3);
  if (action === 'close') await click('Prepare shift handover');
  if (action === 'hide') fireEvent(document, new Event('visibilitychange'));
  if (action === 'refresh') await click('Refresh handover');
  if (action === 'deadline') vi.setSystemTime(now + 60001);
  if (action === 'timeout') await act(async () => vi.advanceTimersByTimeAsync(30001));
  await act(async () => finish(feed));
  expect(copy).not.toHaveBeenCalled();
});

it('requires another review when missing incident records return before copying', async () => {
  api.incidents.mockRejectedValue(Error('unavailable'));
  await open();
  expect(panel().getByText(/Could not confirm service warnings/)).toBeVisible();
  api.incidents.mockResolvedValue(feed);
  await click('Copy handover');
  expect(copy).not.toHaveBeenCalled();
  expect(panel().getByRole('status')).toHaveTextContent(/linked tickets/);
  await click('Refresh handover');
  await click('Copy handover');
  expect(copy.mock.calls[0][0]).toContain(incident.id);
});

it('does not copy a partial report when access is refused on recheck', async () => {
  api.incidents.mockRejectedValue(Error('unavailable'));
  await open();
  api.incidents.mockRejectedValue(Object.assign(Error('private'), { status: 403 }));
  await click('Copy handover');
  expect(copy).not.toHaveBeenCalled();
  expect(panel().getByRole('status')).toHaveTextContent(/shift lead/);
});

it('leaves focus on the control chosen while a release is being checked', async () => {
  await open();
  let finish;
  api.releases.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('Copy handover');
  const toggle = panel().getByRole('button', { name: 'Prepare shift handover' });
  toggle.focus();
  await act(async () => finish({ ...release, runs: [], next: 'NOTHING' }));
  expect(toggle).toHaveFocus();
  expect(copy).not.toHaveBeenCalled();
});

it('blocks a stale copy even before a sleeping tab processes its timers', async () => {
  await open();
  vi.setSystemTime(now + 300001);
  await click('Copy handover');
  expect(copy).not.toHaveBeenCalled();
  expect(panel().getByText(/Refresh before copying/)).toBeVisible();
});

it('keeps practice or unidentified results off the clipboard', async () => {
  api.releases.mockResolvedValue({ ...release, preview: true });
  await open();
  expect(panel().getByText(/Practice only/)).toBeVisible();
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
  api.releases.mockResolvedValue({ ...release, preview: undefined });
  await click('Refresh handover');
  expect(panel().getByText(/could not be prepared/)).toBeVisible();
});

it('excludes previously available information on failure and offers a manual copy', async () => {
  await open();
  api.incidents.mockRejectedValue(new Error('private-error'));
  await click('Refresh handover');
  copy.mockRejectedValueOnce(new Error('Denied'));
  await click('Copy handover');
  expect(copy.mock.calls[0][0]).toContain('Could not confirm service warnings, open incidents');
  expect(copy.mock.calls[0][0]).not.toContain(incident.id);
  expect(panel().getByText(/Select and copy/)).toBeVisible();
  api.overview.mockRejectedValue(new Error('private-error'));
  api.releases.mockRejectedValue(new Error('private-error'));
  await click('Refresh handover');
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
});

it('keeps a second warning separate and asks Support to check a recovery', () => {
  const alarms = [{ ...feed.alarms[0], changedAt: now }];
  const note = shiftNote({ ...feed, alarms }, overview, release, now);
  expect(note).toContain('Compare start times');
  expect(note).toContain('Warning status unknown');
  expect(note).toContain(incident.id);
  const cleared = shiftNote({ ...feed, alarms: [{ ...alarms[0], state: 'OK' }] }, overview, release, now);
  expect(cleared).toContain('Check recovery');
  expect(cleared).toContain('original task works');
  const unknown = shiftNote({ ...feed, reachable: false }, overview, release, now);
  expect(unknown).toContain('Warning status unknown');
  expect(unknown).not.toContain('Urgent');
});

it('retains active warnings without allowing duplicate tracking when incident records are missing', () => {
  const result = { data: { ...feed, incidents: null }, reload: vi.fn() };
  const { rerender } = render(<CloudIncidents canEdit result={result} />, { wrapper: GuardProvider });
  expect(screen.getByText(/Open incident count unknown/)).toBeVisible();
  expect(screen.getByText('Warning active')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Track incident' })).toBeNull();
  rerender(<CloudIncidents canEdit result={{ ...result, data: { ...result.data, alarms: [{ ...feed.alarms[0], state: 'OK' }] } }} />);
  expect(screen.queryByText(/No active warnings/)).toBeNull();
  rerender(<CloudIncidents canEdit incidentId={incident.id} result={{ ...result, data: { ...feed, connected: false, reachable: false } }} />);
  expect(screen.getByText(/Cloud alerts are not connected/)).toBeVisible();
  expect(screen.getByText(/The current warning level is unknown/, { selector: 'p' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Record fix in progress' })).toBeNull();
});

it('stops copying on an inbox change and keeps a saved platform warning after refresh', async () => {
  const reload = vi.fn(), markSeen = vi.fn();
  const home = events => <DeveloperHome me={{ role: 'VIEWER' }} go={vi.fn()} notifications={{
    events, data: { events, preview: false }, reload, markSeen,
  }} />;
  const { rerender } = render(home([]));
  await click('Prepare shift handover');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(panel().getByRole('button', { name: 'Copy handover' })).toBeVisible();
  const saved = { kind: 'PLATFORM_CHECK', id: 'private-check', label: 'private-label' };
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [saved], preview: false });
  rerender(home([saved]));
  expect(panel().getByText(/Notifications changed/)).toBeVisible();
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
  await click('Refresh handover');
  expect(reload).toHaveBeenCalledTimes(2);
  await click('Copy handover');
  expect(copy.mock.calls[0][0]).toContain('A saved platform check needs attention');
  expect(copy.mock.calls[0][0]).not.toContain('private-');
  expect(markSeen).not.toHaveBeenCalled();
});

it('includes an unmatched warning and release decision even when other work is present', () => {
  const inbox = { events: [
    { kind: 'ALARM', alarmId: incident.alarmId, at: now, label: 'private-new' },
    { kind: 'APPROVAL', runId: 88, label: 'private-release' },
  ] };
  const note = shiftNote(feed, overview, release, now, now, inbox);
  expect(note).toContain('Notifications and Daily overview differ');
  expect(note).toContain('Notifications and Releases disagree');
  expect(note).toContain('#43');
  expect(note).not.toMatch(/private-|#55/);
});

it('recognises the same incident and decision without copying a second warning or exposing names', () => {
  const event = { kind: 'INCIDENT', step: incident.step, incidentId: incident.id, detectedAt: incident.detectedAt,
    alarmId: incident.alarmId, alarmState: 'ALARM', contact: incident.contact };
  const note = events => shiftNote(feed, overview, release, now, now, { incomplete: false, events });
  const current = note([event, { kind: 'APPROVAL', runId: 55 }]);
  expect(current.match(/Urgent/g)).toHaveLength(1);
  expect(current).toContain('Team update by');
  expect(current).toContain('#55');
  expect(current).not.toMatch(/private-|differ|disagree/);
  for (const changes of [[], [{ ...event, contact: null }], [{ ...event, step: 'FIX_IN_PROGRESS' }]]) {
    const stale = note(changes);
    expect(stale).toContain('Notifications and Daily overview differ');
    expect(stale).not.toMatch(/Team update by|private-|#55/);
  }
});

it('flags a disappearing warning once and keeps the previous service claim out of the note', () => {
  const note = shiftNote({ ...feed, incidents: [] }, overview, release, now, now, { incomplete: false, events: [] });
  expect(note.match(/Urgent/g)).toHaveLength(1);
  expect(note).toContain('Notifications and Daily overview differ');
  expect(note).not.toContain('check for an existing record');
});

it('hands over a partial rollout alongside a decision without sharing private details or excluded destinations', () => {
  const evidence = { target: 'a'.repeat(40), status: 'PARTIAL', rows: [
    { id: 'api', status: 'CHECKED' }, { id: 'platform', status: 'DIFFERENT', note: 'private-note' },
    { id: 'books', status: 'UNCHANGED' }, { id: 'private-name', status: 'UNKNOWN' },
  ] };
  const note = shiftNote(feed, overview, { ...release, evidence }, now);
  expect(note).toContain('Only part of the update is confirmed');
  expect(note).toContain('Check with the release owner about Platform apps.');
  expect(note).toContain('Release decision');
  expect(note).toContain('/releases?focus=publication');
  expect(note).not.toMatch(/Standalone Books|private-/);
});

it('requires a fresh incident read when a second support ticket arrives during handover', async () => {
  const notice = { kind: 'INCIDENT', incidentId: incident.id, id: 'incident:1', alarmId: incident.alarmId,
    alarmState: 'ALARM', step: incident.step, contact: incident.contact, supportCount: 1 };
  const home = count => <DeveloperHome me={{ role: 'VIEWER' }} go={vi.fn()} notifications={{
    data: { preview: false, events: [{ ...notice, supportCount: count }] }, events: [notice], reload: vi.fn(),
  }} />;
  const { rerender } = render(home(1));
  await click('Prepare shift handover');
  expect(panel().getByRole('button', { name: 'Copy handover' })).toBeVisible();
  vi.spyOn(api, 'notifications').mockResolvedValue({ preview: false, events: [{ ...notice, supportCount: 2 }] });
  rerender(home(2));
  expect(panel().getByText(/Notifications changed/)).toBeVisible();
  expect(panel().queryByRole('button', { name: 'Copy handover' })).toBeNull();
  await click('Refresh handover');
  expect(panel().getByText(/linked tickets differ/i)).toBeVisible();
  expect(panel().getByText(/This note includes/)).toHaveFocus();
  expect(panel().queryByText(/1 linked support ticket/)).toBeNull();
  const extra = { kind: 'SUPPORT', code: 'private-second', symptom: 'private-description' };
  vi.mocked(api.incidents).mockResolvedValue({ ...feed, incidents: [{ ...incident, events: [...incident.events, extra] }] });
  await click('Refresh handover');
  await click('Copy handover');
  expect(copy.mock.calls[0][0]).toContain('2 linked support tickets.');
  expect(copy.mock.calls[0][0]).toContain('each ticket separately');
  expect(copy.mock.calls[0][0]).not.toMatch(/private-|differ/);
  expect(copy).toHaveBeenCalledTimes(1);
});

it('retains the incident start and only shares a matching warning clearance time', () => {
  const cleared = { ...feed, alarms: [{ ...feed.alarms[0], state: 'OK', changedAt: now }] };
  const notice = { kind: 'INCIDENT', incidentId: incident.id, alarmId: incident.alarmId, alarmState: 'OK', contact: incident.contact };
  const note = clearedAt => shiftNote(cleared, overview, release, now, now, { events: [{ ...notice, clearedAt }] });
  expect(note(now)).toMatch(/Started .*10:29.*IST\nWarning cleared .*10:30.*IST/);
  expect(note(now)).toContain('before repeating a save or payment');
  expect(note(now + 60000)).toContain('Notifications and Daily overview differ');
  expect(note(now + 60000)).not.toMatch(/Warning cleared|Check recovery/);
});
