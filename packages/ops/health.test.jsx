import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsHealth: vi.fn(), opsBooksCheck: vi.fn(), opsRequestLookup: vi.fn(), opsSearch: vi.fn(), opsParkedEvents: vi.fn(), opsRetryEvent: vi.fn() }));
vi.mock('./api', () => api);

import { BooksCheck, Health, ParkedEvents, kindsText, workerName } from './Health';
import { OpsSearch } from './OpsSearch';

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.opsBooksCheck.mockResolvedValue({ at: '2026-11-17T06:00:00Z', documents: 0, companies: [] });
});

const health = {
  at: '2026-11-11T06:00:00Z',
  overall: 'down',
  workers: [
    { worker: 'reader.checks', state: 'failing', lastStartedAt: '2026-11-11T05:50:00Z', usualGapMinutes: 10, failedToday: 3, lastError: 'connection refused' },
    { worker: 'people.document-reminders', state: 'ok', lastStartedAt: '2026-11-11T00:00:00Z', usualGapMinutes: 1440, failedToday: 0, lastError: null },
  ],
  signals: [
    { key: 'emails-failed', label: 'Emails that failed in the last day', count: 4, screen: 'emails' },
    { key: 'readers-offline', label: 'Attendance readers offline', count: 0, screen: 'connections' },
    { key: 'hr-errors', label: 'HR connections reporting an error', count: 2, screen: 'connections' },
  ],
};

describe('Books to check', () => {
  it('lists each company with what is affected and opens the customer', async () => {
    api.opsBooksCheck.mockResolvedValue({
      at: '2026-11-17T06:00:00Z',
      documents: 3,
      companies: [{ accountId: 'acc1', orgId: 'org1', company: 'Asha Traders', customer: 'Asha Group', documents: 3, extra: 3, kinds: { BILL: 2, INVOICE: 1 }, from: '2026-04-10', to: '2026-06-02' }],
    });
    const openAccount = vi.fn();
    render(<BooksCheck openAccount={openAccount} />);
    expect(await screen.findByText('Asha Traders')).toBeInTheDocument();
    expect(screen.getByText('Asha Group')).toBeInTheDocument();
    expect(screen.getByText('2 bills, 1 invoice')).toBeInTheDocument();
    expect(screen.getByText('10 Apr 2026 to 2 Jun 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open customer' }));
    expect(openAccount).toHaveBeenCalledWith('acc1');
  });

  it('says so when there is nothing to check', async () => {
    render(<BooksCheck openAccount={() => {}} />);
    expect(await screen.findByText('None found')).toBeInTheDocument();
    expect(kindsText({ CREDIT_NOTE: 1, EXPENSE: 0, DEBIT_NOTE: 4 })).toBe('1 credit note, 4 debit notes');
  });
});

describe('System health', () => {
  it('opens the 30-minute reader queue from the offline count', async () => {
    api.opsHealth.mockResolvedValue({ ...health, signals: [{ key: 'readers-offline', label: 'Attendance readers offline', count: 1, screen: 'connections' }] });
    const go = vi.fn();
    render(<Health go={go} />);
    fireEvent.click(await screen.findByRole('button', { name: 'See which customers' }));
    expect(go).toHaveBeenCalledWith('connections', { view: 'readers-offline' });
  });

  it('says plainly what is wrong, lists jobs worst first, and opens failed email', async () => {
    api.opsHealth.mockResolvedValue(health);
    const go = vi.fn();
    render(<Health go={go} />);
    expect(await screen.findByText('Something has stopped')).toBeInTheDocument();
    expect(screen.getByText('Reader checks')).toBeInTheDocument();
    expect(screen.getByText('Show the 1 on time')).toBeInTheDocument();
    expect(screen.getByText(/failed 3 times today · connection refused/)).toBeInTheDocument();
    expect(screen.getByText(/about every 1 day/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See failed emails' }));
    expect(go).toHaveBeenCalledWith('emailLog', { status: 'failed-day' });
    /* A count of failing connections opens the list of whose they are; a zero has nothing to open. */
    expect(screen.getAllByRole('button', { name: 'See which customers' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'See which customers' }));
    expect(go).toHaveBeenCalledWith('connections');
  });

  it('filters jobs by name and recent failures and opens delayed email', async () => {
    const go = vi.fn();
    api.opsHealth.mockResolvedValue({ ...health, signals: [{ key: 'emails-stuck', label: 'Delayed', count: 1, screen: 'emails' }] });
    render(<Health go={go} />);
    fireEvent.change(await screen.findByLabelText('Find a background job'), { target: { value: 'people' } });
    expect(screen.queryByText('Reader checks')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Failed in the last 24 hours' }));
    expect(screen.getByText('No matching jobs.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See waiting emails' }));
    expect(go).toHaveBeenCalledWith('emailLog', { status: 'queued-stuck' });
  });

  it('hides event retries for staff without support access', async () => {
    api.opsParkedEvents.mockResolvedValue({ events: [{ id: 'ev1', name: 'payroll.run.paid.v1', parkedAt: '2026-12-09T06:00:00Z' }] });
    render(<ParkedEvents role="SALES" />);
    await screen.findByText('payroll.run.paid.v1');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('opens the logs for a request ID, and says when it is not one', async () => {
    api.opsHealth.mockResolvedValue({ ...health, overall: 'ok', workers: [], signals: [] });
    api.opsRequestLookup.mockResolvedValueOnce({ id: 'req-12345678', logsUrl: 'https://console.cloud.google.com/logs/query;query=x' });
    api.opsRequestLookup.mockRejectedValueOnce(new Error('That does not look like a request ID.'));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<Health go={() => {}} request="req-12345678" />);
    expect(await screen.findByText('No runs recorded')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the logs' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://console.cloud.google.com/logs/query;query=x', '_blank', 'noopener'));
    fireEvent.change(screen.getByLabelText('Request ID'), { target: { value: 'bad id here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open the logs' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That does not look like a request ID.');
    open.mockRestore();
  });

  it('names jobs in words', () => {
    expect(workerName('people.document-reminders')).toBe('People document reminders');
    expect(workerName('attendance.fullDayFix')).toBe('Attendance full day fix');
    expect(workerName('hr.pull')).toBe('HR pull');
  });
});

it('keeps a staff rule separate from the general job status and returns to its latest results', async () => {
  const go = vi.fn();
  api.opsHealth.mockResolvedValueOnce({ ...health, overall: 'ok', workers: [{ ...health.workers[1], worker: 'ops.alerts' }] })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(health);
  render(<Health fromChecks go={go} role="READ_ONLY" />);
  expect(await screen.findByText(/A rule can still fail/)).toBeVisible();
  expect(screen.getByLabelText('Find a background job')).toHaveValue('ops.alerts');
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await waitFor(() => expect(screen.queryByText(/A rule can still fail/)).toBeNull());
  expect(screen.getByText('Return to staff checks')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText(/No recent Ops alerts job/)).toBeVisible();
  fireEvent.click(screen.getByText('Return to staff checks'));
  expect(go).toHaveBeenCalledWith('alerts', { section: 'automations' });
});

describe('the search box', () => {
  it('finds customers, people, invoices and request IDs, and opens the one picked', async () => {
    api.opsSearch.mockResolvedValue({
      customers: [{ id: 'a1', title: 'Rao Textiles', code: '4831920657', suspended: false }],
      people: [{ id: 'u1', name: 'Asha Rao', email: 'asha@rao.in', accountId: 'a1', accountName: 'Rao Textiles' }],
      invoices: [{ id: 'inv1', number: 'CLOR/26-27/0001', status: 'ISSUED' }],
      requestId: null,
    });
    const go = vi.fn();
    render(<OpsSearch go={go} />);
    const box = screen.getByRole('combobox', { name: 'Search the console' });
    fireEvent.change(box, { target: { value: 'rao' } });
    expect(await screen.findByRole('option', { name: /Rao Textiles\s*4831920657/ }, { timeout: 2000 })).toHaveAttribute('aria-selected', 'true');
    expect(api.opsSearch).toHaveBeenCalledWith('rao');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: /Asha Rao/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(go).toHaveBeenCalledWith('customers', {}, 'a1', 'users');
    expect(box).toHaveValue('');
  });

  it('jumps to the box on "/", and offers a request ID lookup', async () => {
    api.opsSearch.mockResolvedValue({ customers: [], people: [], invoices: [], requestId: '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b' });
    const go = vi.fn();
    render(<OpsSearch go={go} />);
    fireEvent.keyDown(window, { key: '/' });
    const box = screen.getByRole('combobox');
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Look up 6f1c2a9e/ }, { timeout: 2000 }));
    expect(go).toHaveBeenCalledWith('health', { request: '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b' });
  });

  it('says when nothing matches', async () => {
    api.opsSearch.mockResolvedValue({ customers: [], people: [], invoices: [], requestId: null });
    render(<OpsSearch go={() => {}} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz' } });
    expect(await screen.findByText('Nothing matches “zzz”.', {}, { timeout: 2000 })).toBeInTheDocument();
  });
});

describe('Parked events', () => {
  it('lists parked platform events and retries one', async () => {
    api.opsParkedEvents.mockResolvedValue({ events: [{ id: 'ev1', name: 'payroll.run.paid.v1', lastError: 'compliance.edit-log: store down', parkedAt: '2026-12-09T06:00:00Z' }] });
    api.opsRetryEvent.mockResolvedValue({ retried: true });
    const onChange = vi.fn();
    render(<ParkedEvents role="SUPPORT" onChange={onChange} />);
    expect(await screen.findByText('payroll.run.paid.v1')).toBeInTheDocument();
    expect(screen.getByText('compliance.edit-log: store down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.opsRetryEvent).toHaveBeenCalledWith('ev1'));
    await waitFor(() => expect(screen.getByText('No event is parked.')).toBeInTheDocument());
    expect(onChange).toHaveBeenCalled();
  });
});

it('opens an exact ticket reference from global search with Enter, even if closed', async () => {
  api.opsSearch.mockResolvedValue({
    ticket: { id: 'case', code: 'T-1042', status: 'CLOSED' },
    customers: [], people: [], invoices: [{ id: 'other', number: 'T-1042' }],
  });
  const go = vi.fn();
  render(<OpsSearch go={go} />);
  const search = screen.getByLabelText('Search the console');
  fireEvent.change(search, { target: { value: 'T-1042' } });
  expect(await screen.findByRole('option', { name: /Ticket T-1042.*Closed/ })).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(go).toHaveBeenCalledWith('tickets', {}, 'case');
  expect(search).toHaveValue('');
});

it('explains a delayed activity check even without a recent worker record and rechecks the count', async () => {
  const signals = count => [{ key: 'activity-delayed', label: 'Late checks', screen: null, count }];
  api.opsHealth.mockResolvedValueOnce({ ...health, workers: [], overall: 'attention', signals: signals(1) })
    .mockResolvedValue({ ...health, workers: [{ ...health.workers[1], worker: 'workspace.activity' }], overall: 'ok', signals: signals(0) });
  render(<Health go={vi.fn()} />);
  await screen.findByText('1 check is at least 30 minutes late.');
  expect(screen.getByText(/Tell the engineer on duty/)).toBeVisible();
  fireEvent.click(screen.getByText('Help someone find a missing report'));
  expect(screen.getByText(/Security → Audit log → This company/)).toBeVisible();
  expect(screen.getByText(/Remind me tomorrow/)).toHaveTextContent(/report dates/);
  expect(screen.getByText(/Earlier links keep their original filters/)).toBeVisible();
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('No checks are 30 minutes late.');
  fireEvent.change(screen.getByLabelText('Find a background job'), { target: { value: 'report' } });
  expect(screen.getByText('Company activity reports')).toBeVisible();
  expect(screen.queryByText(/Tell the engineer on duty/)).toBeNull();
});

it('distinguishes a zero late count from an unconfirmed report worker', async () => {
  api.opsHealth.mockResolvedValue({ ...health, workers: [], signals: [{ key: 'activity-delayed', count: 0 }] });
  render(<Health go={vi.fn()} />);
  await screen.findByText('No checks are 30 minutes late.');
  expect(screen.getByText(/cannot confirm the report job/i)).toHaveTextContent(/Check again/);
  expect(screen.queryByText(/confirm their own link/)).toBeNull();
});

it('never turns an absent activity count into zero or lets an older check replace a refresh', async () => {
  let finish;
  api.opsHealth.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue(health);
  render(<Health go={vi.fn()} />);
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('Delay count unavailable.');
  finish({ ...health, signals: [{ key: 'activity-delayed', count: 0 }] });
  await waitFor(() => expect(screen.getByText('Delay count unavailable.')).toBeVisible());
  expect(screen.queryByText('No checks are 30 minutes late.')).toBeNull();
});

it('opens the full connection list for attendance alerts even when all readers are online', async () => {
  api.opsHealth.mockResolvedValue({ ...health, signals: [{ key: 'reader-alerts', label: 'Open attendance alerts', count: 1, screen: 'connections' }] });
  const go = vi.fn();
  render(<Health go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'See which customers' }));
  expect(go).toHaveBeenCalledWith('connections');
});

it('takes the webhook failure count to the matching 24-hour list', async () => {
  api.opsHealth.mockResolvedValue({ ...health, signals: [{ key: 'webhooks-failed', label: 'Failed app updates', count: 2, screen: 'connections' }] });
  const go = vi.fn();
  render(<Health go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'See which customers' }));
  expect(go).toHaveBeenCalledWith('connections', { view: 'webhooks-failed' });
});
