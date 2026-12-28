import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listSetups: vi.fn(), saveSetup: vi.fn(), renameSetup: vi.fn(), deleteSetup: vi.fn(),
  startClient: vi.fn(), listClientStarts: vi.fn(), resendClientStart: vi.fn(), cancelClientStart: vi.fn(),
}));
vi.mock('@platform/admin/setups', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
const ask = vi.hoisted(() => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: (...a) => ask.confirmDialog(...a), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import CompanySetups from './CompanySetups';

const AREAS = [
  { key: 'roles', label: 'Roles', description: 'Who may do what.' },
  { key: 'leave', label: 'Leave policies', description: 'Leave types and their days.' },
];
const SETUP = { id: 's1', name: 'Retail standard', sourceOrgId: 'c2', sourceName: 'Client A Traders', areas: ['roles', 'leave'], createdAt: '2026-12-07T10:00:00Z', createdByName: 'Meera' };
const tenant = { id: 'c1', name: 'Meera & Co', accountId: 'A' };
const allCompanies = [tenant, { id: 'c2', name: 'Client A Traders', accountId: 'B' }];

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listSetups.mockResolvedValue({ setups: [SETUP], areas: AREAS });
  api.listClientStarts.mockResolvedValue({ starts: [] });
  api.saveSetup.mockResolvedValue({ setup: SETUP });
  api.startClient.mockResolvedValue({ start: { id: 'st1' } });
  ask.confirmDialog.mockReset().mockResolvedValue(true);
});

describe('Admin center → Company setups', () => {
  it('says so plainly when there are no setups', async () => {
    api.listSetups.mockResolvedValue({ setups: [], areas: AREAS });
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    expect(await screen.findByText(/No setups yet/)).toBeInTheDocument();
  });

  it('lists setups with source company, areas, date and saver', async () => {
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    const row = (await screen.findByText('Retail standard')).closest('tr');
    expect(within(row).getByText('Client A Traders')).toBeInTheDocument();
    expect(within(row).getByText('Roles, Leave policies')).toBeInTheDocument();
    expect(within(row).getByText('Meera')).toBeInTheDocument();
  });

  it('saves a setup from any company the caller reaches, with the areas ticked', async () => {
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    await screen.findByText('Retail standard');
    fireEvent.click(screen.getByRole('button', { name: /Save a setup/ }));
    fireEvent.change(screen.getByLabelText('Company to copy from'), { target: { value: 'c2' } });
    fireEvent.change(screen.getByLabelText('Setup name'), { target: { value: 'Shops' } });
    fireEvent.click(screen.getByLabelText('Roles'));
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
    await waitFor(() => expect(api.saveSetup).toHaveBeenCalledWith({ orgId: 'c2', name: 'Shops', areas: ['leave'] }));
    expect(await screen.findByText('Saved “Shops”.')).toBeInTheDocument();
  });

  it('starts a client from a setup with the company name, email and areas', async () => {
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    fireEvent.click(await screen.findByRole('button', { name: /Start a client/ }));
    fireEvent.change(screen.getByLabelText('Client’s company name'), { target: { value: 'Bharat Stores' } });
    fireEvent.change(screen.getByLabelText('Client’s email'), { target: { value: 'owner@bharat.in' } });
    fireEvent.click(screen.getByRole('button', { name: /Send to the client/ }));
    await waitFor(() => expect(api.startClient).toHaveBeenCalledWith('s1', { companyName: 'Bharat Stores', clientEmail: 'owner@bharat.in', areas: ['roles', 'leave'] }));
  });

  it('shows a client waiting, with resend and cancel', async () => {
    api.listClientStarts.mockResolvedValue({ starts: [{ id: 'st1', companyName: 'Bharat Stores', clientEmail: 'owner@bharat.in', status: 'waiting', sendCount: 1, delivery: 'sent', lastSentAt: '2026-12-07T10:00:00Z' }] });
    api.cancelClientStart.mockResolvedValue({ cancelled: true });
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    expect(await screen.findByText('Waiting for the client')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(api.cancelClientStart).toHaveBeenCalledWith('st1', 1));
  });

  it('deletes a setup after asking', async () => {
    api.deleteSetup.mockResolvedValue(null);
    render(<CompanySetups tenant={tenant} allCompanies={allCompanies} />);
    fireEvent.click(await screen.findByRole('button', { name: /Delete/ }));
    await waitFor(() => expect(api.deleteSetup).toHaveBeenCalledWith('s1'));
    expect(ask.confirmDialog).toHaveBeenCalled();
  });
});

const client = { id: 'st1', setupId: 's1', companyName: 'Bharat Stores', clientEmail: 'owner@example.test', status: 'waiting', sendCount: 2, delivery: 'sent', lastSentAt: '2026-12-07T22:00:00Z' };

it('keeps a failed client list out of the figures and recovers without sending', async () => {
  api.listClientStarts.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ starts: [client] });
  render(<CompanySetups tenant={tenant} />);
  expect(await screen.findByText(/Could not check client invitations/)).toBeVisible();
  expect(screen.queryByText('waiting for the client')).toBeNull();
  expect(screen.getByRole('button', { name: /Start a client/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh invitations' }));
  expect(await screen.findByText('Bharat Stores')).toBeVisible();
  expect(screen.getByText(/8 Dec 2026/)).toBeVisible();
  expect(screen.getByRole('button', { name: /Delete/ })).toBeDisabled();
  expect(api.startClient).not.toHaveBeenCalled();
});

it('checks the company and warns that replacement stops the old link, then recovers after a lost reply', async () => {
  api.listClientStarts.mockResolvedValueOnce({ starts: [client] }).mockResolvedValue({ starts: [{ ...client, sendCount: 3, delivery: 'waiting' }] });
  api.resendClientStart.mockRejectedValue(new Error('lost response'));
  render(<CompanySetups tenant={tenant} />);
  const resend = await screen.findByRole('button', { name: /Resend/ });
  ask.confirmDialog.mockResolvedValueOnce(false);
  fireEvent.click(resend);
  expect(ask.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/owner@example.test.*old link/i) }));
  expect(api.resendClientStart).not.toHaveBeenCalled();
  fireEvent.click(resend);
  await waitFor(() => expect(api.resendClientStart).toHaveBeenCalledWith('st1', 2));
  expect(await screen.findByText(/Email waiting/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull();
  expect(screen.getByText(/Check the latest invitation/)).toBeVisible();
  expect(api.resendClientStart).toHaveBeenCalledTimes(1);
});

it('reports a stopped email separately from the client’s decision', async () => {
  api.startClient.mockResolvedValue({ start: { ...client, delivery: 'stopped' } });
  render(<CompanySetups tenant={tenant} />);
  fireEvent.click(await screen.findByRole('button', { name: /Start a client/ }));
  fireEvent.change(screen.getByLabelText('Client’s company name'), { target: { value: client.companyName } });
  fireEvent.change(screen.getByLabelText('Client’s email'), { target: { value: client.clientEmail } });
  fireEvent.click(screen.getByRole('button', { name: /Send to the client/ }));
  expect(await screen.findByText(/Email stopped/)).toBeVisible();
  expect(screen.queryByText(/Sent to owner/)).toBeNull();
});

it('offers cancellation without another send if the original administrator is unavailable', async () => {
  api.listClientStarts.mockResolvedValue({ starts: [{ ...client, blocked: true }] });
  render(<CompanySetups tenant={tenant} />);
  expect(await screen.findByText(/Check the original sender/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
});
