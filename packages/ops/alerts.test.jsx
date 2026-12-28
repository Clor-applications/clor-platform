import { Profiler, useLayoutEffect } from 'react';
import StaffChecks from './StaffChecks';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsAlerts: vi.fn(), opsPreviewStaffCheck: vi.fn(), opsPublishStaffCheck: vi.fn(), opsRetryStaffCheck: vi.fn(), opsAcknowledgeAlert: vi.fn(), opsSaveAlertRules: vi.fn() }));
vi.mock('./api', () => api);

import { Alerts } from './Alerts';

const RULES = { emailsFailingPerHour: 5, webhooksFailingPerDay: 10, urgentTicketMinutes: 60, ticketWaitHours: 24, trialEndingDays: 3 };
const A = (o = {}) => ({ id: 'a1', key: 'invoice:i1', kind: 'invoice', severity: 'critical', audience: 'BILLING', title: 'Rao Textiles: invoice CLOR/26-27/0042 overdue 20 days', detail: '₹1,180 unpaid.', link: { page: 'invoices', id: 'i1' }, firstSeenAt: new Date().toISOString(), resolvedAt: null, acknowledgedAt: null, acknowledgedBy: null, forMe: true, ...o });

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('operator console: alerts', () => {
  it('shows open alerts, urgent ones marked, opens the thing and acknowledges', async () => {
    api.opsAlerts.mockResolvedValue({ open: [A(), A({ id: 'a2', key: 'emails-stuck', kind: 'email', severity: 'warning', audience: 'SUPPORT', title: '3 emails waiting more than an hour to send', detail: null, link: null, forMe: false })], closed: [], counts: { open: 2, critical: 1, unacknowledged: 2 }, rules: RULES });
    api.opsAcknowledgeAlert.mockResolvedValue({});
    const go = vi.fn();
    render(<Alerts go={go} me={{ role: 'BILLING', user: { id: 'op1' } }} />);
    const list = within(await screen.findByRole('list', { name: 'Alerts' }));
    const first = list.getAllByRole('listitem')[0];
    expect(first).toHaveTextContent('Urgent');
    expect(first).toHaveTextContent('for Finance');
    expect(screen.getByText('2 open · 1 urgent · 2 not acknowledged')).toBeInTheDocument();
    fireEvent.click(within(first).getByRole('button', { name: 'Open page' }));
    expect(go).toHaveBeenCalledWith('invoices', {}, 'i1', '');
    /* Not this team's: no acknowledge button. */
    expect(within(list.getAllByRole('listitem')[1]).queryByRole('button', { name: 'I am on it' })).toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: 'I am on it' }));
    await waitFor(() => expect(api.opsAcknowledgeAlert).toHaveBeenCalledWith('a1'));
    fireEvent.click(screen.getByRole('tab', { name: 'For my team' }));
    expect(within(await screen.findByRole('list', { name: 'Alerts' })).getAllByRole('listitem')).toHaveLength(1);
  });

  it('loads the urgent queue and keeps unsaved rule edits while changing views', async () => {
    const rules = { ...RULES, lateJobsMeansStopped: 3, apiErrorsPerQuarterHour: 5 };
    api.opsAlerts.mockResolvedValue({ open: [A()], closed: [], counts: { open: 1, critical: 1, unacknowledged: 1 }, rules, total: 1, pageSize: 50 });
    render(<Alerts go={() => {}} me={{ role: 'SUPER_ADMIN', user: { id: 'owner' } }} />);
    fireEvent.click(await screen.findByText('Configure alert thresholds'));
    const field = screen.getByLabelText('Failed emails in one hour');
    fireEvent.change(field, { target: { value: '101' } });
    expect(screen.getByText('Save alert thresholds')).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: 'Urgent' }));
    await waitFor(() => expect(api.opsAlerts).toHaveBeenLastCalledWith({ view: 'urgent', page: 0, q: '' }));
    expect(field).toHaveValue('101');
    await waitFor(() => expect(field).toBeEnabled());
    api.opsSaveAlertRules.mockResolvedValue({ rules: { ...rules, emailsFailingPerHour: 8 } });
    fireEvent.change(field, { target: { value: '8' } });
    fireEvent.click(screen.getByText('Save alert thresholds'));
    await waitFor(() => expect(api.opsSaveAlertRules).toHaveBeenCalledWith({ reviewed: rules, rules: { ...rules, emailsFailingPerHour: 8 } }));
  });

  it('avoids giving an all-clear when automation details are missing', async () => {
    api.opsAlerts.mockResolvedValue({ open: [], closed: [], counts: { open: 0, critical: 0, unacknowledged: 0 }, rules: RULES });
    render(<Alerts go={() => {}} me={{ role: 'READ_ONLY', user: { id: 'x' } }} />);
    expect(await screen.findByText('No open alerts. Check new enquiries and attendance manually.')).toBeInTheDocument();
    expect(screen.getByText(/urgent ticket has no answer after 60 minutes/)).toBeInTheDocument();
  });
});

const check = { key: 'lead', current: { version: 0, enabled: false, team: 'SALES', minutes: 240, scope: 'all' }, versions: [], runs: [] };
const queue = row => ({ open: [], closed: [], counts: { open: 0, critical: 0, unacknowledged: 0 }, rules: RULES, automations: [row] });
const result = { opened: 1, kept: 0, closed: 0, at: '2026-12-20T10:00:00Z', sample: [{ key: 'a', title: 'Test office' }], skipped: { Scheduled: 2 } };

it('requires a new preview after any edit and prevents publishing a superseded draft', async () => {
  api.opsAlerts.mockResolvedValue(queue(check));
  api.opsPreviewStaffCheck.mockResolvedValue(result);
  render(<Alerts me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(await screen.findByText(/Staff automations/));
  fireEvent.click(screen.getByText('Set up check'));
  const wait = screen.getByLabelText('Wait in minutes');
  fireEvent.change(wait, { target: { value: '5' } });
  expect(screen.getByText('Preview matches')).toBeDisabled();
  fireEvent.change(wait, { target: { value: '30' } });
  fireEvent.click(screen.getByText('Preview matches'));
  await screen.findByText('Test office');
  fireEvent.change(screen.getByLabelText('Responsible team'), { target: { value: 'SUPPORT' } });
  expect(screen.queryByText('Publish check')).toBeNull();
  fireEvent.click(screen.getByText('Preview matches'));
  await screen.findByText('Scheduled (2)');
  expect(api.opsPreviewStaffCheck).toHaveBeenLastCalledWith({ key: 'lead', version: 0, rule: { minutes: 30, team: 'SUPPORT', scope: 'all' } });
  api.opsAlerts.mockResolvedValue(queue({ ...check, current: { ...check.current, version: 1, enabled: true } }));
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findByText(/Another owner changed/);
  expect(screen.queryByText('Publish check')).toBeNull();
  expect(api.opsPublishStaffCheck).not.toHaveBeenCalled();
});

const failed = { ...check, current: { ...check.current, enabled: true, version: 4 }, runs: [{ ...result, id: 'r', failed: true, version: 4 }] };
it('shows the last failure to readers without owner actions and sends no customer information to Console', async () => {
  api.opsAlerts.mockResolvedValue({ ...queue(failed), open: [A({ kind: 'sync', link: { page: 'customers', id: 'private', tab: 'connections' } })] });
  const go = vi.fn();
  render(<Alerts go={go} me={{ role: 'READ_ONLY' }} />);
  fireEvent.click(await screen.findByText(/Staff automations.*Check failed/));
  expect(screen.getByText(/Check the work manually/)).toBeInTheDocument();
  expect(screen.queryByText(/Edit check|Pause|Retry this check/)).toBeNull();
  expect(screen.getByText('Recovery guide')).toHaveAttribute('href', 'https://console.clor.in/integrations?check=backlog');
  fireEvent.click(screen.getByText('Open page'));
  expect(go).toHaveBeenCalledWith('customers', {}, 'private', 'connections');
});

it('targets one failed check and confirms the consequences before pausing', async () => {
  api.opsAlerts.mockResolvedValue(queue(failed));
  api.opsRetryStaffCheck.mockResolvedValue(result);
  api.opsPublishStaffCheck.mockResolvedValue({ closed: 2 });
  render(<Alerts me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(await screen.findByText(/Staff automations/));
  fireEvent.click(screen.getByText('Retry this check'));
  await screen.findByText(/Check completed/);
  expect(api.opsRetryStaffCheck).toHaveBeenCalledWith({ key: 'lead', id: 'r' });
  fireEvent.click(screen.getByText('Pause'));
  expect(api.opsPublishStaffCheck).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm pause'));
  await screen.findByText(/Alerts closed here only/);
  expect(api.opsPublishStaffCheck).toHaveBeenCalledWith({ enabled: false, draft: { key: 'lead', version: 4, rule: { team: 'SALES', minutes: 240, scope: 'all' } } });
});

it('shows the requested automation panel on first paint and respects a manual collapse on refresh', () => {
  const firstPaint = [];
  function CheckPanel({ expanded, fresh }) {
    useLayoutEffect(() => {
      firstPaint.push(screen.getByText(/Staff automations/).closest('details').open);
    }, []);
    return <StaffChecks rows={[failed]} expanded={expanded} fresh={fresh} />;
  }
  const view = render(<CheckPanel expanded fresh />);
  expect(firstPaint[0]).toBe(true);
  const summary = screen.getByText(/Staff automations/);
  fireEvent.click(summary);
  view.rerender(<CheckPanel expanded fresh={false} />);
  expect(summary.closest('details').open).toBe(false);
  view.rerender(<CheckPanel expanded={false} fresh />);
  view.rerender(<CheckPanel expanded fresh />);
  expect(summary.closest('details').open).toBe(true);
});

it('opens the requested rules and checks a lost pause response without replaying it', async () => {
  api.opsAlerts.mockResolvedValueOnce(queue(failed))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(queue({ ...failed, current: { ...failed.current, version: 5, enabled: false } }));
  api.opsPublishStaffCheck.mockRejectedValue({ status: 503 });
  render(<Alerts showChecks me={{ role: 'SUPER_ADMIN' }} />);
  const summary = await screen.findByText(/Staff automations/);
  expect(summary.closest('details')).toHaveProperty('open', true);
  fireEvent.click(screen.getByText('Pause'));
  fireEvent.click(screen.getByText('Confirm pause'));
  await screen.findByText(/could not confirm the result/);
  // Last known settings also appears while the read is still scheduled.
  // Wait for the failed read before asking for the next one.
  expect(await screen.findByText('Could not load the alerts. Try again.')).toBeVisible();
  expect(screen.getByText(/last known settings/)).toBeVisible();
  expect(screen.getByText('Pause')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh'));
  expect(await screen.findByText('Review and resume')).toBeEnabled();
  expect(api.opsPublishStaffCheck).toHaveBeenCalledTimes(1);
  expect(api.opsRetryStaffCheck).not.toHaveBeenCalled();
});

it('keeps the confirmed pause when an earlier read fails after a manual refresh', async () => {
  let fail;
  api.opsAlerts.mockResolvedValueOnce(queue(failed))
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
    .mockResolvedValue(queue({ ...failed, current: { ...failed.current, version: 5, enabled: false } }));
  api.opsPublishStaffCheck.mockRejectedValue({ status: 503 });
  render(<Alerts showChecks me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(await screen.findByText('Pause'));
  fireEvent.click(screen.getByText('Confirm pause'));
  await waitFor(() => expect(fail).toBeTypeOf('function'));
  expect(screen.getByText('Pause')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh'));
  expect(await screen.findByText('Review and resume')).toBeEnabled();
  await act(async () => { fail(new Error('offline')); });
  expect(screen.getByText('Review and resume')).toBeEnabled();
  expect(screen.queryByText(/Could not load the alerts/)).toBeNull();
  expect(api.opsAlerts).toHaveBeenCalledTimes(3);
  expect(api.opsPublishStaffCheck).toHaveBeenCalledOnce();
  expect(api.opsRetryStaffCheck).not.toHaveBeenCalled();
});

it('distinguishes unavailable staff checks from rules that are off', async () => {
  api.opsAlerts.mockResolvedValue({ ...queue(check), automations: [] });
  render(<Alerts showChecks me={{ role: 'READ_ONLY' }} />);
  expect(await screen.findByText(/Staff automation details are unavailable/)).toBeVisible();
  expect(screen.queryByText('Set up check')).toBeNull();
});

const thresholds = { ...RULES, lateJobsMeansStopped: 3, apiErrorsPerQuarterHour: 5 };
const rulesQueue = (rules = thresholds) => ({ ...queue(check), rules });
async function editThreshold(onRender = () => {}) {
  render(<Profiler id="thresholds" onRender={onRender}><Alerts me={{ role: 'SUPER_ADMIN' }} /></Profiler>);
  fireEvent.click(await screen.findByText('Configure alert thresholds'));
  const field = screen.getByLabelText('Failed emails in one hour');
  fireEvent.change(field, { target: { value: '8' } });
  return field;
}

it('keeps the draft separate when another owner changes settings during a refresh', async () => {
  api.opsAlerts.mockResolvedValueOnce(rulesQueue()).mockResolvedValue(rulesQueue({ ...thresholds, emailsFailingPerHour: 6 }));
  const field = await editThreshold();
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findByText(/The active thresholds changed/);
  expect(field).toHaveValue('8');
  expect(screen.getByText('In use now: 6')).toBeVisible();
  expect(screen.getByText('Save alert thresholds')).toBeDisabled();
  fireEvent.click(screen.getByText('Use current thresholds'));
  expect(field).toHaveValue('6');
  expect(field).toHaveFocus();
  expect(api.opsSaveAlertRules).not.toHaveBeenCalled();
});

it('places focus on each recovery choice before the first visible frame', async () => {
  api.opsAlerts.mockResolvedValueOnce(rulesQueue()).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(rulesQueue({ ...thresholds, emailsFailingPerHour: 6 }));
  api.opsSaveAlertRules.mockRejectedValue({ status: 409 });
  const firstFrame = new Map();
  await editThreshold(() => {
    for (const label of ['Check current thresholds', 'Use current thresholds']) {
      const button = screen.queryByText(label);
      if (button && !firstFrame.has(label)) firstFrame.set(label, document.activeElement === button);
    }
  });
  fireEvent.click(screen.getByText('Save alert thresholds'));
  fireEvent.click(await screen.findByText('Check current thresholds'));
  await screen.findByText('Use current thresholds');
  expect([...firstFrame]).toEqual([['Check current thresholds', true], ['Use current thresholds', true]]);
});

it('leaves focus with the operator if they moved on while checking the save', async () => {
  let finish;
  api.opsAlerts.mockResolvedValueOnce(rulesQueue()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  api.opsSaveAlertRules.mockRejectedValue({ status: 503 });
  await editThreshold();
  fireEvent.click(screen.getByText('Save alert thresholds'));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  const summary = screen.getByText('Configure alert thresholds');
  summary.focus();
  expect(summary).toHaveFocus();
  finish(rulesQueue({ ...thresholds, emailsFailingPerHour: 8 }));
  await screen.findByText('Use current thresholds');
  expect(summary).toHaveFocus();
  expect(api.opsSaveAlertRules).toHaveBeenCalledOnce();
});

it.each([409, 503])('checks a %i save by reading the active settings without repeating the change', async status => {
  api.opsAlerts.mockResolvedValueOnce(rulesQueue()).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(rulesQueue({ ...thresholds, emailsFailingPerHour: status === 409 ? 6 : 8 }));
  api.opsSaveAlertRules.mockRejectedValue({ status });
  const field = await editThreshold();
  fireEvent.click(screen.getByText('Save alert thresholds'));
  const refresh = await screen.findByText('Check current thresholds');
  expect(screen.getByText('Save alert thresholds')).toBeDisabled();
  expect(field).toHaveValue('8');
  fireEvent.click(refresh);
  await screen.findByText(status === 409 ? /The active thresholds changed/ : /Your values are now in use/);
  expect(api.opsSaveAlertRules).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Save alert thresholds')).toBeDisabled();
  expect(screen.getByText('Use current thresholds')).toHaveFocus();
});

it('does not save from an unavailable alert list', async () => {
  api.opsAlerts.mockResolvedValueOnce(rulesQueue()).mockRejectedValue(new Error('offline'));
  await editThreshold();
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findByText('Check current thresholds');
  expect(screen.getByText('Save alert thresholds')).toBeDisabled();
  expect(api.opsSaveAlertRules).not.toHaveBeenCalled();
});

it('retains an unsaved rule and disables publishing while the check read is unavailable', async () => {
  api.opsAlerts.mockResolvedValueOnce(queue(check))
    .mockResolvedValueOnce({ ...queue(check), automations: [] }).mockResolvedValue(queue(check));
  render(<Alerts showChecks me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(await screen.findByText('Set up check'));
  fireEvent.change(screen.getByLabelText('Wait in minutes'), { target: { value: '40' } });
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findByText(/Staff automation details are unavailable/);
  expect(screen.getByLabelText('Wait in minutes')).toHaveValue('40');
  expect(screen.getByText('Preview matches')).toBeDisabled();
  fireEvent.click(screen.getByText('Refresh'));
  await waitFor(() => expect(screen.getByText('Preview matches')).toBeEnabled());
  expect(screen.getByLabelText('Wait in minutes')).toHaveValue('40');
  expect(api.opsPublishStaffCheck).not.toHaveBeenCalled();
});
