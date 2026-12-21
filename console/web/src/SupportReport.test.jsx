import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from './api';
import SupportReport from './SupportReport';
import CloudIncidents from './CloudIncidents';
import { GuardProvider } from './kit';

vi.mock('./api', () => ({ api: { supportReport: vi.fn(), advanceIncident: vi.fn() } }));

const incidents = [{ id: 'incident', alarmId: 'alert', owner: 'Anu', detectedAt: Date.now(), events: [] }];
const alarms = new Map([['alert', { title: 'Pages slow' }]]);
const report = { code: 'T-55', app: 'accounting', symptom: 'LOAD', reportedAt: Date.now() };

it('explains who can help without exposing controls to a viewer or offering a stale incident', () => {
  const { rerender } = render(<SupportReport incidents={incidents} alarms={alarms} available />);
  expect(screen.getByText(/Give the ticket number to the engineer/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
  rerender(<SupportReport incidents={incidents} alarms={alarms} canEdit available={false} />);
  expect(screen.getByText(/Refresh the alerts first/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('asks the engineer to review a report, invalidates edits and links only the chosen incident', async () => {
  api.supportReport.mockResolvedValueOnce({ report }).mockResolvedValueOnce({ report }).mockResolvedValueOnce({ code: report.code });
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
