import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionContext } from '@ui/permissions/context';

const exportRows = vi.hoisted(() => vi.fn());
vi.mock('@ui/components/ListToolbar', () => ({ exportRows }));
const api = vi.hoisted(() => ({ listBranches: vi.fn(), createBranch: vi.fn(), updateBranch: vi.fn(), deleteBranch: vi.fn(), apiFetch: vi.fn() }));
vi.mock('@platform/admin/admin', () => ({
  listBranches: (...a) => api.listBranches(...a),
  createBranch: (...a) => api.createBranch(...a),
  updateBranch: (...a) => api.updateBranch(...a),
  deleteBranch: (...a) => api.deleteBranch(...a),
}));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => api.apiFetch(...a) }));
vi.mock('@platform/context', () => ({ orgId: () => 'org1', hasApp: () => false, platformContext: () => ({ apps: [] }) }));
vi.mock('@ui/components/ui/Drawer', () => ({ default: ({ open, title, actions, children }) => (open ? <div role="dialog" aria-label={title}>{actions}{children}</div> : null) }));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: vi.fn(async () => true) }));

import { SettingsBranches, branchRows } from './SettingsBranches';
import CloseCompanyPage from './CloseCompanyPage';

const HO = { id: 'b1', branchCode: 'HO', branchName: 'Head Office', city: 'Bengaluru', state: 'Karnataka', addressLine1: 'MG Road', gstin: '29ABCDE1234F1Z5', isActive: true };
const B2 = { id: 'b2', branchCode: 'BRB42', branchName: 'Branch B', state: 'Karnataka', addressLine1: 'X', gstin: '', isActive: false };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listBranches.mockResolvedValue({ branches: [HO, B2] });
});

/* Redesign W-R5: Branches is a Workspace directory on the server's records. */
describe('Branches', () => {
  it.each(['added', 'renamed'])('requires a fresh review when a matching branch is %s', async change => {
    exportRows.mockClear();
    render(<SettingsBranches orgId="org1" />);
    await screen.findByText('Branch B');
    const branches = change === 'added'
      ? [HO, B2, { ...B2, id: 'b3', branchCode: 'THREE', branchName: 'Branch C' }]
      : [HO, { ...B2, branchName: 'Branch C' }];
    api.listBranches.mockResolvedValue({ branches, download: { orgId: 'org1', expiresAt: new Date(Date.now() + 60000) } });
    const button = screen.getByRole('button', { name: 'Export' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('branches changed');
    expect(exportRows).not.toHaveBeenCalled();
    expect(screen.getByText('Branch C')).toBeVisible();
    fireEvent.click(button);
    await waitFor(() => expect(exportRows).toHaveBeenCalledTimes(1));
    expect(exportRows.mock.calls[0][0].rows).toHaveLength(branches.length);
  });

  it('cancels a branch export if the screen closes during the access check', async () => {
    exportRows.mockClear();
    const { unmount } = render(<SettingsBranches orgId="org1" />);
    await screen.findByText('Branch B');
    let finish;
    api.listBranches.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    unmount();
    await act(async () => finish({ branches: [HO, B2], download: { orgId: 'org1', expiresAt: new Date(Date.now() + 60000) } }));
    expect(exportRows).not.toHaveBeenCalled();
  });

  it('stops a stale branch export and refreshes the visible rows', async () => {
    render(<SettingsBranches orgId="org1" company={{ name: 'A' }} />);
    await screen.findByText('Branch B');
    api.listBranches.mockResolvedValueOnce({ branches: [HO], download: { orgId: 'org1', expiresAt: new Date(Date.now() + 60000) } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('branches changed');
    expect(api.listBranches).toHaveBeenLastCalledWith('org1', { download: true });
    expect(screen.queryByText('Branch B')).toBeNull();
  });

  it('searches and sorts', () => {
    expect(branchRows([HO, B2], { q: 'bengal' }).map((b) => b.id)).toEqual(['b1']);
    expect(branchRows([HO, B2], { sort: 'branchCode', dir: -1 }).map((b) => b.id)).toEqual(['b1', 'b2']);
  });

  it('counts from the records and opens a branch in the drawer', async () => {
    render(<SettingsBranches orgId="org1" company={{ name: 'A' }} />);
    expect(await screen.findByText('Head Office')).toBeInTheDocument();
    expect(screen.getByText(/1 marked inactive/)).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Head Office' }));
    const drawer = within(screen.getByRole('dialog', { name: 'Head Office' }));
    expect(drawer.getByText('MG Road')).toBeInTheDocument();
  });

  it.each([false, true])('checks edit access on branch row actions and the details drawer (%s)', async (editor) => {
    const permissions = new Set(['MASTERS::Company/Branch setup::VIEW']);
    if (editor) permissions.add('MASTERS::Company/Branch setup::EDIT');
    render(
      <PermissionContext.Provider value={{ loading: false, permissions, can: (key) => permissions.has(key) }}>
        <SettingsBranches orgId="org1" company={{}} />
      </PermissionContext.Provider>
    );
    const branch = await screen.findByRole('button', { name: 'Head Office' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Head Office' }));
    const edit = screen.getByRole('button', { name: 'Edit' });
    const status = screen.getByRole('button', { name: 'Mark inactive' });
    if (editor) {
      expect(edit).not.toHaveAttribute('aria-disabled');
      expect(status).not.toHaveAttribute('aria-disabled');
      fireEvent.click(edit);
      expect(screen.getByRole('dialog', { name: 'Edit branch' })).toBeVisible();
    } else {
      expect(edit).toHaveAttribute('aria-disabled', 'true');
      expect(status).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(status);
      expect(api.updateBranch).not.toHaveBeenCalled();
      fireEvent.click(branch);
      expect(within(screen.getByRole('dialog', { name: 'Head Office' })).getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('lets the reader clear the search and state filter together', async () => {
    api.listBranches.mockResolvedValue({ branches: [HO, { ...B2, state: 'Maharashtra' }] });
    render(<SettingsBranches orgId="org1" company={{}} />);
    const search = await screen.findByRole('searchbox', { name: 'Search branches' });
    const state = screen.getByLabelText('State');
    fireEvent.change(state, { target: { value: 'Maharashtra' } });
    fireEvent.change(search, { target: { value: 'Head Office' } });
    expect(screen.getByText('No branch matches these filters.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(search).toHaveValue('');
    expect(state).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Head Office' })).toBeVisible();
  });

  it('refuses a branch without its state before calling the server', async () => {
    render(<SettingsBranches orgId="org1" company={{}} />);
    await screen.findByText('Head Office');
    fireEvent.click(screen.getByRole('button', { name: /Add branch/ }));
    const drawer = within(screen.getByRole('dialog', { name: 'Add a branch' }));
    fireEvent.change(drawer.getByLabelText(/Branch code/), { target: { value: 'NEW' } });
    fireEvent.submit(drawer.getByRole('button', { name: 'Add branch' }).closest('form'));
    expect(await drawer.findByRole('alert')).toHaveTextContent('Choose the state the branch is in.');
    expect(api.createBranch).not.toHaveBeenCalled();
  });

  /* Audit 21 Nov 2026: every visit sent a PATCH to the head office. Reading never writes now; the fill is offered. */
  it('does not write on load, and fills the head office only when asked', async () => {
    api.listBranches.mockResolvedValue({ branches: [{ ...HO, city: '' }, B2] });
    api.updateBranch.mockResolvedValue({ branch: HO });
    render(<SettingsBranches orgId="org1" company={{ name: 'A', city: 'Bengaluru' }} />);
    const fill = await screen.findByRole('button', { name: 'Fill in from the company profile' });
    expect(api.updateBranch).not.toHaveBeenCalled();
    fireEvent.click(fill);
    await waitFor(() => expect(api.updateBranch).toHaveBeenCalledWith('org1', 'b1', expect.objectContaining({ city: 'Bengaluru' })));
  });

  it('a failed list offers a retry instead of an empty directory', async () => {
    api.listBranches.mockRejectedValueOnce(new Error('down'));
    render(<SettingsBranches orgId="org1" company={{}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Head Office')).toBeInTheDocument();
  });
});

/* Redesign W-R9: closing waits for a fresh export and the typed name. */
describe('Close company', () => {
  const present = () => ({
    canClose: true, noticeDays: 30, orgName: 'Anand Traders', lastFullExportAt: new Date().toISOString(),
  });
  const planned = () => ({
    status: 'SCHEDULED', orgName: 'Anand Traders',
    requestedAt: new Date().toISOString(), deleteAfter: new Date(Date.now() + 86400000).toISOString(),
  });

  it('needs a fresh export and the name typed before asking, then shows the confirmed date', async () => {
    const closure = planned();
    api.apiFetch.mockResolvedValueOnce(present()).mockResolvedValueOnce({ closure });
    render(<CloseCompanyPage companyName="Anand Traders" />);
    const go = await screen.findByRole('button', { name: 'Close company after 30 days' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type Anand Traders to confirm'), { target: { value: 'anand traders' } });
    expect(go).toBeEnabled();
    fireEvent.click(go);
    expect(await screen.findByRole('heading', { name: 'Closure scheduled' })).toBeVisible();
    expect(api.apiFetch).toHaveBeenLastCalledWith('/orgs/org1/closure', { method: 'POST', body: { confirmName: 'anand traders', reason: null } });
    expect(api.apiFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Deletion can begin')).toBeVisible();
  });

  it('keeps closure disabled when the typed name matches but the full export has expired', async () => {
    api.apiFetch.mockResolvedValueOnce({ ...present(), lastFullExportAt: new Date(Date.now() - 86401000).toISOString() });
    render(<CloseCompanyPage companyName="Anand Traders" />);
    const go = await screen.findByRole('button', { name: 'Close company after 30 days' });
    fireEvent.change(screen.getByLabelText('Type Anand Traders to confirm'), { target: { value: 'Anand Traders' } });
    expect(go).toBeDisabled();
    expect(screen.getByText('Download the full export first.')).toBeVisible();
    expect(api.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('explains why a partial download does not meet the full export requirement', async () => {
    const current = { ...present(), lastFullExportAt: null };
    api.apiFetch.mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ export: { withheld: [{ domain: 'payroll', reason: 'Payroll needs an authenticator code.' }] } })
      .mockResolvedValueOnce(current);
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:export'),
      revokeObjectURL: vi.fn(),
    }));
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      render(<CloseCompanyPage companyName="Anand Traders" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Download full export' }));
      expect(await screen.findByText(/This file leaves out records/)).toBeVisible();
      expect(screen.getByText(/Payroll needs an authenticator code/)).toBeVisible();
      expect(screen.queryByText('Ready to use')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Type Anand Traders to confirm'), { target: { value: 'Anand Traders' } });
      expect(screen.getByRole('button', { name: 'Close company after 30 days' })).toBeDisabled();
    } finally {
      download.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('a scheduled closure can be cancelled', async () => {
    const closure = planned();
    api.apiFetch.mockResolvedValueOnce({ ...present(), closure })
      .mockResolvedValueOnce({ closure: { ...closure, status: 'CANCELLED' } });
    render(<CloseCompanyPage companyName="Anand Traders" />);
    fireEvent.click(await screen.findByRole('button', { name: /Cancel the closure/ }));
    expect(await screen.findByRole('heading', { name: 'Ask to close' })).toBeVisible();
    expect(api.apiFetch).toHaveBeenLastCalledWith('/orgs/org1/closure', { method: 'DELETE' });
  });

  it('shows the scheduled date without a cancellation action after the notice period ends', async () => {
    api.apiFetch.mockResolvedValueOnce({ ...present(), closure: { ...planned(), deleteAfter: new Date(Date.now() - 86400000).toISOString() } });
    render(<CloseCompanyPage companyName="Anand Traders" />);
    expect(await screen.findByRole('heading', { name: 'Closure scheduled' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Cancel the closure/ })).not.toBeInTheDocument();
  });
});
