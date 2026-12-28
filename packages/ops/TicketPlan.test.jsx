import { Profiler } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TicketPage } from './Tickets';
import * as api from './api';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: confirm, notify: { success: vi.fn() } }));
const me = { role: 'SUPPORT', user: { id: 's1' } };
const ticket = { id: 'a', account: { id: 'x', name: 'Mill' }, openedBy: { name: 'Customer' }, messages: [],
  code: 'T-1002', subject: 'My record', status: 'OPEN', priority: 'NORMAL', category: 'OTHER',
  assignedTo: { id: 's1', name: 'Meena' }, updatedAt: '2026-12-21T03:15:00.000Z' };
const plan = { action: 'CALL', dueAt: '2031-03-03T05:30:00.000Z' };
const saved = { ...ticket, assignedTo: { id: 's2', name: 'Dev' }, followUp: plan, updatedAt: '2026-12-21T03:25:00.000Z' };
const button = name => screen.findByRole('button', { name });
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, 'opsTicket').mockResolvedValue(ticket);
  vi.spyOn(api, 'opsTicketOwners').mockResolvedValue({ owners: [ticket.assignedTo, saved.assignedTo] });
  vi.spyOn(api, 'opsPlanTicket').mockResolvedValue({ ticket: saved });
  vi.spyOn(api, 'opsAccount').mockResolvedValue({});
  vi.spyOn(api, 'opsInvoices').mockResolvedValue({});
  vi.spyOn(api, 'opsTickets').mockResolvedValue({});
  vi.spyOn(api, 'opsSavedReplies').mockResolvedValue({ replies: [] });
});
async function choose() {
  fireEvent.click(await button('Plan follow-up'));
  fireEvent.change(await screen.findByLabelText('Who will follow up?'), { target: { value: 's2' } });
  fireEvent.change(screen.getByLabelText('Next action'), { target: { value: 'CALL' } });
  fireEvent.change(screen.getByLabelText('Due in India (IST)'), { target: { value: '2031-03-03T11:00' } });
}
it('reviews the owner and deadline in IST and refreshes the ticket after saving', async () => {
  render(<TicketPage me={me} id="a" />);
  await choose();
  fireEvent.click(await button('Review follow-up'));
  expect(await screen.findByRole('heading', { name: /Save follow-up for/ })).toHaveFocus();
  expect(screen.getByText(/11:00.*IST/)).toBeVisible();
  expect(screen.getByText(/Current owner/)).toHaveTextContent('Meena');
  expect(screen.getByText('Dev')).toBeVisible();
  fireEvent.click(await button('Keep editing'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review follow-up' })).toHaveFocus());
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
  fireEvent.click(await button('Review follow-up'));
  fireEvent.click(await button('Save follow-up'));
  await button('Edit follow-up');
  expect(api.opsPlanTicket).toHaveBeenCalledWith('a', { reviewedAt: ticket.updatedAt, assignedOperatorId: 's2', action: 'schedule', task: 'CALL', dueAt: plan.dueAt });
  fireEvent.click(await button('Edit follow-up'));
  expect(await screen.findByLabelText('Due in India (IST)')).toHaveValue('2031-03-03T11:00');
  fireEvent.change(screen.getByLabelText('Due in India (IST)'), { target: { value: '2020-01-01T11:00' } });
  expect(await button('Review follow-up')).toBeDisabled();
  fireEvent.click(await button('Cancel'));
  api.opsPlanTicket.mockResolvedValueOnce({ ticket: { ...saved, followUp: null, updatedAt: '2026-12-21T04:00:00.000Z' } });
  fireEvent.click(await button('Remove follow-up'));
  fireEvent.click(await button('Confirm removal'));
  await button('Plan follow-up');
  expect(api.opsPlanTicket).toHaveBeenLastCalledWith('a', { reviewedAt: saved.updatedAt, action: 'clear' });
});
it('requires a fresh ticket after a competing change and preserves a typed reply', async () => {
  api.opsPlanTicket.mockRejectedValueOnce({ status: 409 });
  render(<TicketPage me={me} id="a" />);
  await choose();
  const reply = screen.getAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');
  fireEvent.change(reply, { target: { value: 'Keep this draft' } });
  fireEvent.click(await button('Review follow-up'));
  fireEvent.click(await button('Save follow-up'));
  const check = await button('Check latest ticket');
  expect(screen.queryByRole('button', { name: 'Review follow-up' })).toBeNull();
  api.opsTicket.mockResolvedValueOnce(saved);
  fireEvent.click(check);
  await button('Edit follow-up');
  expect(reply).toHaveValue('Keep this draft');
});
it('retries a failed team lookup without submitting', async () => {
  api.opsTicketOwners.mockRejectedValueOnce(new Error());
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button('Plan follow-up'));
  fireEvent.click(await button('Try again'));
  expect(await screen.findByLabelText('Who will follow up?')).toBeEnabled();
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
});
it('allows a read-only colleague to see the next step without editing or loading staff', async () => {
  api.opsTicket.mockResolvedValue(saved);
  render(<TicketPage me={{ ...me, role: 'READ_ONLY' }} id="a" />);
  expect(await screen.findByText('Call the client')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit follow-up' })).toBeNull();
  expect(api.opsTicketOwners).not.toHaveBeenCalled();
});

it.each(['match', 'other time', 'other owner', 'other action'])('checks a lost one-time call response against the latest task (%s)', async result => {
  api.opsTicket.mockResolvedValueOnce({ ...ticket, category: 'BILLING' });
  api.opsPlanTicket.mockRejectedValueOnce(new Error('offline'));
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button('Plan one callback'));
  expect(await screen.findByLabelText('Next action')).toHaveValue('CALL');
  expect(screen.getByText(/Leave regular follow-ups stopped/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Due in India (IST)'), { target: { value: '2031-03-03T11:00' } });
  fireEvent.click(await button('Review follow-up'));
  expect(screen.getByText(/Send reply to confirm/)).toBeVisible();
  fireEvent.click(await button('Save follow-up'));
  const check = await button('Check latest ticket');
  api.opsTicket.mockResolvedValueOnce({ ...saved, assignedTo: result === 'other owner' ? saved.assignedTo : ticket.assignedTo,
    followUp: { ...plan, ...(result === 'other time' && { dueAt: '2031-03-03T05:31:00.000Z' }),
      ...(result === 'other action' && { action: 'REPLY' }) } });
  fireEvent.click(check);
  expect(await screen.findByText(result === 'match' ? /matches the owner, action and time/ : /does not match/)).toBeVisible();
  expect(api.opsPlanTicket).toHaveBeenCalledTimes(1);
});

it('warns before dropping a promised call through a reply, a status change or a client check', async () => {
  api.opsTicket.mockResolvedValue(saved);
  const send = vi.spyOn(api, 'opsTicketReply').mockResolvedValue({ ticket: saved });
  const change = vi.spyOn(api, 'opsTicketChange').mockResolvedValue(saved);
  confirm.mockReset().mockResolvedValue(false);
  render(<TicketPage me={me} id="a" />);
  fireEvent.change(await screen.findByLabelText('Reply to Customer'), { target: { value: 'Your call is scheduled' } });
  for (const name of ['Send and mark solved', 'Ask client to check']) fireEvent.click(await button(name));
  for (const value of ['SOLVED', 'CLOSED']) fireEvent.change(screen.getByLabelText('Status'), { target: { value } });
  expect(confirm).toHaveBeenCalledTimes(4);
  for (const [dialog] of confirm.mock.calls) {
    expect(dialog.message).toMatch(/Call the client.*11:00.*IST/);
  }
  expect(change).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(await button('Send reply'));
  await waitFor(() => expect(send).toHaveBeenCalledWith('a', expect.objectContaining({ solve: false })));
});

it.each([true, false])('keeps the choice of who acts next on a retry (Support %s)', async keep => {
  api.opsTicket.mockResolvedValue(saved);
  const send = vi.spyOn(api, 'opsTicketReply').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ticket: saved, replayed: true });
  render(<TicketPage me={me} id="a" />);
  const field = await screen.findByRole('checkbox', { name: /Keep the next step with Support/ });
  expect(field).toBeChecked();
  if (!keep) fireEvent.click(field);
  expect(screen.getByText(keep ? /will see “With CLOR”/ : /will see “Waiting for you”/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Reply to Customer'), { target: { value: keep ? 'We will call at 11.' : 'Is 11 convenient?' } });
  fireEvent.click(await button('Send reply'));
  fireEvent.click(await button('Retry same reply'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][1].keepWithSupport === true).toBe(keep);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});

it('explains which deadline a reply completes and keeps it during an internal note', async () => {
  const due = { ...saved, followUp: { ...plan, action: 'REPLY' } };
  api.opsTicket.mockResolvedValue(due);
  const send = vi.spyOn(api, 'opsTicketReply').mockResolvedValue({ ticket: { ...due, followUp: null, status: 'WAITING' }, told: false });
  render(<TicketPage me={me} id="a" />);
  expect(await screen.findByText(/Sending a reply completes/)).toHaveTextContent(/Dev.*11:00.*IST/);
  const note = screen.getByRole('checkbox', { name: /Internal note/ });
  fireEvent.click(note);
  expect(screen.queryByText(/Sending a reply completes/)).toBeNull();
  expect(screen.getByText(/A private note keeps/)).toBeVisible();
  fireEvent.click(note);
  fireEvent.change(screen.getByLabelText('Reply to Customer'), { target: { value: 'Please check the branch.' } });
  fireEvent.click(await button('Send reply'));
  expect(await screen.findByText(/Reply task completed/)).toHaveTextContent(/Email delivery is unconfirmed/);
  expect(await button('Plan follow-up')).toBeEnabled();
  expect(send).toHaveBeenCalledOnce();
});

it('shows when a client response will complete the reminder and avoids promising to clear unrelated work', async () => {
  const row = { ...saved, followUp: { ...plan, action: 'CHECK_CLIENT' } };
  api.opsTicket.mockResolvedValue(row);
  const send = vi.spyOn(api, 'opsTicketReply').mockResolvedValue({ ticket: row, told: true });
  render(<TicketPage me={me} id="a" />);
  expect(await screen.findByText(/A client reply or check result/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Reply to Customer'), { target: { value: 'Please try the existing invoice.' } });
  fireEvent.click(await button('Send reply'));
  expect(await screen.findByText(/email service accepted/)).toBeVisible();
  expect(screen.queryByText(/Reply task completed/)).toBeNull();
  expect(send).toHaveBeenCalledOnce();
});

it('does not claim a replacement deadline was cleared after a retry', async () => {
  const due = { ...saved, followUp: { ...plan, action: 'REPLY' } };
  api.opsTicket.mockResolvedValue(due);
  const send = vi.spyOn(api, 'opsTicketReply').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ticket: saved, replayed: true });
  render(<TicketPage me={me} id="a" />);
  fireEvent.change(await screen.findByLabelText('Reply to Customer'), { target: { value: 'Please confirm.' } });
  fireEvent.click(await button('Send reply'));
  const retry = await button('Retry same reply');
  await waitFor(() => expect(retry).toHaveFocus());
  fireEvent.click(retry);
  expect(await screen.findByText(/already saved/)).toHaveFocus();
  expect(screen.getByText('Call the client')).toBeVisible();
  expect(screen.queryByText(/Reply task completed/)).toBeNull();
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
});

it('shows one name for an unchanged owner and avoids asking staff to hand it over', async () => {
  api.opsTicket.mockResolvedValue(saved);
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button('Edit follow-up'));
  fireEvent.click(await button('Review follow-up'));
  expect(screen.getByText(/Stays with/)).toHaveTextContent('Dev');
  expect(screen.queryByText(/Tell the new owner|Next owner/)).toBeNull();
});

const overdue = { ...ticket, status: 'WAITING', followUp: { action: 'CALL', dueAt: '2026-12-01T03:15:32.123Z' } };
const moved = { ...overdue, assignedTo: saved.assignedTo, updatedAt: saved.updatedAt };

async function transfer(row = overdue) {
  api.opsTicket.mockResolvedValueOnce(row);
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button(row.assignedTo ? 'Hand over ticket' : 'Assign ticket'));
  const owner = await screen.findByLabelText('Who will take this ticket?');
  expect(owner).toHaveFocus();
  expect(await button('Review owner')).toBeDisabled();
  expect(screen.queryByLabelText('Due in India (IST)')).toBeNull();
  if (row.assignedTo) expect(screen.queryByRole('option', { name: /Meena/ })).toBeNull();
  fireEvent.change(owner, { target: { value: 's2' } });
  fireEvent.click(await button('Review owner'));
  expect(await screen.findByRole('heading', { name: 'Change owner for T-1002?' })).toHaveFocus();
  expect(screen.getByText(/Next owner/)).toHaveTextContent('Dev');
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
}

it('places focus on the owner as soon as the choices appear', async () => {
  const frames = [];
  render(<Profiler id="ticket" onRender={() => {
    const picker = document.getElementById('tk-owner');
    if (picker) frames.push(document.activeElement === picker);
  }}><TicketPage me={me} id="a" /></Profiler>);
  fireEvent.click(await button('Hand over ticket'));
  await screen.findByLabelText('Who will take this ticket?');
  expect(frames[0]).toBe(true);
});

it('leaves focus in a reply started while the owner list loads', async () => {
  let finish;
  api.opsTicketOwners.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button('Hand over ticket'));
  const reply = screen.getAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');
  reply.focus();
  fireEvent.change(reply, { target: { value: 'Checking the agreed time' } });
  finish({ owners: [saved.assignedTo] });
  await screen.findByLabelText('Who will take this ticket?');
  expect(reply).toHaveFocus();
  expect(reply).toHaveValue('Checking the agreed time');
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
});

it('reviews an overdue promise without rescheduling and confirms the transfer by keyboard', async () => {
  api.opsPlanTicket.mockResolvedValue({ ticket: moved });
  await transfer();
  expect(screen.getByText(/Overdue/).parentElement).toHaveTextContent(/8:45.*IST/);
  expect(screen.getByText(/action and deadline stay/)).toHaveTextContent(/with the client/);
  fireEvent.click(await button('Keep editing'));
  expect(await button('Review owner')).toHaveFocus();
  fireEvent.click(await button('Review owner'));
  fireEvent.click(await button('Confirm owner'));
  const confirmation = await screen.findByText(/Dev now owns T-1002/);
  expect(confirmation).toHaveFocus();
  expect(api.opsPlanTicket).toHaveBeenCalledWith('a', { action: 'transfer', previousOwnerId: 's1', assignedOperatorId: 's2', reviewedAt: ticket.updatedAt });
  expect(screen.getByText(/Overdue/)).toBeVisible();
});

it('assigns a ticket without creating a follow-up', async () => {
  api.opsPlanTicket.mockResolvedValueOnce({ ticket: { ...saved, followUp: null } });
  await transfer({ ...ticket, assignedTo: null, followUp: null });
  expect(screen.getByText(/No follow-up will be added/)).toBeVisible();
  fireEvent.click(await button('Confirm owner'));
  expect(await screen.findByText(/No deadline was added/)).toBeVisible();
  expect(api.opsPlanTicket).toHaveBeenCalledWith('a', { action: 'transfer', previousOwnerId: null, assignedOperatorId: 's2', reviewedAt: ticket.updatedAt });
});

it.each(['lost reply', 'wrong owner', 'changed time', 'changed action', 'changed status', 'unchanged version'])('checks the owner after a transfer with %s', async outcome => {
  const fresh = { ...moved };
  if (outcome === 'wrong owner') fresh.assignedTo = ticket.assignedTo;
  if (outcome === 'changed time') fresh.followUp = plan;
  if (outcome === 'changed action') fresh.followUp = { ...overdue.followUp, action: 'REPLY' };
  if (outcome === 'changed status') fresh.status = 'OPEN';
  if (outcome === 'unchanged version') fresh.updatedAt = ticket.updatedAt;
  if (outcome === 'lost reply') api.opsPlanTicket.mockRejectedValueOnce(new Error('offline'));
  else api.opsPlanTicket.mockResolvedValueOnce({ ticket: fresh });
  await transfer();
  fireEvent.click(await button('Confirm owner'));
  const check = await button('Check latest ticket');
  await waitFor(() => expect(check).toHaveFocus());
  expect(screen.queryByText(/now owns/)).toBeNull();
  expect(screen.queryByText('Confirm owner')).toBeNull();
  api.opsTicket.mockResolvedValueOnce(fresh);
  fireEvent.click(check);
  expect(await screen.findByText(outcome === 'lost reply' ? /Dev is the owner/ : /does not match/)).toBeVisible();
  expect(api.opsPlanTicket).toHaveBeenCalledTimes(1);
});

it('offers no transfer to a viewer and no silent selection if the current owner is the only option', async () => {
  api.opsTicket.mockResolvedValue(overdue);
  const view = render(<TicketPage me={{ ...me, role: 'READ_ONLY' }} id="a" />);
  await screen.findByText('Call the client');
  expect(screen.queryByText('Hand over ticket')).toBeNull();
  expect(api.opsTicketOwners).not.toHaveBeenCalled();
  view.unmount();
  api.opsTicketOwners.mockResolvedValueOnce({ owners: [ticket.assignedTo] });
  render(<TicketPage me={me} id="a" />);
  fireEvent.click(await button('Hand over ticket'));
  expect(await screen.findByText(/No eligible staff/)).toBeVisible();
  fireEvent.click(await button('Retry owner list'));
  expect(await screen.findByLabelText('Who will take this ticket?')).toHaveValue('');
  fireEvent.click(await button('Cancel'));
  expect(await button('Hand over ticket')).toBeVisible();
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
});
