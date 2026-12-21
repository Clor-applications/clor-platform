import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const exportRows = vi.hoisted(() => vi.fn());
vi.mock('@ui/components/ListToolbar', () => ({ exportRows }));
const accountAudit = vi.hoisted(() => vi.fn());
vi.mock('@platform/admin/account', () => ({ accountAudit: (...a) => accountAudit(...a) }));

import AccountActivity from './AccountActivity';

beforeEach(() => {
  exportRows.mockReset();
  localStorage.clear();
  accountAudit.mockReset().mockResolvedValue({
    events: [
      { id: 'e2', at: '2026-10-25T10:00:00Z', action: 'MEMBER_SUSPENDED', result: 'OK', actor: { id: 'u1', name: 'Rohit' }, targetName: 'Kavya', message: 'Suspended in the account' },
      { id: 'e1', at: '2026-10-25T09:00:00Z', action: 'ACCESS_DENIED', result: 'DENIED', actor: { id: 'u2', name: 'Kavya' }, message: 'refused', metadata: { code: 'ACCOUNT_ROLE_REQUIRED', email: 'kavya@x.in' } },
    ],
    next: 'e1',
  });
});

/* W-7.2: the account's own audit, in plain words, filterable, with details on demand. */
describe('Workspace → Audit log', () => {
  it('lists what happened and who did it, newest first, refusals marked', async () => {
    render(<AccountActivity />);
    const table = within(await screen.findByRole('table', { name: /Audit log/ }));
    expect(await table.findByText('Suspended in the account')).toBeInTheDocument();
    expect(table.getAllByText('Kavya').length).toBeGreaterThan(0);
    expect(table.getByText('Refused: needs an account role')).toBeInTheDocument();
    expect(table.getByText('Refused')).toBeInTheDocument();
  });

  it('filters on the server and pages back', async () => {
    render(<AccountActivity />);
    await screen.findByText('Suspended in the account');
    fireEvent.click(screen.getByRole('button', { name: /^Result:/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Refused' }));
    await waitFor(() => expect(accountAudit).toHaveBeenLastCalledWith(expect.objectContaining({ result: 'DENIED' })));
    fireEvent.click(await screen.findByRole('button', { name: 'Show older' }));
    await waitFor(() => expect(accountAudit).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'e1' })));
  });

  it('shows the details of one event when opened', async () => {
    render(<AccountActivity />);
    fireEvent.click(await screen.findByRole('button', { name: /Refused: needs an account role/ }));
    /* Known keys as labelled rows; codes and raw JSON stay off the page. */
    expect(screen.getByText('Email')).toBeInTheDocument();
    expect(screen.getByText('kavya@x.in')).toBeInTheDocument();
    expect(screen.queryByText(/ACCOUNT_ROLE_REQUIRED/)).toBeNull();
  });

  it('a failed load offers a retry instead of "Nothing here yet"', async () => {
    accountAudit.mockRejectedValueOnce(new Error('down'));
    render(<AccountActivity />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/Nothing here/)).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Suspended in the account')).toBeInTheDocument();
  });

  it('keeps previous results visible when a new filter fails and pauses export', async () => {
    render(<AccountActivity />);
    await screen.findByText('Suspended in the account');
    accountAudit.mockRejectedValueOnce(new Error('down'));
    fireEvent.click(screen.getByRole('button', { name: /^Result:/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Refused' }));
    expect(await screen.findByText(/Showing the previous results/)).toBeInTheDocument();
    expect(screen.getByText('Suspended in the account')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });

  it('holds Show older while the older page is out', async () => {
    render(<AccountActivity />);
    await screen.findByText('Suspended in the account');
    accountAudit.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show older' })).toHaveAttribute('aria-busy', 'true'));
  });

  it('searches 250ms after the last key', async () => {
    render(<AccountActivity />);
    await screen.findByText('Suspended in the account');
    fireEvent.change(screen.getByPlaceholderText('Search loaded events'), { target: { value: 'refused' } });
    expect(screen.getByText('Suspended in the account')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Suspended in the account')).toBeNull());
    expect(screen.getByText('Refused: needs an account role')).toBeInTheDocument();
  });
});

const event = (id, name) => ({ id, at: '2025-02-28T18:29:59.999Z', action: 'ACCOUNT_RENAMED', result: 'OK', actor: { id: 'a', name } });
const report = { viewerId: 'owner', accountId: 'client', asOf: '2025-03-01T00:00:00.000Z', total: 2, events: [event('one', 'Alex')], next: 'one' };
const remainder = { ...report, total: undefined, events: [event('two', 'Meera')], next: null };

it('uses the full date range and selection when exporting a match that is on a later page', async () => {
  accountAudit.mockResolvedValue(report);
  render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  fireEvent.change(screen.getByPlaceholderText('Search loaded events'), { target: { value: 'meera' } });
  await screen.findByText(/No matches loaded/);
  accountAudit.mockResolvedValueOnce(report).mockResolvedValueOnce(remainder);
  fireEvent.click(screen.getByText('Export'));
  await screen.findByText(/1 matching event exported/);
  expect(accountAudit).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'one', asOf: report.asOf }));
  expect(exportRows.mock.calls[0][0].rows).toMatchObject([{ who: 'Meera' }]);
  expect(exportRows.mock.calls[0][0].rows[0].when).toMatch(/28 Feb 2025/);
});

it.each([{ accountId: 'other' }, { viewerId: 'other' }, { asOf: 'changed' }, { events: report.events }, { events: [] }])('discards the entire download when a page changes %o', async change => {
  accountAudit.mockResolvedValueOnce(report).mockResolvedValueOnce(report).mockResolvedValueOnce({ ...remainder, ...change });
  render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  fireEvent.click(screen.getByText('Export'));
  await screen.findByText(/Could not verify the full report/);
  expect(exportRows).not.toHaveBeenCalled();
});

it('clears account records when export permission is removed partway through', async () => {
  accountAudit.mockResolvedValueOnce(report).mockResolvedValueOnce(report).mockRejectedValueOnce({ status: 403 });
  render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  fireEvent.click(screen.getByText('Export'));
  await screen.findByText(/Access changed/);
  expect(screen.queryByRole('table')).toBeNull();
  expect(exportRows).not.toHaveBeenCalled();
});

it('pins selected columns privately for this viewer and account, with no people or search terms', async () => {
  accountAudit.mockResolvedValue(report);
  const first = render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  fireEvent.click(screen.getByText(/Default view and export/));
  fireEvent.click(screen.getByLabelText('Who'));
  fireEvent.click(screen.getByText('Save as default'));
  expect(localStorage.getItem('clor.accountAudit.v1.client.owner')).not.toContain('Alex');
  first.unmount();
  const again = render(<AccountActivity />);
  await screen.findByText(/Default view and export columns · Saved/);
  expect(screen.getByLabelText('Who')).not.toBeChecked();
  again.unmount();
  accountAudit.mockResolvedValue({ ...report, accountId: 'new' });
  render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  expect(screen.getByLabelText('Who')).toBeChecked();
});

it('cancels a pending download on request and discards a late reply', async () => {
  let finish;
  accountAudit.mockResolvedValueOnce(report).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<AccountActivity />);
  await screen.findByText(/2 events · 1 loaded/);
  fireEvent.click(screen.getByText('Export'));
  fireEvent.click(screen.getByText('Stop export'));
  finish(report);
  await screen.findByText(/Stopped. No file was saved/);
  expect(accountAudit).toHaveBeenCalledTimes(2);
  expect(exportRows).not.toHaveBeenCalled();
});
