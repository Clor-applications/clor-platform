import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ apiFetch: vi.fn(), company: 'org1' }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => http.apiFetch(...a) }));
vi.mock('@platform/context', () => ({ orgId: () => http.company, hasApp: () => true, requestOpenScreen: vi.fn() }));

import Integrations from './Integrations';

const ROWS = [
  { key: 'connectors', label: 'On-site connectors', about: 'The small program on your office computer.', status: 'attention', summary: '1 connector', lastActivityAt: null, parts: [{ name: 'Head office server', status: 'attention', note: 'Not connected yet', lastSeenAt: null }], manage: { app: 'people', screen: 'integrations' } },
  { key: 'apiKeys', label: 'API keys', about: 'Keys other systems use.', status: 'ok', summary: '1 key', lastActivityAt: null, parts: [{ name: 'Canteen system', status: 'ok', note: null, lastSeenAt: null }], manage: { app: 'admin', screen: 'credentials' } },
  { key: 'email', label: 'E-mail', about: 'Mail goes out through your own server.', status: 'ok', summary: '2 e-mails sent this week', lastActivityAt: null, parts: [], manage: null, manageNote: 'Your mail server is set in Books, under Settings.' },
];

beforeEach(() => {
  http.company = 'org1';
  http.apiFetch.mockReset();
});

/* Workspace plan P2: what connects the company to the outside, whether it works, where it is managed. */
describe('Workspace Integrations', () => {
  it('finds the Home alert even when the individual reader is online and clears it after recovery', async () => {
    const reader = { key: 'readers', label: 'Attendance readers', status: 'ok', summary: '1 reader',
      parts: [{ name: 'Gate', status: 'ok' }], manage: { app: 'people', screen: 'readers' } };
    const alert = 'Missing attendance · alert opened 1 Nov 2026 (India)';
    http.apiFetch.mockResolvedValueOnce({ integrations: [{ ...reader, status: 'attention', summary: '1 reader, ' + alert,
      manageNote: 'Compare the reader log with the attendance register.' }] }).mockResolvedValue({ integrations: [reader] });
    const openApp = vi.fn();
    render(<Integrations openApp={openApp} />);
    const search = await screen.findByRole('searchbox', { name: 'Search integrations' });
    fireEvent.change(search, { target: { value: alert } });
    expect(screen.getByText(/Compare the reader log/)).toBeVisible();
    expect(screen.getByText('Needs attention')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Attendance readers in People' }));
    expect(openApp).toHaveBeenCalledWith('people', 'readers', {});
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByText('No configured integrations match your search.')).toBeVisible();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search integrations' }), { target: { value: '' } });
    expect(await screen.findByText('1 reader')).toBeVisible();
    expect(screen.queryByText(/Compare the reader log/)).toBeNull();
  });

  it('searches both configured and available integrations', async () => {
    http.apiFetch.mockResolvedValue({ integrations: ROWS });
    render(<Integrations />);
    const search = await screen.findByRole('searchbox', { name: 'Search integrations' });
    fireEvent.change(search, { target: { value: 'directory' } });
    expect(screen.getByRole('heading', { name: 'Directory sync' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'API keys' })).toBeNull();
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getByRole('heading', { name: 'API keys' })).toBeVisible();
  });

  it('shows which connections need attention and opens the owning screen', async () => {
    http.apiFetch.mockResolvedValue({ integrations: ROWS });
    const openApp = vi.fn();
    const openScreen = vi.fn();
    render(<Integrations openApp={openApp} openScreen={openScreen} />);
    const list = within(await screen.findByRole('table', { name: 'Configured integrations' }));
    expect(screen.getByLabelText('Figures')).toHaveTextContent('1 needs attention');
    expect(list.getByText('Head office server')).not.toBeVisible();
    fireEvent.click(list.getByLabelText('Connection details · 1 needs attention, On-site connectors'));
    expect(list.getByText('Head office server')).toBeVisible();
    expect(list.getByText('Not connected yet')).toBeVisible();
    expect(list.getByText('Your mail server is set in Books, under Settings.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Manage On-site connectors in People' }));
    expect(openApp).toHaveBeenCalledWith('people', 'integrations', {});
    fireEvent.click(screen.getByRole('button', { name: 'Manage API keys in Admin center' }));
    expect(openScreen).toHaveBeenCalledWith('credentials');
    expect(screen.queryByRole('button', { name: /Manage E-mail/ })).toBeNull();
  });

  it('says so when nothing is connected', async () => {
    http.apiFetch.mockResolvedValue({ integrations: [] });
    render(<Integrations />);
    expect(await screen.findByText('No integrations are set up for this company yet.')).toBeVisible();
    expect(screen.getByRole('table', { name: 'Available to set up' })).toBeVisible();
  });

  it('counts a configured but unused connection separately', async () => {
    http.apiFetch.mockResolvedValue({ integrations: [{ key: 'scim', label: 'Directory sync', status: 'off', summary: '1 token' }] });
    render(<Integrations />);
    const list = within(await screen.findByRole('table', { name: 'Configured integrations' }));
    expect(list.getByText('Not in use')).toBeVisible();
    expect(screen.getByLabelText('Figures')).toHaveTextContent('1 not in use');
    expect(screen.getByLabelText('Figures')).not.toHaveTextContent('needs attention');
    expect(within(screen.getByRole('table', { name: 'Available to set up' })).queryByText('Directory sync')).toBeNull();
  });

  it('offers Retry when the integration request fails', async () => {
    http.apiFetch.mockRejectedValueOnce(new Error('Connection check failed')).mockResolvedValueOnce({ integrations: ROWS });
    render(<Integrations />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection check failed');
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Configured integrations' })).toBeVisible();
    expect(http.apiFetch).toHaveBeenLastCalledWith('/orgs/org1/workspace/integrations', { skipWarehouseHeader: true });
  });
});

it('looks up a connector by name and distinguishes an unreported queue from zero waiting', async () => {
  const row = pending => ({ integrations: [{ ...ROWS[0], parts: [{ ...ROWS[0].parts[0], queue: { pending, oldestAt: null, reportedAt: pending == null ? null : new Date().toISOString() } }] }] });
  http.apiFetch.mockResolvedValueOnce(row(null)).mockResolvedValueOnce(row(0));
  render(<Integrations />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'head office' } });
  fireEvent.click(screen.getByLabelText(/Connection details.*On-site connectors/));
  expect(screen.getByText(/Punches waiting at the office · Unknown/)).toBeVisible();
  expect(screen.getByText(/Never clear the queue/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  fireEvent.click(await screen.findByLabelText(/Connection details.*On-site connectors/));
  expect(screen.getByText(/Punches waiting at the office · 0/)).toBeVisible();
  expect(screen.queryByText(/Oldest waiting since/)).toBeNull();
  expect(http.apiFetch).toHaveBeenCalledTimes(2);
});

it.each([
  [5, 'Count unchanged', /Missing punches can affect payroll/],
  [7, '2 more waiting', /Missing punches can affect payroll/],
  [2, '3 fewer waiting', /Keep the case open/],
  [0, '5 fewer waiting', /Check one new punch/],
])('compares the latest count of %i against the preceding report', async (pending, change, next) => {
  const queue = { pending, reportedAt: '2026-12-21T12:30:49Z', previous: { pending: 5, reportedAt: '2026-12-21T12:30:09Z' } };
  http.apiFetch.mockResolvedValue({ integrations: [{ ...ROWS[0], parts: [{ name: 'Gate', queue }] }] });
  render(<Integrations />);
  fireEvent.click(await screen.findByLabelText(/Connection details.*On-site connectors/));
  expect(screen.getByText(change)).toBeVisible();
  expect(screen.getByText(/Previous report · 5 waiting/)).toHaveTextContent('6:00:09');
  expect(screen.getByText(next)).toBeVisible();
});

it('never displays a zero total on a pending, timed out or stale company check and ignores a late reply', async () => {
  vi.useFakeTimers();
  try {
    let late;
    http.apiFetch.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
      .mockResolvedValueOnce({ integrations: ROWS });
    await act(async () => { render(<Integrations />); });
    expect(screen.queryByLabelText('Figures')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(screen.getByRole('alert')).toHaveTextContent('too long');
    expect(screen.queryByLabelText('Figures')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(screen.getByLabelText('Figures')).toHaveTextContent('1 needs attention');
    await act(async () => { late({ integrations: [] }); });
    expect(screen.getByLabelText('Figures')).toHaveTextContent('1 needs attention');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'head office' } });
    vi.setSystemTime(Date.now() + 300001);
    fireEvent(window, new Event('pageshow'));
    expect(screen.getByRole('alert')).toHaveTextContent('out of date');
    expect(screen.queryByLabelText('Figures')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(http.apiFetch).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('clears a company search and ignores its late refresh when the administrator changes company', async () => {
  let late;
  http.apiFetch.mockResolvedValueOnce({ integrations: ROWS })
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce({ integrations: [] });
  const view = render(<Integrations />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'head office' } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  http.company = 'org2';
  view.rerender(<Integrations />);
  expect(await screen.findByRole('searchbox')).toHaveValue('');
  expect(http.apiFetch).toHaveBeenLastCalledWith('/orgs/org2/workspace/integrations', { skipWarehouseHeader: true });
  await act(async () => { late({ integrations: ROWS }); });
  expect(screen.getByText('No integrations are set up for this company yet.')).toBeVisible();
  expect(screen.queryByText('Head office server')).toBeNull();
});

it('warns against a repeat update when another delivery has succeeded', async () => {
  http.apiFetch.mockResolvedValue({ integrations: [{ key: 'webhooks', label: 'Webhooks', status: 'attention', summary: '1 webhook, 1 update waiting',
    parts: [{ name: 'Payroll', status: 'attention', delivery: { pending: 1, oldestAt: '2026-12-27T11:00:00Z', succeededAt: '2026-12-27T12:00:00Z' } }] }] });
  render(<Integrations />);
  fireEvent.click(await screen.findByText(/Connection details/));
  expect(screen.getByText(/CLOR may try again/)).toBeVisible();
  expect(screen.getByText(/exactly once/)).toBeVisible();
  expect(http.apiFetch).toHaveBeenCalledTimes(1);
});

const report = { name: 'Front gate', company: 'Asha Paper', branch: 'Chennai', note: 'Access refused', contact: '2026-12-28T07:00:00Z',
  batch: { at: '2026-12-28T06:55:00Z', accepted: 3, received: 6, duplicates: 2, rejected: 1, sourceCount: 6, setAside: 0 } };
const readers = (version, branch = 'Chennai') => ({ integrations: [{ key: 'readers', label: 'Readers', status: 'attention',
  parts: [{ name: report.name, status: 'attention', help: { deviceId: 'gate1', version, report: { ...report, branch } } }] }] });
async function openReader() {
  const openScreen = vi.fn();
  http.apiFetch.mockResolvedValueOnce(readers('original'));
  render(<Integrations openScreen={openScreen} navItems={[{ key: 'support' }]} />);
  fireEvent.click(await screen.findByText(/Connection details/));
  fireEvent.click(screen.getByRole('button', { name: 'Report missing punches for Front gate' }));
  await screen.findByText(/Reporting branch · Chennai/);
  return openScreen;
}
it('shares only after review and keeps the same receipt if the ticket response is lost', async () => {
  const openScreen = await openReader();
  const send = screen.getByRole('button', { name: 'Send to Support' });
  expect(send).toBeDisabled();
  expect(screen.getByText(/6 punch lines · 3 new/)).toBeVisible();
  const share = screen.getByRole('checkbox', { name: /Share the reader/ });
  fireEvent.click(share);
  http.apiFetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ticket: { id: 'case', code: 'T-305' } });
  fireEvent.click(send);
  const retry = await screen.findByRole('button', { name: 'Retry same request' });
  expect(share).toBeDisabled();
  fireEvent.click(retry);
  fireEvent.click(await screen.findByRole('button', { name: 'Open ticket T-305' }));
  expect(openScreen).toHaveBeenCalledWith('support', { ticket: 'case' });
  const calls = http.apiFetch.mock.calls.filter(([path]) => path === '/support/reader-ticket');
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][1].body).toEqual({ share: true, engineeringConsent: false, orgId: 'org1', deviceId: 'gate1', version: 'original',
    submissionId: expect.any(String), body: expect.any(String) });
});

it('keeps the note but discards both consents when totals or reporting branch change', async () => {
  await openReader();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Missing the morning batch.' } });
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  http.apiFetch.mockRejectedValueOnce({ status: 409 }).mockResolvedValueOnce(readers('new', 'Mumbai'));
  fireEvent.click(screen.getByRole('button', { name: 'Send to Support' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh reader details' }));
  expect(await screen.findByText(/Reporting branch · Mumbai/)).toBeVisible();
  expect(screen.getByRole('textbox')).toHaveValue('Missing the morning batch.');
  screen.getAllByRole('checkbox').forEach(box => expect(box).not.toBeChecked());
  expect(screen.getByRole('button', { name: 'Send to Support' })).toBeDisabled();
  expect(http.apiFetch.mock.calls.filter(([path]) => path === '/support/reader-ticket')).toHaveLength(1);
});

it('offers the existing conversation instead of sending a second report', async () => {
  const openScreen = await openReader();
  fireEvent.click(screen.getByRole('checkbox', { name: /Share the reader/ }));
  http.apiFetch.mockRejectedValueOnce({ status: 409, code: 'READER_TICKET_EXISTS', data: { ticket: { id: 'old', code: 'T-20' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Send to Support' }));
  const existing = await screen.findByRole('button', { name: 'Open ticket T-20' });
  expect(existing).toHaveFocus();
  fireEvent.click(existing);
  expect(openScreen).toHaveBeenCalledWith('support', { ticket: 'old' });
});
