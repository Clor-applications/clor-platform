import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SetupChecklist } from './SetupGuide';

const api = vi.hoisted(() => vi.fn());
vi.mock('@platform/http', () => ({ apiFetch: api }));
const props = {
  steps: [{ key: 'invite', title: 'Invite your team', screen: 'members', text: 'Bring in a colleague.' }],
  open: true, onClose: vi.fn(), goTo: vi.fn(), orgId: 'a',
};
const preview = { subject: 'Setup help · Invite your team', body: 'Please help me finish this step.' };
const view = (row = {}) => ({
  orgId: 'a', me: '1', members: [{ id: '1', name: 'Sam' }, { id: '2', name: 'Anu' }],
  issues: { permission: 'No access' },
  steps: [{ step: 'invite', version: 0, ownerId: '1', issue: null, ...row }],
});
const button = name => screen.getByRole('button', { name });
beforeEach(() => { vi.clearAllMocks(); api.mockReset(); });

it('requires a fresh review to share the saved problem and opens the returned ticket', async () => {
  api.mockResolvedValueOnce(view()).mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce(view({ issue: 'permission', version: 1, preview }))
    .mockResolvedValueOnce({ saved: true, ticketCode: 'T4' })
    .mockResolvedValueOnce(view({ issue: 'permission', version: 2, ticket: { id: 'id4', code: 'T4', status: 'OPEN' } }));
  render(<SetupChecklist {...props} />);
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.change(screen.getByLabelText(/What is stopping/), { target: { value: 'permission' } });
  fireEvent.click(button('Save problem'));
  await screen.findByText('Saved internally.');
  expect(api.mock.calls[1][1].body).toEqual({ action: 'block', step: 'invite', version: 0, issue: 'permission' });
  fireEvent.click(button('Review support request'));
  expect(button('Send to CLOR')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Cancel review'));
  fireEvent.click(button('Review support request'));
  expect(button('Send to CLOR')).toBeDisabled();
  expect(api).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send to CLOR'));
  fireEvent.click(await screen.findByRole('button', { name: /With CLOR · T4/ }));
  expect(api.mock.calls[3][1].body).toEqual({ action: 'share', step: 'invite', version: 1, consent: true, ...preview });
  expect(props.goTo).toHaveBeenCalledWith('support', { ticket: 'id4' });
});

it('reloads stale assignments and keeps setup usable if assignments are unavailable', async () => {
  api.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(view()).mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce(view({ ownerId: null, version: 1 }));
  render(<SetupChecklist {...props} />);
  await screen.findByText(/Could not check assignments/);
  expect(button(/Continue/)).toBeEnabled();
  fireEvent.click(button('Reload assignments'));
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.change(screen.getByLabelText(/Who will/), { target: { value: '2' } });
  fireEvent.click(button('Assign step'));
  await screen.findByText(/Another person changed/);
  expect(screen.queryByText(/Responsible · Sam/)).toBeNull();
  fireEvent.click(button('Reload assignments'));
  await screen.findByText('Choose someone responsible');
});

it('never loads closed drawers or carries a request into another company', async () => {
  api.mockResolvedValueOnce(view({ issue: 'permission', version: 1, preview })).mockResolvedValueOnce(view());
  const page = render(<SetupChecklist {...props} open={false} />);
  expect(api).not.toHaveBeenCalled();
  page.rerender(<SetupChecklist {...props} />);
  expect(screen.getByRole('status')).toHaveTextContent('Checking');
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.click(button('Review support request'));
  fireEvent.click(screen.getByRole('checkbox'));
  page.rerender(<SetupChecklist {...props} orgId="b" />);
  await screen.findByText(/Could not check assignments/);
  expect(screen.queryByText(/Responsible · Sam/)).toBeNull();
  expect(screen.queryByText('Send to CLOR')).toBeNull();
});

it('keeps a completed check in follow-up until the saved problem is cleared', async () => {
  api.mockResolvedValueOnce(view({ issue: 'permission', ticket: { id: 'id4', status: 'SOLVED', code: 'T4' } }))
    .mockResolvedValueOnce({ saved: true }).mockResolvedValueOnce(view({ version: 1 }));
  render(<SetupChecklist {...props} steps={[{ ...props.steps[0], done: true }]} initialView="follow" />);
  await screen.findByText(/This check passed/);
  expect(button('My open steps (1)')).toBeEnabled();
  fireEvent.click(screen.getByText(/Responsible · Sam/));
  const clear = button('Clear problem');
  clear.focus();
  expect(clear).toHaveFocus();
  fireEvent.click(clear);
  expect(await screen.findByText('Problem cleared.')).toHaveFocus();
  expect(screen.getByText(/No setup steps need follow-up/)).toBeVisible();
  expect(button('My open steps (0)')).toBeEnabled();
  expect(api).toHaveBeenCalledTimes(3);
  expect(api.mock.calls[1][1].body).toEqual({ action: 'clear', step: 'invite', version: 0 });
});

it('shows unassigned steps in follow-up and removes them after someone takes them', async () => {
  api.mockResolvedValueOnce(view({ ownerId: null })).mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce(view({ ownerId: '2', version: 1 }));
  render(<SetupChecklist {...props} initialView="mine" />);
  await screen.findByText(/No open steps assigned/);
  fireEvent.click(button('Follow-up (1)'));
  expect(screen.getByText(/Choose someone to take over/)).toBeVisible();
  fireEvent.click(screen.getByText('Choose someone responsible'));
  fireEvent.change(screen.getByLabelText('Who will follow up?'), { target: { value: '2' } });
  fireEvent.click(button('Assign step'));
  await screen.findByText(/Assignment saved. No notice was confirmed/);
  expect(button('Follow-up (0)')).toBeEnabled();
  fireEvent.click(button('All steps (1)'));
  expect(screen.getByText(/Responsible · Anu/)).toBeVisible();
  expect(button(/Open · Invite/)).toBeEnabled();
});

it('never presents the whole checklist as personal work during a failed read', async () => {
  api.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(view({ ownerId: '2' }));
  render(<SetupChecklist {...props} initialView="mine" />);
  expect(screen.queryByText('Invite your team')).toBeNull();
  await screen.findByText(/Could not check assignments/);
  expect(screen.queryByText('Invite your team')).toBeNull();
  fireEvent.click(button('Reload assignments'));
  await screen.findByText(/No open steps assigned/);
  expect(screen.queryByText('Invite your team')).toBeNull();
});

it.each([true, false])('distinguishes the assignment from its notification when a notice was recorded · %s', async notified => {
  api.mockResolvedValueOnce(view()).mockResolvedValueOnce({ saved: true, notified })
    .mockResolvedValueOnce(view({ version: 1, ownerId: '2' }));
  render(<SetupChecklist {...props} />);
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.change(screen.getByLabelText(/Who will/), { target: { value: '2' } });
  fireEvent.click(button('Assign step'));
  await screen.findByText(notified ? /A notice was added in CLOR/ : /Let them know directly/);
  expect(screen.getByText(/Responsible · Anu/)).toBeVisible();
});

it('checks a new ticket after a lost response without sending the problem twice', async () => {
  api.mockResolvedValueOnce(view({ version: 4, issue: 'permission', preview, ticket: { id: 'old', code: 'T3', status: 'SOLVED' } }))
    .mockRejectedValueOnce(new Error('interrupted'))
    .mockResolvedValueOnce(view({ version: 5, issue: 'permission', ticket: { id: 'new', code: 'T7', status: 'OPEN' } }));
  render(<SetupChecklist {...props} />);
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.click(button('Review support request'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send to CLOR'));
  expect(await screen.findByText(/A new ticket is linked · T7/)).toHaveFocus();
  expect(api.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1);
  expect(screen.queryByText('Send to CLOR')).toBeNull();
  fireEvent.click(button('With CLOR · T7'));
  expect(props.goTo).toHaveBeenCalledWith('support', { ticket: 'new' });
});

it.each([0, 2])('does not confirm an unverified or superseded assignment at version %s', async version => {
  api.mockResolvedValueOnce(view()).mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(view({ version }));
  render(<SetupChecklist {...props} />);
  fireEvent.click(await screen.findByText(/Responsible · Sam/));
  fireEvent.change(screen.getByLabelText(/Who will/), { target: { value: '2' } });
  fireEvent.click(button('Assign step'));
  await screen.findByText(version ? /The step changed/ : /Could not confirm/);
  expect(screen.queryByText(/Assignment saved|notice was added/)).toBeNull();
  expect(api).toHaveBeenCalledTimes(3);
});
