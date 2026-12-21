import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ActivityDelivery from './ActivityDelivery';

const api = vi.hoisted(() => ({ activityDeliveries: vi.fn(), scheduleActivity: vi.fn(), pauseActivity: vi.fn() }));
vi.mock('@platform/admin/audit', () => api);
const nextAt = '2027-01-01T03:30:00.000Z';
const filters = { app: 'company', branchId: 'west', entity: 'Role', action: 'UPDATE' };
const data = {
  me: 'me', admin: false, recipients: [{ id: 'me', name: 'Kim' }], schedules: [],
  periods: { monthly: { nextAt, from: '2026-12-01', to: '2026-12-31' } },
};
const row = { id: 'id1', creatorId: 'me', recipientId: 'me', updatedAt: '2026-12-01T03:30:00.000Z', enabled: true, cadence: 'monthly', nextAt, filters };
const start = (custom = {}) => {
  const props = { report: { branches: [{ id: 'west', name: 'West' }] }, columns: ['action'], filters, describe: () => 'Company · Roles', ...custom };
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
  api.scheduleActivity.mockResolvedValue({ nextAt });
  start();
  fireEvent.change(await screen.findByLabelText('Who receives the link'), { target: { value: 'staff' } });
  fireEvent.click(screen.getByText('Review schedule'));
  expect(screen.getByText(/Ash · West/)).toBeTruthy();
  expect(api.scheduleActivity).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm schedule'));
  await screen.findByText(/Saved. Next check/);
  expect(api.scheduleActivity).toHaveBeenCalledWith({ branchId: 'west', cadence: 'monthly', recipientId: 'staff',
    filters: { app: 'company', action: 'UPDATE', entity: 'Role', columns: ['action'] } });
});

it('warns before replacing a paused schedule and requires reload on a conflict', async () => {
  api.activityDeliveries.mockResolvedValueOnce({ ...data, schedules: [{ ...row, enabled: false }] });
  api.scheduleActivity.mockRejectedValue({ status: 409 });
  start();
  fireEvent.click(await screen.findByText('Review schedule'));
  expect(screen.getByText(/resumes delivery/)).toBeTruthy();
  fireEvent.click(screen.getByText('Replace schedule'));
  await screen.findByText(/Another change came first/);
  expect(api.scheduleActivity.mock.calls[0][0].replace).toEqual({ id: row.id, updatedAt: row.updatedAt });
  fireEvent.click(screen.getByText('Reload schedules'));
  await screen.findByText(/No scheduled links/);
});

it('recovers from missing access and allows recipients to cancel or confirm a pause', async () => {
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
