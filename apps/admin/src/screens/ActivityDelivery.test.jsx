import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { setMute } from '@ui/api/notifications';
import ActivityDelivery from './ActivityDelivery';

const api = vi.hoisted(() => ({ activityDeliveries: vi.fn(), scheduleActivity: vi.fn(), pauseActivity: vi.fn() }));
vi.mock('@ui/api/notifications', () => ({ setMute: vi.fn() }));
vi.mock('@platform/admin/audit', () => api);
const nextAt = '2027-01-01T03:30:00.000Z';
const filters = { app: 'company', branchId: 'west', entity: 'Role', action: 'UPDATE' };
const data = {
  orgId: 'org', branchId: 'west', me: 'me', admin: false, recipients: [{ id: 'me', name: 'Kim' }], schedules: [],
  periods: { monthly: { nextAt, from: '2026-12-01', to: '2026-12-31' } },
};
const row = { id: 'id1', creatorId: 'me', recipientId: 'me', updatedAt: '2026-12-01T03:30:00.000Z', enabled: true, cadence: 'monthly', nextAt, filters };
const start = (custom = {}) => {
  const props = { report: { orgId: 'org', viewerId: 'me', branches: [{ id: 'west', name: 'West' }] }, columns: ['action'], filters, describe: () => 'Company · Roles', ...custom };
  render(<ActivityDelivery {...props} />);
  fireEvent.click(screen.getByText('Scheduled activity links'));
};
beforeEach(() => {
  vi.resetAllMocks();
  api.activityDeliveries.mockResolvedValue(data);
});

it('waits for a single branch before requesting any recipients', async () => {
  start({ filters: { branchId: '' } });
  await screen.findByText(/Choose one branch/);
  expect(api.activityDeliveries).not.toHaveBeenCalled();
});

it('prevents sending personal searches and lets a viewer see their own schedules', async () => {
  start({ filters: { ...filters, q: 'private query' } });
  await screen.findByText(/Clear the search/);
  expect(screen.queryByText('Review schedule')).toBeNull();
  expect(screen.getByText(/You can schedule your own/)).toBeTruthy();
});

it('requires confirmation and saves only the selected colleague and permitted filters', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, admin: true, recipients: [...data.recipients, { id: 'staff', name: 'Ash' }] });
  api.scheduleActivity.mockResolvedValue({ scheduled: true, nextAt });
  start();
  fireEvent.change(await screen.findByLabelText('Who receives the link'), { target: { value: 'staff' } });
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText(/Ash · West/)).toBeTruthy();
  expect(api.scheduleActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm schedule'));
  await screen.findByText(/Saved. Next check/);
  expect(api.scheduleActivity).toHaveBeenCalledWith({ branchId: 'west', cadence: 'monthly', reviewedNextAt: nextAt, recipientId: 'staff',
    filters: { app: 'company', action: 'UPDATE', entity: 'Role', columns: ['action'] } });
});

it('warns before replacing a paused schedule and requires reload on a conflict', async () => {
  api.activityDeliveries.mockResolvedValueOnce({ ...data, schedules: [{ ...row, enabled: false }] });
  api.scheduleActivity.mockRejectedValue({ status: 409 });
  start();
  fireEvent.click(await screen.findByText('Review schedule'));
  expect(screen.getByText(/resumes delivery/)).toBeTruthy();
  expect(screen.getByText('Replace schedule')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Replace schedule'));
  await screen.findByText(/Another change came first/);
  expect(api.scheduleActivity.mock.calls[0][0].replace).toEqual({ id: row.id, updatedAt: row.updatedAt });
  fireEvent.click(screen.getByText('Reload schedules'));
  await screen.findByText(/No scheduled links/);
});

it('recovers from missing access and allows recipients to cancel or confirm a pause', async () => {
  api.pauseActivity.mockResolvedValue({ paused: true });
  api.activityDeliveries.mockRejectedValueOnce({ status: 403 }).mockResolvedValueOnce({ ...data, schedules: [{ ...row, creatorId: 'admin' }] });
  start();
  await screen.findByText(/Scheduling requires/);
  fireEvent.click(screen.getByText('Reload schedules'));
  fireEvent.click(await screen.findByText('Pause links'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(api.pauseActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Pause links'));
  fireEvent.click(screen.getByText('Confirm pause'));
  await screen.findByText(/Paused. Previous/);
  expect(api.pauseActivity).toHaveBeenCalledWith(row.id, { branchId: 'west', updatedAt: row.updatedAt });
});

it('checks a mute change before confirming it and opens the missed period with only saved filters', async () => {
  const missed = { ...row, filters: { app: 'company', entity: 'Role', action: '', columns: ['action'] },
    outcome: 'skipped', lastAt: row.updatedAt, period: { from: '2026-11-01', to: '2026-11-30' } };
  const settings = { ...data, schedules: [missed] };
  api.activityDeliveries.mockResolvedValueOnce({ ...settings, muted: true }).mockResolvedValue({ ...settings, muted: false });
  start({ filters: { ...filters, q: 'private text' } });
  fireEvent.click(await screen.findByText('Review notification settings'));
  expect(screen.getByRole('group', { name: 'Review change' })).toHaveFocus();
  expect(setMute).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Turn on notifications'));
  await screen.findByText(/Notifications are on for future/);
  expect(setMute).toHaveBeenCalledWith('workspace.activity_report', false);
  const link = new URL(screen.getByRole('link', { name: /Open report/ }).href);
  expect(JSON.parse(link.searchParams.get('s.activity'))).toEqual({ org: 'org', branchId: 'west', span: 'custom', ...missed.period, ...missed.filters });
  expect(api.scheduleActivity).not.toHaveBeenCalled();
});

it('withholds success when CLOR cannot verify a notification change', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, muted: true });
  start();
  fireEvent.click(await screen.findByText('Review notification settings'));
  fireEvent.click(screen.getByText('Turn on notifications'));
  await screen.findByText(/Could not confirm the change/);
  expect(screen.queryByText(/Notifications are on for future/)).toBeNull();
});

it('resumes the selected saved schedule with its own filters even when the current report differs', async () => {
  const saved = { ...row, enabled: false, filters: { app: 'people', action: 'CREATE', entity: '', columns: ['action'] } };
  api.activityDeliveries.mockResolvedValueOnce({ ...data, schedules: [saved] });
  api.scheduleActivity.mockResolvedValueOnce({ scheduled: true, nextAt });
  start();
  fireEvent.click(await screen.findByText('Resume saved schedule'));
  expect(api.scheduleActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm restart'));
  await screen.findByText(/Saved. Next check/);
  expect(api.scheduleActivity).toHaveBeenCalledWith({ branchId: 'west', cadence: saved.cadence,
    recipientId: saved.recipientId, filters: saved.filters, reviewedNextAt: nextAt, replace: { id: saved.id, updatedAt: saved.updatedAt } });
});

it('keeps restart with the original creator and does not open a different recipient’s report', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [
    { ...row, id: 'theirs', creatorId: 'admin', enabled: false },
    { ...row, recipientId: 'other', due: true, delayed: true, period: { from: '2026-12-01', to: '2026-12-31' } },
  ] });
  start();
  await screen.findByText(/Check delayed/);
  expect(screen.queryByText('Resume saved schedule')).toBeNull();
  expect(screen.queryByRole('link', { name: /Open report/ })).toBeNull();
});

it('withholds confirmation when the returned date differs from the preview', async () => {
  api.scheduleActivity.mockResolvedValueOnce({ scheduled: true, nextAt: '2027-02-01T03:30:00.000Z' });
  start();
  fireEvent.click(await screen.findByText('Review schedule'));
  fireEvent.click(screen.getByText('Confirm schedule'));
  await screen.findByText(/Could not confirm the change/);
  expect(screen.queryByText(/Saved. Next check/)).toBeNull();
});

it.each([{ me: 'another' }, { orgId: 'another' }, { branchId: 'another' }])('hides schedules when the report context changed %o', async change => {
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [row], ...change });
  start();
  await screen.findByText(/Could not check report delivery/);
  expect(screen.queryByText('Pause links')).toBeNull();
  expect(screen.queryByText('Review schedule')).toBeNull();
});

const groupData = {
  ...data, admin: true, recipientLimit: 25,
  recipients: [...data.recipients, { id: 'ash', name: 'Ash' }, { id: 'raj', name: 'Raj' }],
  schedules: [{ ...row, recipientId: 'ash', enabled: false }],
};

it('reviews every recipient and replaces only the schedule shown for each person', async () => {
  api.activityDeliveries.mockResolvedValue(groupData);
  api.scheduleActivity.mockResolvedValue({ scheduled: true, nextAt, count: 2 });
  start();
  const picker = await screen.findByLabelText('Add another recipient');
  fireEvent.change(picker, { target: { value: 'ash' } });
  expect(screen.getByText(/2 recipients. Each person/)).toBeVisible();
  expect(screen.queryByRole('option', { name: 'Ash' })).toBeNull();
  fireEvent.change(picker, { target: { value: 'raj' } });
  fireEvent.click(screen.getByRole('button', { name: 'Remove Raj' }));
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText('You · New schedule')).toBeVisible();
  expect(screen.getByText('Ash · Replace and restart paused schedule')).toBeVisible();
  expect(picker).toBeDisabled();
  expect(screen.getByText('Current filters · Company · Roles')).toBeVisible();
  expect(screen.getByText('Confirm 2 schedules')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(api.scheduleActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText('Confirm 2 schedules')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Confirm 2 schedules'));
  expect(await screen.findByText(/Saved 2 schedules/)).toBeVisible();
  expect(api.scheduleActivity).toHaveBeenCalledExactlyOnceWith({
    branchId: 'west', cadence: 'monthly', reviewedNextAt: nextAt,
    recipients: [{ recipientId: 'me' }, { recipientId: 'ash', replace: { id: row.id, updatedAt: row.updatedAt } }],
    filters: { app: 'company', entity: 'Role', action: 'UPDATE', columns: ['action'] },
  });
});

it('asks for a fresh review after a group conflict and removes choices no longer permitted', async () => {
  api.activityDeliveries.mockResolvedValueOnce(groupData).mockResolvedValue(data);
  api.scheduleActivity.mockRejectedValue({ status: 409 });
  start();
  fireEvent.change(await screen.findByLabelText('Add another recipient'), { target: { value: 'ash' } });
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText('Confirm 2 schedules')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Confirm 2 schedules'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reload');
  fireEvent.click(screen.getByText('Reload schedules'));
  await screen.findByText('Review schedule');
  expect(screen.queryByLabelText('Add another recipient')).toBeNull();
  expect(screen.queryByText(/Ash/)).toBeNull();
  expect(api.scheduleActivity).toHaveBeenCalledTimes(1);
});

it('keeps the chosen group on refresh, never substituting the viewer after a loss of access', async () => {
  api.activityDeliveries.mockResolvedValueOnce(groupData).mockResolvedValueOnce(groupData)
    .mockResolvedValue({ ...groupData, recipients: groupData.recipients.filter(r => r.id !== 'ash'), schedules: [] });
  start();
  fireEvent.change(await screen.findByLabelText('Who receives the link'), { target: { value: 'ash' } });
  fireEvent.change(screen.getByLabelText('Add another recipient'), { target: { value: 'raj' } });
  fireEvent.click(screen.getByText('Refresh schedules'));
  expect(await screen.findByLabelText('Who receives the link')).toHaveValue('ash');
  expect(screen.getByLabelText('Remove Raj')).toBeVisible();
  fireEvent.click(screen.getByText('Refresh schedules'));
  expect(await screen.findByLabelText('Who receives the link')).toHaveValue('');
  expect(screen.getByText(/recipient list changed/)).toBeVisible();
  expect(screen.getByText('Review schedule')).toBeDisabled();
  expect(screen.getByLabelText('Remove Raj')).toBeVisible();
  expect(screen.queryByText(/Ash/)).toBeNull();
  expect(api.scheduleActivity).not.toHaveBeenCalled();
});

it('filters a long directory without changing the recipients or report filters', async () => {
  api.activityDeliveries.mockResolvedValue({ ...groupData, recipients: [...groupData.recipients,
    ...Array.from({ length: 20 }, (_, i) => ({ id: 'id' + i, name: 'Staff ' + i }))] });
  start();
  const field = await screen.findByLabelText('Find a recipient');
  const extra = screen.getByLabelText('Add another recipient');
  fireEvent.change(field, { target: { value: 'STAFF  12' } });
  expect([...extra.options].map(o => o.value)).toEqual(['', 'id12']);
  fireEvent.change(extra, { target: { value: 'id12' } });
  fireEvent.change(field, { target: { value: 'missing' } });
  expect(screen.getByText(/No matching people/)).toBeVisible();
  expect(screen.getByLabelText('Who receives the link')).toHaveValue('me');
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText('Staff 12 · New schedule')).toBeVisible();
  expect(screen.getByText('You · New schedule')).toBeVisible();
  expect(api.scheduleActivity).not.toHaveBeenCalled();
});

it('shows only my reminder time and opens the exact period without sending anything', async () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const posted = { ...row, outcome: 'delivered', lastAt: row.updatedAt, period, reminderAt: '2026-12-02T03:30:00.000Z' };
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [posted, { ...posted, id: 'id2', recipientId: 'other' }] });
  start();
  expect((await screen.findByText(/Remind me tomorrow/)).closest('p')).toHaveTextContent(/2 Dec 2026.*9:00 am IST/i);
  expect(screen.queryByText(/Look for/)).toBeNull();
  const link = screen.getByRole('link', { name: /Open report for 1 Nov 2026 to 30 Nov 2026/ });
  expect(JSON.parse(new URL(link.href).searchParams.get('s.activity'))).toMatchObject(period);
  expect(api.scheduleActivity).not.toHaveBeenCalled();
  expect(setMute).not.toHaveBeenCalled();
});

it('keeps an old reminder separate from the current delayed period', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [
    { ...row, outcome: 'delivered', lastAt: row.updatedAt, due: true, delayed: true, reminderAt: nextAt, period: { from: '2026-12-01', to: '2026-12-31' } },
  ] });
  start();
  expect(await screen.findByText(/Check delayed/)).toBeVisible();
  expect(screen.queryByText(/Remind me tomorrow/)).toBeNull();
  expect(screen.getByRole('link', { name: /1 Dec 2026 to 31 Dec 2026/ })).toBeVisible();
});

it('separates a late link from an earlier success and keeps the due report available', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [
    { ...row, due: true, delayed: true, lastAt: row.updatedAt, outcome: 'delivered', period: { from: '2026-12-01', to: '2026-12-31' } },
  ] });
  start();
  expect(await screen.findByText(/Check delayed/)).toBeVisible();
  expect(screen.getByText(/The last result is for an earlier period/)).toBeVisible();
  expect(screen.queryByText(/Look for/)).toBeNull();
  expect(screen.getByRole('link', { name: /Open report for 1 Dec 2026/ })).toBeVisible();
});

it('leaves focus alone if the operator moved on during a slow confirmation', async () => {
  let finish;
  api.scheduleActivity.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  render(<button type="button">Next task</button>);
  start();
  fireEvent.click(await screen.findByText('Review schedule'));
  fireEvent.click(screen.getByText('Confirm schedule'));
  const next = screen.getByText('Next task');
  next.focus();
  finish({ scheduled: true, nextAt });
  expect(await screen.findByText(/Saved. Next check/)).toBeVisible();
  expect(next).toHaveFocus();
  expect(api.scheduleActivity).toHaveBeenCalledTimes(1);
});

it('confirms a replacement from a fresh read after a lost response without a second write', async () => {
  const earlier = { ...row, lastAt: row.updatedAt, outcome: 'delivered', filters: { ...filters, columns: ['action', 'by'] } };
  const changed = { ...row, updatedAt: '2026-12-03T03:30:00.000Z', filters: { ...filters, columns: ['action'] } };
  api.activityDeliveries.mockResolvedValueOnce({ ...data, schedules: [earlier] }).mockResolvedValue({ ...data, schedules: [changed] });
  api.scheduleActivity.mockRejectedValue({ status: 504 });
  start();
  fireEvent.click(await screen.findByText('Review schedule'));
  expect(screen.getByText(/Earlier links keep their original filters/)).toBeVisible();
  fireEvent.click(screen.getByText('Replace schedule'));
  expect(await screen.findByText(/The current schedule matches your review/)).toHaveFocus();
  expect(screen.getByText(/No checks yet for these settings/)).toBeVisible();
  expect(screen.queryByText(/Link posted/)).toBeNull();
  expect(api.scheduleActivity).toHaveBeenCalledTimes(1);
  expect(api.activityDeliveries).toHaveBeenCalledTimes(2);
});

it.each(['another creator', 'different columns', 'partial group', 'different branch', 'unchanged version'])('withholds recovery after a lost confirmation with %s', async reason => {
  const saved = { ...row, filters: { ...filters, columns: ['action'] } };
  const second = { ...saved, recipientId: 'ash', updatedAt: '2026-12-03T03:30:00.000Z' };
  if (reason === 'another creator') second.creatorId = 'someone';
  if (reason === 'different columns') second.filters.columns = ['action', 'by'];
  if (reason === 'unchanged version') second.updatedAt = row.updatedAt;
  api.activityDeliveries.mockResolvedValueOnce(groupData).mockResolvedValue({
    ...groupData, branchId: reason === 'different branch' ? 'east' : 'west',
    schedules: reason === 'partial group' ? [saved] : [saved, second],
  });
  api.scheduleActivity.mockRejectedValue(new TypeError('network'));
  start();
  fireEvent.change(await screen.findByLabelText('Add another recipient'), { target: { value: 'ash' } });
  fireEvent.click(screen.getByText('Review schedule'));
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Confirm 2 schedules'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm');
  expect(api.activityDeliveries).toHaveBeenCalledTimes(2);
  expect(api.scheduleActivity).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/matches your review|Saved 2 schedules/)).toBeNull();
});

it('asks the recipient to verify an older link instead of claiming delivery', async () => {
  api.activityDeliveries.mockResolvedValue({ ...data, schedules: [{ ...row, outcome: 'unverified', lastAt: row.updatedAt }] });
  start();
  expect(await screen.findByText(/Earlier link unconfirmed/)).toBeVisible();
  expect(screen.getByText(/Check the dates and filters/)).toBeVisible();
  expect(screen.queryByRole('link', { name: /Open report/ })).toBeNull();
  expect(screen.queryByText(/Look for/)).toBeNull();
});

it('recovers a pause only after reading the new state and version of the same row', async () => {
  api.activityDeliveries.mockResolvedValueOnce({ ...data, schedules: [row] })
    .mockResolvedValue({ ...data, schedules: [{ ...row, enabled: false, updatedAt: '2026-12-03T03:30:00.000Z' }] });
  api.pauseActivity.mockRejectedValue({ status: 502 });
  start();
  fireEvent.click(await screen.findByText('Pause links'));
  fireEvent.click(screen.getByText('Confirm pause'));
  expect(await screen.findByText(/This schedule is paused/)).toHaveFocus();
  expect(screen.getByText('Resume saved schedule')).toBeVisible();
  expect(api.pauseActivity).toHaveBeenCalledTimes(1);
});

it('verifies every member of a group when confirmation is lost', async () => {
  const saved = { ...row, filters: { ...filters, columns: ['action'] }, updatedAt: '2026-12-03T03:30:00.000Z' };
  api.activityDeliveries.mockResolvedValueOnce(groupData).mockResolvedValue({ ...groupData,
    schedules: [{ ...saved, id: 'new' }, { ...saved, recipientId: 'ash' }] });
  api.scheduleActivity.mockRejectedValue({ status: 504 });
  start();
  fireEvent.change(await screen.findByLabelText('Add another recipient'), { target: { value: 'ash' } });
  fireEvent.click(screen.getByText('Review schedule'));
  fireEvent.click(screen.getByLabelText('Restart 1 paused schedule'));
  fireEvent.click(screen.getByText('Confirm 2 schedules'));
  expect(await screen.findByText(/All selected schedules match your review/)).toHaveFocus();
  expect(api.scheduleActivity).toHaveBeenCalledTimes(1);
});
