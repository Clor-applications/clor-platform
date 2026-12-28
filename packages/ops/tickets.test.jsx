import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsAccount: vi.fn(), opsInvoices: vi.fn(), opsTickets: vi.fn(), opsTicket: vi.fn(), opsSupportDraft: vi.fn(), opsTicketReply: vi.fn(), opsReportTicket: vi.fn(), opsTicketChange: vi.fn(), opsSavedReplies: vi.fn() }));
const ask = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: (...a) => ask(...a) }));
vi.mock('./api', () => ({
  opsAccount: (...a) => api.opsAccount(...a),
  opsInvoices: (...a) => api.opsInvoices(...a),
  opsTickets: (...a) => api.opsTickets(...a),
  opsTicket: (...a) => api.opsTicket(...a),
  opsReportTicket: (...a) => api.opsReportTicket(...a),
  opsSupportDraft: (...a) => api.opsSupportDraft(...a),
  opsTicketReply: (...a) => api.opsTicketReply(...a),
  opsSavedReplies: (...a) => api.opsSavedReplies(...a),
  opsTicketChange: (...a) => api.opsTicketChange(...a),
}));

import { TicketPage, Tickets } from './Tickets';

const me = { role: 'SUPPORT', user: { id: 'op1' } };
const T = (o = {}) => ({
  id: 't1', code: 'T-1001', subject: 'Payslips show the wrong month', category: 'PROBLEM', app: 'payroll', priority: 'URGENT', status: 'OPEN', requestId: 'req_7Hk2mQ9xLp3vT8wZ',
  account: { id: 'a1', name: 'Rao Textiles' }, openedBy: { id: 'u1', name: 'Meera Pillai', email: 'meera@rao.in', phone: null }, assignedTo: null,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  messages: [{ id: 'm1', fromStaff: false, internal: false, author: 'Meera Pillai', body: 'Wrong month on every payslip.', at: new Date().toISOString() }],
  ...o,
});

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.opsSavedReplies.mockResolvedValue({ replies: [] });
  /* The customer panel's three calls; a test that cares sets its own. */
  api.opsAccount.mockRejectedValue(new Error('no'));
  api.opsInvoices.mockRejectedValue(new Error('no'));
  api.opsTickets.mockRejectedValue(new Error('no'));
});

const account = {
  account: { id: 'a1', name: 'Rao Textiles', suspendedAt: null, legacyUnrestrictedAt: null },
  members: [{ userId: 'u1', role: 'OWNER' }, { userId: 'u2', role: 'MEMBER' }, { userId: 'u3', role: 'MEMBER' }],
  companies: [{ id: 'o1', name: 'Rao Textiles' }],
  subscription: { status: 'trialing', trialEndsAt: '2099-11-20T00:00:00Z', apps: ['accounting', 'people'], deal: { planName: 'Growth' } },
};

describe('operator console: tickets', () => {
  it('retains the ticket page on return and starts a different filter on page one', async () => {
    const views = new Map();
    api.opsTickets.mockResolvedValue({ tickets: [T()], counts: { open: 51, waiting: 0, mine: 0 }, pageSize: 50, total: 51 });
    const list = <Tickets views={views} me={me} initialStatus="attention" />;
    const first = render(list);
    fireEvent.click(await screen.findByText('Next'));
    await screen.findByText('Page 2 of 2');
    first.unmount();
    render(list);
    await screen.findByText('Page 2 of 2');
    expect(api.opsTickets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, attention: '1' }));
    fireEvent.click(screen.getByRole('tab', { name: 'With customer' }));
    await screen.findByText('Page 1 of 2');
    expect(api.opsTickets).toHaveBeenLastCalledWith({ page: 0, status: 'WAITING', q: undefined });
  });

  it('lists active tickets with customer, status and priority, and opens one', async () => {
    api.opsTickets.mockResolvedValue({ tickets: [T()], counts: { open: 1, waiting: 0, mine: 0 } });
    const open = vi.fn();
    render(<Tickets me={me} openTicket={open} />);
    const row = (await screen.findByText('Rao Textiles')).closest('tr');
    expect(within(row).getByText('Needs an answer')).toBeInTheDocument();
    expect(within(row).getByText('Urgent')).toBeInTheDocument();
    expect(within(row).getByText('Nobody yet')).toBeInTheDocument();
    expect(screen.getByText('1 with CLOR')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { description: 'T-1001' }));
    expect(open).toHaveBeenCalledWith('t1');
    fireEvent.click(screen.getByRole('tab', { name: 'Active' }));
    expect(screen.getByText('Rao Textiles')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Mine/ }));
    await waitFor(() => expect(api.opsTickets).toHaveBeenLastCalledWith({ status: 'active', mine: '1', page: 0, q: undefined }));
  });

  it('replies, adds an internal note, takes the ticket and looks up the error code', async () => {
    api.opsTicket.mockResolvedValue(T());
    api.opsTicketReply.mockResolvedValue({ ticket: T({ status: 'WAITING' }), told: true });
    api.opsTicketChange.mockResolvedValue(T({ assignedTo: { id: 'op1', name: 'Kiran' } }));
    const lookUp = vi.fn();
    render(<TicketPage id="t1" me={me} back={() => {}} openCustomer={() => {}} lookUp={lookUp} />);
    fireEvent.change(await screen.findByLabelText('Reply to Meera Pillai'), { target: { value: 'Fixed.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send and mark solved' }));
    await waitFor(() => expect(api.opsTicketReply).toHaveBeenCalledWith('t1', { submissionId: expect.any(String), body: 'Fixed.', internal: false, solve: true, reviewedAt: expect.any(String) }));
    expect(await screen.findByText('Reply saved. The email service accepted the message.')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Internal note: the customer/));
    fireEvent.change(screen.getByLabelText('Internal note (CLOR only)'), { target: { value: 'Template bug.' } });
    expect(screen.queryByRole('button', { name: 'Send and mark solved' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(api.opsTicketReply).toHaveBeenLastCalledWith('t1', { submissionId: expect.any(String), body: 'Template bug.', internal: true, solve: false, reviewedAt: expect.any(String) }));

    fireEvent.click(screen.getByRole('button', { name: 'Take it' }));
    await waitFor(() => expect(api.opsTicketChange).toHaveBeenCalledWith('t1', { assignedOperatorId: 'op1', reviewedAt: expect.any(String) }));
    fireEvent.click(screen.getByRole('button', { name: 'Look up this request ID' }));
    expect(lookUp).toHaveBeenCalledWith('req_7Hk2mQ9xLp3vT8wZ');
  });

  it('asks before closing a ticket, and keeps it open when told no', async () => {
    api.opsTicket.mockResolvedValue(T());
    api.opsTicketChange.mockResolvedValue(T({ status: 'CLOSED' }));
    render(<TicketPage id="t1" me={me} back={() => {}} openCustomer={() => {}} lookUp={() => {}} />);
    const status = await screen.findByLabelText('Status');
    ask.mockResolvedValueOnce(false);
    fireEvent.change(status, { target: { value: 'CLOSED' } });
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Close T-1001?', confirmLabel: 'Close ticket' })));
    expect(api.opsTicketChange).not.toHaveBeenCalled();
    fireEvent.change(status, { target: { value: 'CLOSED' } });
    await waitFor(() => expect(api.opsTicketChange).toHaveBeenCalledWith('t1', { status: 'CLOSED', reviewedAt: expect.any(String) }));
    /* Other statuses change straight away. */
    ask.mockClear();
    api.opsTicketChange.mockResolvedValue(T({ status: 'WAITING' }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'WAITING' } });
    await waitFor(() => expect(api.opsTicketChange).toHaveBeenLastCalledWith('t1', { status: 'WAITING', reviewedAt: expect.any(String) }));
    expect(ask).not.toHaveBeenCalled();
  });

  it('keeps the newest search when an older answer comes late, and offers Try again on a failure', async () => {
    let slow;
    api.opsTickets
      .mockReturnValueOnce(new Promise((r) => { slow = r; }))
      .mockResolvedValueOnce({ counts: { open: 1, waiting: 0, mine: 0 }, tickets: [T({ subject: 'Newest answer' })] })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ counts: { open: 0, waiting: 0, mine: 0 }, tickets: [] });
    render(<Tickets openTicket={() => {}} me={me} />);
    await waitFor(() => expect(api.opsTickets).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('Find a ticket'), { target: { value: 'pay' } });
    expect(await screen.findByText('Newest answer')).toBeInTheDocument();
    slow({ counts: { open: 1, waiting: 0, mine: 0 }, tickets: [T({ subject: 'Old answer' })] });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Old answer')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Solved' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No tickets match your search.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByText('No solved tickets yet.')).toBeInTheDocument();
  });

  it('warns Support about a Finance hold outside the first page without treating it as unpaid', async () => {
    api.opsTicket.mockResolvedValue(T());
    api.opsAccount.mockResolvedValue(account);
    api.opsInvoices.mockResolvedValue({ invoices: [], balance: { count: 0, amount: 0, overdue: 0, underReview: 1, paymentStarted: 0 } });
    api.opsTickets.mockResolvedValue({ tickets: [], counts: {} });
    render(<TicketPage id="t1" me={me} back={() => {}} openCustomer={vi.fn()} openTicket={vi.fn()} lookUp={vi.fn()} />);
    expect(await screen.findByText(/Do not request payment/)).toBeVisible();
    expect(screen.queryByText('Unpaid')).toBeNull();
  });

  it('shows who is asking: plan, apps, unpaid invoices and the account’s other open tickets', async () => {
    api.opsTicket.mockResolvedValue(T());
    api.opsAccount.mockResolvedValue(account);
    api.opsInvoices.mockResolvedValue({ invoices: [{ id: 'i1', status: 'ISSUED', overdue: true, total: 118000 }, { id: 'i2', status: 'ISSUED', overdue: false, total: 236000 }] });
    api.opsTickets.mockResolvedValue({ tickets: [T(), ...[2, 3, 4, 5, 6, 7].map((n) => T({ id: `t${n}`, code: `T-100${n}`, subject: `Other ${n}`, status: n === 2 ? 'WAITING' : 'OPEN' }))], counts: {} });
    const openCustomer = vi.fn();
    const openTicket = vi.fn();
    render(<TicketPage id="t1" me={me} back={() => {}} openCustomer={openCustomer} openTicket={openTicket} lookUp={() => {}} />);
    const panel = (await screen.findByRole('heading', { name: 'Customer' })).closest('section');
    expect(await within(panel).findByText('Growth')).toBeInTheDocument();
    expect(api.opsAccount).toHaveBeenCalledWith('a1');
    expect(api.opsInvoices).toHaveBeenCalledWith({ accountId: 'a1', status: 'ISSUED' });
    expect(api.opsTickets).toHaveBeenCalledWith({ accountId: 'a1', status: 'active' });
    expect(within(panel).getByText('Trial', { selector: '.ws-pill' })).toBeInTheDocument();
    expect(within(panel).getByText('trial ends 20 Nov 2099')).toBeInTheDocument();
    expect(within(panel).getByText('Books, People (with Attendance)')).toBeInTheDocument();
    expect(within(panel).getByText('Users').nextSibling).toHaveTextContent('3');
    expect(within(panel).getByText('Companies').nextSibling).toHaveTextContent('1');
    expect(await within(panel).findByText('₹3,540')).toBeInTheDocument();
    expect(within(panel).getByText('2 invoices, 1 overdue')).toBeInTheDocument();
    const others = await within(panel).findByRole('list', { name: 'Other open tickets' });
    /* Not this ticket, and no more than five. */
    expect(within(others).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['T-1002 Other 2Waiting on customer', 'T-1003 Other 3Needs an answer', 'T-1004 Other 4Needs an answer', 'T-1005 Other 5Needs an answer', 'T-1006 Other 6Needs an answer']);
    fireEvent.click(within(others).getByRole('button', { name: 'T-1003 Other 3' }));
    expect(openTicket).toHaveBeenCalledWith('t3');
    fireEvent.click(within(panel).getByRole('button', { name: 'Open account' }));
    expect(openCustomer).toHaveBeenCalledWith('a1');
    /* Fetched once: a reply does not ask again. */
    api.opsTicketReply.mockResolvedValue({ ticket: T({ status: 'WAITING' }), told: true });
    fireEvent.change(screen.getByLabelText('Reply to Meera Pillai'), { target: { value: 'Fixed.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('Reply saved. The email service accepted the message.')).toBeInTheDocument();
    expect(api.opsAccount).toHaveBeenCalledTimes(1);
  });

  it('still shows the conversation and the reply box when the account cannot be read', async () => {
    api.opsTicket.mockResolvedValue(T());
    render(<TicketPage id="t1" me={me} back={() => {}} openCustomer={() => {}} lookUp={() => {}} />);
    expect(await screen.findByText('Wrong month on every payslip.')).toBeInTheDocument();
    await waitFor(() => expect(api.opsAccount).toHaveBeenCalledWith('a1'));
    expect(screen.getByLabelText('Reply to Meera Pillai')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    const panel = screen.getByRole('heading', { name: 'Customer' }).closest('section');
    expect(within(panel).getByText('Rao Textiles')).toBeInTheDocument();
    expect(within(panel).queryByText('Apps on')).toBeNull();
    expect(within(panel).queryByText('Unpaid')).toBeNull();
    expect(within(panel).queryByText('Other open tickets')).toBeNull();
  });

  it('read-only staff read but cannot answer', async () => {
    api.opsTicket.mockResolvedValue(T());
    render(<TicketPage id="t1" me={{ role: 'READ_ONLY', user: { id: 'x' } }} back={() => {}} openCustomer={() => {}} lookUp={() => {}} />);
    expect(await screen.findByText('Only Support staff answer tickets.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take it' })).toBeNull();
  });
});

it('keeps internal text out of the client check and requires review before sending', async () => {
  const t = T({ checkState: 'FAILED' });
  api.opsTicket.mockResolvedValue(t);
  api.opsTicketReply.mockResolvedValue({ ticket: { ...t, status: 'WAITING', checkState: 'PENDING' }, told: true });
  render(<TicketPage id="t1" me={me} />);
  const toggle = await screen.findByLabelText(/Internal note: the customer/);
  fireEvent.click(toggle);
  fireEvent.change(screen.getByLabelText('Internal note (CLOR only)'), { target: { value: 'Private history' } });
  fireEvent.click(toggle);
  const reply = screen.getByLabelText('Reply to Meera Pillai');
  expect(reply).toHaveValue('');
  expect(screen.queryByRole('option', { name: 'Closed' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send and mark solved' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Prepare handover' })).toBeNull();
  fireEvent.change(reply, { target: { value: 'Check the month on the latest payslip.' } });
  ask.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByText('Ask client to check'));
  await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: 'Send for checking' })));
  expect(api.opsTicketReply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Ask client to check'));
  await screen.findByText(/Waiting for the customer to check/);
  expect(api.opsTicketReply).toHaveBeenCalledWith('t1', { submissionId: expect.any(String), body: 'Check the month on the latest payslip.', reviewedAt: t.updatedAt, requestCheck: true, internal: false, solve: false });
  fireEvent.click(toggle);
  expect(screen.getByLabelText('Internal note (CLOR only)')).toHaveValue('Private history');
});

it('requests a handover with only the selected symptom and version', async () => {
  const t = T({ engineeringConsentAt: new Date().toISOString() });
  api.opsTicket.mockResolvedValue(t);
  api.opsReportTicket.mockResolvedValue({ handover: 'sample', expiresAt: new Date(Date.now() + 60000).toISOString(), handoverAt: new Date().toISOString() });
  render(<TicketPage id="t1" me={me} />);
  fireEvent.change(await screen.findByLabelText('Problem type'), { target: { value: 'RESULT' } });
  fireEvent.click(screen.getByText('Prepare handover'));
  await screen.findByText('Copy handover code');
  expect(api.opsReportTicket).toHaveBeenCalledWith('t1', { symptom: 'RESULT', reviewedAt: t.updatedAt });
  expect(api.opsTicketReply).not.toHaveBeenCalled();
});

it('keeps the reference when checking all statuses for an older ticket', async () => {
  const counts = { open: 0, waiting: 0, mine: 0 };
  api.opsTickets.mockImplementation(async ({ status }) => status === 'all'
    ? { tickets: [T({ status: 'CLOSED' })], counts, total: 1 } : { tickets: [], counts, total: 0 });
  render(<Tickets me={me} openTicket={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Find a ticket'), { target: { value: 'T-1001' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Search all statuses' }));
  expect(await screen.findByText('1 matching ticket')).toBeVisible();
  expect(api.opsTickets).toHaveBeenLastCalledWith({ status: 'all', q: 'T-1001', page: 0 });
  expect(screen.getByText('T-1001')).toBeVisible();
});

it.each([
  ['Add note', 'Retry private note', { internal: true, solve: false }],
  ['Send reply', 'Retry same reply', { internal: false, solve: false }],
  ['Ask client to check', 'Retry request to check', { internal: false, solve: false, requestCheck: true }],
  ['Send and mark solved', 'Retry reply and mark solved', { internal: false, solve: true }],
])('preserves the reviewed action after a lost confirmation for %s', async (action, retry, flags) => {
  const ticket = T();
  api.opsTicket.mockResolvedValue(ticket);
  api.opsTicketReply.mockRejectedValueOnce({ status: 503 }).mockResolvedValue({ ticket, replayed: true, told: null });
  render(<TicketPage id="t1" me={me} />);
  const toggle = await screen.findByLabelText(/Internal note: the customer/);
  if (flags.internal) fireEvent.click(toggle);
  const text = screen.getByLabelText(flags.internal ? 'Internal note (CLOR only)' : 'Reply to Meera Pillai');
  fireEvent.change(text, { target: { value: 'Please check the hours.' } });
  fireEvent.click(screen.getByText(action));
  const button = await screen.findByText(retry);
  expect(toggle).toBeDisabled();
  expect(text).toBeDisabled();
  expect(screen.queryByText('Send reply')).toBeNull();
  expect(api.opsTicketReply.mock.calls[0][1]).toMatchObject({ ...flags, submissionId: expect.any(String), reviewedAt: ticket.updatedAt });
  fireEvent.click(button);
  await screen.findByText(flags.internal ? /private note was already saved/ : /No second email was requested/);
  expect(api.opsTicketReply.mock.calls[1]).toEqual(api.opsTicketReply.mock.calls[0]);
  expect(text).toHaveValue('');
  expect(toggle).toBeEnabled();
});

it('guides Support through accountant access without starting a reply or changing the ticket', async () => {
  api.opsTicket.mockResolvedValue(T({ subject: 'Our auditor cannot open Books' }));
  render(<TicketPage id="t1" me={me} back={() => {}} lookUp={() => {}} />);
  fireEvent.click(await screen.findByText('Guide the client'));
  expect(screen.getByText(/Paused also needs Resume/)).toBeVisible();
  expect(screen.getByText(/Leave changes to the client/)).toBeVisible();
  expect(api.opsTicketReply).not.toHaveBeenCalled();
  expect(api.opsTicketChange).not.toHaveBeenCalled();
});

it('helps a support agent check a role without acting for the client', async () => {
  api.opsTicket.mockResolvedValue(T({ subject: 'Company role did not save' }));
  render(<TicketPage id="t1" me={me} back={() => {}} lookUp={() => {}} />);
  fireEvent.click(await screen.findByText('Check a saved role'));
  expect(screen.getByText(/Avoid repeating the change/)).toBeVisible();
  expect(screen.getByText(/profile or branch role/)).toBeVisible();
  expect(api.opsTicketChange).not.toHaveBeenCalled();
  expect(api.opsTicketReply).not.toHaveBeenCalled();
});

it('finds failed checks and unanswered questions without losing the ticket reference', async () => {
  api.opsTickets.mockImplementation(async ({ status }) => ({
    tickets: [T({ checkState: status === 'failed-checks' ? 'FAILED' : 'PENDING' })], counts: { open: 11, waiting: 4 }, total: 1,
  }));
  render(<Tickets me={me} openTicket={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Failed checks' }));
  await screen.findByText('Client check failed');
  expect(screen.getByText('1 matching ticket')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Find a ticket'), { target: { value: 'T-1001' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Checks requested' }));
  expect(await screen.findByText('Reply needed during check')).toBeVisible();
  expect(api.opsTickets).toHaveBeenLastCalledWith({ status: 'pending-checks', q: 'T-1001', page: 0 });
});

const reviewed = T({ updatedAt: '2026-12-01T10:00:00.000Z' });
const newer = T({ updatedAt: '2026-12-01T10:01:00.000Z', messages: [
  ...reviewed.messages, { id: 'm2', author: 'Meera Pillai', body: 'Please wait until Friday.', at: '2026-12-01T10:01:00.000Z' },
] });

it('binds priority to the ticket read by the operator and blocks changes until a successful refresh', async () => {
  api.opsTicket.mockResolvedValueOnce(reviewed).mockRejectedValueOnce(Error('Offline')).mockResolvedValue(newer);
  api.opsTicketChange.mockRejectedValueOnce({ status: 409 });
  render(<TicketPage id="t1" me={me} />);
  const field = await screen.findByLabelText('Reply to Meera Pillai');
  fireEvent.change(field, { target: { value: 'Tuesday is booked.' } });
  fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'NORMAL' } });
  expect(await screen.findByText(/Refresh the ticket before making changes/)).toBeVisible();
  expect(api.opsTicketChange).toHaveBeenCalledWith('t1', { priority: 'NORMAL', reviewedAt: reviewed.updatedAt });
  expect(screen.getByText('Take it')).toBeDisabled();
  expect(screen.getByLabelText('Status')).toBeDisabled();
  expect(screen.getByText('Send reply')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh ticket'));
  expect(await screen.findByText(/could not refresh this ticket/)).toBeVisible();
  expect(screen.getByLabelText('Priority')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh ticket'));
  expect(await screen.findByText('Please wait until Friday.')).toBeVisible();
  expect(field).toHaveValue('Tuesday is booked.');
  expect(screen.getByText('Send reply')).toBeDisabled();
  api.opsSavedReplies.mockResolvedValueOnce({ replies: [{ id: 'r1', title: 'Booking confirmed' }] });
  fireEvent.click(screen.getByText('I reviewed the conversation'));
  expect(await screen.findByLabelText('Start from a saved reply')).toBeEnabled();
  expect(screen.getByText('Send reply')).toBeEnabled();
  expect(api.opsTicketReply).not.toHaveBeenCalled();
  expect(api.opsTicketChange).toHaveBeenCalledTimes(1);
});

it.each([401,403,404])('removes the customer, drafts and conversation after access loss (%i)', async status => {
  api.opsTicket.mockResolvedValueOnce(reviewed).mockRejectedValueOnce({ status }).mockResolvedValue(newer);
  api.opsAccount.mockResolvedValue(account);
  render(<TicketPage id="t1" me={me} />);
  fireEvent.change(await screen.findByLabelText('Reply to Meera Pillai'), { target: { value: 'A private draft' } });
  fireEvent.click(screen.getByText('Refresh ticket'));
  expect(await screen.findByText(/Access to this ticket could not be confirmed/)).toBeVisible();
  expect(screen.queryByText('Rao Textiles')).toBeNull();
  expect(screen.queryByText('Wrong month on every payslip.')).toBeNull();
  expect(screen.queryByDisplayValue('A private draft')).toBeNull();
  fireEvent.click(screen.getByText('Try again'));
  expect(await screen.findByLabelText('Reply to Meera Pillai')).toHaveValue('');
});

it.each([null, { id: 'unrelated' }, { account: { id: 'other' } }])('discards a mismatched ticket response %o', async change => {
  api.opsTicket.mockResolvedValueOnce(reviewed).mockResolvedValueOnce(change && { ...newer, ...change });
  render(<TicketPage id="t1" me={me} />);
  fireEvent.click(await screen.findByText('Refresh ticket'));
  expect(await screen.findByText(/Access to this ticket could not be confirmed/)).toBeVisible();
  expect(screen.queryByText('Please wait until Friday.')).toBeNull();
  expect(screen.queryByText('Wrong month on every payslip.')).toBeNull();
});

it('keeps a lost reply separate from priority, assignment and status changes', async () => {
  api.opsTicket.mockResolvedValue(reviewed);
  api.opsTicketReply.mockRejectedValueOnce({ status: 502 }).mockResolvedValueOnce({ ticket: newer, replayed: true });
  render(<TicketPage id="t1" me={me} />);
  fireEvent.change(await screen.findByLabelText('Reply to Meera Pillai'), { target: { value: 'I will check.' } });
  fireEvent.click(screen.getByText('Send reply'));
  const retry = await screen.findByText('Retry same reply');
  expect(screen.getByLabelText('Priority')).toBeDisabled();
  expect(screen.getByLabelText('Status')).toBeDisabled();
  expect(screen.getByText('Take it')).toBeDisabled();
  fireEvent.click(retry);
  expect(await screen.findByText(/No second email/)).toBeVisible();
  expect(screen.getByLabelText('Status')).toBeEnabled();
  expect(api.opsTicketReply.mock.calls[1]).toEqual(api.opsTicketReply.mock.calls[0]);
});

it('withdraws the displayed handover on expiry and after a newer ticket or failed refresh', async () => {
  const now = Date.now();
  const t = T({ engineeringConsentAt: new Date(now).toISOString() });
  const issued = { handover: 'sample-only', handoverAt: new Date(now + 50).toISOString(), expiresAt: new Date(now + 10000).toISOString() };
  api.opsTicket.mockResolvedValueOnce(t);
  api.opsReportTicket.mockResolvedValue(issued);
  render(<TicketPage id="t1" me={me} />);
  fireEvent.change(await screen.findByLabelText('Problem type'), { target: { value: 'RESULT' } });
  vi.useFakeTimers();
  try {
    const send = async () => act(async () => fireEvent.click(screen.getByRole('button', { name: /Prepare (fresh code|handover)/ })));
    await send();
    expect(screen.getByText('Copy handover code')).toBeVisible();
    screen.getByText('Copy handover code').focus();
    act(() => vi.advanceTimersByTime(10001));
    expect(screen.getByText('Prepare handover')).toHaveFocus();
    expect(screen.queryByText('Copy handover code')).toBeNull();
    expect(screen.queryByLabelText('Handover code')).toBeNull();
    expect(screen.getByText(/code expired/i)).toBeVisible();
    api.opsReportTicket.mockResolvedValue({ ...issued, expiresAt: new Date(Date.now() + 60000).toISOString() });
    await send();
    api.opsTicket.mockRejectedValueOnce(new Error('connection lost'));
    const refresh = async () => act(async () => fireEvent.click(screen.getByText('Refresh ticket')));
    await refresh();
    expect(screen.queryByLabelText('Handover code')).toBeNull();
    api.opsTicket.mockResolvedValueOnce({ ...t, handoverAt: issued.handoverAt, updatedAt: new Date(now + 1000).toISOString() });
    await refresh();
    expect(screen.queryByText('Copy handover code')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('requires a confirmed lifetime before allowing a code to be copied', async () => {
  api.opsTicket.mockResolvedValue(T({ engineeringConsentAt: new Date().toISOString() }));
  api.opsReportTicket.mockResolvedValue({ handover: 'example', handoverAt: new Date().toISOString() });
  render(<TicketPage id="t1" me={me} />);
  fireEvent.change(await screen.findByLabelText('Problem type'), { target: { value: 'LOAD' } });
  fireEvent.click(screen.getByText('Prepare handover'));
  expect(await screen.findByText(/could not confirm the change/)).toBeVisible();
  expect(screen.queryByLabelText('Handover code')).toBeNull();
  expect(screen.getByText('Prepare handover')).toBeDisabled();
});

it('previews a suggestion and fills the public editor only after review, without sending', async () => {
  const ticket = T({ canDraft: true });
  api.opsTicket.mockResolvedValue(ticket);
  const text = 'Which date did you choose?';
  api.opsSupportDraft.mockResolvedValueOnce({ runId: 'r1', expiresAt: new Date(Date.now() + 60000).toISOString(), text, topic: 'general' })
    .mockResolvedValueOnce({ decision: 'USED', text });
  render(<TicketPage id="t1" me={me} back={vi.fn()} openCustomer={vi.fn()} lookUp={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Suggest reply' }));
  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.getByLabelText('Reply to Meera Pillai')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Use in reply' }));
  await waitFor(() => expect(screen.getByLabelText('Reply to Meera Pillai')).toHaveValue(text));
  expect(screen.getByLabelText('Reply to Meera Pillai')).toHaveFocus();
  expect(api.opsSupportDraft).toHaveBeenLastCalledWith('t1', { reviewedAt: ticket.updatedAt, decision: 'USED', preview: text }, 'r1');
  expect(api.opsTicketReply).not.toHaveBeenCalled();
});

it('keeps typed text when a pending review returns late', async () => {
  api.opsTicket.mockResolvedValue(T({ canDraft: true }));
  let finish;
  api.opsSupportDraft.mockResolvedValueOnce({ runId: 'r1', expiresAt: new Date(Date.now() + 60000).toISOString(), text: 'Template', topic: 'general' })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<TicketPage id="t1" me={me} back={vi.fn()} openCustomer={vi.fn()} lookUp={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Suggest reply' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use in reply' }));
  const input = screen.getByLabelText('Reply to Meera Pillai');
  fireEvent.change(input, { target: { value: 'My own reply' } });
  finish({ decision: 'USED', text: 'Template' });
  await Promise.resolve();
  expect(input).toHaveValue('My own reply');
  expect(api.opsTicketReply).not.toHaveBeenCalled();
});

it.each([['SUPPORT', true], ['READ_ONLY', false], ['SALES', false]])('limits shared attendance details for %s', async (role, show) => {
  api.opsTicket.mockResolvedValue(T({ app: 'attendance', subject: 'Missing punch', readerReport: {
    company: 'Asha Paper', branch: 'Chennai', name: 'Warehouse gate', note: 'Access refused' } }));
  render(<TicketPage id="t1" me={{ ...me, role }} back={() => {}} />);
  await screen.findByText('Missing punch');
  expect(!!screen.queryByText(/Reporting branch · Chennai/)).toBe(show);
  expect(screen.queryByText('Send and mark solved')).toBeNull();
  if (show) {
    expect(screen.getByRole('button', { name: 'Ask client to check' })).toBeVisible();
    expect(screen.queryByRole('option', { name: 'Closed' })).toBeNull();
  }
});
