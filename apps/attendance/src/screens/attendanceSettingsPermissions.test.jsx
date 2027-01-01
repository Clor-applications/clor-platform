import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PermissionContext } from '@ui/permissions/context';
import { listBreaches, updateBreach } from '../api/attendance';
import DataProtection from './DataProtection';
import Integrations from './Integrations';
import Contractors from './Contractors';
import Geofences from './Geofences';
import PhonePunches from './PhonePunches';
import PortalAccess from './PortalAccess';
import Rotations from './Rotations';
import WeeklyOffPolicy from './WeeklyOffPolicy';

vi.mock('@ui/personnel/api', async (importOriginal) => ({
  ...await importOriginal(),
  listContractors: vi.fn(async () => []),
  listStructure: vi.fn(async () => []),
}));
vi.mock('../api/attendance', async (importOriginal) => ({
  ...await importOriginal(),
  listGeofences: vi.fn(async () => []),
  listWebhooks: vi.fn(async () => ({ webhooks: [] })),
  listAgents: vi.fn(async () => ({ agents: [], readers: [] })),
  listHrAdapters: vi.fn(async () => []),
  listHrConnections: vi.fn(async () => []),
  getDataProtection: vi.fn(async () => ({
    settings: { privacyContactName: 'QA Privacy', privacyContactEmail: 'qa@example.com' },
    status: { templatesStored: 0, recentCopyUsers: [], requestsWaiting: 0, minors: [] },
    retention: { selfieDays: 30, locationDays: 365, readerEventDays: 365 },
    notice: { version: 1, sections: [] },
  })),
  listBreaches: vi.fn(async () => []),
  listEmployees: vi.fn(async () => [{ id: 'e1', name: 'QA Employee', code: 'QA-1' }]),
  updateBreach: vi.fn(async () => ({})),

  listShifts: vi.fn(async () => [{ id: 'day', name: 'General', startTime: '09:00', endTime: '18:00', isActive: true, weeklyOffDays: '0' }]),
  listRotations: vi.fn(async () => []),
  getPhonePunches: vi.fn(async () => ({
    fieldPunchApproval: true,
    refused: [],
    summary: { field: 1 },
    accepted: [{ id: 'p1', name: 'QA Employee', time: '2026-12-06T09:40:00', outside: true, review: 'PENDING' }],
  })),
  getPortalAccess: vi.fn(async () => ({
    company: { code: 'TEST' },
    employees: [{ id: 'e1', name: 'QA Employee', code: 'QA-1', activated: true, portalEnabled: true }],
  })),
}));

const withPermissions = (screen, keys) => (
  <PermissionContext.Provider value={{ loading: false, isAdmin: false, permissions: new Set(keys) }}>
    {screen}
  </PermissionContext.Provider>
);

it.each([
  [Rotations, 'No rotations', 'New rotation', 'ATTENDANCE::Shifts'],
  [Geofences, 'No punch areas', 'New punch area', 'ATTENDANCE::Employee Portal'],
  [Contractors, 'No contractors', 'New contractor', 'PEOPLE::Org Structure'],
])('uses the create grant for both creation controls on %s', async (Screen, emptyText, action, resource) => {
  const view = render(withPermissions(<Screen />, [resource + '::VIEW']));
  await screen.findByText(emptyText);
  expect(screen.queryByRole('button', { name: new RegExp(action) })).toBeNull();
  view.rerender(withPermissions(<Screen />, [resource + '::VIEW', resource + '::CREATE']));
  expect(screen.getAllByRole('button', { name: new RegExp(action) })).toHaveLength(2);
});

it('shows the phone approval setting and pending punch to a Viewer with read-only controls', async () => {
  const key = 'ATTENDANCE::Attendance Devices';
  const view = render(withPermissions(<PhonePunches />, [key + '::VIEW']));
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: /Field/ }));
  const setting = await screen.findByRole('checkbox', { name: 'Field punches wait for approval' });
  expect(setting.disabled).toBe(true);
  const row = screen.getByText('QA Employee').closest('tr');
  expect(within(row).queryByRole('button', { name: 'Count this punch' })).toBeNull();
  view.rerender(withPermissions(<PhonePunches />, [key + '::VIEW', key + '::EDIT']));
  expect(setting.disabled).toBe(false);
});

it('limits portal access management to users with Employee Portal edit access', async () => {
  const key = 'ATTENDANCE::Employee Portal';
  const view = render(withPermissions(<PortalAccess />, [key + '::VIEW']));
  expect((await screen.findByRole('checkbox', { name: 'Pick QA Employee' })).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Forget password' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Sign out everywhere' })).toBeNull();
  view.rerender(withPermissions(<PortalAccess />, [key + '::VIEW', key + '::EDIT']));
  expect(screen.getByRole('checkbox', { name: 'Pick QA Employee' }).disabled).toBe(false);
  expect(screen.getByRole('button', { name: 'Forget password' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign out everywhere' })).toBeTruthy();
});

it('lets Viewers read the weekly off policy and editors change it', async () => {
  const key = 'ATTENDANCE::Shifts';
  const view = render(withPermissions(<WeeklyOffPolicy />, [key + '::VIEW']));
  const friday = await screen.findByRole('checkbox', { name: 'General: Fri off' });
  expect(friday.disabled).toBe(true);
  view.rerender(withPermissions(<WeeklyOffPolicy />, [key + '::VIEW', key + '::EDIT']));
  expect(friday.disabled).toBe(false);
  await userEvent.setup().click(friday);
  expect(friday.checked).toBe(true);
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
});


it('keeps integration information visible while withholding connector and webhook setup from Viewers', async () => {
  const key = 'ATTENDANCE::Attendance Integrations';
  const view = render(withPermissions(<Integrations />, [key + '::VIEW']));
  expect(await screen.findByText('No webhooks yet.')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'On-site connectors' })).getByRole('link', { name: 'Guide' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add a connector' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add webhook' })).toBeNull();
  view.rerender(withPermissions(<Integrations />, [key + '::VIEW', key + '::CREATE']));
  expect(screen.getByRole('button', { name: 'Add a connector' }).disabled).toBe(false);
  expect(screen.getByRole('button', { name: 'Add webhook' }).disabled).toBe(false);
});

it('lets Viewers inspect privacy settings while keeping notice and breach changes disabled', async () => {
  const key = 'ATTENDANCE::Employee Portal';
  const view = render(withPermissions(<DataProtection />, [key + '::VIEW']));
  expect((await screen.findByDisplayValue('QA Privacy')).readOnly).toBe(true);
  expect(screen.getByRole('button', { name: 'Save and publish the notice' }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Record a breach' }).disabled).toBe(true);
  view.rerender(withPermissions(<DataProtection />, [key + '::VIEW', key + '::EDIT']));
  expect(screen.getByDisplayValue('QA Privacy').readOnly).toBe(false);
  expect(screen.getByRole('button', { name: 'Record a breach' }).disabled).toBe(false);
});

it('requires pending notifications to be recorded before breach closure', async () => {
  const user = userEvent.setup();
  const key = 'ATTENDANCE::Employee Portal';
  const when = '2026-12-01T00:00:00Z';
  const breach = {
    id: 'b1', title: 'Attendance export', status: 'OPEN', discoveredAt: when, boardIntimatedAt: when, boardReportAt: when,
    affected: 1, notifiedCount: 0, pending: [{ employeeId: 'e1', status: 'UNSENT' }],
  };
  listBreaches.mockResolvedValueOnce([breach]).mockResolvedValueOnce([{ ...breach, notifiedCount: 1, pending: [] }]);
  render(withPermissions(<DataProtection />, [key + '::VIEW', key + '::EDIT']));
  const record = await screen.findByRole('button', { name: 'Record other notification' });
  expect(screen.getByRole('button', { name: 'Close' }).disabled).toBe(true);
  await user.click(record);
  await user.type(await screen.findByLabelText('Evidence reference'), 'Call 42');
  await user.click(screen.getByRole('button', { name: 'Save notification' }));
  expect(updateBreach).toHaveBeenCalledWith('b1', { contact: { employeeId: 'e1', method: 'PHONE', reference: 'Call 42' } });
  expect(screen.getByRole('button', { name: 'Close' }).disabled).toBe(false);
});
