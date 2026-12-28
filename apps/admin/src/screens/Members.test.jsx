import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const csv = vi.hoisted(() => vi.fn());
vi.mock('@ui/utils/csv', async original => ({ ...await original(), downloadCsv: csv }));
const api = vi.hoisted(() => ({ accountPeople: vi.fn(), createInvitation: vi.fn(), memberAccess: vi.fn(), suspendMember: vi.fn(), reinstateMember: vi.fn(), removeMemberFromCompany: vi.fn(), setAccountRole: vi.fn(), signOutMember: vi.fn() }));
vi.mock('@platform/admin/account', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
const companyApi = vi.hoisted(() => ({
  createUser: vi.fn(), updateUser: vi.fn(), assignUserRole: vi.fn(), listRoles: vi.fn(), listUsers: vi.fn(), listBranches: vi.fn(), listWarehouses: vi.fn(),
  reviewUserPrimaryRole: vi.fn(), setUserPrimaryRole: vi.fn(), getUserBranches: vi.fn(), assignUserBranches: vi.fn(),
  getUserAccess: vi.fn(), setUserAccess: vi.fn(), changeUserPassword: vi.fn(),
  getLeaving: vi.fn(), markUserLeft: vi.fn(), reactivateUser: vi.fn(), deleteUser: vi.fn(),
}));
vi.mock('@platform/admin/admin', async (original) => ({
  ...await original(),
  ...companyApi,
}));
vi.mock('@ui/permissions/usePermissions', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@ui/permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: (key) => key === 'branches' }) }));
vi.mock('@ui/permissions/ActionGuard', () => ({ PermissionButton: ({ permission: _permission, ...props }) => <button {...props} /> }));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn(async () => true), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@ui/components/ui/Drawer', () => ({ default: ({ open, title, description, children }) => (open ? <div role="dialog" aria-label={title}>{description && <p>{description}</p>}{children}</div> : null) }));

import Members from './Members';
import { filterMembers } from './memberFilters';

const DIR = {
  reach: 'account',
  companies: [{ orgId: 'c1', name: 'Anand Traders' }, { orgId: 'c2', name: 'Anand Exports' }],
  people: [
    { userId: 'u1', home: 'own', name: 'Rohit', email: 'rohit@x.in', accountRole: 'OWNER', status: 'ACTIVE', authenticator: false, companies: [{ orgId: 'c1', name: 'Anand Traders', apps: ['accounting', 'payroll'], roles: [{ id: 'r1', name: 'Owner', branchId: null }] }] },
    { userId: 'u2', home: 'own', code: 'EMP-204', name: 'Kavya', email: 'kavya@x.in', authenticator: false, accountRole: 'MEMBER', status: 'ACTIVE', companies: [{ orgId: 'c2', name: 'Anand Exports', apps: ['payroll'], roles: [{ id: 'r2', name: 'Payroll User', branchId: null }] }] },
    { userId: 'u3', home: 'own', authenticator: false, name: 'Meera', email: 'meera@x.in', accountRole: 'MEMBER', status: 'SUSPENDED', companies: [] },
  ],
};
const ACCESS = {
  userId: 'u2', name: 'Kavya', email: 'kavya@x.in', accountRole: 'MEMBER', status: 'ACTIVE', memberSince: '2026-10-01', lastSignInAt: null, authenticator: false,
  companies: [{ orgId: 'c2', name: 'Anand Exports', isAdmin: false, apps: ['payroll'], branches: ['Head office'], roles: [{ name: 'Payroll User', via: 'direct', grantedBy: 'Rohit', grantedAt: '2026-10-02' }], sensitive: ['PAYROLL::Payslips::VIEW'] }],
};

const rolePreview = (extra = {}) => ({
  version: 'reviewed', name: 'Kavya', active: true, from: ['Payroll User'], to: 'Payroll Manager',
  groups: [], company: { gain: ['Approve pay runs'], lose: ['Edit payslips'] }, profiles: [], branchRoles: [], excluded: [],
  ...extra,
});

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({}));
  api.accountPeople.mockResolvedValue(DIR);
  api.memberAccess.mockResolvedValue(ACCESS);
  Object.values(companyApi).forEach((fn) => fn.mockReset().mockResolvedValue({}));
  companyApi.reviewUserPrimaryRole.mockResolvedValue(rolePreview());
  companyApi.listRoles.mockResolvedValue({ roles: [{ id: 'r2', name: 'Payroll User' }, { id: 'r3', name: 'Payroll Manager' }] });
  companyApi.listBranches.mockResolvedValue({ branches: [{ id: 'b1', name: 'Head office' }] });
  companyApi.markUserLeft.mockResolvedValue({ ok: true, handover: { approvals: 0, deskRequests: 0, exceptions: 0 } });
  companyApi.getLeaving.mockResolvedValue({ departed: false, review: 'v1', pending: { companies: 1, approvals: 0, deskRequests: 0, exceptions: 0 }, reasons: [{ key: 'RESIGNED', label: 'Resigned' }] });
});

/* W-4: the account's people, their effective access, and separate acts. */
describe('Workspace → Members', () => {
  it.each(['new member', 'role change'])('refreshes a changed directory before exporting a %s', async change => {
    csv.mockClear();
    render(<Members tenant={{ id: 'c1' }} />);
    await screen.findByText('Kavya');
    const people = change === 'new member'
      ? [...DIR.people, { ...DIR.people[2], userId: 'u4', name: 'Daya' }]
      : DIR.people.map(m => m.userId !== 'u2' ? m : { ...m, accountRole: 'ADMIN' });
    api.accountPeople.mockResolvedValue({ ...DIR, people, download: { orgId: 'c1', expiresAt: new Date(Date.now() + 60000) } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('members list changed');
    expect(csv).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(csv).toHaveBeenCalledTimes(1));
    expect(csv.mock.calls[0][0].rows).toHaveLength(people.length);
    if (change === 'role change') expect(csv.mock.calls[0][0].rows[1].Access).toBe('Administrator');
  });

  it('drops a pending download after the search changes and exports the new selection only', async () => {
    csv.mockClear();
    render(<Members tenant={{ id: 'c1' }} />);
    await screen.findByText('Kavya');
    let finish;
    const reply = { ...DIR, download: { orgId: 'c1', expiresAt: new Date(Date.now() + 60000) } };
    api.accountPeople.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(reply);
    const button = screen.getByRole('button', { name: 'Export' });
    fireEvent.click(button);
    fireEvent.change(screen.getByPlaceholderText('Search members'), { target: { value: 'Kavya' } });
    await act(async () => finish(reply));
    expect(csv).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(csv).toHaveBeenCalledTimes(1));
    expect(csv.mock.calls[0][0].rows.map(row => row.Name)).toEqual(['Kavya']);
  });

  it('stops a members download if account access changed while the list was open', async () => {
    render(<Members tenant={{ id: 'c1', name: 'Anand Traders' }} />);
    await screen.findByText('Kavya');
    api.accountPeople.mockResolvedValueOnce({ ...DIR, reach: 'company', download: { orgId: 'c1', expiresAt: new Date(Date.now() + 60000) } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(api.accountPeople).toHaveBeenLastCalledWith({ download: true });
  });

  it.each(['ROLE_ELSEWHERE', 'NO_ACTIVE_BRANCH'])('shows the existing member and preserves limits for %s', async branchIssue => {
    const current = { ...DIR.people[1], companies: [DIR.people[0].companies[0], { ...DIR.people[1].companies[0], branchIssue }] };
    api.accountPeople.mockResolvedValue({ ...DIR, people: [DIR.people[0], current] });
    api.memberAccess.mockResolvedValue({ ...ACCESS, companies: [DIR.people[0].companies[0], {
      ...ACCESS.companies[0], branchIssue, words: [{ app: 'payroll', label: 'Payroll', lines: ['Run payroll'] }],
    }] });
    render(<Members params={{ risk: 'branch', companyId: 'c2' }} tenant={{ id: 'c2' }} />);
    expect(await screen.findByText('Kavya')).toBeVisible();
    expect(screen.queryByText('Rohit')).toBeNull();
    expect(screen.getByRole('button', { name: '1 needs a branch check' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Kavya/ }));
    const issue = await screen.findByText(branchIssue === 'ROLE_ELSEWHERE' ? 'App roles do not match assigned branches' : 'No active branch assigned');
    expect(issue).toBeVisible();
    expect(screen.getByText(/A new invitation will not fix this/)).toBeVisible();
    expect(screen.queryByText('What they can do')).toBeNull();
    expect(screen.getByText(/Assigned roles include sensitive data/)).toBeVisible();
    expect(api.createInvitation).not.toHaveBeenCalled();
    expect(companyApi.assignUserBranches).not.toHaveBeenCalled();
    expect(filterMembers([current], { risk: 'branch', companyId: 'c1' })).toHaveLength(0);
  });

  it('keeps a setup link in the current company when a different company has a branch warning', async () => {
    const other = { ...ACCESS.companies[0], orgId: 'c1', name: 'Anand Traders', branchIssue: 'ROLE_ELSEWHERE' };
    const current = { ...DIR.people[1], companies: [other, DIR.people[1].companies[0]] };
    api.accountPeople.mockResolvedValue({ ...DIR, people: [current] });
    api.memberAccess.mockResolvedValue({ ...ACCESS, companies: [other, ACCESS.companies[0]] });
    render(<Members params={{ member: 'u2' }} tenant={{ id: 'c2' }} />);
    const dialog = await screen.findByRole('dialog', { name: 'Kavya' });
    await waitFor(() => expect(dialog).toHaveTextContent('Can reach sensitive data'));
    expect(dialog).not.toHaveTextContent('App roles do not match assigned branches');
  });

  it('checks the branch warning again before exporting the selected company', async () => {
    csv.mockClear();
    const people = [{ ...DIR.people[1], companies: [{ ...DIR.people[1].companies[0], branchIssue: 'ROLE_ELSEWHERE' }] }];
    const download = { orgId: 'c2', expiresAt: new Date(Date.now() + 60000) };
    api.accountPeople.mockResolvedValue({ ...DIR, people, download });
    render(<Members params={{ risk: 'branch', companyId: 'c2' }} tenant={{ id: 'c2' }} />);
    await screen.findByText('Kavya');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(csv).toHaveBeenCalledOnce());
    expect(csv.mock.calls[0][0].rows[0]['Branch check']).toBe('Anand Exports — App roles do not match assigned branches');
    api.accountPeople.mockResolvedValue({ ...DIR, download });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('members list changed');
    expect(csv).toHaveBeenCalledOnce();
  });

  it('reviews setup in the current company and warns before suspending a member', async () => {
    const { confirmDialog } = await import('@ui/components/ui/notify');
    confirmDialog.mockResolvedValueOnce(false);
    api.memberAccess.mockResolvedValue({ ...ACCESS, handover: [
      { key: 'setup:c2', screen: 'home', orgId: 'c2', text: '2 setup steps in Anand Exports.' },
      { key: 'setup:c1', screen: 'home', orgId: 'c1', text: '1 setup step in Anand Traders.' },
    ] });
    const switchCompany = vi.fn();
    render(<Members tenant={{ id: 'c2' }} switchCompany={switchCompany} />);
    fireEvent.click(await screen.findByRole('button', { name: /Kavya/ }));
    expect(await screen.findByRole('button', { name: 'Review setup steps' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch company' }));
    expect(switchCompany).toHaveBeenCalledWith('c1');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend in the account' }));
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Company setup steps stay') }));
    expect(api.suspendMember).not.toHaveBeenCalled();
  });

  it('filters by search, status, company, app and role', () => {
    const f = (x) => filterMembers(DIR.people, x).map((m) => m.userId);
    expect(f({ q: 'kav' })).toEqual(['u2']);
    expect(f({ q: 'payroll user' })).toEqual(['u2']);
    expect(f({ status: 'SUSPENDED' })).toEqual(['u3']);
    expect(f({ companyId: 'c1' })).toEqual(['u1']);
    expect(f({ app: 'payroll' })).toEqual(['u1', 'u2']);
    expect(f({ companyId: 'c1', app: 'payroll' })).toEqual(['u1']);
    expect(f({ role: 'OWNER' })).toEqual(['u1']);
    /* Everyone without an authenticator, whatever their role. */
    expect(f({ auth: 'none' })).toEqual(['u1', 'u2', 'u3']);
    expect(f({ auth: 'on' })).toEqual([]);
  });

  it('opens a person’s access: roles with who gave them, apps, sensitive reach', async () => {
    render(<Members />);
    fireEvent.click(await screen.findByRole('button', { name: /Kavya/ }));
    const d = await screen.findByRole('dialog', { name: 'Kavya' });
    expect(d).toHaveTextContent('given by Rohit');
    expect(d).toHaveTextContent('Apps: Payroll');
    expect(d).toHaveTextContent('Can reach sensitive data: 1 permission');
  });

  it('keeps account suspension and removal from the current company separate', async () => {
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Kavya/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from Anand Exports' }));
    await waitFor(() => expect(api.removeMemberFromCompany).toHaveBeenCalledWith('u2', 'c2'));
    expect(api.suspendMember).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Suspend in the account/ }));
    await waitFor(() => expect(api.suspendMember).toHaveBeenCalledWith('u2'));
  });

  it('shows who holds privileged access and who of them has no authenticator', async () => {
    render(<Members />);
    /* The count line under the title: each figure filters the list (DESIGN.md "Page header"). */
    expect(await screen.findByRole('button', { name: /^1 can administer$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^1 admin without an authenticator$/ }));
    expect(screen.getByRole('button', { name: /^1 admin without an authenticator$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(filterMembers(DIR.people, { risk: 'no2fa' }).map((m) => m.userId)).toEqual(['u1']);
    expect(screen.queryByRole('button', { name: /Kavya/ })).toBeNull();
  });

  /* Links arrive with what to show: Home's line about administrators, or one person picked in search. */
  it('explains a disabled sign-in on the existing member without changing access', async () => {
    api.accountPeople.mockResolvedValueOnce({ ...DIR, people: [{ ...DIR.people[1], status: 'SUSPENDED' }] });
    render(<Members params={{ member: 'u2' }} tenant={{ id: 'c2' }} />);
    expect(await screen.findByText(/the directory shows their sign-in is off/)).toBeVisible();
    expect(api.memberAccess).toHaveBeenCalledWith('u2');
    expect(api.createInvitation).not.toHaveBeenCalled();
    expect(api.reinstateMember).not.toHaveBeenCalled();
    expect(companyApi.reactivateUser).not.toHaveBeenCalled();
  });

  it('keeps a multi-person setup review on the selected company and leaves invitations closed', async () => {
    render(<Members params={{ companyId: 'c2' }} tenant={{ id: 'c2' }} />);
    expect(await screen.findByText('Kavya')).toBeVisible();
    expect(screen.queryByText('Rohit')).toBeNull();
    expect(screen.queryByText('Meera')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.createInvitation).not.toHaveBeenCalled();
  });

  it('opens filtered to what a link asked for, and opens one person from search', async () => {
    const { unmount } = render(<Members params={{ risk: 'no2fa' }} />);
    expect(await screen.findByText('Rohit')).toBeInTheDocument();
    expect(screen.queryByText('Kavya')).toBeNull();
    unmount();
    render(<Members params={{ member: 'u2' }} />);
    await waitFor(() => expect(api.memberAccess).toHaveBeenCalledWith('u2'));
  });

  it('opens Add people with an email invitation as the default', async () => {
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add people' }));
    const drawer = screen.getByRole('dialog', { name: 'Add people' });
    expect(within(drawer).getByRole('button', { name: 'Invite by email' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(within(drawer).getByLabelText('Email address'), { target: { value: 'new-person@clor.test' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(api.createInvitation).toHaveBeenCalledWith({
      email: 'new-person@clor.test', accountRole: 'MEMBER', grants: [{ orgId: 'c2' }],
    }));
  });

  it('creates a username and password from the other way to add people', async () => {
    companyApi.createUser.mockResolvedValue({ user: { id: 'u5', username: 'stock-worker', email: null } });
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add people' }));
    const drawer = screen.getByRole('dialog', { name: 'Add people' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create with a password' }));
    const username = await within(drawer).findByLabelText(/^Username/);
    expect(within(drawer).queryByRole('textbox', { name: /^Email address/ })).toBeNull();
    fireEvent.change(username, { target: { value: 'stock-worker' } });
    fireEvent.change(within(drawer).getByLabelText(/^Name/), { target: { value: 'Stock worker' } });
    fireEvent.change(within(drawer).getByLabelText(/^Temporary password/), { target: { value: 'StockSignin123!' } });
    const role = within(drawer).getByLabelText('Role');
    await waitFor(() => expect(within(role).getByRole('option', { name: 'Payroll User' })).toBeInTheDocument());
    fireEvent.change(role, { target: { value: 'r2' } });
    companyApi.assignUserRole.mockRejectedValueOnce(new Error('Try again'));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create sign-in' }));
    expect(await within(drawer).findByText(/The sign-in has been created/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create sign-in' }));
    await waitFor(() => expect(companyApi.assignUserRole).toHaveBeenCalledTimes(2));
    expect(companyApi.createUser).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(companyApi.createUser).toHaveBeenCalledWith(expect.objectContaining({
      username: 'stock-worker', fullName: 'Stock worker', orgIds: ['c2'],
    })));
    expect(companyApi.createUser.mock.calls[0][0]).not.toHaveProperty('email');
    expect(api.createInvitation).not.toHaveBeenCalled();
  });

  it('changes a role and marks someone as left in the same drawer', async () => {
    const openScreen = vi.fn();
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} openScreen={openScreen} />);
    fireEvent.click(await screen.findByText('Kavya'));
    const changeRole = await screen.findByRole('button', { name: 'Change role' });
    await waitFor(() => expect(changeRole).toBeEnabled());
    fireEvent.click(changeRole);

    const roleForm = screen.getByRole('dialog', { name: 'Company role: Kavya' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const role = within(roleForm).getByLabelText('Role');
    expect(role).toHaveValue('r2');
    fireEvent.change(role, { target: { value: 'r3' } });
    fireEvent.click(within(roleForm).getByRole('button', { name: 'Review role' }));
    expect(await within(roleForm).findByText('Approve pay runs')).toBeVisible();
    expect(within(roleForm).getByText('Edit payslips')).toBeVisible();
    expect(companyApi.setUserPrimaryRole).not.toHaveBeenCalled();
    fireEvent.click(within(roleForm).getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(companyApi.setUserPrimaryRole).toHaveBeenCalledWith('c2', 'u2', 'r3', 'reviewed'));

    const member = await screen.findByRole('dialog', { name: 'Kavya' });
    expect(within(member).getByRole('button', { name: 'Change role' })).toHaveFocus();
    fireEvent.click(within(member).getByRole('button', { name: 'Mark as left' }));
    const leaving = screen.getByRole('dialog', { name: 'Mark Kavya as left?' });
    await within(leaving).findByRole('option', { name: 'Resigned' });
    fireEvent.change(within(leaving).getByLabelText('Why they left'), { target: { value: 'RESIGNED' } });
    fireEvent.click(within(leaving).getByRole('button', { name: 'Mark as left' }));
    await waitFor(() => expect(companyApi.markUserLeft).toHaveBeenCalledWith('c2', 'u2', expect.objectContaining({ reason: 'RESIGNED', review: 'v1' })));
    expect(openScreen).not.toHaveBeenCalled();
    expect(companyApi.listUsers).not.toHaveBeenCalled();
  });

  it('shows phone entries with status and roles and opens the usual member drawer', async () => {
    const person = DIR.people[1];
    api.accountPeople.mockResolvedValue({
      ...DIR,
      people: [
        person,
        { ...person, userId: 'u4', name: 'Outside reviewer', code: null, home: 'outside', status: 'SUSPENDED',
          companies: [{ ...person.companies[0], roles: [{ id: 'r8', name: 'Auditor' }] }] },
      ],
    });
    render(<Members phoneLayout />);
    const list = await screen.findByRole('list', { name: 'Members of this account' });
    expect(screen.queryByRole('table')).toBeNull();
    expect(within(list).getByRole('button', { name: /Outside reviewer.*Suspended.*Outside.*Auditor/ })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: /Kavya.*Active.*EMP-204.*Payroll User/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Kavya' });
    expect(await within(drawer).findByText('EMP-204')).toBeInTheDocument();
  });

  it('keeps the leave form in a link to one member', async () => {
    render(<Members params={{ member: 'u2', do: 'leave' }} tenant={{ id: 'c2' }} />);
    expect(await screen.findByRole('dialog', { name: 'Mark Kavya as left?' })).toBeInTheDocument();
    await waitFor(() => expect(companyApi.getLeaving).toHaveBeenCalledWith('c2', 'u2'));
  });

  it('opens Add people from a link to the unified list', async () => {
    render(<Members params={{ add: 'people' }} tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    const drawer = await screen.findByRole('dialog', { name: 'Add people' });
    expect(within(drawer).getByRole('button', { name: 'Invite by email' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps contact edits and suspension available to the company administrator', async () => {
    api.accountPeople.mockResolvedValue({ reach: 'company', companies: [DIR.companies[1]], people: [DIR.people[1]] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const form = screen.getByRole('dialog', { name: 'Edit details for Kavya' });
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: 'Kavya Updated' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(companyApi.updateUser).toHaveBeenCalledWith('c2', 'u2', { fullName: 'Kavya Updated', email: 'kavya@x.in', mobile: '' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend sign-in' }));
    await waitFor(() => expect(companyApi.updateUser).toHaveBeenCalledWith('c2', 'u2', { isActive: false }));
    expect(api.memberAccess).not.toHaveBeenCalled();
  });

  it('requires a live branch list before allowing a replacement and sends the list that was reviewed', async () => {
    companyApi.listBranches.mockResolvedValue({ branches: [{ id: 'b1', name: 'Head office' }, { id: 'b2', name: 'East office' }] });
    companyApi.getUserBranches.mockRejectedValueOnce(new Error('Unable to read branches.')).mockResolvedValue({ branchIds: ['b1'] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    const button = await screen.findByRole('button', { name: 'Branches' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const panel = within(await screen.findByRole('dialog', { name: 'Branches: Kavya' }));
    const retry = await panel.findByRole('button', { name: 'Retry branch check' });
    const save = panel.getByRole('button', { name: 'Save branches' });
    expect(save).toBeDisabled();
    expect(panel.queryAllByRole('checkbox')).toHaveLength(0);
    fireEvent.click(retry);
    fireEvent.click(await panel.findByText('East office'));
    fireEvent.click(panel.getByText('Head office'));
    expect(panel.getByText('Gain access')).toBeVisible();
    expect(panel.getByText('Lose access')).toBeVisible();
    fireEvent.click(save);
    await waitFor(() => expect(companyApi.assignUserBranches).toHaveBeenCalledWith('c2', 'u2', ['b2'], ['b1']));
  });

  it('keeps the leaver action unavailable on a failed check and requires a colleague after retry', async () => {
    companyApi.getLeaving.mockRejectedValueOnce(new Error('Work could not be checked.')).mockResolvedValue({
      departed: false, review: 'v2', pending: { companies: 2, approvals: 1, deskRequests: 0, exceptions: 0 }, reasons: [{ key: 'RESIGNED', label: 'Resigned' }],
    });
    render(<Members params={{ member: 'u2', do: 'leave' }} tenant={{ id: 'c2' }} />);
    const panel = within(await screen.findByRole('dialog', { name: 'Mark Kavya as left?' }));
    const retry = await panel.findByRole('button', { name: 'Retry work check' });
    expect(panel.getByRole('button', { name: 'Mark as left' })).toBeDisabled();
    fireEvent.click(retry);
    expect(await panel.findByText(/Open work includes/)).toBeVisible();
    expect(panel.getByRole('button', { name: 'Mark as left' })).toBeDisabled();
    expect(companyApi.markUserLeft).not.toHaveBeenCalled();
  });

  it('keeps a lost confirmation read-only until a fresh check, including a failed read and a completed departure', async () => {
    const initial = { departed: false, review: 'v1', pending: { companies: 2, approvals: 0, exceptions: 0, deskRequests: 0 },
      reasons: [{ key: 'RESIGNED', label: 'Resigned' }] };
    companyApi.getLeaving.mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce({ ...initial, departed: true });
    companyApi.markUserLeft.mockRejectedValueOnce(new Error('Missing confirmation'));
    render(<Members params={{ member: 'u2', do: 'leave' }} tenant={{ id: 'c2' }} />);
    const panel = within(await screen.findByRole('dialog', { name: 'Mark Kavya as left?' }));
    await panel.findByText('2 companies affected');
    fireEvent.change(panel.getByLabelText('Why they left'), { target: { value: 'RESIGNED' } });
    fireEvent.change(panel.getByLabelText('Last working day'), { target: { value: '2099-01-01' } });
    expect(panel.getByText(/Saving now still ends sign-in immediately/)).toBeVisible();
    const submit = panel.getByRole('button', { name: 'Mark as left' });
    fireEvent.click(submit);
    const check = () => panel.findByRole('button', { name: 'Check sign-in and work' });
    fireEvent.click(await check());
    expect(submit).toBeDisabled();
    api.accountPeople.mockClear();
    fireEvent.click(await check());
    await screen.findByRole('dialog', { name: 'Kavya is marked as left' });
    expect(screen.getByText(/No second save is needed/)).toBeVisible();
    await waitFor(() => expect(api.accountPeople).toHaveBeenCalledTimes(1));
    expect(companyApi.markUserLeft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Mark as left' })).toBeNull();
  });

  it('explains a refused handover, clears the recipient and keeps the reason for another choice', async () => {
    api.accountPeople.mockResolvedValue({ ...DIR, people: DIR.people.map(person => person.userId === 'u3'
      ? { ...person, status: 'ACTIVE', companies: DIR.people[1].companies } : person) });
    companyApi.getLeaving.mockResolvedValue({ departed: false, review: 'v1', pending: { companies: 1, approvals: 0, exceptions: 0, deskRequests: 1 },
      reasons: [{ key: 'RESIGNED', label: 'Resigned' }] });
    companyApi.markUserLeft.mockRejectedValueOnce({ status: 409, data: { code: 'HANDOVER_ACCESS' },
      message: 'Choose a colleague who can answer HR requests in every company with that work. Nothing was transferred.' });
    render(<Members params={{ member: 'u2', do: 'leave' }} tenant={{ id: 'c2' }} />);
    const panel = within(await screen.findByRole('dialog', { name: 'Mark Kavya as left?' }));
    await panel.findByText(/Open work includes 1 HR request/);
    fireEvent.change(panel.getByLabelText('Why they left'), { target: { value: 'RESIGNED' } });
    fireEvent.click(panel.getByText('Choose an active colleague'));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Meera' }));
    fireEvent.click(panel.getByLabelText(/Free their email/));
    const submit = panel.getByRole('button', { name: 'Mark as left' });
    fireEvent.click(submit);
    expect(await panel.findByRole('alert')).toHaveTextContent(/can answer HR requests/);
    expect(panel.getByLabelText(/Free their email/)).not.toBeChecked();
    expect(panel.getByLabelText('Why they left')).toHaveValue('RESIGNED');
    expect(submit).toBeDisabled();
    expect(companyApi.markUserLeft).toHaveBeenCalledTimes(1);
  });

  it('drops the shared address choice and rechecks work if the departure no longer matches', async () => {
    const state = { departed: false, review: 'v1', pending: { companies: 1, approvals: 0, exceptions: 0, deskRequests: 0 },
      reasons: [{ key: 'RESIGNED', label: 'Resigned' }] };
    companyApi.getLeaving.mockResolvedValueOnce(state).mockResolvedValueOnce({ ...state, review: 'v2', pending: { ...state.pending, approvals: 1 } });
    companyApi.markUserLeft.mockRejectedValueOnce({ status: 409, data: { code: 'HANDOVER_CHANGED' } });
    render(<Members params={{ member: 'u2', do: 'leave' }} tenant={{ id: 'c2' }} />);
    const panel = within(await screen.findByRole('dialog', { name: 'Mark Kavya as left?' }));
    await panel.findByText('1 company affected');
    fireEvent.change(panel.getByLabelText('Why they left'), { target: { value: 'RESIGNED' } });
    fireEvent.click(panel.getByLabelText(/Free their email/));
    const submit = panel.getByRole('button', { name: 'Mark as left' });
    fireEvent.click(submit);
    fireEvent.click(await panel.findByRole('button', { name: 'Check sign-in and work' }));
    expect(await panel.findByText(/Open work includes 1 approval/)).toBeVisible();
    expect(panel.getByLabelText(/Free their email/)).not.toBeChecked();
    expect(panel.getByLabelText('Why they left')).toHaveValue('RESIGNED');
    expect(submit).toBeDisabled();
    expect(companyApi.markUserLeft).toHaveBeenCalledTimes(1);
  });

  it('explains directory changes without treating an old sync as current', async () => {
    const member = { ...DIR.people[1], directoryActivityAt: '2026-09-01T09:00:00Z' };
    api.accountPeople.mockResolvedValue({ ...DIR, people: [member] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/The company directory updated/)).toHaveTextContent('Check with the directory administrator');
  });

  it('shows when outside access has ended and keeps the outside sign-in separate', async () => {
    const guest = { ...DIR.people[1], home: 'outside', accountRole: null, companies: [{ ...DIR.people[1].companies[0], outsideAccess: 'ENDED', apps: [] }] };
    api.accountPeople.mockResolvedValue({ ...DIR, people: [guest] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/Outside access has ended/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Mark as left' })).toBeNull();
  });

  it('does not offer to suspend a company’s last administrator', async () => {
    api.memberAccess.mockResolvedValue({ ...ACCESS, handover: [{ key: 'sole-admin:c2', orgId: 'c2', text: 'Give another person the administrator role first.' }] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/Give another person/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Suspend in the account' })).toBeDisabled();
  });

  it('uses the existing branch and warehouse role form for a company administrator', async () => {
    api.accountPeople.mockResolvedValue({ reach: 'company', companies: [DIR.companies[1]], people: [DIR.people[1]] });
    companyApi.getUserAccess.mockResolvedValue({ branchIds: ['b1'], roles: [{ roleId: 'r2' }], warehouseIds: [] });
    companyApi.listWarehouses.mockResolvedValue({ warehouses: [{ id: 'w1', branchId: 'b1', name: 'Main store' }] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    const roles = await screen.findByRole('button', { name: 'Roles by branch' });
    await waitFor(() => expect(roles).toBeEnabled());
    fireEvent.click(roles);
    const drawer = await screen.findByRole('dialog', { name: 'Roles by branch: Kavya' });
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Add warehouse' }));
    fireEvent.change(within(drawer).getByLabelText('Role at Main store'), { target: { value: 'r3' } });
    expect(within(drawer).getByText('Gain warehouse · Main store')).toBeVisible();
    expect(within(drawer).getByText('No access → Payroll Manager', { selector: 'p' })).toHaveTextContent('Payroll Manager');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(companyApi.setUserAccess).toHaveBeenCalledWith('c2', 'u2', {
      branches: [{ branchId: 'b1', roleId: 'r2' }],
      warehouseIds: ['w1'],
      warehouseRoles: [{ warehouseId: 'w1', roleId: 'r3' }],
    }));
    expect(api.memberAccess).not.toHaveBeenCalled();
  });

  it('reactivates someone who left and refreshes their status', async () => {
    const left = { ...DIR.people[1], status: 'LEFT' };
    api.accountPeople.mockResolvedValueOnce({ reach: 'company', companies: [DIR.companies[1]], people: [left] });
    api.accountPeople.mockResolvedValueOnce({ reach: 'company', companies: [DIR.companies[1]], people: [DIR.people[1]] });
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(companyApi.reactivateUser).toHaveBeenCalledWith('c2', 'u2'));
    expect(await within(screen.getByRole('dialog', { name: 'Kavya' })).findByText('Active')).toBeInTheDocument();
  });

  it('offers a company switch for a company other than the one open', async () => {
    const switchCompany = vi.fn();
    render(<Members tenant={{ id: 'c1', name: 'Anand Traders' }} switchCompany={switchCompany} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/Roles in Anand Exports are changed from that company/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change role' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove from Anand Exports' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Anand Exports' }));
    expect(switchCompany).toHaveBeenCalledWith('c2');
  });

  /* The select used to save on change: one slip made somebody an owner. */
  it('asks before changing an account role, and leaves it alone on No', async () => {
    const { confirmDialog } = await import('@ui/components/ui/notify');
    render(<Members />);
    fireEvent.click(await screen.findByText('Kavya'));
    const role = await screen.findByLabelText('Account role', { selector: '#ws-member-role' });
    confirmDialog.mockResolvedValueOnce(false);
    fireEvent.change(role, { target: { value: 'OWNER' } });
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Change Kavya’s account role to Owner?', tone: 'danger' })));
    expect(api.setAccountRole).not.toHaveBeenCalled();
    fireEvent.change(role, { target: { value: 'ADMIN' } });
    await waitFor(() => expect(api.setAccountRole).toHaveBeenCalledWith('u2', 'ADMIN'));
  });

  it('signs a member out everywhere as its own act', async () => {
    render(<Members />);
    fireEvent.click(await screen.findByRole('button', { name: /Kavya/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    await waitFor(() => expect(api.signOutMember).toHaveBeenCalledWith('u2'));
    expect(api.suspendMember).not.toHaveBeenCalled();
  });

  /* 20 Nov 2026: role names and a permission count did not say what a person can do, or what goes with them. */
  it('says what the person can do in words, and what to hand over before they leave', async () => {
    api.memberAccess.mockResolvedValue({
      ...ACCESS,
      companies: [{ ...ACCESS.companies[0], words: [{ app: 'payroll', label: 'Payroll', lines: ['Adds and changes Pay runs', 'Approves Pay runs'] }] }],
      handover: [
        { key: 'invitations', text: '2 invitations they sent are still waiting.', screen: 'invitations', orgId: null },
        { key: 'keys:c1', text: '1 key they created is still in use in Anand Traders.', screen: 'credentials', orgId: 'c1' },
      ],
    });
    const openScreen = vi.fn();
    const switchCompany = vi.fn();
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} openScreen={openScreen} switchCompany={switchCompany} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText('Adds and changes Pay runs.')).toBeInTheDocument();
    expect(screen.getByText('Approves Pay runs.')).toBeInTheDocument();
    const hand = screen.getByRole('region', { name: 'Before they leave' });
    expect(hand).toHaveTextContent('2 invitations they sent are still waiting.');
    /* An account-wide item opens its screen; one in another company offers the switch. */
    const buttons = hand.querySelectorAll('button');
    fireEvent.click(buttons[0]);
    expect(openScreen).toHaveBeenCalledWith('invitations');
    fireEvent.click(buttons[1]);
    expect(switchCompany).toHaveBeenCalledWith('c1');
  });

  it('distinguishes account responsibilities from approvals and other work', async () => {
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/No account responsibilities flagged/)).toBeInTheDocument();
  });

  /* Audit 21 Nov 2026: a failed load showed "Nobody is in the account yet", which invited re-inviting people already in. */
  it('says the list did not load and offers a retry, never an empty account', async () => {
    api.accountPeople.mockRejectedValueOnce(new Error('down'));
    render(<Members />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('Nobody is in the account yet.')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Kavya')).toBeInTheDocument();
  });

  /* Suspend and remove could be sent twice; the result was shown on the page, behind the drawer. */
  it('holds every member action while one is out, and shows the result inside the panel', async () => {
    let finish;
    api.suspendMember.mockImplementation(() => new Promise((r) => { finish = r; }));
    render(<Members tenant={{ id: 'c2' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Kavya/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Suspend in the account/ }));
    const pending = await screen.findByRole('button', { name: /Suspending…/ });
    expect(pending).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign out everywhere' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove from Anand Exports' })).toBeDisabled();
    expect(screen.getByLabelText('Account role', { selector: '#ws-member-role' })).toBeDisabled();
    fireEvent.click(pending);
    expect(api.suspendMember).toHaveBeenCalledTimes(1);
    finish({});
    const d = screen.getByRole('dialog', { name: 'Kavya' });
    await waitFor(() => expect(d).toHaveTextContent('Suspended in every company of the account.'));
    const { notify } = await import('@ui/components/ui/notify');
    expect(notify.success).toHaveBeenCalledWith('Suspended in every company of the account.');
  });

  it('shows a company administrator their company list and opens a drawer without account controls', async () => {
    const openScreen = vi.fn();
    api.accountPeople.mockResolvedValue({
      reach: 'company',
      companies: [DIR.companies[1]],
      people: [
        { userId: 'u2', name: 'Kavya', email: 'kavya@x.in', home: 'own', status: 'ACTIVE', companies: DIR.people[1].companies },
        { userId: 'u4', name: 'Sana', email: 'sana@x.in', home: 'outside', status: 'ACTIVE', companies: DIR.people[1].companies },
      ],
    });
    render(<Members params={{ risk: 'no2fa' }} tenant={{ id: 'c2' }} openScreen={openScreen} />);
    const table = await screen.findByRole('table', { name: 'Members of this company' });
    expect(within(table).queryByRole('columnheader', { name: 'Sign-in' })).toBeNull();
    expect(within(table).getByText('Outside')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Authenticator:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: /Sana/ }));
    const drawer = screen.getByRole('dialog', { name: 'Sana' });
    expect(within(drawer).getByText('Outside')).toBeInTheDocument();
    expect(within(drawer).queryByLabelText('Account role')).toBeNull();
    expect(within(drawer).queryByText('Sign-in')).toBeNull();
    expect(within(drawer).queryByRole('button', { name: 'Sign out everywhere' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: 'Mark as left' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: 'Set a password' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: 'Branches' })).toBeNull();
    expect(api.memberAccess).not.toHaveBeenCalled();
    expect(within(drawer).getByRole('button', { name: 'Change role' })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Remove from Anand Exports' }));
    await waitFor(() => expect(companyApi.deleteUser).toHaveBeenCalledWith('c2', 'u4'));
    expect(api.removeMemberFromCompany).not.toHaveBeenCalled();
    expect(openScreen).not.toHaveBeenCalled();
  });

  it('searches employee codes and filters for Left and Outside from the new reply', async () => {
    api.accountPeople.mockResolvedValue({
      ...DIR,
      people: [
        ...DIR.people,
        { ...DIR.people[1], userId: 'u4', name: 'Sana', code: 'EMP-305', status: 'LEFT' },
        { ...DIR.people[1], userId: 'u5', name: 'Rani', code: null, home: 'outside', accountRole: null, authenticator: null },
      ],
    });
    render(<Members params={{ status: 'LEFT' }} />);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Left')).toBeInTheDocument();
    expect(within(table).getByText('EMP-305')).toBeInTheDocument();
    expect(within(table).queryByText('Rani')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Access: All' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Outside' }));
    expect(within(table).getByText('Rani')).toBeInTheDocument();
    expect(within(table).queryByText('Sana')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search by name, email, username, employee code or role' }), { target: { value: 'EMP-305' } });
    expect(within(table).getByText('Sana')).toBeInTheDocument();
    expect(within(table).queryByText('Kavya')).toBeNull();
  });
});

it('paginates members and returns to page one when the search changes', async () => {
  api.accountPeople.mockResolvedValue({
    ...DIR,
    people: Array.from({ length: 31 }, (_, index) => ({
      ...DIR.people[1], userId: `member-${index + 1}`, name: `Sample member ${index + 1}`,
    })),
  });
  render(<Members />);
  expect(await screen.findByText('Showing 1 to 25 of 31 members')).toBeInTheDocument();
  expect(screen.queryByText('Sample member 31')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(screen.getByText('Showing 26 to 31 of 31 members')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search by name, email, username, employee code or role' }), { target: { value: 'Sample member 1' } });
  expect(screen.getByText('Sample member 1')).toBeInTheDocument();
});

describe('review before replacing company roles', () => {
  async function choose(roleId = 'r3') {
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    const button = await screen.findByRole('button', { name: 'Change role' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: roleId } });
    fireEvent.click(screen.getByRole('button', { name: 'Review role' }));
  }

  it('shows all direct roles, retained access and a blocked outside app when clearing the role', async () => {
    companyApi.reviewUserPrimaryRole.mockResolvedValue(rolePreview({
      from: ['Payroll User', 'Sales Clerk'], to: null, profiles: ['Branch team'], warehouseRoles: 1,
      limit: { apps: ['accounting'], stopped: true }, excluded: ['View payslips'],
      groups: [{ branches: ['East office'], changes: { gain: [], lose: [], adminBefore: false, adminAfter: false } }],
    }));
    await choose('');
    expect(companyApi.reviewUserPrimaryRole).toHaveBeenCalledWith('c2', 'u2', null);
    expect(await screen.findByText('Payroll User, Sales Clerk')).toBeVisible();
    expect(screen.getByText(/No direct company role/)).toBeVisible();
    expect(screen.getByText(/all 2 direct company roles/)).toBeVisible();
    expect(screen.getByText(/At East office/)).toBeVisible();
    expect(screen.getByText(/Access is stopped/)).toBeVisible();
    expect(screen.getByText(/Branch team/)).toBeVisible();
    expect(screen.getByText('View payslips')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Choose another role' }));
    expect(screen.getByLabelText('Role')).toHaveValue('');
    expect(companyApi.setUserPrimaryRole).not.toHaveBeenCalled();
  });

  it('finds a task in the full permission list without submitting the role', async () => {
    companyApi.reviewUserPrimaryRole.mockResolvedValue(rolePreview({ company: {
      gain: ['View invoices', ...Array.from({ length: 10 }, (_, i) => 'Edit record ' + i), 'Export sales invoices'], lose: [],
    } }));
    await choose();
    fireEvent.click(await screen.findByText('Show 9 more or search'));
    const search = screen.getByRole('searchbox', { name: 'Find a task · Gains' });
    fireEvent.change(search, { target: { value: 'invoices EXPORT' } });
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
    expect(screen.getByText('1 of 12 match')).toBeVisible();
    expect(screen.getByText('Export sales invoices')).toBeVisible();
    expect(screen.queryByText('View invoices')).toBeNull();
    fireEvent.change(search, { target: { value: 'none' } });
    expect(screen.getByText(/No matches/)).toBeVisible();
    expect(companyApi.setUserPrimaryRole).not.toHaveBeenCalled();
  });

  it('checks an interrupted save without writing again', async () => {
    companyApi.setUserPrimaryRole.mockRejectedValueOnce({ status: 503 });
    await choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Save role' }));
    expect(await screen.findByText(/could not confirm the save/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save role' })).toBeNull();
    companyApi.reviewUserPrimaryRole.mockResolvedValue(rolePreview({ unchanged: true, version: 'new' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check latest role' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to member' }));
    expect(companyApi.reviewUserPrimaryRole).toHaveBeenCalledTimes(2);
    expect(companyApi.setUserPrimaryRole).toHaveBeenCalledTimes(1);
  });

  it('requires a fresh decision after a competing change', async () => {
    companyApi.setUserPrimaryRole.mockRejectedValueOnce({ status: 409, message: 'Access changed.' });
    await choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Save role' }));
    const check = await screen.findByRole('button', { name: 'Check latest role' });
    companyApi.reviewUserPrimaryRole.mockResolvedValue(rolePreview({ from: ['New role'], version: 'updated' }));
    fireEvent.click(check);
    expect(await screen.findByText('New role')).toBeVisible();
    expect(companyApi.setUserPrimaryRole).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(companyApi.setUserPrimaryRole).toHaveBeenLastCalledWith('c2', 'u2', 'r3', 'updated'));
  });

  it('never saves if review is unavailable and leaves the choice available for another review', async () => {
    companyApi.reviewUserPrimaryRole.mockRejectedValueOnce({ status: 403, message: 'Ask a company administrator.' });
    await choose();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getByLabelText('Role')).toHaveValue('r3');
    expect(screen.queryByRole('button', { name: 'Save role' })).toBeNull();
    expect(companyApi.setUserPrimaryRole).not.toHaveBeenCalled();
  });
});
