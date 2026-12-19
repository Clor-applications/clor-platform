import { PermissionContext } from '@ui/permissions/context';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listAudit: vi.fn(), listAuditFacets: vi.fn() }));
vi.mock('@platform/admin/audit', () => ({ listAudit: (f) => api.listAudit(f), listAuditFacets: () => api.listAuditFacets() }));
const scope = vi.hoisted(() => ({ company: 'A', user: 'owner' }));
vi.mock('@platform/context', () => ({
  hasApp: () => scope.loaded, requestOpenScreen: vi.fn(), currentUser: () => ({ id: scope.user }),
  orgId: () => scope.company, companyStorageKey: (key) => `clor.${scope.company}.${key}`,
}));
vi.mock('@ui/components/ListToolbar', () => ({ exportRows: vi.fn() }));

import AuditTrail from './AuditTrail';
import { exportRows } from '@ui/components/ListToolbar';

const entry = (id, message) => ({ id, at: new Date().toISOString(), action: 'UPDATE', entity: 'INVOICE', message, by: { name: 'Asha' } });

beforeEach(() => {
  localStorage.clear();
  scope.company = 'A';
  scope.user = 'owner';
  scope.loaded = true;
  api.listAuditFacets.mockReset().mockResolvedValue({ entities: [], actions: [] });
  api.listAudit.mockReset().mockResolvedValue({ entries: [entry('a1', 'Invoice INV-7 edited')] });
});

/* Audit 21 Nov 2026: every key asked the server, and a slow early reply could replace a later one. */
describe('Audit trail search', () => {
  it('exports the record reference and distinguishes customer consent from CLOR support', async () => {
    api.listAudit.mockResolvedValueOnce({ entries: [
      { ...entry('grant-approved', 'Let CLOR support in'), action: 'APPROVED', entity: 'SupportGrant', entityId: 'grant-1' },
      { ...entry('grant-viewed', 'CLOR support opened a page'), action: 'VIEWED', entity: 'SupportGrant', entityId: 'grant-1' },
      { ...entry('transfer', 'Added branch'), entity: 'Branch', entityId: 'branch-1', metadata: { body: { branchCode: 'QA-XFER' } } },
    ] });
    render(<AuditTrail />);
    await screen.findAllByText('QA-XFER');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(exportRows).toHaveBeenLastCalledWith(expect.objectContaining({ rows: [
      expect.objectContaining({ actorType: 'Customer', recordId: 'grant-1' }),
      expect.objectContaining({ actorType: 'CLOR support', recordId: 'grant-1' }),
      expect.objectContaining({ reference: 'QA-XFER', recordId: 'branch-1' }),
    ] }));
  });
  it('uses the recorded app for historical People entities and their export', async () => {
    api.listAudit.mockResolvedValueOnce({ entries: [{ ...entry('p1', 'Recruitment activity'), entity: 'Candidate', app: 'people' }] });
    render(<AuditTrail />);
    await screen.findByText('Recruitment activity');
    expect(screen.getAllByText('People').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(exportRows).toHaveBeenLastCalledWith(expect.objectContaining({ rows: [expect.objectContaining({ app: 'People' })] }));
  });

  it('asks once, 250ms after the last key, and drops a stale reply', async () => {
    render(<AuditTrail />);
    await screen.findByText('Invoice INV-7 edited');
    let slow;
    api.listAudit.mockImplementationOnce(() => new Promise((r) => { slow = r; }));
    api.listAudit.mockResolvedValueOnce({ entries: [entry('a3', 'Invoice INV-9 edited')] });
    const box = screen.getByPlaceholderText('Search by record or what happened');
    fireEvent.change(box, { target: { value: 'I' } });
    fireEvent.change(box, { target: { value: 'IN' } });
    await waitFor(() => expect(api.listAudit).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'IN' })));
    expect(api.listAudit.mock.calls.filter(([f]) => f.q === 'I')).toHaveLength(0);
    fireEvent.change(box, { target: { value: 'INV-9' } });
    await waitFor(() => expect(api.listAudit).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'INV-9' })));
    expect(await screen.findByText('Invoice INV-9 edited')).toBeInTheDocument();
    slow({ entries: [entry('a2', 'Stale reply')] });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Stale reply')).toBeNull();
  });

  it('a failed load offers a retry instead of "Nothing matches"', async () => {
    api.listAudit.mockRejectedValueOnce(new Error('down'));
    render(<AuditTrail />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('Nothing matches these filters.')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Invoice INV-7 edited')).toBeInTheDocument();
  });

  it('retries the same older page after a failed read', async () => {
    api.listAudit
      .mockResolvedValueOnce({ entries: [entry('a1', 'Invoice INV-7 edited')], nextCursor: 'older' })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ entries: [entry('a2', 'Invoice INV-6 edited')] });
    render(<AuditTrail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load older entries' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Invoice INV-6 edited')).toBeInTheDocument();
    expect(screen.getByText('Invoice INV-7 edited')).toBeInTheDocument();
    expect(api.listAudit).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'older' }));
  });
});


it('corrects a historical draft description and opens the exact invoice only with Books read access', async () => {
  const openApp = vi.fn();
  api.listAudit.mockResolvedValue({ entries: [{
    ...entry('draft-event', 'Invoice QA-ML-DUE-01 raised for QA Customer (total 216)'),
    action: 'CREATE', entityId: 'server-draft-id', metadata: { status: 'Draft' },
  }] });
  const asUser = (mayView) => (
    <PermissionContext.Provider value={{ can: (permission) => mayView && permission === 'SALES::Invoices::VIEW' }}>
      <AuditTrail openApp={openApp} />
    </PermissionContext.Provider>
  );
  const { rerender } = render(asUser(false));
  expect(await screen.findByText('Invoice QA-ML-DUE-01 saved as draft for QA Customer (total 216)')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Open invoice' })).toBeNull();
  rerender(asUser(true));
  fireEvent.click(screen.getByRole('button', { name: 'Open invoice' }));
  expect(openApp).toHaveBeenCalledWith('accounting', 'invoices', { invoiceId: 'server-draft-id' });
});

it('remembers the chosen app only for the same company and user, until cleared', async () => {
  const view = render(<AuditTrail />);
  fireEvent.click(await screen.findByRole('button', { name: 'App: All' }));
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'People' }));
  await screen.findByRole('button', { name: 'App: People' });
  view.unmount();
  for (const [company, user, app] of [['B', 'owner', 'All'], ['A', 'viewer', 'All'], ['A', 'owner', 'People']]) {
    Object.assign(scope, { company, user });
    const next = render(<AuditTrail />);
    await screen.findByRole('button', { name: `App: ${app}` });
    if (app === 'People') fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
    next.unmount();
  }
  render(<AuditTrail />);
  await screen.findByRole('button', { name: 'App: All' });
});

it('restores a saved audit scope before the app list finishes loading', async () => {
  scope.loaded = false;
  localStorage.setItem('clor.A.audit.app.owner', 'people');
  render(<AuditTrail />);
  await waitFor(() => expect(api.listAudit).toHaveBeenCalledWith(expect.objectContaining({ app: 'people' })));
});
