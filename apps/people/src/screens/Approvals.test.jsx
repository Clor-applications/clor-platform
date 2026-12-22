import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import Approvals from './Approvals';
import { PermissionContext } from '@ui/permissions/context';
import { bulkReviewOvertime, bulkReviewPunches } from '@ui/timeOff/api';

/*
 * Time depth, gap 18: field punches and overtime wait in the one Approvals
 * inbox, are approved from their row, and open to say where and why.
 */
vi.mock('../api/approvals', () => ({
  getInbox: vi.fn().mockResolvedValue({
    counts: { all: 2, PUNCH: 1, OVERTIME: 1, TASK: 1, waiting: 3 },
    tasks: [{ id: 't1', kind: 'JOINING', title: 'Collect the signed offer', owner: 'HR', dueDate: '2026-11-03', overdue: true, employee: { id: 'e3', name: 'Dev Kumar', code: 'MF-007' } }],
    rights: { LEAVE: { see: false }, ATTENDANCE: { see: false }, APPROVAL: { see: false }, HELPDESK: { see: false }, PUNCH: { see: true, decide: true }, OVERTIME: { see: true, decide: true } },
    items: [
      { key: 'PUNCH:p1', kind: 'PUNCH', id: 'p1', what: 'Field punch in', subKind: 'IN', employeeId: 'e1', employeeName: 'Ravi Das', employeeCode: 'MF-002', fromDate: '2026-10-29', toDate: '2026-10-29', fromTime: '09:12', place: 'Client site, Koramangala', accuracy: 18, since: new Date().toISOString(), bulk: true },
      { key: 'OVERTIME:o1', kind: 'OVERTIME', id: 'o1', what: 'Overtime', subKind: 'OVERTIME', employeeId: 'e2', employeeName: 'Priya Kumar', employeeCode: 'MF-004', fromDate: '2026-10-27', toDate: '2026-10-27', minutes: 110, reason: 'Month-end stock count', since: new Date().toISOString(), bulk: true },
    ],
  }),
  listRequests: vi.fn().mockResolvedValue({ mine: [], waitingForMe: [] }),
  bulkDecideRequests: vi.fn(), decideRequest: vi.fn(), replyRequest: vi.fn(), withdrawRequest: vi.fn(),
  getRequest: vi.fn().mockResolvedValue({ id: 'a9', requestType: 'JOB_CHANGE', title: 'Designation for Anu', status: 'WITHDRAWN', requesterName: 'Anu Asker', createdAt: '2026-10-31T06:00:00Z', payload: { fields: { designation: { before: null, after: 'Lead' } } }, steps: [] }),
}));
vi.mock('@ui/timeOff/api', () => ({ bulkReviewLeave: vi.fn(), bulkReviewRequests: vi.fn(), bulkReviewPunches: vi.fn(), bulkReviewOvertime: vi.fn() }));
vi.mock('@ui/personnel/api', () => ({ updateChecklistTask: vi.fn() }));
vi.mock('@ui/timeOff/LeaveRequests', () => ({ RequestDrawer: () => null }));
vi.mock('@ui/timeOff/AttendanceRequests', () => ({ RequestDrawer: () => null, KIND_NAME: {} }));
vi.mock('@ui/personnel/Employees', () => ({ Avatar: () => null, SCHEDULED_LABELS: {} }));

const mount = () => render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><Approvals params={{}} updateParams={() => {}} /></PermissionContext.Provider>);
beforeEach(() => vi.clearAllMocks());

it('lists a field punch and an overtime ask in words, and approves the punch from its row', async () => {
  bulkReviewPunches.mockResolvedValue({ done: 1, failed: 0, results: [] });
  mount();
  const punchRow = (await screen.findAllByText('In at 09:12'))[0].closest('tr');
  expect(within(punchRow).getByText('Field punch')).toBeTruthy();
  expect(screen.getAllByText('1h 50m').length).toBeGreaterThan(0);
  fireEvent.click(within(punchRow).getByRole('button', { name: /approve/i }));
  await waitFor(() => expect(bulkReviewPunches).toHaveBeenCalledWith(['p1'], true));
});

it('opens an overtime ask with its reason, and rejecting needs a note', async () => {
  bulkReviewOvertime.mockResolvedValue({ done: 1, failed: 0, results: [] });
  mount();
  fireEvent.click((await screen.findAllByText('1h 50m'))[0]);
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('“Month-end stock count”')).toBeTruthy();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Reject' }));
  expect(bulkReviewOvertime).not.toHaveBeenCalled();
  fireEvent.change(within(drawer).getByPlaceholderText('Needed to reject'), { target: { value: 'Not agreed beforehand' } });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(bulkReviewOvertime).toHaveBeenCalledWith(['o1'], false, 'Not agreed beforehand'));
});

it('a field punch opened says where it was made', async () => {
  mount();
  fireEvent.click((await screen.findAllByText('In at 09:12'))[0]);
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Client site, Koramangala')).toBeTruthy();
  expect(within(drawer).getByRole('button', { name: 'Reject' })).toBeTruthy();
});

it('a notice about a withdrawn request opens it, closed, with nothing to decide (Company choices, SPEC 3.6)', async () => {
  render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><Approvals params={{ open: 'APPROVAL', id: 'a9' }} updateParams={() => {}} /></PermissionContext.Provider>);
  const drawer = await screen.findByRole('dialog');
  expect(await within(drawer).findByText('Anu Asker', { exact: false })).toBeTruthy();
  expect(within(drawer).getByText(/Withdrawn/)).toBeTruthy();
  expect(within(drawer).queryByRole('button', { name: 'Approve' })).toBeNull();
});

/* People plan 8 Nov 2026, step 2: my open tasks beside To approve, each done from its row; the tab counts add up to the one waiting number. */
it('has a My tasks tab with the task count, lists my open tasks, and marks one done from its row', async () => {
  const { updateChecklistTask } = await import('@ui/personnel/api');
  updateChecklistTask.mockResolvedValue({});
  const updateParams = vi.fn();
  render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><Approvals params={{}} updateParams={updateParams} /></PermissionContext.Provider>);
  const approve = await screen.findByRole('tab', { name: /To approve/ });
  expect(within(approve).getByText('2')).toBeTruthy();
  const tasksTab = screen.getByRole('tab', { name: /My tasks/ });
  expect(within(tasksTab).getByText('1')).toBeTruthy();
  fireEvent.click(tasksTab);
  expect(updateParams).toHaveBeenCalledWith({ tab: 'tasks', focus: null, page: null }, { push: true });
  cleanup();
  render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><Approvals params={{ tab: 'tasks' }} updateParams={updateParams} /></PermissionContext.Provider>);
  const row = (await screen.findAllByText('Collect the signed offer'))[0].closest('tr');
  expect(within(row).getByRole('cell', { name: 'Joining' })).toBeTruthy();
  expect(within(row).getByText('Dev Kumar')).toBeTruthy();
  expect(within(row).getByText('Overdue')).toBeTruthy();
  fireEvent.click(within(row).getByRole('button', { name: 'Mark done' }));
  await waitFor(() => expect(updateChecklistTask).toHaveBeenCalledWith('t1', { done: true }));
});

/* People plan 8 Nov 2026, step 3: with nothing to approve and tasks on my name, the Inbox opens on My tasks; a tab in the address still wins. */
it('opens on My tasks when nothing waits to approve, unless the address names a tab', async () => {
  const { getInbox } = await import('../api/approvals');
  getInbox.mockResolvedValueOnce({ counts: { all: 0, TASK: 1, waiting: 1 }, tasks: [{ id: 't1', kind: 'JOINING', title: 'Collect the signed offer', owner: 'HR', dueDate: '2026-11-03', employee: { id: 'e3', name: 'Dev Kumar', code: 'MF-007' } }], rights: {}, items: [] });
  mount();
  expect((await screen.findAllByText('Collect the signed offer')).length).toBeGreaterThan(0);
  expect(screen.getByRole('tab', { name: /My tasks/ }).getAttribute('aria-selected')).toBe('true');
  cleanup();
  getInbox.mockResolvedValueOnce({ counts: { all: 0, TASK: 1, waiting: 1 }, tasks: [], rights: {}, items: [] });
  render(<PermissionContext.Provider value={{ loading: false, error: '', isAdmin: true, permissions: new Set() }}><Approvals params={{ tab: 'waiting' }} updateParams={() => {}} /></PermissionContext.Provider>);
  expect(await screen.findByText('Nothing waiting for you')).toBeTruthy();
  expect(screen.getByRole('tab', { name: /To approve/ }).getAttribute('aria-selected')).toBe('true');
});

it('shows the full queue even when an older bookmark specifies a page and page size', async () => {
  const { getInbox } = await import('../api/approvals');
  const items = Array.from({ length: 31 }, (_, index) => ({
    key: `LEAVE:${index}`, id: String(index), kind: 'LEAVE', what: 'Annual leave',
    employeeName: `Employee ${index + 1}`, days: 2, since: '2026-11-26',
  }));
  getInbox.mockResolvedValueOnce({ items, counts: { all: items.length }, rights: {} });
  render(<PermissionContext.Provider value={{ isAdmin: true, permissions: new Set() }}>
    <Approvals params={{ page: 2, size: 25 }} />
  </PermissionContext.Provider>);
  const queue = within(screen.getByRole('table', { name: 'To approve' }));
  await queue.findByText('Employee 31');
  expect(queue.getAllByRole('row')).toHaveLength(32);
  expect(queue.getByText('Employee 1')).toBeTruthy();
  expect(queue.getByRole('columnheader', { name: 'Duration' })).toBeTruthy();
});

it('updates the queue and announces the change after a successful write for this company', async () => {
  const { getInbox } = await import('../api/approvals');
  const { publishPeopleChange } = await import('@platform/peopleChanges');
  const initial = await getInbox();
  localStorage.setItem('activeOrgId', 'company-a');
  try {
    mount();
    const queue = within(screen.getByRole('table', { name: 'To approve' }));
    await queue.findByText('Ravi Das');
    getInbox.mockResolvedValueOnce({ ...initial, counts: { ...initial.counts, all: 1 }, items: [initial.items[1]] });
    publishPeopleChange('company-a');
    await screen.findByText(/No longer waiting · Ravi Das · Field punch/);
    expect(queue.queryByText('Ravi Das')).toBeNull();
    expect(screen.getByRole('tab', { name: /To approve/ })).toHaveTextContent('1');
    expect(queue.getByText('Priya Kumar')).toBeTruthy();
  } finally {
    localStorage.removeItem('activeOrgId');
  }
});

it('keeps the last loaded requests and offers a retry when a refresh fails', async () => {
  const { getInbox } = await import('../api/approvals');
  const { publishPeopleChange } = await import('@platform/peopleChanges');
  localStorage.setItem('activeOrgId', 'company-a');
  try {
    mount();
    const queue = within(screen.getByRole('table', { name: 'To approve' }));
    await queue.findByText('Ravi Das');
    getInbox.mockRejectedValueOnce(new Error('Unavailable'));
    publishPeopleChange('company-a');
    expect(await screen.findByText('Couldn’t update this list')).toBeInTheDocument();
    expect(queue.getByText('Ravi Das')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Couldn’t update this list')).toBeNull());
    expect(queue.getByText('Ravi Das')).toBeInTheDocument();
  } finally {
    localStorage.removeItem('activeOrgId');
  }
});

it('keeps a task available after a failed save and removes it after a confirmed retry while refreshing', async () => {
  const { updateChecklistTask } = await import('@ui/personnel/api');
  const { getInbox } = await import('../api/approvals');
  let resolveSave;
  updateChecklistTask.mockRejectedValueOnce(new Error('Offline')).mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve; }));
  render(<Approvals params={{ tab: 'tasks' }} />);
  const table = within(screen.getByRole('table', { name: 'My tasks' }));
  const done = await table.findByRole('button', { name: 'Mark done' });
  done.focus();
  fireEvent.click(done);
  await waitFor(() => expect(done).not.toHaveAttribute('aria-busy'));
  expect(done).toHaveFocus();
  fireEvent.click(done);
  fireEvent.click(done);
  expect(updateChecklistTask).toHaveBeenCalledTimes(2);
  expect(done).toHaveAttribute('aria-busy', 'true');
  getInbox.mockImplementationOnce(() => new Promise(() => {}));
  resolveSave({});
  await screen.findByText('No open tasks');
  expect(screen.getByRole('tab', { name: 'My tasks' })).toHaveFocus();
});

it.each(['typing', 'Enter'])('drops selected recipients and the bulk note when narrowing the inbox by %s', async (method) => {
  mount();
  const row = (await screen.findAllByText('In at 09:12'))[0].closest('tr');
  fireEvent.click(within(row).getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText('Note to them'), { target: { value: 'Ravi only' } });
  const search = screen.getByLabelText('Search approvals');
  fireEvent.change(search, { target: { value: 'Priya' } });
  if (method === 'Enter') fireEvent.keyDown(search, { key: 'Enter' });

  // Wait for the search result itself before selecting a different recipient.
  await waitFor(() => expect(screen.queryAllByText('In at 09:12')).toHaveLength(0));
  expect(screen.queryByLabelText('Note to them')).toBeNull();
  const other = screen.getAllByText('1h 50m')[0].closest('tr');
  const pick = within(other).getByRole('checkbox');
  expect(pick.checked).toBe(false);
  fireEvent.click(pick);
  expect((await screen.findByLabelText('Note to them')).value).toBe('');
  expect(within(other).getByRole('checkbox').checked).toBe(true);

  fireEvent.keyDown(search, { key: 'Escape' });
  const original = (await screen.findAllByText('In at 09:12'))[0].closest('tr');
  expect(within(original).getByRole('checkbox').checked).toBe(false);
  expect(screen.queryByLabelText('Note to them')).toBeNull();
  expect(bulkReviewOvertime).not.toHaveBeenCalled();
  expect(bulkReviewPunches).not.toHaveBeenCalled();
});

it('clears the old selection even if the same recipient is still in the search results', async () => {
  mount();
  const row = (await screen.findAllByText('1h 50m'))[0].closest('tr');
  fireEvent.click(within(row).getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText('Note to them'), { target: { value: 'Review this group' } });
  fireEvent.change(screen.getByLabelText('Search approvals'), { target: { value: 'Priya' } });
  await waitFor(() => expect(screen.queryAllByText('In at 09:12')).toHaveLength(0));
  const filtered = screen.getAllByText('1h 50m')[0].closest('tr');
  const pick = within(filtered).getByRole('checkbox');
  expect(pick).not.toBeChecked();
  expect(screen.queryByLabelText('Note to them')).toBeNull();
  fireEvent.click(pick);
  expect(pick).toBeChecked();
  expect(screen.getByLabelText('Note to them')).toHaveValue('');
  expect(bulkReviewOvertime).not.toHaveBeenCalled();
});
