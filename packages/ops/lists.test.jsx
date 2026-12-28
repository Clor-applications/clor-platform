import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsOrganisations: vi.fn(), opsUsers: vi.fn(), opsDenials: vi.fn(), opsFeatureSwitches: vi.fn() }));
vi.mock('./api', () => api);

import { Denials, FeatureSwitches, Organisations, Users } from './Lists';

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('the lists across every account', () => {
  it('Companies: account, GSTIN, apps, members and state; the account opens', async () => {
    api.opsOrganisations.mockResolvedValue({
      total: 1,
      page: 0,
      pageSize: 50,
      organisations: [{ id: 'o1', name: 'Mehta Interiors Pvt Ltd', code: '1234567890', account: { id: 'a1', name: 'Mehta Group' }, gstin: '27AAXCM1234F1Z5', otherGstins: 0, members: 11, apps: ['accounting', 'payroll'], status: 'active' }],
    });
    const open = vi.fn();
    render(<Organisations openAccount={open} />);
    const row = (await screen.findByText('Mehta Interiors Pvt Ltd')).closest('tr');
    expect(row).toHaveTextContent('27AAXCM1234F1Z5');
    expect(row).toHaveTextContent('Books, Payroll');
    expect(row).toHaveTextContent('11');
    expect(row).toHaveTextContent('Active');
    fireEvent.click(within(row).getByRole('button', { name: 'Mehta Group' }));
    expect(open).toHaveBeenCalledWith('a1');
  });

  it('previews company information without opening the account or reloading the page', async () => {
    const open = vi.fn();
    api.opsOrganisations.mockResolvedValueOnce({ total: 1, pageSize: 50, organisations: [
      { id: '1', name: 'Aster', code: 'CO-100', status: 'active', members: 0, account: { id: 'a', name: 'Group' } },
    ] });
    render(<Organisations openAccount={open} />);
    fireEvent.click(await screen.findByRole('button', { name: /Preview Aster/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Company details' }));
    expect(dialog.getByText('CO-100')).toBeTruthy();
    expect(dialog.getByText('0')).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Next record' })).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(api.opsOrganisations).toHaveBeenCalledTimes(1);
  });

  it('reviews only the checked companies in row order and clears selection on sort', async () => {
    const organisations = ['Aster', 'Brick', 'Cedar'].map(name => ({
      id: name, name, status: 'active', members: 1, account: { id: 'a', name: 'Group' },
    }));
    api.opsOrganisations.mockResolvedValue({ total: 3, pageSize: 50, organisations });
    render(<Organisations openAccount={vi.fn()} account="locked" />);
    fireEvent.click(await screen.findByLabelText('Select Cedar'));
    fireEvent.click(screen.getByLabelText('Select Aster'));
    fireEvent.click(screen.getByText('Review selected'));
    const dialog = await screen.findByRole('dialog', { name: 'Company details' });
    expect(within(dialog).getByText('Aster')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(within(dialog).getByText('Cedar')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(within(dialog).getByText('Aster')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'nameDesc' } });
    await waitFor(() => expect(api.opsOrganisations).toHaveBeenLastCalledWith(expect.objectContaining({ account: 'locked', sort: 'nameDesc', page: 0 })));
    expect(screen.queryByText('Review selected')).toBeNull();
  });

  it('hides the previous result during a failed search and retries the same filters', async () => {
    const result = { total: 1, pageSize: 50, organisations: [{ id: 'o1', name: 'First company', account: { id: 'a', name: 'Group' }, status: 'active' }] };
    api.opsOrganisations.mockResolvedValueOnce(result).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ ...result, total: 0, organisations: [] }).mockResolvedValueOnce(result);
    render(<Organisations openAccount={vi.fn()} />);
    await screen.findByText('First company');
    fireEvent.change(screen.getByLabelText('Search companies'), { target: { value: 'second' } });
    expect(screen.queryByText('First company')).toBeNull();
    expect(screen.getByText('Loading companies…')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('First company')).toBeInTheDocument();
    expect(screen.getByLabelText('Search companies')).toHaveFocus();
    expect(api.opsOrganisations.mock.calls.map(([v]) => v.q)).toEqual(['', 'second', 'second', '']);
  });

  it('Users: role, sign-in with authenticator, last seen and state; filters ask the server', async () => {
    api.opsUsers.mockResolvedValue({
      total: 1,
      page: 0,
      pageSize: 50,
      users: [{ id: 'u1', name: 'Rahul Iyer', email: 'rahul@riyerca.in', accounts: [{ id: 'a1', name: 'A' }, { id: 'a2', name: 'B' }, { id: 'a3', name: 'C' }], companies: 4, role: 'ADMIN', signIn: { method: 'password', twoFactor: true, authenticator: true }, lastLoginAt: null, status: 'never' }],
    });
    render(<Users openAccount={() => {}} />);
    const row = (await screen.findByText('Rahul Iyer')).closest('tr');
    expect(row).toHaveTextContent('3 accounts');
    expect(row).toHaveTextContent('Admin');
    expect(row).toHaveTextContent('Password · authenticator');
    expect(row).toHaveTextContent('Never signed in');
    fireEvent.change(screen.getByLabelText('Sign-in'), { target: { value: 'twofactor' } });
    await waitFor(() => expect(api.opsUsers).toHaveBeenLastCalledWith(expect.objectContaining({ signIn: 'twofactor', page: 0 })));
  });

  it('uses just the checked directory rows and asks for a fresh review after a change', async () => {
    const users = ['Anita', 'Bina', 'Chitra'].map((name, i) => ({
      id: 'u' + i, name, email: name + '@example.test', accounts: [{ id: 'a1', name: 'Practice' }], companies: 1,
      role: 'ADMIN', signIn: { method: 'password', sms: true, twoFactor: true, authenticator: false }, status: 'active',
    }));
    const data = { users, total: 53, page: 0, pageSize: 50, checkedAt: '2026-12-01T18:31:00Z', exportReview: { all: 'list', page: 'first' } };
    api.opsUsers.mockResolvedValueOnce(data).mockRejectedValueOnce({ status: 409 }).mockResolvedValue({ ...data, users: [...users] });
    render(<Users openAccount={vi.fn()} />);
    const first = await screen.findByRole('checkbox', { name: 'Select Anita' });
    expect(first.closest('tr')).toHaveTextContent(/SMS/);
    expect(first.closest('tr')).not.toHaveTextContent(/authenticator/);
    expect(screen.getByText(/Checked.*2 Dec 2026.*IST/)).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Chitra' }));
    fireEvent.click(first);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    const dialog = screen.getByRole('dialog', { name: 'Export 2 selected users?' });
    expect(dialog).not.toHaveTextContent(/every page/);
    expect(within(dialog).queryByRole('radio')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh results' }));
    expect(api.opsUsers).toHaveBeenNthCalledWith(2, expect.objectContaining({
      exportScope: 'selected', page: 0, exportCount: 53, reviewedVersion: 'first', positions: '0,2',
    }));
    expect(await screen.findByRole('checkbox', { name: 'Select Anita' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(screen.getByLabelText(/This page only/)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/All matching rows/));
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(api.opsUsers).toHaveBeenLastCalledWith(expect.objectContaining({
      exportScope: 'all', exportCount: 53, reviewedVersion: 'list',
    })));
  });

  it('Access refused: today’s counts, the plain reason with its app and the request ID', async () => {
    api.opsDenials.mockResolvedValue({
      total: 1,
      page: 0,
      pageSize: 50,
      today: { total: 7, byCode: { APP_NOT_SUBSCRIBED: 5 } },
      codes: ['APP_NOT_SUBSCRIBED'],
      denials: [{ id: 'd1', at: '2026-11-14T04:15:02Z', who: { id: 'u', name: 'Priya Shah', email: 'p@x.in' }, account: { id: 'a1', name: 'Mehta Group' }, org: { id: 'o1', name: 'Mehta Interiors' }, code: 'APP_NOT_SUBSCRIBED', status: 402, app: 'projects', feature: null, method: 'GET', route: '/api/orgs/:id/projects', requestId: 'c-7f2b04' }],
    });
    render(<Denials openAccount={() => {}} />);
    const row = (await screen.findByText('Priya Shah')).closest('tr');
    expect(row).toHaveTextContent('App not on their plan · Projects');
    expect(row).not.toHaveTextContent('402');
    expect(row).toHaveTextContent('c-7f2b04');
    // Today's counts are a count line under the title (design audit step 2); a reason filters the list.
    expect(screen.getByLabelText('Figures')).toHaveTextContent('7 refused today · 5 app not on their plan');
    fireEvent.click(screen.getByRole('button', { name: /5 app not on their plan/ }));
    await waitFor(() => expect(api.opsDenials).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'APP_NOT_SUBSCRIBED' })));
  });

  it('Feature switches: who gets it and the accounts CLOR switched it for', async () => {
    api.opsFeatureSwitches.mockResolvedValue({
      total: 1,
      page: 0,
      pageSize: 100,
      accountsChanged: 1,
      switches: [{ key: 'eInvoice', label: 'E-invoicing', app: 'accounting', appName: 'Books', appSwitch: false, locked: false, defaultEnabled: false, addedFor: { count: 0, accounts: [] }, offFor: { count: 1, accounts: [{ id: 'a9', name: 'Patil Constructions' }] }, companies: { on: 12, off: 3 } }],
    });
    const open = vi.fn();
    render(<FeatureSwitches openAccount={open} />);
    const row = (await screen.findByText('E-invoicing')).closest('tr');
    expect(row).toHaveTextContent('Off for 1');
    expect(row).toHaveTextContent('On in 12, off in 3');
    fireEvent.click(within(row).getByRole('button', { name: 'Patil Constructions' }));
    expect(open).toHaveBeenCalledWith('a9');
  });
});
