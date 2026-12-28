import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from './api';
import SupportReport from './SupportReport';
import RequestLookup from './RequestLookup';
import CloudIncidents from './CloudIncidents';
import { exact, GuardProvider } from './kit';

vi.mock('./api', () => ({ api: { incidents: vi.fn(), attachRequest: vi.fn(), findRequest: vi.fn(), supportReport: vi.fn(), advanceIncident: vi.fn() } }));

const incidents = [{ id: 'incident', alarmId: 'alert', owner: 'Anu', detectedAt: Date.now(), events: [] }];
const alarms = new Map([['alert', { title: 'Pages slow' }]]);
const report = { code: 'T-55', app: 'accounting', symptom: 'LOAD', reportedAt: Date.now() };

it('explains who can help without exposing controls to a viewer or offering a stale incident', () => {
  const { rerender } = render(<SupportReport incidents={incidents} alarms={alarms} available />);
  fireEvent.click(screen.getByText('How to handle a support ticket'));
  expect(screen.getByText(/Give the ticket number to the engineer/)).toBeInTheDocument();
  expect(screen.getByText(/contact your shift lead/)).toBeVisible();
  expect(screen.queryByText(/Link tickets for the same/)).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  rerender(<SupportReport incidents={incidents} alarms={alarms} canEdit available={false} />);
  expect(screen.getByText(/Refresh the alerts first/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('asks the engineer to review a report, invalidates edits and links only the chosen incident', async () => {
  api.supportReport.mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 60000).toISOString() }).mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 60000).toISOString() }).mockResolvedValueOnce({ code: report.code });
  const reload = vi.fn();
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit reload={reload} available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  const input = screen.getByLabelText(/Handover code from Ops/);
  fireEvent.change(input, { target: { value: 'first' } });
  fireEvent.click(screen.getByText('Review ticket'));
  expect(await screen.findByText('T-55 · Books')).toBeInTheDocument();
  expect(screen.getByText('Link ticket to incident')).toBeDisabled();
  fireEvent.click(screen.getByText('Use a different code'));
  fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'second' } });
  expect(screen.queryByText('T-55 · Books')).toBeNull();
  fireEvent.click(screen.getByText('Review ticket'));
  fireEvent.change(await screen.findByLabelText(/Which incident explains/), { target: { value: 'incident' } });
  fireEvent.click(screen.getByText('Link ticket to incident'));
  expect(await screen.findByText(/T-55 linked/)).toBeInTheDocument();
  expect(api.supportReport).toHaveBeenLastCalledWith('second', 'incident');
  expect(screen.getByLabelText(/Handover code from Ops/)).toHaveValue('');
  expect(reload).toHaveBeenCalledTimes(1);
});

function review(reports, canEdit = true, reachable = true) {
  const item = { ...incidents[0], step: 'FIX_IN_PROGRESS', events: reports.map(row => ({ ...row, kind: 'SUPPORT' })) };
  const data = { connected: true, reachable, incidents: [item], alarms: [{ id: 'alert', state: 'OK', title: 'Slow pages' }] };
  return <GuardProvider><CloudIncidents canEdit={canEdit} result={{ data, reload: vi.fn() }} incidentId={item.id} /></GuardProvider>;
}

it('requires the reviewed list to include a ticket that appeared while the task was being checked', async () => {
  api.advanceIncident.mockResolvedValueOnce({ ok: true });
  const { rerender } = render(review([report]));
  expect(screen.getByText('Service check pending')).toBeVisible();
  expect(screen.queryByText('Service verified')).toBeNull();
  const close = () => screen.getByRole('button', { name: 'Check recovery and close' });
  const result = 'Opened the page in a test company.';
  fireEvent.change(screen.getByLabelText(/Which task did you test/), { target: { value: result } });
  expect(close()).toBeDisabled();
  fireEvent.click(screen.getByLabelText('T-55 passed my test'));
  expect(close()).toBeEnabled();
  rerender(review([report, { ...report, code: 'T-56' }]));
  expect(screen.getByText(/Check T-56 above/)).toBeVisible();
  expect(close()).toBeDisabled();
  expect(screen.getByLabelText('T-56 passed my test')).not.toBeChecked();
  fireEvent.submit(close().form);
  expect(api.advanceIncident).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('T-56 passed my test'));
  fireEvent.click(close());
  await screen.findByText(/Recovery verified/);
  expect(api.advanceIncident).toHaveBeenCalledWith('incident', 'VERIFIED', result, ['T-55', 'T-56']);
});

it('keeps linked reports read-only for Viewers and on a failed refresh', () => {
  const { rerender } = render(review([report], false));
  expect(screen.getByText(/who is investigating now/)).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  rerender(review([report], true, false));
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('Check recovery and close')).toBeNull();
});

function afterRecovery(changes = {}) {
  const reports = [report, { ...report, code: 'T-56', requestId: 'sensitive-code' }];
  const item = {
    ...incidents[0], step: 'VERIFIED',
    events: [
      ...reports.map(row => ({ ...row, kind: 'SUPPORT' })),
      { step: 'VERIFIED', reviewedTickets: ['T-55', 'T-56'], actor: 'Anu', at: Date.now(), note: 'Test notes' },
    ],
  };
  const data = { connected: true, reachable: true, incidents: [item], alarms: [], ...changes };
  return <GuardProvider><CloudIncidents result={{ data, reload: vi.fn() }} incidentId={item.id} /></GuardProvider>;
}

it('explains independent client checks after recovery and prepares one private follow-up at a time', () => {
  render(afterRecovery());
  expect(screen.getByText(/Console does not show client replies/)).toBeVisible();
  expect(screen.queryByText('Service check pending')).toBeNull();
  fireEvent.click(screen.getByText('What do the client results mean?'));
  expect(screen.getByText(/reply to their question first/)).toBeVisible();
  expect(screen.getByText(/Silence does not confirm/)).toBeVisible();
  expect(screen.getByText(/Keep that ticket open/)).toBeVisible();
  const toggle = screen.getByText('Ask Support about T-56');
  fireEvent.click(toggle);
  const note = toggle.closest('details').querySelector('pre').textContent;
  expect(note).toContain('T-56');
  expect(note).not.toMatch(/T-55|sensitive-code|Test notes|Anu/);
  expect(within(toggle.closest('details')).getByRole('button', { name: 'Copy handover' })).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('keeps practice and unavailable readings out of real Support requests', () => {
  const { rerender } = render(afterRecovery({ preview: true }));
  expect(screen.getByText(/Keep these examples here/)).toBeVisible();
  expect(screen.queryByText(/Ask Support about T-/)).toBeNull();
  rerender(afterRecovery({ reachable: false }));
  expect(screen.getByText(/Refresh alerts before preparing/)).toBeVisible();
  expect(screen.queryByText(/Ask Support about T-/)).toBeNull();
});

it('uses the same plain incident name and start time for reports and request evidence', async () => {
  const alarm = { id: 'clor-api-errors', title: 'API errors are elevated' };
  const items = [1, 2].map(hour => ({
    ...incidents[0], id: 'incident-' + hour, alarmId: alarm.id, detectedAt: Date.UTC(2026, 11, 22, hour),
  }));
  api.supportReport.mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 60000).toISOString() });
  api.findRequest.mockResolvedValueOnce({ requestId: 'request-123', matches: [{ at: Date.now(), operation: 'Load', method: 'GET', status: 500 }] });
  render(<>
    <SupportReport incidents={items} alarms={new Map([[alarm.id, alarm]])} canEdit available />
    <RequestLookup incidents={{ incidents: items, alarms: [alarm] }} />
  </>);
  fireEvent.click(screen.getByText('Link a support ticket'));
  fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'sample' } });
  fireEvent.click(screen.getByText('Review ticket'));
  fireEvent.change(screen.getByLabelText('Request ID'), { target: { value: 'request-123' } });
  fireEvent.click(screen.getByText('Search requests'));
  for (const label of [/Which incident explains/, /Open incident/]) {
    const select = await screen.findByLabelText(label);
    for (const item of items) {
      const option = within(select).getByRole('option', { name: new RegExp('Failed actions in CLOR apps · ' + exact(item.detectedAt)) });
      expect(option.value).toBe(item.id);
    }
  }
});

const hit = { at: 1798200000000, operation: 'Save', method: 'POST', status: 500, evidence: 'private-proof' };
const lookup = { requestId: 'request-123', matches: [hit] };
const feed = { incidents, alarms: [], reachable: true };

async function chooseRequest(response = lookup) {
  api.findRequest.mockResolvedValueOnce(response);
  render(<RequestLookup incidents={feed} onAttached={vi.fn()} preview />);
  fireEvent.change(screen.getByLabelText('Request ID'), { target: { value: lookup.requestId } });
  fireEvent.click(screen.getByText('Search requests'));
  if (response.requestId === lookup.requestId) {
    fireEvent.change(await screen.findByLabelText('Open incident'), { target: { value: 'incident' } });
  }
}

it.each(['Request ID', 'Search range', 'sample'])('drops old evidence when changing %s', async field => {
  await chooseRequest();
  expect(screen.getByText('Attach to incident')).toBeEnabled();
  if (field === 'sample') fireEvent.click(screen.getByText('Use a sample request ID'));
  else fireEvent.change(screen.getByLabelText(field), { target: { value: field === 'Search range' ? '7d' : 'request-987' } });
  expect(screen.queryByText('Attach to incident')).toBeNull();
  expect(screen.queryByText('Request details')).toBeNull();
});

it('rejects a response for a different request', async () => {
  await chooseRequest({ ...lookup, requestId: 'other' });
  expect(await screen.findByRole('alert')).toHaveTextContent(/request ID/i);
  expect(screen.queryByText('Attach to incident')).toBeNull();
});

it('checks the exact request and time on the chosen incident after a missing receipt', async () => {
  api.attachRequest.mockReset().mockResolvedValueOnce(null);
  const event = { kind: 'REQUEST', requestId: lookup.requestId, request: { at: hit.at } };
  api.incidents.mockReset().mockResolvedValueOnce({ incidents: null })
    .mockResolvedValueOnce({ incidents: [{ id: 'other', events: [event] },
      { id: 'incident', events: [{ ...event, request: { at: hit.at + 1 } }] }] })
    .mockResolvedValueOnce({ incidents: [{ id: 'incident', step: 'VERIFIED', events: [event] }] });
  await chooseRequest();
  fireEvent.click(screen.getByText('Attach to incident'));
  const check = await screen.findByRole('button', { name: 'Check incident' });
  expect(check).toHaveFocus();
  expect(screen.queryByText('Attach to incident')).toBeNull();
  fireEvent.click(check);
  expect(await screen.findByText(/could not check the incident/i)).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText(/does not show this link/i)).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText(/Request evidence attached/)).toBeVisible();
  expect(api.attachRequest).toHaveBeenCalledTimes(1);
  expect(api.incidents).toHaveBeenCalledTimes(3);
  expect(screen.getByRole('link', { name: 'Open incident' })).toHaveFocus();
  expect(screen.getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/monitoring?incident=incident');
});

it('checks a lost ticket link without repeating it or exposing the handover code', async () => {
  const reload = vi.fn();
  api.supportReport.mockReset().mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 60000).toISOString() }).mockRejectedValueOnce(new Error('Connection lost'));
  const support = code => ({ kind: 'SUPPORT', code });
  api.incidents.mockReset().mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ incidents: [{ id: 'incident', events: [support('T-56')] }] })
    .mockResolvedValueOnce({ incidents: [{ id: 'incident', events: [support('T-55')] }] });
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit reload={reload} available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'private-handover' } });
  fireEvent.click(screen.getByText('Review ticket'));
  fireEvent.change(await screen.findByLabelText(/Which incident explains/), { target: { value: 'incident' } });
  fireEvent.click(screen.getByText('Link ticket to incident'));
  const check = await screen.findByRole('button', { name: 'Check incident' });
  expect(check).toHaveFocus();
  expect(screen.queryByText('Link ticket to incident')).toBeNull();
  expect(document.body.innerHTML).not.toContain('private-handover');
  fireEvent.click(check);
  expect(await screen.findByText(/could not check the incident/i)).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText(/does not show this link/i)).toBeVisible();
  fireEvent.click(check);
  expect(await screen.findByText(/T-55 linked/)).toBeVisible();
  expect(api.supportReport).toHaveBeenCalledTimes(2);
  expect(api.incidents).toHaveBeenCalledTimes(3);
  expect(screen.getByRole('link', { name: 'Open incident' })).toHaveFocus();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('requires a fresh incident after a sleeping tab reaches its deadline', async () => {
  api.attachRequest.mockReset();
  api.findRequest.mockResolvedValueOnce(lookup);
  render(<RequestLookup incidents={feed} onAttached={vi.fn()} validUntil={Date.now() - 1} />);
  fireEvent.change(screen.getByLabelText('Request ID'), { target: { value: lookup.requestId } });
  fireEvent.click(screen.getByText('Search requests'));
  fireEvent.change(await screen.findByLabelText('Open incident'), { target: { value: 'incident' } });
  fireEvent.click(screen.getByText('Attach to incident'));
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh alerts');
  expect(api.attachRequest).not.toHaveBeenCalled();
});

it('keeps confirmed request evidence separate from unconfirmed links and prevents an immediate repeat', async () => {
  api.attachRequest.mockReset().mockResolvedValueOnce({ ok: true });
  await chooseRequest();
  fireEvent.click(screen.getByText('Attach to incident'));
  expect(await screen.findByText(/Request evidence attached/)).toBeVisible();
  expect(screen.queryByText('Check incident')).toBeNull();
  expect(screen.queryByText('Attach to incident')).toBeNull();
  expect(api.attachRequest).toHaveBeenCalledTimes(1);
});

it('retires an expired preview before an engineer can submit it, including after sleep', async () => {
  api.supportReport.mockReset().mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 30000).toISOString() });
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  vi.useFakeTimers();
  try {
    fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'short-lived' } });
    await act(async () => fireEvent.click(screen.getByText('Review ticket')));
    fireEvent.change(screen.getByLabelText(/Which incident explains/), { target: { value: 'incident' } });
    screen.getByText('Link ticket to incident').focus();
    vi.setSystemTime(Date.now() + 31000);
    fireEvent(window, new Event('pageshow'));
    expect(screen.queryByText('Link ticket to incident')).toBeNull();
    expect(screen.getByLabelText(/Handover code from Ops/)).toHaveValue('');
    expect(screen.getByLabelText(/Handover code from Ops/)).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/expired/);
    expect(api.supportReport).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('keeps a lost link receipt check available after the report expires', async () => {
  let fail;
  api.supportReport.mockReset().mockResolvedValueOnce({ report, expiresAt: new Date(Date.now() + 30000).toISOString() })
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  api.incidents.mockReset().mockResolvedValueOnce({ incidents: [{ id: 'incident', events: [{ kind: 'SUPPORT', code: report.code }] }] });
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit reload={vi.fn()} available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  vi.useFakeTimers();
  try {
    fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'short-lived' } });
    await act(async () => fireEvent.click(screen.getByText('Review ticket')));
    fireEvent.change(screen.getByLabelText(/Which incident explains/), { target: { value: 'incident' } });
    fireEvent.click(screen.getByText('Link ticket to incident'));
    act(() => vi.advanceTimersByTime(31000));
    await act(async () => fail(new Error('offline')));
    await act(async () => fireEvent.click(screen.getByText('Check incident')));
    expect(screen.getByText(/T-55 linked/)).toBeVisible();
    expect(api.supportReport).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('discards a code when its deadline cannot be confirmed', async () => {
  api.supportReport.mockReset().mockResolvedValueOnce({ report });
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'unknown' } });
  fireEvent.click(screen.getByText('Review ticket'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/confirm when the code expires/);
  expect(screen.queryByText('Link ticket to incident')).toBeNull();
  expect(screen.getByLabelText(/Handover code from Ops/)).toHaveValue('');
});
