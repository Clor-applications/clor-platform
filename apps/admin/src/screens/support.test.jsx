import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getTicketScreenshot: vi.fn(), listTickets: vi.fn(), ticketCheck: vi.fn(), ticketSharing: vi.fn(), getTicket: vi.fn(), openTicket: vi.fn(), replyTicket: vi.fn(), ticketSolved: vi.fn() }));
vi.mock('@platform/admin/account', () => ({
  getTicketScreenshot: (...a) => api.getTicketScreenshot(...a),
  listTickets: (...a) => api.listTickets(...a),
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
    await waitFor(() => expect(api.ticketSolved).toHaveBeenCalledWith('t1'));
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
  expect(api.ticketCheck).toHaveBeenCalledWith('t1', { result: 'FAILED', reviewedAt: t.updatedAt, note: 'The month is still wrong.' });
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
