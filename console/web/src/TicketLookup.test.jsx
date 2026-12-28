import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import TicketLookup from './TicketLookup';

const row = { id: 'r1', alarmId: 'clor-api-errors', step: 'OPEN', detectedAt: Date.now(), contact: null, tested: false };
const match = { code: 'T-48', preview: false, matches: [row] };
const list = { data: { preview: false, incidents: [{ ...row, events: [{ kind: 'SUPPORT', code: 'T-48' }] }] } };
const field = () => screen.getByLabelText('Ticket number');
function enter(value) {
  fireEvent.change(field(), { target: { value } });
  fireEvent.submit(field().form);
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('accepts only a complete ticket number and opens the incident without sharing the query', async () => {
  const find = vi.spyOn(api, 'findTicket').mockResolvedValue(match);
  const { rerender } = render(<TicketLookup focus incidents={list} />);
  expect(field()).toHaveFocus();
  for (const value of ['T-0', 'T-1 client details', 'T-001', '48', 'T-12345678910', 'private-code']) enter(value);
  expect(find).not.toHaveBeenCalled();
  enter(' t-48 ');
  const link = await screen.findByRole('link', { name: /Open incident/ });
  expect(link).toHaveAttribute('href', '/monitoring?incident=r1');
  expect(find).toHaveBeenCalledWith('T-48');
  expect(screen.getByText(/No confirmed contact/)).toBeVisible();
  rerender(<TicketLookup incidents={{ data: { preview: false, incidents: [{ ...row, events: [{ kind: 'SUPPORT', code: 'T-480' }] }] } }} />);
  expect(screen.queryByRole('link')).toBeNull();
  rerender(<TicketLookup incidents={{ started: Date.now() + 1000 }} />);
  expect(screen.getByText(/out of date/)).toBeVisible();
  expect(screen.queryByText(/No confirmed contact/)).toBeNull();
});

it('hides late, failed or mismatched results and distinguishes a successful empty check', async () => {
  let finish;
  vi.spyOn(api, 'findTicket').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...match, code: 'T-49', matches: [] })
    .mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce(match)
    .mockResolvedValueOnce({ ...match, preview: undefined })
    .mockResolvedValueOnce({ ...match, matches: [null] });
  render(<TicketLookup incidents={list} />);
  enter('T-48');
  expect(screen.getByText(/Checking linked/)).toBeVisible();
  enter('T-49');
  await screen.findByText(/No linked incident found/);
  await act(async () => finish(match));
  expect(screen.getByText(/ticket may still be open/)).toBeVisible();
  for (const code of ['T-49', 'T-49', 'T-48', 'T-48']) {
    enter(code);
    await screen.findByText(/Could not check this ticket/);
    expect(screen.queryByText(/No linked incident|No confirmed contact|private/)).toBeNull();
  }
});

it('prioritises an open investigation, distinguishes unchecked history and keeps practice separate', async () => {
  const contact = { available: true, name: 'Asha', nextAt: Date.now() - 1000 };
  const data = { ...match, matches: [{ ...row, contact }, { ...row, id: 'old', step: 'VERIFIED', tested: true },
    { ...row, id: 'earlier', step: 'VERIFIED' }] };
  vi.spyOn(api, 'findTicket').mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, preview: true });
  const { rerender } = render(<TicketLookup incidents={list} />);
  enter('T-48');
  await screen.findByText(/Handling this · Asha/);
  expect(screen.getByText(/Update overdue/)).toHaveTextContent('Ask for an update privately now');
  expect(screen.getByText(/Engineering tested/)).toBeVisible();
  expect(screen.getByText(/No test for this ticket/)).toBeVisible();
  expect(screen.getByText(/Do not promise a fix time/)).toBeVisible();
  enter('T-48');
  await screen.findByText(/disagree about practice mode/);
  expect(screen.queryByText(/Asha/)).toBeNull();
  rerender(<TicketLookup incidents={{ data: { preview: true, incidents: [] } }} />);
  await screen.findByText(/Practice only/);
  expect(screen.queryByText(/Asha|Console does not show client replies|contact privately/)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('withdraws the team contact when the ticket check expires', async () => {
  vi.useFakeTimers();
  vi.spyOn(api, 'findTicket').mockResolvedValue(match);
  render(<TicketLookup incidents={list} />);
  await act(async () => enter('T-48'));
  expect(screen.getByText(/No confirmed contact/)).toBeVisible();
  act(() => { vi.advanceTimersByTime(300001); });
  expect(screen.queryByText(/No confirmed contact/)).toBeNull();
  expect(screen.getByText(/out of date/)).toBeVisible();
});
