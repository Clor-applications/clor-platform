import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ accountPeople: vi.fn(), memberAccess: vi.fn(), suspendMember: vi.fn(), reinstateMember: vi.fn(), removeMemberFromCompany: vi.fn(), setAccountRole: vi.fn(), signOutMember: vi.fn() }));
vi.mock('@platform/admin/account', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn(async () => true), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@ui/components/ui/Drawer', () => ({ default: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null) }));

import Members, { filterMembers } from './Members';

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

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({}));
  api.accountPeople.mockResolvedValue(DIR);
  api.memberAccess.mockResolvedValue(ACCESS);
});

/* W-4: the account's people, their effective access, and separate acts. */
describe('Workspace → Members', () => {
  it('filters by search, status, company, app and role', () => {
    const f = (x) => filterMembers(DIR.people, x).map((m) => m.userId);
    expect(f({ q: 'kav' })).toEqual(['u2']);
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

  it('keeps suspend and remove-from-company as separate acts', async () => {
    render(<Members />);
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
  it('opens filtered to what a link asked for, and opens one person from search', async () => {
    const { unmount } = render(<Members params={{ risk: 'no2fa' }} />);
    expect(await screen.findByText('Rohit')).toBeInTheDocument();
    expect(screen.queryByText('Kavya')).toBeNull();
    unmount();
    render(<Members params={{ member: 'u2' }} />);
    await waitFor(() => expect(api.memberAccess).toHaveBeenCalledWith('u2'));
  });

  /* Roles are shown here and changed in the company: the link carries the person, so nobody is looked up twice. */
  it('opens the person in Company users to change a role or mark them as left; another company offers the switch', async () => {
    const openScreen = vi.fn();
    const switchCompany = vi.fn();
    const { unmount } = render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} openScreen={openScreen} switchCompany={switchCompany} />);
    fireEvent.click(await screen.findByText('Kavya'));
    fireEvent.click(await screen.findByRole('button', { name: 'Change role here' }));
    expect(openScreen).toHaveBeenCalledWith('users', { user: 'u2' });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as left' }));
    expect(openScreen).toHaveBeenCalledWith('users', { user: 'u2', do: 'leave' });
    unmount();
    render(<Members tenant={{ id: 'c1', name: 'Anand Traders' }} openScreen={openScreen} switchCompany={switchCompany} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/Roles in Anand Exports are changed from that company/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change role here' })).toBeNull();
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

  it('says there is nothing to hand over when nothing depends on the person', async () => {
    render(<Members tenant={{ id: 'c2', name: 'Anand Exports' }} />);
    fireEvent.click(await screen.findByText('Kavya'));
    expect(await screen.findByText(/Nothing to hand over/)).toBeInTheDocument();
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
    render(<Members />);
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
    render(<Members params={{ risk: 'no2fa' }} tenant={{ id: 'c2' }} openScreen={openScreen} navItems={[{ key: 'members' }, { key: 'users' }]} />);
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
    expect(api.memberAccess).not.toHaveBeenCalled();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change role here' }));
    expect(openScreen).toHaveBeenCalledWith('users', { user: 'u4' });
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
    fireEvent.change(screen.getByRole('textbox', { name: 'Search by name, email or employee code' }), { target: { value: 'EMP-305' } });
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Search by name, email or employee code' }), { target: { value: 'Sample member 1' } });
  expect(screen.getByText('Sample member 1')).toBeInTheDocument();
});
