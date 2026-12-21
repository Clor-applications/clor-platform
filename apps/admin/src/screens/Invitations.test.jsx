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
        { id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2026-11-01', lastSentAt: '2026-10-25', companies: [{ orgId: 'c2', name: 'Anand Exports' }] },
        { id: 'b', email: 'done@x.in', accountRole: 'MEMBER', status: 'ACCEPTED', acceptedAt: '2026-10-25', lastSentAt: '2026-10-24' },
      ],
    });
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    expect(screen.getByRole('row', { name: /open@x.in.*Anand Exports/ })).toBeInTheDocument();
    expect(screen.getByText('Invited')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Resend/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }));
    await waitFor(() => expect(api.revokeInvitation).toHaveBeenCalledWith('a'));
  });

  /* Round 60 pendinginvites A: one list of who has not joined, sent again one by one or all at once. */
  it('lists who has not joined yet and sends again to all of them', async () => {
    api.listInvitations.mockResolvedValue({
      invitations: [
        { id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2026-11-01', lastSentAt: '2026-10-25' },
        { id: 'b', email: 'late@x.in', accountRole: 'MEMBER', status: 'EXPIRED', lastSentAt: '2026-10-01' },
        { id: 'c', email: 'done@x.in', accountRole: 'MEMBER', status: 'ACCEPTED', acceptedAt: '2026-10-25', lastSentAt: '2026-10-24' },
      ],
    });
    api.resendInvitation.mockResolvedValue({});
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    expect(screen.getByText(/Invited 25 Oct 2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Not joined yet/ }));
    expect(screen.queryByText('done@x.in')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send again to all 2' }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Sent again to 2 people.')).toBeInTheDocument();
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
    expect(screen.getByText('expired@example.test')).toBeInTheDocument();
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
    expect(screen.getByText('kiran@x.in')).toBeInTheDocument();
  });

  /* Audit 21 Nov 2026: Withdraw went through on one click. */
  it('asks before withdrawing, and leaves the invitation alone on No', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [{ id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2026-11-01', lastSentAt: '2026-10-25' }] });
    ask.confirmDialog.mockResolvedValueOnce(false);
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }));
    await waitFor(() => expect(ask.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Withdraw the invitation to open@x.in?', message: 'Their link stops working; you can invite them again.', tone: 'danger' })));
    expect(api.revokeInvitation).not.toHaveBeenCalled();
  });

  it('holds a row while its resend is out', async () => {
    api.listInvitations.mockResolvedValue({ invitations: [{ id: 'a', email: 'open@x.in', accountRole: 'MEMBER', status: 'PENDING', expiresAt: '2026-11-01', lastSentAt: '2026-10-25' }] });
    api.resendInvitation.mockImplementation(() => new Promise(() => {}));
    render(<Invitations tenant={tenant} companies={companies} />);
    await screen.findByText('open@x.in');
    fireEvent.click(screen.getByRole('button', { name: /^Resend$/ }));
    expect(await screen.findByRole('button', { name: /Sending…/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Withdraw/ })).toBeDisabled();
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
