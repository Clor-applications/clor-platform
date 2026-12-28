import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getTicketScreenshot: vi.fn(), listTickets: vi.fn(), ticketCheck: vi.fn(), ticketSharing: vi.fn(), getTicket: vi.fn(), openTicket: vi.fn(), replyTicket: vi.fn(), ticketSolved: vi.fn() }));
vi.mock('@platform/admin/account', () => ({
  getTicketScreenshot: (...a) => api.getTicketScreenshot(...a),
  listTickets: async (...a) => {
    const response = await api.listTickets(...a);
    const counts = { WAITING: 0, OPEN: 0, SOLVED: 0, CLOSED: 0 };
    response.tickets.forEach(t => { counts[t.status]++; });
    return { counts, total: response.tickets.length, ...response };
  },
  getTicket: (...a) => api.getTicket(...a),
  openTicket: (...a) => api.openTicket(...a),
  replyTicket: (...a) => api.replyTicket(...a),
  ticketSharing: (...a) => api.ticketSharing(...a),
  ticketCheck: (...a) => api.ticketCheck(...a),
  ticketSolved: (...a) => api.ticketSolved(...a),
}));
const last = vi.hoisted(() => ({ code: null, fetch: vi.fn() }));
vi.mock('@platform/http', () => ({ lastErrorRef: () => last.code, apiFetch: last.fetch }));

import Support from './Support';

const T = (o = {}) => ({ id: 't1', code: 'T-1001', subject: 'Payslips show the wrong month', category: 'PROBLEM', app: 'payroll', status: 'WAITING', requestId: null, openedBy: 'Meera Pillai', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...o });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  last.code = null;
  last.fetch.mockReset();
});

/* Ops plan P1: customers ask CLOR from the Workspace and follow the answer there. */
describe('Help and support', () => {
  it.each([null, 'PENDING', 'FAILED'])('keeps replies available without confirming a result outside its reporting company (%s)', async checkState => {
    const hidden = T({ messages: [], checkState, canConfirm: false });
    api.getTicket.mockResolvedValueOnce(hidden).mockResolvedValueOnce({ ...hidden, canConfirm: true });
    render(<Support params={{ ticket: hidden.id }} />);
    expect(await screen.findByText(/switch to the company that reported/i)).toBeVisible();
    expect(screen.queryByText('It is solved')).toBeNull();
    expect(screen.queryByText('It works now')).toBeNull();
    expect(screen.queryByText('Still not working')).toBeNull();
    const reply = screen.getByLabelText('Reply');
    fireEvent.change(reply, { target: { value: 'Please check the register.' } });
    expect(screen.getByText('Send reply')).toBeEnabled();
    fireEvent.click(screen.getByText('Refresh ticket'));
    expect(await screen.findByText(checkState ? 'It works now' : 'It is solved')).toBeEnabled();
    expect(reply).toHaveValue('Please check the register.');
    expect(api.ticketSolved).not.toHaveBeenCalled();
    expect(api.ticketCheck).not.toHaveBeenCalled();
  });

  it('withdraws the result retry when a refresh shows the user can no longer confirm', async () => {
    const t = T({ messages: [], checkState: 'PENDING' });
    api.getTicket.mockResolvedValueOnce(t).mockResolvedValueOnce({ ...t, canConfirm: false });
    api.ticketCheck.mockRejectedValueOnce(new Error('offline'));
    render(<Support params={{ ticket: t.id }} />);
    fireEvent.click(await screen.findByText('It works now'));
    await screen.findByText('Retry same result');
    fireEvent.click(screen.getByText('Refresh ticket'));
    expect(await screen.findByText(/switch to the company that reported/i)).toBeVisible();
    expect(screen.queryByText('Retry same result')).toBeNull();
    expect(screen.getByLabelText('Reply')).toBeEnabled();
    expect(api.ticketCheck).toHaveBeenCalledTimes(1);
  });

  it('prepares a billing request only after checking access, without submitting it', async () => {
    api.listTickets.mockResolvedValue({ tickets: [] });
    last.fetch.mockResolvedValue({ id: 'my-id', number: 'INV-22', paymentReference: 'private123' });
    render(<Support params={{ payment: { invoiceId: 'my-id' } }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare billing ticket' }));
    expect(last.fetch).toHaveBeenCalledWith('/support/payment-ticket/my-id', { skipWarehouseHeader: true });
    expect(screen.getByText(/Billing question for invoice/)).toBeVisible();
    expect(screen.getByLabelText('Subject')).toHaveValue('Check payment for invoice INV-22');
    expect(screen.getByLabelText('What happened').value).not.toContain('private123');
    expect(api.openTicket).not.toHaveBeenCalled();
  });

  it('keeps an edited message as an unsent reply when another request arrives first', async () => {
    api.listTickets.mockResolvedValue({ tickets: [T({ subject: 'Check payment for invoice INV-22' })] });
    last.fetch.mockResolvedValue({ id: 'my-id', number: 'INV-22', ticket: null });
    const existing = T({ subject: 'Our earlier question', messages: [] });
    api.openTicket.mockRejectedValue({ code: 'PAYMENT_TICKET_EXISTS', data: { ticket: existing } });
    api.getTicket.mockResolvedValue(existing);
    render(<Support params={{ payment: { invoiceId: 'my-id' } }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare billing ticket' }));
    expect(screen.queryByLabelText('What is it?')).toBeNull();
    expect(screen.queryByLabelText('Which app')).toBeNull();
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Please check my bank payment' } });
    fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'Money left my account on Tuesday.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
    const review = await screen.findByRole('button', { name: 'Review ticket T-1001' });
    expect(api.openTicket).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Please check my bank payment', billingInvoiceId: 'my-id', app: null }));
    expect(api.openTicket.mock.calls[0][0]).not.toHaveProperty('invoiceNumber');
    expect(screen.getByRole('button', { name: 'Send to CLOR' })).toBeDisabled();
    fireEvent.click(review);
    expect(await screen.findByLabelText('Reply')).toHaveValue('Money left my account on Tuesday.');
    expect(api.replyTicket).not.toHaveBeenCalled();
  });

  it('leaves the reply empty when the message already arrived', async () => {
    api.listTickets.mockResolvedValue({ tickets: [] });
    last.fetch.mockResolvedValue({ id: 'my-id', number: 'INV-22', ticket: null });
    const existing = T({ messages: [{ id: 'm1', body: 'Please confirm my payment.', fromStaff: false, at: new Date().toISOString() }] });
    api.openTicket.mockRejectedValue({ code: 'PAYMENT_TICKET_EXISTS', data: { ticket: existing } });
    api.getTicket.mockResolvedValue(existing);
    render(<Support params={{ payment: { invoiceId: 'my-id' } }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare billing ticket' }));
    fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'Please confirm my payment. ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to CLOR' }));
    const review = await screen.findByRole('button', { name: 'Review ticket T-1001' });
    expect(review).toHaveFocus();
    fireEvent.click(review);
    expect(await screen.findByText(/already in the conversation/)).toBeVisible();
    expect(screen.getByLabelText('Reply')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled();
    expect(api.replyTicket).not.toHaveBeenCalled();
  });

  it('retries a failed check and explains how to reopen a solved ticket', async () => {
    api.listTickets.mockResolvedValue({ tickets: [] });
    last.fetch.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ id: 'my-id', number: 'INV-22', ticket: T({ status: 'SOLVED' }) });
    render(<Support params={{ payment: { invoiceId: 'my-id' } }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/reply to reopen it/)).toBeVisible();
    expect(screen.queryByText('Prepare billing ticket')).toBeNull();
  });

  it('offers a matching ticket outside the visible list and refuses an inaccessible invoice', async () => {
    api.listTickets.mockResolvedValue({ tickets: [] });
    last.fetch.mockResolvedValueOnce({ id: 'my-id', number: 'INV-22', ticket: { id: 't1', code: 'T-1001', status: 'OPEN' } }).mockRejectedValueOnce({ status: 403 });
    const view = render(<Support params={{ payment: { invoiceId: 'my-id' } }} />);
    expect(await screen.findByRole('button', { name: 'Open ticket T-1001' })).toBeVisible();
    expect(screen.queryByText('Prepare billing ticket')).toBeNull();
    view.rerender(<Support params={{ payment: { invoiceId: 'other-id' } }} />);
    expect(await screen.findByText(/We could not open this invoice/)).toBeVisible();
    expect(screen.queryByText('Prepare billing ticket')).toBeNull();
    expect(api.openTicket).not.toHaveBeenCalled();
  });

  it('lists tickets with plain statuses and says when CLOR is waiting for an answer', async () => {
    api.listTickets.mockResolvedValue({ wholeAccount: true, tickets: [T(), T({ id: 't2', code: 'T-1002', status: 'OPEN', subject: 'Export fails' })] });
    render(<Support />);
    const list = within(await screen.findByRole('table', { name: 'Tickets' }));
    expect(screen.getByRole('link', { name: 'Service status' })).toHaveAttribute('href', 'https://clor.in/status');
    expect(list.getByText('Waiting for you')).toBeInTheDocument();
    expect(list.getByText('With CLOR')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('CLOR replied to one ticket');
    expect(list.getAllByText(/Meera Pillai/)).toHaveLength(2);
  });

  it('opens a ticket with the error code from the last failure, then shows it', async () => {
    api.listTickets.mockResolvedValue({ wholeAccount: false, tickets: [] });
    last.code = 'req_7Hk2mQ9xLp3vT8wZ';
    api.openTicket.mockResolvedValue(T({ status: 'OPEN' }));
    api.getTicket.mockResolvedValue({ ...T({ status: 'OPEN' }), messages: [{ id: 'm1', fromStaff: false, author: 'Meera Pillai', body: 'Every payslip says September.', at: new Date().toISOString() }] });
    render(<Support />);
    expect(await screen.findByText(/No tickets yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /New ticket/ }));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Payslips show the wrong month' } });
    fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'Every payslip says September.' } });
    fireEvent.change(screen.getByLabelText('Which app'), { target: { value: 'payroll' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use the code from the last error here' }));
    expect(screen.getByLabelText(/Error code/)).toHaveValue('req_7Hk2mQ9xLp3vT8wZ');
    const consent = screen.getByLabelText(/Allow Support to share/);
    expect(consent).not.toBeChecked();
    fireEvent.click(consent);
    fireEvent.click(screen.getByRole('button', { name: /Send to CLOR/ }));
    await waitFor(() => expect(api.openTicket).toHaveBeenCalled());
    expect(api.openTicket.mock.calls[0][0]).toMatchObject({ engineeringConsent: true, subject: 'Payslips show the wrong month', app: 'payroll', requestId: 'req_7Hk2mQ9xLp3vT8wZ', category: 'QUESTION', urgent: false });
    expect(await screen.findByText('Every payslip says September.')).toBeInTheDocument();
  });

  it('only loads a screenshot on request and lets the client retry without losing the conversation', async () => {
    api.listTickets.mockResolvedValue({ tickets: [T()] });
    api.getTicket.mockResolvedValue(T({ hasScreenshot: true, messages: [] }));
    api.getTicketScreenshot.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ photo: 'AAAA' });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /T-1001/ }));
    const view = await screen.findByRole('button', { name: 'View screenshot' });
    expect(api.getTicketScreenshot).not.toHaveBeenCalled();
    fireEvent.click(view);
    expect(await screen.findByText(/could not be opened/)).toBeInTheDocument();
    fireEvent.click(view);
    expect(await screen.findByAltText(/Screenshot shared/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide screenshot' }));
    expect(screen.queryByAltText(/Screenshot shared/)).not.toBeInTheDocument();
    fireEvent.click(view);
    await screen.findByAltText(/Screenshot shared/);
    expect(api.getTicketScreenshot).toHaveBeenCalledTimes(3);
    expect(api.getTicketScreenshot).toHaveBeenCalledWith('t1');
  });

  it('discards unreadable files and still allows a message without an image', async () => {
    api.listTickets.mockResolvedValue({ tickets: [] });
    api.openTicket.mockResolvedValue(T());
    api.getTicket.mockResolvedValue(T({ messages: [] }));
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /New ticket/ }));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Check report' } });
    fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'I cannot find the report.' } });
    const file = new File(['hidden'], 'file.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Choose screenshot'), { target: { files: [file] } });
    await screen.findByText(/No image attached/);
    fireEvent.click(screen.getByRole('button', { name: /Send to CLOR/ }));
    await waitFor(() => expect(api.openTicket).toHaveBeenCalled());
    expect(api.openTicket.mock.calls[0][0].screenshot).toBeUndefined();
    expect(await screen.findByText('Back to tickets')).toBeInTheDocument();
  });

  it('shows CLOR’s reply, lets the person answer or say it is solved; a closed ticket cannot be answered', async () => {
    api.listTickets.mockResolvedValue({ tickets: [T()] });
    const msgs = [
      { id: 'm1', fromStaff: false, author: 'Meera Pillai', body: 'Wrong month.', at: new Date().toISOString() },
      { id: 'm2', fromStaff: true, author: 'CLOR support', body: 'Fixed, download again.', at: new Date().toISOString() },
    ];
    api.getTicket.mockResolvedValue({ ...T(), messages: msgs });
    api.ticketSolved.mockResolvedValue({ ...T({ status: 'SOLVED' }), messages: msgs });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /T-1001/ }));
    expect(await screen.findByText('Fixed, download again.')).toBeInTheDocument();
    expect(screen.getByText('CLOR support').closest('li')).toHaveClass('ws-msg--staff');
    fireEvent.click(screen.getByRole('button', { name: 'It is solved' }));
    expect(api.ticketSolved).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Keep open' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Keep open' }));
    expect(screen.getByRole('button', { name: 'It is solved' })).toHaveFocus();
    expect(api.ticketSolved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'It is solved' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark solved' }));
    await waitFor(() => expect(api.ticketSolved).toHaveBeenCalledWith('t1', expect.any(String)));
    expect(await screen.findByText(/Still not right/)).toBeInTheDocument();
  });

  it('a closed ticket says to open a new one', async () => {
    api.listTickets.mockResolvedValue({ tickets: [T({ status: 'CLOSED' })] });
    api.getTicket.mockResolvedValue({ ...T({ status: 'CLOSED' }), messages: [] });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /T-1001/ }));
    expect(await screen.findByText(/open a new ticket and mention T-1001/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send reply/ })).toBeNull();
  });

  /* Audit 21 Nov 2026: a failed list was a line of red with grey bars under it, and no way to try again. */
  it('a failed list says so and offers a retry', async () => {
    api.listTickets.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ wholeAccount: false, tickets: [] });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No tickets yet.')).toBeInTheDocument();
  });

  it('keeps the last tickets visible and offers a retry if returning from a conversation fails to refresh', async () => {
    api.listTickets.mockResolvedValueOnce({ tickets: [T()] })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ tickets: [] });
    api.getTicket.mockResolvedValue({ ...T(), messages: [] });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /Open T-1001/ }));
    await screen.findByRole('heading', { name: T().subject });
    fireEvent.click(screen.getByRole('button', { name: 'Back to tickets' }));

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert')).toHaveTextContent('Showing the last loaded tickets.');
    expect(screen.getByRole('button', { name: /Open T-1001/ })).toBeVisible();
    fireEvent.click(retry);
    expect(await screen.findByText('No tickets yet.')).toBeInTheDocument();
  });

  it('says why Send is off on a new ticket', async () => {
    api.listTickets.mockResolvedValue({ wholeAccount: false, tickets: [] });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /New ticket/ }));
    const send = screen.getByRole('button', { name: /Send to CLOR/ });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription('Write a subject of at least 4 characters.');
  });
});

it('keeps a failed check on the same ticket and sends optional context with the result', async () => {
  const t = T({ checkState: 'PENDING', messages: [] });
  api.listTickets.mockResolvedValue({ tickets: [t] });
  api.getTicket.mockResolvedValue(t);
  api.ticketCheck.mockResolvedValue({ ...t, status: 'OPEN', checkState: 'FAILED' });
  render(<Support />);
  fireEvent.click(await screen.findByRole('button', { name: /T-1001/ }));
  const fail = await screen.findByRole('button', { name: 'Still not working' });
  expect(screen.queryByText('It is solved')).toBeNull();
  fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'The month is still wrong.' } });
  fireEvent.click(fail);
  expect(await screen.findByText('With Support again')).toBeInTheDocument();
  expect(api.ticketCheck).toHaveBeenCalledWith('t1', { submissionId: expect.any(String), result: 'FAILED', reviewedAt: t.updatedAt, note: 'The month is still wrong.' });
  expect(screen.getByLabelText('Reply')).toHaveValue('');
  expect(api.ticketSolved).not.toHaveBeenCalled();
});

it('lets the client stop future reports on an existing ticket without losing an unfinished reply', async () => {
  const ticket = T({ messages: [], engineeringConsentAt: new Date().toISOString() });
  api.listTickets.mockResolvedValue({ tickets: [ticket] });
  api.getTicket.mockResolvedValue(ticket);
  api.ticketSharing.mockResolvedValue({ ...ticket, engineeringConsentAt: null });
  render(<Support />);
  fireEvent.click(await screen.findByRole('button', { name: /T-1001/ }));
  fireEvent.change(await screen.findByLabelText('Reply'), { target: { value: 'In progress' } });
  fireEvent.click(screen.getByText(/Engineering reports · Allowed/));
  fireEvent.click(screen.getByText('Stop future reports'));
  expect(await screen.findByText(/Engineering reports · Off/)).toBeInTheDocument();
  expect(screen.getByLabelText('Reply')).toHaveValue('In progress');
  expect(api.ticketSharing).toHaveBeenCalledWith('t1', { allow: false, reviewedAt: ticket.updatedAt });
});

describe('Ticket history', () => {
  it('opens a reply from beyond the first hundred and corrects a last page that no longer exists', async () => {
    const counts = { WAITING: 1, OPEN: 0, SOLVED: 0, CLOSED: 100 };
    api.listTickets.mockResolvedValueOnce({ tickets: [T({ status: 'CLOSED', id: 'new', code: 'T-1200' })], total: 101, counts })
      .mockResolvedValueOnce({ tickets: [T()], total: 101, counts })
      .mockResolvedValueOnce({ tickets: [], total: 100, counts: { ...counts, WAITING: 0 } })
      .mockResolvedValue({ tickets: [T({ id: 'prev', code: 'T-1070', status: 'CLOSED' })], total: 100, counts: { ...counts, WAITING: 0 } });
    api.getTicket.mockResolvedValue(T({ messages: [] }));
    render(<Support />);
    fireEvent.click(await screen.findByLabelText('Last page'));
    expect(await screen.findByText(/Page 5 of 5/)).toHaveFocus();
    expect(api.listTickets).toHaveBeenLastCalledWith({ page: 4, pageSize: 25, view: 'all', q: '' });
    fireEvent.click(screen.getByRole('button', { name: /Open T-1001/ }));
    fireEvent.click(await screen.findByText('Back to tickets'));
    expect(await screen.findByText(/Page 4 of 4/)).toHaveFocus();
    expect(api.listTickets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));
    expect(screen.getByText('T-1070')).toBeVisible();
  });

  it('returns focus to the requested page after a failed load and retry', async () => {
    const counts = { WAITING: 1, OPEN: 0, SOLVED: 0, CLOSED: 100 };
    const page = { tickets: [T()], total: 101, counts };
    api.listTickets.mockResolvedValueOnce(page).mockRejectedValueOnce({ status: 503 }).mockResolvedValue(page);
    render(<Support />);
    fireEvent.click(await screen.findByLabelText('Last page'));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(await screen.findByText(/Page 5 of 5/)).toHaveFocus();
    expect(api.listTickets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 4 }));
  });

  it('keeps the last search when results arrive out of order and can include a closed ticket', async () => {
    let finish;
    const counts = { WAITING: 0, OPEN: 0, SOLVED: 0, CLOSED: 1 };
    api.listTickets.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ tickets: [], counts, total: 0 })
      .mockResolvedValue({ tickets: [T({ status: 'CLOSED' })], counts });
    render(<Support params={{ waiting: true }} />);
    await waitFor(() => expect(api.listTickets).toHaveBeenCalledWith(expect.objectContaining({ view: 'waiting' })));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search tickets' }), { target: { value: ' T-1001 ' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Check all statuses (1)' }));
    await screen.findByText('T-1001');
    finish({ tickets: [T({ code: 'T-9999' })] });
    expect(api.listTickets).toHaveBeenLastCalledWith({ page: 0, pageSize: 25, view: 'all', q: 'T-1001' });
    expect(screen.queryByText('T-9999')).toBeNull();
    expect(screen.getByText('T-1001')).toBeInTheDocument();
  });

  it('removes the conversation and old results when a refresh finds access revoked', async () => {
    api.listTickets.mockResolvedValueOnce({ tickets: [T()] }).mockRejectedValue({ status: 403 });
    api.getTicket.mockResolvedValueOnce(T({ messages: [] })).mockRejectedValue({ status: 404 });
    render(<Support />);
    fireEvent.click(await screen.findByRole('button', { name: /Open T-1001/ }));
    fireEvent.click(await screen.findByText('Refresh ticket'));
    await screen.findByText(/Access to this ticket could not/);
    expect(screen.queryByText(T().subject)).toBeNull();
    fireEvent.click(screen.getByText('Back to tickets'));
    await screen.findByRole('searchbox', { name: 'Search tickets' });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toHaveFocus();
    expect(screen.queryByText(T().subject)).toBeNull();
    expect(screen.queryByText(/Showing the last loaded/)).toBeNull();
  });
});

it('locks the original request and recovers the same ticket when the confirmation is lost', async () => {
  api.listTickets.mockResolvedValue({ tickets: [] });
  api.openTicket.mockRejectedValueOnce({ status: 503 }).mockResolvedValue(T());
  api.getTicket.mockResolvedValue(T({ messages: [] }));
  render(<Support />);
  fireEvent.click(await screen.findByRole('button', { name: /New ticket/ }));
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Where are my hours?' } });
  fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'Missing hours on Monday.' } });
  fireEvent.click(screen.getByRole('button', { name: /Send to CLOR/ }));
  const retry = await screen.findByRole('button', { name: /Retry same ticket/ });
  expect(screen.getByLabelText('Subject')).toBeDisabled();
  expect(screen.getByLabelText(/Allow Support to share/)).toBeDisabled();
  expect(retry).toHaveAccessibleDescription(/check if the ticket was saved/);
  fireEvent.click(retry);
  await screen.findByLabelText('Reply');
  expect(api.openTicket.mock.calls[0][0].submissionId).toEqual(expect.any(String));
  expect(api.openTicket.mock.calls[1]).toEqual(api.openTicket.mock.calls[0]);
});

it('retries the original reply after a refresh and assigns a fresh reference to a later send', async () => {
  const t = T({ messages: [], updatedAt: '2026-12-01T10:00:00Z' });
  api.getTicket.mockResolvedValueOnce(t).mockResolvedValue({ ...t, updatedAt: '2026-12-02T10:00:00Z' });
  api.replyTicket.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...t, replayed: true }).mockResolvedValue(t);
  render(<Support params={{ ticket: t.id }} />);
  const reply = await screen.findByLabelText('Reply');
  const type = () => fireEvent.change(reply, { target: { value: 'Please confirm Monday.' } });
  type();
  fireEvent.click(screen.getByText('Send reply'));
  await screen.findByText('Retry same reply');
  expect(reply).toBeDisabled();
  expect(screen.queryByText('It is solved')).toBeNull();
  fireEvent.click(screen.getByText('Refresh ticket'));
  await waitFor(() => expect(screen.getByText('Retry same reply')).toBeEnabled());
  fireEvent.click(screen.getByText('Retry same reply'));
  await screen.findByText(/Your reply was already saved/);
  expect(api.replyTicket.mock.calls[0][2]).toEqual({ submissionId: expect.any(String), reviewedAt: t.updatedAt });
  expect(api.replyTicket.mock.calls[1]).toEqual(api.replyTicket.mock.calls[0]);
  expect(reply).toHaveValue('');
  type();
  fireEvent.click(screen.getByText('Send reply'));
  await screen.findByText('Your reply was saved.');
  expect(api.replyTicket.mock.calls[2][2].submissionId).not.toBe(api.replyTicket.mock.calls[0][2].submissionId);
});

it.each([
  ['It works now', 'PASSED', ''],
  ['Still not working', 'FAILED', 'The month is wrong.'],
])('checks the original %s answer after a lost confirmation and a new request', async (button, result, note) => {
  const t = T({ messages: [], updatedAt: '2026-12-01T10:00:00Z', checkState: 'PENDING', status: 'WAITING' });
  const later = { ...t, updatedAt: '2026-12-02T10:00:00Z' };
  api.getTicket.mockResolvedValueOnce(t).mockResolvedValue(later);
  api.ticketCheck.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...later, replayed: true });
  render(<Support params={{ ticket: t.id }} />);
  const reply = await screen.findByLabelText('Reply');
  if (note) fireEvent.change(reply, { target: { value: note } });
  fireEvent.click(screen.getByRole('button', { name: button }));
  await screen.findByText('Retry same result');
  expect(screen.queryByLabelText('Reply')).toBeNull();
  if (note) expect(screen.getByText(note)).toBeVisible();
  fireEvent.click(screen.getByText('Refresh ticket'));
  await waitFor(() => expect(screen.getByText('Retry same result')).toBeEnabled());
  fireEvent.click(screen.getByText('Retry same result'));
  await screen.findByText(/earlier result was already saved/);
  expect(api.ticketCheck.mock.calls[0]).toEqual([t.id, { result, note: note || undefined, reviewedAt: t.updatedAt, submissionId: expect.any(String) }]);
  expect(api.ticketCheck.mock.calls[1]).toEqual(api.ticketCheck.mock.calls[0]);
  expect(api.replyTicket).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Reply')).toHaveValue('');
  expect(screen.getByText('Check the original task')).toBeVisible();
});

it('checks callback history before preparing an editable request and never sends automatically', async () => {
  api.listTickets.mockResolvedValue({ tickets: [T({ subject: 'Earlier callback' })] });
  render(<Support params={{ billingCallback: true }} />);
  expect(screen.getByRole('button', { name: 'Prepare callback request' })).toBeDisabled();
  await screen.findByText('Earlier callback');
  expect(screen.getByRole('searchbox')).toHaveValue('callback');
  fireEvent.click(screen.getByRole('button', { name: 'Prepare callback request' }));
  expect(screen.getByLabelText('Subject')).toHaveValue('Request a billing callback');
  expect(screen.getByLabelText('What happened').value).toContain('one call');
  expect(screen.getByLabelText('What happened').value).toContain('Leave regular follow-ups stopped');
  expect(screen.getByLabelText('What happened').value).toContain('Keep my plan and email choices unchanged');
  expect(api.openTicket).not.toHaveBeenCalled();
});

it('keeps a staff update with CLOR and asks for a fresh review if the ticket changed', async () => {
  const t = T({ status: 'OPEN', messages: [{ id: 'm', fromStaff: true, author: 'CLOR support', body: 'We will call.', at: new Date().toISOString() }] });
  api.getTicket.mockResolvedValue(t);
  api.ticketSolved.mockRejectedValueOnce({ status: 409 });
  render(<Support params={{ ticket: t.id }} />);
  expect(await screen.findByText(/CLOR has the next step/)).toBeVisible();
  fireEvent.click(screen.getByText('It is solved'));
  expect(screen.getByText(/still expect a call/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Mark solved' }));
  expect(await screen.findByText(/ticket changed/i)).toBeVisible();
  expect(api.ticketSolved).toHaveBeenCalledWith(t.id, t.updatedAt);
  expect(screen.getByRole('button', { name: 'It is solved' })).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh ticket'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'It is solved' })).toBeEnabled());
  expect(api.ticketSolved).toHaveBeenCalledTimes(1);
});

it('keeps a conflicting reply as a draft until the customer reviews the newer staff message', async () => {
  const ticket = T({ updatedAt: '2026-12-01T10:00:00.000Z', messages: [] });
  const fresh = { ...ticket, updatedAt: '2026-12-01T10:01:00.000Z', messages: [
    { id: 'm2', fromStaff: true, author: 'Support', body: 'Please wait until Friday.', at: '2026-12-01T10:01:00.000Z' },
  ] };
  api.getTicket.mockResolvedValueOnce(ticket).mockResolvedValue(fresh);
  api.replyTicket.mockRejectedValueOnce({ status: 409 }).mockResolvedValueOnce(fresh);
  render(<Support params={{ ticket: ticket.id }} />);
  const field = await screen.findByLabelText('Reply');
  fireEvent.change(field, { target: { value: 'Tuesday works.' } });
  fireEvent.click(screen.getByText('Send reply'));
  expect(await screen.findByText(/Refresh the ticket before/)).toBeVisible();
  expect(screen.getByText('Send reply')).toBeDisabled();
  expect(screen.getByText('It is solved')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh ticket'));
  expect(await screen.findByText('Please wait until Friday.')).toBeVisible();
  expect(field).toHaveValue('Tuesday works.');
  expect(screen.getByText('Send reply')).toBeDisabled();
  fireEvent.click(screen.getByText('I reviewed the conversation'));
  expect(api.replyTicket).toHaveBeenCalledTimes(1);
  fireEvent.change(field, { target: { value: 'Friday works.' } });
  fireEvent.click(screen.getByText('Send reply'));
  expect(await screen.findByText('Your reply was saved.')).toBeVisible();
  expect(api.replyTicket).toHaveBeenLastCalledWith(ticket.id, 'Friday works.', expect.objectContaining({ reviewedAt: fresh.updatedAt }));
});

it('hides a different ticket returned when opening a conversation', async () => {
  api.getTicket.mockResolvedValueOnce(T({ id: 'other', subject: 'Another account', messages: [] }));
  render(<Support params={{ ticket: 'wanted' }} />);
  expect(await screen.findByText(/This ticket is not yours to see/)).toBeVisible();
  expect(screen.queryByText('Another account')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Reply')).not.toBeInTheDocument();
});

it('checks previous renewal tickets before preparing an unsent price question', async () => {
  api.listTickets.mockResolvedValue({ tickets: [T({ subject: 'Earlier renewal' })] });
  render(<Support params={{ renewalPrice: true }} />);
  const prepare = screen.getByRole('button', { name: 'Prepare price question' });
  expect(prepare).toBeDisabled();
  await screen.findByText('Earlier renewal');
  expect(screen.getByRole('searchbox')).toHaveValue('renewal');
  fireEvent.click(prepare);
  expect(screen.getByLabelText('Subject')).toHaveValue('Confirm my renewal price');
  expect(screen.getByLabelText('What happened').value).toContain('contact choices unchanged');
  expect(api.openTicket).not.toHaveBeenCalled();
});
