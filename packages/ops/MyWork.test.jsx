import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { MyWork } from './MyWork';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const me = { user: { id: 'op' }, role: 'SUPPORT' };
const ticket = { id: 't1', kind: 'ticket', title: 'T-12 · Attendance', urgent: true, updatedAt: '2026-12-20T19:00:00Z', accountId: 'a1', customer: 'River Mill', unassigned: true };
const page = (items = [ticket]) => ({ items, counts: { all: items.length, mine: 0, due: 0, waiting: 0, unassigned: items.length }, total: items.length, pageSize: 25 });

it('opens the right record and restores the staff view without adding search text to the address', async () => {
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue(page());
  const go = vi.fn(), views = new Map();
  const view = render(<MyWork me={me} go={go} views={views} />);
  fireEvent.click(await screen.findByRole('button', { name: /Unassigned 1/ }));
  fireEvent.change(screen.getByLabelText('Search work'), { target: { value: 'River' } });
  fireEvent.click(await screen.findByText(ticket.title));
  expect(go).toHaveBeenCalledWith('tickets', { from: 'my-work' }, 't1');
  fireEvent.click(screen.getByText('River Mill'));
  expect(go).toHaveBeenCalledWith('customers', { from: 'my-work' }, 'a1');
  view.unmount();
  render(<MyWork me={me} go={go} views={views} />);
  expect(screen.getByLabelText('Search work').value).toBe('River');
  await screen.findByText(ticket.title);
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'unassigned', q: 'River' }));
});

it('refreshes the queue after taking an unassigned ticket and does not offer another claim', async () => {
  vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page()).mockResolvedValue(page([{ ...ticket, unassigned: false, mine: true }]));
  const claim = vi.spyOn(api, 'opsTicketChange').mockResolvedValue({});
  render(<MyWork me={me} go={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /Take ticket/ }));
  expect(claim).toHaveBeenCalledWith('t1', { assignedOperatorId: 'op' });
  await screen.findByText('You');
  expect(screen.queryByRole('button', { name: /Take ticket/ })).toBeNull();
});

it('keeps read-only account work scoped and returns to that customer', async () => {
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue(page());
  const go = vi.fn();
  render(<MyWork me={{ ...me, role: 'READ_ONLY' }} go={go} accountId="a1" fromWork />);
  fireEvent.click(await screen.findByText(ticket.title));
  expect(work).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'a1' }));
  expect(go).toHaveBeenCalledWith('tickets', { from: 'account', account: 'a1', via: 'my-work' }, 't1');
  expect(screen.queryByRole('button', { name: /Take ticket/ })).toBeNull();
  expect(screen.queryByLabelText('Search work')).toBeNull();
});

it('shows a failed load separately from zero work and retries the current view', async () => {
  const work = vi.spyOn(api, 'opsWork').mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(page([]));
  render(<MyWork me={me} go={vi.fn()} />);
  await waitFor(() => expect(work).toHaveBeenCalled());
  expect(screen.queryByText('No matching work.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('No matching work.');
});

it('claims the exact version of an open demo and distinguishes the appointment from a follow-up', async () => {
  const demo = { ...ticket, kind: 'demo', id: 'd1', title: 'Asha', urgent: false };
  const mine = { ...demo, unassigned: false, mine: true, dueAt: '2030-05-08T06:00:00Z' };
  vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page([demo])).mockResolvedValue(page([mine, { ...mine, demoMinutes: 45 }]));
  const claim = vi.spyOn(api, 'opsSetDemoStatus').mockResolvedValue({});
  const go = vi.fn();
  render(<MyWork me={{ ...me, role: 'SALES' }} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Take demo Asha' }));
  expect(claim).toHaveBeenCalledWith('d1', { assignedToUserId: 'op', reviewedAt: demo.updatedAt });
  await screen.findByText('Scheduled demo');
  expect(screen.getByText('Follow-up')).toBeInTheDocument();
  expect(screen.getByText(/11:30.*45 min/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Review demo' }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'my-work' }, 'd1');
});
