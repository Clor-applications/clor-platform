import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import CloudIncidents from './CloudIncidents';
import { GuardProvider } from './kit';

const start = Date.now() - 120000;
const alarm = { id: 'clor-api-errors', state: 'ALARM', changedAt: start };
const ticket = { kind: 'SUPPORT', code: 'T-72', app: 'people', symptom: 'LOAD', reportedAt: start };
const incident = { id: 'case-1', owner: 'Meera', alarmId: alarm.id, detectedAt: start, step: 'OPEN',
  events: [ticket], contact: { name: 'Ravi', available: true, nextAt: start + 900000, at: start + 500 } };
const feed = { preview: false, reachable: true, alarms: [alarm], incidents: [incident] };
const more = { ...incident, events: [ticket, { ...ticket, code: 'T-73' }] };
const updated = { ...feed, incidents: [more] };
afterEach(() => vi.restoreAllMocks());

function open(data = feed, overrides = {}) {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const check = vi.spyOn(api, 'incidents');
  const reload = vi.fn();
  const result = { data, reload, validUntil: Date.now() + 300000, ...overrides };
  const show = props => <GuardProvider><CloudIncidents incidentId={data.incidents?.[0]?.id} result={props} /></GuardProvider>;
  const view = render(show(result));
  const summary = screen.getByText('Prepare an internal handover');
  fireEvent.click(summary);
  const panel = within(summary.closest('details'));
  const button = () => panel.queryByRole('button', { name: 'Copy handover' });
  return { user, panel, copy, button, check, reload, summary, change: patch => view.rerender(show({ ...result, ...patch })), ...view };
}

it('asks for a fresh review after another ticket joins and copies only the reviewed summary', async () => {
  const { user, button, check, panel, copy, change, reload, summary } = open();
  check.mockResolvedValue(updated);
  await user.click(button());
  expect(copy).not.toHaveBeenCalled();
  expect(panel.getByRole('status')).toHaveTextContent(/changed.*Refresh alerts/i);
  expect(panel.queryByText(/1 linked support ticket/)).toBeNull();
  expect(button()).toBeNull();
  const retry = panel.getByRole('button', { name: 'Check again' });
  expect(retry).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(summary).toHaveFocus();
  change({ loading: true });
  change({ data: updated });
  expect(copy).not.toHaveBeenCalled();
  await user.click(button());
  expect(copy).toHaveBeenCalledTimes(1);
  const text = copy.mock.calls[0][0];
  expect(text).toMatch(/2 linked support tickets/);
  expect(text).toMatch(/IST/);
  expect(text).toContain('Failed actions in CLOR apps');
  expect(text).not.toContain('clor-api-errors');
  expect(text).not.toMatch(/T-72|T-73|Meera|Ravi/);
});

it.each([
  ['contact', { incidents: [{ ...incident, contact: { ...incident.contact, available: false } }] }],
  ['ticket replacement', { incidents: [{ ...incident, events: [{ ...ticket, code: 'T-99' }] }] }],
  ['closed incident', { incidents: [{ ...incident, step: 'VERIFIED' }] }],
  ['new warning', { alarms: [{ ...alarm, changedAt: start + 1 }] }],
  ['missing incident list', { incidents: null }],
  ['unknown source', { preview: undefined }],
  ['practice response', { preview: true }],
  ['offline', { reachable: false }],
])('withholds a superseded brief on %s', async (_, patch) => {
  const { user, check, button, copy } = open();
  check.mockResolvedValue({ ...feed, ...patch });
  await user.click(button());
  expect(copy).not.toHaveBeenCalled();
  expect(button()).toBeNull();
});

it('stops copying an alert when someone already started tracking it', async () => {
  const { user, check, button, copy } = open({ ...feed, incidents: [] });
  check.mockResolvedValue(feed);
  await user.click(button());
  expect(copy).not.toHaveBeenCalled();
  expect(button()).toBeNull();
});

it('keeps the original reference accessible when the service fails without inviting a manual copy', async () => {
  const { user, check, button, copy, panel } = open();
  check.mockRejectedValue(new Error('private'));
  await user.click(button());
  expect(copy).not.toHaveBeenCalled();
  expect(panel.getByRole('status')).toHaveTextContent(/could not.*Refresh alerts/i);
  expect(panel.queryByText(/private$|Select and copy|1 linked support ticket/)).toBeNull();
});

it.each([{ expired: true, error: Error() }, { loading: true }, { error: Error() }, { data: { ...feed, preview: undefined } }])(
  'withholds a live handover without current status %#', override => {
    const { button, panel } = open(feed, override);
    expect(button()).toBeNull();
    expect(panel.queryByText(/1 linked support ticket/)).toBeNull();
  });

it.each(['close', 'reopen', 'unmount', 'refresh', 'expire', 'hidden'])('ignores a late reply after %s and prevents a second check', async action => {
  const { check, button, copy, unmount, change, summary } = open();
  let finish;
  check.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const trigger = button();
  fireEvent.click(trigger);
  fireEvent.click(trigger);
  expect(check).toHaveBeenCalledTimes(1);
  if (action === 'unmount') unmount();
  if (action === 'close' || action === 'reopen') fireEvent.click(summary);
  if (action === 'reopen') fireEvent.click(summary);
  if (action === 'hidden') fireEvent(document, new Event('visibilitychange'));
  if (action === 'refresh') change({ loading: true });
  if (action === 'expire') vi.spyOn(Date, 'now').mockReturnValue(start + 500000);
  await act(async () => finish(feed));
  expect(copy).not.toHaveBeenCalled();
});

it('allows manual copying only after a successful check if the clipboard is unavailable', async () => {
  const { user, button, copy, check, panel } = open();
  check.mockResolvedValue(feed);
  copy.mockRejectedValueOnce(Error());
  await user.click(button());
  expect(check).toHaveBeenCalledOnce();
  expect(panel.getByRole('status')).toHaveTextContent('Select and copy');
  expect(panel.getByText(/1 linked support ticket/)).toBeVisible();
});

it('checks just the requested warning and ignores other services', async () => {
  const { user, button, copy, check } = open({ ...feed, incidents: [] });
  check.mockResolvedValue({ ...feed, incidents: [{ ...incident, alarmId: 'clor-db-busy' }] });
  await user.click(button());
  expect(copy).toHaveBeenCalledOnce();
  expect(copy.mock.calls[0][0]).toContain('Alert clor-api-errors');
});
