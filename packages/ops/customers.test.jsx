import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => Object.fromEntries(
  ['opsAccounts', 'opsAccount', 'opsDraftSettings', 'opsCancelSubscription', 'opsChangeApps', 'opsCustomerActivity', 'opsCustomerPayments', 'opsCustomerRequests', 'opsCustomerUsers', 'opsExtendTrial', 'opsGrantPlan', 'opsReinstate', 'opsReopenSubscription', 'opsResendInvitation', 'opsSendResetLink', 'opsSignOutEverywhere', 'opsSuspend', 'opsUnlockUser', 'opsResetAuthenticator', 'opsRetryEmails', 'opsCustomerConnections', 'opsAccountEntitlements', 'opsTags', 'opsInvoices', 'opsSeatChanges', 'opsTakeBackSeats', 'opsEndAddOn', 'opsNotes'].map((k) => [k, vi.fn()]),
));
vi.mock('./api', () => api);
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify, confirmDialog: vi.fn(() => Promise.resolve(true)) }));

import { CustomerPage, Customers } from './Customers';
import { customerStatus } from './customerStatus';

const row = {
  id: 'a1', name: 'Rao Textiles', code: '4831920657', owner: { name: 'Asha Rao', email: 'asha@rao.in' }, apps: ['accounting', 'people'],
  plan: 'trialing', trialEndsAt: '2099-11-20T00:00:00Z', renewsAt: null, interval: null, byHand: true, users: 3, lastActiveAt: null, createdAt: '2026-11-01T00:00:00Z',
};
const detail = (over = {}) => ({
  account: { id: 'a1', name: 'Rao Textiles', code: '4831920657', createdAt: '2026-11-01T00:00:00Z', suspendedAt: null, suspendedReason: null, legacyUnrestrictedAt: null },
  members: [{ userId: 'u1', role: 'OWNER', name: 'Asha Rao', email: 'asha@rao.in', lastLoginAt: null }],
  companies: [{ id: 'o1', name: 'Rao Textiles', code: '1234567890', createdAt: '2026-11-01T00:00:00Z', people: 3, branches: [{ id: 'b1', name: 'Head office', code: 'HO', state: 'Karnataka' }] }],
  lastActiveAt: null,
  subscription: { status: 'trialing', trialEndsAt: '2099-11-20T00:00:00Z', currentPeriodStart: null, currentPeriodEnd: null, billingInterval: null, gateway: null, createdAt: '2026-11-01T00:00:00Z', apps: ['accounting'] },
  securityEvents: [],
  operatorEvents: [],
  ...over,
});

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.opsTags.mockResolvedValue({ tags: [] });
  api.opsInvoices.mockResolvedValue({ invoices: [], hasMore: false, totals: {} });
  api.opsSeatChanges.mockResolvedValue({ changes: [] });
  notify.success.mockReset();
});

describe('Customers', () => {
  it('lists customers with owner, apps, plan, status, trial end, users and last sign-in, and filters', async () => {
    api.opsAccounts.mockResolvedValue({ total: 1, page: 0, pageSize: 25, accounts: [row] });
    const open = vi.fn();
    render(<Customers openCustomer={open} />);
    expect(await screen.findByText('Rao Textiles')).toBeInTheDocument();
    expect(screen.getByText('asha@rao.in')).toBeInTheDocument();
    expect(screen.getByText('Books, People (with Attendance)')).toBeInTheDocument();
    expect(screen.getByText('Set by hand')).toBeInTheDocument();
    expect(screen.getByText('Trial', { selector: '.ws-pill' })).toBeInTheDocument();
    expect(screen.getByText('Never')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'overdue' } });
    await waitFor(() => expect(api.opsAccounts).toHaveBeenLastCalledWith({ q: '', status: 'overdue', page: 0, sort: 'created' }));
    fireEvent.change(screen.getByPlaceholderText('Name, account ID or owner email'), { target: { value: 'asha@' } });
    await waitFor(() => expect(api.opsAccounts).toHaveBeenLastCalledWith({ q: 'asha@', status: 'overdue', page: 0, sort: 'created' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rao Textiles' }));
    expect(open).toHaveBeenCalledWith('a1');
  });

  it('keeps the onboarding review in scope on retry and shows the India date and contact choice', async () => {
    api.opsAccounts.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
      total: 1, page: 0, pageSize: 25, accounts: [{ ...row, createdAt: '2026-12-25T18:30:00Z', trialDeclined: true }],
    }).mockResolvedValueOnce({ total: 0, page: 0, pageSize: 25, accounts: [] });
    render(<Customers initialStatus="new-week" />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No accounts match these filters.')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Joined 26 Dec 2026')).toBeVisible();
    expect(screen.getByText('Follow-ups stopped for this trial')).toBeVisible();
    expect(api.opsAccounts).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'new-week' }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'legacy' } });
    expect(screen.queryByText('Rao Textiles')).toBeNull();
    expect(await screen.findByText('No accounts match these filters.')).toBeVisible();
  });

  it('keeps the quiet list scoped while searching and returns to every account on clear', async () => {
    api.opsAccounts.mockResolvedValue({ total: 1, page: 0, pageSize: 25, accounts: [row] });
    render(<Customers initialStatus="quiet" />);
    expect(await screen.findByText(/14 days/)).toBeVisible();
    expect(screen.getByLabelText('Status')).toHaveValue('quiet');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rao' } });
    await waitFor(() => expect(api.opsAccounts).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'quiet', q: 'Rao', page: 0 })));
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => expect(api.opsAccounts).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'all', q: '' })));
  });

  it('tags a customer only when something is wrong, with the reason, and lists the worst first on request', async () => {
    const risk = { level: 'risk', reasons: [{ key: 'payment', level: 'risk', text: '1 invoice is past the due date', action: 'Send the invoice again and call the owner' }, { key: 'support', level: 'good', text: 'No ticket waiting', action: null }, { key: 'usage', level: 'good', text: 'Used today', action: null }] };
    const good = { level: 'good', reasons: [{ key: 'payment', level: 'good', text: 'Nothing overdue', action: null }] };
    api.opsAccounts.mockResolvedValue({ total: 2, page: 0, pageSize: 25, accounts: [
      { ...row, plan: 'active', health: risk },
      { ...row, id: 'a2', name: 'Well Co', health: good },
    ] });
    render(<Customers openCustomer={() => {}} />);
    expect(await screen.findByText('At risk')).toBeInTheDocument();
    expect(screen.getByText('1 invoice is past the due date')).toBeInTheDocument();
    expect(screen.getByText('Good')).toBeVisible();
    expect(screen.getByText('Good')).not.toHaveClass('ws-pill');
    expect(within(screen.getAllByRole('row')[1]).getByRole('button')).toHaveAccessibleName('Well Co');
    fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'health' } });
    expect(within((await screen.findAllByRole('row'))[1]).getByRole('button')).toHaveAccessibleName('Rao Textiles');
    expect(api.opsAccounts).toHaveBeenLastCalledWith({ q: '', status: 'all', page: 0, sort: 'health' });
  });

  it('calls a trial that has run out overdue', () => {
    expect(customerStatus('trialing', '2020-01-01')).toBe('overdue');
    expect(customerStatus('trialing', '2099-01-01')).toBe('trialing');
  });
});

describe('a customer’s page', () => {
  it('shows owner, companies and branches on Overview', async () => {
    api.opsAccount.mockResolvedValue(detail());
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Rao Textiles' })).toBeInTheDocument();
    expect(screen.getByText('asha@rao.in')).toBeInTheDocument();
    expect(screen.getByText(/Branches: Head office \(Karnataka\)/)).toBeInTheDocument();
    expect(screen.getByText('Nobody has signed in yet')).toBeInTheDocument();
    expect(screen.queryByText('Support draft settings')).toBeNull();
    expect(api.opsDraftSettings).not.toHaveBeenCalled();
  });

  it('loads support draft settings only when the Ops owner opens a company', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsDraftSettings.mockResolvedValue({ asOf: '2026-12-28T01:00:00Z', enabled: false, dailyLimit: 20,
      ticketDailyLimit: null, used: 0, changes: [], recent: [] });
    render(<CustomerPage id="a1" tab="overview" role="SUPER_ADMIN" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    const open = await screen.findByRole('button', { name: 'Support draft settings' });
    expect(api.opsDraftSettings).not.toHaveBeenCalled();
    fireEvent.click(open);
    expect(await screen.findByLabelText('Daily draft limit')).toHaveValue(20);
    expect(api.opsDraftSettings).toHaveBeenCalledWith('a1', 'o1');
  });

  it('says how the customer is doing: the word, each reason, and what to do next', async () => {
    api.opsAccount.mockResolvedValue(detail({
      health: { level: 'risk', reasons: [
        { key: 'payment', level: 'risk', text: '1 invoice is past the due date', action: 'Send the invoice again and call the owner' },
        { key: 'support', level: 'watch', text: '1 ticket is waiting for CLOR', action: 'Answer the ticket' },
        { key: 'usage', level: 'good', text: 'Used today', action: null },
      ] },
    }));
    const navigate = vi.fn();
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={navigate} openDemo={() => {}} />);
    const panel = within(await screen.findByRole('region', { name: 'How this customer is doing' }));
    fireEvent.click(panel.getByRole('button', { name: 'View billing' }));
    fireEvent.click(panel.getByRole('button', { name: 'View requests' }));
    expect(navigate.mock.calls).toEqual([['money'], ['requests']]);
    expect(panel.getByText('At risk')).toBeInTheDocument();
    expect(panel.getByText('1 invoice is past the due date')).toBeInTheDocument();
    expect(panel.getByText('Send the invoice again and call the owner')).toBeInTheDocument();
    expect(panel.getByText('Answer the ticket')).toBeInTheDocument();
    expect(panel.getByText('Used today')).toBeInTheDocument();
  });

  it('says when an open incident hits this customer, who handles it, and links to the posts', async () => {
    api.opsAccount.mockResolvedValue(detail({ incidents: [{ id: 'i1', title: 'Payslips not opening', kind: 'INCIDENT', impact: 'MINOR', state: 'IDENTIFIED', startsAt: '2026-11-14T05:00:00Z', owner: 'Asha Rao' }] }));
    const openLink = vi.fn();
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} openLink={openLink} />);
    const note = (await screen.findByText('Open incident')).closest('p');
    expect(note).toHaveTextContent('Payslips not opening');
    expect(note).toHaveTextContent('Cause found');
    expect(note).toHaveTextContent('Asha Rao is handling it.');
    fireEvent.click(within(note).getByRole('button', { name: 'Open the status page posts' }));
    expect(openLink).toHaveBeenCalledWith({ page: 'status' });
  });

  it('shows no health panel for an account that is not judged', async () => {
    api.opsAccount.mockResolvedValue(detail({ health: null }));
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    await screen.findByRole('heading', { name: 'Rao Textiles' });
    expect(screen.queryByRole('region', { name: 'How this customer is doing' })).toBeNull();
  });

  it('shows seats per app, the entitlement rule and recent access denials on Overview', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsAccountEntitlements.mockResolvedValue({
      explicit: true,
      legacyFailOpen: false,
      planName: 'Growth',
      interval: 'month',
      apps: [
        { app: 'accounting', name: 'Books', owned: true, tier: 'GROWTH', seatsBought: 10, seatsUsed: 9, standing: 'entitled', reason: null },
        { app: 'projects', name: 'Projects', owned: false, tier: null, seatsBought: null, seatsUsed: null, standing: 'none', reason: null },
      ],
      denials: [{ id: 'd1', at: '2026-11-01T10:42:00Z', who: { name: 'Priya Shah', email: 'p@x.in' }, org: 'Rao Textiles', code: 'APP_NOT_SUBSCRIBED', status: 402, app: 'projects', requestId: 'c-7f2b04' }],
    });
    const openDenials = vi.fn();
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} openDenials={openDenials} />);
    expect(await screen.findByText('Access: follows their subscription')).toBeInTheDocument();
    const seats = screen.getByRole('table', { name: 'Apps, seats and standing' });
    expect(within(seats).getAllByRole('row')[1]).toHaveTextContent('9 / 10');
    expect(within(seats).getAllByRole('row')[1]).toHaveTextContent('Near seats');
    expect(within(seats).getAllByRole('row')[2]).toHaveTextContent('Not on their plan');
    expect(screen.getByText('App not on their plan')).toBeInTheDocument();
    expect(screen.getByText('c-7f2b04')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /See every refusal/ }));
    expect(openDenials).toHaveBeenCalledWith('a1');
  });

  it('titles the page with the business and names the owner under it', async () => {
    api.opsAccount.mockResolvedValue(detail({ account: { ...detail().account, name: 'Asha Rao', title: 'Rao Textiles', ownerName: 'Asha Rao' } }));
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Rao Textiles' })).toBeInTheDocument();
    expect(screen.getByText('Owner: Asha Rao')).toBeInTheDocument();
  });

  it('says under the name when the trial ends, when the plan renews, and that it cancels at period end', async () => {
    api.opsAccount.mockResolvedValue(detail());
    const { unmount } = render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('trial ends 20 Nov 2099')).toBeInTheDocument();
    expect(screen.queryByText(/^renews/)).toBeNull();
    unmount();
    api.opsAccount.mockResolvedValue(detail({ subscription: { ...detail().subscription, status: 'active', trialEndsAt: null, currentPeriodEnd: '2026-12-15T00:00:00Z', cancelAtPeriodEnd: false } }));
    const second = render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('renews 15 Dec 2026')).toBeInTheDocument();
    expect(screen.queryByText(/Cancels at period end/)).toBeNull();
    second.unmount();
    api.opsAccount.mockResolvedValue(detail({ subscription: { ...detail().subscription, status: 'active', trialEndsAt: null, currentPeriodEnd: '2026-12-15T00:00:00Z', cancelAtPeriodEnd: true } }));
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText(/Renewal off · Period (ends|ended) 15 Dec 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/^renews/)).toBeNull();
  });

  it('explains the difference between turning renewal off and ending all company access now', async () => {
    api.opsAccount.mockResolvedValue(detail({ subscription: { ...detail().subscription, cancelAtPeriodEnd: true } }));
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('Renewal off · Trial ends 20 Nov 2099')).toBeVisible();
    expect(screen.getByText(/No further action is needed to stop renewal/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel subscription now' }));
    expect(await screen.findByText(/stops access immediately for every company/)).toBeVisible();
    expect(api.opsCancelSubscription).not.toHaveBeenCalled();
  });

  it('rechecks the customer after an uncertain cancellation and sends the reviewed version once', async () => {
    const updatedAt = '2026-12-20T11:00:00.000Z';
    const current = detail({ subscription: { ...detail().subscription, updatedAt } });
    api.opsAccount.mockResolvedValueOnce(current).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(detail({ subscription: { ...current.subscription, status: 'cancelled' } }));
    api.opsCancelSubscription.mockRejectedValueOnce(new Error('lost response'));
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel subscription now' }));
    fireEvent.change(await screen.findByLabelText('Why'), { target: { value: 'Confirmed closure' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel now' }));
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    expect(screen.queryByRole('button', { name: 'Cancel subscription now' })).toBeNull();
    fireEvent.click(retry);
    await screen.findByRole('button', { name: 'Reopen' });
    expect(api.opsCancelSubscription.mock.calls).toEqual([['a1', 'Confirmed closure', updatedAt]]);
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('audit log'));
  });

  it('ticks and holds Attendance when People is ticked, and sends both', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsChangeApps.mockResolvedValue({ apps: ['accounting', 'attendance', 'people'] });
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change apps' }));
    fireEvent.click(screen.getByLabelText('People'));
    const attendance = screen.getByRole('checkbox', { name: /Attendance/ });
    expect(attendance).toBeChecked();
    expect(attendance).toBeDisabled();
    expect(screen.getByText('Included with People')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Bought People' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Change apps' }).at(-1));
    await waitFor(() => expect(api.opsChangeApps).toHaveBeenCalledWith('a1', expect.arrayContaining(['accounting', 'people', 'attendance']), 'Bought People'));
  });

  it('lets Finance change apps with a reason, and offers read-only nothing', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsChangeApps.mockResolvedValue({ apps: ['accounting', 'payroll'] });
    const { unmount } = render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change apps' }));
    fireEvent.click(screen.getByLabelText('Payroll'));
    const submit = () => screen.getAllByRole('button', { name: 'Change apps' }).at(-1);
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Bought Payroll' } });
    fireEvent.click(submit());
    await waitFor(() => expect(api.opsChangeApps).toHaveBeenCalledWith('a1', ['accounting', 'payroll'], 'Bought Payroll'));
    expect(notify.success).toHaveBeenCalledWith('Apps changed.');
    unmount();

    render(<CustomerPage id="a1" tab="subscription" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('Your role can look at this subscription but not change it.')).toBeInTheDocument();
  });

  it('switches the Compliance add-on on, and holds it off without an app it works with', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsChangeApps.mockResolvedValue({ apps: ['accounting', 'compliance'] });
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change apps' }));
    const addOn = () => screen.getByRole('checkbox', { name: /Compliance/ });
    fireEvent.click(addOn());
    expect(addOn()).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Books' }));
    expect(addOn()).toBeDisabled();
    expect(addOn()).not.toBeChecked();
    expect(screen.getByText('Needs Books, Payroll or People.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Trying GST returns' } });
    const submit = () => screen.getAllByRole('button', { name: 'Change apps' }).at(-1);
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Books' }));
    fireEvent.click(submit());
    await waitFor(() => expect(api.opsChangeApps).toHaveBeenCalledWith('a1', expect.arrayContaining(['accounting', 'compliance']), 'Trying GST returns'));
  });

  it('names an add-on already on the plan', async () => {
    api.opsAccount.mockResolvedValue(detail({ subscription: { ...detail().subscription, apps: ['accounting', 'compliance'] } }));
    render(<CustomerPage id="a1" tab="subscription" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect((await screen.findAllByText('Books, Compliance')).length).toBeGreaterThan(0);
  });

  it('sends apps given free for approval, and says on the page that a change is waiting', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsChangeApps.mockResolvedValue({ needsApproval: true, approval: { id: 'r1', status: 'PENDING' }, limit: 20 });
    const { unmount } = render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change apps' }));
    expect(screen.getByText(/waits in Approvals until a colleague approves it/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Payroll'));
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Trying Payroll' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Change apps' }).at(-1));
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Sent for approval. Nothing changes for Rao Textiles until a colleague approves it in Approvals.'));
    unmount();

    api.opsAccount.mockResolvedValue(detail({ waitingApproval: { id: 'r1', kind: 'GRANT', summary: 'Apps changed to Books, Payroll; Payroll free', askedBy: 'Priya Raman', mine: false, createdAt: '2026-11-12T05:00:00Z', expiresAt: '2026-11-15T05:00:00Z' } }));
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    const note = await screen.findByText(/Waiting in Approvals: Apps changed to Books, Payroll; Payroll free/);
    expect(note.textContent).toMatch(/Asked by Priya Raman/);
    expect(note.textContent).toMatch(/Nothing changes for Rao Textiles until someone other than the person who asked approves it/);
  });

  it('suspends with a reason, and a suspended customer shows why and offers Resume', async () => {
    api.opsAccount.mockResolvedValueOnce(detail()).mockResolvedValue(detail({ account: { ...detail().account, suspendedAt: '2026-11-10T00:00:00Z', suspendedReason: 'Unpaid' } }));
    api.opsSuspend.mockResolvedValue({ suspended: true });
    render(<CustomerPage id="a1" tab="subscription" role="SUPPORT" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    expect(screen.getByText(/Suspending Rao Textiles stops everyone in it from opening any of its companies, to read or to change anything, until you resume/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Suspend' })[0]).toHaveClass('ws-btn--danger-quiet');
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Unpaid' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Suspend' }).at(-1));
    await waitFor(() => expect(api.opsSuspend).toHaveBeenCalledWith('a1', 'Unpaid'));
    expect(await screen.findByText(/Suspended on .*: Unpaid/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
  });

  it('lists seats the customer added, and Finance takes back ones waiting to be paid', async () => {
    api.opsAccount.mockResolvedValue(detail());
    const seat = (o) => ({ id: 'c1', status: 'OPEN', unit: 'USER', added: 2, fromQuantity: 3, toQuantity: 5, proratedAmount: 73333, dueAt: '2026-12-02T00:00:00Z', createdAt: '2026-11-18T05:00:00Z', note: null, invoice: { id: 'i9', number: 'CLOR/26-27/0042', status: 'ISSUED', total: 86533 }, ...o });
    api.opsSeatChanges.mockResolvedValue({ changes: [seat({}), seat({ id: 'c0', status: 'LAPSED', note: 'Not paid within the days to pay.', invoice: { id: 'i8', number: 'CLOR/26-27/0040', status: 'VOID', total: 43266 } })] });
    api.opsTakeBackSeats.mockResolvedValue({ ok: true });
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'What the customer added' })).toBeInTheDocument();
    expect(api.opsSeatChanges).toHaveBeenCalledWith('a1');
    expect(screen.getByText('Waiting to be paid')).toBeInTheDocument();
    expect(screen.getByText('Taken off, unpaid')).toBeInTheDocument();
    expect(screen.getByText('₹865.33')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Take back' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Take back' }));
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Added by mistake' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Take back' }).at(-1));
    await waitFor(() => expect(api.opsTakeBackSeats).toHaveBeenCalledWith('c1', 'Added by mistake'));
  });

  it('lists apps the customer added; Finance takes a paid one off, and takes back one waiting to be paid', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsSeatChanges.mockResolvedValue({
      changes: [
        { id: 'c2', kind: 'APP', appCode: 'payroll', appName: 'Payroll', status: 'OPEN', unit: 'EMPLOYEE', added: 12, fromQuantity: 0, toQuantity: 12, proratedAmount: 40000, dueAt: '2026-12-02T00:00:00Z', createdAt: '2026-11-18T05:00:00Z', note: null, invoice: { id: 'i10', number: 'CLOR/26-27/0051', status: 'ISSUED', total: 47200 } },
        { id: 'c1', kind: 'APP', appCode: 'people', appName: 'People', status: 'PAID', unit: 'EMPLOYEE', added: 25, fromQuantity: 0, toQuantity: 25, proratedAmount: 105000, dueAt: '2026-12-02T00:00:00Z', createdAt: '2026-11-17T05:00:00Z', note: null, invoice: { id: 'i9', number: 'CLOR/26-27/0050', status: 'PAID', total: 123900 } },
      ],
      addOns: [
        { id: 'a2', appCode: 'payroll', appName: 'Payroll', planName: 'Payroll Starter', unit: 'EMPLOYEE', quantity: 12, listAmount: 60000, since: '2026-11-18T05:00:00Z' },
        { id: 'a1', appCode: 'people', appName: 'People', planName: 'People Growth', unit: 'EMPLOYEE', quantity: 25, listAmount: 150000, since: '2026-11-17T05:00:00Z' },
      ],
    });
    api.opsEndAddOn.mockResolvedValue({ ok: true });
    render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Apps the customer added' })).toBeInTheDocument();
    expect(screen.getByText('People Growth')).toBeInTheDocument();
    expect(screen.getByText('₹1,500')).toBeInTheDocument();
    /* Payroll waits to be paid: it is taken back, not taken off. */
    expect(screen.getAllByRole('button', { name: 'Take off' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Take back' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Take off' }));
    expect(await screen.findByText(/People comes off .* plan now and stops renewing/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Moved to a bundle' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Take off' }).at(-1));
    await waitFor(() => expect(api.opsEndAddOn).toHaveBeenCalledWith('a1', 'Moved to a bundle'));
  });

  it('offers no Take back to a role that is not Finance', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsSeatChanges.mockResolvedValue({ changes: [{ id: 'c1', status: 'OPEN', unit: 'EMPLOYEE', added: 1, fromQuantity: 9, toQuantity: 10, proratedAmount: 100, dueAt: '2026-12-02T00:00:00Z', createdAt: '2026-11-18T05:00:00Z', note: null, invoice: null }] });
    render(<CustomerPage id="a1" tab="subscription" role="SUPPORT" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('1 employee more')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take back' })).toBeNull();
  });

  it('shows an empty Invoices and payments tab in plain words', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerPayments.mockResolvedValue({ invoices: [], payments: [] });
    render(<CustomerPage id="a1" tab="money" role="BILLING" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText(/No invoices yet\. One shows here when/)).toBeInTheDocument();
    expect(await screen.findByText(/No payment events yet/)).toBeInTheDocument();
    expect(screen.queryByText(/unpaid/)).toBeNull();
  });

  it('distinguishes a failed attempt from a paid invoice even when an older response says applied', async () => {
    api.opsAccount.mockResolvedValue(detail());
    const base = { gateway: 'razorpay', applied: true, at: '2026-12-10T19:00:00Z' };
    api.opsCustomerPayments.mockResolvedValue({ invoices: [], payments: [
      { ...base, id: 'failed', type: 'payment.failed' },
      { ...base, id: 'paid', type: 'payment_link.paid', what: 'Invoice paid online', result: 'Invoice paid' },
    ] });
    render(<CustomerPage id="a1" tab="money" role="READ_ONLY" back={() => {}} setTab={() => {}} />);
    const table = within(await screen.findByRole('table', { name: 'Payment events' }));
    expect(table.getByText('Attempt only')).toBeVisible();
    expect(table.getByText('Invoice paid')).toBeVisible();
    expect(table.queryByText('Applied')).toBeNull();
    expect(table.getAllByText(/11 Dec 2026.*IST/)).toHaveLength(2);
  });

  it('lists the account’s invoices from the filtered call, says what is unpaid, and opens one', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerPayments.mockResolvedValue({ invoices: [], payments: [{ id: 'p1', gateway: 'razorpay', type: 'payment.captured', applied: true, at: '2026-11-10T05:00:00Z' }] });
    const inv = (o) => ({ id: 'i1', number: 'CLOR/26-27/0042', accountId: 'a1', status: 'ISSUED', overdue: false, issueDate: '2026-11-01T00:00:00Z', dueDate: '2026-11-15T00:00:00Z', total: 118000, createdAt: '2026-11-01T00:00:00Z', ...o });
    api.opsInvoices.mockResolvedValue({
      invoices: [inv({ id: 'i3', number: null, status: 'DRAFT', issueDate: null, dueDate: null, total: 50000 }), inv({ id: 'i2', number: 'CLOR/26-27/0043', overdue: true, total: 236000 }), inv({}), inv({ id: 'i0', number: 'CLOR/26-27/0007', status: 'PAID', total: 99900 })],
      hasMore: false,
      /* The server's totals cover every account, so the page must not read them. */
      totals: { ISSUED: { count: 40, amount: 9999900 } },
    });
    const openLink = vi.fn();
    render(<CustomerPage id="a1" tab="money" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} openLink={openLink} />);
    const table = await screen.findByRole('table', { name: 'Invoices' });
    expect(api.opsInvoices).toHaveBeenCalledTimes(1);
    expect(api.opsInvoices).toHaveBeenCalledWith({ accountId: 'a1' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.cells[0].textContent)).toEqual(['Draft', 'CLOR/26-27/0043', 'CLOR/26-27/0042', 'CLOR/26-27/0007']);
    expect(rows[1]).toHaveTextContent('1 Nov 2026');
    expect(rows[1]).toHaveTextContent('15 Nov 2026');
    expect(rows[1]).toHaveTextContent('₹2,360');
    expect(within(rows[1]).getByText('Overdue')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Unpaid')).toBeInTheDocument();
    expect(within(rows[3]).getByText('Paid')).toBeInTheDocument();
    expect(screen.getByText('₹3,540 unpaid on 2 invoices; 1 overdue')).toBeInTheDocument();
    /* The same fetch feeds the line under the name. */
    expect(screen.getByText('₹3,540 unpaid')).toBeInTheDocument();
    /* The events come from their own request: waited for, not assumed to be in already. */
    expect(within(await screen.findByRole('table', { name: 'Payment events' })).getByText('Payment received')).toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'CLOR/26-27/0043' }));
    expect(openLink).toHaveBeenCalledWith({ page: 'invoices', id: 'i2' });
  });

  it('does not list a held payment as money to collect on an older service', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerPayments.mockResolvedValue({ invoices: [], payments: [] });
    api.opsInvoices.mockResolvedValue({ invoices: [{ id: 'i1', accountId: 'a1', number: 'INV-42', status: 'ISSUED', total: 118000, checkingPayment: true }] });
    render(<CustomerPage id="a1" tab="money" role="BILLING" back={vi.fn()} setTab={vi.fn()} openDemo={vi.fn()} />);
    const table = await screen.findByRole('table', { name: 'Invoices' });
    expect(within(table).getByText('Finance review')).toBeVisible();
    expect(screen.queryByText(/unpaid/i)).toBeNull();
  });

  it('says nothing about unpaid money when every invoice is paid, and keeps the page when invoices cannot be read', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerPayments.mockResolvedValue({ invoices: [], payments: [] });
    api.opsInvoices.mockResolvedValue({ invoices: [{ id: 'i0', number: 'CLOR/26-27/0007', status: 'PAID', overdue: false, issueDate: '2026-11-01T00:00:00Z', dueDate: null, total: 99900, createdAt: '2026-11-01T00:00:00Z' }], hasMore: false });
    const { unmount } = render(<CustomerPage id="a1" tab="money" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByRole('table', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.queryByText(/unpaid/)).toBeNull();
    unmount();
    api.opsInvoices.mockRejectedValue(new Error('Could not read invoices.'));
    render(<CustomerPage id="a1" tab="money" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('Could not read invoices.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rao Textiles' })).toBeInTheDocument();
  });

  it('lists the demo request on Requests and opens it', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerRequests.mockResolvedValue({ demoRequests: [{ id: 'd1', name: 'Asha Rao', company: 'Rao Textiles', email: 'asha@rao.in', status: 'ACCOUNT_CREATED', apps: ['people'], message: 'Pay 18 people', createdAt: '2026-11-01T00:00:00Z' }], support: [{ id: 't1', code: 'T-1004', subject: 'Payslip PDF blank', status: 'OPEN', priority: 'URGENT', createdAt: '2026-11-09T00:00:00Z' }] });
    const openDemo = vi.fn();
    const openLink = vi.fn();
    render(<CustomerPage id="a1" tab="requests" role="SALES" back={() => {}} setTab={() => {}} openDemo={openDemo} openLink={openLink} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Asha Rao, Rao Textiles' }));
    expect(openDemo).toHaveBeenCalledWith('d1');
    expect(screen.getByText(/With CLOR · Urgent/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'T-1004 Payslip PDF blank' }));
    expect(openLink).toHaveBeenCalledWith({ page: 'tickets', id: 't1' });
  });

  it('lets Support send a reset link, sign out everywhere and resend an invitation', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerUsers.mockResolvedValue({
      users: [{ userId: 'u1', name: 'Asha Rao', email: 'asha@rao.in', role: 'OWNER', status: 'active', lastLoginAt: null, authenticator: false, emailConfirmed: true, signedInOn: 2 }],
      invitations: [{ id: 'i1', email: 'ravi@rao.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2099-01-01', lastSentAt: '2026-11-01', sendCount: 1, expired: false }],
    });
    api.opsSendResetLink.mockResolvedValue({ sent: true, email: 'asha@rao.in' });
    api.opsSignOutEverywhere.mockResolvedValue({ sessionsEnded: 2 });
    api.opsResendInvitation.mockResolvedValue({ invitation: { id: 'i1', sendCount: 2, delivery: 'sent' } });
    render(<CustomerPage id="a1" tab="users" role="SUPPORT" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    const reason = (text) => fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: text } });

    fireEvent.click(await screen.findByRole('button', { name: 'Send reset link' }));
    reason('Locked out');
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
    await waitFor(() => expect(api.opsSendResetLink).toHaveBeenCalledWith('a1', 'u1', 'Locked out'));
    expect(notify.success).toHaveBeenCalledWith('Reset link sent to asha@rao.in. It works for 30 minutes.');

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    reason('Lost phone');
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign out everywhere' }).at(-1));
    await waitFor(() => expect(api.opsSignOutEverywhere).toHaveBeenCalledWith('a1', 'u1', 'Lost phone'));
    expect(notify.success).toHaveBeenCalledWith('Signed out on 2 devices.');

    fireEvent.click(await screen.findByRole('button', { name: 'Resend invite' }));
    reason('Never got it');
    fireEvent.click(screen.getAllByRole('button', { name: 'Resend invite' }).at(-1));
    await waitFor(() => expect(api.opsResendInvitation).toHaveBeenCalledWith('a1', 'i1', 'Never got it', 1));
    expect(await screen.findByText(/ravi@rao.in · Sent to the email service/)).toBeVisible();
  });

  it('lets Support unlock a locked-out user; only the owner may remove an authenticator', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerUsers.mockResolvedValue({
      users: [{ userId: 'u1', name: 'Asha Rao', email: 'asha@rao.in', role: 'OWNER', status: 'active', lastLoginAt: null, authenticator: true, emailConfirmed: true, signedInOn: 1, lockedUntil: '2099-01-01T00:00:00Z', wrongPasswords: 0 }],
      invitations: [],
    });
    api.opsUnlockUser.mockResolvedValue({ unlocked: true });
    api.opsResetAuthenticator.mockResolvedValue({ reset: true, sessionsEnded: 1, told: true });
    const reason = (text) => fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: text } });

    const { unmount } = render(<CustomerPage id="a1" tab="users" role="SUPPORT" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('Locked out', { selector: '.ws-pill' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove authenticator' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    reason('Owner rang');
    fireEvent.click(screen.getAllByRole('button', { name: 'Unlock' }).at(-1));
    await waitFor(() => expect(api.opsUnlockUser).toHaveBeenCalledWith('a1', 'u1', 'Owner rang'));
    expect(notify.success).toHaveBeenCalledWith('Asha Rao can sign in again.');
    unmount();

    render(<CustomerPage id="a1" tab="users" role="SUPER_ADMIN" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove authenticator' }));
    expect(screen.getByText(/checking it is really them/)).toBeInTheDocument();
    reason('Lost phone, called the number on file');
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove authenticator' }).at(-1));
    await waitFor(() => expect(api.opsResetAuthenticator).toHaveBeenCalledWith('a1', 'u1', 'Lost phone, called the number on file'));
    expect(notify.success).toHaveBeenCalledWith('Authenticator taken off. Signed out on 1 device; they were told by email.');
  });

  it('shows what the customer has connected, and lets Support send failed email again', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerConnections.mockResolvedValue({
      items: [
        { kind: 'Attendance reader', id: 'd1', name: 'Gate 1', state: 'offline', lastAt: '2026-11-01T00:00:00Z', error: null },
        { kind: 'Single sign-on', id: 's1', name: 'Google (OIDC)', state: 'error', lastAt: null, error: 'invalid_client' },
      ],
      credentials: [{ kind: 'API_KEY', status: 'ACTIVE', count: 2 }],
      emailsFailedThisWeek: 3, emailReview: { checkedAt: 123, version: 'review1' },
      webhooksFailedThisWeek: 0,
      openReaderAlerts: 1,
    });
    api.opsRetryEmails.mockResolvedValue({ tried: 3, sent: 2, stillFailing: 1 });
    render(<CustomerPage id="a1" tab="connections" role="SUPPORT" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
    expect(await screen.findByText('Gate 1')).toBeInTheDocument();
    expect(screen.getByText('2, 2 need a look')).toBeInTheDocument();
    expect(screen.getByText('Not heard from')).toBeInTheDocument();
    expect(screen.getByText(/invalid_client/)).toBeInTheDocument();
    expect(screen.getByText('API keys')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send failed emails again' }));
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Their server was down' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(api.opsRetryEmails).toHaveBeenCalledWith('a1', 'Their server was down', { checkedAt: 123, version: 'review1' }));
    expect(notify.error).toHaveBeenCalledWith('2 of 3 sent. 1 still failing. Check the Email log in Platform.');
  });

  it('shows the Timeline by day, hides sign-ins until asked, opens links and loads older events', async () => {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerActivity
      .mockResolvedValueOnce({
        lines: [
          { id: 'inv-1', kind: 'money', at: '2026-11-10T05:00:00Z', what: 'Invoice CLOR/26-27/0042 paid', amount: 118000, tone: 'good', link: { page: 'invoices', id: 'i1' } },
          { id: 'op-1', kind: 'clor', at: '2026-11-10T04:00:00Z', who: 'Ravi, CLOR', what: 'Extended a trial', detail: 'Needs a week' },
          { id: 'se-1', kind: 'sign-in', at: '2026-11-09T05:00:00Z', who: 'asha@rao.in', what: 'Signed in' },
        ],
        older: '2026-11-09T05:00:00Z',
        upcoming: [{ id: 'trial-end', at: '2026-11-20T00:00:00Z', what: 'Trial ends' }],
      })
      .mockResolvedValueOnce({ lines: [{ id: 'start', kind: 'account', at: '2026-10-01T05:00:00Z', what: 'Account created' }], older: null });
    const openLink = vi.fn();
    render(<CustomerPage id="a1" tab="activity" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} openLink={openLink} />);
    expect(await screen.findByText('Trial ends')).toBeInTheDocument();
    expect(screen.getByText('₹1,180')).toBeInTheDocument();
    expect(screen.queryByText('Signed in')).toBeNull();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } });
    expect(screen.getByText('Signed in')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'clor' } });
    expect(screen.queryByText('Invoice CLOR/26-27/0042 paid')).toBeNull();
    expect(screen.getByText(/Ravi, CLOR · Needs a week/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invoice CLOR/26-27/0042 paid' }));
    expect(openLink).toHaveBeenCalledWith({ page: 'invoices', id: 'i1' });
    fireEvent.click(screen.getByRole('button', { name: 'Show older events' }));
    expect(await screen.findByText('Account created')).toBeInTheDocument();
    expect(api.opsCustomerActivity).toHaveBeenLastCalledWith('a1', '2026-11-09T05:00:00Z');
    expect(screen.queryByRole('button', { name: 'Show older events' })).toBeNull();
  });

  it('moves between tabs', async () => {
    api.opsAccount.mockResolvedValue(detail());
    const setTab = vi.fn();
    render(<CustomerPage id="a1" tab="overview" role="READ_ONLY" back={() => {}} setTab={setTab} openDemo={() => {}} />);
    const tabs = await screen.findByRole('tablist');
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Subscription', 'Limits', 'Invoices and payments', 'Requests', 'Users', 'Connections', 'Support access', 'Notes', 'Timeline']);
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Users' }));
    expect(setTab).toHaveBeenCalledWith('users');
  });
});

it('opens the saved trial quote from Subscription and keeps a different plan an explicit choice', async () => {
  const openDemo = vi.fn();
  const trialQuote = { state: 'saved', validThrough: '2099-11-20', requestId: 'linked-request' };
  api.opsAccount.mockResolvedValue(detail({ trialQuote }));
  render(<CustomerPage id="a1" tab="subscription" role="BILLING" back={() => {}} setTab={() => {}} openDemo={openDemo} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review quote' }));
  expect(openDemo).toHaveBeenCalledWith('linked-request');
  expect(screen.getByRole('button', { name: 'Choose a different plan' })).toBeEnabled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('names the customer and explains a single failed message before a retry', async () => {
  api.opsAccount.mockResolvedValue(detail());
  api.opsCustomerConnections.mockResolvedValueOnce({
    items: [], credentials: [], emailsFailedThisWeek: 1, emailReview: { checkedAt: 123, version: 'first' },
    webhooksFailedThisWeek: 0, openReaderAlerts: 0,
  });
  render(<CustomerPage id="a1" tab="connections" role="SUPPORT" back={() => {}} setTab={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send failed emails again' }));
  expect(screen.getByText(/Rao Textiles had 1 failed email in the last 7 days. We’ll retry it once/)).toBeVisible();
  expect(api.opsRetryEmails).not.toHaveBeenCalled();
});

it('requires a new connection check before confirming a stale email retry', async () => {
  vi.useFakeTimers();
  try {
    api.opsAccount.mockResolvedValue(detail());
    api.opsCustomerConnections.mockResolvedValue({
      items: [], credentials: [], emailsFailedThisWeek: 2, emailReview: { checkedAt: 321, version: 'review2' }, webhooksFailedThisWeek: 0, openReaderAlerts: 0,
    });
    await act(async () => { render(<CustomerPage id="a1" tab="connections" role="SUPPORT" back={() => {}} setTab={() => {}} />); });
    fireEvent.click(screen.getByRole('button', { name: 'Send failed emails again' }));
    fireEvent.change(screen.getByPlaceholderText('One sentence, for the Staff audit log'), { target: { value: 'Office confirmed delivery is restored' } });
    expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
    expect(screen.getByText(/Close this window and refresh/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send again' })).toBeDisabled();
    expect(api.opsRetryEmails).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(api.opsCustomerConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Send failed emails again' })).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it.each([
  [{ status: 409 }, /This request sent nothing/],
  [{ network: true }, /could not confirm delivery/],
])('requires a fresh review after an email retry error %j', async (err, response) => {
  api.opsAccount.mockResolvedValue(detail());
  const data = { items: [], credentials: [], emailsFailedThisWeek: 51, webhooksFailedThisWeek: 0, openReaderAlerts: 0 };
  api.opsCustomerConnections.mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, emailReview: { checkedAt: 123, version: 'first' } })
    .mockResolvedValueOnce({ ...data, emailReview: { checkedAt: 456, version: 'second' } });
  api.opsRetryEmails.mockRejectedValueOnce(err);
  render(<CustomerPage id="a1" tab="connections" role="SUPPORT" back={() => {}} setTab={() => {}} />);
  const review = () => screen.findByRole('button', { name: 'Send failed emails again' });
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh connections' }));
  fireEvent.click(await review());
  expect(screen.getByText(/Rao Textiles had 51 failed emails.*50 most recent/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Customer confirmed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
  expect(await screen.findByText(response)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send again' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('button', { name: 'Send failed emails again' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }));
  expect(await review()).toBeEnabled();
  expect(api.opsRetryEmails).toHaveBeenCalledTimes(1);
});

it('lets Sales check the exact change and rejects malformed days without silently changing the amount', async () => {
  const subscription = { ...detail().subscription, trialVersion: '2026-12-01T00:00:00.000Z', trialEndsAt: '2099-11-19T20:00:00.000Z' };
  api.opsAccount.mockResolvedValue(detail({ subscription }));
  api.opsExtendTrial.mockResolvedValue({ trialEndsAt: '2099-11-26T20:00:00.000Z' });
  render(<CustomerPage id="a1" tab="subscription" role="SALES" back={() => {}} setTab={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Extend trial' }));
  expect(screen.getByText(/Current end · 20 Nov 2099/)).toBeInTheDocument();
  expect(screen.getByText(/customer can see your reason/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Time to finish setup' } });
  const submit = screen.getAllByRole('button', { name: 'Extend trial' }).pop();
  for (const value of ['-1', '100', '2.5', '1e1', '', '0', '91']) {
    fireEvent.change(screen.getByLabelText('Extra days'), { target: { value } });
    expect(screen.getByLabelText('Extra days')).toHaveValue(value);
    expect(submit).toBeDisabled();
  }
  fireEvent.click(screen.getByRole('button', { name: '+7 days' }));
  expect(screen.getByText(/Estimated end · 27 Nov 2099/)).toBeInTheDocument();
  fireEvent.click(submit);
  await waitFor(() => expect(api.opsExtendTrial).toHaveBeenCalledWith('a1', 7, 'Time to finish setup', {
    reviewedEnd: subscription.trialEndsAt, trialVersion: subscription.trialVersion,
  }));
  expect(notify.success).toHaveBeenCalledWith(expect.stringMatching(/27 Nov 2099.*IST/));
});

it.each([
  [{ network: true }, /Result unknown/],
  [{ status: 409 }, /may have been replaced or withdrawn/],
  [{ status: 404 }, /may have been replaced or withdrawn/],
])('refreshes an uncertain or changed invitation without sending again after %j', async (error, message) => {
  api.opsAccount.mockResolvedValue(detail());
  const records = { users: [], invitations: [{ id: 'i1', email: 'ravi@rao.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2099-01-01', lastSentAt: '2026-11-01', sendCount: 2, delivery: 'waiting' }] };
  api.opsCustomerUsers.mockResolvedValueOnce(records).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(records);
  api.opsResendInvitation.mockRejectedValue(error);
  render(<CustomerPage id="a1" tab="users" role="SUPPORT" back={() => {}} setTab={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Resend invite' }));
  expect(screen.getByText(/Check the owner’s signed-in request/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Owner requested replacement' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Resend invite' }).at(-1));
  expect(await screen.findByText(message)).toBeVisible();
  expect(await screen.findByText(/list may be out of date/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Resend invite' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh invitations' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Resend invite' })).toBeEnabled());
  expect(api.opsResendInvitation.mock.calls).toEqual([['a1', 'i1', 'Owner requested replacement', 2]]);
});

it('finds older invitations by address and expiry without giving a viewer resend rights', async () => {
  api.opsAccount.mockResolvedValue(detail());
  api.opsCustomerUsers.mockResolvedValue({ users: [], invitations: Array.from({ length: 12 }, (_, i) => ({
    id: 'invite' + i, email: 'staff' + i + '@example.test', accountRole: 'MEMBER', status: 'PENDING',
    expiresAt: '2099-01-01', lastSentAt: '2026-11-01', sendCount: 1, expired: i === 11,
  })) });
  render(<CustomerPage id="a1" tab="users" role="READ_ONLY" back={() => {}} setTab={() => {}} />);
  const search = await screen.findByLabelText('Find invitation by email');
  expect(screen.queryByText('staff11@example.test')).toBeNull();
  fireEvent.change(search, { target: { value: 'Staff11' } });
  expect(screen.getByText('staff11@example.test')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Invitation status'), { target: { value: 'waiting' } });
  expect(screen.getByText(/No matching invitations/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Invitation status'), { target: { value: 'expired' } });
  expect(screen.getByText('staff11@example.test')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByText('staff0@example.test')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Resend invite' })).toBeNull();
});

it('removes the previous invitation and address filter when Support loses access', async () => {
  api.opsAccount.mockResolvedValue(detail());
  api.opsCustomerUsers.mockResolvedValueOnce({ users: [], invitations: [
    { id: 'i1', email: 'ravi@rao.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2099-01-01', lastSentAt: '2026-11-01', sendCount: 1 },
  ] }).mockRejectedValueOnce({ status: 403 });
  render(<CustomerPage id="a1" tab="users" role="SUPPORT" back={() => {}} setTab={() => {}} />);
  fireEvent.change(await screen.findByLabelText('Find invitation by email'), { target: { value: 'ravi@rao.in' } });
  expect(screen.getByText('ravi@rao.in')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh invitations' }));
  await waitFor(() => expect(screen.queryByText('ravi@rao.in')).toBeNull());
  expect(screen.queryByLabelText('Find invitation by email')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Resend invite' })).toBeNull();
});

it('distinguishes reader contact from saved attendance for a read-only staff member', async () => {
  api.opsAccount.mockResolvedValue(detail());
  api.opsCustomerConnections.mockResolvedValue({
    items: [{ kind: 'Attendance reader', id: 'd1', name: 'Gate', state: 'ok', lastAt: '2026-12-27T01:00:00Z', error: null }],
    credentials: [], emailsFailedThisWeek: 0, webhooksFailedThisWeek: 0, openReaderAlerts: 1,
    attendanceAlerts: { total: 1, items: [{ id: 'w', kind: 'clock', reader: 'Gate', company: 'West depot', openedAt: '2026-12-24T19:00:00Z' }] },
  });
  render(<CustomerPage id="a1" tab="connections" role="READ_ONLY" back={() => {}} setTab={() => {}} openDemo={() => {}} />);
  expect(await screen.findByText('West depot')).toBeVisible();
  expect(screen.getByText('In contact')).toBeVisible();
  expect(screen.queryByText(/no issues reported/i)).toBeNull();
  fireEvent.click(screen.getByText('Reader time may be wrong'));
  expect(screen.getByText(/verify recorded shifts/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send failed emails again' })).toBeNull();
});

it('isolates unexpired invitation delivery problems and rechecks them without resending', async () => {
  api.opsAccount.mockResolvedValue(detail());
  const invitations = ['sent', 'waiting', 'unknown', 'stopped', 'stopped'].map((delivery, i) => ({
    id: 'mail-' + i, email: 'person' + i + '@example.test', accountRole: 'MEMBER', status: 'PENDING', sendCount: 1,
    delivery, expired: i === 4, expiresAt: '2099-01-01', lastSentAt: '2026-11-01',
  }));
  api.opsCustomerUsers.mockResolvedValueOnce({ users: [], invitations })
    .mockResolvedValue({ users: [], invitations: invitations.map(i => ({ ...i, delivery: 'sent' })) });
  render(<CustomerPage id="a1" tab="users" role="READ_ONLY" back={() => {}} setTab={() => {}} />);
  const filter = await screen.findByLabelText('Invitation status');
  expect(screen.getByRole('option', { name: 'Check email delivery (3)' })).toBeVisible();
  fireEvent.change(filter, { target: { value: 'delivery' } });
  expect(screen.getAllByText(/person\d@example.test/).map(n => n.textContent)).toEqual([
    'person3@example.test', 'person2@example.test', 'person1@example.test',
  ]);
  fireEvent.change(screen.getByLabelText('Find invitation by email'), { target: { value: 'person1' } });
  expect(screen.queryByText('person3@example.test')).toBeNull();
  expect(screen.queryByText('Resend invite')).toBeNull();
  fireEvent.click(screen.getByText('Refresh invitations'));
  expect(await screen.findByText(/No active invitations need a delivery check/)).toBeVisible();
  expect(api.opsResendInvitation).not.toHaveBeenCalled();
});
