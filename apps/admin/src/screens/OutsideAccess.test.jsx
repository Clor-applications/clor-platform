import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PermissionContext } from '@ui/permissions/context';

/*
 * GAP-006: Workspace → Outside access lists the people from other
 * accounts the company let in, in words (never colour alone), with only the
 * actions their state allows; an ended grant offers none.
 */

const api = {
  listOutsideAccess: vi.fn(),
  addOutsideAccess: vi.fn(),
  changeOutsideAccess: vi.fn(),
  pauseOutsideAccess: vi.fn(),
  resumeOutsideAccess: vi.fn(),
  endOutsideAccess: vi.fn(),
};
vi.mock('@platform/admin/outsideAccess', () => api);

const { default: OutsideAccess } = await import('./OutsideAccess');
const { actionsFor, appsText } = await import('./outsideAccessModel');

/* Access that ends some months from today, whatever today is: a past end date cannot be kept on a change. */
const ENDS = new Date(Date.now() + 330 * 60_000 + 150 * 86_400_000).toISOString().slice(0, 10);
const row = (over) => ({
  id: 'o1', updatedAt: '2026-10-24T00:00:00.000Z', person: { id: 'u1', name: 'Ravi Menon', email: 'ravi@firm.example', code: null }, from: { code: 'FIRM', name: 'Menon & Co' },
  status: 'ACTIVE', effective: 'ACTIVE', apps: ['accounting'], expiresAt: `${ENDS}T00:00:00Z`, grantedBy: 'Asha', grantedAt: '2026-10-24T00:00:00Z',
  endedBy: null, endedAt: null, reason: null, ...over,
});
const APPS = ['accounting', 'payroll', 'people', 'attendance'];
const renderOutsideAccess = (granted = ['VIEW', 'CREATE', 'EDIT'], props = {}) =>
  render(
    <PermissionContext.Provider value={{ can: (key) => granted.some((action) => key === `SETTINGS::Users::${action}`) }}>
      <OutsideAccess tenant={{ id: "company", name: "North Office" }} {...props} />
    </PermissionContext.Provider>
  );

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('the list', () => {
  it('says who, from where, what they may use, until when, and who granted it', async () => {
    api.listOutsideAccess.mockResolvedValue({
      apps: APPS,
      outsideAccess: [
        row(),
        row({ id: 'o2', person: { id: 'u2', name: 'Auditor', email: 'a@audit.example' }, status: 'SUSPENDED', effective: 'SUSPENDED', apps: null, expiresAt: null, endedBy: 'Asha', endedAt: '2026-10-25T00:00:00Z', reason: 'Audit paused', grantedBy: null }),
        row({ id: 'o3', person: { id: 'u3', name: 'Old CA', email: 'old@ca.example' }, effective: 'EXPIRED' }),
      ],
    });
    renderOutsideAccess();
    await waitFor(() => expect(screen.getByText('Ravi Menon')).toBeTruthy());
    expect(screen.getAllByText(/from Menon & Co/).length).toBe(3);
    expect(screen.getAllByText('Books').length).toBeGreaterThan(0);
    expect(screen.getByText('Everything the company has')).toBeTruthy();
    expect(screen.getByText('Paused')).toBeTruthy();
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.getByText('Carried over')).toBeTruthy();
    expect(screen.getByText(/Audit paused/)).toBeTruthy();
    expect(screen.getByLabelText('Resume access for Auditor')).toBeTruthy();
    expect(screen.queryByLabelText('Pause access for Auditor')).toBeNull();
  });

  it('says how somebody gets here when nobody has', async () => {
    api.listOutsideAccess.mockResolvedValue({ apps: APPS, outsideAccess: [] });
    renderOutsideAccess();
    await waitFor(() => expect(screen.getByText('No accountant or auditor has access yet.')).toBeTruthy());
  });
});

it('keeps grant history visible and hides write actions for a viewer', async () => {
  api.listOutsideAccess.mockResolvedValue({ apps: APPS, outsideAccess: [row()] });
  renderOutsideAccess(['VIEW']);
  expect(await screen.findByText('Ravi Menon')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add accountant' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Change access for Ravi Menon' })).not.toBeInTheDocument();
});

describe('changing it', () => {
  it('changes only the apps, keeping the existing end time', async () => {
    api.listOutsideAccess.mockResolvedValue({ apps: APPS, outsideAccess: [row()] });
    api.changeOutsideAccess.mockResolvedValue({ ok: true });
    renderOutsideAccess();
    fireEvent.click(await screen.findByLabelText('Change access for Ravi Menon'));
    fireEvent.click(screen.getByLabelText('Payroll'));
    fireEvent.click(screen.getByRole('button', { name: 'Review access' }));
    expect(api.changeOutsideAccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(api.changeOutsideAccess).toHaveBeenCalled());
    const [id, patch] = api.changeOutsideAccess.mock.calls[0];
    expect(id).toBe('o1');
    expect(patch.apps).toEqual(['accounting', 'payroll']);
    expect(patch).not.toHaveProperty('expiresAt');
    expect(patch.reviewedAt).toBe(row().updatedAt);
  });

  it('ending asks first and records why', async () => {
    api.listOutsideAccess.mockResolvedValue({ apps: APPS, outsideAccess: [row()] });
    api.endOutsideAccess.mockResolvedValue({ ok: true });
    renderOutsideAccess();
    fireEvent.click(await screen.findByLabelText('End access for Ravi Menon'));
    fireEvent.change(screen.getByPlaceholderText('Kept in the history'), { target: { value: 'Engagement over' } });
    fireEvent.click(screen.getByRole('button', { name: 'End' }));
    await waitFor(() => expect(api.endOutsideAccess).toHaveBeenCalledWith('o1', 'Engagement over', row().updatedAt));
  });
});

describe('the rules', () => {
  it('an ended grant offers nothing; a paused one offers resume', () => {
    expect(actionsFor({ status: 'REVOKED' })).toEqual([]);
    expect(actionsFor({ status: 'SUSPENDED' })).toEqual(['resume', 'change', 'end']);
    expect(actionsFor({ status: 'ACTIVE' })).toEqual(['pause', 'change', 'end']);
    expect(appsText(null)).toBe('Everything the company has');
    expect(appsText(['accounting', 'payroll'])).toBe('Books, Payroll');
  });
});

const list = { apps: APPS, outsideAccess: [row()], branch: { id: 'b1', branchName: 'West' } };
it('adds a verified address with explicit scope, review and a whole India day', async () => {
  api.listOutsideAccess.mockResolvedValue(list);
  api.addOutsideAccess.mockResolvedValue({ id: 'o1' });
  renderOutsideAccess();
  fireEvent.click(await screen.findByRole('button', { name: 'Add accountant' }));
  expect(screen.getByRole('button', { name: 'Review access' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/verified CLOR email/), { target: { value: 'test@firm.example' } });
  fireEvent.click(screen.getByLabelText('Books'));
  fireEvent.change(screen.getByLabelText(/End date in India/), { target: { value: ENDS } });
  fireEvent.click(screen.getByRole('button', { name: 'Review access' }));
  expect(api.addOutsideAccess).not.toHaveBeenCalled();
  expect(screen.getByText(/No email will be sent/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  await waitFor(() => expect(api.addOutsideAccess).toHaveBeenCalledWith('company', {
    apps: ['accounting'], email: 'test@firm.example', branchId: 'b1', expiresAt: ENDS + 'T18:29:59.999Z',
  }));
  expect(await screen.findByText('Showing one accountant')).toBeVisible();
});

it('shows the exact reminder and never substitutes another person for a missing entry', async () => {
  api.listOutsideAccess.mockResolvedValue(list);
  renderOutsideAccess(undefined, { params: { grant: 'elsewhere' } });
  expect(await screen.findByText(/entry is unavailable/)).toBeVisible();
  expect(screen.queryByText('Ravi Menon')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
  fireEvent.click(screen.getByLabelText('Ending within 30 days'));
  expect(screen.queryByText('Ravi Menon')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  fireEvent.change(screen.getByLabelText('Find an accountant'), { target: { value: 'menon & CO' } });
  expect(screen.getByText('Ravi Menon')).toBeVisible();
});

it('asks for a new date before a paused, expired grant can resume', async () => {
  api.listOutsideAccess.mockResolvedValue({ ...list, outsideAccess: [row({ status: 'SUSPENDED', effective: 'SUSPENDED', expiresAt: '2020-01-01T00:00:00Z' })] });
  renderOutsideAccess();
  expect(await screen.findByText(/Change the date, then resume/)).toBeVisible();
  expect(screen.queryByLabelText(/Resume access/)).toBeNull();
  fireEvent.click(screen.getByLabelText(/Change access/));
  expect(screen.getByRole('button', { name: 'Review access' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/End date in India/), { target: { value: ENDS } });
  fireEvent.click(screen.getByRole('button', { name: 'Review access' }));
  expect(screen.getByText(/Access stays paused/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  expect(api.changeOutsideAccess).toHaveBeenCalledWith('o1', { reviewedAt: row().updatedAt, expiresAt: ENDS + 'T18:29:59.999Z' });
  expect(api.resumeOutsideAccess).not.toHaveBeenCalled();
});

it.each([{ status: 409 }, { network: true }])('refreshes after an old or uncertain save and clears outdated results on failure %o', async error => {
  api.listOutsideAccess.mockResolvedValueOnce(list).mockRejectedValueOnce(new Error('Offline'));
  api.pauseOutsideAccess.mockRejectedValue(error);
  renderOutsideAccess();
  fireEvent.click(await screen.findByLabelText('Pause access for Ravi Menon'));
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh access' }));
  expect(await screen.findByText('Try again')).toBeVisible();
  expect(screen.queryByText('Ravi Menon')).toBeNull();
  expect(api.pauseOutsideAccess).toHaveBeenCalledTimes(1);
});

it('keeps the screen read-only for an outside person', async () => {
  api.listOutsideAccess.mockResolvedValue({ ...list, readOnly: true });
  renderOutsideAccess();
  expect(await screen.findByText(/View only/)).toBeVisible();
  expect(screen.queryByLabelText(/Change access/)).toBeNull();
  expect(screen.queryByText('Add accountant')).toBeNull();
});

it.each([{ status: 408 }, { status: 503 }, { network: true }, null])('finds the paused grant even when the original filter excludes it after %o', async failure => {
  const active = row({ expiresAt: new Date(Date.now() + 86400000).toISOString() });
  const paused = { ...active, status: 'SUSPENDED', effective: 'SUSPENDED' };
  api.listOutsideAccess.mockResolvedValueOnce({ ...list, outsideAccess: [active] })
    .mockResolvedValue({ ...list, outsideAccess: [paused, row({ id: 'o2', person: { name: 'Other', email: 'other@example.test' } })] });
  if (failure) api.pauseOutsideAccess.mockRejectedValue(failure);
  else api.pauseOutsideAccess.mockResolvedValue({});
  renderOutsideAccess();
  fireEvent.click(await screen.findByLabelText('Ending within 30 days'));
  fireEvent.click(screen.getByLabelText('Pause access for Ravi Menon'));
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh access' }));
  expect(await screen.findByText('Paused')).toBeVisible();
  expect(screen.getByText(/Requested action · Pause/)).toBeVisible();
  expect(screen.queryByText('Other')).toBeNull();
  expect(screen.queryByLabelText('Resume access for Ravi Menon')).toBeNull();
  fireEvent.click(screen.getByText('Check again'));
  expect(await screen.findByText('Paused')).toBeVisible();
  expect(api.pauseOutsideAccess).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Show all'));
  expect(screen.getByLabelText('Resume access for Ravi Menon')).toBeVisible();
});

it('looks up a new accountant by exact address and keeps other grants hidden after a lost result', async () => {
  const other = row({ id: 'o2', person: { name: 'Other', email: 'another-ravi@firm.example' } });
  api.listOutsideAccess.mockResolvedValueOnce({ ...list, outsideAccess: [] })
    .mockResolvedValueOnce({ ...list, outsideAccess: [other] }).mockResolvedValue({ ...list, outsideAccess: [other, row()] });
  api.addOutsideAccess.mockResolvedValue({});
  renderOutsideAccess();
  fireEvent.click(await screen.findByRole('button', { name: 'Add accountant' }));
  fireEvent.change(screen.getByLabelText(/verified CLOR email/), { target: { value: 'RAVI@firm.example' } });
  fireEvent.click(screen.getByLabelText('Books'));
  fireEvent.change(screen.getByLabelText(/End date in India/), { target: { value: ENDS } });
  fireEvent.click(screen.getByText('Review access'));
  fireEvent.click(screen.getByText('Grant access'));
  fireEvent.click(await screen.findByText('Refresh access'));
  expect(await screen.findByText(/Could not confirm one matching entry/)).toBeVisible();
  expect(screen.queryByText('Other')).toBeNull();
  expect(screen.queryByText('Add accountant')).toBeNull();
  fireEvent.click(screen.getByText('Check again'));
  expect(await screen.findByText('Ravi Menon')).toBeVisible();
  expect(screen.queryByText('Other')).toBeNull();
  expect(api.addOutsideAccess).toHaveBeenCalledTimes(1);
});
