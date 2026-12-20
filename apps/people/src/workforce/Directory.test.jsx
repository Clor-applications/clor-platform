// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { WriteGuard } from '@ui/permissions/WriteGuard';
import { PermissionContext } from '@ui/permissions/context';

/*
 * The directory against its reference products (DESIGN.md, 24 Nov 2026): the filters in
 * force are read above the list they narrow, and a colleague's work email can be a column.
 */
const PEOPLE = [
  { id: 'e1', name: 'Asha Rao', code: 'MF-001', status: 'ACTIVE', designation: 'Accountant', workEmail: 'asha@meridian.test', branchName: 'Head Office', dateOfJoining: '2024-01-01' },
  { id: 'e2', name: 'Ravi Kumar', code: 'MF-002', status: 'ACTIVE', designation: 'Guard', workEmail: null, branchName: 'Head Office', dateOfJoining: '2024-02-01' },
];
vi.mock('./api', () => ({
  listEmployees: vi.fn(async () => ({ employees: PEOPLE, total: PEOPLE.length })),
  listAllEmployees: vi.fn(async () => ({ employees: PEOPLE, total: PEOPLE.length })),
  employeeCounts: vi.fn(async () => ({ total: 2, joining: 0, left: 0 })),
  workforcePending: vi.fn(async () => ({ requests: [], scheduled: [], invites: [], drafts: [] })),
  structure: vi.fn(async () => []),
  listTags: vi.fn(async () => []),
  listContractors: vi.fn(async () => []),
  listViews: vi.fn(async () => []),
  dataHealth: vi.fn(async () => ({})),
  openChecklistTasks: vi.fn(async () => ({})),
  bulkUpdate: vi.fn(), changeImpact: vi.fn(), employeeIds: vi.fn(), deleteView: vi.fn(), downloadText: vi.fn(), exportColumns: vi.fn(), exportEmployees: vi.fn(), saveView: vi.fn(),
}));
vi.mock('../organization/api', () => ({ listBranches: vi.fn(async () => []) }));
vi.mock('@ui/personnel/api', () => ({ getOverview: vi.fn(async () => ({ byDepartment: [] })), getPeopleHome: vi.fn(async () => ({ today: null })) }));
vi.mock('@platform/context', async (orig) => ({ ...(await orig()), hasApp: () => false }));
vi.mock('./AppAccessSend', () => ({ default: () => null }));
vi.mock('./MyTeamPanel', () => ({ default: () => null }));

import Directory from './Directory';

const KEY = 'people.workforce.columns';
const OLD_HIDDEN = ['manager', 'type', 'location', 'department', 'code', 'languages'];
const admin = { loading: false, error: '', isAdmin: true, permissions: new Set() };
const mount = (params = {}, updateParams = vi.fn()) => render(<PermissionContext.Provider value={admin}><Directory params={params} updateParams={updateParams} openScreen={vi.fn()} /></PermissionContext.Provider>);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('shows the filters in force above the list, not under it', async () => {
  mount({ status: 'ACTIVE' });
  const chip = await screen.findByRole('button', { name: 'Remove Status: Active' });
  const name = await screen.findAllByText('Asha Rao');
  expect(chip.compareDocumentPosition(name[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('keeps Work email hidden at first, and for a column choice saved before it existed', async () => {
  mount();
  await screen.findAllByText('Asha Rao');
  expect(screen.queryByRole('columnheader', { name: /work email/i })).toBeNull();
  cleanup();
  localStorage.setItem(KEY, JSON.stringify({ hidden: OLD_HIDDEN }));
  mount();
  await screen.findAllByText('Asha Rao');
  expect(screen.queryByRole('columnheader', { name: /work email/i })).toBeNull();
});

it('shows Work email as a mail link once the column is chosen, and a dash for none', async () => {
  localStorage.setItem(KEY, JSON.stringify({ hidden: OLD_HIDDEN, known: ['workEmail'] }));
  mount();
  const link = await screen.findByRole('link', { name: 'asha@meridian.test' });
  expect(link.getAttribute('href')).toBe('mailto:asha@meridian.test');
  expect(screen.getByRole('columnheader', { name: /work email/i })).toBeTruthy();
});

it('opens full-page activity and shows a same-day join once', async () => {
  const { getOverview, getPeopleHome } = await import('@ui/personnel/api');
  getOverview.mockResolvedValueOnce({ joinedThisMonth: [{ id: 'e1', name: 'Asha Rao', date: '2026-11-26' }] });
  getPeopleHome.mockResolvedValueOnce({ today: { date: '2026-11-26', feed: [
    { kind: 'joined', employeeId: 'e1', name: 'Asha Rao', at: '00:00', text: 'joins today' },
  ] } });
  mount({ tab: 'activity' });
  expect(await screen.findByRole('button', { name: 'Asha Rao' })).toBeTruthy();
  expect(screen.getAllByText('Asha Rao')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'Employees', exact: true })).toBeTruthy();
  expect(screen.queryByRole('table', { name: 'Employees' })).toBeNull();
});

it('keeps the profile link on the employee name after moving work email first', async () => {
  localStorage.setItem(KEY, JSON.stringify({ hidden: OLD_HIDDEN, known: ['workEmail'], order: ['workEmail', 'name'] }));
  mount();
  const email = await screen.findByRole('link', { name: 'asha@meridian.test' });
  expect(email.parentElement.closest('a')).toBeNull();
  expect(within(screen.getByRole('table', { name: 'Employees' })).getByRole('link', { name: /Asha Rao/ }).closest('td')?.dataset.column).toBe('name');
});

it('keeps a reversed joining range visible until it is corrected or reset', async () => {
  const updateParams = vi.fn();
  mount({}, updateParams);
  fireEvent.click(await screen.findByRole('button', { name: 'Filters', exact: true }));
  const dialog = within(screen.getByRole('dialog', { name: 'Filters' }));
  const from = dialog.getByRole('textbox', { name: 'Joined from' });
  const to = dialog.getByRole('textbox', { name: 'Joined to' });
  const apply = dialog.getByRole('button', { name: 'Apply filters' });

  fireEvent.change(from, { target: { value: '01/12/2026' } });
  fireEvent.blur(from);
  fireEvent.change(to, { target: { value: '01/10/2026' } });
  fireEvent.blur(to);
  expect(to.value).toBe('01/10/2026');
  expect(dialog.getByText('On or after 1 Dec 2026.')).toBeTruthy();
  expect(apply.disabled).toBe(true);
  fireEvent.click(apply);
  expect(updateParams).not.toHaveBeenCalled();

  fireEvent.change(to, { target: { value: '02/12/2026' } });
  fireEvent.blur(to);
  fireEvent.click(apply);
  expect(updateParams).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-01', to: '2026-12-02' }), { push: true });
});

it('applies a one-sided date filter and clears invalid text on reset', async () => {
  const updateParams = vi.fn();
  mount({ from: '2026-12-01' }, updateParams);
  const open = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^Filters(?:\s*1)?$/ }));
    return within(screen.getByRole('dialog', { name: 'Filters' }));
  };
  let dialog = await open();
  fireEvent.click(dialog.getByRole('button', { name: 'Apply filters' }));
  expect(updateParams).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-01', to: null }), { push: true });

  dialog = await open();
  const to = dialog.getByRole('textbox', { name: 'Joined to' });
  fireEvent.change(to, { target: { value: '01/10/2026' } });
  fireEvent.blur(to);
  fireEvent.click(dialog.getByRole('button', { name: 'Reset' }));
  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  await waitFor(() => expect(apply.disabled).toBe(false));
  expect(dialog.getByRole('textbox', { name: 'Joined from' }).value).toBe('');
  expect(dialog.getByRole('textbox', { name: 'Joined to' }).value).toBe('');
  fireEvent.click(apply);
  expect(updateParams).toHaveBeenLastCalledWith(expect.objectContaining({ from: null, to: null }), { push: true });
});


it('lets Viewers apply the Left directory filter through the drawer', async () => {
  const updateParams = vi.fn();
  const permission = 'PEOPLE::Employees::VIEW';
  render(<PermissionContext.Provider value={{ loading: false, permissions: new Set([permission]) }}>
    <WriteGuard permission={permission}>
      <Directory params={{ status: 'LEFT' }} updateParams={updateParams} openScreen={vi.fn()} />
    </WriteGuard>
  </PermissionContext.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: /^Filters(?:\s*1)?$/ }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('button', { name: 'Apply filters' }));
  expect(updateParams).toHaveBeenCalledWith(expect.objectContaining({ status: 'LEFT' }), { push: true });
});

it('opens a work preview without fetching the full roster or filter lists', async () => {
  const { listAllEmployees, structure } = await import('./api');
  const { getOverview, getPeopleHome } = await import('@ui/personnel/api');
  vi.clearAllMocks();
  mount();
  fireEvent.click((await screen.findAllByRole('button', { name: 'Quick preview' }))[0]);
  const preview = within(screen.getByRole('dialog', { name: 'Employee preview' }));
  expect(preview.getByText('Asha Rao')).toBeTruthy();
  expect(preview.getByRole('link', { name: 'asha@meridian.test' }).getAttribute('href')).toBe('mailto:asha@meridian.test');
  for (const read of [listAllEmployees, structure, getOverview, getPeopleHome]) expect(read).not.toHaveBeenCalled();
});

it('loads filter choices when requested and lets the user retry missing choices', async () => {
  const { listAllEmployees, structure } = await import('./api');
  vi.clearAllMocks();
  listAllEmployees.mockRejectedValueOnce(new Error('Unavailable'));
  mount();
  await screen.findAllByText('Asha Rao');
  expect(listAllEmployees).not.toHaveBeenCalled();
  expect(structure).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Filters' }));
  fireEvent.click(await dialog.findByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(dialog.queryByText('Some options could not be loaded')).toBeNull());
  expect(listAllEmployees).toHaveBeenCalledTimes(2);
  expect(structure).toHaveBeenCalledWith('departments');
});

it('removes old results when the next search fails', async () => {
  const { listEmployees } = await import('./api');
  const { rerender } = mount();
  await screen.findAllByText('Asha Rao');
  listEmployees.mockRejectedValueOnce(new Error('Network unavailable'));
  rerender(<PermissionContext.Provider value={admin}><Directory params={{ q: 'Ravi' }} /></PermissionContext.Provider>);
  await waitFor(() => expect(screen.queryAllByText('Asha Rao')).toHaveLength(0));
  expect(await screen.findAllByRole('button', { name: /retry|try again/i })).not.toHaveLength(0);
  expect(screen.queryAllByRole('button', { name: 'Quick preview' })).toHaveLength(0);
});
