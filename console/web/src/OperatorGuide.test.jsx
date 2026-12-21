import React from 'react';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from './api';
import App from './App';
import CloudIncidents from './CloudIncidents';
import Enrol from './Enrol';
import IncidentBrief from './IncidentBrief';
import { GuardProvider, useLoad } from './kit';
import { useNotifications } from './Notifications';
import { guides, roleNotes } from './operatorGuides';
import { shiftAdvice } from './operatorStatus';

const overview = { data: {
  rows: ['api', 'security', 'backup', 'tests'].map(key => ({ key, tone: 'ok', checkedAt: 1000 })),
  failedPulls: [],
} };
const feed = { data: { connected: true, reachable: true, alarms: [{ state: 'OK' }], incidents: [] } };
const releases = { data: { reachable: true, next: 'NOTHING', runs: [] } };

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

it.each(['VIEWER', 'ENGINEER', 'OWNER'])('offers help for exactly the screens available to a %s', async role => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(api, 'me').mockResolvedValue({ id: 'member', name: 'Operator', role, authenticator: true });
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [] });
  vi.spyOn(api, 'overview').mockResolvedValue(overview.data);
  vi.spyOn(api, 'incidents').mockResolvedValue(feed.data);
  vi.spyOn(api, 'releases').mockResolvedValue(releases.data);
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText('How to use this page'));
  const guide = within(screen.getByText(roleNotes[role]).closest('details'));
  const paths = Object.keys(guides).filter(path => path !== '/' && (role === 'OWNER' || path !== '/members'));
  expect(guide.getAllByRole('link').map(a => a.getAttribute('href')).sort()).toEqual(paths.sort());
  for (const path of paths) {
    expect(guides[path].steps).toHaveLength(3);
    expect(guides[path].verify).toBeTruthy();
    expect(guides[path].help).toBeTruthy();
  }
  const input = guide.getByRole('searchbox');
  await user.type(input, 'request id');
  expect(guide.getByText('Request ID')).toBeVisible();
  expect(guide.getByRole('link')).toHaveAttribute('href', '/monitoring');
  await user.clear(input);
  await user.type(input, 'unmatchedword');
  expect(guide.getByRole('status')).toHaveTextContent('No matches');
  await user.clear(input);
  await user.click(guide.getByText(guides['/notifications'].goal));
  expect(window.location.pathname).toBe('/notifications');
  expect(screen.getByRole('main')).toHaveFocus();
  expect(screen.getByText('How to use this page').closest('details').open).toBe(false);
});

it('prioritises customer warnings, links to the correct incident, and labels sample data', () => {
  const alarms = { data: { ...feed.data, preview: true, alarms: [{ state: 'ALARM', id: 'clor-api-errors' }],
    incidents: [{ id: 'case 2', alarmId: 'clor-api-errors', owner: 'Lee', step: 'INVESTIGATING' }] } };
  const advice = shiftAdvice(overview, alarms, releases, 'VIEWER');
  expect(advice).toMatchObject({ tone: 'bad', preview: true, href: '/monitoring?incident=case%202' });
  expect(advice.detail).toContain('Lee');
  expect(advice.detail).toContain('save');
});

it('does not report all clear while waiting, missing a check or after a failed refresh', () => {
  expect(shiftAdvice(overview, feed, releases).tone).toBe('ok');
  expect(shiftAdvice({ loading: true }, feed, releases).href).toBeNull();
  expect(shiftAdvice({ ...overview, error: Error() }, feed, releases).href).toBe('/overview');
  expect(shiftAdvice(overview, { ...feed, error: Error() }, releases).href).toBe('/monitoring');
  expect(shiftAdvice(overview, { data: { reachable: true, alarms: [] } }, releases).tone).toBe('warn');
  expect(shiftAdvice(overview, feed, { ...releases, error: Error() }).tone).toBe('warn');
  expect(shiftAdvice({ data: { rows: [{ key: 'api', tone: 'bad', checkedAt: 1 }] } }, feed, releases).href).toBe('/control?task=health');
  const waiting = { data: { reachable: true, next: 'BUSY', runs: [{ id: 72, status: 'waiting' }] } };
  expect(shiftAdvice(overview, feed, waiting, 'VIEWER').detail).toContain('Notify');
  expect(shiftAdvice(overview, feed, waiting, 'OWNER').detail).toContain('Confirm');
});

it('copies only a safe practice handover and labels an unavailable alert as unknown', async () => {
  const user = userEvent.setup();
  const incident = { id: 'case-1', alarmId: 'clor-api-errors', owner: 'Private name', events: [{ note: 'Private records' }] };
  render(<IncidentBrief preview available={false} incident={incident} alarm={{ state: 'OK', detail: 'Private contact' }} />);
  await user.click(screen.getByText('Prepare an internal handover'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const text = await navigator.clipboard.readText();
  expect(text).toContain('PRACTICE ONLY');
  expect(text).toContain('case-1');
  expect(text).toContain('Current status unknown');
  expect(text).not.toMatch(/Private|Warning cleared/);
});

it('creates a single setup key even when React repeats the setup effect', async () => {
  const setup = vi.spyOn(api, 'setupAuthenticator').mockResolvedValue({ qr: '/test.png', secret: 'example' });
  render(<React.StrictMode><Enrol me={{ name: 'Operator' }} /></React.StrictMode>);
  await screen.findByAltText('QR code for your authenticator app');
  expect(setup).toHaveBeenCalledTimes(1);
});

it('keeps a shared browser’s read state separate even with a previous service version', async () => {
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [{ id: 'alert' }] });
  for (const [member, unread] of [['a', 1], ['b', 1], ['a', 0], [undefined, 1], [undefined, 1]]) {
    const { result, unmount } = renderHook(() => useNotifications(member));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.unread).toBe(unread);
    act(() => result.current.markSeen(['alert']));
    unmount();
  }
  expect(localStorage.getItem('clor.console.notifications.undefined')).toBeNull();
});

it('keeps a newer failure visible if an earlier request finally succeeds', async () => {
  let resolve;
  const old = new Promise(done => { resolve = done; });
  const load = vi.fn().mockReturnValueOnce(old).mockRejectedValueOnce(Error('offline'));
  const { result } = renderHook(() => useLoad(load));
  await act(() => result.current.reload());
  await act(async () => { resolve('working'); await old; });
  expect(result.current.error.message).toBe('offline');
  expect(result.current.data).toBeNull();
});

it('distinguishes missing readings from cleared warnings and withholds stale actions', () => {
  const show = (alarms, error) => <GuardProvider><CloudIncidents canEdit result={{ data: { ...feed.data, alarms }, error }} alarmId="alert" /></GuardProvider>;
  const { rerender } = render(show([]));
  expect(screen.getByText(/No alert readings/)).toBeVisible();
  rerender(show([{ id: 'alert', state: 'OK' }]));
  expect(screen.getByText(/This warning has cleared/)).toBeVisible();
  const active = [{ id: 'alert', state: 'ALARM', title: 'Example warning', changedAt: 1000 }];
  rerender(show(active));
  expect(screen.getByRole('button', { name: 'Track incident' })).toBeEnabled();
  rerender(show(active, Error('offline')));
  expect(screen.queryByRole('button', { name: 'Track incident' })).toBeNull();
  expect(screen.queryByText('Example warning')).toBeNull();
  expect(screen.getByText(/Cloud alerts could not be refreshed/)).toBeVisible();
});
