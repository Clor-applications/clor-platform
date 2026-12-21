import React from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Notifications, { useNotifications } from './Notifications';
import { api } from './api';

const incident = {
  id: 'incident:1', kind: 'INCIDENT', label: 'Alarm 1', alarmId: 'clor-api-errors',
  openedBy: 'Asha', href: '/monitoring?incident=1',
};
const warning = { id: 'alarm:2', kind: 'ALARM', label: 'Alarm 2', alarmId: incident.alarmId, href: '/monitoring?alarm=clor-api-errors' };
function inbox(events, data = {}) {
  const go = vi.fn(), markSeen = vi.fn();
  const props = { events, seen: new Set(), data, markSeen, unread: events.length };
  render(<Notifications notifications={props} go={go} />);
  return { go, markSeen };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('puts active warnings first and keeps a separate older incident and approval accessible', () => {
  const approval = { id: 'approval:3', kind: 'APPROVAL', label: 'Web update', href: '/releases?run=3' };
  const { go, markSeen } = inbox([approval, incident, warning]);
  const [urgent, decision, earlier] = screen.getAllByRole('listitem').map(row => within(row));
  expect(urgent.getByText(/Some clients may be unable to load/)).toBeVisible();
  expect(decision.getByText(/designated reviewer/)).toBeVisible();
  expect(earlier.getByText(/warning level is unknown/)).toBeVisible();
  expect(earlier.getByText('Opened by Asha')).toBeVisible();
  expect(screen.queryByText(/Assigned to/)).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: /Open incident/ }));
  expect(go).toHaveBeenCalledWith(incident.href);
  expect(markSeen).toHaveBeenCalledWith([incident.id]);
  fireEvent.click(screen.getByRole('link', { name: /Previous updates/ }));
  expect(go).toHaveBeenCalledWith('/timeline');
  expect(markSeen).toHaveBeenCalledTimes(1);
});

it('keeps the original staff label compatible and asks for a client check after a warning clears', () => {
  inbox([{ ...incident, openedBy: undefined, detail: 'Mira', alarmState: 'OK' }]);
  expect(screen.getByText('Opened by Mira')).toBeVisible();
  expect(screen.getByText(/Ask support to confirm the original task/)).toBeVisible();
  expect(screen.queryByText(/Some clients may be unable/)).toBeNull();
});

it('prevents an example from being treated as a request for action', () => {
  inbox([warning, { ...incident, alarmState: 'ALARM' }], { preview: true });
  expect(screen.getByText(/Practice only/)).toBeVisible();
  expect(screen.queryByText(/contact the engineer|Some clients may be unable|Confirm who is investigating/)).toBeNull();
});

it('does not promise an all-clear from a partial inbox', () => {
  inbox([], { incomplete: true });
  expect(screen.getByText(/Some updates are missing/)).toBeVisible();
  expect(screen.queryByText(/No active warnings/)).toBeNull();
});

it('hides stale notices after a suspended tab returns and allows a fresh check', async () => {
  vi.useFakeTimers();
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [warning] });
  const { result } = renderHook(() => useNotifications('test-operator'));
  await act(async () => {});
  expect(result.current.unread).toBe(1);
  vi.setSystemTime(Date.now() + 301_000);
  act(() => window.dispatchEvent(new Event('focus')));
  expect(result.current.expired).toBe(true);
  expect(result.current.events).toEqual([]);
  await act(async () => { await result.current.reload(); });
  expect(result.current.expired).toBe(false);
  expect(result.current.unread).toBe(1);
});

it('keeps an unavailable inbox distinct from a successful empty result and supports retry', async () => {
  const load = vi.spyOn(api, 'notifications').mockResolvedValueOnce({}).mockResolvedValueOnce({ events: [] });
  function Inbox() {
    const notifications = useNotifications('test-empty');
    return <Notifications notifications={notifications} go={vi.fn()} />;
  }
  render(<Inbox />);
  await screen.findByText(/Notifications could not be refreshed/);
  expect(screen.queryByText(/No active warnings/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText(/No active warnings/)).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});
