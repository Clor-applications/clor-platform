import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './api';
import { serviceCheck } from './operatorStatus';
import DeveloperHome from './DeveloperHome';
import Knowledge from './Knowledge';
import Overview from './Overview';

const at = Date.UTC(2026, 11, 7, 9, 30);
const overview = {
  liveApi: { revision: 'rel-012abcd', percent: 100, checkedAt: at },
  rows: [{ key: 'api', name: 'API', tone: 'ok', state: 'Working', checkedAt: at }, { key: 'tests', tone: 'ok' }],
  failedPulls: [{ number: 55, title: 'Invoice checks', area: 'Books', author: 'developer', pushedAt: at }],
};
const alarms = {
  reachable: true,
  alarms: [{ id: 'clor-api-errors', state: 'ALARM', title: 'API errors are elevated', area: 'Shared API', changedAt: at }],
  incidents: [{ id: 'books-demo', alarmId: 'clor-api-errors', step: 'INVESTIGATING', owner: 'Engineer', detectedAt: at,
    events: [{ kind: 'REQUEST', request: { operation: 'Create Books invoice' } }] }],
};
const releases = { reachable: true, runs: [{ id: 22, status: 'waiting', actor: 'owner', title: 'Release Books' }], next: 'BUSY' };

beforeEach(() => {
  vi.spyOn(api, 'overview').mockResolvedValue(overview);
  vi.spyOn(api, 'incidents').mockResolvedValue(alarms);
  vi.spyOn(api, 'releases').mockResolvedValue(releases);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('Daily overview', () => {
  it('keeps the original task in review when the alarm clears before verification', async () => {
    vi.mocked(api.incidents).mockResolvedValue({ ...alarms, alarms: [{ ...alarms.alarms[0], state: 'OK', changedAt: at + 1000 }] });
    render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} />);
    const checks = within(await screen.findByRole('list', { name: 'Recent health checks' }));
    expect(await checks.findByRole('link', { name: /API Needs retest/ })).toHaveAttribute('href', '/monitoring?incident=books-demo');
  });

  it('prioritizes one tracked firing alarm and links to its incident, guide, check and release', async () => {
    const go = vi.fn();
    render(<DeveloperHome go={go} me={{ role: 'ENGINEER' }} />);
    const queue = within(await screen.findByRole('region', { name: 'Needs attention' }));
    const checks = within(await screen.findByRole('list', { name: 'Recent health checks' }));
    expect(await checks.findByRole('link', { name: /API Warning active/ })).toHaveAttribute('href', '/monitoring?incident=books-demo');
    expect(checks.queryByText('Working')).toBeNull();
    const incident = await queue.findByRole('link', { name: 'Open incident' });
    expect(incident.getAttribute('href')).toBe('/monitoring?incident=books-demo');
    expect(queue.getAllByRole('listitem')[0].textContent).toContain('Opened by Engineer');
    expect(queue.queryByRole('link', { name: 'Open alert' })).toBeNull();
    expect(queue.getByRole('link', { name: /Books invoice won’t save/ }).getAttribute('href')).toBe('/knowledge?guide=books-save');
    expect(queue.getByRole('link', { name: 'Review change' }).getAttribute('href')).toBe('/pulls?pull=55');
    expect((await screen.findByRole('link', { name: 'Review release' })).getAttribute('href')).toBe('/releases?run=22');
    expect(screen.getByText('rel-012abcd')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find request' }).getAttribute('href')).toBe('/monitoring?focus=request');
  });

  it('keeps urgent alerts within reach when filtering for failed checks', async () => {
    render(<DeveloperHome go={vi.fn()} me={{ role: 'ENGINEER' }} />);
    await screen.findByRole('link', { name: 'Open incident' });
    fireEvent.click(screen.getByRole('button', { name: /^Checks/ }));
    expect(screen.queryByRole('link', { name: 'Open incident' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Review change' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /1 urgent alert/ }));
    expect(screen.getByRole('link', { name: 'Open incident' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Review change' })).toBeNull();
  });

  it('retains the incident during an outage without showing a stale firing status or live release', async () => {
    vi.mocked(api.incidents).mockResolvedValue({ ...alarms, reachable: false });
    vi.mocked(api.overview).mockRejectedValue(new Error('Overview unavailable'));
    vi.mocked(api.releases).mockResolvedValue({ ...releases, reachable: false });
    render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} />);
    expect(await screen.findByText('Cloud alarm status is unavailable.')).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Open incident' })).toBeTruthy();
    expect(screen.queryByText('Action needed now')).toBeNull();
    expect(screen.queryByText('rel-012abcd')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Recent health checks' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Find request' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Find by ticket' })).toHaveAttribute('href', '/monitoring?focus=ticket');
  });

  it('opens a client guide without putting the full call description in the address', async () => {
    const go = vi.fn();
    const home = render(<DeveloperHome go={go} me={{ role: 'VIEWER' }} />);
    const search = await screen.findByRole('searchbox', { name: 'Search the Knowledge base' });
    fireEvent.change(search, { target: { value: 'discount approval private999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(go).toHaveBeenCalledWith('/knowledge?guide=client-quote');
    home.unmount();
    render(<Knowledge go={go} />);
    fireEvent.change(screen.getByLabelText('Search articles'), { target: { value: 'how do I reschedule a demo?' } });
    expect(screen.getByRole('link', { name: /A client needs a demo/ })).toHaveAttribute('href', '/knowledge?guide=client-demo');
  });

  it('opens the payment guide before the renewal guide and passes only a fixed question to Ops', async () => {
    const go = vi.fn();
    const home = render(<DeveloperHome go={go} me={{ role: 'VIEWER' }} />);
    const input = await screen.findByRole('searchbox', { name: 'Search the Knowledge base' });
    fireEvent.change(input, { target: { value: 'renewal charged twice private999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(go).toHaveBeenCalledWith('/knowledge?guide=client-payment');
    home.unmount();
    window.history.replaceState({}, '', go.mock.calls[0][0]);
    render(<Knowledge go={go} />);
    expect(screen.getByText(/Do not ask them to pay again/)).toBeVisible();
    expect(screen.getByText(/Please hold off on paying again/)).toBeVisible();
    expect(screen.getByText(/check the conversation before sending another/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Find Ops shortcuts/ })).toHaveAttribute('href', '/control?task=operations&question=client-payment');
  });

  it('explains each invoice status without reading client data or changing the case', () => {
    window.history.replaceState({}, '', '/knowledge?guide=client-payment');
    const go = vi.fn();
    render(<Knowledge go={go} />);
    const select = screen.getByRole('combobox', { name: 'What does the CLOR invoice say?' });
    for (const [value, words] of [
      ['Payment under review', /Leave this invoice out of reminders/],
      ['Check payment', /does not prove that money moved.*Plan & seats.*Check payment status.*same invoice/],
      ['Paid', /second charge/],
      ['Paid but an attempt failed', /Do not ask for another payment.*Failed attempts.*two debits/],
      ['Due, unpaid or overdue', /before sending a reminder/],
      ['Cancelled', /Do not pay a cancelled invoice/],
      ['Cannot find it', /without asking for a screenshot/],
    ]) {
      fireEvent.change(select, { target: { value } });
      expect(screen.getByText(words)).toBeVisible();
    }
    expect(screen.queryByText(/second charge/)).toBeNull();
    expect(go).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?guide=client-payment');
  });

  it('routes staff sign-in to the Console article without a client handover', async () => {
    const go = vi.fn();
    render(<DeveloperHome go={go} me={{ role: 'VIEWER' }} />);
    const input = await screen.findByRole('searchbox', { name: 'Search the Knowledge base' });
    fireEvent.change(input, { target: { value: 'Cannot log in to Console private999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(go).toHaveBeenCalledWith('/knowledge?guide=sign-in');
  });

  it('puts possible exposure ahead of billing even under a different category', () => {
    window.history.replaceState({}, '', '/knowledge?section=platform');
    render(<Knowledge go={vi.fn()} initialQuery="another company payment" />);
    expect(screen.getByRole('link', { name: /another company’s records/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /payment looks missing/ })).toBeNull();
  });

  it('opens Knowledge with the submitted query and shows only matching articles', async () => {
    const go = vi.fn();
    const home = render(<DeveloperHome go={go} me={{ role: 'ENGINEER' }} />);
    await screen.findByText('rel-012abcd');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the Knowledge base' }), { target: { value: 'invoice posting' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(go).toHaveBeenCalledWith('/knowledge', { knowledgeQuery: 'invoice posting' });
    home.unmount();
    render(<Knowledge go={vi.fn()} initialQuery={go.mock.calls[0][1].knowledgeQuery} />);
    expect(screen.getByRole('link', { name: /Books invoice won’t save/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Can’t sign in/ })).toBeNull();
  });
});

describe('Shared service results', () => {
  const apiRow = overview.rows[0];
  it('distinguishes a later warning from the previous incident', () => {
    const data = { ...alarms, alarms: [{ ...alarms.alarms[0], changedAt: at + 1 }] };
    expect(serviceCheck(apiRow, { data })).toMatchObject({ state: 'Warning active', monitor: '/monitoring?alarm=clor-api-errors' });
  });

  it('preserves a failed check and limits a successful result to what was checked', () => {
    const failed = { ...apiRow, tone: 'bad', state: 'Not answering' };
    expect(serviceCheck(failed, { data: alarms })).toBe(failed);
    const data = { ...alarms, alarms: [{ id: 'clor-db-busy', state: 'ALARM' }], incidents: [{ ...alarms.incidents[0], step: 'VERIFIED' }] };
    expect(serviceCheck(apiRow, { data })).toMatchObject({ state: 'Responding', tone: 'ok' });
    expect(serviceCheck(apiRow, { data: alarms, error: new Error('Expired') })).toMatchObject({ state: 'Responding', tone: 'none' });
    expect(serviceCheck(apiRow, { data: { ...data, incidents: undefined } }).tone).toBe('none');
    expect(serviceCheck(apiRow, { data: { ...data, alarms: [{ state: 'UNKNOWN' }] } }).tone).toBe('none');
  });
});

describe('Platform status', () => {
  it('clears previously healthy results after a failed refresh and retries', async () => {
    vi.mocked(api.overview).mockResolvedValue({ rows: [overview.rows[0]] });
    render(<Overview />);
    await screen.findByRole('button', { name: 'API' });
    vi.mocked(api.overview).mockRejectedValueOnce(new Error('Service offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Service offline')).toBeTruthy();
    expect(screen.queryByText('Responding')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Responding')).toBeTruthy();
  });
});

it('opens the new warning separately from a previous investigation for the same service', async () => {
  vi.mocked(api.incidents).mockResolvedValue({ ...alarms, alarms: [{ ...alarms.alarms[0], changedAt: at + 5000 }] });
  render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} />);
  const queue = within(await screen.findByRole('region', { name: 'Needs attention' }));
  const href = '/monitoring?alarm=clor-api-errors';
  expect(await queue.findByRole('link', { name: 'Open alert' })).toHaveAttribute('href', href);
  expect(screen.getByRole('link', { name: 'View warning' })).toHaveAttribute('href', href);
  expect(queue.getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/monitoring?incident=books-demo');
  expect(queue.getAllByRole('listitem')[0]).toHaveTextContent('Check both start times');
});

it('keeps an independent service failure and failed data change visible alongside an incident', async () => {
  vi.mocked(api.overview).mockResolvedValue({ ...overview, rows: [
    { key: 'api', name: 'API', tone: 'bad', state: 'Not answering', checkedAt: at },
    { key: 'migration', tone: 'bad', state: 'Last run failed', checkedAt: at },
  ] });
  render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} />);
  const queue = within(screen.getByRole('region', { name: 'Needs attention' }));
  expect(await queue.findByRole('link', { name: 'Open incident' })).toBeVisible();
  expect(queue.getByRole('link', { name: 'Check health' })).toHaveAttribute('href', '/control?task=health');
  expect(queue.getByText('A database change failed')).toBeVisible();
  fireEvent.click(queue.getByRole('button', { name: /^Checks/ }));
  expect(queue.getByRole('button', { name: /2 urgent alerts/ })).toBeVisible();
});

it('does not show an empty queue when notifications have new warnings or platform checks', async () => {
  const clean = { failedPulls: [], rows: ['api', 'tests', 'backup', 'security'].map(key => ({ key, checkedAt: at, tone: 'ok' })) };
  vi.mocked(api.overview).mockResolvedValue(clean);
  vi.mocked(api.incidents).mockResolvedValue({ reachable: true, alarms: [{ id: 'clor-db-busy', state: 'OK', changedAt: at }], incidents: [] });
  const home = events => <DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} notifications={{ events, data: { events } }} />;
  const { rerender } = render(home([]));
  await screen.findByText(/No active alerts/);
  rerender(home([{ id: 'new', kind: 'ALARM', at: at + 1000, alarmId: 'clor-db-busy' }, { kind: 'PLATFORM_CHECK' }]));
  expect(screen.queryByText(/No active alerts/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Review notifications' })).toHaveAttribute('href', '/notifications');
  expect(screen.getByRole('link', { name: 'Find saved check' })).toHaveAttribute('href', '/notifications');
});

it('withholds old contact details and an outdated approval link when the two readings disagree', async () => {
  vi.mocked(api.incidents).mockResolvedValue({ ...alarms, incidents: [{ ...alarms.incidents[0], contact: {
    name: 'Former lead', available: true, at, nextAt: at + 1000,
  } }] });
  const events = [{ kind: 'INCIDENT', incidentId: 'books-demo', alarmId: 'clor-api-errors', alarmState: 'ALARM',
    step: 'INVESTIGATING', detectedAt: at, contact: { name: 'New lead', available: true, at, nextAt: at + 5000 } },
  { kind: 'APPROVAL', runId: 44 }];
  render(<DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} notifications={{ events, data: { events } }} />);
  expect(await screen.findByText('Confirm a service warning now')).toBeVisible();
  expect(screen.getByText('Check which release is waiting')).toBeVisible();
  expect(screen.queryByText(/Former lead/)).toBeNull();
  expect(screen.queryByRole('link', { name: 'Review release' })).toBeNull();
});

it('stops claiming there is no incident once a colleague starts investigating', async () => {
  vi.mocked(api.incidents).mockResolvedValue({ ...alarms, incidents: [] });
  const home = events => <DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} notifications={{ events, data: { incomplete: false, events } }} />;
  const { rerender } = render(home([{ kind: 'ALARM', alarmId: 'clor-api-errors', at }]));
  await screen.findByText(/No open incident/);
  rerender(home([{ kind: 'INCIDENT', alarmId: 'clor-api-errors', incidentId: 'new', detectedAt: at, alarmState: 'ALARM' }]));
  expect(screen.queryByText(/No open incident/)).toBeNull();
  expect(screen.getByText('Confirm a service warning now')).toBeVisible();
});

it.each([
  ['client-ticket', 'A client is waiting for a ticket update', [
    ['With CLOR', /planned call/], ['Waiting for you', /same ticket/],
    ['Solved', /reopens/], ['Closed', /new ticket/], ['Cannot find it', /All statuses/],
  ]],
  ['client-check', 'Support asked the client to check a fix', [
    ['Check the original task', /payment/], ['With Support again', /same number/],
    ['Check your answer', /Retry same result/], ['It works now', /solves/],
    ['Still not working', /open/],
  ]],
])('explains the client’s exact ticket wording in %s without sending an answer', (id, title, options) => {
  window.history.replaceState({}, '', '/knowledge?guide=' + id);
  const go = vi.fn();
  render(<Knowledge go={go} />);
  expect(screen.getByRole('heading', { name: title })).toHaveFocus();
  const select = screen.getByRole('combobox', { name: 'What does the ticket say?' });
  for (const [value, advice] of options) {
    fireEvent.change(select, { target: { value } });
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(advice);
  }
  expect(go).not.toHaveBeenCalled();
  expect(window.location.search).toBe('?guide=' + id);
  expect(screen.getByRole('link', { name: /Find Ops shortcuts/ })).toHaveAttribute('href', '/control?task=operations&question=' + id);
});

describe('Console guidance for the signed-in role', () => {
  it.each([
    ['site is down', 'outage', 'Ask the engineer on duty now'],
    ['where do I find a request ID', 'find-a-request', 'Only engineers and owners can look it up'],
    ['invoice won’t save', 'books-save', 'Check for a saved invoice first'],
    ['release failed', 'release-failure', 'Only an owner can approve'],
    ['how do I use Console', 'engineering-console', 'Start with Daily overview'],
    ['site is down and I see another company’s invoice', 'client-privacy', 'Check first'],
  ])('takes a Viewer from “%s” to instructions they can follow', async (query, id, advice) => {
    const go = vi.fn();
    const home = render(<DeveloperHome me={{ role: 'VIEWER' }} go={go} />);
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search the Knowledge base' }), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    // A save question starts with the general duplicate check, then links to Books.
    expect(go).toHaveBeenCalledWith('/knowledge?guide=' + (id === 'books-save' ? 'client-save' : id));
    home.unmount();
    window.history.replaceState({}, '', go.mock.calls[0][0]);
    const view = render(<Knowledge me={{ role: 'VIEWER' }} go={go} />);
    if (id === 'books-save') {
      fireEvent.click(screen.getByRole('link', { name: /Books invoice won’t save/ }));
      expect(go).toHaveBeenLastCalledWith('/knowledge?guide=books-save');
      window.history.replaceState({}, '', go.mock.lastCall[0]);
      view.rerender(<Knowledge me={{ role: 'VIEWER' }} go={go} />);
    }
    const page = within(screen.getByRole('article'));
    expect(page.getByText(new RegExp(advice))).toBeVisible();
    expect(page.queryByRole('link', { name: 'Find request' })).toBeNull();
    expect(page.queryByText(/Track it if|Check recovery and close|Use the release approval step/)).toBeNull();
    if (id !== 'client-privacy') {
      expect(page.getByText(/What you can do as a Viewer/)).toBeVisible();
      expect(page.getByText(/Prepare a private handover/)).toBeVisible();
    }
  });

  it.each(['ENGINEER', 'OWNER'])('links a %s to the actual request field and keeps approvals with owners', role => {
    window.history.replaceState({}, '', '/knowledge?guide=find-a-request');
    const go = vi.fn();
    const view = render(<Knowledge me={{ role }} go={go} />);
    expect(screen.getByRole('link', { name: 'Find request' })).toHaveAttribute('href', '/monitoring?focus=request');
    window.history.replaceState({}, '', '/knowledge?guide=release-failure');
    view.rerender(<Knowledge me={{ role }} go={go} />);
    expect(screen.getByText(role === 'OWNER' ? /Approval cannot be undone/ : /Only an owner can approve/)).toBeVisible();
    expect(screen.queryByText(/What you can do as a Viewer/)).toBeNull();
  });

  it('resets the handover and restores keyboard focus when leaving an article', () => {
    window.history.replaceState({}, '', '/knowledge?guide=outage');
    const go = vi.fn();
    const view = render(<Knowledge go={go} initialQuery="private999" />);
    const toggle = screen.getByText(/Prepare a private handover/);
    fireEvent.click(toggle);
    const note = screen.getByRole('article').querySelector('pre');
    expect(note.textContent).toMatch(/affected tasks/);
    expect(note.textContent).not.toContain('private999');
    window.history.replaceState({}, '', '/knowledge?guide=release-failure');
    view.rerender(<Knowledge go={go} />);
    expect(screen.getByText(/Prepare a private handover/).parentElement.open).toBe(false);
    window.history.replaceState({}, '', '/knowledge');
    view.rerender(<Knowledge go={go} />);
    expect(screen.getByLabelText('Search articles')).toHaveFocus();
  });
});

it('directs the Viewer to the exact open incident for a client retest and withholds it when the readings differ', async () => {
  const clearedAt = at + 10000;
  vi.mocked(api.incidents).mockResolvedValue({ ...alarms, preview: false, alarms: [{ ...alarms.alarms[0], state: 'OK', changedAt: clearedAt }] });
  const home = time => {
    const events = [{ id: 'incident:1', kind: 'INCIDENT', incidentId: 'books-demo', alarmId: 'clor-api-errors', alarmState: 'OK', clearedAt: time }];
    return <DeveloperHome go={vi.fn()} me={{ role: 'VIEWER' }} notifications={{ events, data: { events } }} />;
  };
  const { rerender } = render(home(clearedAt));
  expect(await screen.findByRole('link', { name: 'Review recovery' })).toHaveAttribute('href', '/monitoring?incident=books-demo');
  expect(screen.getByText(/Ask support to confirm the original task/)).toBeVisible();
  expect(screen.getByText('Check recovery')).toBeVisible();
  rerender(home(clearedAt + 30000));
  expect(screen.queryByText('Check recovery')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Review recovery' })).toBeNull();
  expect(screen.getByText('Confirm the latest incident update')).toBeVisible();
  expect(screen.getByRole('link', { name: /API Confirm status/ })).toHaveAttribute('href', '/monitoring');
});
