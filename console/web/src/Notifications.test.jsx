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

it('marks the same incident new when another ticket arrives without exposing client details', async () => {
  const first = { ...incident, id: 'incident:1:support:1', supportCount: 1, alarmState: 'OK' };
  const second = { ...first, id: 'incident:1:support:2', supportCount: 2 };
  const load = vi.spyOn(api, 'notifications').mockResolvedValueOnce({ events: [first] }).mockResolvedValue({ events: [second] });
  function Inbox() {
    const notifications = useNotifications('support-count-test');
    return <Notifications notifications={notifications} go={vi.fn()} />;
  }
  localStorage.removeItem('clor.console.notifications.support-count-test');
  render(<Inbox />);
  expect(await screen.findByText(/1 linked support ticket\./)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
  expect(screen.queryByText('New')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('New')).toBeVisible();
  expect(screen.getByText(/2 linked support tickets\./)).toHaveTextContent(/Support.*each ticket separately/);
  expect(screen.getByRole('link', { name: /Open incident/ })).toHaveAttribute('href', incident.href);
  expect(load).toHaveBeenCalledTimes(2);
  localStorage.removeItem('clor.console.notifications.support-count-test');
});

it('keeps directions to contact Support out of a practice inbox', () => {
  inbox([{ ...incident, supportCount: 2 }], { preview: true });
  expect(screen.queryByText(/each ticket separately/)).toBeNull();
});

it('keeps keyboard focus on the same incident when a read warning becomes a recovery check', async () => {
  const active = { ...incident, incidentId: '1', alarmState: 'ALARM' };
  const cleared = { ...active, id: 'incident:1:cleared:2', alarmState: 'OK', clearedAt: Date.UTC(2026, 11, 21, 5) };
  const load = vi.spyOn(api, 'notifications').mockResolvedValueOnce({ events: [active] }).mockResolvedValue({ events: [cleared] });
  const go = vi.fn();
  function Inbox() {
    const notifications = useNotifications('recovery-test');
    return <Notifications notifications={notifications} go={go} />;
  }
  localStorage.removeItem('clor.console.notifications.recovery-test');
  render(<Inbox />);
  await screen.findByText(/Active warning/);
  fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
  expect(screen.queryByText('New')).toBeNull();
  const link = screen.getByRole('link', { name: /Open incident/ });
  link.focus();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('New');
  expect(link).toHaveFocus();
  expect(screen.getByText(/warning cleared at/)).toHaveTextContent(/10:30.*IST/);
  expect(screen.getByRole('status')).toHaveTextContent('Check recovery with Support');
  expect(screen.getByText('Open incident · Check recovery')).toBeVisible();
  expect(screen.getByText(/Ask support to confirm the original task/)).toBeVisible();
  fireEvent.click(link);
  expect(go).toHaveBeenCalledWith(incident.href);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); });
  expect(load).toHaveBeenCalledTimes(3);
  expect(screen.queryByText('New')).toBeNull();
  localStorage.removeItem('clor.console.notifications.recovery-test');
});
