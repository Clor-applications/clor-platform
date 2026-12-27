import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AiWorkspace } from './AiWorkspace';
import { Assignments } from './Assignments';
import { opsAssignments, opsAssignmentCommand, opsSwitches } from './api';

vi.mock('./api', () => ({
  opsAssignments: vi.fn(), opsAssignmentCommand: vi.fn(), opsSwitches: vi.fn(),
  opsAiHealth: vi.fn().mockResolvedValue(null), opsDraftActivity: vi.fn().mockResolvedValue(null),
  opsAssistants: vi.fn().mockResolvedValue({ sales: [], finance: [], brief: null, used: 0, limit: 30 }),
}));

const at = new Date(Date.now() - 3600_000).toISOString();
const grants = { onboarding: false, trial: true, renewal: false };
const empty = { revision: null, lastRun: null, grants: { ...grants, trial: false }, report: [], open: [] };
const task = { id: 'task', updatedAt: at, dueAt: at, agent: 'trial', reason: 'ending', name: 'Sample Co', accountId: 'a' };
const active = { revision: at, lastRun: at, grants, report: [{ agent: 'trial', open: 1, created: 1, closed: 0, reviewed: 0 }], open: [task] };
const switches = open => ({ switches: [{ name: 'aiWorkspace', open: false }, { name: 'opsCopilots', open }] });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const ask = words => {
  fireEvent.change(screen.getByLabelText('Ask the team'), { target: { value: words } });
  click('Ask');
};

beforeEach(() => {
  vi.clearAllMocks();
  opsSwitches.mockResolvedValue(switches(true));
  opsAssignments.mockResolvedValue(active);
});

it('only loads delegated work for owners with internal assistants enabled', async () => {
  const view = render(<AiWorkspace me={{ role: 'SUPPORT' }} />);
  await screen.findByText('Off for all companies');
  expect(screen.queryByText('Delegate work')).toBeNull();
  view.unmount();
  opsSwitches.mockResolvedValue(switches(false));
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} />);
  await screen.findByText('Enable internal assistants');
  expect(screen.queryByText('Delegate work')).toBeNull();
  expect(opsAssignments).not.toHaveBeenCalled();
});

it('saves only the selected work from My AI team', async () => {
  opsAssignments.mockResolvedValue(empty);
  opsAssignmentCommand.mockResolvedValue(active);
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(await screen.findByText('Choose assignments'));
  expect(screen.queryByText('Run checks now')).toBeNull();
  expect(await screen.findByText('Save assignments')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Trial follow-up'));
  click('Save assignments');
  expect(await screen.findByText('Sample Co')).toBeVisible();
  expect(opsAssignmentCommand).toHaveBeenCalledWith({ action: 'delegate', revision: null, grants });
});

it('filters locally, sends only known commands and records a versioned review', async () => {
  const go = vi.fn();
  opsAssignmentCommand.mockResolvedValueOnce({ ...active, lastRun: new Date().toISOString() }).mockResolvedValueOnce({ ...active, open: [] });
  render(<Assignments expanded go={go} />);
  await screen.findByText('Sample Co');
  expect(screen.getByText(/No successful check/)).toBeVisible();
  ask('email all customers');
  expect(screen.getByText(/No changes made/)).toBeVisible();
  ask('show renewals');
  expect(screen.queryByText('Sample Co')).toBeNull();
  ask('daily report');
  expect(screen.getByText(/1 open. Today/)).toBeVisible();
  ask('show trials');
  click('Sample Co');
  expect(go).toHaveBeenCalledWith('customers', {}, 'a', 'subscription');
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  ask('run checks');
  await screen.findByText(/Checks complete/);
  expect(screen.queryByText(/No successful check/)).toBeNull();
  expect(opsAssignmentCommand).toHaveBeenCalledWith({ action: 'run', revision: at });
  click('Mark reviewed');
  await screen.findByText(/Review recorded/);
  expect(opsAssignmentCommand).toHaveBeenLastCalledWith({ action: 'review', id: 'task', revision: at, updatedAt: at });
  expect(screen.queryByText('Sample Co')).toBeNull();
});

it('blocks stale writes and reloads the latest permissions', async () => {
  opsAssignmentCommand.mockRejectedValueOnce({ status: 409 });
  render(<Assignments expanded />);
  await screen.findByText('Sample Co');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Renewals' }));
  expect(screen.getByText('Mark reviewed')).toBeDisabled();
  click('Save assignments');
  await screen.findByText('Discard edits and reload');
  expect(screen.getByText('Save assignments')).toBeDisabled();
  opsAssignments.mockResolvedValue(empty);
  click('Discard edits and reload');
  await waitFor(() => expect(screen.queryByText('Sample Co')).toBeNull());
  expect(screen.getByLabelText('Trial follow-up')).not.toBeChecked();
});

it('requires a separate approval for monitoring and returns routine work to the owner on withdrawal', async () => {
  const enabled = { ...active, managed: [], switchRevision: at, watching: [], completions: [] };
  const managed = { ...enabled, managed: ['trial'], revision: 'saved', open: [],
    report: [{ ...active.report[0], open: 0, watching: 1, completed: 1 }],
    watching: [{ ...task, watchingAt: at, escalateAt: at }],
    completions: [{ id: 'old', name: 'Paid Co', accountId: 'b', closedAt: at, outcome: 'paid', agent: 'renewal' }],
  };
  const go = vi.fn();
  opsAssignments.mockResolvedValue(enabled);
  opsAssignmentCommand.mockResolvedValueOnce(managed).mockResolvedValueOnce(enabled);
  render(<Assignments expanded go={go} />);
  const control = await screen.findByLabelText('Let Trial follow-up handle routine cases');
  expect(control).not.toBeChecked();
  expect(screen.queryByLabelText('Let Renewals handle routine cases')).toBeNull();
  fireEvent.click(control);
  expect(screen.getByText('Run checks now')).toBeDisabled();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  click('Save responsibilities');
  await screen.findByText('Renewal payment verified');
  expect(opsAssignmentCommand).toHaveBeenCalledWith({ action: 'automate', agents: ['trial'], revision: at, switchRevision: at });
  expect(screen.queryByText('Mark reviewed')).toBeNull();
  click('Paid Co');
  expect(go).toHaveBeenCalledWith('customers', {}, 'b', 'subscription');
  fireEvent.click(screen.getByText('Monitoring · 1'));
  expect(screen.getByText(/Watching since/)).toBeVisible();
  fireEvent.click(control);
  click('Return all cases to me');
  await screen.findByText('Mark reviewed');
  expect(opsAssignmentCommand).toHaveBeenLastCalledWith({ action: 'automate', agents: [], revision: 'saved', switchRevision: at });
});

it('brings escalations to the owner inbox without taking action', async () => {
  const go = vi.fn();
  opsAssignments.mockResolvedValue({ ...active, managed: ['trial'], open: [{ ...task, escalatedAt: at }] });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByText('Escalated to you · 1');
  click('Sample Co');
  expect(go).toHaveBeenCalledWith('customers', {}, 'a', 'subscription');
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});
