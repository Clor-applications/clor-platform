import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionContext } from '@ui/permissions/context';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@ui/components/ui/notify', async (load) => ({ ...(await load()), confirmDialog: confirm }));

const api = vi.hoisted(() => ({
  getPolicy: vi.fn(), savePolicy: vi.fn(), getProviders: vi.fn(), getMySessions: vi.fn(), getAuthEvents: vi.fn(), revokeMySessions: vi.fn(), changePassword: vi.fn(),
  listAudit: vi.fn(), listAuditFacets: vi.fn(), exportRows: vi.fn(),
}));
vi.mock('@platform/admin/security', () => ({
  getPolicy: () => api.getPolicy(), savePolicy: (p) => api.savePolicy(p), getProviders: () => api.getProviders(), getMySessions: () => api.getMySessions(),
  getAuthEvents: () => api.getAuthEvents(), revokeMySessions: () => api.revokeMySessions(), changePassword: (...a) => api.changePassword(...a),
}));
vi.mock('@ui/profile/AuthenticatorCard', () => ({ default: () => <section aria-label="Authenticator app" /> }));
vi.mock('@platform/admin/audit', () => ({ listAudit: (f) => api.listAudit(f), listAuditFacets: () => api.listAuditFacets() }));
vi.mock('@platform/context', () => ({ hasApp: () => true, currentUser: () => null }));
vi.mock('@ui/components/ListToolbar', () => ({ exportRows: (a) => api.exportRows(a) }));

import SecuritySettings from './SecuritySettings';
import AuditTrail, { messageWords } from './AuditTrail';

const POLICY = { maxFailedLogins: 5, lockoutMinutes: 15, sessionDays: 30, accessTokenMinutes: 15, passwordMinLength: 10, requireAdminTwoFactor: false, makerChecker: 'AUTO' };

const renderRules = ({ canEdit = true, ...props } = {}) => render(
  <PermissionContext.Provider value={{ loading: false, can: (key) => canEdit && key === 'SETTINGS::Users::EDIT' }}>
    <SecuritySettings {...props} />
  </PermissionContext.Provider>
);

beforeEach(() => {
  confirm.mockReset();
  Object.values(api).forEach((f) => f.mockReset());
  api.getPolicy.mockResolvedValue({ policy: POLICY });
  api.savePolicy.mockImplementation(async (p) => ({ policy: p }));
  api.getProviders.mockResolvedValue({ local: { name: 'Email and password' }, providers: [{ id: 'p1', name: 'Okta', kind: 'OIDC', enabled: false, emailDomains: 'neev.in' }] });
  api.getMySessions.mockResolvedValue({ sessions: [{ id: 's1', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0', ip: '10.0.0.1', createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() }] });
  api.getAuthEvents.mockResolvedValue({ events: [{ id: 'e1', eventType: 'LOGIN_FAILED', createdAt: new Date().toISOString(), userEmail: 'a@neev.in', ip: '10.0.0.2' }] });
  api.listAuditFacets.mockResolvedValue({ entities: ['INVOICE'], actions: ['UPDATE'] });
  const event = { id: 'a1', at: new Date().toISOString(), action: 'UPDATE', entity: 'INVOICE', message: 'Invoice INV-7 edited', metadata: { changes: { total: { from: 12000, to: 1200 } } }, by: { name: 'Asha', email: 'asha@neev.in' } };
  const entries = ['a1', 'c2', 'a3'].map(id => ({ ...event, message: id === 'a1' ? event.message : 'Other change', branchId: 'west', id }));
  const report = { orgId: 'A', accountId: 'c', viewerId: 'user', branchIds: ['west'], total: 3, canExport: true, asOf: '2025-02-01T00:00:00Z' };
  api.listAudit.mockImplementation(({ cursor, report: mode }) => Promise.resolve({
    ...report, entries: mode === 'export' ? entries : cursor ? entries.slice(2) : entries.slice(0, 2),
    nextCursor: cursor || mode === 'export' ? null : 'c2',
  }));
});

/* Redesign W-R7: the security pages, rebuilt on the Workspace kit, keep what they did. */
describe('sign-in and sessions', () => {
  it('saves the rules only once something changed, and shows methods, sessions and the log', async () => {
    renderRules({ openScreen: () => {} });
    const save = await screen.findByRole('button', { name: /Save rules/ });
    expect(save).toBeDisabled();
    expect(await screen.findByText('Okta')).toBeInTheDocument();
    expect(await screen.findByText('Firefox on Mac')).toBeInTheDocument();
    expect(await screen.findByText('Wrong password')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Owners and administrators must use an authenticator app/));
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(api.savePolicy).toHaveBeenCalledWith(expect.objectContaining({ requireAdminTwoFactor: true })));
    await waitFor(() => expect(save).toBeDisabled());
  });

  it('says after saving who the rules now keep out', async () => {
    api.savePolicy.mockImplementation(async (p) => ({ policy: p, keptOut: { unconfirmed: 2, outsideDomains: 1 } }));
    renderRules();
    const save = await screen.findByRole('button', { name: /Save rules/ });
    fireEvent.click(screen.getByLabelText(/Require a confirmed email address/));
    fireEvent.click(save);
    expect(await screen.findByRole('status')).toHaveTextContent('Sign-in rules saved. 2 people must confirm their email before they can open this company. 1 person with an address outside the allowed domains can no longer open it.');
  });

  it('shows an inline range error and clears the draft after the server returns its saved values', async () => {
    api.savePolicy.mockImplementation(async (p) => ({ policy: { ...p, allowedEmailDomains: 'example.test' } }));
    renderRules();
    const min = await screen.findByRole('spinbutton', { name: 'Minimum length' });
    const save = screen.getByRole('button', { name: 'Save rules' });
    fireEvent.change(min, { target: { value: '4' } });
    expect(min).toHaveAccessibleDescription('Enter a whole number from 8 to 64.');
    expect(save).toBeDisabled();
    expect(api.savePolicy).not.toHaveBeenCalled();
    fireEvent.change(min, { target: { value: '12' } });
    const domain = screen.getByRole('textbox', { name: /Allowed email domains/ });
    fireEvent.change(domain, { target: { value: ' EXAMPLE.TEST ' } });
    fireEvent.click(save);
    expect(await screen.findByText('Sign-in rules saved.')).toBeInTheDocument();
    expect(domain).toHaveValue('example.test');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(save).toBeDisabled();
  });

  it('keeps the rules view only for people without edit permission', async () => {
    renderRules({ canEdit: false });
    expect(await screen.findByText('View only')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Minimum length' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save rules' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Sign out other devices' })).toBeEnabled();
  });

  it('offers a device-list retry and signs out other devices only when confirmed', async () => {
    api.getMySessions.mockRejectedValueOnce(new Error('down'));
    api.revokeMySessions.mockResolvedValue({ ok: true });
    renderRules();
    const devices = within(await screen.findByRole('region', { name: 'Your devices' }));
    fireEvent.click(await devices.findByRole('button', { name: 'Try again' }));
    const signOut = await devices.findByRole('button', { name: 'Sign out other devices' });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(signOut);
    await waitFor(() => expect(signOut).toBeEnabled());
    expect(api.revokeMySessions).not.toHaveBeenCalled();
    confirm.mockImplementationOnce(async ({ action }) => { await action(); return true; });
    fireEvent.click(signOut);
    expect(await devices.findByText('Signed out your other devices.')).toBeInTheDocument();
    expect(api.revokeMySessions).toHaveBeenCalledTimes(1);
  });

  it('refuses a password change whose two new passwords differ', async () => {
    renderRules();
    await screen.findByRole('button', { name: /Save rules/ });
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-pass-1' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-pass-1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'new-pass-2' } });
    fireEvent.click(screen.getByRole('button', { name: /Change password/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The new passwords do not match');
    expect(api.changePassword).not.toHaveBeenCalled();
    /* Tied to the confirm field, which takes the focus. */
    const confirm = screen.getByLabelText('Confirm new password');
    expect(confirm).toHaveAttribute('aria-invalid', 'true');
    expect(confirm).toHaveAccessibleDescription('The new passwords do not match.');
    expect(confirm).toHaveFocus();
  });

  it('a failed read of the rules offers a retry', async () => {
    api.getPolicy.mockRejectedValueOnce(new Error('down'));
    renderRules();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Save rules/ })).toBeInTheDocument();
  });
});

describe('audit trail', () => {
  it('lists entries with their diff, pages on, and exports what is shown', async () => {
    render(<AuditTrail />);
    const row = (await screen.findByText('Invoice INV-7 edited')).closest('tr');
    expect(within(row).getByText('12000')).toBeInTheDocument();
    /* The kind of change, in the past tense and as plain words: "Update" in a pill read as a button. */
    expect(within(row).getByText('Updated')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Load older entries/ }));
    await waitFor(() => expect(api.listAudit).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c2' })));
    fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
    await waitFor(() => expect(api.exportRows).toHaveBeenCalled());
    expect(api.exportRows.mock.calls[0][0].rows).toHaveLength(3);
    expect(api.exportRows.mock.calls[0][0].rows[0]).toMatchObject({ action: 'UPDATE', by: 'Asha' });
  });
});

describe('audit messages in words', () => {
  it('reads a recorded request as the change it made, and passes written messages through', () => {
    expect(messageWords('POST payroll/loans', 'PAYROLL_LOAN', 'CREATE')).toBe('Added loan');
    expect(messageWords('DELETE /people/employees/cmvlfk92n0000g9itcr6ork1k', 'EMPLOYEE', 'DELETE')).toBe('Removed employee');
    expect(messageWords('PATCH people/leave-policies/12', '', 'UPDATE')).toBe('Changed leave policy');
    expect(messageWords('Invoice INV-7 edited', 'INVOICE', 'UPDATE')).toBe('Invoice INV-7 edited');
  });
});
