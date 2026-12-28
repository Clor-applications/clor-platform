import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { MyWork } from './MyWork';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const me = { user: { id: 'op' }, role: 'SUPPORT' };
const ticket = { id: 't1', kind: 'ticket', title: 'T-12 · Attendance', urgent: true, updatedAt: '2026-12-20T19:00:00Z', accountId: 'a1', customer: 'River Mill', unassigned: true };
const page = (items = [ticket]) => ({ items, counts: { all: items.length, mine: 0, due: 0, waiting: 0, unassigned: items.length }, total: items.length, pageSize: 25 });

it('keeps a requested demo callback separate from a trial refusal', async () => {
  const demo = { ...ticket, kind: 'demo', id: 'd1', title: 'Asha', urgent: false, unassigned: false,
    dueAt: '2030-05-08T06:00:00Z', trialContact: { declined: true, demo: '2030-05-08', next: null } };
  vi.spyOn(api, 'opsWork').mockResolvedValue(page([demo]));
  const go = vi.fn();
  render(<MyWork me={me} go={go} />);
  expect(await screen.findByText('Trial follow-ups stopped')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review callback' }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'my-work' }, 'd1');
});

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
  expect(claim).toHaveBeenCalledWith('t1', { assignedOperatorId: 'op', reviewedAt: ticket.updatedAt });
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

it('warns about a payment already started and gives read-only staff the exact invoice to check', async () => {
  const invoice = { kind: 'invoice', id: 'inv-id', title: 'I-299', timing: 'overdue', dueAt: '2030-04-11T18:45:00Z', paymentStarted: true };
  vi.spyOn(api, 'opsWork').mockResolvedValue(page([invoice]));
  const go = vi.fn();
  render(<MyWork me={{ ...me, role: 'READ_ONLY' }} go={go} />);
  expect(await screen.findByText(/before asking the client to pay again/i)).toBeVisible();
  expect(screen.getByText(/12:15.*am/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View invoice' }));
  expect(go).toHaveBeenCalledWith('invoices', { from: 'my-work' }, 'inv-id');
  expect(screen.queryByRole('button', { name: /send|remind/i })).toBeNull();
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
  expect(screen.getByText('Account callback')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Review callback' }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'my-work' }, 'd1');
  go.mockClear();
  expect(screen.getByText(/11:30.*45 min/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Review demo' }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'my-work' }, 'd1');
});

const sales = { ...me, role: 'SALES' };
const follow = { ...ticket, kind: 'renewal', title: 'Trial ending', urgent: false, timing: 'overdue',
  dueAt: '2026-12-20T18:30:00Z', followUp: { cycle: 'trial:2026-12-21', version: 0, attention: false } };

it('filters overdue callbacks, claims the shown cycle and refreshes a competing assignment', async () => {
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue(page([follow]));
  const save = vi.spyOn(api, 'opsSaveFollowUp').mockRejectedValue({ status: 409 });
  render(<MyWork me={sales} go={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Type of work'), { target: { value: 'renewal' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Overdue/ }));
  const take = await screen.findByRole('button', { name: 'Take follow-up for River Mill' });
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'renewal', view: 'overdue', withRenewals: '1' }));
  expect(screen.getByText('21 Dec 2026')).toBeVisible();
  work.mockResolvedValue(page([{ ...follow, unassigned: false, owner: 'Mira' }]));
  fireEvent.click(take);
  expect(await screen.findByText(/Check the current owner/)).toBeVisible();
  expect(save).toHaveBeenCalledWith('a1', { action: 'CLAIM', cycle: follow.followUp.cycle, version: 0 });
  expect(await screen.findByText('Mira')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Take follow-up/ })).toBeNull();
});

it('reloads the exact account and withholds follow-up actions when the cycle is stale', async () => {
  vi.spyOn(api, 'opsWork').mockResolvedValue(page([follow]));
  const details = vi.spyOn(api, 'opsFollowUps').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    items: [{ accountId: 'a1', cycle: 'trial:new', version: 0 }, { accountId: 'other', cycle: follow.followUp.cycle, version: 0 }],
  });
  render(<MyWork me={sales} go={vi.fn()} />);
  fireEvent.click(await screen.findByText('Trial ending'));
  fireEvent.click(await screen.findByText('Try again'));
  expect(details).toHaveBeenCalledWith({ accountId: 'a1' });
  expect(await screen.findByText(/changed or closed/)).toBeVisible();
  expect(screen.queryByText('Assign to me')).toBeNull();
  fireEvent.click(screen.getByText('Close and refresh'));
  expect(await screen.findByText('Trial ending')).toBeVisible();
});

it('keeps the operator on the selected account and removes the declined follow-up', async () => {
  const row = { ...follow, mine: true, unassigned: false, followUp: { ...follow.followUp, version: 2 } };
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue(page([row]));
  vi.spyOn(api, 'opsFollowUps').mockResolvedValue({ items: [{ ...row.followUp, accountId: 'a1', mine: true, trial: true, delivery: [], name: 'River Mill' }] });
  const save = vi.spyOn(api, 'opsSaveFollowUp').mockResolvedValue({ version: 3 });
  render(<MyWork me={sales} go={vi.fn()} accountId="a1" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.change(await screen.findByLabelText('Action'), { target: { value: 'DECLINE' } });
  fireEvent.change(screen.getByLabelText(/Staff note/), { target: { value: 'Declined further calls' } });
  work.mockResolvedValue(page([]));
  fireEvent.click(screen.getByText('Close follow-up'));
  expect(await screen.findByText('No open work for this account.')).toBeVisible();
  expect(save).toHaveBeenCalledWith('a1', expect.objectContaining({ action: 'DECLINE', version: 2 }));
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: 'a1' }));
});

it('keeps focus in Search when the operator moves there before a workload group finishes loading', async () => {
  const workload = { asOf: '2026-12-20T19:00:00Z', measured: 1, medianSeconds: 0, overdue: { sales: 1 } };
  const response = { ...page(), workload };
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const work = vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page()).mockResolvedValueOnce(response).mockReturnValueOnce(delayed);
  render(<MyWork me={me} go={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Workload report' }));
  const team = await screen.findByRole('button', { name: 'Sales 1' });
  team.focus();
  fireEvent.click(team);
  await waitFor(() => expect(work).toHaveBeenCalledTimes(3));
  const input = screen.getByRole('searchbox', { name: 'Search work' });
  input.focus();
  finish(response);
  await screen.findByText('Sales · Overdue (1)');
  expect(input).toHaveFocus();
});

it('opens overdue actions and measured requests, keeps the chosen group on return and clears it on close', async () => {
  const workload = { asOf: '2026-12-20T19:00:00Z', measured: 1, missing: 1, awaiting: 0, medianSeconds: 0, overdue: { sales: 1 } };
  const work = vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page()).mockResolvedValue({
    ...page([{ ...ticket, team: 'sales', measurement: 'measured', assignmentSeconds: 0 }]), workload,
  });
  const views = new Map(), go = vi.fn();
  const first = render(<MyWork me={me} views={views} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Workload report' }));
  expect(await screen.findByText('At creation')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sales 1' }));
  expect(await screen.findByText('Sales · Overdue (1)')).toBe(document.activeElement);
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'all', report: 'sales' }));
  fireEvent.click(screen.getByRole('button', { name: 'Measured 1' }));
  fireEvent.click(await screen.findByText(ticket.title));
  expect(go).toHaveBeenCalledWith('tickets', { from: 'my-work' }, 't1');
  first.unmount();
  render(<MyWork me={me} views={views} go={go} />);
  await screen.findByText('First owner · At creation');
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ report: 'measured' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close report' }));
  await screen.findByRole('button', { name: 'All work 1' });
  expect(work.mock.lastCall[0]).not.toHaveProperty('report');
});

it('keeps missing history, a report error and a true zero distinct', async () => {
  vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page()).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    ...page(), workload: { asOf: '2026-12-20T19:00:00Z', measured: 0, missing: 1, awaiting: 0, medianSeconds: null, overdue: {} },
  });
  render(<MyWork me={me} go={vi.fn()} />);
  await screen.findByText(ticket.title);
  fireEvent.click(screen.getByRole('button', { name: 'Workload report' }));
  await screen.findByRole('button', { name: /retry|try again/i });
  expect(screen.queryByText('No overdue actions')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('No measured requests');
  expect(screen.getByText('No overdue actions')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Incomplete history 1' }));
  await screen.findByText('Incomplete history (1)');
  fireEvent.click(screen.getByRole('button', { name: 'Clear group' }));
  await screen.findByRole('button', { name: 'All work 1' });
});

it('opens a handover for review without silently claiming it and tells a reader who can help', async () => {
  const pending = { ...ticket, owner: 'Meena', unassigned: false, needsHandover: true };
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue({ ...page([pending]), counts: { handover: 1, unassigned: 1 } });
  const claim = vi.spyOn(api, 'opsTicketChange').mockResolvedValue({});
  const go = vi.fn();
  const ui = render(<MyWork me={me} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Needs handover 1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Review handover' }));
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'handover' }));
  expect(go).toHaveBeenCalledWith('tickets', { from: 'my-work' }, 't1');
  expect(claim).not.toHaveBeenCalled();
  ui.rerender(<MyWork me={{ ...me, role: 'READ_ONLY' }} go={go} />);
  expect(screen.getByText('Previously Meena')).toBeInTheDocument();
  expect(screen.getByText(/Ask the team shown/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Take ticket|Review handover/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'View ticket' })).toBeInTheDocument();
});

it('distinguishes a failed result from a question and a check still with the client', async () => {
  vi.spyOn(api, 'opsWork').mockResolvedValue(page([
    { ...ticket, checkState: 'FAILED' },
    { ...ticket, id: 't2', checkState: 'PENDING', waiting: false },
    { ...ticket, id: 't3', checkState: 'PENDING', waiting: true },
  ]));
  render(<MyWork me={me} go={vi.fn()} />);
  expect(await screen.findByText('Client check failed')).toBeVisible();
  expect(screen.getByText('Reply needed during check')).toBeVisible();
  expect(screen.getByText('Check requested')).toBeVisible();
});

it('names the other owner after a competing claim leaves Unassigned and keeps the ticket link', async () => {
  const work = vi.spyOn(api, 'opsWork').mockResolvedValue(page());
  const go = vi.fn();
  vi.spyOn(api, 'opsTicketChange').mockRejectedValue({ status: 409 });
  render(<MyWork me={me} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: /Unassigned 1/ }));
  const take = await screen.findByRole('button', { name: /Take ticket/ });
  work.mockResolvedValue({ ...page([]), assignment: { id: ticket.id, kind: 'ticket', owner: 'Mira' } });
  take.focus();
  fireEvent.click(take);
  expect(await screen.findByText(/Mira now owns T-12/)).toHaveFocus();
  expect(work).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'unassigned', claimKind: 'ticket', claimId: 't1' }));
  fireEvent.click(screen.getByText('Open ticket'));
  expect(go).toHaveBeenCalledWith('tickets', { from: 'my-work' }, 't1');
  fireEvent.click(screen.getByText('Clear filters'));
  expect(screen.queryByText('Check owner')).toBeNull();
});

it('recovers from a lost answer and failed lookup without repeating the assignment', async () => {
  const work = vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page()).mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ ...page([]), assignment: { id: ticket.id, kind: 'ticket', mine: true } })
    .mockResolvedValue({ ...page([]), assignment: null });
  const claim = vi.spyOn(api, 'opsTicketChange').mockRejectedValue({ status: 503 });
  render(<MyWork me={me} go={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /Take ticket/ }));
  expect(await screen.findByText(/Owner unknown/)).toBeVisible();
  expect(screen.queryByText('Take ticket')).toBeNull();
  fireEvent.click(screen.getByText('Check owner'));
  expect(await screen.findByText(/assigned to you/)).toBeVisible();
  fireEvent.click(screen.getByText('Check owner'));
  expect(await screen.findByText(/no longer on this list/)).toBeVisible();
  expect(work).toHaveBeenCalledTimes(4);
  expect(claim).toHaveBeenCalledTimes(1);
});

it('opens a changed ticket for review instead of offering an immediate second claim', async () => {
  vi.spyOn(api, 'opsWork').mockResolvedValue(page());
  vi.spyOn(api, 'opsTicketChange').mockRejectedValue({ status: 409 });
  render(<MyWork me={me} go={vi.fn()} />);
  fireEvent.click(await screen.findByText('Take ticket'));
  expect(await screen.findByText(/Still unassigned/)).toBeVisible();
  expect(screen.getByText('View ticket')).toBeVisible();
  expect(screen.queryByText('Take ticket')).toBeNull();
});

it('updates visible work without overlapping requests, pauses in hidden tabs and removes resolved work', async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let finish;
  const work = vi.spyOn(api, 'opsWork').mockResolvedValueOnce(page())
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(page([]));
  const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const { unmount } = render(<MyWork me={me} go={vi.fn()} />);
  await tick(60000);
  expect(work).toHaveBeenCalledTimes(2);
  await tick(60000);
  expect(work).toHaveBeenCalledTimes(2);
  expect(screen.getByText(ticket.title)).toBeVisible();
  await act(async () => { finish(page()); });
  hidden.mockReturnValue(true);
  await tick(60000);
  expect(work).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(screen.getByText('No matching work.')).toBeVisible();
  unmount();
  await tick(60000);
  expect(work).toHaveBeenCalledTimes(3);
});


it('flags a shared callback date on both tasks, without treating the demo booking as a third call', async () => {
  const base = { ...follow, trialContact: { demo: '2030-05-08', next: '2030-05-08', declined: false }, dueAt: '2030-05-07T18:30:00Z' };
  const demo = { ...base, id: 'd1', title: 'Client', kind: 'demo', followUp: null };
  vi.spyOn(api, 'opsWork').mockResolvedValue(page([base, demo, { ...demo, demoMinutes: 30 }, {
    ...base, id: 'other', trialContact: { demo: '2030-05-08', next: '2030-05-09' },
  }]));
  render(<MyWork me={{ ...me, role: 'SALES' }} go={vi.fn()} />);
  expect(await screen.findAllByText(/callbacks share this date/)).toHaveLength(2);
  expect(screen.getByText(/Demo callback scheduled for/)).toBeVisible();
});
