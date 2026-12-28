import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ apiFetch: vi.fn() }));
const account = vi.hoisted(() => ({
  getAccountMe: vi.fn(),
  memberDirectory: vi.fn(),
  renameAccount: vi.fn(),
}));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => http.apiFetch(...a) }));
vi.mock('@platform/context', () => ({ orgId: () => 'org1', requestOpenScreen: vi.fn() }));
vi.mock('@platform/admin/account', () => account);

import AccountOverview from './AccountOverview';

/*
 * The Overview panels (Workspace plan P0, the part PR #132 held and #200 did
 * not ship). `GET /account/overview` already returned entities, dataHealth and
 * runRate; nothing on the screen read them. These tests are about what the
 * reader is told, including the cases where the honest answer is "not yet".
 */
const BASE = {
  account: { id: 'a1', code: 'C1', name: 'Anand Traders', since: '2026-01-01T00:00:00.000Z' },
  plan: { key: 'full', name: 'Full', status: 'active', inGoodStanding: true, limits: {} },
  usage: { companies: 1, archivedCompanies: 0, users: 4 },
  companies: [],
  users: [
    { id: 'u1', name: 'A', email: 'a@x.in', active: true, lastLoginAt: null },
    { id: 'u2', name: 'B', email: 'b@x.in', active: true, lastLoginAt: null },
    { id: 'u3', name: 'C', email: 'c@x.in', active: true, lastLoginAt: null },
    { id: 'u4', name: 'D', email: 'd@x.in', active: true, lastLoginAt: null },
  ],
};

const show = (extra, openBilling) => {
  http.apiFetch.mockResolvedValue({ ...BASE, ...extra });
  render(<AccountOverview openBilling={openBilling} currentCompany={{ name: 'Anand Traders', profile: {} }} />);
};

beforeEach(() => {
  http.apiFetch.mockReset();
  account.getAccountMe.mockReset().mockResolvedValue({ role: 'OWNER' });
  account.renameAccount.mockReset();
  account.memberDirectory.mockReset().mockResolvedValue({
    members: [
      { userId: 'owner', name: 'Asha Rao', accountRole: 'OWNER', status: 'ACTIVE' },
      { userId: 'member', name: 'B', accountRole: 'MEMBER', status: 'ACTIVE' },
    ],
  });
});

describe('Account settings', () => {
  it('keeps the account overview closed by default', async () => {
    show({});
    await screen.findByLabelText('Account name');
    expect(screen.getByText('Account overview').closest('details')).not.toHaveAttribute('open');
  });

  it('shows billing administrators a read-only name without reading owners', async () => {
    account.getAccountMe.mockResolvedValueOnce({ role: 'BILLING_ADMIN' });
    show({});
    expect(await screen.findByLabelText('Account name')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(account.memberDirectory).not.toHaveBeenCalled();
  });

  it('validates the trimmed name and retains an edit when saving fails', async () => {
    account.renameAccount.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ account: { name: 'New name' } });
    show({});
    const field = await screen.findByLabelText('Account name');
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();

    fireEvent.change(field, { target: { value: '  A  ' } });
    fireEvent.click(save);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter at least 2 characters for the account name.')).toBeInTheDocument();
    expect(account.renameAccount).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: '  New name  ' } });
    fireEvent.click(save);
    expect(await screen.findByText('Could not rename the account. Try again.')).toBeInTheDocument();
    expect(field).toHaveValue('  New name  ');

    fireEvent.click(save);
    expect(await screen.findByText('Account name updated.')).toBeInTheDocument();
    expect(account.renameAccount).toHaveBeenCalledTimes(2);
    expect(account.renameAccount).toHaveBeenLastCalledWith('New name');
    expect(field).toHaveValue('New name');
    expect(save).toBeDisabled();
  });
});

describe('Account overview panels', () => {
  it('counts what the account is made of, and says when a company has no GSTIN', async () => {
    show({ entities: { companies: 2, branches: 5, taxProfiles: 3, costCentres: 7, companiesWithoutGstin: 1 } });
    expect(await screen.findByText('What the account is made of')).toBeInTheDocument();
    expect(screen.getByText('GST registrations')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Cost centres')).toBeInTheDocument();
    expect(screen.getByText('One company has no GSTIN on record.')).toBeInTheDocument();
  });

  it('names the account owner from the member directory (WS-14)', async () => {
    show({});
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Account owner' })).toBeInTheDocument();
  });

  it.each([
    [3, 'Free trial', /trial ends .* IST/i],
    [0, 'Trial ended', /trial ended .* IST/i],
  ])('shows trial status instead of treating active app access as a purchase (%s days)', async (daysLeft, label, date) => {
    show({ renewal: { status: 'trialing', endsAt: '2030-01-01T20:30:00Z', daysLeft },
      runRate: { monthly: 4500, status: 'trialing', unpriced: [] } });
    fireEvent.click(await screen.findByText('Account overview'));
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText(date)).toBeVisible();
    expect(screen.queryByText('Active', { selector: '.ws-pill' })).toBeNull();
    expect(screen.getByText('Monthly estimate after trial')).toBeVisible();
    expect(screen.queryByText('Cost each month')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review plan & seats' })).toBeNull();
  });

  it('opens Plan & seats only when available and never treats a free trial as a zero renewal', async () => {
    const openBilling = vi.fn();
    show({ renewal: { status: 'trialing' }, runRate: { monthly: 0, status: 'trialing' } }, openBilling);
    fireEvent.click(await screen.findByText('Account overview'));
    expect(screen.getByText(/Ask Billing for the price/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Review plan & seats' }));
    expect(openBilling).toHaveBeenCalledOnce();
  });

  it('links an active account to its next bill and distinguishes annual and monthly prices', async () => {
    const openBilling = vi.fn();
    show({ renewal: { status: 'active' }, runRate: { monthly: 4500, interval: 'year', periodAmount: 54000 },
      security: { withAuthenticator: 0, activeUsers: 1 } }, openBilling);
    fireEvent.click(await screen.findByText('Account overview'));
    expect(screen.getByText('Monthly equivalent before GST')).toBeVisible();
    expect(screen.getByText('The only active person has no authenticator set up.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Check renewal price' }));
    expect(openBilling).toHaveBeenCalledOnce();
  });

  it('keeps overdue billing visible when the account can still sign in', async () => {
    show({ renewal: { status: 'past_due' } });
    fireEvent.click(await screen.findByText('Account overview'));
    expect(screen.getByText('Payment overdue')).toBeVisible();
  });

  it('never shows a run rate that looks like an answer when a line has no price', async () => {
    show({ runRate: { monthly: null, currency: 'INR', interval: 'month', status: 'active', unpriced: ['People'] } });
    expect(await screen.findByText(/not priced yet \(People\)/)).toBeInTheDocument();
  });

  it('shows the monthly run rate when every line is priced', async () => {
    show({ runRate: { monthly: 4500, currency: 'INR', interval: 'month', status: 'active', unpriced: [] } });
    expect(await screen.findByText('Cost each month')).toBeInTheDocument();
  });

  it('repeats what the reader-check job decided, rather than judging a second time', async () => {
    show({
      dataHealth: {
        status: 'attention',
        issues: 2,
        sources: [
          { key: 'readers', label: 'Attendance readers', total: 3, issues: 2 },
          { key: 'email', label: 'E-mail delivery', total: 9, issues: 0 },
        ],
        alerts: [{ title: 'Gate reader has stopped reporting', severity: 'high', orgId: 'org1', since: '2026-11-13T00:00:00.000Z' }],
      },
    });
    expect(await screen.findByText('Data health')).toBeInTheDocument();
    expect(screen.getByText('2 to fix')).toBeInTheDocument();
    expect(screen.getByText('3, 2 to fix')).toBeInTheDocument();
    expect(screen.getByText('Gate reader has stopped reporting')).toBeInTheDocument();
  });

  it('says there is nothing to sync, rather than showing a reassuring tick', async () => {
    show({ dataHealth: { status: 'none', issues: 0, sources: [], alerts: [] } });
    expect(await screen.findByText(/Nothing to sync/)).toBeInTheDocument();
    expect(screen.queryByText('All sources working')).not.toBeInTheDocument();
  });

  it('counts one person as a person, not "All 1 active people"', async () => {
    show({ security: { withAuthenticator: 1, activeUsers: 1 } });
    expect(await screen.findByText('The one active person on the account.')).toBeInTheDocument();
  });

  it('shows how many people have an authenticator set up', async () => {
    show({ security: { withAuthenticator: 1, activeUsers: 4 } });
    expect(await screen.findByText('Security')).toBeInTheDocument();
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(screen.getByText(/1 of 4 active people/)).toBeInTheDocument();
  });

  it('leaves each panel out when the server sent nothing for it', async () => {
    show({});
    expect(await screen.findByText('Anand Traders')).toBeInTheDocument();
    expect(screen.queryByText('What the account is made of')).not.toBeInTheDocument();
    expect(screen.queryByText('Data health')).not.toBeInTheDocument();
    expect(screen.queryByText('Security')).not.toBeInTheDocument();
  });
});
