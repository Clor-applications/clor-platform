import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { listInvitations: vi.fn(), createInvitation: vi.fn(), resendInvitation: vi.fn(), revokeInvitation: vi.fn() };
vi.mock('@platform/admin/account', () => ({
  listInvitations: (...a) => api.listInvitations(...a),
  createInvitation: (...a) => api.createInvitation(...a),
  resendInvitation: (...a) => api.resendInvitation(...a),
  revokeInvitation: (...a) => api.revokeInvitation(...a),
}));

const roles = { listRoles: vi.fn(), listBranches: vi.fn() };
vi.mock('@platform/admin/admin', () => ({ listRoles: (...a) => roles.listRoles(...a), listBranches: (...a) => roles.listBranches(...a) }));

const ask = vi.hoisted(() => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: (...a) => ask.confirmDialog(...a), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import Invitations from './Invitations';
import { accessPreview } from './useInvitationForm';

const tenant = { id: 'c1', name: 'Anand Traders', accountId: 'A' };
const companies = [tenant, { id: 'c2', name: 'Anand Exports', accountId: 'A' }];

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listInvitations.mockResolvedValue({ invitations: [] });
  api.createInvitation.mockResolvedValue({ invitation: { id: 'i1' }, seatWarning: null });
  ask.confirmDialog.mockReset().mockResolvedValue(true);
  roles.listRoles.mockReset();
  roles.listBranches.mockReset();
  roles.listRoles.mockResolvedValue({ roles: [{ id: 'r1', name: 'Accountant' }, { id: 'r2', name: 'Store keeper' }] });
});

/* W-3: the inviter reads what the person will get before sending (the spec's access preview). */
describe('Workspace → Invitations', () => {
  it('retries a failed branch check and previews only active branches for the open company', async () => {
    roles.listBranches.mockRejectedValueOnce(Error()).mockResolvedValue({ branches: [
      { id: 'main', branchName: 'Head office' }, { id: 'east', branchName: 'East office' }, { id: 'closed', branchName: 'Retired', isActive: false },
    ] });
    api.createInvitation.mockResolvedValue({ alreadyPending: true });
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: /Invite people/ }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'meera@example.test' } });
    fireEvent.click(screen.getByLabelText('Anand Exports'));
    fireEvent.click(screen.getByLabelText('Choose specific branches'));
    const submit = screen.getByRole('button', { name: /Send invitation/ });
    expect(submit).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    const east = await screen.findByLabelText('East office');
    expect(screen.queryByLabelText('Retired')).toBeNull();
    expect(submit).toBeDisabled();
    fireEvent.click(east);
    expect(screen.getByText(/Branches in Anand Traders: East office/)).toBeVisible();
    fireEvent.click(submit);
    expect(await screen.findByText(/already pending/)).toBeVisible();
    expect(api.createInvitation).toHaveBeenCalledWith({
      email: 'meera@example.test', accountRole: 'MEMBER', grants: [{ orgId: 'c1', branchIds: ['east'] }, { orgId: 'c2' }],
    });
  });

  it('says in plain words what the person will get', () => {
    expect(accessPreview({ role: 'MEMBER', companyNames: ['Anand Traders'] })).toBe('Joins as member in Anand Traders. App access comes from roles.');
  });

  it('sends the email, role and chosen companies, and lists what was sent', async () => {
    render(<Invitations tenant={tenant} companies={companies} accountName="Anand Group" />);
    expect(await screen.findByText(/No invitations yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Invite people/ }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'priya@x.in' } });
    fireEvent.change(screen.getByLabelText('Account role'), { target: { value: 'ADMIN' } });
    fireEvent.click(screen.getByLabelText('Anand Exports'));
    expect(screen.getByText(/Joins as administrator in Anand Traders, Anand Exports/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Send invitation/ }));
    await waitFor(() =>
      expect(api.createInvitation).toHaveBeenCalledWith({ email: 'priya@x.in', accountRole: 'ADMIN', grants: [{ orgId: 'c1' }, { orgId: 'c2' }] })
    );
    expect(await screen.findByText('Invitation sent to priya@x.in.')).toBeInTheDocument();
  });

  /* The person can work from the first sign-in: the role in the open company goes with the invitation. */
  it('sends a starting role for the open company, and says so before sending', async () => {
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: /Invite people/ }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ravi@x.in' } });
    const role = await screen.findByLabelText('Role in Anand Traders');
    expect(screen.getByText(/open no app until somebody gives one/)).toBeInTheDocument();
    fireEvent.change(role, { target: { value: 'r1' } });
    expect(screen.getByText(/Works as Accountant in Anand Traders from the first sign-in/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Send invitation/ }));
    await waitFor(() => expect(api.createInvitation).toHaveBeenCalledWith({ email: 'ravi@x.in', accountRole: 'MEMBER', grants: [{ orgId: 'c1', roleIds: ['r1'] }] }));
    expect(roles.listRoles).toHaveBeenCalledWith('c1');
  });

  it('offers resend and withdraw only while an invitation is open', async () => {
    api.listInvitations.mockResolvedValue({
      invitations: [
        { id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', sendCount: 1, expiresAt: '2026-11-01', lastSentAt: '2026-10-25', companies: [{ orgId: 'c2', name: 'Anand Exports' }] },
        { id: 'b', email: 'done@x.in', accountRole: 'MEMBER', status: 'ACCEPTED', acceptedAt: '2026-10-25', lastSentAt: '2026-10-24' },
      ],
    });
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    expect(screen.getByRole('row', { name: /open@x.in.*Anand Exports/ })).toBeInTheDocument();
    expect(screen.getByText('Invited')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Resend/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }));
    await waitFor(() => expect(api.revokeInvitation).toHaveBeenCalledWith('a', 1));
    expect(ask.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringMatching(/Anand Exports.*Member.*Request 1.*IST.*link stops working/i),
    }));
  });

  /* Round 60 pendinginvites A: one list of who has not joined, sent again one by one or all at once. */
  it('lists who has not joined yet and sends again to all of them', async () => {
    api.listInvitations.mockResolvedValue({
      invitations: [
        { id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', sendCount: 1, expiresAt: '2026-11-01', lastSentAt: '2026-10-25' },
        { id: 'b', email: 'late@x.in', accountRole: 'MEMBER', status: 'EXPIRED', sendCount: 2, lastSentAt: '2026-10-01' },
        { id: 'c', email: 'done@x.in', accountRole: 'MEMBER', status: 'ACCEPTED', acceptedAt: '2026-10-25', lastSentAt: '2026-10-24' },
      ],
    });
    api.resendInvitation.mockImplementation((id, count) => Promise.resolve({ invitation: { id, sendCount: count + 1, delivery: 'sent' } }));
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    expect(screen.getByText(/Invited 25 Oct 2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Not joined yet/ }));
    expect(screen.queryByText('done@x.in')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Review 2 recipients' }));
    expect(api.listInvitations).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'open', page: 1 }));
    expect(api.resendInvitation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send 2 new links' }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledTimes(2));
    expect(api.resendInvitation.mock.calls).toEqual([['a', 1], ['b', 2]]);
    expect(await screen.findByText(/2 sent to the email service/)).toBeInTheDocument();
  });

  it('opens the pending list from Home and can show the full invitation history', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [
      { id: 'open', email: 'open@example.test', accountRole: 'MEMBER', status: 'PENDING' },
      { id: 'old', email: 'expired@example.test', accountRole: 'MEMBER', status: 'EXPIRED' },
    ] });
    render(<Invitations tenant={tenant} companies={companies} params={{ status: 'PENDING' }} />);
    expect(await screen.findByText('open@example.test')).toBeInTheDocument();
    expect(screen.queryByText('expired@example.test')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all invitations' }));
    expect(await screen.findByText('expired@example.test')).toBeInTheDocument();
  });

  it('opened from search on one address: shows that invitation alone until "Show all"', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [
      { id: 'v1', email: 'meera@x.in', accountRole: 'MEMBER', status: 'PENDING', createdAt: '2026-11-18T06:00:00Z', expiresAt: '2026-11-25T06:00:00Z' },
      { id: 'v2', email: 'kiran@x.in', accountRole: 'MEMBER', status: 'PENDING', createdAt: '2026-11-18T06:00:00Z', expiresAt: '2026-11-25T06:00:00Z' },
    ] });
    render(<Invitations tenant={tenant} companies={companies} params={{ email: 'Meera@x.in' }} />);
    expect(await screen.findByText('Showing meera@x.in only.', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText('kiran@x.in')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText('kiran@x.in')).toBeInTheDocument();
  });

  /* Audit 21 Nov 2026: Withdraw went through on one click. */
  it('asks before withdrawing, and leaves the invitation alone on No', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [{ id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', sendCount: 1, expiresAt: '2026-11-01', lastSentAt: '2026-10-25' }] });
    ask.confirmDialog.mockResolvedValueOnce(false);
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }));
    await waitFor(() => expect(ask.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Withdraw the invitation to open@x.in?', message: expect.stringMatching(/link stops working/i), tone: 'danger' })));
    expect(api.revokeInvitation).not.toHaveBeenCalled();
  });

  it('requires a new review after Support replaced a link while the withdrawal dialog was open', async () => {
    const row = { id: 'a', email: 'check@example.org', accountRole: 'MEMBER', status: 'PENDING',
      sendCount: 1, lastSentAt: '2026-12-01T09:00:00Z' };
    api.listInvitations.mockResolvedValueOnce({ invitations: [row] })
      .mockResolvedValue({ invitations: [{ ...row, sendCount: 2 }] });
    api.revokeInvitation.mockRejectedValueOnce({ status: 409, code: 'INVITATION_CHANGED' })
      .mockResolvedValueOnce({ revoked: true, id: 'a', sendCount: 2 });
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed.*latest request/i);
    expect(api.revokeInvitation).toHaveBeenCalledExactlyOnceWith('a', 1);
    expect(api.resendInvitation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await screen.findByText(/Withdrew the invitation/);
    expect(ask.confirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({ message: expect.stringMatching(/Request 2/) }));
    expect(api.revokeInvitation).toHaveBeenLastCalledWith('a', 2);
  });

  it('reads history after a lost reply without repeating the withdrawal or guessing about a new invitation', async () => {
    const row = { id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 2 };
    api.listInvitations.mockResolvedValueOnce({ invitations: [row] }).mockResolvedValue({ invitations: [
      { ...row, id: 'b', sendCount: 1 }, { ...row, status: 'REVOKED' },
    ] });
    api.revokeInvitation.mockRejectedValueOnce(new Error('reply lost'));
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByText(/reviewed link is withdrawn/i)).toHaveTextContent(/separate invitation/i);
    expect(screen.getAllByRole('button', { name: 'Withdraw' })).toHaveLength(1);
    expect(api.revokeInvitation).toHaveBeenCalledExactlyOnceWith('a', 2);
    expect(api.listInvitations).toHaveBeenCalledTimes(2);
  });

  it('explains that the administrator must check existing access when a person joined during review', async () => {
    const row = { id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 2 };
    api.listInvitations.mockResolvedValueOnce({ invitations: [row] })
      .mockResolvedValue({ invitations: [{ ...row, status: 'ACCEPTED' }] });
    api.revokeInvitation.mockRejectedValue({ status: 409, code: 'ALREADY_ACCEPTED' });
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/joined.*Members/);
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });

  it('gives a way back to history if the pending list no longer contains the reviewed request', async () => {
    const row = { id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 2 };
    api.listInvitations.mockResolvedValueOnce({ invitations: [row] }).mockResolvedValueOnce({ invitations: [] })
      .mockResolvedValue({ invitations: [{ ...row, status: 'REVOKED' }] });
    api.revokeInvitation.mockResolvedValueOnce({ revoked: true, id: 'a', sendCount: 1 });
    render(<Invitations tenant={tenant} params={{ status: 'PENDING' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/show all invitations.*search by email/i);
    expect(screen.queryByText(/Withdrew the invitation/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all invitations' }));
    expect(await screen.findByRole('row', { name: /check@example.org/ })).toHaveTextContent('Withdrawn');
    expect(api.revokeInvitation).toHaveBeenCalledTimes(1);
  });

  it('hides addresses and actions immediately when withdrawal reports lost access', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [{ id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 1 }] });
    api.revokeInvitation.mockRejectedValueOnce({ status: 403 });
    render(<Invitations tenant={tenant} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await screen.findByText(/Access changed/);
    expect(screen.queryByText('check@example.org')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
    expect(api.listInvitations).toHaveBeenCalledTimes(1);
  });

  it('never submits a review from an account the administrator has left', async () => {
    let finish;
    ask.confirmDialog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    api.listInvitations.mockResolvedValueOnce({ invitations: [{ id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 1 }] });
    const { rerender } = render(<Invitations tenant={tenant} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    rerender(<Invitations tenant={{ ...tenant, accountId: 'B', id: 'c3' }} />);
    finish(true);
    await screen.findByRole('button', { name: 'Refresh invitations' });
    expect(api.revokeInvitation).not.toHaveBeenCalled();
  });

  it('keeps stale actions disabled if a lost reply cannot be checked', async () => {
    api.listInvitations.mockResolvedValueOnce({ invitations: [{ id: 'a', email: 'check@example.org', status: 'PENDING', sendCount: 1 }] })
      .mockRejectedValueOnce(Error());
    api.revokeInvitation.mockRejectedValueOnce(Error());
    render(<Invitations tenant={tenant} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await screen.findByText(/list may be out of date/i);
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
    expect(api.revokeInvitation).toHaveBeenCalledTimes(1);
  });

  it('holds a row while its resend is out', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [{ id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', sendCount: 1, expiresAt: '2026-11-01', lastSentAt: '2026-10-25' }] });
    api.resendInvitation.mockImplementation(() => new Promise(() => {}));
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    fireEvent.click(screen.getByRole('button', { name: /^Resend$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 new link' }));
    expect(await screen.findByText('Sending 1 of 1…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  });

  it('a failed load offers a retry instead of "No invitations yet"', async () => {
    api.listInvitations.mockRejectedValueOnce(new Error('down'));
    render(<Invitations tenant={tenant} companies={companies} />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/No invitations yet/)).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText(/No invitations yet/)).toBeInTheDocument();
  });

  it('says why Send is off', async () => {
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText(/No invitations yet/);
    fireEvent.click(screen.getByRole('button', { name: /Invite people/ }));
    const send = screen.getByRole('button', { name: /Send invitation/ });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription('Enter their email address to send the invitation.');
  });
});

it('retains the branch through a role retry and blocks an administrator role with a branch restriction', async () => {
  roles.listBranches.mockResolvedValue({ branches: [{ id: 'east', branchName: 'East office' }] });
  roles.listRoles.mockRejectedValueOnce(Error()).mockResolvedValue({ roles: [
    { id: 'a', roleType: 'ADMIN', name: 'Administrator' },
    { id: 'hr', name: 'HR User', permissions: [{ allowed: true, permission: { module: 'PEOPLE' } }] },
  ] });
  render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: /Invite people/ }));
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'hr@example.test' } });
  fireEvent.click(screen.getByLabelText('Choose specific branches'));
  fireEvent.click(await screen.findByLabelText('East office'));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry roles' }));
  const role = await screen.findByLabelText('Role in Anand Traders');
  fireEvent.change(role, { target: { value: 'a' } });
  const submit = screen.getByRole('button', { name: /Send invitation/ });
  expect(submit).toBeDisabled();
  expect(screen.getByText(/Company administrators can use every branch/)).toBeVisible();
  fireEvent.change(role, { target: { value: 'hr' } });
  expect(screen.getByText(/cover employees across the company/)).toBeVisible();
  expect(screen.getByLabelText('East office')).toBeChecked();
  fireEvent.click(submit);
  await waitFor(() => expect(api.createInvitation).toHaveBeenCalledWith({
    email: 'hr@example.test', accountRole: 'MEMBER', grants: [{ orgId: tenant.id, branchIds: ['east'], roleIds: ['hr'] }],
  }));
});

const waiting = ['first', 'second', 'third'].map((id, i) => ({
  id, email: id + '@example.test', status: 'PENDING', accountRole: 'MEMBER', sendCount: i + 1,
  companies: [{ orgId: tenant.id, name: tenant.name }], delivery: 'waiting',
}));

it('never includes hidden recipients from an address search or expands a missing match', async () => {
  api.listInvitations.mockResolvedValue({ invitations: waiting });
  api.resendInvitation.mockResolvedValue({ invitation: { id: 'second', sendCount: 3, delivery: 'waiting' } });
  const view = render(<Invitations tenant={tenant} companies={companies} params={{ email: waiting[1].email }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Resend' }));
  expect(screen.queryByText(/first@example/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Review 3/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 new link' }));
  expect(await screen.findByText(/second@example.test · Delivery pending/)).toBeInTheDocument();
  expect(api.resendInvitation.mock.calls).toEqual([['second', 2]]);
  view.unmount();
  render(<Invitations tenant={tenant} companies={companies} params={{ email: 'elsewhere@example.test' }} />);
  expect(await screen.findByText(/No matching invitations/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Review|Resend/ })).toBeNull();
});

it('respects exclusions and stops the batch on a lost reply, keeping the list locked if refresh fails', async () => {
  api.listInvitations.mockResolvedValueOnce({ invitations: waiting }).mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ invitations: waiting });
  api.resendInvitation.mockRejectedValue({ network: true });
  render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review 3 recipients' }));
  fireEvent.click(screen.getByLabelText('Send to first@example.test'));
  fireEvent.click(screen.getByRole('button', { name: 'Send 2 new links' }));
  expect(await screen.findByText(/second@example.test · Result unknown/)).toBeVisible();
  expect(screen.getByText(/1 skipped/)).toBeVisible();
  expect(api.resendInvitation.mock.calls).toEqual([['second', 2]]);
  expect(await screen.findByText(/list may be out of date/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review 3 recipients' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh invitations' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review 3 recipients' })).toBeEnabled());
  expect(api.resendInvitation).toHaveBeenCalledTimes(1);
});

it('stops after the current person when asked and keeps a changed invitation out of the success count', async () => {
  let reject;
  api.listInvitations.mockResolvedValue({ invitations: waiting });
  api.resendInvitation.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review 3 recipients' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send 3 new links' }));
  fireEvent.click(screen.getByRole('button', { name: 'Stop after this email' }));
  reject({ status: 409 });
  expect(await screen.findByText(/0 sent to the email service. 2 skipped/)).toBeVisible();
  expect(screen.getByText(/first@example.test · The invitation or access changed/)).toBeVisible();
  expect(api.resendInvitation).toHaveBeenCalledTimes(1);
});

it('stops a recipient batch if the company or account changes before the current email returns', async () => {
  let finish;
  api.listInvitations.mockResolvedValueOnce({ invitations: waiting }).mockResolvedValue({ invitations: [] });
  api.resendInvitation.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review 3 recipients' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send 3 new links' }));
  view.rerender(<Invitations tenant={{ id: 'other', accountId: 'B' }} />);
  finish({ invitation: { id: 'first', sendCount: 2, delivery: 'sent' } });
  await screen.findByText('No invitations yet.');
  expect(api.resendInvitation.mock.calls).toEqual([['first', 1]]);
  expect(screen.queryByText(/first@example/)).toBeNull();
});

it('keeps a queued invitation out of the delivered count', async () => {
  api.listInvitations.mockResolvedValue({ invitations: waiting.slice(0, 1) });
  api.resendInvitation.mockResolvedValue({ invitation: { id: 'first', sendCount: 2, delivery: 'waiting' } });
  render(<Invitations tenant={tenant} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Resend' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 new link' }));
  expect(await screen.findByText(/0 sent to the email service/)).toBeVisible();
  expect(screen.getByText(/first@example.test · Delivery pending/)).toBeVisible();
});

it('limits a review to its page and starts a fresh search on page one', async () => {
  const counts = { PENDING: 29, EXPIRED: 1, ACCEPTED: 0, REVOKED: 0 };
  api.listInvitations.mockResolvedValueOnce({ invitations: waiting.slice(0, 2), counts, page: 1, total: 30 })
    .mockResolvedValueOnce({ invitations: waiting.slice(2), counts, page: 2, total: 30 })
    .mockResolvedValueOnce({ invitations: waiting.slice(1, 2), total: 1, page: 1 })
    .mockResolvedValue({ invitations: waiting });
  render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review 2 recipients on this page' }));
  expect(screen.getByRole('button', { name: 'Send 2 new links' })).toBeEnabled();
  expect(screen.queryByText(/third@example/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
  expect(await screen.findByText(waiting[2].email)).toBeVisible();
  expect(screen.getByText('Page 2 of 2')).toHaveFocus();
  expect(api.listInvitations).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 25 }));
  fireEvent.change(screen.getByLabelText('Search invitations by email'), { target: { value: '  SeConD ' } });
  expect(screen.getByRole('button', { name: 'Resend' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText(waiting[1].email)).toBeVisible();
  expect(api.listInvitations).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, q: 'second' }));
  expect(screen.queryByText(waiting[2].email)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(await screen.findByText(waiting[0].email)).toBeVisible();
  expect(api.resendInvitation).not.toHaveBeenCalled();
});

it('removes addresses and actions after a refused refresh', async () => {
  api.listInvitations.mockResolvedValueOnce({ invitations: waiting }).mockRejectedValueOnce({ status: 403 });
  render(<Invitations tenant={tenant} companies={companies} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh invitations' }));
  expect(await screen.findByText(/Couldn’t load invitations/)).toBeVisible();
  expect(screen.queryByText(waiting[0].email)).toBeNull();
  expect(screen.queryByRole('button', { name: /Resend|Review|Invite people|Import invitations/ })).toBeNull();
  expect(screen.queryByLabelText('Search invitations by email')).toBeNull();
});

describe('Changing an invitation', () => {
  const current = {
    ...waiting[0], lastSentAt: '2026-12-22T09:00:00Z',
    grants: [{ orgId: tenant.id, roleIds: ['r1'], branchIds: ['east'], roleScope: 'branches' }],
  };
  async function start(record = current, error = { status: 409, code: 'INVITATION_REVIEW_REQUIRED' }) {
    api.listInvitations.mockResolvedValueOnce({ invitations: [] }).mockResolvedValue({ invitations: [record], total: 1 });
    api.createInvitation.mockRejectedValueOnce(error);
    render(<Invitations tenant={tenant} companies={companies} />);
    fireEvent.click(await screen.findByRole('button', { name: /Invite people/ }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: current.email } });
    fireEvent.change(screen.getByLabelText('Account role'), { target: { value: 'ADMIN' } });
    fireEvent.click(screen.getByRole('button', { name: /Send invitation/ }));
  }

  it('compares the existing role and branch limit before replacing just the reviewed link', async () => {
    roles.listBranches.mockResolvedValue({ branches: [{ id: 'east', branchName: 'East office' }] });
    await start();
    const replace = await screen.findByRole('button', { name: 'Replace invitation' });
    expect(screen.getByText('Review the existing invitation')).toHaveFocus();
    expect(screen.getByText(/Accountant · Role limited to selected branches/)).toBeVisible();
    expect(await screen.findByText('East office')).toBeVisible();
    expect(screen.getByText(/Joins as administrator/)).toBeVisible();
    expect(screen.getByText(/Replacing cancels the previous link/)).toBeVisible();
    expect(api.createInvitation).toHaveBeenCalledTimes(1);
    expect(api.listInvitations).toHaveBeenLastCalledWith({ email: current.email, view: 'open', page: 1, pageSize: 1 });
    fireEvent.click(replace);
    await waitFor(() => expect(screen.queryByText('Proposed access')).toBeNull());
    expect(api.createInvitation).toHaveBeenLastCalledWith({
      email: current.email, accountRole: 'ADMIN', grants: [{ orgId: tenant.id }], replace: { id: current.id, sendCount: 1 },
    });
  });

  it('keeps the draft and requires a new review after an intervening change', async () => {
    await start({ ...current, status: 'EXPIRED' });
    const replace = await screen.findByRole('button', { name: 'Replace invitation' });
    expect(screen.getByText('Link expired.')).toBeVisible();
    api.createInvitation.mockRejectedValueOnce({ status: 409, code: 'INVITATION_CHANGED' });
    fireEvent.click(replace);
    expect(await screen.findByText(/changed during review/)).toBeVisible();
    expect(screen.queryByText('Replace invitation')).toBeNull();
    fireEvent.click(screen.getByText('Back to edit'));
    expect(screen.getByLabelText('Email address')).toHaveValue(current.email);
    expect(screen.getByLabelText('Account role')).toHaveValue('ADMIN');
    expect(api.createInvitation).toHaveBeenCalledTimes(2);
  });

  it('checks a lost reply without another email and clears old details on access loss', async () => {
    await start({ ...current, status: 'ACCEPTED' }, { status: 502 });
    const check = await screen.findByRole('button', { name: 'Check latest invitation' });
    api.listInvitations.mockRejectedValueOnce(Error());
    fireEvent.click(check);
    expect(await screen.findByText(/Could not check the latest/)).toBeVisible();
    fireEvent.click(check);
    expect(await screen.findByText(/They have joined/)).toBeVisible();
    expect(api.listInvitations).toHaveBeenLastCalledWith({ email: current.email, view: 'all', page: 1, pageSize: 1 });
    api.listInvitations.mockRejectedValueOnce({ status: 403 });
    fireEvent.click(check);
    expect(await screen.findByText(/no longer have access/)).toBeVisible();
    expect(screen.queryByText(/They have joined/)).toBeNull();
    expect(api.createInvitation).toHaveBeenCalledTimes(1);
  });

  it('rejects a lookup that returned another person', async () => {
    await start(waiting[1]);
    expect(await screen.findByText(/Could not check the latest/)).toBeVisible();
    expect(screen.queryByText('Replace invitation')).toBeNull();
    expect(screen.queryByText(waiting[1].email)).toBeNull();
    expect(api.createInvitation).toHaveBeenCalledTimes(1);
  });
});

it('keeps focus on an invitation search started while a page is arriving', async () => {
  let finish;
  api.listInvitations.mockResolvedValueOnce({ invitations: waiting.slice(0, 2), page: 1, total: 30 })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<Invitations tenant={tenant} companies={companies} />);
  const next = await screen.findByRole('button', { name: 'Next page' });
  next.focus();
  fireEvent.click(next);
  const search = screen.getByLabelText('Search invitations by email');
  search.focus();
  fireEvent.change(search, { target: { value: 'first' } });
  finish({ invitations: waiting.slice(2), page: 2, total: 30 });
  await screen.findByText('Page 2 of 2');
  expect(search).toHaveFocus();
  expect(search).toHaveValue('first');
  expect(screen.getByRole('button', { name: 'Resend' })).toBeDisabled();
});

it('rechecks the current company email queue without sending and can return to account history', async () => {
  api.listInvitations.mockResolvedValueOnce({ invitations: [{ id: 'one', email: 'new@example.test', status: 'PENDING', delivery: 'stopped',
    companies: [{ orgId: tenant.id, name: tenant.name }] },
    { id: 'two', email: 'queued@example.test', status: 'PENDING', delivery: 'waiting', companies: [{ orgId: tenant.id, name: tenant.name }] },
    { id: 'three', email: 'other@example.test', status: 'PENDING', delivery: 'stopped', companies: [{ orgId: 'c2', name: 'Other' }] }] });
  render(<Invitations tenant={tenant} params={{ status: 'DELIVERY' }} />);
  expect(await screen.findByText(/Email stopped/)).toBeVisible();
  expect(screen.getByText('queued@example.test')).toBeVisible();
  expect(screen.queryByText('other@example.test')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Resend' })).toHaveLength(1);
  expect(api.listInvitations).toHaveBeenCalledWith(expect.objectContaining({ view: 'delivery' }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh invitations' }));
  expect(await screen.findByText(/No invitation emails need checking/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Show all invitations' }));
  await waitFor(() => expect(api.listInvitations).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'all' })));
  expect(api.createInvitation).not.toHaveBeenCalled();
  expect(api.resendInvitation).not.toHaveBeenCalled();
});
