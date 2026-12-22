import { expect, it, vi } from 'vitest';
import { apiFetch } from '../http';
import { listInvitations, listTickets, ticketCheck } from './account';

vi.mock('../http', () => ({ apiFetch: vi.fn() }));

it('preserves punctuation in an invitation email and omits unused search fields', () => {
  listInvitations({ view: 'all', email: 'north_office+lead@example.test', q: '', page: 2, pageSize: 25 });
  expect(apiFetch.mock.calls[0][0]).toBe('/account/invitations?view=all&email=north_office%2Blead%40example.test&page=2&pageSize=25');
  listInvitations();
  expect(apiFetch.mock.calls[1][0]).toBe('/account/invitations');
});

it('keeps ticket subjects out of the URL and checks the requested page and full totals', async () => {
  const filters = { view: 'waiting', page: 1, pageSize: 10, q: 'June correction' };
  const response = { tickets: [], page: 1, pageSize: 10, total: 0, wholeAccount: false, counts: { OPEN: 0, WAITING: 0, SOLVED: 0, CLOSED: 0 } };
  apiFetch.mockResolvedValueOnce(response).mockResolvedValueOnce({ ...response, page: 0 }).mockResolvedValueOnce({ tickets: [] });
  await expect(listTickets(filters)).resolves.toEqual(response);
  expect(apiFetch).toHaveBeenLastCalledWith('/support/tickets/search', { method: 'POST', skipWarehouseHeader: true, body: filters });
  await expect(listTickets(filters)).rejects.toThrow('Could not confirm the ticket list');
  await expect(listTickets()).rejects.toThrow('Could not confirm the ticket list');
});

it('keeps the original check receipt separate from the current ticket status', async () => {
  const body = { submissionId: 'reference', result: 'FAILED' };
  const ticket = { id: 't1', checkState: 'PENDING' };
  apiFetch.mockResolvedValueOnce({ ticket, replayed: true });
  await expect(ticketCheck('t1', body)).resolves.toEqual({ ...ticket, replayed: true });
  expect(apiFetch).toHaveBeenLastCalledWith('/support/tickets/t1/check', { method: 'POST', body, skipWarehouseHeader: true });
});
