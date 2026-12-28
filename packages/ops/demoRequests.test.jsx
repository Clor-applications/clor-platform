import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ export: vi.fn(), call: vi.fn(), views: vi.fn(), saveViews: vi.fn(), find: vi.fn(), add: vi.fn(), list: vi.fn(), one: vi.fn(), set: vi.fn(), create: vi.fn(), resend: vi.fn(), end: vi.fn(), team: vi.fn() }));
vi.mock('./api', () => ({
  opsExportDemos: api.export,
  opsDemoViews: api.views,
  opsRecordDemoCallback: api.call,
  opsSaveDemoViews: api.saveViews,
  opsFindLeads: api.find,
  opsAddLead: api.add,
  opsDemoRequests: (p) => api.list(p),
  opsDemoRequest: (id) => api.one(id),
  opsSetDemoStatus: (id, b) => api.set(id, b),
  opsCreateDemoAccount: (id, b) => api.create(id, b),
  opsResendExplore: (id) => api.resend(id),
  opsEndExplore: (id) => api.end(id),
  opsDemoTeam: () => api.team(),
}));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn(() => Promise.resolve(true)) }));

import { DemoRequestDetail, DemoRequests } from './DemoRequests';
import { pickOption } from '@ui/components/ui/pickOption';

const asha = {
  id: 'd1', name: 'Asha Rao', company: 'Rao Textiles', email: 'asha@rao.in', phone: '+919845012345', city: 'Mysuru',
  companySize: '11-20', users: 3, apps: ['people', 'accounting'], message: 'We pay 18 people by hand.', status: 'NEW', note: null, accountId: null, createdAt: '2026-11-09T05:00:00Z',
};

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.team.mockResolvedValue({ team: [{ userId: 'u-ravi', name: 'Ravi Sales', role: 'SALES' }] });
});

describe('Demo requests in the operator console', () => {
  it('lists requests with date, name, company, apps, size and users, and filters by status', async () => {
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: { NEW: 1 }, requests: [asha] });
    const open = vi.fn();
    render(<DemoRequests openRequest={open} />);
    expect(await screen.findByText('Rao Textiles')).toBeInTheDocument();
    expect(screen.getByText('Books, People')).toBeInTheDocument();
    expect(screen.getByText('11–20')).toBeInTheDocument();
    expect(screen.getByText('1 new')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'CONTACTED' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ status: 'CONTACTED', page: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'Asha Rao' }));
    expect(open).toHaveBeenCalledWith('d1');
  });

  it('offers staff an account check for a matching trial and keeps the enquiry separate', async () => {
    api.one.mockResolvedValue({ request: asha, trialAccount: { id: 'trial1', name: 'Rao Retail' }, history: [] });
    const openAccount = vi.fn();
    render(<DemoRequestDetail id="d1" role="SALES" openAccount={openAccount} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review existing account' }));
    expect(openAccount).toHaveBeenCalledWith('trial1');
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
    expect(api.set).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('only offers trial creation once a closed enquiry has been reopened and saved', async () => {
    const closed = { ...asha, status: 'NOT_A_FIT' };
    api.one.mockResolvedValueOnce({ request: closed, history: [] })
      .mockResolvedValue({ request: { ...asha, status: 'CONTACTED' }, history: [] });
    api.set.mockResolvedValue({});
    render(<DemoRequestDetail id="d1" role="SALES" quote={vi.fn()} />);
    const status = await screen.findByRole('combobox', { name: 'Status' });
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview price' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send a link' })).toBeNull();
    fireEvent.change(status, { target: { value: 'CONTACTED' } });
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save status and note' }));
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Preview price' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send a link' })).toBeEnabled();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('reloads a request closed by another operator and keeps End access available', async () => {
    const updatedAt = '2026-12-20T08:12:00.000Z';
    const explore = { state: 'active', sendCount: 1, sentAt: updatedAt, expiresAt: '2027-01-03T08:12:00.000Z' };
    api.one.mockResolvedValueOnce({ request: { ...asha, updatedAt }, history: [] })
      .mockResolvedValue({ request: { ...asha, status: 'NOT_A_FIT' }, explore, history: [] });
    api.create.mockRejectedValue({ status: 409, data: { code: 'REQUEST_CLOSED' } });
    render(<DemoRequestDetail id="d1" role="SALES" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create account' }));
    await pickOption(await screen.findByLabelText('State of the head office'), 'Karnataka');
    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' }).at(-1));
    expect(await screen.findByText(/save to reopen it/)).toBeVisible();
    expect(api.create).toHaveBeenCalledWith('d1', expect.objectContaining({ reviewedAt: updatedAt }));
    expect(api.create).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resend' })).toBeNull();
    expect(screen.getByRole('button', { name: 'End access' })).toBeEnabled();
  });

  it('saves a status with a note, and creates the account with the state chosen', async () => {
    api.one.mockResolvedValue({ request: asha, account: null, history: [] });
    api.set.mockResolvedValue({});
    api.create.mockResolvedValue({ created: true, account: { id: 'a1' }, owner: { email: 'asha@rao.in' } });
    render(<DemoRequestDetail id="d1" role="SUPER_ADMIN" back={() => {}} openAccount={() => {}} />);
    expect(await screen.findByText('We pay 18 people by hand.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'CONTACTED' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Demo Thursday' } });
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save status and note' }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('d1', { status: 'CONTACTED', note: 'Demo Thursday' }));

    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' })[0]);
    await pickOption(await screen.findByLabelText('State of the head office'), 'Karnataka');
    const buttons = screen.getAllByRole('button', { name: 'Create account' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.create).toHaveBeenCalledWith('d1', { state: 'Karnataka', apps: ['accounting', 'people'], trialDays: 30 }));
  });

  it('updates suggested trial days as products change and preserves an explicit staff override', async () => {
    api.one.mockResolvedValue({ request: asha, daysBySelection: { 'accounting,people': 14, people: 21 }, history: [] });
    render(<DemoRequestDetail id="d1" role="SALES" />);
    fireEvent.click(await screen.findByText('Create account'));
    const days = screen.getByLabelText(/Trial length/);
    expect(days).toHaveValue('14');
    expect(screen.getByRole('checkbox', { name: /Attendance/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Books/ }));
    expect(days).toHaveValue('21');
    fireEvent.change(days, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Books/ }));
    expect(days).toHaveValue('10');
  });

  it('lets Sales open a demo and rejects an invalid trial length without truncating it', async () => {
    api.one.mockResolvedValue({ request: asha, account: null, history: [] });
    const quote = vi.fn();
    render(<DemoRequestDetail id="d1" role="SALES" quote={quote} />);
    fireEvent.click(await screen.findByText('Preview price'));
    expect(quote).toHaveBeenCalledWith({ request: 'd1' });
    fireEvent.click(screen.getByText('Create account'));
    await pickOption(await screen.findByLabelText('State of the head office'), 'Karnataka');
    const days = screen.getByLabelText(/Trial length/);
    fireEvent.change(days, { target: { value: '100' } });
    expect(days).toHaveValue('100');
    expect(screen.getAllByRole('button', { name: 'Create account' }).at(-1)).toBeDisabled();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('restores lead filters and returns to the first page after a filter change', async () => {
    api.list.mockResolvedValue({ total: 26, pageSize: 25, requests: [asha] });
    const onFilters = vi.fn();
    render(<DemoRequests initial={{ page: '1', view: 'mine', source: 'Website' }} onFilters={onFilters} />);
    await screen.findByText('Rao Textiles');
    expect(api.list).toHaveBeenCalledWith({ page: 1, view: 'mine', source: 'Website', status: 'all' });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'NEW' } });
    expect(onFilters).toHaveBeenCalledWith({ page: 0, view: 'mine', source: 'Website', status: 'NEW' });
  });

  it('shows a made account instead of Create account, and support cannot create one', async () => {
    api.one.mockResolvedValue({ request: { ...asha, status: 'ACCOUNT_CREATED', accountId: 'a1' }, account: { id: 'a1', name: 'Rao Textiles', code: '4831920657' }, history: [] });
    const openAccount = vi.fn();
    const { unmount } = render(<DemoRequestDetail id="d1" role="BILLING" back={() => {}} openAccount={openAccount} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open the account' }));
    expect(openAccount).toHaveBeenCalledWith('a1');
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    unmount();
    api.one.mockResolvedValue({ request: asha, account: null, history: [] });
    render(<DemoRequestDetail id="d1" role="SUPPORT" back={() => {}} openAccount={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Save status and note' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
  });

  it('shows the Explore link (sent, last used, times used, until) with Resend and End access', async () => {
    const pass = { id: 'p1', email: 'asha@rao.in', app: 'people', state: 'active', sentAt: '2026-11-09T05:00:00Z', sendCount: 1, lastUsedAt: '2026-11-09T06:00:00Z', useCount: 3, expiresAt: '2026-11-23T05:00:00Z', revokedAt: null };
    api.one.mockResolvedValue({ request: asha, account: null, explore: pass, history: [] });
    api.end.mockResolvedValue({ explore: { ...pass, state: 'ended' }, sessionsEnded: 1 });
    api.resend.mockResolvedValue({ explore: pass });
    render(<DemoRequestDetail id="d1" role="SUPPORT" back={() => {}} openAccount={() => {}} />);
    expect(await screen.findByText('Explore link')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Times used').nextElementSibling.textContent).toBe('3');
    expect(screen.getByText('23 Nov 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'End access' }));
    await waitFor(() => expect(api.end).toHaveBeenCalledWith('d1'));
    fireEvent.click(screen.getByRole('button', { name: 'Resend' }));
    await waitFor(() => expect(api.resend).toHaveBeenCalledWith('d1'));
  });

  it('offers to send a link for a request that has none', async () => {
    api.one.mockResolvedValue({ request: asha, account: null, explore: null, history: [] });
    render(<DemoRequestDetail id="d1" role="BILLING" back={() => {}} openAccount={() => {}} />);
    expect(await screen.findByText('No link was sent with this request.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a link' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End access' })).toBeNull();
  });
});

describe('Demo requests as a pipeline', () => {
  it('filters to mine, due and nobody’s, by source, and shows who looks after each and when to call', async () => {
    const due = { ...asha, assignedToUserId: 'u-ravi', assignedToName: 'Ravi Sales', followUpAt: '2020-01-02T18:30:00Z', source: 'google' };
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: { NEW: 1 }, views: { due: 1, mine: 1, unassigned: 0 }, sources: [{ source: 'google', count: 1 }], requests: [due] });
    render(<DemoRequests openRequest={vi.fn()} />);
    expect(await screen.findByText('Ravi Sales')).toBeInTheDocument();
    expect(screen.getByText('Mysuru · google')).toBeInTheDocument();
    expect(screen.getByText('3 Jan 2020')).toHaveClass('ws-pill--warn');
    fireEvent.change(screen.getByLabelText('Whose'), { target: { value: 'due' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ status: 'all', page: 0, view: 'due' }));
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'google' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ status: 'all', page: 0, view: 'due', source: 'google' }));
  });

  it('gives a lead to someone and sets the follow-up day, sent as that day in India', async () => {
    api.one.mockResolvedValue({ request: { ...asha, source: 'linkedin.com', sourceDetail: { utm_campaign: 'nov', landing: '/people' } }, account: null, explore: null, history: [] });
    api.set.mockResolvedValue({});
    render(<DemoRequestDetail id="d1" role="SALES" back={vi.fn()} openAccount={vi.fn()} />);
    expect(await screen.findByText('linkedin.com')).toBeInTheDocument();
    expect(screen.getByText('First page: clor.in/people')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Looked after by')).toBeInTheDocument());
    await pickOption(screen.getByLabelText('Looked after by'), 'Ravi Sales');
    fireEvent.change(screen.getByLabelText('Follow up on'), { target: { value: '2026-11-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save status and note' }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('d1', { status: 'NEW', note: null, assignedToUserId: 'u-ravi', followUpAt: '2026-11-20T00:00:00+05:30' }));
  });
});

describe('staff demo schedule', () => {
  const reviewedAt = '2026-12-20T08:12:00.000Z';
  const request = { ...asha, updatedAt: reviewedAt, assignedToUserId: 'u-ravi', assignedToName: 'Ravi Sales' };
  const booked = { ...request, demoAt: '2030-05-08T06:00:00.000Z', demoMinutes: 45 };
  const click = name => fireEvent.click(screen.getByRole('button', { name }));

  it('keeps team failure distinct from an empty list of hosts and retries it', async () => {
    api.one.mockResolvedValue({ request: asha, history: [] });
    api.team.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({ team: [] });
    render(<DemoRequestDetail id="d1" role="SALES" />);
    fireEvent.click(await screen.findByText('Try again'));
    expect(await screen.findByText(/No hosts available/)).toBeInTheDocument();
    expect(api.team).toHaveBeenCalledTimes(2);
  });

  it('keeps the booking and draft when a host loses access, then offers a handover', async () => {
    api.one.mockResolvedValue({ request: booked, history: [] });
    api.team.mockResolvedValueOnce({ team: [{ userId: 'u-ravi', name: 'Ravi Sales' }] })
      .mockResolvedValue({ team: [{ userId: 'u-leela', name: 'Leela' }] });
    api.set.mockRejectedValueOnce({ status: 400, data: { code: 'DEMO_HOST_UNAVAILABLE' } }).mockResolvedValue({});
    render(<DemoRequestDetail id="d1" role="SALES" />);
    fireEvent.change(await screen.findByLabelText('Follow up on'), { target: { value: '2030-05-09' } });
    click('Save status and note');
    expect(await screen.findByText(/Ravi Sales cannot take new work/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save status and note' })).toBeDisabled();
    expect(screen.getByLabelText('Follow up on')).toHaveValue('2030-05-09');
    expect(api.set).toHaveBeenCalledTimes(1);
    await pickOption(screen.getByLabelText('Looked after by'), 'Leela');
    click('Save status and note');
    await waitFor(() => expect(api.set).toHaveBeenLastCalledWith('d1', {
      reviewedAt, status: 'NEW', note: null, assignedToUserId: 'u-leela', followUpAt: '2030-05-09T00:00:00+05:30',
    }));
  });

  it.each(['saved', 'owner', 'time', 'duration', 'callback', 'status', 'account', 'note'])('reads a lost handover and checks the saved booking and callback (%s)', async mode => {
    const original = { ...booked, followUpAt: '2030-05-09T00:00:00+05:30' };
    const fresh = { ...original, assignedToUserId: 'u-leela', assignedToName: 'Leela', note: 'Call after lunch', updatedAt: '2026-12-21T08:12:00.000Z' };
    if (mode === 'owner') fresh.assignedToUserId = 'else';
    if (mode === 'time') fresh.demoAt = '2030-05-08T06:30:00.000Z';
    if (mode === 'duration') fresh.demoMinutes = 30;
    if (mode === 'callback') fresh.followUpAt = null;
    if (mode === 'status') fresh.status = 'CONTACTED';
    if (mode === 'account') fresh.accountId = 'another';
    if (mode === 'note') fresh.note = 'Changed note';
    api.one.mockResolvedValueOnce({ request: original, history: [] }).mockResolvedValue({ request: fresh, history: [] });
    api.team.mockResolvedValue({ team: [{ userId: 'u-leela', name: 'Leela' }] });
    api.set.mockRejectedValueOnce(new Error('offline'));
    render(<DemoRequestDetail id="d1" role="SALES" />);
    await screen.findByText(/Ravi Sales cannot take new work/);
    await pickOption(screen.getByLabelText('Looked after by'), 'Leela');
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Call after lunch' } });
    expect(screen.getByText(/Ravi Sales → Leela/)).toHaveTextContent(/45 min.*Callback/);
    click('Save status and note');
    const check = await screen.findByText('Check saved handover');
    expect(screen.getByText('Save status and note').closest('button')).toBeDisabled();
    expect(screen.queryByRole('link', { name: asha.email })).toBeNull();
    fireEvent.click(check);
    if (mode === 'saved') {
      expect(await screen.findByText(/Saved owner checked/)).toHaveFocus();
      expect(screen.getByLabelText('Follow up on')).toHaveValue('2030-05-09');
    } else {
      expect(await screen.findByText(/differs from your edits/)).toBeVisible();
      expect(screen.queryByText(/Saved owner checked/)).toBeNull();
      expect(screen.getByLabelText('Note')).toHaveValue('Call after lunch');
      expect(screen.getByText('Discard my edits and reload')).toBeVisible();
    }
    expect(api.set).toHaveBeenCalledTimes(1);
  });

  it('allows cancellation without reassigning the inaccessible host', async () => {
    api.one.mockResolvedValue({ request: booked, history: [] });
    api.team.mockResolvedValue({ team: [] });
    render(<DemoRequestDetail id="d1" role="SALES" />);
    await screen.findByText(/Ravi Sales cannot take new work/);
    click('Cancel demo');
    expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeEnabled();
  });

  it('requires a host, sends the chosen India time and retains the separate call date', async () => {
    api.one.mockResolvedValue({ request: { ...asha, updatedAt: reviewedAt }, account: null, history: [] });
    api.set.mockResolvedValue({});
    render(<DemoRequestDetail id="d1" role="SALES" />);
    fireEvent.click(await screen.findByText('Schedule demo'));
    fireEvent.change(screen.getByLabelText('Demo time (India)'), { target: { value: '2030-05-08T11:30' } });
    expect(screen.getByRole('button', { name: 'Save demo' })).toBeDisabled();
    await pickOption(screen.getByLabelText('Looked after by'), 'Ravi Sales');
    fireEvent.change(screen.getByLabelText('Duration'), { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText('Follow up on'), { target: { value: '2030-05-09' } });
    click('Save demo');
    await waitFor(() => expect(api.set).toHaveBeenCalledWith('d1', {
      reviewedAt, status: 'NEW', note: null, assignedToUserId: 'u-ravi', followUpAt: '2030-05-09T00:00:00+05:30',
      appointment: { at: '2030-05-08T11:30:00+05:30', minutes: 45 },
    }));
  });

  it('keeps the reviewed time when another operator edits the appointment and allows explicit reload', async () => {
    api.one.mockResolvedValue({ request: booked, history: [] });
    api.set.mockRejectedValueOnce(Object.assign(new Error('Request changed'), { code: 'REQUEST_CHANGED' }));
    render(<DemoRequestDetail id="d1" role="SUPPORT" />);
    fireEvent.click(await screen.findByText('Reschedule'));
    expect(screen.getByLabelText('Demo time (India)')).toHaveValue('2030-05-08T11:30');
    fireEvent.change(screen.getByLabelText('Duration'), { target: { value: '60' } });
    click('Save demo');
    const reload = await screen.findByText('Discard my edits and reload');
    expect(screen.getByRole('button', { name: 'Save demo' })).toBeDisabled();
    fireEvent.click(reload);
    await screen.findByText('Reschedule');
    expect(api.one).toHaveBeenCalledTimes(2);
  });

  it('requires confirmation to remove an appointment and keeps the linked account', async () => {
    api.one.mockResolvedValue({ request: { ...booked, status: 'ACCOUNT_CREATED' }, history: [] });
    api.set.mockResolvedValue({});
    render(<DemoRequestDetail id="d1" role="BILLING" />);
    fireEvent.click(await screen.findByText('Cancel demo'));
    expect(api.set).not.toHaveBeenCalled();
    click('Undo demo changes');
    click('Cancel demo');
    click('Confirm cancellation');
    expect(api.set).toHaveBeenCalledWith('d1', { reviewedAt, appointment: null });
  });

  it('shows the booking to a viewer without offering any scheduling actions', async () => {
    api.one.mockResolvedValue({ request: booked, history: [] });
    render(<DemoRequestDetail id="d1" role="READ_ONLY" />);
    expect(await screen.findByText(/IST · 45 min/)).toBeInTheDocument();
    expect(screen.queryByText('Reschedule')).toBeNull();
    expect(screen.queryByText('Mark demo held')).toBeNull();
    expect(screen.queryByText('Cancel demo')).toBeNull();
  });
});

describe('Leads from a client conversation', () => {
  beforeEach(() => {
    api.list.mockResolvedValue({ total: 0, page: 0, pageSize: 25, counts: {}, requests: [] });
  });
  const click = name => fireEvent.click(screen.getByRole('button', { name }));
  const enter = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const start = async () => {
    const open = vi.fn();
    render(<DemoRequests role="SALES" openRequest={open} />);
    click('Find or add a lead');
    await screen.findByLabelText('Work email');
    expect(screen.getByRole('button', { name: 'Check for matches' })).toBeDisabled();
    enter('Work email', asha.email);
    click('Check for matches');
    return open;
  };

  it('keeps the action out of read-only access', async () => {
    render(<DemoRequests role="READ_ONLY" />);
    await screen.findByText('None new');
    expect(screen.queryByRole('button', { name: 'Find or add a lead' })).toBeNull();
  });

  it('opens an earlier request without saving and checks again after a contact change', async () => {
    api.find.mockResolvedValue({ matches: [asha] });
    const open = await start();
    await screen.findByRole('button', { name: 'Open Rao Textiles' });
    expect(screen.queryByRole('button', { name: 'Save lead' })).toBeNull();
    fireEvent.click(screen.getByLabelText(/different company/));
    enter('Company name', 'Rao  TEXTILES');
    expect(screen.getByRole('button', { name: 'Save lead' })).toBeDisabled();
    enter('Phone number', '9999999999');
    expect(screen.queryByRole('button', { name: 'Open Rao Textiles' })).toBeNull();
    click('Check for matches');
    fireEvent.click(await screen.findByRole('button', { name: 'Open Rao Textiles' }));
    expect(open).toHaveBeenCalledWith('d1');
    expect(api.add).not.toHaveBeenCalled();
  });

  it('retains the contact after a failed check and saves one follow-up without making an account', async () => {
    api.find.mockRejectedValueOnce(new Error('Try again')).mockResolvedValue({ matches: [] });
    api.add.mockResolvedValue({ id: 'lead1' });
    const open = await start();
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Work email')).toHaveValue(asha.email);
    click('Check for matches');
    await screen.findByText(/No matching leads/);
    enter('Contact name', asha.name);
    enter('Company name', asha.company);
    fireEvent.click(screen.getByLabelText('People'));
    enter(/Follow up on/, '2030-05-09');
    enter(/Staff note/, 'Call first');
    click('Save lead');
    await waitFor(() => expect(open).toHaveBeenCalledWith('lead1'));
    expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ name: asha.name, email: asha.email, apps: ['people'], reviewed: [], followUp: '2030-05-09', note: 'Call first' }));
    expect(api.create).not.toHaveBeenCalled();
  });

  it('shows a new match that appeared between checking and saving', async () => {
    api.find.mockResolvedValue({ matches: [] });
    api.add.mockRejectedValue({ data: { code: 'LEAD_MATCH', matches: [asha] } });
    const open = await start();
    await screen.findByText(/No matching leads/);
    enter('Contact name', asha.name);
    enter('Company name', asha.company);
    click('Save lead');
    await screen.findByRole('button', { name: 'Open Rao Textiles' });
    expect(screen.queryByRole('button', { name: 'Save lead' })).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});

describe('personal demo lists', () => {
  const saved = { id: 'view-1', name: 'Call first', view: 'mineOverdue', status: 'CONTACTED', source: 'website', hidden: ['size', 'users'],
    dateBy: 'followUp', from: '2026-02-09', to: '2026-02-10' };
  beforeEach(() => {
    api.views.mockResolvedValue({ revision: 3, settings: { views: [saved], pinned: saved.id } });
    api.list.mockResolvedValue({ total: 1, pageSize: 25, requests: [asha] });
  });

  it('opens a default on the first page, honours a direct link instead and clears with an explicit all view', async () => {
    const onFilters = vi.fn();
    const { rerender } = render(<DemoRequests role="SALES" initial={{}} onFilters={onFilters} />);
    await screen.findByText(asha.company);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith({ page: 0, view: saved.view, status: saved.status, dateBy: saved.dateBy, source: saved.source, from: saved.from, to: saved.to });
    expect(screen.queryByText('11–20')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onFilters).toHaveBeenCalledWith({ page: 0, view: 'all', source: '', status: '' });
    rerender(<DemoRequests role="SALES" initial={{ view: 'scheduled' }} onFilters={onFilters} />);
    expect(await screen.findByText('11–20')).toBeInTheDocument();
    expect(api.list).toHaveBeenLastCalledWith({ page: 0, view: 'scheduled', status: 'all' });
    expect(api.saveViews).not.toHaveBeenCalled();
  });

  it('does not silently broaden the list while the default is unknown and retries on request', async () => {
    api.views.mockRejectedValueOnce(new Error('offline'));
    render(<DemoRequests role="SALES" initial={{}} onFilters={vi.fn()} />);
    await screen.findByRole('button', { name: 'Show all demo requests' });
    expect(api.list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(asha.company);
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ view: 'mineOverdue' }));
  });

  it('requires a fresh copy after a conflicting save, without sending contact details or a stale page', async () => {
    api.saveViews.mockRejectedValueOnce(Object.assign(new Error('Your saved views changed.'), { status: 409 }));
    render(<DemoRequests role="SUPPORT" initial={{ view: 'mine', page: '1' }} onFilters={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage view' }));
    const submit = screen.getByRole('button', { name: 'Save view' });
    const name = screen.getByLabelText('View name');
    fireEvent.change(name, { target: { value: 'call FIRST' } });
    expect(submit).toBeDisabled();
    fireEvent.change(name, { target: { value: 'My requests' } });
    fireEvent.click(submit);
    const reload = await screen.findByRole('button', { name: 'Reload saved views' });
    expect(submit).toBeDisabled();
    const payload = api.saveViews.mock.calls[0][0];
    expect(payload.revision).toBe(3);
    expect(payload.settings.views[1]).toEqual({ id: expect.any(String), name: 'My requests', view: 'mine', status: 'all', source: '', hidden: [] });
    fireEvent.click(reload);
    await waitFor(() => expect(api.views).toHaveBeenCalledTimes(2));
  });

  it('keeps a read-only list useful without asking for personal preferences or offering to save', async () => {
    render(<DemoRequests role="READ_ONLY" initial={{ view: 'minePast' }} onFilters={vi.fn()} />);
    await screen.findByText(asha.company);
    expect(api.views).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dates and columns' }));
    expect(screen.queryByLabelText('View name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Apply once' })).toBeEnabled();
  });
});

describe('Calls after account setup', () => {
  const linked = { ...asha, status: 'ACCOUNT_CREATED', accountId: 'a1', assignedToName: 'Ravi Sales', assignedToUserId: 'u-ravi',
    updatedAt: '2026-01-03T11:00:00Z', followUpAt: '2026-01-02T18:30:00Z', demoAt: '2099-03-03T11:00:00Z', demoMinutes: 30 };
  const start = async outcome => {
    api.one.mockResolvedValueOnce({ request: linked, history: [] });
    render(<DemoRequestDetail id="d1" role="SUPPORT" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record call result' }));
    fireEvent.change(screen.getByLabelText('Call result'), { target: { value: outcome } });
    return screen.getByRole('button', { name: 'Save call result' });
  };

  it('defaults to the reviewed demo page and shows stopped trial follow-ups for the chosen scope', async () => {
    const exportReview = { page: { stopped: 0, version: 'here' }, all: { stopped: 1, version: 'everywhere' } };
    api.list.mockResolvedValue({ total: 26, page: 1, pageSize: 25, counts: {}, requests: [linked], exportReview });
    api.export.mockRejectedValue({ status: 409 });
    api.views.mockResolvedValue({ settings: { views: [] } });
    render(<DemoRequests role="SALES" initial={{ page: 1, source: 'Fair', hide: 'size' }} onFilters={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(screen.getByRole('radio', { name: /This page only/ })).toBeChecked();
    expect(screen.queryByText(/1 client declined/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /All matching rows/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/1 client declined trial follow-ups/);
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await screen.findByRole('button', { name: 'Refresh results' });
    expect(api.export).toHaveBeenCalledWith({ source: 'Fair', status: 'all', scope: 'all', expected: 26, reviewedVersion: 'everywhere', hidden: ['size'] });
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh results' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await screen.findByRole('button', { name: 'Refresh results' });
    expect(api.export).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, scope: 'page', reviewedVersion: 'here' }));
  });

  it('withholds a download when the service cannot confirm which demo list was checked', async () => {
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: {}, requests: [linked] });
    render(<DemoRequests role="SALES" />);
    await screen.findByText(asha.company);
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    expect(screen.getByText(/refresh the list before exporting/i)).toBeVisible();
    expect(api.export).not.toHaveBeenCalled();
  });

  it('stops a stale call list when only the trial refusal changed', async () => {
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: {}, requests: [linked],
      exportReview: { page: { version: 'one', stopped: 0 }, all: { version: 'all', stopped: 0 } } });
    api.export.mockResolvedValue({ rows: [{ ...linked, trialContact: { declined: true, demo: '2026-01-03', next: null } }] });
    render(<DemoRequests role="SALES" openRequest={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Trial follow-up (IST)');
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(await screen.findByText(/download no longer matches/)).toBeVisible();
    expect(api.export).toHaveBeenCalledOnce();
  });

  it('checks the current trial before a callback without losing a draft or restarting follow-ups', async () => {
    const first = { ...linked, trialContact: { declined: true, next: null, demo: '2026-01-03' } };
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: {}, requests: [first] });
    const list = render(<DemoRequests openRequest={vi.fn()} />);
    expect(await screen.findByText('Trial follow-ups stopped')).toBeVisible();
    list.unmount();
    api.one.mockResolvedValueOnce({ request: first, history: [] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ request: { ...linked, trialContact: { declined: false, next: '2030-01-09', demo: '2026-01-03' } }, history: [] });
    render(<DemoRequestDetail id="d1" role="SUPPORT" />);
    expect(await screen.findByText(/Only return a call the client specifically requested/)).toBeVisible();
    const refresh = screen.getByRole('button', { name: 'Check contact status' });
    const input = screen.getByLabelText(/Follow up on/);
    const day = input.value;
    fireEvent.change(input, { target: { value: '2030-01-15' } });
    expect(refresh).toBeDisabled();
    fireEvent.change(input, { target: { value: day } });
    fireEvent.click(refresh);
    expect(await screen.findByText(/Contact status unavailable/)).toBeVisible();
    expect(screen.queryByRole('link', { name: asha.email })).toBeNull();
    expect(screen.getByRole('button', { name: 'Record call result' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText(/Trial follow-up planned for 9 Jan 2030/)).toBeVisible();
    expect(screen.getByRole('link', { name: asha.email })).toBeVisible();
    expect(api.call).not.toHaveBeenCalled();
    expect(api.set).not.toHaveBeenCalled();
  });

  it('shows India dates for linked requests and keeps read-only staff out of the form', async () => {
    api.list.mockResolvedValue({ total: 1, page: 0, pageSize: 25, counts: {}, requests: [linked] });
    const list = render(<DemoRequests openRequest={vi.fn()} />);
    expect(await screen.findByText('3 Jan 2026')).toBeInTheDocument();
    list.unmount();
    api.one.mockResolvedValue({ request: linked, history: [] });
    render(<DemoRequestDetail id="d1" role="READ_ONLY" />);
    expect(await screen.findByText(/3 Jan 2026 .*India/)).toBeInTheDocument();
    expect(screen.queryByText('Record call result')).toBeNull();
    expect(screen.queryByLabelText('Follow up on')).toBeNull();
  });

  it('explains the handover before another call and still lets staff end follow-up', async () => {
    api.team.mockResolvedValue({ team: [] });
    const save = await start('NO_ANSWER');
    fireEvent.change(screen.getByLabelText('Next call (India)'), { target: { value: '2099-03-01' } });
    expect(await screen.findByText(/Close this form and choose another team member/)).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Call result'), { target: { value: 'CLOSED' } });
    expect(save).toBeEnabled();
    expect(api.call).not.toHaveBeenCalled();
  });

  it('requires another date for a missed call and displays the saved history', async () => {
    const save = await start('NO_ANSWER');
    expect(save).toBeDisabled();
    const input = screen.getByLabelText('Next call (India)');
    fireEvent.change(input, { target: { value: '2001-03-01' } });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: '2099-03-01' } });
    fireEvent.change(screen.getByLabelText('Staff note (optional)'), { target: { value: '  After lunch ' } });
    const callback = { id: 'd1', updatedAt: '2026-01-03T12:00:00Z', followUpAt: '2099-02-28T18:30:00Z', outcome: 'NO_ANSWER' };
    api.call.mockResolvedValue({ callback });
    api.one.mockResolvedValue({ request: { ...linked, ...callback }, history: [{ id: 'e', action: 'DEMO_CALLBACK_RECORDED',
      at: callback.updatedAt, detail: { at: callback.followUpAt, outcome: callback.outcome, note: 'After lunch' } }] });
    fireEvent.click(save);
    expect(api.call).toHaveBeenCalledWith('d1', { reviewedAt: linked.updatedAt, outcome: 'NO_ANSWER', next: '2099-03-01', note: 'After lunch' });
    expect(await screen.findByText(/No answer saved/)).toHaveTextContent('1 Mar 2099');
    expect(await screen.findByText(/After lunch/)).toBeInTheDocument();
    expect(screen.getByLabelText('Follow up on')).toHaveValue('2099-03-01');
    expect(screen.getByText('Booked demo')).toBeInTheDocument();
    expect(api.set).not.toHaveBeenCalled();
  });

  it('holds an acknowledged call when a later edit replaced the saved date before refresh', async () => {
    const save = await start('NO_ANSWER');
    fireEvent.change(screen.getByLabelText('Next call (India)'), { target: { value: '2099-03-01' } });
    api.call.mockResolvedValue({ callback: { id: linked.id, updatedAt: '2026-01-03T12:00:00Z',
      followUpAt: '2099-02-28T18:30:00Z', outcome: 'NO_ANSWER' } });
    api.one.mockResolvedValue({ request: { ...linked, updatedAt: '2026-01-03T12:01:00Z', followUpAt: '2099-03-04T18:30:00Z' }, history: [] });
    fireEvent.click(save);
    expect(await screen.findByText(/request changed after your save/)).toBeVisible();
    expect(screen.queryByText(/No answer saved/)).toBeNull();
    expect(screen.queryByRole('link', { name: asha.email })).toBeNull();
    expect(screen.getByLabelText('Follow up on')).toHaveValue('2099-03-05');
    fireEvent.click(screen.getByRole('button', { name: 'Use latest request' }));
    expect(await screen.findByRole('link', { name: asha.email })).toBeVisible();
    expect(api.call).toHaveBeenCalledOnce();
  });

  it.each([409, 503, 0])('checks a changed or uncertain result before another attempt (%s)', async status => {
    const save = await start('REACHED');
    if (status) api.call.mockRejectedValue({ status });
    else api.call.mockResolvedValue({ callback: { id: 'different' } });
    api.one.mockResolvedValue({ request: { ...linked, followUpAt: null }, history: [] });
    fireEvent.click(save);
    fireEvent.click(await screen.findByRole('button', { name: 'Check latest history' }));
    await waitFor(() => expect(screen.queryByText('Record call result')).toBeNull());
    await waitFor(() => expect(screen.getByRole('group', { name: 'What the team did' })).toHaveFocus());
    expect(api.call).toHaveBeenCalledTimes(1);
    expect(api.one).toHaveBeenCalledTimes(2);
  });

  it.each(['saved', 'offline', 'different person', 'old record', 'another edit', 'note', 'date', 'booking', 'owner', 'outcome', 'no evidence'])(
    'checks the exact result after an interrupted callback without calling again (%s)', async mode => {
      const save = await start('NO_ANSWER');
      fireEvent.change(screen.getByLabelText('Next call (India)'), { target: { value: '2099-03-01' } });
      fireEvent.change(screen.getByLabelText('Staff note (optional)'), { target: { value: '  After lunch  ' } });
      const saved = { ...linked, updatedAt: '2026-01-04T11:00:00Z', followUpAt: '2099-02-28T18:30:00.000Z' };
      const detail = { demoRequestId: linked.id, from: linked.status, to: linked.status, reviewedAt: linked.updatedAt, savedAt: saved.updatedAt,
        previous: linked.followUpAt, at: saved.followUpAt, outcome: 'NO_ANSWER', note: 'After lunch' };
      const event = { id: 'call', mine: true, action: 'DEMO_CALLBACK_RECORDED', at: saved.updatedAt, detail, operatorName: 'Ravi Sales' };
      if (mode === 'different person') event.mine = false;
      if (mode === 'old record') delete detail.reviewedAt;
      if (mode === 'another edit') saved.updatedAt = '2026-01-04T11:10:00Z';
      if (mode === 'note') detail.note = 'Check first';
      if (mode === 'date') saved.followUpAt = '2099-03-01T18:30:00Z';
      if (mode === 'booking') saved.demoMinutes = 60;
      if (mode === 'owner') saved.assignedToUserId = 'u-new';
      if (mode === 'outcome') detail.outcome = 'REACHED';
      api.call.mockRejectedValue({ status: 503 });
      if (mode === 'offline') api.one.mockRejectedValueOnce(new Error('offline'));
      api.one.mockResolvedValue({ request: saved, history: mode === 'no evidence' ? [] : [event] });
      fireEvent.click(save);
      fireEvent.click(await screen.findByRole('button', { name: 'Check latest history' }));
      if (mode === 'offline') {
        expect(await screen.findByText(/Contact status unavailable/)).toBeVisible();
        expect(screen.queryByRole('link', { name: asha.email })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      }
      if (mode === 'saved' || mode === 'offline') {
        const receipt = await screen.findByText(/Saved call checked/);
        expect(receipt).toHaveTextContent('No answer. Next call on 1 Mar 2099');
        expect(receipt).toHaveFocus();
        expect(screen.queryByText(/Your call result is unconfirmed/)).toBeNull();
      } else {
        await waitFor(() => expect(screen.getByRole('group', { name: 'What the team did' })).toHaveFocus());
        expect(screen.getByText(/Your call result is unconfirmed/)).toBeVisible();
        expect(screen.getByText('After lunch')).toBeVisible();
        if (mode === 'different person') expect(screen.getByText(/Ravi Sales recorded a result for this call/)).toBeVisible();
        expect(screen.queryByRole('link', { name: asha.email })).toBeNull();
        expect(screen.getByRole('button', { name: 'Record call result' })).toBeDisabled();
        expect(screen.queryByText(/Saved call checked/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Discard draft and reload' }));
        expect(await screen.findByRole('link', { name: asha.email })).toBeVisible();
        expect(screen.queryByText(/Your call result is unconfirmed/)).toBeNull();
      }
      expect(api.call).toHaveBeenCalledOnce();
      expect(api.set).not.toHaveBeenCalled();
    });

  it('clears the old details when access is lost', async () => {
    const save = await start('CLOSED');
    api.call.mockRejectedValue({ status: 403 });
    api.one.mockRejectedValue({ status: 403 });
    fireEvent.click(save);
    fireEvent.click(await screen.findByRole('button', { name: 'Check latest history' }));
    await waitFor(() => expect(screen.queryByText('Rao Textiles')).toBeNull());
    expect(screen.queryByText(asha.email)).toBeNull();
  });
});

it('keeps the original client request distinct from a saved plan when staff create the trial', async () => {
  const plan = { name: 'Books Starter', unit: 'USER', apps: ['accounting'] };
  const quote = { id: 'q', version: 1, createdAt: '2026-12-20', validThrough: '2027-01-31', deal: {
    plan, quantity: 3, total: 90000, period: 'MONTHLY', listAmount: 90000, discount: 0, tax: { amount: 0 },
  } };
  api.one.mockResolvedValue({ request: asha, quote, history: [] });
  render(<DemoRequestDetail id="d1" role="SALES" />);
  fireEvent.click(await screen.findByText('Create account'));
  expect(await screen.findByText(/Requested but missing from this trial/)).toHaveTextContent('People');
  const people = screen.getByRole('checkbox', { name: /People.*asked for/ });
  expect(people).not.toBeChecked();
  fireEvent.click(people);
  expect(screen.queryByText(/Requested but missing from this trial/)).toBeNull();
  expect(screen.getByText(/In the trial only/)).toHaveTextContent('People, Attendance');
  fireEvent.click(screen.getByRole('checkbox', { name: /Books/ }));
  expect(screen.getByText(/Quoted but missing/)).toHaveTextContent('Books');
  expect(api.create).not.toHaveBeenCalled();
});

it('allows a safe return when the request is missing or the response names another client', async () => {
  api.one.mockResolvedValue({ request: { ...asha, id: 'd2' }, history: [] });
  const back = vi.fn();
  render(<DemoRequestDetail id="d1" role="SALES" back={back} backLabel="My work" quote={vi.fn()} />);
  expect(await screen.findByText(/could not confirm this demo request/i)).toBeVisible();
  expect(screen.queryByText(asha.company)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Preview price' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'My work' }));
  expect(back).toHaveBeenCalledOnce();
});
