import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import AutomationsList from '@ui/automations/AutomationsList';
import ReminderRule from './ReminderRule';

vi.mock('@platform/http', async original => ({ ...await original(), apiFetch: vi.fn() }));
vi.mock('@platform/context', async original => ({ ...await original(), orgId: () => 'o1' }));
const rule = { key: 'workspace.invitationWaiting', version: 2, n: 3, on: false, range: { min: 1, max: 30 } };
const data = { version: 2, company: 'Asha Foods', total: 0, sample: [], skips: { notified: 1, muted: 0, exhausted: 0, sample: 0 } };
const save = vi.fn();
const reload = vi.fn();
const show = (changes = {}, canEdit = true) => render(<ul><ReminderRule rule={{ ...rule, ...changes }} canEdit={canEdit}
  users={[{ id: 'u1', name: 'Neha' }]} onSave={save} reload={reload} /></ul>);
const click = label => fireEvent.click(screen.getByRole('button', { name: label }));
beforeEach(() => { vi.clearAllMocks(); apiFetch.mockReset().mockResolvedValue(data); });

it('makes preview read-only, invalidates it after edits and publishes the reviewed version only', async () => {
  show();
  click('Review settings');
  click('Preview notices');
  expect(await screen.findByText(/Asha Foods · 0 notices/)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  const input = screen.getByRole('spinbutton');
  fireEvent.change(input, { target: { value: '31' } });
  expect(screen.getByRole('alert')).toHaveTextContent('from 1 to 30');
  expect(screen.queryByText('Publish version 3')).toBeNull();
  fireEvent.change(input, { target: { value: '5' } });
  click('Preview notices');
  fireEvent.click(await screen.findByText('Publish version 3'));
  expect(save).toHaveBeenCalledWith(rule.key, { n: 5, version: 2, on: true });
});

it('requires a fresh review when an editor changes a recipient or another tab saves', async () => {
  show({ key: 'workspace.outsideAccessEnding', to: [{ value: 'OWNER' }] });
  click('Review settings');
  click('Preview notices');
  await screen.findByText('Publish version 3');
  fireEvent.click(screen.getByLabelText('Neha'));
  expect(screen.queryByText('Publish version 3')).toBeNull();
  apiFetch.mockResolvedValueOnce({ ...data, version: 3 });
  click('Preview notices');
  expect(await screen.findByRole('alert')).toHaveTextContent('saved rule changed');
  expect(apiFetch).toHaveBeenLastCalledWith('/orgs/o1/automations/workspace.outsideAccessEnding/preview',
    expect.objectContaining({ body: { n: 3, to: ['OWNER', 'PERSON:u1'] } }));
  click('Try again');
  expect(reload).toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('lets readers understand the impact without access to actions, notices or recipient history', () => {
  show({ on: true }, false);
  expect(screen.getByText(/The invitee gets no message/)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('recovers from an activity error and retries only the confirmed failed delivery', async () => {
  const failed = { id: 'x1', status: 'FAILED', version: 2, recipient: 'Ravi', subject: 'asha@example.com', reason: 'Delivery failed', attempts: 1, retryable: true, at: '2030-01-01' };
  apiFetch.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ versions: [], actions: [failed] })
    .mockResolvedValueOnce({ status: 'SKIPPED', reason: 'The invitation was accepted.' })
    .mockResolvedValueOnce({ versions: [], actions: [{ ...failed, retryable: false, status: 'SKIPPED' }] });
  show({ on: true });
  click('Activity');
  expect(screen.getByRole('status')).toHaveTextContent('Checking past notices');
  fireEvent.click(await screen.findByText('Try again'));
  fireEvent.click(await screen.findByText('Review retry'));
  expect(screen.getByText('Invitation for asha@example.com')).toBeVisible();
  expect(apiFetch).toHaveBeenCalledTimes(2);
  click('Retry this notice');
  expect(apiFetch).toHaveBeenNthCalledWith(3, '/orgs/o1/automations/workspace.invitationWaiting/retry',
    expect.objectContaining({ body: { id: 'x1', attempts: 1 } }));
  await waitFor(() => expect(screen.getByText(/Skipped · Ravi/)).toBeVisible());
  expect(screen.queryByText('Review retry')).toBeNull();
  click('Pause rule');
  expect(screen.getByText(/leaves existing invitations unchanged/)).toBeVisible();
  click('Keep rule on');
  expect(save).not.toHaveBeenCalled();
  click('Pause rule');
  click('Confirm pause');
  expect(save).toHaveBeenCalledWith(rule.key, { version: 2, on: false });
});

it('keeps the outside access expiry visible and allows cancelling a pause', () => {
  show({ on: true, key: 'workspace.outsideAccessEnding', to: [{ value: 'OWNER' }] });
  click('Pause rule');
  expect(screen.getByText(/Outside access will still end/)).toBeVisible();
  click('Keep rule on');
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByText('Confirm pause')).toBeNull();
});

it.each([{ status: 409 }, { status: 503 }, new Error('Offline')])('checks the saved version after a lost or conflicting pause', async failure => {
  const enabled = { ...rule, on: true, group: 'Access' };
  const api = {
    load: vi.fn().mockResolvedValueOnce({ canEdit: true, automations: [enabled] })
      .mockResolvedValue({ canEdit: true, automations: [{ ...enabled, version: 3, on: false }] }),
    save: vi.fn().mockRejectedValue(failure),
  };
  render(<AutomationsList module="workspace" api={api} ReviewRow={ReminderRule} />);
  fireEvent.click(await screen.findByText('Pause rule'));
  click('Confirm pause');
  expect(await screen.findByText('Check saved rule')).toBeVisible();
  expect(screen.queryByText('Pause rule')).toBeNull();
  click('Check saved rule');
  expect(await screen.findByText('Paused · Version 3')).toBeVisible();
  expect(screen.queryByText('Check saved rule')).toBeNull();
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.load).toHaveBeenCalledTimes(2);
});

it('hides stale controls and notices when access changes during a status check', async () => {
  const enabled = { ...rule, on: true, group: 'Access' };
  const api = {
    load: vi.fn().mockResolvedValueOnce({ canEdit: true, automations: [enabled] })
      .mockResolvedValue({ canEdit: false, automations: [enabled] }),
    save: vi.fn().mockResolvedValue({ automations: [enabled] }),
  };
  render(<AutomationsList module="workspace" api={api} ReviewRow={ReminderRule} />);
  fireEvent.click(await screen.findByText('Pause rule'));
  click('Confirm pause');
  fireEvent.click(await screen.findByText('Check saved rule'));
  expect(await screen.findByText(/Only an admin/)).toBeVisible();
  expect(screen.queryByText('Pause rule')).toBeNull();
  expect(screen.queryByText('Activity')).toBeNull();
  expect(api.save).toHaveBeenCalledOnce();
});
